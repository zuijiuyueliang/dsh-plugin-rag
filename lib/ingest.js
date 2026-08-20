// 入库管道：扫描知识库目录 → 解析（md/txt/docx/pdf/ppt/pptx）→ 分块 → 图片落盘 →
// 批量嵌入 → 事务写入。增量：按 mtime + size 跳过未变化文件；删除自动清理。
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { parseFile } from "./parser.js";
import { chunkDocument } from "./chunker.js";
import { assertKbId } from "./brands.js";
import { saveImages, removeImages } from "./image-store.js";
import { chunkStructuredDocument, preprocessDocument } from "./preprocess.js";

const DOC_EXTENSIONS = new Set([".md", ".markdown", ".txt", ".docx", ".pdf", ".ppt", ".pptx"]);

/** 扫描被取消（插件卸载/运行时销毁）时抛出，供 runtime 静默吞掉 */
export class ScanCancelledError extends Error {
  code = "RAG_SCAN_CANCELLED";
  constructor() {
    super("扫描已取消");
  }
}

function throwIfCancelled(signal) {
  if (signal?.aborted) throw new ScanCancelledError();
}

/** 扫描全部知识库目录（每个 KB 一个子目录，递归），返回增量汇总 */
export async function scanKnowledgeBase(store, embedder, cfg, logger, signal) {
  const kbDir = cfg.kbDir;
  fs.mkdirSync(kbDir, { recursive: true });
  const summary = { scanned: 0, added: 0, updated: 0, skipped: 0, removed: 0, failed: 0, errors: [] };

  for (const kb of store.listKBs()) {
    throwIfCancelled(signal);
    const kbRoot = path.join(kbDir, kb.id);
    fs.mkdirSync(kbRoot, { recursive: true });
    const files = await listDocFiles(kbRoot);
    for (const file of files) {
      throwIfCancelled(signal);
      summary.scanned++;
      try {
        const stat = fs.statSync(file);
        if (stat.size > cfg.maxFileBytes) {
          summary.skipped++;
          continue;
        }
        const mtimeMs = Math.round(stat.mtimeMs);
        const existing = store.findDocumentByPath(file);
        if (existing && existing.status === "indexed" && existing.size === stat.size && existing.mtime_ms === mtimeMs) {
          summary.skipped++;
          continue;
        }
      const result = await ingestDocument(store, embedder, file, kb.id, cfg);
        if (result.skipped) {
          summary.skipped++;
          continue;
        }
        // 内容哈希变化时清理旧图片目录
        if (existing && existing.content_hash && existing.content_hash !== result.contentHash) {
          removeImages(cfg.imageRoot, kb.id, existing.content_hash);
        }
        summary[existing ? "updated" : "added"]++;
        if (result.warnings?.length) {
          summary.warnings ??= [];
          summary.warnings.push(...result.warnings.map((message) => ({ file, message })));
          for (const message of result.warnings) logger?.warn(`[rag] ${path.basename(file)}: ${message}`);
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        summary.failed++;
        summary.errors.push({ file, message: error.message });
        store.markFailed(file, error.message);
        logger?.warn(`[rag] 索引失败 ${file}: ${error.message}`);
      }
    }

    // 清理该 KB 下已删除的文件（含图片目录）
    const known = new Set(files.map((f) => path.resolve(f)));
    for (const doc of store.listDocuments(kb.id)) {
      if (doc.status === "indexed" && !known.has(path.resolve(doc.path)) && isInside(kbRoot, doc.path)) {
        removeImages(cfg.imageRoot, kb.id, doc.content_hash);
        store.removeDocument(doc.id);
        summary.removed++;
      }
    }
  }
  throwIfCancelled(signal);
  return summary;
}

/** 索引单个文件（HTTP API 用，路径可以是知识库目录外的绝对路径） */
export async function ingestFile(store, embedder, filePath, cfg, kbId = "default", signal) {
  throwIfCancelled(signal);
  assertKbId(kbId);
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) throw new Error("路径不是文件");
  if (stat.size > cfg.maxFileBytes) throw new Error(`文件超过大小上限 ${cfg.maxFileBytes} 字节`);
  return ingestDocument(store, embedder, filePath, kbId, cfg);
}

/**
 * UI 上传入口：把用户选择的文件名 + 内容写入对应知识库目录并索引。
 * encoding 为 "base64" 时按二进制解码（pdf/docx），否则按 UTF-8 文本。
 */
export async function uploadDocument(store, embedder, cfg, kbId, name, content, encoding = "text") {
  assertKbId(kbId);
  if (!store.findKB(kbId)) throw new Error(`知识库不存在: ${kbId}`);
  const safeName = sanitizeDocName(name);
  const dir = path.join(cfg.kbDir, kbId);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, safeName);
  const buffer = encoding === "base64" ? Buffer.from(content, "base64") : Buffer.from(content, "utf8");
  if (buffer.length > cfg.maxFileBytes) {
    throw new Error(`文件超过大小上限 ${cfg.maxFileBytes} 字节`);
  }
  fs.writeFileSync(filePath, buffer);
  return ingestDocument(store, embedder, filePath, kbId, cfg);
}

/** 单篇文档完整入库：解析 → 分块 → 图片落盘 → 嵌入 → 事务写入 */
async function ingestDocument(store, embedder, filePath, kbId, cfg) {
  const content = fs.readFileSync(filePath);
  const parsed = preprocessDocument(await parseFile(filePath, content, {
    imageMinBytes: cfg.imageMinBytes ?? 0,
    includePptNotes: cfg.includePptNotes ?? true,
    pptConverter: cfg.pptConverter ?? "",
    pptConvertTimeoutMs: cfg.pptConvertTimeoutMs ?? 120000,
    pptSlideScreenshotMode: cfg.pptSlideScreenshotMode ?? "accurate",
    pptScreenshotWidth: cfg.pptScreenshotWidth ?? 1600
  }));
  const chunkOptions = {
    chunkSize: cfg.chunkSize,
    chunkOverlap: cfg.chunkOverlap,
    minChunkChars: cfg.minChunkChars
  };
  const chunks = parsed.structure
    ? chunkStructuredDocument(parsed.structure, chunkOptions)
    : chunkDocument(parsed.text, parsed.format, chunkOptions);
  if (chunks.length === 0) return { skipped: true };

  const contentHash = sha256(content);
  const imageRefs = saveImages(cfg.imageRoot, kbId, contentHash, parsed.images);
  const refBySeq = new Map(imageRefs.map((r) => [r.seq, r]));
  const vectors = await embedder.embed(chunks.map((c) => c.content));
  const stat = fs.statSync(filePath);
  const docId = store.replaceDocument({
    kbId,
    path: filePath,
    title: path.basename(filePath),
    format: parsed.format,
    size: stat.size,
    mtimeMs: Math.round(stat.mtimeMs),
    contentHash,
    chunks: chunks.map((c, i) => ({
      seq: c.seq,
      content: c.content,
      headingPath: c.headingPath,
      page: c.page ?? null,
      embedding: vectors[i],
      contentHash: sha256(c.content),
      images: (c.images ?? []).map((seq) => refBySeq.get(seq)).filter(Boolean)
    }))
  });
  return { docId, chunks: chunks.length, contentHash, ...(parsed.warnings?.length ? { warnings: parsed.warnings } : {}) };
}

// ── 内部工具 ──────────────────────────────────────────────

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function isInside(dir, target) {
  const relative = path.relative(path.resolve(dir), path.resolve(target));
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

async function listDocFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...await listDocFiles(full));
    } else if (entry.isFile() && DOC_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

function sanitizeDocName(name) {
  const raw = String(name ?? "");
  const base = path.basename(raw);
  if (!base || base !== raw || base.includes("\\") || base.includes("/")) {
    throw new Error("非法的文件名（不允许路径分隔符）");
  }
  const ext = path.extname(base).toLowerCase();
  if (!DOC_EXTENSIONS.has(ext)) throw new Error(`仅支持 ${[...DOC_EXTENSIONS].join(" / ")} 文件`);
  if (base.length > 200) throw new Error("文件名过长");
  return base;
}
