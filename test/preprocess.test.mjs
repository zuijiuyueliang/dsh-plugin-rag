import test from "node:test";
import assert from "node:assert/strict";
import { chunkStructuredDocument, preprocessDocument, renderSirText, validateSir } from "../lib/preprocess.js";
import { browserSafeHost, maxUploadBodyBytes } from "../lib/routes.js";

const structure = {
  kind: "sir",
  version: 1,
  format: "pptx",
  pages: [
    { page: 1, blocks: [{ type: "text", role: "title", text: "第一页" }, { type: "image", imageSeq: 0, caption: "示意图" }] },
    { page: 2, blocks: [{ type: "chart", text: "一季度；20" }, { type: "note", text: "重点说明" }] }
  ]
};

test("SIR 预处理：PPT 结构块转成带页码和图片锚点的分块输入", () => {
  const parsed = preprocessDocument({ format: "pptx", text: "不应使用此文本", images: [], structure });
  assert.equal(parsed.text, renderSirText(structure));
  assert.match(parsed.text, /⟦page:1⟧\n第一页\n\n图片：示意图⟦img:0⟧/);
  assert.match(parsed.text, /⟦page:2⟧\n图表：一季度；20\n\n演讲者备注：重点说明/);
  const chunks = chunkStructuredDocument(parsed.structure, { chunkSize: 500, minChunkChars: 10 });
  assert.deepEqual(chunks.map((chunk) => chunk.page), [1, 2]);
  assert.deepEqual(chunks[0].images, [0]);
  assert.equal(chunks[0].headingPath, "第一页");
});

test("SIR 校验：拒绝未知块类型", () => {
  assert.throws(() => validateSir({ ...structure, pages: [{ page: 1, blocks: [{ type: "video" }] }] }), /block 类型非法/);
});

test("SIR 长页分块：图片 caption 可检索且 image 映射不会集中丢到页尾", () => {
  const longStructure = {
    kind: "sir", version: 1, format: "pptx",
    pages: [{ page: 1, blocks: [
      { type: "text", role: "title", text: "产品架构" },
      { type: "text", role: "body", text: "前半部分".repeat(40) },
      { type: "image", imageSeq: 7, caption: "核心模块架构图" },
      { type: "text", role: "body", text: "后半部分".repeat(40) }
    ] }]
  };
  const chunks = chunkStructuredDocument(longStructure, { chunkSize: 120, chunkOverlap: 0, minChunkChars: 10 });
  assert.equal(chunks.length, 1, "PPT 单页不得因 chunkSize 再次拆分");
  const imageChunk = chunks.find((chunk) => chunk.images?.includes(7));
  assert.ok(imageChunk, "图片必须映射到某个 chunk");
  assert.match(imageChunk.content, /核心模块架构图/, "caption 应进入可检索正文");
  assert.match(imageChunk.content, /前半部分/);
  assert.match(imageChunk.content, /后半部分/);
});

test("SIR 末页：纯致谢/联系方式页不生成知识 chunk", () => {
  const closingStructure = {
    kind: "sir", version: 1, format: "ppt",
    pages: [
      { page: 1, blocks: [{ type: "text", role: "title", text: "正文方案" }] },
      { page: 2, blocks: [
        { type: "text", role: "title", text: "Thank you!" },
        { type: "text", role: "body", text: "ACM Research, Inc. www.example.com" }
      ] }
    ]
  };
  const chunks = chunkStructuredDocument(closingStructure, {});
  assert.deepEqual(chunks.map((chunk) => chunk.page), [1]);
});

test("上传请求体上限覆盖 base64 膨胀与 JSON 开销", () => {
  const fileBytes = 32 * 1024 * 1024;
  assert.equal(maxUploadBodyBytes(fileBytes), 4 * Math.ceil(fileBytes / 3) + 256 * 1024);
  assert.ok(maxUploadBodyBytes(fileBytes) > fileBytes * 4 / 3);
});

test("图片 URL host：监听全网地址时转换为浏览器可访问的本机地址", () => {
  assert.equal(browserSafeHost("0.0.0.0"), "127.0.0.1");
  assert.equal(browserSafeHost("::"), "127.0.0.1");
  assert.equal(browserSafeHost("::1"), "[::1]");
});
