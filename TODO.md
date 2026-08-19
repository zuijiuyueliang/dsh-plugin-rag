# dsh-plugin-rag 待办事项

> 更新日期：2026-08-18。勾选 = 已完成。

## 已完成

- [x] P1：Web UI（知识库 建/删/重命名、文档上传/删除、状态统计、配置表单）
- [x] 多知识库：独立目录与索引，文档/切片统计
- [x] 本地嵌入（bge-small-zh-v1.5，ONNX，离线可用，镜像源可配）
- [x] 混合检索：向量 + BM25（中文二元组词元）双路召回 + RRF 融合
- [x] Agent 工具集：`knowledge_search`（缺省全库 + `kb_name`）、`knowledge_kbs`、`knowledge_ingest`
- [x] systemPrompt 检索决策指引（先列库 → 全库检索 / 指定库 → 入库）
- [x] 可逆卸载：`runtime.dispose()` 关闭 SQLite、取消在途扫描、回收定时器
- [x] 加载时配置校验（路径可创建、modelDir 存在、模型名/镜像源合法，非法即加载失败）
- [x] 部署参数进配置：候选池、最小块字符、工具超时、BM25 k1/b、嵌入 dtype、上传上限对齐 maxFileBytes
- [x] **pdf / docx 解析**：mammoth + pdfjs-dist；UI 可直接上传 PDF/DOCX（base64）
- [x] **图片提取与锚点关联**：docx 按段落、pdf 按页锚定；检索命中附带图片
  （`images` 字段 + `/rag/image` 伺服 + 对话 markdown 展示 + systemPrompt“不得描述图片内容”规则）
- [x] **PDF 坐标级锚定**：跟踪操作矩阵算图片位置，挂到最近文本行；caption 取邻近文本（如"影像附件1"）
- [x] **PDF 段落化**：按行间距聚合成段，避免整页糊成一块导致图文分离
- [x] **短标签段落并入前块**：不足最小块长的标签段带图时并入上方正文块，不再丢图
- [x] **页码落库**：chunks 表新增 page 列；检索结果 source 带 page，来源标注（第 N 页）
- [x] **引用改为内联来源**：systemPrompt 禁止 `[n]` 编号，要求句末写（来源：文档名/页码）
- [x] **图片按 caption 选择**：systemPrompt 要求只贴与问题相关的图片（如彩超图只贴彩超影像）

## 待办

### 工程加固

- [x] **品牌类型（运行时守卫版）**：`lib/brands.js` 提供 `assertKbId`/`assertChunkId`/`assertDocId`
  与 id 构造/解析唯一入口（`chunkIdFromNumber`/`chunkIdToNumber`）；
  routes / tool / runtime / storage 全部边界强制校验，裸字符串不再能当 id 跨层传递。
- [ ] **品牌类型（TypeScript 迁移，待定）**：若未来迁移 TS，用 `KbId`/`ChunkId`/`DocId`
  真正的编译期品牌类型替换运行时守卫（当前守卫 API 形状已为其预留）。
- [ ] 残留硬编码收尾（低优先）：支持格式集合（md/txt）做成配置；嵌入批大小 32；
  systemPrompt order、知识库名称长度 50、文件名长度 200 等常量整理。

### 功能

- [ ] **各格式分块逻辑与图片映射逻辑再评估（暂不改，仅记录）**：
  当前 md/txt/docx/pdf 共用"段落切分 + 递归长度切分"，图片经占位符锚定。
  后续可能需要调整的方向：
  - PDF 图片仅栅格原图（矢量图/波形图需要高分辨率快照方案，见"矢量图快照"项）；
  - 跨页引用（"见第 N 页图"）的显式解析；
  - docx/PDF 锚点精度、段落聚合阈值（20pt）是否合理；
  - small-to-big 分块落地后图文映射如何联动（见"检索质量"）。
- [ ] html 解析
- [ ] Markdown 内嵌图片提取（`![alt](path)`）
- [ ] 附件视觉通道（`ctx.attachments`）：模型具备视觉能力后，把命中图片转成附件供模型读图
- [ ] （可选，已回退）矢量图快照：影像附件N 标签下无栅格图时渲染区域 PNG——上一版糊图，已回退为仅提取栅格原图；
  若需支持矢量波形图，应改为高分辨率渲染（scale ≥2）再做
- [ ] 目录即时监听（chokidar），替代轮询扫描
- [ ] 切片级可视化管理 + UI 手动试搜（直接输入 query 看双通道分数）
- [ ] 知识库导出 / 导入、文档重命名、标签与元数据过滤
- [ ] 检索评测集（固定 query + 期望命中，用于调参回归）

### 检索质量

- [ ] 重排序（bge-reranker，top-10 精排到 top-3~5）
- [ ] small-to-big 分块（句级向量 + 段落级上下文，改善长文档断章）

## 当前版本待验证（用户自测）

- 全库检索默认行为（新库内容可直接命中并标注来源库）
- `knowledge_kbs` / `knowledge_ingest` 在对话中的触发与结果
- 配置校验：`settings.yaml` 里写坏路径 / modelDir，重启后插件应加载失败而非静默运行
