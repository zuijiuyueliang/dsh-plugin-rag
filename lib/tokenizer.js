// 轻量中文分词器（零依赖）：
// - 连续 CJK 文本切成二元组（如 "连接池" → ["连接", "接池"]），
//   单个 CJK 字符也保留（支持 1 字符查询）；
// - 连续字母/数字转小写整体作为一个词元（如 "maxActive" → ["maxactive"]）；
// - 其余标点/空白忽略。
// 该策略不需要分词库，对知识库检索（型号、编号、中文短语）足够用。

const CJK_RANGES = [
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xf900, 0xfaff]
];

function isCjk(code) {
  return CJK_RANGES.some(([lo, hi]) => code >= lo && code <= hi);
}

function isWordChar(code) {
  return (code >= 0x30 && code <= 0x39) || // 0-9
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x61 && code <= 0x7a); // a-z
}

/**
 * 把文本切成词元数组。
 * @param {string} text
 * @returns {string[]}
 */
export function tokenize(text) {
  const tokens = [];
  let cjkRun = "";
  let wordRun = "";

  const flushCjk = () => {
    if (!cjkRun) return;
    if (cjkRun.length === 1) {
      tokens.push(cjkRun);
    } else {
      for (let i = 0; i < cjkRun.length - 1; i++) {
        tokens.push(cjkRun.slice(i, i + 2));
      }
    }
    cjkRun = "";
  };

  const flushWord = () => {
    if (wordRun) {
      tokens.push(wordRun.toLowerCase());
      wordRun = "";
    }
  };

  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (isCjk(code)) {
      flushWord();
      cjkRun += ch;
    } else if (isWordChar(code)) {
      flushCjk();
      wordRun += ch;
    } else {
      flushCjk();
      flushWord();
    }
  }
  flushCjk();
  flushWord();
  return tokens;
}

/** 词元 → 频次映射 */
export function termFrequencies(text) {
  const map = new Map();
  for (const term of tokenize(text)) {
    map.set(term, (map.get(term) ?? 0) + 1);
  }
  return map;
}
