# DeepSeek Harness RAG 插件设计方案

> 适用目标：为 `@deepseek-ai/dsh`（DeepSeek Harness Web，默认 `http://127.0.0.1:3080`）构建一个本地 RAG 知识库插件，使 DeepSeek Agent 具备文档知识库的**存储、检索、引用**能力。
>
> 本文是设计文档（Design Doc），不包含实现代码。实现前请以当前安装的 dsh rc 版本的官方开发文档为准（当前处于 developer preview，接口可能变动，务必锁版本）。

---

## 0. 背景与关键假设

DSH 的核心架构是 Cordis：「Everything is a Plugin」。模型、工具、会话、Web UI、存储全部是插件。因此 RAG 插件不需要改 harness 源码，只需要：

1. 做成一个 npm 包，声明 `dsh.bundle.patch`（或在 `cordis.patch.yml` 中注册）；
2. 安装进 profile 目录（`~/.dsh/profiles/web`）；
3. 向会话注册一个 `knowledge_search` 工具 + 设置页面板 + 本地数据目录。

技术假设（本方案默认，均可配置）：

- Harness 运行在本地 Windows（`D:\DeepSeek_agent\Deepseek`），数据全部本地存储，不上云。
- DeepSeek 官方 API 目前**没有 embedding（向量化）端点**，所以默认用**本地 embedding 模型**（ONNX 量化），零 API 成本、全离线；如需云端向量化，可切换到任意 OpenAI-compatible embedding 服务。
- 插件只做「知识库存取 + 检索」，不接管模型推理：检索结果以结构化上下文注入提示词，由 DeepSeek 生成带引用的回答。

---

## 1. 插件能实现什么功能

| 能力 | 说明 |
| --- | --- |
| 知识库管理 | 支持多个知识库（KB）；上传/删除/重建/备份；按名称、标签、类型过滤 |
| 文档解析 | 支持 `.md`、`.txt`、`.pdf`、`.docx`、`.html`；自动提取标题层级、页码、表格 |
| 自动分块与索引 | 文档入库时自动结构感知分块、批量向量化、写入索引；增量更新只重算变更文件 |
| 语义检索 | 混合检索：向量（语义）+ BM25（关键词）+ RRF 融合，中文/英文均可用 |
| 上下文增强 | 检索结果自动注入会话上下文，DeepSeek 回答时按 `[1][2]` 引用来源 |
| 溯源与门禁 | 每条结果带来源（文件名/路径/页码/标题路径）与相关度分数；低于阈值不返回，避免幻觉式注入 |
| 状态监控 | `GET /rag/status` 查看索引规模、扫描状态、最近错误；设置页可视化 |
| 离线优先 | 默认本地 embedding + SQLite，断网可用；备份 = 复制数据目录 |

用户与 Agent 的使用方式：

- **用户侧**：设置 → 插件 → 知识库面板，拖入/粘贴文档，管理知识库。
- **Agent 侧**：对话中模型自动决定是否调用 `knowledge_search(query, kb?, top_k)`；结果注入上下文后带引用作答。

---

## 2. 采用哪种 RAG 技术

**选型结论：混合检索 RAG（Hybrid RAG）**

`Dense（语义向量） + Sparse（BM25 关键词） → RRF 融合 → 可选 Rerank → 阈值过滤 → 上下文注入`

### 为什么用混合检索而不是纯向量检索

- 纯向量检索对同义改写、跨语言问题好，但对**精确术语、编号、人名、代码片段、产品型号**容易失准；
- 纯 BM25 对同义词和语义相关问题无能为力；
- 中文场景下二者互补明显，RRF（Reciprocal Rank Fusion）融合后稳定性最好，且实现简单。

### 组件选型

| 组件 | 默认选择 | 备选 |
| --- | --- | --- |
| Embedding 模型 | `bge-small-zh-v1.5`（ONNX int8，512 维，体积小，约 100MB 内） | `bge-m3`（多语言、支持长文本，效果更好但更大）；或 OpenAI-compatible 云端 embedding |
| 稀疏检索 | SQLite FTS5 + BM25（零依赖） | Elasticsearch（不推荐，过重） |
| 向量检索 | sqlite-vec（SQLite 扩展，单文件） | 全表余弦扫描（MVP 简化版，dsh-code-search 的做法）；Chroma 可选 |
| 重排序 | `bge-reranker-v2-m3`（本地 ONNX，可选） | 不启用（P0 默认关闭） |
| 向量库 | SQLite 单文件（`kb.sqlite`） | Chroma 目录（若想用现成 collection 管理） |

### 为什么默认本地 embedding

- DeepSeek 官方 API 没有 embedding 端点；用第三方云端 embedding 会引入额外密钥、费用与数据外泄面；
- 本地 ONNX 模型（transformers.js 加载）单条嵌入约几毫秒，批量 32 条嵌入对个人知识库完全够用；
- 完全离线、零成本，符合「本地 Harness」的定位。

> 若你的文档量级超过数十万块或需要更强语义效果，可将 embedding 切换为云端服务（例如任意 OpenAI-compatible embedding API），插件接口不变，只改 `settings.yaml`。

---

## 3. 文档如何分块

### 原则

1. **先按文档结构切，再按长度切**：充分利用标题层级、段落、表格边界，避免把两个无关主题切进同一块。
2. **保留上下文重叠**：相邻块重叠，防止句子/概念被从中间切断。
3. **小文档不强行切**：短于块上限的文档整篇作为一块。
4. **每种格式专用策略**：Markdown 按标题；PDF 按页+段落；docx 按标题样式+段落；表格/代码块尽量整块保留。

### 分块流程

```mermaid
flowchart LR
    A[解析文档] --> B[提取结构<br/>标题/段落/表格/代码块]
    B --> C[结构感知切分<br/>按层级生成候选块]
    C --> D[递归长度切分<br/>+重叠]
    D --> E[附加元数据<br/>来源/页码/标题路径/序号]
    E --> F[哈希去重]
    F --> G[批量嵌入]
```

### 推荐参数（可配置）

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `chunkSize` | 500 字符（中文约 300~500 token） | 检索精度与上下文长度的平衡点；bge-m3 支持 8192 token，但检索质量在 512 token 内最好 |
| `chunkOverlap` | 60 字符 | 相邻块重叠，避免语义断裂 |
| 分隔符优先级 | `\n\n` → `\n` → `。！？` → `，` → 空格 | 递归切分时按此顺序切 |
| `minChunkChars` | 50 | 过短的块丢弃（如空行碎片） |
| `maxChunkChars` | 2000 | 单块硬上限（表格、代码块整块超限时再按行/函数切） |
| 元数据 | `{kb_id, doc_id, title, path, page, heading_path, chunk_index, hash, created_at}` | 检索、溯源、过滤全部依赖它 |

### 特殊内容处理

- **表格**：整块保留（附 `page` 与前后标题）；过大时按行组切分并复制表头。
- **代码块**：按函数/类边界切，保留语言标签。
- **重复内容**：对整块内容做 SHA-256，入库时跳过完全相同的块，支持幂等重建。

---

## 4. 分块后如何检索

### 检索流程

```mermaid
flowchart LR
    A[用户提问] --> B[Agent 调用 knowledge_search]
    B --> C[Query 向量化]
    B --> D[BM25 关键词检索]
    C --> E[向量检索 top-50]
    D --> F[关键词检索 top-50]
    E --> G[RRF 融合排序]
    F --> G
    G --> H[可选 Rerank top 3-5]
    H --> I[相似度阈值过滤]
    I --> J[元数据过滤<br/>知识库/标签/时间]
    J --> K[返回结构化结果]
```

### 各步骤说明

1. **查询向量化**：用与索引相同的 embedding 模型把 query 转为向量（MVP 不做改写；进阶可让 LLM 先做 query 重写，但会多花 token）。
2. **双路召回**：
   - 向量检索：余弦相似度取 top-50；
   - BM25：FTS5 关键词检索取 top-50。
3. **RRF 融合**：对两路排序结果按 `score = Σ 1/(k + rank)`（k=60）融合，取 top-10。
4. **Rerank（可选）**：用重排序模型对 top-10 精排，取 top-3~5。知识库规模不大时可不启用。
5. **阈值与过滤**：`minScore` 以下的块不返回（默认 0.25 左右）；按 `kb`、`tags`、`date` 过滤。
6. **输出组装**：按配置返回 `top_k` 条（默认 5），附带完整来源信息。

### 检索质量控制

- 无相关结果时**返回空结果并明确提示**，而不是硬塞低相关片段；
- 所有片段携带 `score`，供 Agent 判断可信度；
- 支持 `pathFilter`/`kbFilter`，避免跨知识库串味。

---

## 5. 检索后返回什么结果

### 工具协议（注册给 Agent 的工具）

```
工具名：knowledge_search
参数：
  query      string   必填  自然语言查询，如"数据库连接池的配置项有哪些"
  kb         string   选填  限定知识库名称，缺省搜索全部
  top_k      number   选填  1-10，默认 5
  filters    object   选填  {tags: [...], date_from, date_to}
```

### 返回的 JSON 结构

```json
{
  "query": "数据库连接池的配置项有哪些",
  "kb": "company-wiki",
  "total": 3,
  "took_ms": 42,
  "results": [
    {
      "chunk_id": "c_8f3a...",
      "score": 0.81,
      "content": "连接池配置在 config/application.yml，maxActive=20...",
      "source": {
        "title": "部署手册.md",
        "path": "kb/company-wiki/部署手册.md",
        "page": 3,
        "heading_path": "运维 > 数据库 > 连接池"
      },
      "metadata": {
        "tags": ["运维", "数据库"],
        "updated_at": "2026-08-01"
      }
    }
  ],
  "message": "未发现相关度足够的内容"   // 当 total=0 时给出
}
```

### 注入提示词的格式（带引用）

插件在 systemPrompt 中追加：

```text
当问题涉及知识库内容时，必须先调用 knowledge_search。
检索结果按 [1][2] 编号注入上下文，回答时必须：
- 只依据检索到的内容作答，不得编造；
- 关键结论后标注引用编号，如“连接池默认 20 个连接[1]”；
- 检索不到时明确说明“知识库中没有相关内容”，不要猜测。
```

会话中注入的上下文块：

```text
[知识库检索结果]
[1] 部署手册.md:3 「连接池配置在 config/application.yml，maxActive=20」(score 0.81)
[2] 运维FAQ.md:12 「生产环境建议 maxActive 不超过 50」(score 0.74)
```

---

## 6. 数据库存储在什么位置

### 默认位置

```text
~/.dsh/rag-kb/                     # 数据根目录（Windows 默认 C:\Users\<用户名>\.dsh\rag-kb\）
├── kb.sqlite                      # 唯一数据库文件（知识库+文档+块+向量+FTS）
├── backups/                       # 手动/定时备份（按日期命名的 sqlite 副本）
├── logs/                          # 索引/检索日志
└── models/                        # （可选）本地 ONNX 模型缓存
```

说明：

- 放在 `~/.dsh/` 下，与 Harness 自身配置同域，重装插件/升级不影响数据；
- 位置可通过 `settings.yaml` 的 `rag.dataDir` 改到任意目录（如知识库放在 `D:\DeepSeek_agent\Deepseek\kb`）；
- **没有云端组件**，没有外部数据库服务；备份/迁移 = 复制 `kb.sqlite` 一个文件。

---

## 7. 知识库存储如何实现

### 存储选型：SQLite（单文件）+ sqlite-vec + FTS5

| 需求 | SQLite 方案 | 对比 |
| --- | --- | --- |
| 向量存储与检索 | `sqlite-vec` 扩展，向量存 BLOB，支持 ANN 近似检索 | 免装数据库服务；备份即拷文件 |
| 关键词检索 | 原生 FTS5 虚拟表 + BM25 排序 | 零依赖 |
| 元数据/关系 | 普通表 + JSON 字段 | 查询灵活 |
| 并发与可靠性 | WAL 模式、事务 | 与 DSH 单机使用场景匹配 |

> 备选：若不想引入 sqlite-vec 扩展，P0 可先做「全表余弦扫描」（社区 dsh-code-search 的做法，几千~几万块完全可接受），后续再切 sqlite-vec，表结构不变。

### 核心表结构

```text
kb            (id, name, description, created_at, updated_at)
documents     (id, kb_id, title, path, format, content_hash,
               status[parsed|indexed|failed], created_at, updated_at)
chunks        (id, doc_id, kb_id, seq, content, heading_path, page,
               embedding BLOB, metadata JSON, content_hash)
chunks_fts    (FTS5 虚拟表，挂 chunks.content，供 BM25)
doc_tags      (doc_id, tag)          -- 可选
```

### 入库（Ingest）管道

1. **解析**：按格式读取文本与结构（md/txt 直读；pdf/docx/html 用对应解析库，失败标记 `failed` 并记录原因）；
2. **分块**：按第 3 节流程生成带元数据的块；
3. **去重**：比较 `content_hash`，已存在的块跳过（增量更新时整文档替换）；
4. **批量嵌入**：每批 32 条调用本地模型，写入 `chunks.embedding`；
5. **写索引**：同一事务内更新 `documents`、插入 `chunks`、重建该文档的 FTS5 行，保证原子性；
6. **增量扫描**：周期性对比文档的 `mtime+size`，只重嵌变更文件；删除的文件自动清理索引（可配置扫描目录或由设置页手动触发）。

### 关键工程点

- **幂等**：同一文档重复导入 = 覆盖，不产生重复块；
- **原子性**：一次文档更新在一个事务内完成，中途失败可回滚，不会出现半索引状态；
- **可观测**：`GET /rag/status` 返回 `{kbCount, docCount, chunkCount, scanning, lastScanAt, lastError}`；
- **备份**：提供手动备份 + 可配置每日备份到 `backups/`，恢复 = 替换 `kb.sqlite`；
- **安全**：上传文件名做规范化，拒绝路径穿越（参考 dsh-code-search 的 KB 处理）。

---

## 8. 与 DSH 的集成点

DSH 中插件 = npm 包 + 声明式注册，具体对接面：

| 集成面 | 做法 |
| --- | --- |
| 插件声明 | `package.json` 声明 `dsh.bundle.patch`（或在 profile 的 `cordis.patch.yml` 注册 `plugins.insert`） |
| 工具注册 | 加载时向会话注册 `knowledge_search`，并写入 systemPrompt 指引 |
| 设置面板 | 通过 `settings.section` 槽位提供「知识库管理」客户端面板（上传/列表/删除/重建） |
| 状态与 API | 提供 `GET/POST/DELETE /rag/kb` 与 `GET /rag/status` HTTP 路由 |
| 配置命名空间 | `settings.yaml` 顶层键 `rag:`（如下） |
| 本地存储 | 数据目录 `~/.dsh/rag-kb/`（可配） |

### 配置示例（settings.yaml）

```yaml
rag:
  enabled: true
  dataDir: ~/.dsh/rag-kb
  embedder: local            # local | api
  embeddingModel: bge-small-zh-v1.5
  chunkSize: 500
  chunkOverlap: 60
  topK: 5
  minScore: 0.25
  hybrid: true               # 向量+BM25
  rerank: false              # 需要更大模型时开启
  autoScan: true
  scanIntervalMs: 60000
```

### 安装与启用步骤（对用户）

```bash
# 安装插件到 web profile
dsh plugin --profile web add <your-rag-plugin-package>

# 或本地开发联调
dsh plugin --profile web add "link:D:\DeepSeek_agent\Deepseek\rag-plugin"

# 重启后验证
dsh plugin --profile web list
# 打开 http://127.0.0.1:3080 → 设置 → 插件 → 知识库
```

> developer preview 期间，`rc` 版本迭代很快，发布和升级时锁定 `@deepseek-ai/dsh` 版本，避免破坏性变更。

---

## 9. 分阶段路线图

| 阶段 | 内容 | 验收标准 |
| --- | --- | --- |
| **P0 MVP** | md/txt 解析；结构感知分块；本地 bge-small-zh 嵌入；纯余弦检索；单知识库；`knowledge_search` 工具；设置页上传/删除；SQLite 存储 | 导入 100 篇 md，问答能命中并带引用 |
| **P1 正式版** | 混合检索（BM25+RRF）；pdf/docx/html 解析；多知识库；增量扫描；`/rag/status`；备份/恢复；`minScore` 门禁 | 导入 1000 篇混格式文档，检索 top-5 准确率稳定 |
| **P2 增强** | Rerank；query 重写；small-to-big 分块（存句向量、返父块）；元数据过滤 UI；标签体系；知识库导出/导入；检索效果评测集 | 中文长文档跨页问答无明显断章；可对比调参 |

---

## 10. 风险与注意事项

1. **预览期兼容性**：DSH 处于 developer preview，插件 API 可能 breaking change——锁定版本、跟随官方文档。
2. **模型体积与机器性能**：bge-small-zh 约 100MB 内、CPU 可跑；bge-m3/reranker 更大，首次加载慢，按需开启。
3. **检索质量依赖分块**：分块参数直接影响回答质量，P2 阶段应建评测集调参，而不是凭感觉。
4. **隐私边界**：默认全本地；如切换云端 embedding，需明确知识内容会离开本机。
5. **token 成本**：检索注入会占用上下文；建议默认 top_k=5、片段截断，控制每问注入量。

---

## 附：端到端数据流（一图总览）

```mermaid
flowchart LR
    subgraph Ingest[入库管道]
        U[用户上传/目录扫描] --> P[解析 md/txt/pdf/docx/html]
        P --> C[结构感知分块+重叠+元数据]
        C --> E[本地批量嵌入]
        E --> S[(SQLite: kb.sqlite<br/>chunks+向量+FTS5)]
    end

    subgraph Query[检索管道]
        Q[DeepSeek 会话] --> T[knowledge_search 工具]
        T --> QV[Query 嵌入]
        T --> F5[BM25]
        QV --> D[向量 top-50]
        F5 --> D2[关键词 top-50]
        D --> R[RRF 融合]
        D2 --> R
        R --> RK[可选 Rerank]
        RK --> S
        S --> OUT[带引用上下文 [1][2]]
        OUT --> A[DeepSeek 引用作答]
    end

    S -.-> Q
```
