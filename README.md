# dsh-plugin-rag

DeepSeek Harness (DSH) 的本地 RAG 知识库插件（P2：多格式 + 图片）。

向 DSH 会话注册 知识库工具集：把 `.md` / `.txt` / `.docx` / `.pdf` / `.ppt` / `.pptx` 文档放进知识库目录，
插件自动分块、本地向量化并建立索引；Agent 回答知识库相关问题时自动检索、
把带引用（`[1][2]`）的上下文注入回答。全程本地运行，零 API 嵌入成本。

## 功能（P2）

- 目录自动扫描：把文档放进知识库目录（默认 `~/.dsh/rag-kb/kb-docs`），自动增量索引
- 多格式解析：`.md` / `.txt` / `.docx` / `.pdf` / `.ppt` / `.pptx`；UI 可直接上传
- 演示文稿：PPTX 原生解析文本、页码、图片、图表缓存和演讲者备注；老式 PPT 优先通过 LibreOffice/PowerPoint 转换，缺少转换器时使用纯 Node OLE 降级解析
- PPT/PPTX 分块以幻灯片页为强边界：一页固定一个 chunk，不再按通用 `chunkSize` 拆分；一页多图时优先使用 LibreOffice/PowerPoint 生成高保真 `slide-screenshot`
- **图片提取与锚点关联**：docx 内嵌图片按段落、PDF 图片按页锚定到 chunk；
  检索命中相关文本时自动附带图片（`images` 字段），对话用 `![图片](...)` 展示给用户
- 图片提取仅取 PDF 原生栅格图（原图字节，保持清晰度）；文本按行间距分段落，保证图文同块
- 本地嵌入：`Xenova/bge-small-zh-v1.5`（ONNX int8，CLS 池化，512 维），全离线可选
- **混合检索（默认开启）**：向量（余弦）+ BM25 关键词（中文二元组词元）双路召回，
  RRF 融合排序；结果同时返回 融合分 / 语义分 / 关键词分
- 溯源引用：每条结果带 标题 / 路径 / 标题层级 / 页码 / 相关度分数
- **Agent 工具集**：
  - `knowledge_search`：检索（`kb` 缺省 = 搜索全部知识库，结果带 `kb_name` 标明来源）
  - `knowledge_kbs`：列出全部知识库及其文档数 / 切片数
  - `knowledge_ingest`：把文本内容作为文档写入指定知识库并索引
- **Web UI（设置 → 知识库 (RAG)）**：
  - 知识库 创建 / 重命名 / 删除，实时查看每个库的文档数与切片数
  - 选择本地 `.md` / `.txt` / `.pdf` / `.docx` / `.ppt` / `.pptx` 文件上传入库，删除文档
  - 查看总体状态（模型是否就绪、扫描进度、最近错误）
  - 可视化编辑 RAG 配置（分块大小、重叠、检索条数、相关度阈值、扫描间隔）
- 多知识库：每个库独立目录（`<kbDir>/<kbId>/`）与独立索引
- 管理 API：`/rag/status`、`/rag/kbs`、`/rag/documents`、`/rag/upload`、`/rag/ingest`
- 调试 API：`POST /rag/search` 手动试搜，直接查看双通道分数
- 存储：单文件 SQLite（Node 内置 `node:sqlite`，零外部服务），备份 = 复制文件
- 升级兼容：旧版本数据首次打开时自动回填 BM25 词元索引，无需重建

## 快速开始（Quick Start）

1. **环境要求**：Node.js ≥ 22.5（推荐 Node 24+，`node:sqlite` 无需实验标志）；需要处理 PPT/PPTX 整页截图时，
   每台插件机器还需安装 LibreOffice。DSH 本体可先跑通 `npx @deepseek-ai/dsh web`。
2. **安装插件**：任选下方「安装」一节的一种方式，然后重启 DSH Web。
3. **确认加载**：打开 `http://127.0.0.1:3080/rag/status`，看到 `"ok": true` 即成功。
4. **建库上传**：进入 设置 → 知识库 (RAG)，创建/选择知识库，上传 `.md` / `.txt` / `.pdf` / `.docx` / `.ppt` / `.pptx` 文档。
   首次嵌入会自动下载模型（约 100MB，默认 hf-mirror 源）；离线环境先执行 `npm run download-model`。
5. **开始提问**：在对话中直接问知识库内容，Agent 会自动调用 `knowledge_search` 并带来源引用回答。
   也可把文档直接放进 `~/.dsh/rag-kb/kb-docs/<kbId>/`，插件会自动扫描索引。

## 安装

在插件目录先安装依赖（含约 60MB 的 ONNX runtime）：

```bash
npm install
```

需要处理 PPT/PPTX 时，在每台插件机器安装 LibreOffice。Windows 可从
[LibreOffice 官方下载页](https://www.libreoffice.org/download/)下载安装；插件会自动探测标准安装目录。
安装完成后访问 `/rag/status`，确认：

```json
{
  "libreOfficeAvailable": true,
  "libreOfficePath": "C:\\Program Files\\LibreOffice\\program\\soffice.com"
}
```

预下载嵌入模型（约 100MB，写入 `~/.dsh/rag-kb/models`，之后可离线使用）：

```bash
npm run download-model
```

安装插件到 web profile（任选其一）：

```bash
# 方式一：本地目录（开发期推荐；link 是符号链接，改代码后重启 dsh 即生效，无需重新 add）
dsh plugin --profile web add "link:<插件目录的绝对路径>"

# 方式二：从 GitHub 克隆后 link 安装
git clone https://github.com/zuijiuyueliang/dsh-plugin-rag.git
cd dsh-plugin-rag
npm install
dsh plugin --profile web add "link:<克隆下来的绝对路径>"

# 方式三：已发布到 npm 时按包名安装（对使用者最省事）
# dsh plugin --profile web add dsh-plugin-rag
```

`dsh plugin add` 会同时把插件注册进 profile bundles（插件自带的 `cordis.patch.yml`
作为 bundle layer 自动生效），无需手动编辑补丁文件。Windows 下 link 路径用绝对路径即可。

重启 DSH Web（关闭启动窗口重新 `npx @deepseek-ai/dsh web`），
然后访问 `http://127.0.0.1:3080/rag/status` 确认插件已加载。

## 使用

1. 打开 Web UI → 设置 → **知识库 (RAG)**。
2. 创建知识库（如「公司知识库」），选中它，点「选择文件」上传 `.md` / `.txt` / `.pdf` / `.docx` / `.ppt` / `.pptx` 文档。
3. 对话中直接问知识库内容，Agent 会自动调用 `knowledge_search` 并带引用回答。
    未指定知识库时自动搜索全部库；Agent 判断逻辑见 systemPrompt 指引
    （提到库名先 `knowledge_kbs` 取 id，保存内容用 `knowledge_ingest`）。

也可以把文件直接放进知识库目录（默认 `~/.dsh/rag-kb/kb-docs/<kbId>/`），插件会自动扫描索引。

管理 API（本机调试用）：

```bash
curl http://127.0.0.1:3080/rag/status                 # 总体状态 + 各库统计
curl http://127.0.0.1:3080/rag/kbs                    # 知识库列表
curl -X POST http://127.0.0.1:3080/rag/kbs -H "Content-Type: application/json" -d '{"name":"新库"}'   # 创建
curl -X POST http://127.0.0.1:3080/rag/kbs/rename -H "Content-Type: application/json" -d '{"id":"kb_xxx","name":"改名"}'   # 重命名
curl -X DELETE "http://127.0.0.1:3080/rag/kbs?id=kb_xxx"   # 删除知识库
curl "http://127.0.0.1:3080/rag/documents?kb=default"      # 文档列表
curl -X DELETE "http://127.0.0.1:3080/rag/documents?docId=1"   # 删除文档
curl -X POST http://127.0.0.1:3080/rag/upload -H "Content-Type: application/json" -d '{"kb":"default","name":"a.md","content":"..."}'  # 上传入库
curl -X POST http://127.0.0.1:3080/rag/upload -H "Content-Type: application/json" -d '{"kb":"default","name":"a.pdf","content":"<base64>","encoding":"base64"}'  # 二进制上传
curl -X POST http://127.0.0.1:3080/rag/ingest          # 手动重新扫描
curl -X POST http://127.0.0.1:3080/rag/search -H "Content-Type: application/json" -d '{"query":"连接池 maxActive","kb":"default","topK":5}'  # 手动试搜（返回 dense_score/sparse_score）
curl "http://127.0.0.1:3080/rag/image?path=kb-images%2Fdefault%2F<hash>%2Fimg-0.png"  # 取图片
```

## 配置（`~/.dsh/settings.yaml` 顶层 `rag:` 键）

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 总开关 |
| `dataDir` | `~/.dsh/rag-kb` | 数据根目录（SQLite、文档目录、模型缓存） |
| `kbDir` | `<dataDir>/kb-docs` | 知识库文档目录（往里丢文件即可） |
| `chunkSize` | `500` | 分块大小（字符） |
| `chunkOverlap` | `60` | 块间重叠（字符） |
| `minChunkChars` | `50` | 最小块字符数，低于不索引 |
| `topK` | `5` | 工具默认返回条数（1-10） |
| `minScore` | `0.25` | 相关度下限，低于不返回 |
| `hybrid` | `true` | 混合检索开关（向量 + BM25）；关闭则仅向量 |
| `rrfK` | `60` | RRF 融合排名平滑系数 k |
| `candidateK` | `20` | 每路（向量/关键词）召回候选条数 |
| `timeoutMs` | `120000` | 知识库工具调用超时（毫秒） |
| `bm25K1` | `1.5` | BM25 词频饱和参数 |
| `bm25B` | `0.75` | BM25 文档长度归一化参数 |
| `embeddingDtype` | `q8` | 嵌入模型量化精度（q8/fp32） |
| `attachImages` | `true` | 检索结果是否附带关联图片 |
| `maxImagesPerResult` | `2` | 每个结果最多附带的图片数 |
| `imageMinBytes` | `0` | 小于该字节数的图片不提取（过滤小图标） |
| `pptConverter` | 空 | LibreOffice `soffice` 的绝对路径；留空时自动探测标准安装目录和 PATH |
| `pptConvertTimeoutMs` | `120000` | 单次 PPT/PPTX 外部转换超时（毫秒） |
| `autoScan` | `true` | 启动扫描 + 周期扫描 |
| `scanIntervalMs` | `60000` | 周期扫描间隔（最短 5000） |
| `embeddingModel` | `Xenova/bge-small-zh-v1.5` | 嵌入模型（HF 上 transformers.js 兼容模型） |
| `remoteHost` | `https://hf-mirror.com` | 模型下载源；官方源为 `https://huggingface.co` |
| `modelDir` | 空 | 指定模型缓存目录；非空时离线加载，不联网 |
| `queryPrefix` | `为这个句子生成表示以用于检索相关文章：` | BGE 查询指令前缀 |
| `maxFileBytes` | `33554432` | 单文件索引大小上限（32MB；最大可配 64MB，PPT/PPTX 的 Base64 请求体上限会自动换算） |
| `pptSlideScreenshotMode` | `accurate` | `accurate` 只接受完整整页渲染；`auto`/`approximate` 在无渲染引擎时允许 OOXML Canvas 近似重绘 |
| `pptScreenshotWidth` | `1600` | 高保真整页截图目标宽度（800-3840） |

### 查看分块（调试）

在 DSH 运行期间先列出文档及其 ID，再查看指定文档：

```bash
npm run debug:chunks
npm run debug:chunks -- --doc 1
```

也可以直接访问 `GET /rag/debug/chunks?docId=1`。输出包含 `content`、`page`、`heading_path`、
`token_count` 和 `images`，可用于核对分块边界与 chunk-image 映射。该接口只读，仅建议在本地调试环境使用。

PPT/PPTX 调试时通常应看到“有效幻灯片页数 = chunk 数”；没有文本、图片或图表的空白页（包括末尾空白页）会直接跳过。高保真渲染成功时，
多图页的 `images` 中会包含 `kind: "slide-screenshot"`、`priority: 100` 的整页截图，其余局部图片优先级为 0。
默认 `accurate` 模式只保存完整整页渲染结果，不会把缺少母版、版式和组合对象的近似重绘冒充原页。
跨机器发布时，高保真渲染依赖目标机器安装 LibreOffice（推荐，可跨平台）或 Windows Microsoft PowerPoint。
插件会自动探测；也可以用 `pptConverter` 或 `DSH_RAG_PPT_CONVERTER` 指定 `soffice` 路径。
每次转换使用独立的 LibreOffice 用户配置目录，不会与用户正在打开的 LibreOffice 窗口争用配置锁；
旧 `.ppt` 会显式使用 `Microsoft PowerPoint 97` 导入过滤器后转为 PPTX，再走相同的按页解析与截图链路。
`auto`/`approximate` 仅保留为显式调试选项。

### 检查图片是否返回

确认 `/rag/status` 中 `attachImages` 为 `true`、`maxImagesPerResult` 大于 0，然后调用：

```text
POST /rag/search
{"query":"你的问题","kb":"知识库ID","topK":3}
```

命中页有图片时，响应的 `results[].images[]` 应包含绝对 `path`、`caption`、`kind` 和 `priority`。
把 `path` 直接粘贴到浏览器应能得到图片。`knowledge_search` 会把同一地址转换成 Markdown 交给模型。

> 配置校验：`dataDir`/`kbDir` 不可创建、`modelDir` 不存在、模型名/镜像源非法时，
> 插件在**加载时直接报错**，不会带病运行。

## 注意事项

- **首次使用需联网下载模型**：嵌入模型约 100MB，默认写入 `~/.dsh/rag-kb/models`，
  下载源默认 `https://hf-mirror.com`（可改 `remoteHost`，或设 `modelDir` 后完全离线加载）。
  离线环境请先执行 `npm run download-model`。
- **知识库数据按机器存储**：数据都在 `~/.dsh/rag-kb`（SQLite、文档、图片、模型缓存），
  不会随插件/代码一起分发。换机器或重装后，把整个目录复制过去即可；卸载插件不会删除该目录。
- **删除文档 = 删除源文件**：在 UI 里删除文档会同时删除 `kb-docs/<kbId>/` 下的源文件、
  索引切片和提取的图片，**不可恢复**，请确认后再删。通过 `knowledge_ingest` 引入的
  **库外文件**（不在 `kbDir` 内）只删除索引，不会动原文件。
- **删除知识库会一并删除** 其文档目录 `kb-docs/<kbId>/` 及全部索引/图片。
- **修改配置后需重启**：`dataDir`、模型相关配置（模型名/镜像源/`modelDir`）改动后要重启 DSH 才生效；
  分块大小等参数只影响之后入库的文档。
- **端口占用**：启动脚本检测到 3080 已被占用时会提示先关闭旧实例，否则新旧进程会同时写一个 SQLite。
- **隐私**：默认配置会在首次嵌入时联网下载模型；完全不联网请配置 `modelDir` 并预下载模型。

## 代码结构（方便你后续修改）

```
lib/
├── index.js     宿主插件入口：注册工具 / 设置命名空间 / 路由 / 生命周期
├── settings.js  配置 schema 与默认值（改这里加配置项）
├── paths.js     数据目录解析
├── parser.js    文档解析入口（md/txt/docx/pdf/ppt/pptx）
├── parsers/     docx、pdf、pptx 原生解析器及 ppt→pptx 转换适配器
├── tokens.js    图片/页码占位符（文本流锚点）
├── image-store.js  图片落盘与清单（kb-images/<kb>/<hash>/）
├── chunker.js   结构感知分块（图片锚点跟随段落）
├── embedder.js  本地嵌入封装（换模型 / 改池化方式在这里）
├── tokenizer.js 中文二元组词元切分（BM25 用，零依赖）
├── brands.js    跨边界 id 品牌守卫（assertKbId / assertChunkId / assertDocId）
├── storage.js   SQLite 表结构与读写，含知识库 CRUD（node:sqlite）
├── retriever.js 混合检索编排（向量+BM25 双路召回 + RRF 融合）
├── ingest.js    扫描 / 增量索引 / 上传入库 / 幂等更新
├── runtime.js   运行时状态机（配置热更新、扫描调度、状态查询）
├── tool.js      knowledge_search 工具定义（改参数/返回结构在这里）
├── routes.js    /rag/* HTTP 路由（状态/知识库/文档/上传）
└── client.js    客户端 UI bundle（由 src/client.jsx 构建，勿手改）
src/
└── client.jsx    Web UI 源码（设置 → 知识库 (RAG)）
scripts/
├── download-model.mjs  预下载模型到 ~/.dsh/rag-kb/models
├── build-client.mjs    打包客户端 UI（npm run build）
├── smoke.mjs           不依赖 harness 的端到端自检（分块→嵌入→入库→检索→上传）
└── smoke-client.mjs    客户端模块加载冒烟
test/
├── chunker.test.mjs    分块单元测试
├── storage.test.mjs    存储 + 知识库 CRUD + BM25 索引测试
├── retriever.test.mjs  混合检索 / RRF 融合测试
└── tokenizer.test.mjs  词元切分测试
```

## 测试与自检

```bash
npm test        # 分块/存储单元测试（不联网）
npm run build   # 构建客户端 UI（改 src/client.jsx 后执行）
npm run smoke   # 端到端自检（首次需要联网下载模型）
npm run smoke:client   # 客户端模块加载冒烟
```

模型首次使用自动下载到 `~/.dsh/rag-kb/models`，之后可离线复用（详见「注意事项」）。

## 已知边界

- 已支持 `.md` / `.txt` / `.docx` / `.pdf` / `.ppt` / `.pptx`；html 不计划支持
- PDF 图片按页锚定（精度为页级）；docx 图片按段落锚定（精度更高）
- Markdown 内嵌图片（`![alt](path)`）暂不提取
- 检索为 向量 + BM25 混合（RRF）；重排序（rerank）属于 P2
- 修改 `dataDir` 后需重启插件；模型切换需重启（缓存管道）

## P2 路线

html 解析、重排序（bge-reranker）、目录监听（chokidar）、
切片级可视化管理、small-to-big 分块、Markdown 内嵌图片提取。
