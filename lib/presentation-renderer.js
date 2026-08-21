// 高保真演示文稿页渲染：优先调用本机 LibreOffice（PPTX→PDF）或 PowerPoint COM。
// 无可用渲染引擎时返回空结果，由调用方决定是否启用近似 Canvas 重绘。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createCanvas } from "@napi-rs/canvas";
import { convertWithLibreOffice, findLibreOffice } from "./libreoffice.js";

const execFileAsync = promisify(execFile);

export async function renderPresentationPages(buffer, pageNumbers, options = {}) {
  const wanted = [...new Set(pageNumbers)].filter((page) => Number.isInteger(page) && page > 0);
  const pages = new Map();
  if (wanted.length === 0) return { pages, engine: "", errors: [] };
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-rag-render-"));
  const input = path.join(workDir, "source.pptx");
  const errors = [];
  try {
    fs.writeFileSync(input, buffer);
    const converter = findLibreOffice(options.pptConverter);
    if (converter) {
      try {
        await convertWithLibreOffice(converter, input, workDir, {
          format: "pdf",
          outputFilter: "impress_pdf_Export",
          timeout: options.pptConvertTimeoutMs ?? 120000
        });
        const pdfPath = path.join(workDir, "source.pdf");
        if (!fs.existsSync(pdfPath)) throw new Error("未生成 PDF");
        return { pages: await renderPdfPages(fs.readFileSync(pdfPath), wanted, options.pptScreenshotWidth ?? 1600), engine: "libreoffice", errors };
      } catch (error) {
        errors.push(`LibreOffice: ${error.message}`);
      }
    }
    if (process.platform === "win32") {
      try {
        await exportWithPowerPoint(input, workDir, wanted, options);
        for (const page of wanted) {
          const output = path.join(workDir, `slide-${page}.png`);
          if (fs.existsSync(output)) pages.set(page, fs.readFileSync(output));
        }
        if (pages.size > 0) return { pages, engine: "powerpoint", errors };
      } catch (error) {
        errors.push(`PowerPoint: ${error.message}`);
      }
    }
    return { pages, engine: "", errors };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function renderPdfPages(buffer, wanted, targetWidth) {
  const loadingTask = getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: true });
  const pdf = await loadingTask.promise;
  const pages = new Map();
  try {
    for (const pageNo of wanted) {
      if (pageNo > pdf.numPages) continue;
      const page = await pdf.getPage(pageNo);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: targetWidth / base.width });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
      pages.set(pageNo, canvas.toBuffer("image/png"));
      page.cleanup?.();
    }
  } finally {
    await pdf.cleanup?.();
    await loadingTask.destroy?.();
  }
  return pages;
}

async function exportWithPowerPoint(input, workDir, wanted, options) {
  const powershell = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  if (!fs.existsSync(powershell)) throw new Error("未找到 Windows PowerShell");
  const outputPattern = path.join(workDir, "slide-{0}.png");
  const pagesCsv = wanted.join(",");
  const script = [
    "$ErrorActionPreference='Stop'",
    "$app=New-Object -ComObject PowerPoint.Application",
    "try {",
    "  $deck=$app.Presentations.Open($args[0],-1,0,0)",
    "  try { foreach($n in $args[2].Split(',')) { $deck.Slides.Item([int]$n).Export(($args[1] -f $n),'PNG',1600,900) } } finally { $deck.Close() }",
    "} finally { $app.Quit(); [Runtime.InteropServices.Marshal]::FinalReleaseComObject($app) | Out-Null }"
  ].join("; ");
  await execFileAsync(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script, input, outputPattern, pagesCsv], {
    windowsHide: true,
    timeout: options.pptConvertTimeoutMs ?? 120000,
    maxBuffer: 1024 * 1024
  });
}

export { findLibreOffice } from "./libreoffice.js";
