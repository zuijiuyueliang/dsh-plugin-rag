import test from "node:test";
import assert from "node:assert/strict";
import { registerKnowledgeTools } from "../lib/tool.js";

function captureSearchTool(result) {
  const definitions = [];
  const runtime = {
    status: () => ({ timeoutMs: 1000, topK: 5 }),
    search: async () => result,
    listKBs: () => [],
    upload: async () => ({ docId: 1, chunks: 1 })
  };
  registerKnowledgeTools({ tools: { register: (definition) => definitions.push(definition) } }, runtime);
  return definitions.find((definition) => definition.name === "knowledge_search");
}

test("knowledge_search 图片 schema 与实际返回一致，并向模型输出 Markdown 图片", async () => {
  const value = {
    query: "架构", kb: "default", total: 1,
    results: [{
      chunk_id: "c_1", score: 1, content: "系统架构", source: { title: "deck.pptx", path: "deck.pptx", page: 2 }, kb: "default",
      images: [{ path: "http://127.0.0.1:3080/rag/image?path=x", page: 2, caption: "整页", kind: "slide-screenshot", priority: 100 }]
    }]
  };
  const tool = captureSearchTool(value);
  const imageProperties = tool.output.schema.properties.results.items.properties.images.items.properties;
  assert.ok(imageProperties.kind && imageProperties.priority, "工具 schema 必须声明实际返回的图片字段");
  assert.deepEqual(await tool.execute({ query: "架构" }), value);
  const rendered = tool.output.render({ query: "架构" }, value);
  assert.match(rendered[0].text, /!\[整页\]\(http:\/\/127\.0\.0\.1:3080\/rag\/image\?path=x\)/);
  assert.match(rendered[0].text, /slide-screenshot/);
});
