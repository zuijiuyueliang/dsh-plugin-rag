// 运行时状态机：持有可变配置（设置热更新）、懒加载存储与嵌入器、
// 扫描调度、状态查询。工具和 HTTP 路由都通过它访问能力。
import path from "node:path";
import fs from "node:fs";
import { DEFAULT_RAG_CONFIG } from "./settings.js";
import { resolveLayout } from "./paths.js";
import { openStore } from "./storage.js";
import { createEmbedder } from "./embedder.js";
import { scanKnowledgeBase, ingestFile } from "./ingest.js";
import { uploadDocument } from "./ingest.js";
import { search as runSearch } from "./retriever.js";
import { assertDocId, assertKbId } from "./brands.js";
import { removeImages } from "./image-store.js";
import { findLibreOffice } from "./libreoffice.js";

export function createRuntime({ logger }) {
  let config = { ...DEFAULT_RAG_CONFIG };
  let layout = resolveLayout(config);
  let store = null;
  let embedder = null;
  let timer = null;
  let scanning = false;
  let lastScanAt = null;
  let lastError = null;
  let scanCount = 0;
  let disposed = false;
  const abortController = new AbortController();
  // webServer 注入完成前也保持绝对 URL；注入后会覆盖真实 host/port。
  let imageBase = "http://127.0.0.1:3080";

  function assertAlive() {
    if (disposed) throw new Error("RAG 运行时已销毁");
  }

  function updateConfig(next) {
    config = { ...config, ...next };
    layout = resolveLayout(config);
  }

  /** 由 webServer 注入的访问地址（用于生成可渲染的绝对图片 URL） */
  function setImageBase(base) {
    imageBase = base;
  }

  /**
   * 加载时配置校验（不通过直接抛错，让插件加载失败）：
   * - dataDir / kbDir 必须可创建为目录
   * - modelDir（若配置）必须存在且是目录
   * - embeddingModel / remoteHost 必须合法
   */
  function validate() {
    assertAlive();
    for (const dir of [layout.dataDir, layout.kbDir]) {
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch (error) {
        throw new Error(`[rag] 配置错误：目录不可创建 ${dir}（${error.message}）`);
      }
      const stat = fs.statSync(dir);
      if (!stat.isDirectory()) throw new Error(`[rag] 配置错误：不是目录 ${dir}`);
    }
    if (config.modelDir) {
      const modelDir = path.resolve(config.modelDir);
      let stat;
      try {
        stat = fs.statSync(modelDir);
      } catch {
        throw new Error(`[rag] 配置错误：modelDir 不存在 ${modelDir}`);
      }
      if (!stat.isDirectory()) throw new Error(`[rag] 配置错误：modelDir 不是目录 ${modelDir}`);
    }
    if (!config.embeddingModel || !config.embeddingModel.trim()) {
      throw new Error("[rag] 配置错误：embeddingModel 不能为空");
    }
    let url;
    try {
      url = new URL(config.remoteHost);
    } catch {
      throw new Error(`[rag] 配置错误：remoteHost 不是合法 URL ${config.remoteHost}`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error(`[rag] 配置错误：remoteHost 仅支持 http/https（${config.remoteHost}）`);
    }
  }

  function ensureStore() {
    assertAlive();
    if (!store) store = openStore(layout.db);
    return store;
  }

  function ensureEmbedder() {
    assertAlive();
    if (!embedder) {
      embedder = createEmbedder({
        model: config.embeddingModel,
        cacheDir: config.modelDir ? path.resolve(config.modelDir) : layout.models,
        allowRemote: !config.modelDir,
        remoteHost: config.remoteHost,
        dtype: config.embeddingDtype
      });
    }
    return embedder;
  }

  async function scan() {
    if (!config.enabled) return { skipped: true };
    if (scanning) return { skipped: true };
    scanning = true;
    try {
      const storeHandle = ensureStore();
      const embedderHandle = ensureEmbedder();
      const summary = await scanKnowledgeBase(storeHandle, embedderHandle, {
        ...config,
        kbDir: layout.kbDir,
        imageRoot: layout.images,
        imageMinBytes: config.imageMinBytes
      }, logger, abortController.signal);
      lastScanAt = Date.now();
      scanCount++;
      lastError = null;
      return summary;
    } catch (error) {
      // 卸载/销毁触发的取消：不记错误、不抛给调用方，静默收尾
      if (abortController.signal.aborted) return { cancelled: true };
      lastError = error.message;
      logger?.warn(`[rag] 扫描失败: ${error.message}`);
      throw error;
    } finally {
      scanning = false;
    }
  }

  async function ingest(filePath) {
    const storeHandle = ensureStore();
    const embedderHandle = ensureEmbedder();
    const result = await ingestFile(storeHandle, embedderHandle, filePath, {
      ...config,
      kbDir: layout.kbDir,
      imageRoot: layout.images,
      imageMinBytes: config.imageMinBytes
    });
    lastScanAt = Date.now();
    scanCount++;
    lastError = null;
    return result;
  }

  async function upload(kbId, name, content, encoding = "text") {
    assertKbId(kbId);
    const storeHandle = ensureStore();
    const embedderHandle = ensureEmbedder();
    const result = await uploadDocument(storeHandle, embedderHandle, {
      ...config,
      kbDir: layout.kbDir,
      imageRoot: layout.images,
      imageMinBytes: config.imageMinBytes
    }, kbId, name, content, encoding);
    lastScanAt = Date.now();
    scanCount++;
    lastError = null;
    return result;
  }

  async function search(query, { kb = "", topK } = {}) {
    if (kb) assertKbId(kb);
    const storeHandle = ensureStore();
    const embedderHandle = ensureEmbedder();
    return runSearch(storeHandle, embedderHandle, query, {
      kb,
      topK: topK ?? config.topK,
      minScore: config.minScore,
      queryPrefix: config.queryPrefix,
      hybrid: config.hybrid,
      rrfK: config.rrfK,
      candidateK: config.candidateK,
      bm25K1: config.bm25K1,
      bm25B: config.bm25B,
      attachImages: config.attachImages,
      maxImagesPerResult: config.maxImagesPerResult,
      pptSlideScreenshotMode: config.pptSlideScreenshotMode,
      pptScreenshotWidth: config.pptScreenshotWidth,
      imageBase
    });
  }

  function status() {
    const counts = store ? store.counts() : { files: 0, chunks: 0 };
    const libreOfficePath = findLibreOffice(config.pptConverter);
    return {
      ok: true,
      enabled: config.enabled,
      dataDir: layout.dataDir,
      kbDir: layout.kbDir,
      db: layout.db,
      model: config.embeddingModel,
      modelReady: embedder?.isReady() ?? false,
      topK: config.topK,
      chunkSize: config.chunkSize,
      chunkOverlap: config.chunkOverlap,
      minChunkChars: config.minChunkChars,
      imageMinBytes: config.imageMinBytes,
      imageRoot: layout.images,
      attachImages: config.attachImages,
      maxImagesPerResult: config.maxImagesPerResult,
      minScore: config.minScore,
      hybrid: config.hybrid,
      rrfK: config.rrfK,
      candidateK: config.candidateK,
      timeoutMs: config.timeoutMs,
      bm25K1: config.bm25K1,
      bm25B: config.bm25B,
      maxFileBytes: config.maxFileBytes,
      libreOfficeAvailable: Boolean(libreOfficePath),
      libreOfficePath,
      pptSlideScreenshotMode: config.pptSlideScreenshotMode,
      pptScreenshotWidth: config.pptScreenshotWidth,
      embeddingDtype: config.embeddingDtype,
      files: counts.files,
      chunks: counts.chunks,
      kbs: store ? store.listKBs() : [],
      scanning,
      lastScanAt,
      lastError,
      scanCount
    };
  }

  function listDocuments(kbId) {
    if (kbId) assertKbId(kbId);
    ensureStore();
    return store.listDocuments(kbId);
  }

  function listChunks(docId) {
    docId = assertDocId(docId);
    ensureStore();
    const document = store.findDocument(docId);
    if (!document) throw new Error(`文档不存在: ${docId}`);
    return { document, chunks: store.listChunks(docId) };
  }

  function listKBs() {
    ensureStore();
    return store.listKBs();
  }

  function createKB(name) {
    ensureStore();
    return store.createKB(name);
  }

  function renameKB(kbId, name) {
    assertKbId(kbId);
    ensureStore();
    return store.renameKB(kbId, name);
  }

  function deleteKB(kbId) {
    assertKbId(kbId);
    ensureStore();
    for (const doc of store.listDocuments(kbId)) {
      removeImages(layout.images, kbId, doc.content_hash);
    }
    const deleted = store.deleteKB(kbId);
    // 清理该知识库的文档目录，避免残留孤儿文件
    const kbRoot = path.join(layout.kbDir, kbId);
    if (isInside(layout.kbDir, kbRoot)) {
      fs.rmSync(kbRoot, { recursive: true, force: true });
    }
    return deleted;
  }

  function removeDocument(docId) {
    docId = assertDocId(docId);
    ensureStore();
    const doc = store.findDocument(docId);
    if (doc) {
      removeImages(layout.images, doc.kb_id, doc.content_hash);
      // 只删除插件托管的源文件（位于 kbDir 内，UI 上传的文件）；
      // 通过 ingestFile 引入的外部文件只清索引，不碰原文件
      if (isInside(layout.kbDir, doc.path)) {
        fs.rmSync(doc.path, { force: true });
      }
    }
    return store.removeDocument(docId);
  }

  /**
   * 把检索结果里的图片相对路径解析为可伺服的文件（限 kb-images 目录，防穿越）。
   * @returns {{ abs: string, mime: string }}
   */
  function resolveImage(relPath) {
    const rel = String(relPath ?? "");
    if (!rel.startsWith("kb-images/") || rel.includes("\\")) {
      throw new Error("非法图片路径");
    }
    // rel 是相对 dataDir 的路径（如 kb-images/<kb>/<hash>/<file>）
    const abs = path.resolve(layout.dataDir, rel);
    const root = path.resolve(layout.dataDir);
    if (abs !== root && !abs.startsWith(root + path.sep)) {
      throw new Error("图片路径越界");
    }
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      throw new Error("图片不存在");
    }
    const ext = path.extname(abs).toLowerCase();
    const mime = ({
      ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif",
      ".webp": "image/webp", ".bmp": "image/bmp", ".tif": "image/tiff", ".tiff": "image/tiff", ".svg": "image/svg+xml"
    })[ext] ?? "application/octet-stream";
    return { abs, mime };
  }

  function start() {
    assertAlive();
    stopTimer();
    if (!config.enabled) return;
    // 启动时先扫一次（模型下载/加载也在这里触发）
    scan().catch((error) => logger?.warn(`[rag] 启动扫描失败: ${error.message}`));
    if (config.autoScan) {
      timer = setInterval(() => {
        scan().catch(() => { /* 错误已记录到 status.lastError */ });
      }, config.scanIntervalMs);
      timer.unref?.();
    }
  }

  function stop() {
    stopTimer();
  }

  /**
   * 卸载时调用：停止定时器、取消在途扫描、关闭 SQLite 连接。
   * 注册副作用全部回收后，运行时不再可被任何 API 使用。
   */
  function dispose() {
    if (disposed) return;
    disposed = true;
    stopTimer();
    abortController.abort();
    if (store) {
      try {
        store.close();
      } catch (error) {
        logger?.warn(`[rag] 关闭存储失败: ${error.message}`);
      }
      store = null;
    }
  }

  function stopTimer() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    updateConfig,
    setImageBase,
    validate,
    scan,
    ingest,
    upload,
    search,
    status,
    listDocuments,
    listChunks,
    listKBs,
    createKB,
    renameKB,
    deleteKB,
    removeDocument,
    resolveImage,
    start,
    stop,
    dispose
  };
}

/** 判断 target 是否位于 dir 之内（用于安全删除插件托管的文件） */
function isInside(dir, target) {
  const relative = path.relative(path.resolve(dir), path.resolve(target));
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}
