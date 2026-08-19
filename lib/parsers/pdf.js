// PDF 解析：pdfjs-dist 提取文本（按页）与内嵌栅格图片（原图字节，保持清晰度）。
// 图片按坐标锚定到最近文本行；文本按行间距聚合成段落；页边界插入 ⟦page:N⟧。
import { getDocument, OPS, ImageKind } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PNG } from "pngjs";
import { createCanvas } from "@napi-rs/canvas";
import { imgToken, pageToken } from "../tokens.js";

export async function parsePdf(buffer, { imageMinBytes = 0 } = {}) {
  const loadingTask = getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: true
  });
  const pdf = await loadingTask.promise;
  const images = [];
  const pageTexts = [];

  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
    const page = await pdf.getPage(pageNo);
    pageTexts.push(pageToken(pageNo));

    // 文本：按 y 坐标聚合成行
    const content = await page.getTextContent();
    const lines = groupTextIntoLines(content.items);

    // 图片：从操作列表找 paintImageXObject，经 page.objs 取字节
    const ops = await page.getOperatorList();
    const imageNames = [];
    const imagePositions = new Map();
    trackImagePositions(ops, imageNames, imagePositions);

    // pdfjs 的图片对象在渲染时才解析：有栅格图的页渲染一次（仅触发解码，不影响原图质量）
    if (imageNames.length > 0) {
      const viewport = page.getViewport({ scale: 0.5 });
      const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
      await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    }
    // 每张图片锚定到"它上方最近的一行文本"，caption 取该行文字（如"影像附件1"）
    for (const name of imageNames) {
      try {
        const obj = await page.objs.get(name);
        if (!obj || !obj.data || obj.data.length === 0) continue;
        const encoded = encodeImage(obj);
        if (!encoded || encoded.bytes.length < imageMinBytes) continue;
        const anchor = findAnchorLine(lines, imagePositions.get(name));
        images.push({
          seq: images.length,
          bytes: encoded.bytes,
          mime: encoded.mime,
          page: pageNo,
          alt: anchor.line ? anchor.line.text.slice(0, 60) : ""
        });
        if (anchor.index >= 0) {
          const target = lines[anchor.index];
          target.suffix = `${target.suffix ?? ""} ${imgToken(images.length - 1)}`;
        }
      } catch (error) {
        // 单张图片失败不影响整页解析
        continue;
      }
    }

    // 输出文本流：按行间距聚合成段落（间距 ≤20pt 视为同一段），
    // 保证图片占位符和它邻近的正文落在同一个 chunk
    const paragraphs = [];
    for (const line of lines) {
      const last = paragraphs[paragraphs.length - 1];
      if (last && last.lastY - line.y <= 20) {
        last.text += ` ${line.text}${line.suffix ?? ""}`;
        last.lastY = line.y;
      } else {
        paragraphs.push({ lastY: line.y, text: `${line.text}${line.suffix ?? ""}` });
      }
    }
    // 未挂到任何行的图片：追加到本页最后一段，避免独立成段被丢弃
    const attached = new Set();
    for (const paragraph of paragraphs) {
      for (const m of paragraph.text.matchAll(/⟦img:(\d+)⟧/g)) attached.add(Number(m[1]));
    }
    const unattached = images
      .filter((i) => i.page === pageNo && !attached.has(i.seq))
      .map((i) => imgToken(i.seq));
    if (unattached.length > 0) {
      if (paragraphs.length === 0) pageTexts.push(unattached.join(" "));
      else pageTexts.push(`${paragraphs[paragraphs.length - 1].text} ${unattached.join(" ")}`);
    } else {
      for (const paragraph of paragraphs) pageTexts.push(paragraph.text);
    }
  }

  await loadingTask.destroy();
  return { format: "pdf", text: pageTexts.join("\n\n"), images };
}


/** 文本项按 y 坐标聚合成行，行内按 x 排序；返回 [{ text, y }] */
function groupTextIntoLines(items) {
  const rows = new Map();
  for (const item of items) {
    if (!item.str || !item.str.trim()) continue;
    const y = Math.round(item.transform[5]);
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push(item);
  }
  return [...rows.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([y, row]) => ({
      y,
      text: row
        .sort((a, b) => a.transform[4] - b.transform[4])
        .map((item) => item.str)
        .join("")
    }))
    .filter((line) => line.text.trim());
}

/**
 * 跟踪图形状态（q/Q/cm），算出每张图片在页面坐标中的位置。
 * PDF 坐标原点在左下，y 向上；与 getTextContent 的 y 一致。
 */
function trackImagePositions(ops, imageNames, positions) {
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    if (fn === OPS.q) {
      stack.push(ctm);
    } else if (fn === OPS.Q) {
      ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    } else if (fn === OPS.cm) {
      const [a, b, c, d, e, f] = ops.argsArray[i];
      ctm = concatMatrix(ctm, [a, b, c, d, e, f]);
    } else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const name = ops.argsArray[i][0];
      imageNames.push(name);
      positions.set(name, { x: ctm[4], y: ctm[5] });
    }
  }
}

function concatMatrix(m1, m2) {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1
  ];
}

/** 找图片上方最近的文本行；没有则取最近的一行 */
function findAnchorLine(lines, pos) {
  if (lines.length === 0) return { index: -1, line: null };
  let nearest = null;
  let nearestDist = Infinity;
  let above = null;
  let aboveDist = Infinity;
  lines.forEach((line, index) => {
    const y = pos ? pos.y : -Infinity;
    const dist = Math.abs(line.y - y);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearest = { index, line };
    }
    if (line.y >= y && line.y - y < aboveDist) {
      aboveDist = line.y - y;
      above = { index, line };
    }
  });
  return above ?? nearest;
}

/** 把 pdfjs 解码出的位图编码为 PNG（JPEG 原样透传） */
function encodeImage(obj) {
  if (!obj.data || obj.data.length === 0) return null;
  // JPEG（DCT）图片：data 即原始 JPEG 字节，按魔数识别
  if (obj.data[0] === 0xff && obj.data[1] === 0xd8) {
    return { bytes: Buffer.from(obj.data), mime: "image/jpeg" };
  }
  const png = bitmapToPng(obj);
  return png ? { bytes: png, mime: "image/png" } : null;
}

function bitmapToPng(obj) {
  const { width, height, data, kind } = obj;
  if (!width || !height || !data || data.length === 0) return null;
  const png = new PNG({ width, height });
  const out = png.data;
  if (kind === ImageKind.RGBA_32BPP) {
    for (let i = 0; i < width * height; i++) {
      out[i * 4] = data[i * 4];
      out[i * 4 + 1] = data[i * 4 + 1];
      out[i * 4 + 2] = data[i * 4 + 2];
      out[i * 4 + 3] = data[i * 4 + 3];
    }
  } else if (kind === ImageKind.RGB_24BPP) {
    for (let i = 0; i < width * height; i++) {
      out[i * 4] = data[i * 3];
      out[i * 4 + 1] = data[i * 3 + 1];
      out[i * 4 + 2] = data[i * 3 + 2];
      out[i * 4 + 3] = 255;
    }
  } else if (kind === ImageKind.GRAYSCALE_8BPP) {
    for (let i = 0; i < width * height; i++) {
      out[i * 4] = data[i];
      out[i * 4 + 1] = data[i];
      out[i * 4 + 2] = data[i];
      out[i * 4 + 3] = 255;
    }
  } else if (kind === ImageKind.GRAYSCALE_1BPP) {
    for (let i = 0; i < width * height; i++) {
      const byte = data[i >> 3];
      const bit = (byte >> (7 - (i & 7))) & 1;
      const v = bit ? 0 : 255;
      out[i * 4] = v;
      out[i * 4 + 1] = v;
      out[i * 4 + 2] = v;
      out[i * 4 + 3] = 255;
    }
  } else {
    return null;
  }
  return PNG.sync.write(png);
}
