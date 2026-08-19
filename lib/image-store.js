// 图片落盘：<imagesRoot>/<kbId>/<contentHash>/img-<seq>.<ext> + manifest.json。
// 目录键用文档内容哈希，重复入库覆盖同名文件，稳定且幂等。
import fs from "node:fs";
import path from "node:path";

export function imageDirFor(imagesRoot, kbId, contentHash) {
  return path.join(imagesRoot, kbId, contentHash);
}

/**
 * 保存文档图片，返回可入库的引用数组。
 * @returns {Array<{seq:number, file:string, rel:string, mime:string, page:(number|null), caption:string}>}
 */
export function saveImages(imagesRoot, kbId, contentHash, images) {
  if (!images || images.length === 0) return [];
  const dir = imageDirFor(imagesRoot, kbId, contentHash);
  fs.mkdirSync(dir, { recursive: true });
  const refs = [];
  for (const img of images) {
    const ext = extensionForMime(img.mime);
    const file = `img-${img.seq}.${ext}`;
    fs.writeFileSync(path.join(dir, file), img.bytes);
    refs.push({
      seq: img.seq,
      file,
      rel: path.join("kb-images", kbId, contentHash, file).split(path.sep).join("/"),
      mime: img.mime,
      page: img.page ?? null,
      caption: img.alt ?? "",
      ...(img.kind ? { kind: img.kind } : {}),
      ...(img.priority ? { priority: img.priority } : {})
    });
  }
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(refs, null, 2));
  return refs;
}

function extensionForMime(mime) {
  return ({
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/bmp": "bmp",
    "image/tiff": "tiff",
    "image/svg+xml": "svg"
  })[mime] ?? "bin";
}

/** 删除某文档的图片目录（文档删除/内容变更时调用） */
export function removeImages(imagesRoot, kbId, contentHash) {
  if (!contentHash) return;
  const dir = imageDirFor(imagesRoot, kbId, contentHash);
  fs.rmSync(dir, { recursive: true, force: true });
}
