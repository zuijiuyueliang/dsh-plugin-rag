// 数据目录解析：默认全部放在 ~/.dsh/rag-kb 下，与 DSH 自身配置同域。
import os from "node:os";
import path from "node:path";

export function defaultDataDir() {
  return path.join(os.homedir(), ".dsh", "rag-kb");
}

/** 由 dataDir / kbDir 配置解析出完整的数据布局 */
export function resolveLayout(config) {
  const dataDir = path.resolve(config.dataDir || defaultDataDir());
  return {
    dataDir,
    kbDir: path.resolve(config.kbDir || path.join(dataDir, "kb-docs")),
    db: path.join(dataDir, "kb.sqlite"),
    images: path.join(dataDir, "kb-images"),
    models: path.join(dataDir, "models"),
    logs: path.join(dataDir, "logs")
  };
}
