// SQLite 存储层（Node 内置 node:sqlite，零外部依赖）。
// 双路索引：chunks.embedding（向量，余弦）+ chunk_terms（BM25 词元索引）。
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { termFrequencies, tokenize } from "./tokenizer.js";
import { assertChunkId, assertDocId, assertKbId, chunkIdFromNumber, chunkIdToNumber } from "./brands.js";

export function openStore(dbPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS kb (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kb_id TEXT NOT NULL,
      title TEXT NOT NULL,
      path TEXT NOT NULL UNIQUE,
      format TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      mtime_ms INTEGER NOT NULL DEFAULT 0,
      content_hash TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doc_id INTEGER NOT NULL,
      kb_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      content TEXT NOT NULL,
      heading_path TEXT NOT NULL DEFAULT '',
      embedding BLOB,
      content_hash TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc_id);
    CREATE INDEX IF NOT EXISTS idx_chunks_kb ON chunks(kb_id);
  `);
  ensureSparseSchema(db);
  const kb = db.prepare("SELECT id FROM kb WHERE id = ?").get("default");
  if (!kb) {
    db.prepare("INSERT INTO kb (id, name, created_at) VALUES (?, ?, ?)")
      .run("default", "默认知识库", new Date().toISOString());
  }
  return new RagStore(db);
}

/** 稀疏索引（BM25）schema 迁移：加 token_count 列、建 chunk_terms 表、回填存量数据 */
function ensureSparseSchema(db) {
  const cols = db.prepare("SELECT name FROM pragma_table_info('chunks')").all();
  if (!cols.some((c) => c.name === "token_count")) {
    db.exec("ALTER TABLE chunks ADD COLUMN token_count INTEGER NOT NULL DEFAULT 0");
  }
  if (!cols.some((c) => c.name === "images")) {
    db.exec("ALTER TABLE chunks ADD COLUMN images TEXT NOT NULL DEFAULT '[]'");
  }
  if (!cols.some((c) => c.name === "page")) {
    db.exec("ALTER TABLE chunks ADD COLUMN page INTEGER");
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS chunk_terms (
      chunk_id INTEGER NOT NULL,
      term TEXT NOT NULL,
      tf INTEGER NOT NULL,
      PRIMARY KEY (chunk_id, term)
    );
    CREATE INDEX IF NOT EXISTS idx_chunk_terms_term ON chunk_terms(term);
  `);

  // 存量数据回填：有切片但没有词元索引时，全量重建稀疏索引
  const chunkCount = db.prepare("SELECT COUNT(*) AS n FROM chunks").get().n;
  const termCount = db.prepare("SELECT COUNT(*) AS n FROM chunk_terms").get().n;
  if (chunkCount > 0 && termCount === 0) {
    const rows = db.prepare("SELECT id, content FROM chunks").all();
    const insertTerm = db.prepare("INSERT OR REPLACE INTO chunk_terms (chunk_id, term, tf) VALUES (?, ?, ?)");
    const updateLen = db.prepare("UPDATE chunks SET token_count = ? WHERE id = ?");
    for (const row of rows) {
      const tf = termFrequencies(row.content);
      const total = [...tf.values()].reduce((a, b) => a + b, 0);
      updateLen.run(total, row.id);
      for (const [term, count] of tf) insertTerm.run(row.id, term, count);
    }
  }
}

export class RagStore {
  constructor(db) {
    this.db = db;
  }

  close() {
    this.db.close();
  }

  findDocumentByPath(filePath) {
    return this.db.prepare("SELECT * FROM documents WHERE path = ?").get(filePath) ?? null;
  }

  findDocument(docId) {
    docId = assertDocId(docId);
    return this.db.prepare("SELECT * FROM documents WHERE id = ?").get(docId) ?? null;
  }

  // ── 知识库（KB）管理 ────────────────────────────────────

  findKB(kbId) {
    assertKbId(kbId);
    return this.db.prepare("SELECT * FROM kb WHERE id = ?").get(kbId) ?? null;
  }

  listKBs() {
    return this.db.prepare(`
      SELECT k.id, k.name, k.created_at,
        (SELECT COUNT(*) FROM documents d WHERE d.kb_id = k.id) AS documents,
        (SELECT COUNT(*) FROM chunks c WHERE c.kb_id = k.id) AS chunks
      FROM kb k
      ORDER BY k.created_at
    `).all();
  }

  createKB(name) {
    const normalized = normalizeKBName(name);
    const existing = this.db.prepare("SELECT id FROM kb WHERE name = ?").get(normalized);
    if (existing) throw new Error(`知识库已存在: ${normalized}`);
    const id = `kb_${randomBytes(4).toString("hex")}`;
    this.db.prepare("INSERT INTO kb (id, name, created_at) VALUES (?, ?, ?)")
      .run(id, normalized, new Date().toISOString());
    return this.findKB(id);
  }

  renameKB(kbId, name) {
    assertKbId(kbId);
    const normalized = normalizeKBName(name);
    const kb = this.findKB(kbId);
    if (!kb) throw new Error(`知识库不存在: ${kbId}`);
    const clash = this.db.prepare("SELECT id FROM kb WHERE name = ? AND id != ?").get(normalized, kbId);
    if (clash) throw new Error(`知识库已存在: ${normalized}`);
    this.db.prepare("UPDATE kb SET name = ? WHERE id = ?").run(normalized, kbId);
    return this.findKB(kbId);
  }

  deleteKB(kbId) {
    assertKbId(kbId);
    const kb = this.findKB(kbId);
    if (!kb) throw new Error(`知识库不存在: ${kbId}`);
    const total = this.db.prepare("SELECT COUNT(*) AS n FROM kb").get();
    if (total.n <= 1) throw new Error("至少需要保留一个知识库");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("DELETE FROM chunks WHERE kb_id = ?").run(kbId);
      this.db.prepare("DELETE FROM documents WHERE kb_id = ?").run(kbId);
      this.db.prepare("DELETE FROM kb WHERE id = ?").run(kbId);
      this.db.exec("COMMIT");
      return true;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  // ── 文档 ────────────────────────────────────────────────

  /**
   * 幂等替换一篇文档及其全部块（一个事务）：
   * 重复导入 = 覆盖，不产生重复块；中途失败自动回滚。
   */
  replaceDocument({ kbId, path, title, format, size, mtimeMs, contentHash, chunks }) {
    assertKbId(kbId);
    const now = new Date().toISOString();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.findDocumentByPath(path);
      let docId;
      if (existing) {
        docId = existing.id;
        this.db.prepare(`
          UPDATE documents SET kb_id = ?, title = ?, format = ?, size = ?,
            mtime_ms = ?, content_hash = ?, status = 'indexed', error = NULL, updated_at = ?
          WHERE id = ?
        `).run(kbId, title, format, size, mtimeMs, contentHash, now, docId);
        // 先删旧块的词元索引，再删块
        const oldChunks = this.db.prepare("SELECT id FROM chunks WHERE doc_id = ?").all(docId);
        if (oldChunks.length > 0) {
          const ids = oldChunks.map((r) => r.id);
          this.db.prepare(`DELETE FROM chunk_terms WHERE chunk_id IN (${ids.map(() => "?").join(",")})`).run(...ids);
        }
        this.db.prepare("DELETE FROM chunks WHERE doc_id = ?").run(docId);
      } else {
        const info = this.db.prepare(`
          INSERT INTO documents (kb_id, title, path, format, size, mtime_ms, content_hash, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'indexed', ?, ?)
        `).run(kbId, title, path, format, size, mtimeMs, contentHash, now, now);
        docId = Number(info.lastInsertRowid);
      }
      const insertChunk = this.db.prepare(`
        INSERT INTO chunks (doc_id, kb_id, seq, content, heading_path, embedding, content_hash, token_count, images, page)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertTerm = this.db.prepare("INSERT OR REPLACE INTO chunk_terms (chunk_id, term, tf) VALUES (?, ?, ?)");
      for (const chunk of chunks) {
        const tfMap = termFrequencies(chunk.content);
        const info = insertChunk.run(
          docId,
          kbId,
          chunk.seq,
          chunk.content,
          chunk.headingPath ?? "",
          Buffer.from(Float32Array.from(chunk.embedding).buffer),
          chunk.contentHash ?? "",
          [...tfMap.values()].reduce((a, b) => a + b, 0),
          JSON.stringify(chunk.images ?? []),
          chunk.page ?? null
        );
        const chunkId = Number(info.lastInsertRowid);
        for (const [term, tf] of tfMap) insertTerm.run(chunkId, term, tf);
      }
      this.db.exec("COMMIT");
      return docId;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  markFailed(filePath, errorMessage) {
    const now = new Date().toISOString();
    const existing = this.findDocumentByPath(filePath);
    if (existing) {
      this.db.prepare("UPDATE documents SET status = 'failed', error = ?, updated_at = ? WHERE id = ?")
        .run(errorMessage, now, existing.id);
    } else {
      this.db.prepare(`
        INSERT INTO documents (kb_id, title, path, format, size, mtime_ms, content_hash, status, error, created_at, updated_at)
        VALUES (?, ?, ?, ?, 0, 0, '', 'failed', ?, ?, ?)
      `).run("default", path.basename(filePath), filePath, path.extname(filePath).slice(1) || "txt", errorMessage, now, now);
    }
  }

  removeDocument(docId) {
    docId = assertDocId(docId);
    const rows = this.db.prepare("SELECT id FROM chunks WHERE doc_id = ?").all(docId);
    if (rows.length > 0) {
      const ids = rows.map((r) => r.id);
      this.db.prepare(`DELETE FROM chunk_terms WHERE chunk_id IN (${ids.map(() => "?").join(",")})`).run(...ids);
    }
    this.db.prepare("DELETE FROM chunks WHERE doc_id = ?").run(docId);
    return this.db.prepare("DELETE FROM documents WHERE id = ?").run(docId).changes;
  }

  listDocuments(kbId) {
    if (kbId) assertKbId(kbId);
    const rows = this.db.prepare(`
      SELECT d.id, d.kb_id, d.title, d.path, d.format, d.size, d.status, d.error, d.content_hash, d.updated_at,
        (SELECT COUNT(*) FROM chunks c WHERE c.doc_id = d.id) AS chunks
      FROM documents d
      WHERE (? = '' OR d.kb_id = ?)
      ORDER BY d.updated_at DESC
    `).all(kbId ?? "", kbId ?? "");
    return rows;
  }

  /** 调试用：按原始顺序查看文档的分块、页码和图片映射。 */
  listChunks(docId) {
    docId = assertDocId(docId);
    return this.db.prepare(`
      SELECT id, doc_id, kb_id, seq, content, heading_path, page, images, token_count, content_hash
      FROM chunks WHERE doc_id = ? ORDER BY seq
    `).all(docId).map((row) => ({
      chunk_id: chunkIdFromNumber(row.id),
      doc_id: row.doc_id,
      kb: row.kb_id,
      seq: row.seq,
      content: row.content,
      heading_path: row.heading_path,
      page: row.page ?? null,
      images: parseImages(row.images),
      token_count: row.token_count,
      content_hash: row.content_hash
    }));
  }

  /** 命中文本块时补齐同文档、同页其他块上的图片。 */
  getPageImages(docId, page) {
    docId = assertDocId(docId);
    if (!Number.isInteger(page) || page < 1) return [];
    const rows = this.db.prepare("SELECT images FROM chunks WHERE doc_id = ? AND page = ? AND images != '[]' ORDER BY seq").all(docId, page);
    const byRel = new Map();
    for (const row of rows) {
      for (const image of parseImages(row.images)) if (image?.rel && !byRel.has(image.rel)) byRel.set(image.rel, image);
    }
    return [...byRel.values()];
  }

  counts() {
    const files = this.db.prepare("SELECT COUNT(*) AS n FROM documents WHERE status = 'indexed'").get();
    const chunks = this.db.prepare("SELECT COUNT(*) AS n FROM chunks").get();
    return { files: files.n, chunks: chunks.n };
  }

  /** 余弦全表扫描（向量在嵌入时已归一化，dot = cosine） */
  searchVectors(queryVector, { kb = "", topK = 5, minScore = 0 } = {}) {
    if (kb) assertKbId(kb);
    const rows = this.db.prepare(`
      SELECT c.id, c.doc_id, c.kb_id, c.content, c.heading_path, c.embedding, c.images, c.page, d.title, d.path, k.name AS kb_name
      FROM chunks c
      JOIN documents d ON d.id = c.doc_id
      JOIN kb k ON k.id = c.kb_id
      WHERE (? = '' OR c.kb_id = ?) AND c.embedding IS NOT NULL
    `).all(kb, kb);
    const scored = [];
    for (const row of rows) {
      const bytes = row.embedding;
      const vector = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
      let dot = 0;
      for (let i = 0; i < queryVector.length; i++) dot += queryVector[i] * vector[i];
      if (dot >= minScore) {
        scored.push({
          chunkId: chunkIdFromNumber(row.id),
          docId: row.doc_id,
          kbId: row.kb_id,
          content: row.content,
          headingPath: row.heading_path,
          title: row.title,
          path: row.path,
          kbName: row.kb_name,
          images: parseImages(row.images),
          page: row.page ?? null,
          score: dot
        });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  /** 按 chunkId（形如 c_12）批量取块详情，用于补全稀疏独有命中的展示字段 */
  getChunkDetails(chunkIds) {
    if (chunkIds.length === 0) return [];
    const ids = chunkIds.map((id) => chunkIdToNumber(id)).filter((id) => Number.isInteger(id) && id >= 1);
    if (ids.length === 0) return [];
    const rows = this.db.prepare(`
      SELECT c.id, c.doc_id, c.kb_id, c.content, c.heading_path, c.images, c.page, d.title, d.path, k.name AS kb_name
      FROM chunks c
      JOIN documents d ON d.id = c.doc_id
      JOIN kb k ON k.id = c.kb_id
      WHERE c.id IN (${ids.map(() => "?").join(",")})
    `).all(...ids);
    return rows.map((row) => ({
      chunkId: chunkIdFromNumber(row.id),
      docId: row.doc_id,
      kbId: row.kb_id,
      content: row.content,
      headingPath: row.heading_path,
      title: row.title,
      path: row.path,
      kbName: row.kb_name,
      images: parseImages(row.images),
      page: row.page ?? null
    }));
  }

  /**
   * BM25 稀疏检索（中文二元组词元索引）。
   * 与 searchVectors 互补：对精确术语、编号、型号更敏感。
   */
  searchSparse(query, { kb = "", topK = 20, k1 = 1.5, b = 0.75 } = {}) {
    if (kb) assertKbId(kb);
    const terms = tokenize(query);
    if (terms.length === 0) return [];

    const stats = this.db.prepare(
      "SELECT COUNT(*) AS n, COALESCE(AVG(token_count), 0) AS avgdl FROM chunks WHERE token_count > 0"
    ).get();
    const docCount = stats.n;
    const avgdl = stats.avgdl > 0 ? stats.avgdl : 1;
    if (docCount === 0) return [];

    const scores = new Map();
    const findTerm = this.db.prepare("SELECT COUNT(DISTINCT chunk_id) AS n FROM chunk_terms WHERE term = ?");
    const findChunks = this.db.prepare(`
      SELECT ct.chunk_id, ct.tf, c.token_count
      FROM chunk_terms ct
      JOIN chunks c ON c.id = ct.chunk_id
      WHERE ct.term = ? AND (? = '' OR c.kb_id = ?)
    `);

    for (const term of terms) {
      const df = findTerm.get(term).n;
      if (df === 0) continue;
      const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));
      for (const row of findChunks.all(term, kb, kb)) {
        const dl = row.token_count || 0;
        const tfNorm = (row.tf * (k1 + 1)) / (row.tf + k1 * (1 - b + b * (dl / avgdl)));
        scores.set(row.chunk_id, (scores.get(row.chunk_id) ?? 0) + idf * tfNorm);
      }
    }

    return [...scores.entries()]
      .map(([chunkId, score]) => ({ chunkId: chunkIdFromNumber(chunkId), score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }
}

function parseImages(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeKBName(name) {
  const trimmed = String(name ?? "").trim();
  if (!trimmed) throw new Error("知识库名称不能为空");
  if (trimmed.length > 50) throw new Error("知识库名称最长 50 个字符");
  return trimmed;
}
