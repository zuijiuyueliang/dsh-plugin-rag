// 老式 PPT（MS-PPT / OLE）纯 Node 降级解析。
// 目标是在没有 Office 转换器时保底提取文本和常见栅格图片；页序/版式精度不如转换后的 PPTX。
import CFB from "cfb";
import { createHash } from "node:crypto";
import { renderSirText } from "../preprocess.js";
import { renderSlideSnapshot } from "../slide-renderer.js";

const TEXT_CHARS_ATOM = 4000;
const TEXT_BYTES_ATOM = 4008;
const CSTRING = 4026;
const SLIDE_CONTAINER = 1006;

export async function parseBinaryPpt(buffer, { pptSlideScreenshotMode = "accurate" } = {}) {
  let cfb;
  try {
    cfb = CFB.read(buffer, { type: "buffer" });
  } catch (error) {
    throw new Error(`OLE 容器无法读取: ${error.message}`);
  }
  const documentEntry = CFB.find(cfb, "PowerPoint Document");
  if (!documentEntry?.content) throw new Error("OLE 中缺少 PowerPoint Document 流");

  const pages = extractTextPages(Buffer.from(documentEntry.content));
  const picturesEntry = CFB.find(cfb, "Pictures");
  const extracted = picturesEntry?.content ? extractPictures(Buffer.from(picturesEntry.content)) : [];
  const images = extracted.map((image, seq) => ({ ...image, seq, page: 1, alt: `PPT 内嵌图片 ${seq + 1}` }));
  if (pages.length === 0) pages.push({ page: 1, blocks: [] });
  for (const image of images) {
    pages[0].blocks.push({ type: "image", imageSeq: image.seq, caption: image.alt });
  }
  if (images.length > 1 && pptSlideScreenshotMode === "approximate") {
    const renderItems = [];
    const text = pages[0].blocks.filter((block) => block.type === "text").map((block) => block.text).join("\n");
    if (text) renderItems.push({ kind: "text", role: "body", text, x: 50000, y: 50000, width: 11800000, height: 1500000, fontSize: 20 });
    const cols = 2;
    const cellWidth = 5600000;
    const cellHeight = 2300000;
    images.forEach((image, index) => renderItems.push({
      kind: "image", bytes: image.bytes,
      x: 250000 + (index % cols) * 5900000,
      y: 1800000 + Math.floor(index / cols) * 2450000,
      width: cellWidth, height: cellHeight
    }));
    const bytes = await renderSlideSnapshot(renderItems, {});
    const seq = images.length;
    const caption = "老式 PPT 多图整体预览（降级重绘）";
    images.push({ seq, bytes, mime: "image/png", page: 1, alt: caption, kind: "slide-screenshot", priority: 100 });
    pages[0].blocks.unshift({ type: "image", imageSeq: seq, caption, kind: "slide-screenshot", priority: 100 });
  }
  if (!pages.some((page) => page.blocks.some((block) => block.type === "text")) && images.length === 0) {
    throw new Error("OLE PPT 中未提取到可索引的文本或图片");
  }
  const structure = { kind: "sir", version: 1, format: "ppt", pages };
  return {
    format: "ppt",
    text: renderSirText(structure),
    images,
    structure,
    conversion: "ole-fallback",
    warnings: [pptSlideScreenshotMode === "approximate"
      ? "使用 OLE 降级解析：文本和图片可索引，多图总览为近似重绘，但页码、版式和图文坐标可能不完整"
      : "使用 OLE 降级解析：文本和图片可索引；未生成近似整页截图，页码、版式和图文坐标可能不完整"]
  };
}

function extractTextPages(stream) {
  const pageTexts = new Map();
  const loose = [];
  let nextPage = 0;

  function walk(start, end, page) {
    let offset = start;
    while (offset + 8 <= end) {
      const verInstance = stream.readUInt16LE(offset);
      const type = stream.readUInt16LE(offset + 2);
      const length = stream.readUInt32LE(offset + 4);
      const bodyStart = offset + 8;
      const bodyEnd = bodyStart + length;
      if (bodyEnd > end || length > stream.length) break;
      const isContainer = (verInstance & 0x0f) === 0x0f;
      let targetPage = page;
      if (type === SLIDE_CONTAINER) targetPage = ++nextPage;
      if (isContainer) {
        walk(bodyStart, bodyEnd, targetPage);
      } else if (type === TEXT_CHARS_ATOM || type === CSTRING || type === TEXT_BYTES_ATOM) {
        const text = decodeTextAtom(stream.subarray(bodyStart, bodyEnd), type);
        if (text) {
          const target = targetPage ? (pageTexts.get(targetPage) ?? []) : loose;
          target.push(text);
          if (targetPage) pageTexts.set(targetPage, target);
        }
      }
      offset = bodyEnd;
    }
  }
  walk(0, stream.length, 0);
  const cleanLoose = uniqueText(loose);
  if (pageTexts.size === 0 && cleanLoose.length) pageTexts.set(1, cleanLoose);
  else if (cleanLoose.length) pageTexts.set(1, [...cleanLoose, ...(pageTexts.get(1) ?? [])]);
  return [...pageTexts.entries()].sort((a, b) => a[0] - b[0]).map(([page, texts]) => ({
    page,
    blocks: uniqueText(texts).map((text, index) => ({ type: "text", role: index === 0 ? "title" : "body", text }))
  }));
}

function decodeTextAtom(bytes, type) {
  let text = type === TEXT_BYTES_ATOM ? bytes.toString("latin1") : bytes.subarray(0, bytes.length - (bytes.length % 2)).toString("utf16le");
  return text.replace(/\u0000/g, "").replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f]/g, " ").replace(/\s+/g, " ").trim();
}

function uniqueText(values) {
  const seen = new Set();
  return values.filter((text) => text.length > 1 && !seen.has(text) && seen.add(text));
}

function extractPictures(stream) {
  const found = [];
  const hashes = new Set();
  for (const spec of [
    { start: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), end: Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]), mime: "image/png" },
    { start: Buffer.from([0xff, 0xd8, 0xff]), end: Buffer.from([0xff, 0xd9]), mime: "image/jpeg" }
  ]) {
    let cursor = 0;
    while ((cursor = stream.indexOf(spec.start, cursor)) !== -1) {
      const end = stream.indexOf(spec.end, cursor + spec.start.length);
      if (end === -1) break;
      const bytes = stream.subarray(cursor, end + spec.end.length);
      const hash = createHash("sha256").update(bytes).digest("hex");
      if (!hashes.has(hash)) {
        hashes.add(hash);
        found.push({ bytes: Buffer.from(bytes), mime: spec.mime });
      }
      cursor = end + spec.end.length;
    }
  }
  return found;
}
