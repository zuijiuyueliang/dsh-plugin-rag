# 混合检索测试方案

> 适用版本：P1 + 混合检索（BM25 + RRF）。测试前先完成安装，再按本方案逐项验证。

## 一、安装步骤

```bash
# 1. 确认嵌入模型已就位（数据目录保留了 models 缓存则跳过；否则执行）
cd C:\Users\Administrator\Desktop\RAG\dsh-plugin-rag
npm run download-model

# 2. 安装到 web profile（会自动注册 bundles 与客户端模块）
node C:\Users\Administrator\.dsh\profiles\node_modules\@deepseek-ai\dsh\lib\bin.js plugin --profile web add "link:C:\Users\Administrator\Desktop\RAG\dsh-plugin-rag"

# 3. 重启 DSH Web（关闭启动窗口重新运行 启动DeepSeekHarness.bat）
```

安装验证：`http://127.0.0.1:3080/rag/status` 应返回 JSON，且包含 `"hybrid": true`。

## 二、准备测试数据

建一个「测试库」，上传以下两类文档（可放在 `~/.dsh/rag-kb/kb-docs/<kbId>/` 或通过 UI 上传）：

1. **术语密集文档**（验证 BM25）：
   - 设备型号 `M-X2000`、编号 `PRJ-2026-0817`、中英混排如 `maxActive`；
   - 中文短语：连接池、慢查询、发布流程。
2. **语义相近但用词不同**（验证向量通道）：同一主题用同义词/口语描述，不出现上述术语。

## 三、功能回归（UI）

| 用例 | 操作 | 预期 |
| --- | --- | --- |
| 知识库 CRUD | 创建「测试库」→ 重命名 → 删除（留一个库） | 操作成功，统计数字随之变化 |
| 上传 | 选择 2 个 `.md` 文件上传 | 文档表出现 2 行，切片数 > 0 |
| 配置 | 修改分块大小 / 检索条数 / 相关度阈值 | 保存成功，`settings.yaml` 的 `rag:` 段更新 |
| 混合开关 | 勾选/取消「混合检索」 | 保存成功，`/rag/status` 中 `hybrid` 同步变化 |

## 四、混合检索专项（重点）

使用调试接口直接看双通道分数（不走模型对话，结果最直观）：

```bash
curl -X POST http://127.0.0.1:3080/rag/search ^
  -H "Content-Type: application/json" ^
  -d "{\"query\":\"M-X2000 支持热插拔\",\"kb\":\"<kbId>\",\"topK\":5}"
```

预期返回每条结果含：

```json
{ "chunk_id": "c_1", "score": 0.033, "dense_score": 0.3, "sparse_score": 5.2, "content": "...", "source": {...} }
```

### 用例 4-1 精确术语查询

- 查询：`M-X2000`、`PRJ-2026-0817`、`maxActive 默认值`
- 预期：命中术语密集文档，`sparse_score` 明显高于其他块；即使语义向量相似度低（`dense_score` 低于阈值）也能返回

### 用例 4-2 语义查询

- 查询：`数据库连接数量配置是多少`
- 预期：命中「连接池」相关内容，`dense_score` 高；用词不同的同义文档也能被召回

### 用例 4-3 混合查询

- 查询：`连接池 maxActive 配置在哪`
- 预期：同时命中术语与语义，融合分最高的块优先

### 用例 4-4 开关对比

在 `~/.dsh/settings.yaml` 的 `rag:` 段把 `hybrid` 改为 `false`（或 UI 取消勾选）后重跑 4-1：

- 预期：精确术语查询的召回明显变差（仅靠语义向量），`sparse_score` 字段消失
- 改回 `true` 后恢复

### 用例 4-5 短中文查询

- 查询：`连接`（2 字）、`热插拔`（3 字）
- 预期：二元组词元索引对 2 字中文查询也能命中

## 五、升级兼容验证

如果数据目录是旧版本（P1 无 BM25）留下的：

- 预期：插件首次启动自动回填词元索引（`/rag/status` 的 `chunks` 数不变，检索即有 `sparse_score`）
- 验证：对旧文档执行 4-1 的查询，能返回 `sparse_score`

## 六、对话链路验证

1. 新开会话，提问「M-X2000 支持什么功能？」或「连接池怎么配置？」
2. 预期：Agent 自动调用 `knowledge_search`，回答中带 `[1]` 引用；
3. 检索不到时，明确回答「知识库中没有相关内容」，不编造。

## 七、稳定性与性能（可选）

- 批量上传 50~100 篇文档，观察入库耗时与 `/rag/status` 的 `scanning` 状态；
- 连续搜索 20 次不同 query，确认无报错、`lastError` 为空；
- 删除一篇文档 / 整个知识库，确认对应切片数与词元索引同步清理。

## 八、验收标准

- 上述用例全部通过；`/rag/search` 返回含双通道分数；
- 关闭混合检索后行为回退为纯向量，符合预期；
- 旧数据无需手动重建即可获得 BM25 能力。
