import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFile } from "../lib/parser.js";
import { chunkStructuredDocument } from "../lib/preprocess.js";
import JSZip from "jszip";
import CFB from "cfb";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

test("DOCX 解析：提取文本 + 内嵌图片锚点", async () => {
  const result = await parseFile("sample.docx", fs.readFileSync(path.join(fixtures, "sample.docx")));
  assert.equal(result.format, "docx");
  assert.match(result.text, /高级设置/);
  assert.match(result.text, /开启调试模式/);
  assert.ok(result.images.length >= 1, "应提取到图片");
  assert.equal(result.images[0].mime, "image/png");
  assert.ok(result.images[0].bytes.length > 0);
  // 图片占位符存在于文本流（锚点）
  assert.match(result.text, /⟦img:0⟧/);
});

test("PDF 解析：提取文本（按页）+ 内嵌图片", async () => {
  const result = await parseFile("sample.pdf", fs.readFileSync(path.join(fixtures, "sample.pdf")));
  assert.equal(result.format, "pdf");
  assert.match(result.text, /Connection pool config/);
  assert.match(result.text, /⟦page:1⟧/);
  assert.ok(result.images.length >= 1, "应提取到图片");
  assert.equal(result.images[0].mime, "image/png");
  assert.equal(result.images[0].page, 1);
  assert.ok(result.images[0].bytes.length > 0);
  assert.match(result.images[0].alt, /Connection pool/, "图片 caption 应取邻近文本行");
  assert.match(result.text, /Connection pool config[^\n]*⟦img:0⟧/, "图片占位符应锚定在邻近文本行后");
});

test("PPTX 解析：按页提取文本、图片、备注并去重", async () => {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", "<Types/>");
  zip.file("ppt/presentation.xml", "<p:presentation/>");
  const picture = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  zip.file("ppt/media/image1.png", picture);
  for (const page of [1, 2]) {
    zip.file(`ppt/slides/slide${page}.xml`, slideXml(`第${page}页标题`));
    zip.file(`ppt/slides/_rels/slide${page}.xml.rels`, slideRels(page));
    zip.file(`ppt/notesSlides/notesSlide${page}.xml`, `<p:notes><a:t>第${page}页备注</a:t></p:notes>`);
  }
  const result = await parseFile("demo.pptx", await zip.generateAsync({ type: "nodebuffer" }));
  assert.equal(result.format, "pptx");
  assert.match(result.text, /⟦page:1⟧[\s\S]*第1页标题[\s\S]*演讲者备注：第1页备注/);
  assert.match(result.text, /⟦page:2⟧[\s\S]*第2页标题[\s\S]*演讲者备注：第2页备注/);
  assert.equal(result.images.length, 1, "跨页复用的相同图片应按内容去重");
  assert.match(result.text, /⟦img:0⟧/);
  assert.equal(result.images[0].alt, "第1页标题");
  assert.equal(result.structure.kind, "sir");
  assert.equal(result.structure.version, 1);
  assert.equal(result.structure.pages.length, 2);
  assert.deepEqual(result.structure.pages[0].blocks.map((block) => block.type), ["text", "image", "note"]);
});

test("PPTX 多图页：生成优先级最高的整页截图且整页只分一个 chunk", async () => {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", "<Types/>");
  zip.file("ppt/presentation.xml", '<p:presentation><p:sldSz cx="12192000" cy="6858000"/></p:presentation>');
  zip.file("ppt/media/image1.png", Buffer.from("89504e470d0a1a0a0000000049454e44ae426082", "hex"));
  zip.file("ppt/media/image2.png", Buffer.from("89504e470d0a1a0a0100000049454e44ae426082", "hex"));
  zip.file("ppt/slides/slide1.xml", `<p:sld>
    <p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><a:xfrm><a:off x="100000" y="100000"/><a:ext cx="6000000" cy="600000"/></a:xfrm><a:t>多图分析页</a:t></p:sp>
    <p:pic><a:xfrm><a:off x="200000" y="1000000"/><a:ext cx="5000000" cy="4000000"/></a:xfrm><a:blip r:embed="rId1"/></p:pic>
    <p:pic><a:xfrm><a:off x="6500000" y="1000000"/><a:ext cx="5000000" cy="4000000"/></a:xfrm><a:blip r:embed="rId2"/></p:pic>
  </p:sld>`);
  zip.file("ppt/slides/_rels/slide1.xml.rels", `<Relationships>
    <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>
    <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image2.png"/>
  </Relationships>`);
  const renderedPng = Buffer.from("high-fidelity-slide-png");
  const result = await parseFile("multi.pptx", await zip.generateAsync({ type: "nodebuffer" }), {
    presentationRenderer: async () => ({ pages: new Map([[1, renderedPng]]), engine: "test-renderer", errors: [] })
  });
  const screenshot = result.images.find((image) => image.kind === "slide-screenshot");
  assert.ok(screenshot, "一页多图必须生成整页截图");
  assert.equal(screenshot.priority, 100);
  assert.equal(screenshot.mime, "image/png");
  assert.deepEqual(screenshot.bytes, renderedPng);
  const chunks = chunkStructuredDocument(result.structure, { chunkSize: 100 });
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].page, 1);
  assert.deepEqual(new Set(chunks[0].images), new Set(result.images.map((image) => image.seq)));
});

test("PPTX 多图页：无高保真引擎时默认不返回失真的近似截图", async () => {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", "<Types/>");
  zip.file("ppt/presentation.xml", "<p:presentation/>");
  zip.file("ppt/media/a.png", Buffer.from("89504e470d0a1a0a0000000049454e44ae426082", "hex"));
  zip.file("ppt/media/b.png", Buffer.from("89504e470d0a1a0a0100000049454e44ae426082", "hex"));
  zip.file("ppt/slides/slide1.xml", '<p:sld><p:pic><a:blip r:embed="rId1"/></p:pic><p:pic><a:blip r:embed="rId2"/></p:pic></p:sld>');
  zip.file("ppt/slides/_rels/slide1.xml.rels", '<Relationships><Relationship Id="rId1" Type="x/image" Target="../media/a.png"/><Relationship Id="rId2" Type="x/image" Target="../media/b.png"/></Relationships>');
  const result = await parseFile("multi.pptx", await zip.generateAsync({ type: "nodebuffer" }), {
    presentationRenderer: async () => ({ pages: new Map(), engine: "", errors: ["未安装渲染器"] })
  });
  assert.ok(!result.images.some((image) => image.kind?.startsWith("slide-screenshot")));
  assert.match(result.warnings[0], /未生成整页截图/);
});

test("PPT 解析：无 LibreOffice 时给出明确依赖提示", async () => {
  await assert.rejects(
    () => parseFile("legacy.ppt", Buffer.from("not-an-ole-file"), { pptConverter: "Z:/missing/soffice.exe" }),
    /PPT 转换失败/
  );
});

test("PPT 适配：扩展名为 ppt、内容实际为 OOXML 时直接解析", async () => {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", "<Types/>");
  zip.file("ppt/presentation.xml", "<p:presentation/>");
  zip.file("ppt/slides/slide1.xml", slideXml("兼容演示文稿"));
  zip.file("ppt/slides/_rels/slide1.xml.rels", "<Relationships/>");
  const result = await parseFile("renamed.ppt", await zip.generateAsync({ type: "nodebuffer" }));
  assert.equal(result.format, "ppt");
  assert.equal(result.conversion, "pptx-content");
  assert.match(result.text, /兼容演示文稿/);
});

test("PPT 适配：没有外部转换器时从 OLE 提取文本和图片", async () => {
  const cfb = CFB.utils.cfb_new();
  const text = Buffer.from("老式PPT文本", "utf16le");
  const record = Buffer.alloc(8 + text.length);
  record.writeUInt16LE(0, 0);
  record.writeUInt16LE(4000, 2);
  record.writeUInt32LE(text.length, 4);
  text.copy(record, 8);
  CFB.utils.cfb_add(cfb, "PowerPoint Document", record);
  const png = Buffer.from("89504e470d0a1a0a0000000049454e44ae426082", "hex");
  CFB.utils.cfb_add(cfb, "Pictures", png);
  const result = await parseFile("legacy.ppt", CFB.write(cfb, { type: "buffer" }), { pptDisableExternalConversion: true });
  assert.equal(result.conversion, "ole-fallback");
  assert.match(result.text, /老式PPT文本/);
  assert.equal(result.images.length, 1);
  assert.match(result.warnings[0], /降级解析/);
});

test("不支持的格式抛错", async () => {
  await assert.rejects(() => parseFile("a.xlsx", Buffer.from("x")), /不支持的格式/);
});

function slideXml(title) {
  return `<p:sld><p:sp><a:xfrm><a:off x="10" y="10"/></a:xfrm><a:t>${title}</a:t></p:sp><p:pic><a:xfrm><a:off x="10" y="20"/></a:xfrm><a:blip r:embed="rId1"/></p:pic></p:sld>`;
}

function slideRels(page) {
  return `<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${page}.xml"/></Relationships>`;
}
