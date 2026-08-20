// 老式 PPT（OLE）不自行解释二进制结构：用 LibreOffice 转为 PPTX 后复用 OOXML 解析器。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parsePptx } from "./pptx.js";
import { parseBinaryPpt } from "./ppt-binary.js";

const execFileAsync = promisify(execFile);

export async function parsePpt(buffer, options = {}) {
  // 某些系统只改了扩展名，内容其实已经是 OOXML；直接解析，避免不必要的外部转换。
  if (isZip(buffer)) return asPpt(await parsePptx(buffer, options), "pptx-content");
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-rag-ppt-"));
  const input = path.join(workDir, "source.ppt");
  try {
    fs.writeFileSync(input, buffer);
    const output = path.join(workDir, "source.pptx");
    const errors = [];
    let backend = "";
    const converter = options.pptDisableExternalConversion ? "" : options.pptConverter || process.env.DSH_RAG_PPT_CONVERTER || findLibreOffice();
    if (converter) {
      try {
        await convertWithLibreOffice(converter, input, workDir, options.pptConvertTimeoutMs);
        if (fs.existsSync(output)) backend = "libreoffice";
      } catch (error) {
        errors.push(`LibreOffice: ${error.message}`);
      }
    } else {
      errors.push("未找到 LibreOffice/soffice");
    }
    if (!fs.existsSync(output) && process.platform === "win32" && !options.pptConverter && !options.pptDisableExternalConversion) {
      try {
        await convertWithPowerPoint(input, output, options.pptConvertTimeoutMs);
        if (fs.existsSync(output)) backend = "powerpoint-com";
      } catch (error) {
        errors.push(`PowerPoint COM: ${error.message}`);
      }
    }
    if (!fs.existsSync(output)) {
      try {
        return await parseBinaryPpt(buffer, options);
      } catch (fallbackError) {
        throw new Error(`PPT 转换失败（${errors.join("；")}）；OLE 降级解析也失败：${fallbackError.message}`);
      }
    }
    return asPpt(await parsePptx(fs.readFileSync(output), options), backend);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function convertWithLibreOffice(converter, input, workDir, timeout = 120000) {
  await execFileAsync(converter, ["--headless", "--convert-to", "pptx", "--outdir", workDir, input], {
    windowsHide: true,
    timeout,
    maxBuffer: 1024 * 1024
  });
}

async function convertWithPowerPoint(input, output, timeout = 120000) {
  const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  if (!fs.existsSync(powershell)) throw new Error("未找到 Windows PowerShell");
  const script = [
    "$ErrorActionPreference='Stop'",
    "$app=New-Object -ComObject PowerPoint.Application",
    "try {",
    "  $deck=$app.Presentations.Open($args[0],-1,0,0)",
    "  try { $deck.SaveAs($args[1],24) } finally { $deck.Close() }",
    "} finally { $app.Quit(); [Runtime.InteropServices.Marshal]::FinalReleaseComObject($app) | Out-Null }"
  ].join("; ");
  await execFileAsync(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script, input, output], {
    windowsHide: true,
    timeout,
    maxBuffer: 1024 * 1024
  });
}

function asPpt(result, conversion) {
  return { ...result, format: "ppt", structure: { ...result.structure, format: "ppt" }, conversion };
}

function isZip(buffer) {
  return buffer?.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
}

function findLibreOffice() {
  const candidates = process.platform === "win32"
    ? [
        path.join(process.env.ProgramFiles ?? "", "LibreOffice", "program", "soffice.exe"),
        path.join(process.env["ProgramFiles(x86)"] ?? "", "LibreOffice", "program", "soffice.exe"),
        path.join(process.env.LOCALAPPDATA ?? "", "Programs", "LibreOffice", "program", "soffice.exe"),
        ...String(process.env.PATH ?? "").split(path.delimiter).flatMap((dir) => [path.join(dir, "soffice.exe"), path.join(dir, "libreoffice.exe")])
      ]
    : [
        "/usr/bin/libreoffice", "/usr/bin/soffice", "/snap/bin/libreoffice",
        ...String(process.env.PATH ?? "").split(path.delimiter).flatMap((dir) => [path.join(dir, "libreoffice"), path.join(dir, "soffice")])
      ];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? "";
}
