// DOCX 解析：mammoth 提取文本 + 内嵌图片。
// 图片在 HTML 流中的位置即锚点 → 转成 ⟦img:N⟧ 占位符写回文本流。
import mammoth from "mammoth";
import { imgToken, mergeImageTokens } from "../tokens.js";

export async function parseDocx(buffer, { imageMinBytes = 0 } = {}) {
  const images = [];
  const { value: html } = await mammoth.convertToHtml(
    { buffer },
    {
      convertImage: mammoth.images.imgElement((image) =>
        image.read("base64").then((base64) => {
          const bytes = Buffer.from(base64, "base64");
          if (bytes.length < imageMinBytes) {
            return { src: "" };
          }
          const seq = images.length;
          images.push({ seq, bytes, mime: image.contentType, page: null, alt: image.altText ?? "" });
          return { src: `x-rag-seq:${seq}` };
        })
      )
    }
  );
  return { format: "docx", text: mergeImageTokens(htmlToTextWithImageTokens(html)), images };
}

/** 轻量 HTML → 文本：<img> 换成占位符，块级标签换行，剥掉其余标签 */
function htmlToTextWithImageTokens(html) {
  let out = html;
  out = out.replace(/<img\b[^>]*src="x-rag-seq:(\d+)"[^>]*>/gi, (_m, seq) => imgToken(Number(seq)));
  out = out.replace(/<\/(p|div|h[1-6]|li|tr|table|ul|ol)>/gi, "\n");
  out = out.replace(/<br\s*\/?>/gi, "\n");
  out = out.replace(/<[^>]+>/g, "");
  out = out
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
  return out.replace(/\n{3,}/g, "\n\n").trim();
}
