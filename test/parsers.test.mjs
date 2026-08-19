import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFile } from "../lib/parser.js";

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

test("不支持的格式抛错", async () => {
  await assert.rejects(() => parseFile("a.xlsx", Buffer.from("x")), /不支持的格式/);
});
