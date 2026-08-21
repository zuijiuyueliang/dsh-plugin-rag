// 三个演示文稿样例的当前处理基线。只做解析/分块/图片导出，不嵌入、不写知识库。
import fs from "node:fs";
import path from "node:path";
import { parseFile } from "../lib/parser.js";
import { chunkStructuredDocument } from "../lib/preprocess.js";
import { createCanvas, loadImage } from "@napi-rs/canvas";

const root = process.cwd();
const samplesDir = path.join(root, "samples");
const outputRoot = process.env.PPT_ANALYSIS_OUTPUT_ROOT
  ? path.resolve(process.env.PPT_ANALYSIS_OUTPUT_ROOT)
  : path.join(root, "artifacts", "ppt-baseline-current");
const renderedSlidesRoot = process.env.PPT_RENDERED_SLIDES_ROOT || "";
const sampleNames = ["Test1.ppt", "Test2.pptx", "Test3.pptx"];
fs.rmSync(outputRoot, { recursive: true, force: true });
fs.mkdirSync(outputRoot, { recursive: true });

const report = [
  "# PPT 当前处理基线",
  "",
  `生成时间：${new Date().toISOString()}`,
  "",
  "> 仅运行当前 parseFile → SIR → chunkStructuredDocument；未执行嵌入，未写入正式知识库。",
  renderedSlidesRoot ? "> 本轮多图页截图来自预渲染的完整幻灯片 PNG，不使用 Canvas 近似重绘。" : "> 本轮未注入预渲染幻灯片。",
  ""
];
const all = [];

for (const name of sampleNames) {
  const input = path.join(samplesDir, name);
  const stem = path.parse(name).name;
  const docDir = path.join(outputRoot, stem);
  const imageDir = path.join(docDir, "images");
  fs.mkdirSync(imageDir, { recursive: true });
  const started = Date.now();
  const parsed = await parseFile(input, fs.readFileSync(input), renderedSlidesRoot ? {
    presentationRenderer: createRenderedSlidesProvider(path.join(renderedSlidesRoot, stem))
  } : {});
  const chunks = parsed.structure ? chunkStructuredDocument(parsed.structure, {}) : [];
  const imageFiles = new Map();
  for (const image of parsed.images ?? []) {
    const ext = extensionForMime(image.mime);
    const suffix = image.kind ? `-${safePart(image.kind)}` : "";
    const fileName = `img-${image.seq}${suffix}.${ext}`;
    fs.writeFileSync(path.join(imageDir, fileName), image.bytes);
    imageFiles.set(image.seq, fileName);
  }

  const chunkByPage = new Map(chunks.map((chunk) => [chunk.page, chunk]));
  const pages = (parsed.structure?.pages ?? []).map((page) => {
    const chunk = chunkByPage.get(page.page) ?? null;
    const mappedImages = (chunk?.images ?? []).map((seq) => {
      const image = parsed.images.find((item) => item.seq === seq);
      return {
        seq,
        file: imageFiles.get(seq) ?? null,
        mime: image?.mime ?? null,
        page: image?.page ?? null,
        caption: image?.alt ?? "",
        kind: image?.kind ?? "original",
        priority: image?.priority ?? 0,
        renderer: image?.renderer ?? null
      };
    });
    return { page: page.page, blocks: page.blocks, chunk, mappedImages };
  });
  for (const page of pages) {
    if (page.mappedImages.length === 0) continue;
    const fileName = `page-${page.page}-images-contact.png`;
    await writeContactSheet(page.mappedImages, imageDir, path.join(docDir, fileName));
    page.contactSheet = fileName;
  }
  const value = {
    name,
    format: parsed.format,
    conversion: parsed.conversion ?? null,
    elapsedMs: Date.now() - started,
    pageCount: parsed.structure?.pages?.length ?? 0,
    chunkCount: chunks.length,
    imageCount: parsed.images?.length ?? 0,
    warnings: parsed.warnings ?? [],
    pages
  };
  all.push(value);
  fs.writeFileSync(path.join(docDir, "analysis.json"), JSON.stringify(value, null, 2));

  report.push(`## ${name}`, "");
  report.push(`- 格式：${value.format}${value.conversion ? `（${value.conversion}）` : ""}`);
  report.push(`- 页数 / chunks / 图片：${value.pageCount} / ${value.chunkCount} / ${value.imageCount}`);
  report.push(`- 耗时：${value.elapsedMs} ms`);
  for (const warning of value.warnings) report.push(`- 警告：${compactWarning(warning)}`);
  report.push("");

  for (const page of pages) {
    report.push(`### 第 ${page.page} 页`, "");
    if (!page.chunk) {
      report.push("**当前没有生成 chunk。**", "");
    } else {
      report.push(`- chunk：seq=${page.chunk.seq}；heading=${page.chunk.headingPath || "(空)"}；字符数=${page.chunk.content.length}；images=${page.mappedImages.length}`);
      report.push("", "```text", page.chunk.content, "```", "");
    }
    if (page.mappedImages.length === 0) {
      report.push("- 映射图片：无", "");
    } else {
      report.push("映射图片：", "");
      if (page.contactSheet) report.push(`![第 ${page.page} 页图片联系表](${stem}/${page.contactSheet})`, "");
      for (const image of page.mappedImages) {
        const rel = `${stem}/images/${image.file}`.replace(/\\/g, "/");
        report.push(`- seq=${image.seq}；kind=${image.kind}；priority=${image.priority}；renderer=${image.renderer || "-"}；caption=${image.caption || "(空)"}；原记录页=${image.page ?? "-"}`);
        report.push(`  ![${image.caption || `image-${image.seq}`}](${rel})`);
      }
      report.push("");
    }
  }
}

report.splice(6, 0,
  "| 文档 | 页数 | chunks | 图片 | 解析模式 |",
  "| --- | ---: | ---: | ---: | --- |",
  ...all.map((item) => `| ${item.name} | ${item.pageCount} | ${item.chunkCount} | ${item.imageCount} | ${item.conversion || item.format} |`),
  ""
);
fs.writeFileSync(path.join(outputRoot, "report.md"), report.join("\n"));
fs.writeFileSync(path.join(outputRoot, "summary.json"), JSON.stringify(all.map(({ pages, ...item }) => item), null, 2));
console.log(`[ppt-baseline] ${path.join(outputRoot, "report.md")}`);

function extensionForMime(mime) {
  return ({ "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/bmp": "bmp", "image/tiff": "tiff" })[mime] ?? "bin";
}

function safePart(value) {
  return String(value).replace(/[^a-z0-9_-]+/gi, "-");
}

function compactWarning(value) {
  const text = String(value).replace(/\r?\n/g, " ");
  if (text.includes("PowerPoint") && text.includes("COM")) return "未找到 LibreOffice/PowerPoint 高保真渲染引擎，因此未生成整页截图。";
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

async function writeContactSheet(images, imageDir, output) {
  const tileWidth = 360;
  const tileHeight = 270;
  const labelHeight = 58;
  const columns = Math.min(3, images.length);
  const rows = Math.ceil(images.length / columns);
  const canvas = createCanvas(columns * tileWidth, rows * (tileHeight + labelHeight));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#e5e7eb";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let index = 0; index < images.length; index++) {
    const item = images[index];
    const col = index % columns;
    const row = Math.floor(index / columns);
    const x = col * tileWidth;
    const y = row * (tileHeight + labelHeight);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x + 4, y + 4, tileWidth - 8, tileHeight - 8);
    try {
      const image = await loadImage(path.join(imageDir, item.file));
      const scale = Math.min((tileWidth - 16) / image.width, (tileHeight - 16) / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      ctx.drawImage(image, x + (tileWidth - width) / 2, y + (tileHeight - height) / 2, width, height);
    } catch {
      ctx.fillStyle = "#b91c1c";
      ctx.font = "18px sans-serif";
      ctx.fillText("图片无法解码", x + 16, y + 30);
    }
    ctx.fillStyle = "#111827";
    ctx.font = "16px sans-serif";
    ctx.fillText(`seq=${item.seq} kind=${item.kind} priority=${item.priority}`, x + 8, y + tileHeight + 6, tileWidth - 16);
    ctx.font = "14px sans-serif";
    ctx.fillText((item.caption || "(无 caption)").slice(0, 42), x + 8, y + tileHeight + 31, tileWidth - 16);
  }
  fs.writeFileSync(output, canvas.toBuffer("image/png"));
}

function createRenderedSlidesProvider(renderedDir) {
  return async (_buffer, pageNumbers) => {
    const pages = new Map();
    for (const page of pageNumbers) {
      const file = path.join(renderedDir, `slide-${page}.png`);
      if (fs.existsSync(file)) pages.set(page, fs.readFileSync(file));
    }
    return {
      pages,
      engine: pages.size ? "pre-rendered-full-slide" : "",
      errors: pages.size ? [] : [`未找到预渲染页目录：${renderedDir}`]
    };
  };
}
