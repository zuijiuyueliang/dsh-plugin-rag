// 本地嵌入封装：transformers.js + ONNX 模型。
// 默认模型 Xenova/bge-small-zh-v1.5（512 维，CLS 池化，q8 量化）。
// - 未配置 modelDir：模型自动下载缓存到 <dataDir>/models（可离线复用）
// - 配置了 modelDir：只从该目录加载，不联网
import { env, pipeline } from "@huggingface/transformers";

const BATCH_SIZE = 32;

export function createEmbedder({ model, cacheDir, allowRemote, remoteHost, dtype }) {
  let extractorPromise = null;

  async function getExtractor() {
    if (!extractorPromise) {
      env.cacheDir = cacheDir;
      env.allowRemoteModels = allowRemote !== false;
      env.allowLocalModels = true;
      if (remoteHost) env.remoteHost = remoteHost;
      extractorPromise = pipeline("feature-extraction", model, { dtype: dtype ?? "q8" });
      await extractorPromise; // 提前触发，让下载/加载错误尽早暴露
    }
    return extractorPromise;
  }

  return {
    model,
    cacheDir,
    /** 模型是否已加载完成（状态 API 用） */
    isReady() {
      return extractorPromise !== null;
    },
    /** 批量嵌入（内部按 32 条分批），返回 number[][] */
    async embed(texts, queryPrefix = "") {
      if (texts.length === 0) return [];
      const extractor = await getExtractor();
      const prefixed = queryPrefix ? texts.map((t) => `${queryPrefix}${t}`) : texts;
      const results = [];
      for (let i = 0; i < prefixed.length; i += BATCH_SIZE) {
        const batch = prefixed.slice(i, i + BATCH_SIZE);
        const output = await extractor(batch, { pooling: "cls", normalize: true });
        results.push(...output.tolist());
      }
      return results;
    }
  };
}
