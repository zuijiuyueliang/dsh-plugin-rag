// /rag/* HTTP 路由：状态查询、知识库/文档管理、文件上传、手动扫描。
// 依赖 DSH 的 webServer 服务；无 webServer 的 profile 下工具仍然可用。
import { assertDocId, assertKbId } from "./brands.js";
import fs from "node:fs";

export function registerRoutes(ctx, runtime) {
  ctx.inject(["webServer"], (webCtx) => {
    // 图片 URL 必须是绝对地址（DSH markdown 渲染器禁用相对链接）
    runtime.setImageBase(`http://${browserSafeHost(webCtx.webServer.host)}:${webCtx.webServer.port}`);
    const register = (path, handler) => {
      ctx.effect(() => webCtx.webServer.register({ kind: "exact", path, handler }));
    };

    register("/rag/status", async (_req, res) => {
      json(res, 200, runtime.status());
    });

    register("/rag/ingest", async (req, res) => {
      if (req.method !== "POST") return methodNotAllowed(res);
      try {
        const summary = await runtime.scan();
        json(res, 200, { ok: true, ...summary });
      } catch (error) {
        json(res, 500, { ok: false, error: error.message });
      }
    });

    register("/rag/kbs", async (req, res) => {
      try {
        if (req.method === "GET") {
          json(res, 200, { ok: true, kbs: runtime.listKBs() });
          return;
        }
        if (req.method === "POST") {
          const body = await readBody(req);
          if (!body.name) return json(res, 400, { ok: false, error: "缺少 name 字段" });
          const kb = runtime.createKB(body.name);
          json(res, 200, { ok: true, kb });
          return;
        }
        if (req.method === "DELETE") {
          const url = new URL(req.url ?? "/", "http://x");
          const id = url.searchParams.get("id");
          if (!id) return json(res, 400, { ok: false, error: "缺少 id 参数" });
          assertKbId(id);
          runtime.deleteKB(id);
          json(res, 200, { ok: true });
          return;
        }
        methodNotAllowed(res);
      } catch (error) {
        json(res, 500, { ok: false, error: error.message });
      }
    });

    register("/rag/kbs/rename", async (req, res) => {
      if (req.method !== "POST") return methodNotAllowed(res);
      try {
        const body = await readBody(req);
        if (!body.id || !body.name) return json(res, 400, { ok: false, error: "缺少 id 或 name" });
        assertKbId(body.id);
        const kb = runtime.renameKB(body.id, body.name);
        json(res, 200, { ok: true, kb });
      } catch (error) {
        json(res, 500, { ok: false, error: error.message });
      }
    });

    register("/rag/documents", async (req, res) => {
      try {
        if (req.method === "GET") {
          const url = new URL(req.url ?? "/", "http://x");
          const kb = url.searchParams.get("kb") ?? "";
          json(res, 200, { ok: true, documents: runtime.listDocuments(kb) });
          return;
        }
        if (req.method === "DELETE") {
          const url = new URL(req.url ?? "/", "http://x");
          const docId = Number(url.searchParams.get("docId"));
          assertDocId(docId);
          const changes = runtime.removeDocument(docId);
          json(res, 200, { ok: true, removed: changes });
          return;
        }
        methodNotAllowed(res);
      } catch (error) {
        json(res, 500, { ok: false, error: error.message });
      }
    });

    register("/rag/debug/chunks", async (req, res) => {
      if (req.method !== "GET") return methodNotAllowed(res);
      try {
        const url = new URL(req.url ?? "/", "http://x");
        const docId = Number(url.searchParams.get("docId"));
        assertDocId(docId);
        json(res, 200, { ok: true, ...runtime.listChunks(docId) });
      } catch (error) {
        json(res, 400, { ok: false, error: error.message });
      }
    });

    register("/rag/upload", async (req, res) => {
      if (req.method !== "POST") return methodNotAllowed(res);
      try {
        const maxFileBytes = runtime.status().maxFileBytes ?? 32 * 1024 * 1024;
        // 二进制使用 base64，精确预留 4 * ceil(n / 3) 及 JSON 元数据空间。
        const body = await readBody(req, maxUploadBodyBytes(maxFileBytes));
        if (!body.kb || !body.name || typeof body.content !== "string") {
          return json(res, 400, { ok: false, error: "缺少 kb / name / content 字段" });
        }
        assertKbId(body.kb);
        const result = await runtime.upload(body.kb, body.name, body.content, body.encoding ?? "text");
        json(res, 200, { ok: true, ...result });
      } catch (error) {
        json(res, error.statusCode ?? 500, { ok: false, error: error.message });
      }
    });

    register("/rag/search", async (req, res) => {
      if (req.method !== "POST") return methodNotAllowed(res);
      try {
        const body = await readBody(req);
        if (!body.query || typeof body.query !== "string") {
          return json(res, 400, { ok: false, error: "缺少 query 字段" });
        }
        if (body.kb) assertKbId(body.kb);
        const result = await runtime.search(body.query, {
          kb: body.kb ?? "",
          topK: body.topK ?? runtime.status().topK
        });
        json(res, 200, { ok: true, ...result });
      } catch (error) {
        json(res, 500, { ok: false, error: error.message });
      }
    });

    register("/rag/image", async (req, res) => {
      try {
        const url = new URL(req.url ?? "/", "http://x");
        const rel = url.searchParams.get("path") ?? "";
        const { abs, mime } = runtime.resolveImage(rel);
        res.writeHead(200, {
          "Content-Type": mime,
          "Cache-Control": "private, max-age=3600"
        });
        fs.createReadStream(abs).pipe(res);
      } catch (error) {
        json(res, 404, { ok: false, error: error.message });
      }
    });

  });
}

// ── HTTP 工具 ─────────────────────────────────────────────

function json(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function methodNotAllowed(res) {
  res.writeHead(405);
  res.end();
}

export function maxUploadBodyBytes(maxFileBytes) {
  return 4 * Math.ceil(maxFileBytes / 3) + 256 * 1024;
}

export function browserSafeHost(host) {
  const value = String(host ?? "").trim();
  if (!value || value === "0.0.0.0" || value === "::" || value === "[::]") return "127.0.0.1";
  return value.includes(":") && !value.startsWith("[") ? `[${value}]` : value;
}

async function readBody(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const error = new Error(`请求体过大（上限 ${Math.floor(maxBytes / 1024 / 1024)} MB）；请提高 RAG 的 maxFileBytes 配置`);
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
