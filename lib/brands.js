// 跨边界标识符的"品牌"层（JS 运行时守卫）：
// 由于 JS 没有编译期品牌类型，用「集中校验 + 单一构造/解析入口」保证
// 任何跨层传递的 id 都经过合法性检查，裸字符串不能直接当 id 用。
// 未来若迁移 TypeScript，把这里的模式替换为真正的品牌类型（KbId/ChunkId/DocId）。

/** 知识库 id：default 或 kb_<hex>（createKB 生成） */
export const KB_ID_PATTERN = /^(default|kb_[0-9a-f]{6,16})$/;

/** 切片 id：c_<正整数>（存储层构造） */
export const CHUNK_ID_PATTERN = /^c_[1-9]\d*$/;

export function isKbId(value) {
  return typeof value === "string" && KB_ID_PATTERN.test(value);
}

/**
 * 校验并把值提升为知识库 id（品牌化入口）。
 * @returns {string} 校验通过的 id
 * @throws {TypeError} 非法 id
 */
export function assertKbId(value, label = "kb") {
  if (!isKbId(value)) {
    throw new TypeError(`[rag] ${label} 必须是合法的知识库 id（default 或 kb_ 开头），实际值: ${JSON.stringify(value)}`);
  }
  return value;
}

export function isChunkId(value) {
  return typeof value === "string" && CHUNK_ID_PATTERN.test(value);
}

export function assertChunkId(value, label = "chunk_id") {
  if (!isChunkId(value)) {
    throw new TypeError(`[rag] ${label} 必须是合法的切片 id（c_ 开头），实际值: ${JSON.stringify(value)}`);
  }
  return value;
}

/** 数字切片主键 → 品牌切片 id（唯一构造入口） */
export function chunkIdFromNumber(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n < 1) {
    throw new TypeError(`[rag] 非法的切片主键: ${JSON.stringify(id)}`);
  }
  return `c_${n}`;
}

/** 品牌切片 id → 数字主键（唯一解析入口） */
export function chunkIdToNumber(chunkId) {
  return Number(assertChunkId(chunkId).slice(2));
}

export function isDocId(value) {
  return (typeof value === "number" && Number.isInteger(value) && value >= 1) ||
    (typeof value === "string" && /^[1-9]\d*$/.test(value));
}

/** 文档 id（正整数）。返回标准化数字。 */
export function assertDocId(value, label = "docId") {
  if (!isDocId(value)) {
    throw new TypeError(`[rag] ${label} 必须是正整数，实际值: ${JSON.stringify(value)}`);
  }
  return Number(value);
}
