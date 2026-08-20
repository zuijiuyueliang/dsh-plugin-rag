// 插件入口：DSH (Cordis) 插件。
// - 注册 rag 设置命名空间（Web 设置页自动渲染表单）
// - 注册 knowledge_search 工具 + systemPrompt 指引
// - 注册 /rag/* HTTP 路由
// - 启动/停止扫描调度
import z from "@deepseek-ai/schemastery";
import { RAG_NAMESPACE, RagSettingsSchema } from "./settings.js";
import { createRuntime } from "./runtime.js";
import { registerKnowledgeTools } from "./tool.js";
import { registerRoutes } from "./routes.js";

export const name = "rag";

/** 依赖的服务：工具注册表与系统提示（webServer 为可选，见 routes.js） */
export const inject = ["tools", "systemPrompt"];

/** 插件行配置（本插件全部配置走 settings 命名空间，这里留空） */
export const Config = z.object({});

export function apply(ctx) {
  const runtime = createRuntime({ logger: ctx.logger });

  // 设置命名空间：Web 设置页会为 rag: 自动生成表单；热更新配置
  ctx.inject(["settings"], (settingsCtx) => {
    const scope = settingsCtx.settings.register(RAG_NAMESPACE, RagSettingsSchema);
    const applySettings = () => runtime.updateConfig(scope.get());
    applySettings();
    // 配置错误在加载时报错（非法路径/modelDir/模型名/镜像源直接让插件加载失败）
    runtime.validate();
    scope.watch(applySettings);
  });

  // Agent 侧：knowledge_search / knowledge_kbs / knowledge_ingest
  registerKnowledgeTools(ctx, runtime);

  // 系统提示：指导模型何时检索、检索哪个库、如何引用与入库
  ctx.systemPrompt.section({
    name: "tool:knowledge",
    order: 112,
    text: [
      "知识库工具使用规则：",
      "1. 用户提到某个知识库名称，或需要确认知识库情况时，先调用 knowledge_kbs 获取知识库 id 列表；",
      "2. 用户的问题涉及知识库文档内容时，调用 knowledge_search；未指定知识库时不要传 kb 参数（默认搜索全部知识库），结果会标明内容来自哪个知识库；",
      "3. 用户要求把内容保存/添加到知识库时，调用 knowledge_ingest（先通过 knowledge_kbs 获取目标库 id）；",
      "4. 引用来源时直接在句末括号内写明（来源：知识库名/文档名/页码），例如（来源：体检报告.pdf 第 5 页）；禁止使用 [n] 编号；",
      "5. 只依据检索到的内容作答，不得编造；",
      "6. knowledge_search 返回的“相关图片”已包含可直接使用的 Markdown：kind=slide-screenshot 是高保真整页截图，必须优先于同页局部图片；当回答依据的命中结果带有相关图片时，必须在答案末尾原样保留相应的 ![caption](图片绝对地址) 并提示“相关图片如下”，不要只引用文字而省略图片；kind=slide-screenshot-approx 是近似重绘，仅在没有高保真截图且确有必要时展示；明显属于装饰或无关主题的图片不要展示；模型无法看到图片内容，不得描述图片细节；",
      "7. 检索不到相关内容时明确说明“知识库中没有”，不要猜测。"
    ].join("\n")
  });

  // 管理 API：/rag/status、/rag/ingest、/rag/kb
  registerRoutes(ctx, runtime);

  // 生命周期：启动扫描 + 周期扫描；插件卸载时完整回收（定时器/在途扫描/SQLite）
  ctx.effect(() => {
    runtime.start();
    return () => runtime.dispose();
  });
}
