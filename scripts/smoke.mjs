// 端到端自检（不依赖 DSH）：分块 → 嵌入 → 入库 → 检索。
// 首次运行需要联网下载模型（约 100MB），可先执行 npm run download-model。
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { openStore } from "../lib/storage.js";
import { createEmbedder } from "../lib/embedder.js";
import { scanKnowledgeBase, uploadDocument } from "../lib/ingest.js";
import { fileURLToPath } from "node:url";
import { search, formatSearchResult } from "../lib/retriever.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rag-smoke-"));
const store = openStore(path.join(tmp, "kb.sqlite"));
const kb = store.createKB("示例库");
const docsDir = path.join(tmp, "docs");
const kbDir = path.join(docsDir, kb.id);
fs.mkdirSync(kbDir, { recursive: true });
fs.writeFileSync(path.join(kbDir, "示例.md"), `
# 数据库

## 连接池

连接池默认配置在 config/application.yml，maxActive 默认值为 20。

## 慢查询

慢查询日志输出到 logs/slow-sql.log，超过 1 秒的 SQL 会被记录。
`.trim());

const cfg = {
  kbDir: docsDir,
  imageRoot: path.join(tmp, "images"),
  imageMinBytes: 0,
  chunkSize: 500,
  chunkOverlap: 60,
  maxFileBytes: 2 * 1024 * 1024
};
const embedder = createEmbedder({
  model: "Xenova/bge-small-zh-v1.5",
  cacheDir: path.join(tmp, "models"),
  allowRemote: true,
  remoteHost: process.env.RAG_REMOTE_HOST ?? "https://hf-mirror.com"
});

console.log("[rag] 扫描入库...");
const summary = await scanKnowledgeBase(store, embedder, cfg, console);
console.log("[rag] 入库汇总:", summary);

console.log("[rag] 检索「连接池默认配置是什么」...");
const result = await search(store, embedder, "连接池默认配置是什么", {
  kb: kb.id,
  topK: 3,
  minScore: 0.25,
  queryPrefix: "为这个句子生成表示以用于检索相关文章："
});

if (result.total === 0) {
  console.error("[rag] 失败：未检索到任何结果");
  process.exit(1);
}
console.log(formatSearchResult(result));

console.log("[rag] 测试全库检索（不指定 kb）…");
const all = await search(store, embedder, "连接池默认配置是什么", {
  topK: 3,
  minScore: 0.25,
  queryPrefix: "为这个句子生成表示以用于检索相关文章："
});
if (all.total === 0 || !all.results[0].kb_name) {
  console.error("[rag] 失败：全库检索未返回 kb_name");
  process.exit(1);
}
console.log(`[rag] 全库检索命中 ${all.total} 条，来源知识库: ${all.results[0].kb_name} (${all.results[0].kb})`);

console.log("[rag] 测试上传文档…");
const up = await uploadDocument(store, embedder, cfg, kb.id, "部署手册.md", "# 部署\n\n发布分三步：构建制品、备份数据库、滚动更新。");
const stats = store.listKBs().find((k) => k.id === kb.id);
console.log("[rag] 上传结果:", up, "；该库文档数:", stats.documents);
if (stats.documents !== 2) {
  console.error("[rag] 失败：上传后文档数应为 2");
  process.exit(1);
}

console.log("[rag] 测试 DOCX / PDF 解析与图片提取…");
const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "test", "fixtures");
const docxB64 = fs.readFileSync(path.join(fixtures, "sample.docx")).toString("base64");
const pdfB64 = fs.readFileSync(path.join(fixtures, "sample.pdf")).toString("base64");
await uploadDocument(store, embedder, cfg, kb.id, "操作手册.docx", docxB64, "base64");
await uploadDocument(store, embedder, cfg, kb.id, "说明书.pdf", pdfB64, "base64");
const after = store.listKBs().find((k) => k.id === kb.id);
console.log("[rag] 上传后文档数:", after.documents);
if (after.documents !== 4) {
  console.error("[rag] 失败：上传 docx/pdf 后文档数应为 4");
  process.exit(1);
}

const docxSearch = await search(store, embedder, "高级设置 开启调试模式", {
  topK: 3, minScore: 0.1, queryPrefix: "为这个句子生成表示以用于检索相关文章：", imageBase: "http://127.0.0.1:3080"
});
const withImages = docxSearch.results.find((r) => r.images && r.images.length > 0);
if (!withImages) {
  console.error("[rag] 失败：DOCX 检索结果应带图片");
  process.exit(1);
}
console.log(`[rag] DOCX 检索命中图片: ${withImages.images[0].path} (caption: ${withImages.images[0].caption ?? "无"})`);
if (!withImages.images[0].path.startsWith("http://")) {
  console.error("[rag] 失败：图片路径应为绝对地址");
  process.exit(1);
}

const pdfSearch = await search(store, embedder, "Connection pool config", {
  topK: 3, minScore: 0.1, queryPrefix: "为这个句子生成表示以用于检索相关文章："
});
const pdfWithImages = pdfSearch.results.find((r) => r.images && r.images.length > 0);
if (!pdfWithImages) {
  console.error("[rag] 失败：PDF 检索结果应带图片");
  process.exit(1);
}
console.log(`[rag] PDF 检索命中图片（第 ${pdfWithImages.images[0].page} 页）`);
console.log("[rag] smoke test OK");
