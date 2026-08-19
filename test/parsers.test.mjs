import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFile } from "../lib/parser.js";
import JSZip from "jszip";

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
});

test("PPT 解析：无 LibreOffice 时给出明确依赖提示", async () => {
  await assert.rejects(
    () => parseFile("legacy.ppt", Buffer.from("not-an-ole-file"), { pptConverter: "Z:/missing/soffice.exe" }),
    /PPT 转换失败/
  );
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
