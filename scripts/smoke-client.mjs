// 客户端模块冒烟：用假 window.__ModuleLoader__ 加载 lib/client.js，
// 验证模块可加载、apply 能注册「设置 → 知识库 (RAG)」section。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const clientPath = path.join(root, "lib", "client.js");
if (!fs.existsSync(clientPath)) {
  console.error("[rag] lib/client.js 不存在，请先执行 npm run build");
  process.exit(1);
}

let loaded = null;
globalThis.window = {
  __ModuleLoader__: {
    load(mod) {
      loaded = mod;
    }
  }
};

// react 桩：apply() 阶段只创建 JSX 元素，不会真正渲染
const jsxStub = { jsx: () => null, jsxs: () => null, Fragment: () => null };
const requireStub = (id) => {
  if (id === "react" || id === "react/jsx-runtime") return jsxStub;
  return {};
};

const code = fs.readFileSync(clientPath, "utf8");
new Function("window", code)(globalThis.window);

if (!loaded) {
  console.error("[rag] 失败：__ModuleLoader__.load 未被调用");
  process.exit(1);
}

const mod = loaded.factory(requireStub);
if (typeof mod.apply !== "function" || !Array.isArray(mod.inject)) {
  console.error("[rag] 失败：模块未导出 apply/inject");
  process.exit(1);
}
console.log("[rag] client inject:", mod.inject.join(", "));

// 假客户端 ctx：只验证注册行为
const registrations = [];
const fakeCtx = {
  effect() {},
  get() {
    return { isLoopback: true };
  },
  settingsScope: {
    bind(spec) {
      return {
        getSnapshot: () => ({ status: "ready", value: {}, base: {}, user: {}, revision: 1, writable: true, mode: "host" }),
        subscribe: () => () => {},
        set: async () => {},
        unset: async () => {}
      };
    }
  },
  slots: {
    inject(slotName, cb) {
      registrations.push(cb());
    },
    register(options) {
      return { options };
    }
  }
};

mod.apply(fakeCtx);
const section = registrations.find((r) => r.options?.name === "settings.section");
if (!section || section.options.id !== "rag" || typeof section.options.label !== "string") {
  console.error("[rag] 失败：未注册 settings.section(id=rag)");
  process.exit(1);
}
console.log(`[rag] settings.section 注册成功：${section.options.label} (order ${section.options.order})`);
console.log("[rag] client smoke test OK");
