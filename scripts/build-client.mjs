// 把 src/client.jsx 打包成 DSH 客户端模块（lib/client.js）。
// 产物格式与官方客户端模块一致：
//   window.__ModuleLoader__.load({ id, factory: (require) => {...} })
// 框架包（react / @deepseek-ai/*）保持 external，由应用运行时提供。
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tmpOut = path.join(root, "build", "client.raw.js");
const finalOut = path.join(root, "lib", "client.js");

await build({
  entryPoints: [path.join(root, "src", "client.jsx")],
  bundle: true,
  format: "cjs",
  platform: "browser",
  jsx: "automatic",
  target: ["chrome100", "firefox100", "safari15"],
  outfile: tmpOut,
  external: ["react", "react/jsx-runtime", "clsx", "@deepseek-ai/*"],
  logLevel: "info"
});

let raw = fs.readFileSync(tmpOut, "utf8");
raw = raw.replace(/\n\/\/# sourceMappingURL=.*$/m, "").trim();

const wrapped = [
  "window.__ModuleLoader__.load({",
  "  id: \"dsh-plugin-rag\",",
  "  factory: (require) => {",
  "    var module = { exports: {} };",
  "    var exports = module.exports;",
  raw.split("\n").map((line) => `    ${line}`).join("\n"),
  "    return module.exports;",
  "  }",
  "});",
  ""
].join("\n");

fs.mkdirSync(path.dirname(finalOut), { recursive: true });
fs.writeFileSync(finalOut, wrapped, "utf8");
fs.rmSync(tmpOut);
console.log(`[rag] client bundle → ${path.relative(root, finalOut)}`);
