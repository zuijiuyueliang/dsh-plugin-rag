// 预下载嵌入模型到 <dataDir>/models（默认 ~/.dsh/rag-kb/models）。
// 用法: node scripts/download-model.mjs [dataDir] [model]
import os from "node:os";
import path from "node:path";
import { env, pipeline } from "@huggingface/transformers";

const dataDir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(os.homedir(), ".dsh", "rag-kb");
const model = process.argv[3] ?? "Xenova/bge-small-zh-v1.5";
const remoteHost = process.env.RAG_REMOTE_HOST ?? "https://hf-mirror.com";
const cacheDir = path.join(dataDir, "models");

env.cacheDir = cacheDir;
env.remoteHost = remoteHost;
console.log(`[rag] 下载模型 ${model}（源: ${remoteHost}）→ ${cacheDir}`);

const extractor = await pipeline("feature-extraction", model, { dtype: "q8" });
const output = await extractor(["预热句子"], { pooling: "cls", normalize: true });
const dims = output.tolist()[0].length;
console.log(`[rag] 完成，向量维度: ${dims}`);
