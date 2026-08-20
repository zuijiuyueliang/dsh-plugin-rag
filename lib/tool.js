// 知识库工具集：向 Agent 注册 检索 / 列库 / 入库 三个工具。
import { defineTool } from "@deepseek-ai/dsh-tools";
import { formatSearchResult } from "./retriever.js";
import { assertKbId } from "./brands.js";

/** 知识库工具集统一注册入口 */
export function registerKnowledgeTools(ctx, runtime) {
  registerSearchTool(ctx, runtime);
  registerListKBsTool(ctx, runtime);
  registerIngestTool(ctx, runtime);
}

// ── knowledge_search：检索（kb 缺省 = 搜索全部知识库）────────
function registerSearchTool(ctx, runtime) {
  ctx.tools.register(defineTool({
    name: "knowledge_search",
    description: "在知识库中检索相关内容。当用户询问知识库文档中的问题时使用；返回带引用编号的片段、来源与所属知识库。",
    parameters: {
      query: {
        type: "string",
        required: true,
        description: "自然语言查询，例如“数据库连接池的配置项有哪些”"
      },
      kb: {
        type: "string",
        description: "知识库 id（通过 knowledge_kbs 获取）；缺省时搜索全部知识库"
      },
      top_k: {
        type: "integer",
        description: "返回条数，1-10，默认取配置值（5）"
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          query: { type: "string", required: true },
          kb: { type: "string", required: true },
          total: { type: "integer", required: true },
          message: { type: "string" },
          results: {
            type: "array",
            required: true,
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                chunk_id: { type: "string", required: true },
                score: { type: "number", required: true },
                dense_score: { type: "number" },
                sparse_score: { type: "number" },
                content: { type: "string", required: true },
                source: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    title: { type: "string", required: true },
                    path: { type: "string", required: true },
                    heading_path: { type: "string" },
                    page: { type: "integer" }
                  }
                },
                kb: { type: "string", required: true },
                kb_name: { type: "string" },
                images: {
                  type: "array",
                  items: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      path: { type: "string", required: true },
                      page: { type: "integer" },
                      caption: { type: "string" },
                      kind: { type: "string" },
                      priority: { type: "number" }
                    }
                  }
                }
              }
            }
          }
        }
      },
      render: (_args, value) => [{ type: "text", text: formatSearchResult(value) }],
      presentationMeta: (_args, value) => ({
        query: value.query,
        kb: value.kb,
        total: value.total,
        results: value.results.map((r) => ({
          chunk_id: r.chunk_id,
          score: r.score,
          content: r.content,
          source: r.source,
          kb: r.kb,
          ...(r.kb_name ? { kb_name: r.kb_name } : {}),
          ...(r.images ? { images: r.images } : {})
        }))
      })
    },
    timeoutMs: runtime.status().timeoutMs ?? 120000,
    isConcurrencySafe: () => true,
    async execute(args) {
      const query = (args.query ?? "").trim();
      if (!query) throw new Error("query 不能为空");
      let topK = args.top_k ?? runtime.status().topK ?? 5;
      if (!Number.isInteger(topK) || topK < 1 || topK > 10) throw new Error("top_k 必须是 1-10 的整数");
      try {
        const kb = args.kb ? assertKbId(args.kb) : "";
        return await runtime.search(query, { kb, topK });
      } catch (error) {
        throw new Error(`知识库检索失败：${error.message}（可检查 /rag/status 与模型下载状态）`);
      }
    },
    presentCall: (args) => ({
      card: "generic",
      title: args.query,
      kind: "search",
      rawInput: args.query
    })
  }));
}

// ── knowledge_kbs：列出全部知识库及其统计 ───────────────────
function registerListKBsTool(ctx, runtime) {
  ctx.tools.register(defineTool({
    name: "knowledge_kbs",
    description: "列出知识库中的全部知识库及其文档数、切片数。当用户提到某个知识库、或需要确认要检索哪个库时使用。",
    parameters: {},
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          total: { type: "integer", required: true },
          kbs: {
            type: "array",
            required: true,
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                id: { type: "string", required: true },
                name: { type: "string", required: true },
                documents: { type: "integer", required: true },
                chunks: { type: "integer", required: true },
                created_at: { type: "string", required: true }
              }
            }
          }
        }
      },
      render: (_args, value) => [{
        type: "text",
        text: value.total === 0
          ? "知识库为空。"
          : `知识库列表（共 ${value.total} 个）：\n` + value.kbs.map((kb, i) =>
            `[${i + 1}] ${kb.name}（id: ${kb.id}，文档 ${kb.documents}，切片 ${kb.chunks}）`
          ).join("\n")
      }],
      presentationMeta: (_args, value) => ({ total: value.total, kbs: value.kbs })
    },
    timeoutMs: 10000,
    isConcurrencySafe: () => true,
    async execute() {
      return {
        total: runtime.listKBs().length,
        kbs: runtime.listKBs()
      };
    }
  }));
}

// ── knowledge_ingest：把文本内容写入知识库并索引 ───────────
function registerIngestTool(ctx, runtime) {
  ctx.tools.register(defineTool({
    name: "knowledge_ingest",
    description: "把一段文本作为文档写入指定知识库并建立索引（支持 .md/.txt）。当用户要求把内容保存/添加到知识库时使用。",
    parameters: {
      kb: {
        type: "string",
        required: true,
        description: "目标知识库 id（通过 knowledge_kbs 获取）"
      },
      name: {
        type: "string",
        required: true,
        description: "文档文件名，含扩展名（如 会议纪要.md）"
      },
      content: {
        type: "string",
        required: true,
        description: "文档全文内容（Markdown 或纯文本）"
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          ok: { type: "boolean", required: true },
          kb: { type: "string", required: true },
          name: { type: "string", required: true },
          docId: { type: "integer", required: true },
          chunks: { type: "integer", required: true }
        }
      },
      render: (_args, value) => [{
        type: "text",
        text: `已将「${value.name}」存入知识库 ${value.kb}（${value.chunks} 个切片，docId ${value.docId}）。`
      }],
      presentationMeta: (_args, value) => ({
        kb: value.kb,
        name: value.name,
        docId: value.docId,
        chunks: value.chunks
      })
    },
    timeoutMs: runtime.status().timeoutMs ?? 120000,
    isConcurrencySafe: () => true,
    async execute(args) {
      const kb = (args.kb ?? "").trim();
      const name = (args.name ?? "").trim();
      const content = args.content ?? "";
      if (!kb) throw new Error("kb 不能为空（先用 knowledge_kbs 获取知识库 id）");
      assertKbId(kb);
      if (!name) throw new Error("name 不能为空（需含扩展名，如 .md/.txt）");
      if (!content.trim()) throw new Error("content 不能为空");
      try {
        const result = await runtime.upload(kb, name, content);
        return { ok: true, kb, name, docId: result.docId, chunks: result.chunks };
      } catch (error) {
        throw new Error(`知识库入库失败：${error.message}`);
      }
    }
  }));
}
