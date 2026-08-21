// 预处理层（SIR 试点）：把解析器结构化输出转换为分块器可消费的文本流。
// 当前仅 PPT/PPTX 产出 SIR；其他格式继续兼容原有 { text, images } 契约。
import { imgToken, pageToken } from "./tokens.js";

export const SIR_VERSION = 1;

export function preprocessDocument(parsed) {
  if (!parsed?.structure) return parsed;
  const structure = validateSir(parsed.structure);
  return {
    ...parsed,
    text: renderSirText(structure),
    structure
  };
}

export function validateSir(structure) {
  if (structure.kind !== "sir" || structure.version !== SIR_VERSION) {
    throw new Error(`[rag] 不支持的结构化文档版本: ${structure?.kind ?? "unknown"}/${structure?.version ?? "unknown"}`);
  }
  if (!Array.isArray(structure.pages)) throw new Error("[rag] SIR pages 必须是数组");
  for (const page of structure.pages) {
    if (!Number.isInteger(page.page) || page.page < 1 || !Array.isArray(page.blocks)) {
      throw new Error("[rag] SIR page 格式非法");
    }
    for (const block of page.blocks) validateBlock(block);
  }
  return structure;
}

export function renderSirText(structure) {
  return structure.pages.map(renderSirPage).filter(Boolean).join("\n\n");
}

/** PPT/PPTX 以页为不可拆分单元：一页固定一个 chunk，该页全部图片共同映射到此 chunk。 */
export function chunkStructuredDocument(structure, _options) {
  validateSir(structure);
  const chunks = [];
  for (let pageIndex = 0; pageIndex < structure.pages.length; pageIndex++) {
    const page = structure.pages[pageIndex];
    if (pageIndex === structure.pages.length - 1 && isGenericClosingPage(page)) continue;
    const title = page.blocks.find((block) => block.type === "text" && block.role === "title")?.text ?? "";
    const images = [...new Set(page.blocks.filter((block) => block.type === "image").map((block) => block.imageSeq))];
    const content = renderSirPage(page)
      .replace(/⟦page:\d+⟧/g, "")
      .replace(/⟦img:\d+⟧/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (!content) continue;
    chunks.push({
      content,
      headingPath: title,
      seq: chunks.length,
      page: page.page,
      ...(images.length ? { images } : {})
    });
  }
  return chunks;
}

function isGenericClosingPage(page) {
  if (page.blocks.some((block) => block.type !== "text")) return false;
  const text = page.blocks.map((block) => block.text).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  return text.length > 0 && text.length <= 500 && /(?:thank\s*you|谢谢|感谢)/i.test(text);
}

function renderSirPage(page) {
  const paragraphs = [];
  for (const block of page.blocks) {
    if (block.type === "text" && block.text) paragraphs.push(block.text);
    // caption 进入可检索文本，图片 token 紧跟 caption；长页切块后图片仍归属于附近语义块。
    else if (block.type === "image") paragraphs.push(`图片：${block.caption || "本页相关图片"}${imgToken(block.imageSeq)}`);
    else if (block.type === "chart" && block.text) paragraphs.push(`图表：${block.text}`);
    else if (block.type === "note" && block.text) paragraphs.push(`演讲者备注：${block.text}`);
  }
  return `${pageToken(page.page)}\n${paragraphs.join("\n\n")}`.trim();
}

function validateBlock(block) {
  const types = new Set(["text", "image", "chart", "note"]);
  if (!block || !types.has(block.type)) throw new Error(`[rag] SIR block 类型非法: ${block?.type ?? "unknown"}`);
  if (block.type === "image") {
    if (!Number.isInteger(block.imageSeq) || block.imageSeq < 0) throw new Error("[rag] SIR imageSeq 非法");
  } else if (typeof block.text !== "string") {
    throw new Error(`[rag] SIR ${block.type}.text 必须是字符串`);
  }
}
