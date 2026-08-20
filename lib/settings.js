// 配置 schema 与默认值。
// DSH 的 settings 服务会把这个命名空间渲染成 Web 设置页表单，
// 用户可在 ~/.dsh/settings.yaml 的 rag: 顶层键下覆盖。
import z from "@deepseek-ai/schemastery";

/** 设置命名空间，必须匹配 /^[a-z][a-z0-9-]*$/ */
export const RAG_NAMESPACE = "rag";

/** 与 settings.yaml 顶层键对应的 schema */
export const RagSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  // dataDir 为空时使用默认值 ~/.dsh/rag-kb（见 paths.js）
  dataDir: z.string().default(""),
  // kbDir 为空时使用 <dataDir>/kb-docs
  kbDir: z.string().default(""),
  chunkSize: z.natural().min(100).max(2000).default(500),
  chunkOverlap: z.natural().min(0).max(500).default(60),
  minChunkChars: z.natural().min(10).max(200).default(50),
  topK: z.natural().min(1).max(10).default(5),
  minScore: z.number().min(0).max(1).default(0.25),
  hybrid: z.boolean().default(true),
  rrfK: z.natural().min(1).max(100).default(60),
  candidateK: z.natural().min(5).max(200).default(20),
  timeoutMs: z.natural().min(1000).max(600000).default(120000),
  bm25K1: z.number().min(0.1).max(3).default(1.5),
  bm25B: z.number().min(0).max(1).default(0.75),
  embeddingDtype: z.string().default("q8"),
  attachImages: z.boolean().default(true),
  maxImagesPerResult: z.natural().min(0).max(10).default(2),
  imageMinBytes: z.natural().min(0).max(20 * 1024 * 1024).default(0),
  includePptNotes: z.boolean().default(true),
  pptConverter: z.string().default(""),
  pptConvertTimeoutMs: z.natural().min(1000).max(600000).default(120000),
  pptSlideScreenshotMode: z.string().default("accurate"),
  pptScreenshotWidth: z.natural().min(800).max(3840).default(1600),
  autoScan: z.boolean().default(true),
  scanIntervalMs: z.natural().min(5000).default(60000),
  embeddingModel: z.string().default("Xenova/bge-small-zh-v1.5"),
  // 模型下载源：国内网络建议 hf-mirror.com；可改回 https://huggingface.co
  remoteHost: z.string().default("https://hf-mirror.com"),
  // modelDir 非空时离线加载该目录下的模型缓存（不联网）
  modelDir: z.string().default(""),
  queryPrefix: z.string().default("为这个句子生成表示以用于检索相关文章："),
  maxFileBytes: z.natural().min(1024).max(64 * 1024 * 1024).default(32 * 1024 * 1024)
});

/** 代码内使用的默认值（settings 服务不可用时的兜底） */
export const DEFAULT_RAG_CONFIG = {
  enabled: true,
  dataDir: "",
  kbDir: "",
  chunkSize: 500,
  chunkOverlap: 60,
  minChunkChars: 50,
  topK: 5,
  minScore: 0.25,
  hybrid: true,
  rrfK: 60,
  candidateK: 20,
  timeoutMs: 120000,
  bm25K1: 1.5,
  bm25B: 0.75,
  embeddingDtype: "q8",
  attachImages: true,
  maxImagesPerResult: 2,
  imageMinBytes: 0,
  includePptNotes: true,
  pptConverter: "",
  pptConvertTimeoutMs: 120000,
  pptSlideScreenshotMode: "accurate",
  pptScreenshotWidth: 1600,
  autoScan: true,
  scanIntervalMs: 60000,
  embeddingModel: "Xenova/bge-small-zh-v1.5",
  remoteHost: "https://hf-mirror.com",
  modelDir: "",
  queryPrefix: "为这个句子生成表示以用于检索相关文章：",
  maxFileBytes: 32 * 1024 * 1024
};
