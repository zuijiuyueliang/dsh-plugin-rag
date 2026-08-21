// PPTX 解析：直接读取 OOXML，按幻灯片保留文本、页码、图片和备注。
import JSZip from "jszip";
import path from "node:path";
import { createHash } from "node:crypto";
import { renderSirText } from "../preprocess.js";
import { renderSlideSnapshot } from "../slide-renderer.js";
import { renderPresentationPages } from "../presentation-renderer.js";

const IMAGE_MIMES = new Map([
  [".png", "image/png"], [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"],
  [".gif", "image/gif"], [".webp", "image/webp"], [".bmp", "image/bmp"],
  [".tif", "image/tiff"], [".tiff", "image/tiff"], [".svg", "image/svg+xml"]
]);

export async function parsePptx(buffer, options = {}) {
  const { imageMinBytes = 0, includePptNotes = true, pptSlideScreenshotMode = "accurate" } = options;
  if (!["auto", "accurate", "approximate"].includes(pptSlideScreenshotMode)) {
    throw new Error(`pptSlideScreenshotMode 仅支持 auto / accurate / approximate（当前: ${pptSlideScreenshotMode}）`);
  }
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (error) {
    throw new Error(`PPTX 文件损坏或不是有效的 OOXML: ${error.message}`);
  }
  if (!zip.file("[Content_Types].xml") || !zip.file("ppt/presentation.xml")) {
    throw new Error("PPTX 缺少必要的 presentation.xml");
  }

  const presentationXml = await zip.file("ppt/presentation.xml").async("string");
  const slideSize = extractSlideSize(presentationXml);
  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort(naturalPartOrder);
  const images = [];
  const imageByHash = new Map();
  const pages = [];
  const screenshotRequests = [];

  for (let index = 0; index < slideNames.length; index++) {
    const slideName = slideNames[index];
    const slideXml = await zip.file(slideName).async("string");
    const rels = await readRelationships(zip, slideName);
    const items = extractSlideItems(slideXml);
    const blocks = [];
    const renderItems = [];
    let slideImageCount = 0;

    for (const item of items.sort((a, b) => a.y - b.y || a.x - b.x)) {
      if (item.kind === "text") {
        if (item.text) {
          blocks.push({ type: "text", role: item.role, text: item.text, x: item.x, y: item.y });
          // 占位符常从 slideLayout 继承坐标，当前 slide XML 中会表现为 0×0。
          // 把所有这类文本都画在左上角会严重叠字；仅为标题提供稳定的默认位置，其余仍保留在 chunk 文本中。
          if (item.width > 0 && item.height > 0 && (item.role === "title" || item.y > 0)) renderItems.push(item);
          else if (item.role === "title" && !renderItems.some((renderItem) => renderItem.kind === "text" && renderItem.role === "title")) {
            renderItems.push({ ...item, x: slideSize.slideWidth * 0.06, y: slideSize.slideHeight * 0.04, width: slideSize.slideWidth * 0.88, height: slideSize.slideHeight * 0.12 });
          }
        }
        continue;
      }
      const rel = rels.get(item.relId);
      if (!rel) continue;
      if (rel.type.endsWith("/image")) {
        const mediaName = resolvePart(slideName, rel.target);
        const file = zip.file(mediaName);
        if (!file) continue;
        const bytes = await file.async("nodebuffer");
        if (bytes.length < imageMinBytes) continue;
        slideImageCount++;
        const hash = createHash("sha256").update(bytes).digest("hex");
        let seq = imageByHash.get(hash);
        if (seq === undefined) {
          seq = images.length;
          imageByHash.set(hash, seq);
          const ext = path.posix.extname(mediaName).toLowerCase();
          images.push({ seq, bytes, mime: IMAGE_MIMES.get(ext) ?? "application/octet-stream", page: index + 1, alt: nearestText(items, item) });
        }
        blocks.push({ type: "image", imageSeq: seq, caption: nearestText(items, item), x: item.x, y: item.y });
        renderItems.push({ ...item, kind: "image", bytes, mime: IMAGE_MIMES.get(path.posix.extname(mediaName).toLowerCase()) });
      } else if (rel.type.endsWith("/chart")) {
        const chartName = resolvePart(slideName, rel.target);
        const chart = zip.file(chartName);
        if (chart) {
          const chartText = extractChartText(await chart.async("string"));
          if (chartText) {
            blocks.push({ type: "chart", text: chartText, x: item.x, y: item.y });
            renderItems.push({ ...item, kind: "chart", text: chartText });
          }
        }
      }
    }

    if (includePptNotes) {
      const notesRel = [...rels.values()].find((rel) => rel.type.endsWith("/notesSlide"));
      if (notesRel) {
        const notes = zip.file(resolvePart(slideName, notesRel.target));
        if (notes) {
          const noteText = extractText(await notes.async("string"));
          if (noteText) blocks.push({ type: "note", text: noteText });
        }
      }
    }
    if (slideImageCount > 1) {
      const title = blocks.find((block) => block.type === "text" && block.role === "title")?.text ?? `第 ${index + 1} 页`;
      screenshotRequests.push({ page: index + 1, title, blocks, renderItems });
    }
    pages.push({ page: index + 1, blocks });
  }
  const warnings = [];
  if (screenshotRequests.length > 0) {
    const renderer = options.presentationRenderer ?? renderPresentationPages;
    const rendered = await renderer(buffer, screenshotRequests.map((request) => request.page), options);
    for (const request of screenshotRequests) {
      let bytes = rendered.pages?.get(request.page);
      let kind = "slide-screenshot";
      let priority = 100;
      let suffix = "";
      if (!bytes && pptSlideScreenshotMode !== "accurate") {
        bytes = await renderSlideSnapshot(request.renderItems, slideSize);
        kind = "slide-screenshot-approx";
        priority = 60;
        suffix = "（近似重绘）";
      }
      if (!bytes) continue;
      const seq = images.length;
      const caption = `第 ${request.page} 页整体截图${suffix}：${request.title}`;
      images.push({ seq, bytes, mime: "image/png", page: request.page, alt: caption, kind, priority, renderer: rendered.engine || "canvas" });
      request.blocks.unshift({ type: "image", imageSeq: seq, caption, kind, priority });
    }
    if (rendered.pages?.size === 0 && pptSlideScreenshotMode === "accurate") {
      warnings.push(`多图页未生成整页截图：未找到 LibreOffice/PowerPoint 高保真渲染引擎${rendered.errors?.length ? `（${rendered.errors.join("；")}）` : ""}`);
    } else if (rendered.pages?.size === 0 && screenshotRequests.length > 0) {
      warnings.push("未找到 LibreOffice/PowerPoint 高保真渲染引擎；多图页已使用 OOXML 坐标生成近似整页截图");
    }
  }
  const structure = { kind: "sir", version: 1, format: "pptx", pages };
  return { format: "pptx", text: renderSirText(structure), images, structure, ...(warnings.length ? { warnings } : {}) };
}

function extractSlideItems(xml) {
  const items = [];
  const blockRe = /<(p:sp|p:pic|p:graphicFrame)\b[\s\S]*?<\/\1>/g;
  for (const match of xml.matchAll(blockRe)) {
    const block = match[0];
    const off = block.match(/<a:off\b[^>]*\bx="(\d+)"[^>]*\by="(\d+)"/);
    const ext = block.match(/<a:ext\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
    const x = Number(off?.[1] ?? 0);
    const y = Number(off?.[2] ?? 0);
    const width = Number(ext?.[1] ?? 0);
    const height = Number(ext?.[2] ?? 0);
    if (match[1] === "p:sp") {
      const role = /<p:ph\b[^>]*\btype="(?:title|ctrTitle)"/.test(block) ? "title" : "body";
      const fontSize = Number(block.match(/<(?:a:rPr|a:defRPr)\b[^>]*\bsz="(\d+)"/)?.[1] ?? 0) / 100;
      items.push({ kind: "text", role, x, y, width, height, fontSize, text: extractText(block) });
    } else {
      // 图片对象可能同时含有扩展标签的 r:id 和真正图片的 r:embed。
      // 必须从 a:blip 精确取图片关系；混用 r:id 会把标签误当图片并跳过整个 p:pic。
      const relId = match[1] === "p:pic"
        ? block.match(/<a:blip\b[^>]*\br:(?:embed|link)="([^"]+)"/)?.[1]
        : block.match(/\br:id="([^"]+)"/)?.[1];
      if (relId) items.push({ kind: "relation", x, y, width, height, relId });
    }
  }
  return items;
}

function extractSlideSize(xml) {
  const size = xml.match(/<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
  return { slideWidth: Number(size?.[1] ?? 12192000), slideHeight: Number(size?.[2] ?? 6858000) };
}

function extractText(xml) {
  return [...xml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)]
    .map((m) => decodeXml(m[1]).trim()).filter(Boolean).join(" ");
}

function extractChartText(xml) {
  const values = [...xml.matchAll(/<(?:c:)?(?:v|pt)\b[^>]*>(?:[\s\S]*?<c:v>)?([\s\S]*?)(?:<\/c:v>[\s\S]*?)?<\/(?:c:)?(?:v|pt)>/g)]
    .map((m) => decodeXml(m[1].replace(/<[^>]+>/g, "")).trim()).filter(Boolean);
  return [...new Set(values)].slice(0, 100).join("；");
}

async function readRelationships(zip, partName) {
  const relName = path.posix.join(path.posix.dirname(partName), "_rels", `${path.posix.basename(partName)}.rels`);
  const file = zip.file(relName);
  const map = new Map();
  if (!file) return map;
  const xml = await file.async("string");
  for (const m of xml.matchAll(/<Relationship\b([^>]+?)\/?\s*>/g)) {
    const attrs = m[1];
    const id = attr(attrs, "Id");
    const target = attr(attrs, "Target");
    const type = attr(attrs, "Type");
    if (id && target && type && attr(attrs, "TargetMode") !== "External") map.set(id, { target, type });
  }
  return map;
}

function nearestText(items, image) {
  const above = items.filter((item) => item.kind === "text" && item.text && item.y <= image.y);
  const candidate = above.sort((a, b) => b.y - a.y || Math.abs(a.x - image.x) - Math.abs(b.x - image.x))[0];
  return candidate?.text ?? "";
}

function resolvePart(from, target) {
  return path.posix.normalize(path.posix.join(path.posix.dirname(from), target.replace(/\\/g, "/")));
}

function attr(source, name) {
  return source.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? "";
}

function decodeXml(text) {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, "&").replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_m, n) => String.fromCodePoint(Number.parseInt(n, 16)));
}

function naturalPartOrder(a, b) {
  return Number(a.match(/(\d+)\.xml$/)?.[1]) - Number(b.match(/(\d+)\.xml$/)?.[1]);
}
