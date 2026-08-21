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

  const documentStream = Buffer.from(documentEntry.content);
  const pages = extractTextPages(documentStream);
  const picturesEntry = CFB.find(cfb, "Pictures");
  const pictureStream = picturesEntry?.content ? Buffer.from(picturesEntry.content) : null;
  const pictureStore = pictureStream ? extractPictureStore(documentStream, pictureStream) : [];
  const pageRefs = extractSlideImageRefs(documentStream);
  const images = [];
  if (pages.length === 0) pages.push({ page: 1, blocks: [] });
  const pageByNumber = new Map(pages.map((page) => [page.page, page]));
  for (const [pageNumber, refs] of pageRefs) {
    const page = pageByNumber.get(pageNumber);
    if (!page) continue;
    for (const ref of refs) {
      const source = pictureStore[ref - 1];
      if (!source) continue;
      const seq = images.length;
      const alt = `第 ${pageNumber} 页内嵌图片 ${seq + 1}`;
      images.push({ ...source, seq, page: pageNumber, alt, bstoreRef: ref });
      page.blocks.push({ type: "image", imageSeq: seq, caption: alt });
    }
  }

  // 极简/损坏文件可能没有 OfficeArt 图片引用；仅在完全没有引用且只有一页时保留旧的兜底行为。
  if (images.length === 0 && pageRefs.size === 0 && pictureStream && pages.length === 1) {
    for (const source of extractPictures(pictureStream)) {
      const seq = images.length;
      const alt = `PPT 内嵌图片 ${seq + 1}`;
      images.push({ ...source, seq, page: 1, alt });
      pages[0].blocks.push({ type: "image", imageSeq: seq, caption: alt });
    }
  }

  if (pptSlideScreenshotMode !== "accurate") {
    for (const page of pages) {
      const pageImages = page.blocks.filter((block) => block.type === "image")
        .map((block) => images[block.imageSeq]).filter(Boolean);
      if (pageImages.length <= 1) continue;
      const renderItems = buildFallbackRenderItems(page, pageImages);
      const bytes = await renderSlideSnapshot(renderItems, {});
      const seq = images.length;
      const caption = `第 ${page.page} 页整体截图（近似重绘）`;
      images.push({ seq, bytes, mime: "image/png", page: page.page, alt: caption, kind: "slide-screenshot-approx", priority: 60, renderer: "canvas" });
      page.blocks.unshift({ type: "image", imageSeq: seq, caption, kind: "slide-screenshot-approx", priority: 60 });
    }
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
    warnings: [`使用 OLE 降级解析：已按 OfficeArt 引用建立页级图片映射${pictureStore.length > images.length ? `，忽略 ${pictureStore.length - images.filter((image) => !image.kind).length} 个未被幻灯片直接引用的母版/资源图片` : ""}；文本和版式精度仍低于 Office 转换结果`]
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
  // SlideContainer 之外的文本主要来自母版、主题和文档元数据。只在完全无法识别页面时兜底使用，
  // 避免把“单击此处编辑母版标题样式”等母版内容混入第一页。
  const cleanLoose = uniqueText(loose).filter((text) => !isMasterText(text));
  if (pageTexts.size === 0 && cleanLoose.length) pageTexts.set(1, cleanLoose);
  return [...pageTexts.entries()].sort((a, b) => a[0] - b[0]).map(([page, texts]) => ({
    page,
    blocks: uniqueText(texts).filter((text) => !isMasterText(text)).map((text, index) => ({ type: "text", role: index === 0 ? "title" : "body", text }))
  }));
}

function isMasterText(text) {
  return /(?:单击此处编辑母版|编辑母版文本样式|Office\s*主题|___PPT\d+)/i.test(text);
}

function extractSlideImageRefs(stream) {
  const refsByPage = new Map();
  let nextPage = 0;
  walkRecords(stream, 0, stream.length, 0, (type, verInstance, bodyStart, bodyEnd, page) => {
    if (type === SLIDE_CONTAINER) return ++nextPage;
    if (!page || ![0xf00b, 0xf121, 0xf122].includes(type)) return page;
    const propertyCount = verInstance >>> 4;
    const refs = refsByPage.get(page) ?? [];
    for (let index = 0; index < propertyCount && bodyStart + index * 6 + 6 <= bodyEnd; index++) {
      const offset = bodyStart + index * 6;
      const propertyId = stream.readUInt16LE(offset) & 0x3fff;
      if (propertyId !== 260) continue; // OfficeArtFOPTE.pib，1-based BStore 引用
      const ref = stream.readUInt32LE(offset + 2);
      if (ref > 0 && !refs.includes(ref)) refs.push(ref);
    }
    if (refs.length) refsByPage.set(page, refs);
    return page;
  });
  return refsByPage;
}

function extractPictureStore(documentStream, pictureStream) {
  const entries = [];
  walkRecords(documentStream, 0, documentStream.length, 0, (type, _verInstance, bodyStart, bodyEnd, page) => {
    if (type !== 0xf007 || bodyEnd - bodyStart < 32) return page; // OfficeArtFBSE
    const pictureOffset = documentStream.readUInt32LE(bodyStart + 28);
    entries.push(extractPictureAt(pictureStream, pictureOffset));
    return page;
  });
  return entries;
}

function extractPictureAt(stream, offset) {
  if (offset < 0 || offset + 8 > stream.length) return null;
  const length = stream.readUInt32LE(offset + 4);
  const end = Math.min(stream.length, offset + 8 + length);
  const record = stream.subarray(offset + 8, end);
  for (const spec of PICTURE_SIGNATURES) {
    const start = record.indexOf(spec.start);
    if (start === -1) continue;
    const finish = record.indexOf(spec.end, start + spec.start.length);
    if (finish === -1) continue;
    return { bytes: Buffer.from(record.subarray(start, finish + spec.end.length)), mime: spec.mime };
  }
  return null;
}

function walkRecords(stream, start, end, page, visit) {
  let offset = start;
  while (offset + 8 <= end) {
    const verInstance = stream.readUInt16LE(offset);
    const type = stream.readUInt16LE(offset + 2);
    const length = stream.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    const bodyEnd = bodyStart + length;
    if (bodyEnd > end || length > stream.length) break;
    const targetPage = visit(type, verInstance, bodyStart, bodyEnd, page) ?? page;
    if ((verInstance & 0x0f) === 0x0f) walkRecords(stream, bodyStart, bodyEnd, targetPage, visit);
    offset = bodyEnd;
  }
}

function buildFallbackRenderItems(page, pageImages) {
  const renderItems = [];
  const text = page.blocks.filter((block) => block.type === "text").map((block) => block.text).join("\n");
  if (text) renderItems.push({ kind: "text", role: "body", text, x: 50000, y: 50000, width: 11800000, height: 1500000, fontSize: 20 });
  const cols = Math.min(3, Math.max(2, Math.ceil(Math.sqrt(pageImages.length))));
  const rows = Math.ceil(pageImages.length / cols);
  const cellWidth = 11600000 / cols;
  const cellHeight = 4700000 / rows;
  pageImages.forEach((image, index) => renderItems.push({
    kind: "image", bytes: image.bytes,
    x: 250000 + (index % cols) * cellWidth,
    y: 1800000 + Math.floor(index / cols) * cellHeight,
    width: cellWidth - 180000, height: cellHeight - 180000
  }));
  return renderItems;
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

const PICTURE_SIGNATURES = [
  { start: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), end: Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]), mime: "image/png" },
  { start: Buffer.from([0xff, 0xd8, 0xff]), end: Buffer.from([0xff, 0xd9]), mime: "image/jpeg" }
];
