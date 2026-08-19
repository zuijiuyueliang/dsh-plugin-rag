import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { openStore } from "../lib/storage.js";

function vec(values) {
  return values;
}

test("replaceDocument 幂等：重复导入不产生重复块", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-store-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  const doc = {
    kbId: "default",
    path: path.join(dir, "a.md"),
    title: "a.md",
    format: "md",
    size: 100,
    mtimeMs: 1,
    contentHash: "h1",
    chunks: [
      { seq: 0, content: "第一块内容", headingPath: "", embedding: vec([1, 0, 0, 0]), contentHash: "c1" },
      { seq: 1, content: "第二块内容", headingPath: "标题", embedding: vec([0, 1, 0, 0]), contentHash: "c2" }
    ]
  };
  store.replaceDocument(doc);
  store.replaceDocument({ ...doc, mtimeMs: 2, contentHash: "h2" });
  const counts = store.counts();
  assert.equal(counts.files, 1);
  assert.equal(counts.chunks, 2);
});

test("searchVectors 按余弦排序并支持阈值与 topK", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-store-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  store.replaceDocument({
    kbId: "default",
    path: path.join(dir, "a.md"),
    title: "a.md",
    format: "md",
    size: 1,
    mtimeMs: 1,
    contentHash: "h",
    chunks: [
      { seq: 0, content: "关于连接池的内容", headingPath: "", embedding: vec([1, 0, 0, 0]), contentHash: "c1" },
      { seq: 1, content: "关于慢查询的内容", headingPath: "", embedding: vec([0, 1, 0, 0]), contentHash: "c2" }
    ]
  });
  const hits = store.searchVectors(new Float32Array([1, 0, 0, 0]), { topK: 1, minScore: 0.5 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].content, "关于连接池的内容");
  assert.equal(hits[0].kbName, "默认知识库");
  assert.ok(Math.abs(hits[0].score - 1) < 1e-6);

  const none = store.searchVectors(new Float32Array([1, 0, 0, 0]), { topK: 5, minScore: 0.99 });
  assert.equal(none.length, 1, "最高相似度 1 应命中");
});

test("分块调试与同页图片：可查看完整映射并聚合同页图片", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-store-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  const image = { seq: 0, rel: "kb-images/default/h/img-0.png", caption: "架构图", mime: "image/png", page: 3 };
  const docId = store.replaceDocument({
    kbId: "default", path: path.join(dir, "deck.pptx"), title: "deck.pptx", format: "pptx",
    size: 1, mtimeMs: 1, contentHash: "h",
    chunks: [
      { seq: 0, content: "系统架构说明", headingPath: "架构", page: 3, embedding: vec([1, 0]), contentHash: "c0" },
      { seq: 1, content: "图片：架构图", headingPath: "架构", page: 3, images: [image], embedding: vec([0, 1]), contentHash: "c1" }
    ]
  });
  const chunks = store.listChunks(docId);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].heading_path, "架构");
  assert.deepEqual(chunks[1].images, [image]);
  assert.deepEqual(store.getPageImages(docId, 3), [image]);
});

test("removeDocument 级联删除块", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-store-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  const docId = store.replaceDocument({
    kbId: "default",
    path: path.join(dir, "a.md"),
    title: "a.md",
    format: "md",
    size: 1,
    mtimeMs: 1,
    contentHash: "h",
    chunks: [{ seq: 0, content: "内容", headingPath: "", embedding: vec([1, 0]), contentHash: "c" }]
  });
  assert.equal(store.removeDocument(docId), 1);
  assert.equal(store.counts().files, 0);
  assert.equal(store.counts().chunks, 0);
});

test("知识库：创建 / 重命名 / 统计 / 删除", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-store-"));
  const store = openStore(path.join(dir, "kb.sqlite"));

  const kb = store.createKB("公司知识库");
  assert.ok(kb.id.startsWith("kb_"));
  assert.equal(kb.name, "公司知识库");
  assert.throws(() => store.createKB(" 公司知识库 "), /已存在/);
  assert.throws(() => store.createKB("   "), /不能为空/);

  store.replaceDocument({
    kbId: kb.id,
    path: path.join(dir, "a.md"),
    title: "a.md",
    format: "md",
    size: 1,
    mtimeMs: 1,
    contentHash: "h",
    chunks: [{ seq: 0, content: "内容", headingPath: "", embedding: vec([1, 0]), contentHash: "c" }]
  });

  const listed = store.listKBs();
  const target = listed.find((k) => k.id === kb.id);
  assert.equal(target.documents, 1);
  assert.equal(target.chunks, 1);

  const renamed = store.renameKB(kb.id, "新名字");
  assert.equal(renamed.name, "新名字");

  assert.ok(store.deleteKB(kb.id));
  assert.throws(() => store.deleteKB("default"), /至少需要保留一个知识库/);
  assert.equal(store.listKBs().length, 1);
});

test("listDocuments 按知识库过滤", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-store-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  const kb = store.createKB("库A");
  store.replaceDocument({
    kbId: kb.id,
    path: path.join(dir, "a.md"),
    title: "a.md",
    format: "md",
    size: 1,
    mtimeMs: 1,
    contentHash: "h",
    chunks: [{ seq: 0, content: "内容", headingPath: "", embedding: vec([1, 0]), contentHash: "c" }]
  });
  assert.equal(store.listDocuments(kb.id).length, 1);
  assert.equal(store.listDocuments("default").length, 0);
  assert.equal(store.listDocuments().length, 1, "不过滤时返回全部文档");
});

test("BM25 稀疏索引：写入、检索、删除联动", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-store-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  const docId = store.replaceDocument({
    kbId: "default",
    path: path.join(dir, "a.md"),
    title: "a.md",
    format: "md",
    size: 1,
    mtimeMs: 1,
    contentHash: "h",
    chunks: [
      { seq: 0, content: "连接池 maxActive 默认值为 20", headingPath: "", embedding: vec([1, 0]), contentHash: "c1" },
      { seq: 1, content: "慢查询日志超过一秒记录", headingPath: "", embedding: vec([0, 1]), contentHash: "c2" }
    ]
  });

  const english = store.searchSparse("maxactive", { topK: 5 });
  assert.equal(english.length, 1);
  assert.match(english[0].chunkId, /^c_/);

  // 中文二元组：2 字查询"连接"也能命中"连接池"
  const cjk = store.searchSparse("连接", { topK: 5 });
  assert.equal(cjk.length, 1);

  const noHit = store.searchSparse("完全无关的词", { topK: 5 });
  assert.equal(noHit.length, 0);

  store.removeDocument(docId);
  assert.equal(store.searchSparse("maxactive", { topK: 5 }).length, 0);
  assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM chunk_terms").get().n, 0);
});

test("存量数据回填：切片已存在但词元索引为空时自动重建", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-store-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  store.replaceDocument({
    kbId: "default",
    path: path.join(dir, "a.md"),
    title: "a.md",
    format: "md",
    size: 1,
    mtimeMs: 1,
    contentHash: "h",
    chunks: [{ seq: 0, content: "数据库连接池配置", headingPath: "", embedding: vec([1, 0]), contentHash: "c" }]
  });
  // 模拟旧库：清空词元索引后重新打开，应自动回填
  store.db.exec("DELETE FROM chunk_terms");
  store.close();

  const reopened = openStore(path.join(dir, "kb.sqlite"));
  const hits = reopened.searchSparse("连接", { topK: 5 });
  assert.equal(hits.length, 1);
  reopened.close();
});

test("品牌守卫：非法 kb / docId 被拒绝", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-store-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  assert.throws(() => store.searchVectors(new Float32Array([1, 0]), { kb: "公司知识库" }), TypeError);
  assert.throws(() => store.searchSparse("查询", { kb: "kb_不合法" }), TypeError);
  assert.throws(() => store.listDocuments("其他库"), TypeError);
  assert.throws(() => store.deleteKB("不存在的库"), TypeError);
  assert.throws(() => store.removeDocument("abc"), TypeError);
  assert.throws(() => store.replaceDocument({
    kbId: "../evil",
    path: path.join(dir, "a.md"),
    title: "a.md",
    format: "md",
    size: 1,
    mtimeMs: 1,
    contentHash: "h",
    chunks: []
  }), TypeError);
});

test("chunks.images 列：写入与检索往返", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-store-"));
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
      embedding: vec([1, 0]),
      contentHash: "c",
      images: [{ seq: 0, file: "img-0.png", rel: "kb-images/default/h/img-0.png", mime: "image/png", page: 1, caption: "截图" }]
    }]
  });
  const hits = store.searchVectors(new Float32Array([1, 0]), { topK: 1, minScore: 0.5 });
  assert.equal(hits[0].images.length, 1);
  assert.equal(hits[0].images[0].rel, "kb-images/default/h/img-0.png");
  assert.equal(hits[0].images[0].caption, "截图");
});

test("chunks.page 列：页码写入与检索往返", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-store-"));
  const store = openStore(path.join(dir, "kb.sqlite"));
  store.replaceDocument({
    kbId: "default",
    path: path.join(dir, "a.pdf"),
    title: "a.pdf",
    format: "pdf",
    size: 1,
    mtimeMs: 1,
    contentHash: "h",
    chunks: [
      { seq: 0, content: "第一页内容", headingPath: "", page: 1, embedding: vec([1, 0]), contentHash: "c1" },
      { seq: 1, content: "第三页内容", headingPath: "", page: 3, embedding: vec([0, 1]), contentHash: "c2" }
    ]
  });
  const hits = store.searchVectors(new Float32Array([1, 0]), { topK: 5, minScore: 0 });
  const page1 = hits.find((h) => h.content === "第一页内容");
  assert.equal(page1.page, 1);
  const page3 = hits.find((h) => h.content === "第三页内容");
  assert.equal(page3.page, 3);

  const detail = store.getChunkDetails([page1.chunkId]);
  assert.equal(detail[0].page, 1);
});
