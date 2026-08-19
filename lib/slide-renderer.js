// PPTX 页级合成截图：按 OOXML 坐标重绘主要文本、栅格图片和图表占位。
// 用于一页多图时恢复整体语义；不模拟动画、SmartArt 和高级 Office 特效。
import { createCanvas, loadImage } from "@napi-rs/canvas";

export async function renderSlideSnapshot(items, { slideWidth, slideHeight, width = 1280 } = {}) {
  const sourceWidth = slideWidth || 12192000;
  const sourceHeight = slideHeight || 6858000;
  const height = Math.max(1, Math.round(width * sourceHeight / sourceWidth));
  const sx = width / sourceWidth;
  const sy = height / sourceHeight;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  for (const item of items) {
    const x = item.x * sx;
    const y = item.y * sy;
    const w = Math.max(24, (item.width || sourceWidth * 0.3) * sx);
    const h = Math.max(24, (item.height || sourceHeight * 0.15) * sy);
    if (item.kind === "image" && item.bytes) {
      try {
        const image = await loadImage(item.bytes);
        ctx.drawImage(image, x, y, w, h);
      } catch {
        drawPlaceholder(ctx, x, y, w, h, "图片");
      }
    } else if (item.kind === "chart") {
      drawPlaceholder(ctx, x, y, w, h, item.text ? `图表\n${item.text}` : "图表");
    } else if (item.kind === "text" && item.text) {
      drawText(ctx, item.text, x, y, w, h, item.fontSize || (item.role === "title" ? 32 : 18), item.role === "title");
    }
  }
  return canvas.toBuffer("image/png");
}

function drawText(ctx, text, x, y, width, height, fontSize, bold) {
  const size = Math.max(11, Math.min(48, fontSize));
  const lineHeight = size * 1.35;
  ctx.fillStyle = "#1f2937";
  ctx.font = `${bold ? "bold " : ""}${size}px sans-serif`;
  ctx.textBaseline = "top";
  const lines = wrapText(ctx, text, width);
  for (let i = 0; i < lines.length && i * lineHeight < height; i++) ctx.fillText(lines[i], x, y + i * lineHeight, width);
}

function wrapText(ctx, text, maxWidth) {
  const lines = [];
  for (const sourceLine of String(text).split(/\r?\n/)) {
    let line = "";
    for (const char of sourceLine) {
      const next = line + char;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = char;
      } else line = next;
    }
    if (line) lines.push(line);
  }
  return lines;
}

function drawPlaceholder(ctx, x, y, width, height, label) {
  ctx.fillStyle = "#f3f4f6";
  ctx.fillRect(x, y, width, height);
  ctx.strokeStyle = "#9ca3af";
  ctx.strokeRect(x, y, width, height);
  drawText(ctx, label, x + 10, y + 10, Math.max(10, width - 20), Math.max(10, height - 20), 14, false);
}
