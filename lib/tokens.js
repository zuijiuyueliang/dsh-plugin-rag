// 文档解析时插入文本流的占位符：
// - 图片占位符 ⟦img:N⟧：标记图片在文本流中的锚点位置（分块时据此关联 chunk）
// - 页码占位符 ⟦page:N⟧：标记 PDF 页边界（分块时记录 chunk.page）
// 占位符使用私有区字符，分词器/嵌入不会产生有效词元；分块时会从内容中剥除。

export const IMG_TOKEN_RE = /⟦img:(\d+)⟧/g;
export const PAGE_TOKEN_RE = /⟦page:(\d+)⟧/g;

export function imgToken(seq) {
  return `⟦img:${seq}⟧`;
}

export function pageToken(page) {
  return `⟦page:${page}⟧`;
}

/** 把纯占位符行合并到相邻正文行，保证图片锚点不孤零零悬空 */
export function mergeImageTokens(text) {
  let out = text;
  out = out.replace(/\n+(?=⟦img:\d+⟧)/g, "");
  out = out.replace(/(⟦img:\d+⟧)\n+/g, "$1");
  // 行内 token 与后续文字之间不留空行（token 跟随其前文）
  out = out.replace(/⟦img:\d+⟧(?=\S)/g, (m) => `${m}\n`);
  return out;
}
