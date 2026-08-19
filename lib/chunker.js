// 结构感知分块器（P0）：
// 1. 先按 Markdown 标题层级把文档切成"节"；
// 2. 每节按 空行 → 段落 → 句子标点 → 逗号/空格 的优先级递归切分；
// 3. 相邻块保留重叠，避免语义断裂；
// 4. 代码围栏块整块保留，超过块上限再按行切。

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*$/;
const FENCE_RE = /^\s*(```|~~~)/;
const IMG_TOKEN_RE = /⟦img:(\d+)⟧/g;
const PAGE_TOKEN_RE = /⟦page:(\d+)⟧/g;

export function normalizeChunkOptions(opts = {}) {
  return {
    chunkSize: clampInt(opts.chunkSize ?? 500, 100, 2000),
    chunkOverlap: clampInt(opts.chunkOverlap ?? 60, 0, 500),
    minChunkChars: clampInt(opts.minChunkChars ?? 50, 10, 200)
  };
}

function clampInt(value, min, max) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/** 分块 Markdown 文档，返回 [{ content, headingPath, seq }] */
export function chunkMarkdown(text, opts) {
  const options = normalizeChunkOptions(opts);
  const clean = stripFrontMatter(text.replace(/\r\n/g, "\n").trim());
  if (!clean) return [];
  const sections = collectMarkdownSections(clean);
  // 短文档不强行切分：每个节保留为一块（带标题路径）
  const pageState = { page: null };
  if (clean.length <= options.chunkSize) {
    return sections.map((section) => sectionToChunk(section, pageState));
  }
  const out = [];
  for (const section of sections) {
    if (isFencedCode(section.text)) {
      for (const content of splitCodeBlock(section.text, options)) {
        out.push({ content, headingPath: section.headingPath.join(" > "), seq: out.length, page: pageState.page });
      }
      continue;
    }
    for (const chunk of splitSection(section.text, options, pageState)) {
      out.push({ content: chunk.content, headingPath: section.headingPath.join(" > "), seq: out.length, ...(chunk.page ? { page: chunk.page } : {}), ...(chunk.images.length ? { images: chunk.images } : {}) });
    }
  }
  return out;
}

/** 分块纯文本（无标题结构） */
export function chunkPlainText(text, opts) {
  const options = normalizeChunkOptions(opts);
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  const pageState = { page: null };
  if (clean.length <= options.chunkSize) {
    const meta = extractParagraphTokens(clean, pageState);
    if (!meta.clean) return [];
    return [{ content: meta.clean, headingPath: "", seq: 0, ...(pageState.page ? { page: pageState.page } : {}), ...(meta.images.length ? { images: meta.images } : {}) }];
  }
  const out = [];
  for (const chunk of splitSection(clean, options, pageState)) {
    out.push({ content: chunk.content, headingPath: "", seq: out.length, ...(chunk.page ? { page: chunk.page } : {}), ...(chunk.images.length ? { images: chunk.images } : {}) });
  }
  return out;
}

/** 去掉 Markdown YAML front matter（与 parser.js 一致，防御性处理） */
function stripFrontMatter(text) {
  const m = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return m ? text.slice(m[0].length) : text;
}

/** 按内容格式自动选择分块入口 */
export function chunkDocument(text, format, opts) {
  return format === "md" ? chunkMarkdown(text, opts) : chunkPlainText(text, opts);
}

// ── 内部实现 ──────────────────────────────────────────────

/** 按标题层级收集节：{ headingPath: string[], text: string } */
function collectMarkdownSections(text) {
  const lines = text.split("\n");
  const sections = [];
  let currentPath = [];
  let buffer = [];
  let inFence = false;

  const flush = () => {
    const body = buffer.join("\n").trim();
    if (body) sections.push({ headingPath: [...currentPath], text: body });
    buffer = [];
  };

  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      buffer.push(line);
      continue;
    }
    if (!inFence) {
      const m = line.match(HEADING_RE);
      if (m) {
        flush();
        const level = m[1].length;
        const title = m[2];
        currentPath = currentPath.slice(0, level - 1);
        currentPath.push(title);
        continue;
      }
    }
    buffer.push(line);
  }
  flush();
  return sections;
}

function isFencedCode(text) {
  return FENCE_RE.test(text.trim());
}

/** 短文档：整节一块（剥占位符、收集图片与页码） */
function sectionToChunk(section, pageState) {
  const meta = extractParagraphTokens(section.text, pageState);
  if (!meta.clean) {
    return { content: "", headingPath: section.headingPath.join(" > "), seq: 0 };
  }
  return {
    content: meta.clean,
    headingPath: section.headingPath.join(" > "),
    seq: 0,
    ...(pageState.page ? { page: pageState.page } : {}),
    ...(meta.images.length ? { images: meta.images } : {})
  };
}

/** 把一个节（正文段落）切成块；图片锚点跟随段落尾部 */
function splitSection(text, opts, pageState) {
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const out = [];
  for (const paragraph of paragraphs) {
    const meta = extractParagraphTokens(paragraph, pageState);
    if (!meta.clean) continue;
    const pieces = recursiveCut(meta.clean, opts).filter((piece) => piece.length >= opts.minChunkChars);
    if (pieces.length === 0) {
      // 短标签段落（如"影像附件1"）不够 minChunkChars 时：
      // 有图片则并入前一个块（图片属于其上方的正文），否则丢弃
      if (meta.images.length > 0 && out.length > 0) {
        out[out.length - 1].images = [...(out[out.length - 1].images ?? []), ...meta.images];
      } else if (meta.images.length > 0) {
        out.push({ content: meta.clean, page: pageState.page ?? undefined, images: meta.images });
      }
      continue;
    }
    for (let i = 0; i < pieces.length; i++) {
      out.push({
        content: pieces[i],
        page: pageState.page ?? undefined,
        images: i === pieces.length - 1 ? meta.images : []
      });
    }
  }
  return out;
}

/** 剥除图片/页码占位符，返回 { clean, images } 并更新页码状态 */
function extractParagraphTokens(text, pageState) {
  const images = [];
  const clean = text
    .replace(IMG_TOKEN_RE, (_m, seq) => {
      images.push(Number(seq));
      return "";
    })
    .replace(PAGE_TOKEN_RE, (_m, page) => {
      pageState.page = Number(page);
      return "";
    })
    .trim();
  return { clean, images };
}

/**
 * 递归长度切分：在目标长度附近优先找更自然的分隔点，
 * 尾部回退 chunkOverlap 个字符，保证上下文连续。
 */
function recursiveCut(text, opts) {
  const { chunkSize, chunkOverlap } = opts;
  if (text.length <= chunkSize) return [text];
  const cut = findCut(text, chunkSize);
  const head = text.slice(0, cut).trim();
  const tail = text.slice(Math.max(0, cut - chunkOverlap)).trim();
  return [head, ...recursiveCut(tail, opts)];
}

/** 在 [size*0.5, size] 区间内从后往前找分隔符 */
function findCut(text, size) {
  const start = Math.floor(size * 0.5);
  const region = text.slice(start, size);
  const separators = ["\n\n", "\n", "。", "！", "？", "；", ".", "!", "?", ";", "，", ",", " "];
  for (const sep of separators) {
    const idx = region.lastIndexOf(sep);
    if (idx !== -1) {
      const cut = start + idx + sep.length;
      if (cut >= 1 && cut < text.length) return cut;
    }
  }
  return size;
}

/** 代码围栏块：整块保留；超过上限按行切，首尾保留围栏标记 */
function splitCodeBlock(text, opts) {
  if (text.length <= opts.chunkSize) return [text];
  const lines = text.split("\n");
  const fence = lines[0];
  const inner = lines.slice(1, -1);
  const out = [];
  let buffer = [];
  let size = 0;
  for (const line of inner) {
    if (size + line.length + 1 > opts.chunkSize && buffer.length > 0) {
      out.push(buffer.join("\n"));
      buffer = [];
      size = 0;
    }
    buffer.push(line);
    size += line.length + 1;
  }
  if (buffer.length > 0) out.push(buffer.join("\n"));
  // 给第一块和最后一块补围栏标记
  out[0] = `${fence}\n${out[0]}`;
  out[out.length - 1] = `${out[out.length - 1]}\n${fence}`;
  return out;
}
