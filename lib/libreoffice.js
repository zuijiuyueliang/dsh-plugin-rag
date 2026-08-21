// LibreOffice 演示文稿转换公共适配器。
// 每次转换使用独立用户配置目录，避免与桌面 LibreOffice 或并发索引任务争用锁文件。
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export function findLibreOffice(explicit = "") {
  const configured = explicit || process.env.DSH_RAG_PPT_CONVERTER || "";
  if (configured) return fs.existsSync(configured) ? configured : "";
  const candidates = process.platform === "win32" ? [
    path.join(process.env.ProgramFiles ?? "", "LibreOffice", "program", "soffice.com"),
    path.join(process.env.ProgramFiles ?? "", "LibreOffice", "program", "soffice.exe"),
    path.join(process.env["ProgramFiles(x86)"] ?? "", "LibreOffice", "program", "soffice.com"),
    path.join(process.env["ProgramFiles(x86)"] ?? "", "LibreOffice", "program", "soffice.exe"),
    path.join(process.env.LOCALAPPDATA ?? "", "Programs", "LibreOffice", "program", "soffice.com"),
    path.join(process.env.LOCALAPPDATA ?? "", "Programs", "LibreOffice", "program", "soffice.exe"),
    ...pathCandidates(["soffice.com", "soffice.exe", "libreoffice.exe"])
  ] : [
    "/usr/bin/libreoffice", "/usr/bin/soffice", "/snap/bin/libreoffice",
    "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    ...pathCandidates(["libreoffice", "soffice"])
  ];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? "";
}

export async function convertWithLibreOffice(converter, input, workDir, {
  format,
  outputFilter = "",
  inputFilter = "",
  timeout = 120000,
  profileName = "lo-profile"
} = {}) {
  if (!converter) throw new Error("未找到 LibreOffice/soffice");
  if (!format) throw new Error("未指定 LibreOffice 输出格式");

  const profileDir = path.join(workDir, profileName);
  fs.mkdirSync(profileDir, { recursive: true });
  const args = [
    `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
    "--headless",
    "--nologo",
    "--nodefault",
    "--norestore",
    ...(inputFilter ? [`--infilter=${inputFilter}`] : []),
    "--convert-to",
    outputFilter ? `${format}:${outputFilter}` : format,
    "--outdir",
    workDir,
    input
  ];
  return execFileAsync(converter, args, {
    windowsHide: true,
    timeout,
    maxBuffer: 4 * 1024 * 1024
  });
}

function pathCandidates(names) {
  return String(process.env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .flatMap((dir) => names.map((name) => path.join(dir, name)));
}
