import test from "node:test";
import assert from "node:assert/strict";
import {
  isKbId,
  assertKbId,
  isChunkId,
  assertChunkId,
  chunkIdFromNumber,
  chunkIdToNumber,
  isDocId,
  assertDocId
} from "../lib/brands.js";

test("知识库 id：合法/非法判定", () => {
  assert.equal(isKbId("default"), true);
  assert.equal(isKbId("kb_1a2b3c4d"), true);
  assert.equal(isKbId("kb_0123456789abcdef"), true);
  assert.equal(isKbId("其他库"), false);
  assert.equal(isKbId("KB_123"), false);
  assert.equal(isKbId("kb_"), false);
  assert.equal(isKbId(123), false);
  assert.equal(isKbId(""), false);
});

test("assertKbId 品牌化并拒绝裸字符串", () => {
  assert.equal(assertKbId("kb_aabbccdd"), "kb_aabbccdd");
  assert.throws(() => assertKbId("公司知识库"), TypeError);
  assert.throws(() => assertKbId("../../etc"), TypeError);
  assert.throws(() => assertKbId(undefined), TypeError);
});

test("切片 id：构造/解析/校验闭环", () => {
  assert.equal(chunkIdFromNumber(12), "c_12");
  assert.equal(chunkIdToNumber("c_12"), 12);
  assert.throws(() => chunkIdFromNumber(0), TypeError);
  assert.throws(() => chunkIdFromNumber(-1), TypeError);
  assert.throws(() => chunkIdToNumber("12"), TypeError);
  assert.throws(() => chunkIdToNumber("c_0"), TypeError);
  assert.equal(isChunkId("c_1"), true);
  assert.equal(isChunkId("c_01"), false);
});

test("文档 id：正整数判定与标准化", () => {
  assert.equal(assertDocId(1), 1);
  assert.equal(assertDocId("42"), 42);
  assert.equal(isDocId(0), false);
  assert.equal(isDocId("0"), false);
  assert.equal(isDocId("abc"), false);
  assert.throws(() => assertDocId("1; DROP TABLE"), TypeError);
});
