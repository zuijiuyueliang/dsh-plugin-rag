// 文档解析入口（P2：md/txt/docx/pdf/ppt/pptx）。
// 返回 { format, text, images }：
// - text：带图片/页码占位符的纯文本流（占位符见 tokens.js）
// - images：[{ seq, bytes, mime, page, alt }]，seq 与 text 中的 ⟦img:seq⟧ 对应
import path from "node:path";
import { parseDocx } from "./parsers/docx.js";
import { parsePdf } from "./parsers/pdf.js";
import { parsePptx } from "./parsers/pptx.js";
import { parsePpt } from "./parsers/ppt.js";

/**
 * @param {string} filePath
 * @param {Buffer|string} content 文本文件可为 string；docx/pdf/ppt/pptx 需要 Buffer/Uint8Array
 * @param {{ imageMinBytes?: number, includePptNotes?: boolean, pptConverter?: string, pptConvertTimeoutMs?: number }} [options]
 */
export async function parseFile(filePath, content, options = {}) {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".md":
    case ".markdown":
      return { format: "md", text: stripFrontMatter(toText(content)), images: [] };
    case ".txt":
      return { format: "txt", text: toText(content), images: [] };
    case ".docx":
      return parseDocx(toBuffer(content), options);
    case ".pdf":
      return parsePdf(toBuffer(content), options);
    case ".pptx":
      return parsePptx(toBuffer(content), options);
    case ".ppt":
      return parsePpt(toBuffer(content), options);
    default:
      throw new Error(`不支持的格式: ${ext || "(无扩展名)"}（支持 .md / .txt / .docx / .pdf / .ppt / .pptx）`);
  }
}

function toBuffer(content) {
  if (Buffer.isBuffer(content)) return content;
  if (content instanceof Uint8Array) return Buffer.from(content);
  throw new TypeError("[rag] docx/pdf/ppt/pptx 解析需要二进制内容（Buffer）");
}

function toText(content) {
  return Buffer.isBuffer(content) || content instanceof Uint8Array ? Buffer.from(content).toString("utf8") : String(content);
}

/** 去掉 Markdown YAML front matter（--- ... --- 头部） */
export function stripFrontMatter(text) {
  const m = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return m ? text.slice(m[0].length) : text;
}
