// 检索编排与结果格式化。
// P1（当前）：混合检索 = 向量（语义）+ BM25（关键词）双路召回 → RRF 融合。
export async function search(
  store,
  embedder,
  query,
  { kb = "", topK = 5, minScore = 0.25, queryPrefix = "", hybrid = true, rrfK = 60, candidateK = 20, bm25K1 = 1.5, bm25B = 0.75, attachImages = true, maxImagesPerResult = 2, imageBase = "" } = {}
) {
  const [queryVector] = await embedder.embed([query], queryPrefix);
  const denseHits = store.searchVectors(queryVector, { kb, topK: candidateK, minScore });
  const sparseHits = hybrid ? store.searchSparse(query, { kb, topK: candidateK, k1: bm25K1, b: bm25B }) : [];
  const fused = fuseRankedHits(denseHits, sparseHits, rrfK);
  // 稀疏独有命中没有向量详情，回查补齐展示字段
  const missing = fused.filter((h) => !h.content).map((h) => h.chunkId);
  if (missing.length > 0) {
    const details = new Map(store.getChunkDetails(missing).map((d) => [d.chunkId, d]));
    for (const hit of fused) {
      if (!hit.content) Object.assign(hit, details.get(hit.chunkId) ?? {});
    }
  }
  // 文本与图片可能因长度切分落在同页不同 chunk；检索时恢复页级图文上下文。
  for (const hit of fused) {
    if (hit.docId && hit.page) hit.images = mergeImages(hit.images, store.getPageImages(hit.docId, hit.page));
  }
  const results = fused.filter((h) => h.content).slice(0, topK).map((hit) => ({
    chunk_id: hit.chunkId,
    score: hit.score,
    ...(hit.denseScore !== undefined ? { dense_score: hit.denseScore } : {}),
    ...(hit.sparseScore !== undefined ? { sparse_score: hit.sparseScore } : {}),
    content: hit.content,
    source: {
      title: hit.title,
      path: hit.path,
      ...(hit.headingPath ? { heading_path: hit.headingPath } : {}),
      ...(hit.page ? { page: hit.page } : {})
    },
    kb: hit.kbId,
    ...(hit.kbName ? { kb_name: hit.kbName } : {}),
    ...(attachImages && hit.images?.length ? { images: projectImages(hit.images, maxImagesPerResult, imageBase) } : {})
  }));
  if (results.length === 0) {
    return {
      query,
      kb,
      total: 0,
      message: "知识库中没有相关内容，请勿编造，可以建议用户补充文档。",
      results: []
    };
  }
  return { query, kb, total: results.length, results };
}

/** 把检索结果渲染成模型可读的文本（带 [n] 引用编号） */
export function formatSearchResult(value) {
  if (value.total === 0) {
    return `知识库检索未找到相关内容（kb: ${value.kb}）。${value.message ?? ""}`;
  }
  const lines = value.results.map((r, i) => {
    const heading = r.source.heading_path ? ` › ${r.source.heading_path}` : "";
    const kbLabel = r.kb_name ? `${r.kb_name} / ` : "";
    const pageLabel = r.source.page ? `（第 ${r.source.page} 页）` : "";
    const channels = [
      `融合 ${r.score.toFixed(3)}`,
      ...(r.dense_score !== undefined ? [`语义 ${r.dense_score.toFixed(2)}`] : []),
      ...(r.sparse_score !== undefined ? [`关键词 ${r.sparse_score.toFixed(1)}`] : [])
    ].join(" | ");
    const imageLines = (r.images ?? []).map((img) => [
      `- 图片类型：${img.kind || "original"}；优先级：${img.priority ?? 0}`,
      `![${img.caption || `相关图片${img.page ? `（第 ${img.page} 页）` : ""}`}](${img.path})`
    ].join("\n"));
    const tail = imageLines.length
      ? `\n\n相关图片（回答时保留相关图片的 Markdown；slide-screenshot 优先）：\n${imageLines.join("\n")}`
      : "";
    return `[${i + 1}] 来源：${kbLabel}${r.source.title}${heading}${pageLabel} (${channels})\n${r.content}${tail}`;
  });
  return `知识库检索结果（query: "${value.query}", kb: ${value.kb}，共 ${value.total} 条）:\n\n${lines.join("\n\n")}`;
}

/**
 * RRF（Reciprocal Rank Fusion）：按排名融合多路召回结果。
 * score = Σ 1/(rrfK + rank)。两路都没有的块不进结果。
 */
export function fuseRankedHits(denseHits, sparseHits, rrfK = 60) {
  const byChunk = new Map();
  const ensure = (chunkId) => {
    let entry = byChunk.get(chunkId);
    if (!entry) {
      entry = { chunkId, score: 0, content: "", headingPath: "", title: "", path: "", kbId: "" };
      byChunk.set(chunkId, entry);
    }
    return entry;
  };

  denseHits.forEach((hit, index) => {
    const entry = ensure(hit.chunkId);
    entry.content = hit.content;
    entry.docId = hit.docId;
    entry.headingPath = hit.headingPath;
    entry.title = hit.title;
    entry.path = hit.path;
    entry.kbId = hit.kbId;
    entry.kbName = hit.kbName;
    entry.images = hit.images;
    entry.page = hit.page;
    entry.denseScore = hit.score;
    entry.score += 1 / (rrfK + index + 1);
  });
  sparseHits.forEach((hit, index) => {
    const entry = ensure(hit.chunkId);
    entry.sparseScore = hit.score;
    entry.score += 1 / (rrfK + index + 1);
  });

  return [...byChunk.values()]
    .sort((a, b) => b.score - a.score || (b.denseScore ?? -1) - (a.denseScore ?? -1));
}

function mergeImages(primary = [], siblings = []) {
  const byRel = new Map();
  for (const image of [...primary, ...siblings]) if (image?.rel && !byRel.has(image.rel)) byRel.set(image.rel, image);
  return [...byRel.values()];
}

/** 图片引用 → 可展示/可传输形状（路径为 /rag/image 伺服地址） */
function projectImages(refs, max, imageBase) {
  return [...refs].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0)).slice(0, max).map((img) => ({
    path: `${imageBase || ""}/rag/image?path=${encodeURIComponent(img.rel)}`,
    ...(img.page ? { page: img.page } : {}),
    ...(img.caption ? { caption: img.caption } : {}),
    ...(img.kind ? { kind: img.kind } : {}),
    ...(img.priority ? { priority: img.priority } : {})
  }));
}
