import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { createRuntime } from "../lib/runtime.js";

test("runtime.dispose 关闭 SQLite 并释放文件句柄", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-runtime-"));
  const runtime = createRuntime({ logger: undefined });
  runtime.updateConfig({ dataDir: dir, autoScan: false });

  runtime.listKBs(); // 触发懒加载，打开存储
  assert.ok(fs.existsSync(path.join(dir, "kb.sqlite")));

  runtime.dispose();
  assert.throws(() => runtime.listKBs(), /已销毁/);

  // Windows 下句柄未释放会导致删除失败；能删掉说明连接已关闭
  fs.rmSync(dir, { recursive: true, force: true });
  assert.ok(!fs.existsSync(dir), "dispose 后数据目录应可整体删除");
});

test("dispose 后 scan 静默取消、search 拒绝执行", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-runtime-"));
  const runtime = createRuntime({ logger: undefined });
  runtime.updateConfig({ dataDir: dir, autoScan: false });

  runtime.dispose();

  const scanResult = await runtime.scan();
  assert.equal(scanResult.cancelled, true);

  await assert.rejects(() => runtime.search("查询"), /已销毁/);
});

test("validate 对非法配置抛错、合法配置通过", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-runtime-"));
  const runtime = createRuntime({ logger: undefined });

  runtime.updateConfig({
    dataDir: path.join(dir, "data"),
    kbDir: path.join(dir, "data", "docs"),
    autoScan: false,
    modelDir: ""
  });
  runtime.validate(); // 合法：目录可创建、模型名/镜像源为默认值
  assert.ok(fs.existsSync(path.join(dir, "data", "docs")));

  // modelDir 不存在 → 报错
  runtime.updateConfig({ modelDir: path.join(dir, "no-such-model") });
  assert.throws(() => runtime.validate(), /modelDir 不存在/);

  // dataDir 指向文件 → 报错
  const file = path.join(dir, "a-file");
  fs.writeFileSync(file, "x");
  runtime.updateConfig({ dataDir: file, modelDir: "" });
  assert.throws(() => runtime.validate(), /不是目录|不可创建/);

  // remoteHost 非法 → 报错
  runtime.updateConfig({ dataDir: path.join(dir, "data2"), remoteHost: "not-a-url" });
  assert.throws(() => runtime.validate(), /remoteHost/);

  // embeddingModel 为空 → 报错
  runtime.updateConfig({ remoteHost: "https://hf-mirror.com", embeddingModel: "  " });
  assert.throws(() => runtime.validate(), /embeddingModel/);
});

test("品牌守卫：runtime 拒绝非法 kb / docId", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-runtime-"));
  const runtime = createRuntime({ logger: undefined });
  runtime.updateConfig({ dataDir: dir, autoScan: false });

  assert.throws(() => runtime.renameKB("公司知识库", "新名"), TypeError);
  assert.throws(() => runtime.deleteKB("kb_xx"), TypeError);
  assert.throws(() => runtime.listDocuments("其他库"), TypeError);
  assert.throws(() => runtime.removeDocument("abc"), TypeError);
  await assert.rejects(() => runtime.search("查询", { kb: "任意字符串" }), TypeError);
  await assert.rejects(() => runtime.upload("任意字符串", "a.md", "内容"), TypeError);
});

test("resolveImage：限 kb-images 目录并防路径穿越", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rag-runtime-"));
  const runtime = createRuntime({ logger: undefined });
  runtime.updateConfig({ dataDir: dir, autoScan: false });

  const imageDir = path.join(dir, "kb-images", "default", "hash1");
  fs.mkdirSync(imageDir, { recursive: true });
  fs.writeFileSync(path.join(imageDir, "img-0.png"), Buffer.from("png"));

  const ok = runtime.resolveImage("kb-images/default/hash1/img-0.png");
  assert.ok(ok.abs.endsWith("img-0.png"));
  assert.equal(ok.mime, "image/png");

  assert.throws(() => runtime.resolveImage("../../Windows/win.ini"), /非法图片路径/);
  assert.throws(() => runtime.resolveImage("kb-images/../../secret.txt"), /越界|不存在/);
  assert.throws(() => runtime.resolveImage("kb-images\\default\\x.png"), /非法图片路径/);
  assert.throws(() => runtime.resolveImage("kb-images/default/hash1/nope.png"), /不存在/);
});
