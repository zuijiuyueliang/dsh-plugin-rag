import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { openStore } from "../lib/storage.js";
import { search, fuseRankedHits } from "../lib/retriever.js";

/** 桩嵌入器：含"语义"的文本更接近查询向量，不含的相似度低 */
function stubEmbedder() {
  return {
    async embed(texts) {
      return texts.map((t) => (t.includes("语义") ? [0.9, 0, 0] : [0.3, 0, 0]));
    }
  };
}

function setupStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-rm-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  const put = (title, content, kbId = "default") =>
    store.replaceDocument({
      kbId,
      path: path.join(dir, title),
      title,
      format: "md",
      size: content.length,
      mtimeMs: 1,
      contentHash: title,
      chunks: [{ seq: 0, content, headingPath: "", embedding: content.includes("语义") ? [0.9, 0, 0] : [0.3, 0, 0] }]
    });
  return { store, put };
}

test("fuseRankedHits：双路排名融合并去重", () => {
  const fused = fuseRankedHits(
    [{ chunkId: "c_1", score: 0.9 }, { chunkId: "c_2", score: 0.3 }],
    [{ chunkId: "c_2", score: 8.0 }, { chunkId: "c_3", score: 5.0 }],
    60
  );
  assert.deepEqual(fused.map((f) => f.chunkId), ["c_2", "c_1", "c_3"]);
  assert.ok(fused[0].score > fused[1].score);
  assert.ok(fused[1].score > fused[2].score);
  assert.equal(fused[0].denseScore, 0.3);
  assert.equal(fused[0].sparseScore, 8.0);
});

test("混合检索：关键词命中的块在融合后优先于纯语义相似块", async () => {
  const { store, put } = setupStore();
  // A：包含查询精确术语，但语义相似度低
  put("配置手册.md", "连接池 maxActive 默认值为 20，生产建议不超过 50。");
  // B：语义相似（包含"语义"），但不含任何查询术语
  put("概念文档.md", "这是一段语义相似但内容无关的泛化文本。");

  const query = "连接池 maxActive 配置在哪";
  const hybrid = await search(store, stubEmbedder(), query, {
    kb: "default", topK: 3, minScore: 0.05, queryPrefix: "", hybrid: true, rrfK: 60
  });
  assert.equal(hybrid.total, 2);
  assert.match(hybrid.results[0].content, /连接池/, "关键词命中块应排第一");
  assert.ok(hybrid.results[0].dense_score !== undefined);
  assert.ok(hybrid.results[0].sparse_score !== undefined);
  assert.equal(hybrid.results[1].sparse_score, undefined, "纯语义块无关键词分");

  const denseOnly = await search(store, stubEmbedder(), query, {
    kb: "default", topK: 3, minScore: 0.05, queryPrefix: "", hybrid: false, rrfK: 60
  });
  assert.match(denseOnly.results[0].content, /语义/, "纯向量模式下语义块排第一");
});

test("稀疏独有命中（向量未过阈值）也能进入融合结果并补齐内容", async () => {
  const { store, put } = setupStore();
  put("型号表.md", "设备型号 M-X2000，支持热插拔。");
  put("其他.md", "完全无关的内容，没有任何关键词。");

  // 查询含精确型号；桩嵌入器给两篇相同的低相似度，minScore 设为较高
  const result = await search(store, stubEmbedder(), "M-X2000 支持热插拔", {
    kb: "default", topK: 3, minScore: 0.5, queryPrefix: "", hybrid: true, rrfK: 60
  });
  assert.equal(result.total, 1);
  assert.match(result.results[0].content, /M-X2000/);
  assert.equal(result.results[0].dense_score, undefined, "向量通道未过阈值");
  assert.ok(result.results[0].sparse_score !== undefined);
});

test("kb 缺省时搜索全部知识库，结果带 kb_name", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-rm-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  const kbA = store.createKB("库A");
  const kbB = store.createKB("库B");
  store.replaceDocument({
    kbId: kbA.id,
    path: path.join(dir, "a.md"),
    title: "a.md",
    format: "md",
    size: 1,
    mtimeMs: 1,
    contentHash: "a",
    chunks: [{ seq: 0, content: "连接池配置说明", headingPath: "", embedding: [0.3, 0, 0], contentHash: "c1" }]
  });
  store.replaceDocument({
    kbId: kbB.id,
    path: path.join(dir, "b.md"),
    title: "b.md",
    format: "md",
    size: 1,
    mtimeMs: 1,
    contentHash: "b",
    chunks: [{ seq: 0, content: "部署流程说明", headingPath: "", embedding: [0.3, 0, 0], contentHash: "c2" }]
  });

  const result = await search(store, stubEmbedder(), "连接池", {
    topK: 5, minScore: 0.05, queryPrefix: "", hybrid: true, rrfK: 60
  });
  assert.equal(result.total, 2, "未指定 kb 应跨库返回");
  const fromA = result.results.find((r) => r.kb === kbA.id);
  const fromB = result.results.find((r) => r.kb === kbB.id);
  assert.ok(fromA && fromA.kb_name === "库A");
  assert.ok(fromB && fromB.kb_name === "库B");
});

test("图片路径在配置 imageBase 后为绝对地址", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-rm-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  store.replaceDocument({
    kbId: "default",
    path: path.join(dir, "a.md"),
    title: "a.md",
    format: "md",
    size: 1,
    mtimeMs: 1,
    contentHash: "h",
    chunks: [{
      seq: 0,
      content: "操作页面可以看到选项",
      headingPath: "",
      embedding: [0.3, 0, 0],
      contentHash: "c",
      page: 2,
      images: [{ seq: 0, file: "img-0.png", rel: "kb-images/default/h/img-0.png", mime: "image/png", page: 1, caption: "截图" }]
    }]
  });
  const result = await search(store, stubEmbedder(), "操作页面", {
    topK: 1, minScore: 0.05, hybrid: false, imageBase: "http://127.0.0.1:3080"
  });
  assert.ok(result.results[0].images);
  assert.match(result.results[0].images[0].path, /^http:\/\/127\.0\.0\.1:3080\/rag\/image\?path=/);
  assert.equal(result.results[0].images[0].page, 1);
  assert.equal(result.results[0].source.page, 2, "来源应带页码");
});

test("命中文本块时补齐同文档同页图片", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-rm-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  store.replaceDocument({
    kbId: "default", path: path.join(dir, "deck.pptx"), title: "deck.pptx", format: "pptx",
    size: 1, mtimeMs: 1, contentHash: "deck",
    chunks: [
      { seq: 0, content: "连接池部署架构", headingPath: "部署", page: 4, embedding: [0.9, 0, 0], contentHash: "a" },
      { seq: 1, content: "图片：连接池部署架构图", headingPath: "部署", page: 4, embedding: [0.1, 0, 0], contentHash: "b",
        images: [{ seq: 0, rel: "kb-images/default/deck/img-0.png", caption: "连接池部署架构图", mime: "image/png", page: 4 }] }
    ]
  });
  const result = await search(store, stubEmbedder(), "连接池部署架构", {
    topK: 1, minScore: 0.2, hybrid: false, imageBase: "http://127.0.0.1:3080"
  });
  assert.equal(result.results[0].source.page, 4);
  assert.equal(result.results[0].images[0].caption, "连接池部署架构图");
});

test("多图页检索：达到图片数量上限时整页截图优先", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-rm-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  store.replaceDocument({
    kbId: "default", path: path.join(dir, "multi.pptx"), title: "multi.pptx", format: "pptx",
    size: 1, mtimeMs: 1, contentHash: "multi",
    chunks: [{ seq: 0, content: "多图方案对比", headingPath: "方案", page: 2, embedding: [0.9, 0, 0], contentHash: "m",
      images: [
        { seq: 0, rel: "kb-images/default/multi/img-0.png", caption: "局部图", mime: "image/png", page: 2 },
        { seq: 2, rel: "kb-images/default/multi/img-2.png", caption: "第2页整体截图", mime: "image/png", page: 2, kind: "slide-screenshot", priority: 100 }
      ] }]
  });
  const result = await search(store, stubEmbedder(), "多图方案对比", {
    topK: 1, minScore: 0.2, hybrid: false, maxImagesPerResult: 1, imageBase: "http://127.0.0.1:3080"
  });
  assert.equal(result.results[0].images.length, 1);
  assert.equal(result.results[0].images[0].kind, "slide-screenshot");
});
