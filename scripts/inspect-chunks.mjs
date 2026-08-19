// 不传 --doc 时先列文档；用法：npm run debug:chunks -- --doc 1 [--url http://127.0.0.1:3080]
const valueOf = (name) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const docId = Number(valueOf("--doc"));
const base = (valueOf("--url") ?? "http://127.0.0.1:3080").replace(/\/$/, "");
if (!Number.isInteger(docId) || docId < 1) {
  const kb = valueOf("--kb") ?? "";
  const response = await fetch(`${base}/rag/documents?kb=${encodeURIComponent(kb)}`);
  const value = await response.json();
  if (!response.ok || value.ok === false) throw new Error(value.error ?? `HTTP ${response.status}`);
  console.log("文档 ID | 格式 | 切片 | 文件名");
  for (const doc of value.documents) console.log(`${doc.id} | ${doc.format} | ${doc.chunks} | ${doc.title}`);
  console.log("\n查看分块：npm run debug:chunks -- --doc <文档ID>");
} else {
  const response = await fetch(`${base}/rag/debug/chunks?docId=${docId}`);
  const value = await response.json();
  if (!response.ok || value.ok === false) throw new Error(value.error ?? `HTTP ${response.status}`);
  console.log(`# ${value.document.title} | ${value.chunks.length} chunks`);
  for (const chunk of value.chunks) {
    console.log(`\n--- chunk ${chunk.seq} | ${chunk.chunk_id} | page ${chunk.page ?? "-"} | ${chunk.heading_path || "-"} | images ${chunk.images.length} ---`);
    console.log(chunk.content);
    for (const image of chunk.images) console.log(`  [image${image.kind ? `:${image.kind}` : ""}] priority=${image.priority ?? 0} ${image.caption || "(无 caption)"} -> ${image.rel}`);
  }
}
