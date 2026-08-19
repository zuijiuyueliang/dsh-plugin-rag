// 生成解析器测试夹具：
// - test/fixtures/sample.docx：docx 段落 + 一张内嵌 PNG（mammoth 解析用）
// - test/fixtures/sample.pdf：一页文本 + 一张内嵌 RGB 位图（pdfjs-dist 解析用）
// 夹具可随时用 node scripts/make-fixtures.mjs 重新生成。
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const fixturesDir = path.join(root, "test", "fixtures");

// ── CRC32 ────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// ── 最小 ZIP（store，无压缩）──────────────────────────────
function buildZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // flags: UTF-8
    local.writeUInt16LE(0, 8); // method: store
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, data);
    central.push({ nameBuf, data, crc, offset });
    offset += 30 + nameBuf.length + data.length;
  }
  const centralStart = offset;
  for (const { nameBuf, data, crc, offset: entryOffset } of central) {
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(0, 12);
    header.writeUInt16LE(0, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(nameBuf.length, 28);
    header.writeUInt16LE(0, 30);
    header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34);
    header.writeUInt16LE(0, 36);
    header.writeUInt32LE(entryOffset, 42);
    chunks.push(header, nameBuf);
  }
  const centralSize = central.reduce((sum, { nameBuf }) => sum + 46 + nameBuf.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(centralStart, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, end]);
}

// ── 1x1 PNG（知名最小透明 PNG）───────────────────────────
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

// ── DOCX 夹具 ────────────────────────────────────────────
function buildDocx() {
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
  <w:body>
    <w:p><w:r><w:t>操作页面可以看到 高级设置 选项，在这里选项里我们需要开启调试模式。</w:t></w:r></w:p>
    <w:p>
      <w:r>
        <w:drawing>
          <wp:inline distT="0" distB="0" distL="0" distR="0">
            <wp:extent cx="100000" cy="100000"/>
            <wp:docPr id="1" name="Picture 1" descr="高级设置截图"/>
            <a:graphic>
              <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                  <pic:blipFill><a:blip r:embed="rId1"/></pic:blipFill>
                  <pic:spPr/>
                </pic:pic>
              </a:graphicData>
            </a:graphic>
          </wp:inline>
        </w:drawing>
      </w:r>
    </w:p>
    <w:p><w:r><w:t>设置后点击保存即可生效。</w:t></w:r></w:p>
  </w:body>
</w:document>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
</Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
  return buildZip([
    { name: "[Content_Types].xml", data: Buffer.from(contentTypes, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(rootRels, "utf8") },
    { name: "word/document.xml", data: Buffer.from(documentXml, "utf8") },
    { name: "word/_rels/document.xml.rels", data: Buffer.from(rels, "utf8") },
    { name: "word/media/image1.png", data: PNG_1PX }
  ]);
}

// ── 最小 PDF（一页文本 + 图片 XObject，FlateDecode 流）─────
function buildPdf() {
  const header = Buffer.from("%PDF-1.4\n", "ascii");
  const imageData = Buffer.alloc(4 * 4 * 3);
  for (let i = 0; i < imageData.length; i++) imageData[i] = 0x80 + (i % 64);
  const compressed = zlib.deflateSync(imageData);
  const content = [
    "BT /F1 12 Tf 72 770 Td (Connection pool config is in config/application.yml.) Tj ET",
    "q 72 700 40 40 0 0 cm /Im1 Do Q"
  ].join("\n");

  const pieces = [];
  const offsets = [];
  let bodyBytes = 0;
  const pushAscii = (s) => {
    offsets.push(bodyBytes + header.length);
    const buf = Buffer.from(s, "ascii");
    pieces.push(buf);
    bodyBytes += buf.length;
  };

  pushAscii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  pushAscii("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");
  pushAscii("3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> /XObject << /Im1 6 0 R >> >> /Contents 5 0 R >>\nendobj\n");
  pushAscii("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
  pushAscii(`5 0 obj\n<< /Length ${Buffer.byteLength(content, "ascii")} >>\nstream\n${content}\nendstream\nendobj\n`);
  // 对象 6：图片 XObject 流（二进制）
  pushAscii(`6 0 obj\n<< /Type /XObject /Subtype /Image /Width 4 /Height 4 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`);
  pieces.push(compressed);
  bodyBytes += compressed.length;
  pieces.push(Buffer.from("\nendstream\nendobj\n", "ascii"));
  bodyBytes += Buffer.byteLength("\nendstream\nendobj\n", "ascii");

  const xrefPos = bodyBytes + header.length;
  const xref = `xref\n0 7\n0000000000 65535 f \n${offsets
    .map((o) => String(o).padStart(10, "0") + " 00000 n \n")
    .join("")}`;
  const trailer = "trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n" + `${xrefPos}` + "\n%%EOF";
  return Buffer.concat([header, ...pieces, Buffer.from(xref + trailer, "ascii")]);
}

fs.mkdirSync(fixturesDir, { recursive: true });
fs.writeFileSync(path.join(fixturesDir, "sample.docx"), buildDocx());
fs.writeFileSync(path.join(fixturesDir, "sample.pdf"), buildPdf());
console.log(`[rag] fixtures → ${fixturesDir}`);
