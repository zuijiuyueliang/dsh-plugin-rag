// 老式 PPT（OLE）不自行解释二进制结构：用 LibreOffice 转为 PPTX 后复用 OOXML 解析器。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parsePptx } from "./pptx.js";

const execFileAsync = promisify(execFile);

export async function parsePpt(buffer, options = {}) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-rag-ppt-"));
  const input = path.join(workDir, "source.ppt");
  try {
    fs.writeFileSync(input, buffer);
    const converter = options.pptConverter || process.env.DSH_RAG_PPT_CONVERTER || findLibreOffice();
    if (!converter) {
      throw new Error("解析 .ppt 需要 LibreOffice：请安装 LibreOffice，或配置 pptConverter / DSH_RAG_PPT_CONVERTER");
    }
    try {
      await execFileAsync(converter, ["--headless", "--convert-to", "pptx", "--outdir", workDir, input], {
        windowsHide: true,
        timeout: options.pptConvertTimeoutMs ?? 120000,
        maxBuffer: 1024 * 1024
      });
    } catch (error) {
      throw new Error(`PPT 转换失败: ${error.message}`);
    }
    const output = path.join(workDir, "source.pptx");
    if (!fs.existsSync(output)) throw new Error("PPT 转换失败：LibreOffice 未生成 PPTX 文件");
    const result = await parsePptx(fs.readFileSync(output), options);
    return { ...result, format: "ppt" };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

function findLibreOffice() {
  const candidates = process.platform === "win32"
    ? [
        path.join(process.env.ProgramFiles ?? "", "LibreOffice", "program", "soffice.exe"),
        path.join(process.env["ProgramFiles(x86)"] ?? "", "LibreOffice", "program", "soffice.exe")
      ]
    : ["/usr/bin/libreoffice", "/usr/bin/soffice", "/snap/bin/libreoffice"];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) ?? "";
}
