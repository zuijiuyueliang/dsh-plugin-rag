import test from "node:test";
import assert from "node:assert/strict";
import { tokenize, termFrequencies } from "../lib/tokenizer.js";

test("CJK 连续文本切成二元组", () => {
  assert.deepEqual(tokenize("连接池"), ["连接", "接池"]);
  assert.deepEqual(tokenize("数据库连接"), ["数据", "据库", "库连", "连接"]);
});

test("单个 CJK 字符保留", () => {
  assert.deepEqual(tokenize("池"), ["池"]);
});

test("拉丁词转小写作为一个词元", () => {
  assert.deepEqual(tokenize("maxActive 配置"), ["maxactive", "配置"]);
});

test("混合文本与标点忽略", () => {
  assert.deepEqual(tokenize("连接池 maxActive，默认 20！"), ["连接", "接池", "maxactive", "默认", "20"]);
});

test("termFrequencies 统计频次", () => {
  const tf = termFrequencies("连接 连接 连接池");
  assert.equal(tf.get("连接"), 3);
  assert.equal(tf.get("接池"), 1);
});
