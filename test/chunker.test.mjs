import test from "node:test";
import assert from "node:assert/strict";
import { chunkMarkdown, chunkPlainText, chunkDocument } from "../lib/chunker.js";
import { imgToken, pageToken } from "../lib/tokens.js";

test("空文档返回空数组", () => {
  assert.deepEqual(chunkMarkdown("   \n\n  "), []);
  assert.deepEqual(chunkPlainText(""), []);
});

test("短文档整体作为一块", () => {
  const chunks = chunkMarkdown("只有一句话的知识点。");
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].content, "只有一句话的知识点。");
  assert.equal(chunks[0].headingPath, "");
});

test("按标题分层并记录标题路径", () => {
  const chunks = chunkMarkdown("# 数据库\n\n## 连接池\n\n连接池配置在 application.yml。\n\n## 慢查询\n\n慢查询日志在 logs/ 下。");
  assert.ok(chunks.length >= 2);
  assert.ok(chunks.some((c) => c.headingPath === "数据库 > 连接池"));
  assert.ok(chunks.some((c) => c.headingPath === "数据库 > 慢查询"));
});

test("长段落切分且相邻块有重叠", () => {
  const long = "句子甲".repeat(0) + "这是一段很长的中文内容。".repeat(60);
  const opts = { chunkSize: 200, chunkOverlap: 40 };
  const chunks = chunkPlainText(long, opts);
  assert.ok(chunks.length >= 2);
  for (const chunk of chunks) assert.ok(chunk.content.length <= 200, `块超长: ${chunk.content.length}`);
  // 第二块开头应包含第一块末尾的重叠内容
  const tail = chunks[0].content.slice(-40);
  assert.ok(chunks[1].content.startsWith(tail.slice(0, 20)), "相邻块缺少重叠");
});

test("去掉 YAML front matter 后分块", () => {
  const md = "---\ntitle: 示例\ntags: [a]\n---\n\n# 标题\n\n正文内容。";
  const chunks = chunkMarkdown(md);
  assert.ok(chunks.every((c) => !c.content.includes("tags:")));
  assert.ok(chunks.some((c) => c.headingPath === "标题"));
});

test("短代码块整块保留", () => {
  const md = "# 代码\n\n```js\nconst a = 1;\n```\n\n后面还有正文。";
  const chunks = chunkMarkdown(md);
  const code = chunks.find((c) => c.content.includes("```"));
  assert.ok(code && code.content.includes("const a = 1;"));
});

test("chunkDocument 按格式分发", () => {
  assert.deepEqual(chunkDocument("一句话。", "md"), chunkMarkdown("一句话。"));
  assert.deepEqual(chunkDocument("一句话。", "txt"), chunkPlainText("一句话。"));
});

test("图片/页码占位符：剥除并挂到 chunk 上", () => {
  const md = `# 操作说明

操作页面可以看到高级设置选项，在这里开启调试模式。${imgToken(0)}

${pageToken(2)}设置后点击保存即可生效。
`;
  const chunks = chunkMarkdown(md, { chunkSize: 500, chunkOverlap: 0 });
  // 短文档走整节一块：占位符剥除，图片与页码挂到该块
  assert.equal(chunks.length, 1);
  const chunk = chunks[0];
  assert.match(chunk.content, /高级设置/);
  assert.match(chunk.content, /保存/);
  assert.deepEqual(chunk.images, [0]);
  assert.equal(chunk.page, 2);
  assert.ok(!chunk.content.includes("⟦"), "内容中不应残留占位符");
});

test("纯占位符段落被忽略", () => {
  const chunks = chunkPlainText(`正文一段。\n\n${imgToken(3)}\n\n后续一段。`);
  assert.equal(chunks.length, 1);
  assert.ok(chunks.every((c) => !c.content.includes("⟦")));
});

test("短标签段落带图时并入前一块", () => {
  const text = `心电图检查结论：正常心电图，心率 63 bpm。\n\n${imgToken(5)}影像附件1`;
  const chunks = chunkPlainText(text, { chunkSize: 500, chunkOverlap: 0 });
  assert.equal(chunks.length, 1);
  assert.deepEqual(chunks[0].images, [5], "图片应并入上方正文块");
  assert.match(chunks[0].content, /正常心电图/);
});
