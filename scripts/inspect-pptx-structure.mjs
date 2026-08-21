// Read-only diagnostic for comparing slide OOXML object types with parser output.
import fs from "node:fs";
import JSZip from "jszip";

const targets = [["Test2.pptx", [8]], ["Test3.pptx", [3, 4, 5]]];
for (const [file, pages] of targets) {
  const zip = await JSZip.loadAsync(fs.readFileSync(`samples/${file}`));
  for (const page of pages) {
    const slide = await zip.file(`ppt/slides/slide${page}.xml`).async("string");
    const relFile = zip.file(`ppt/slides/_rels/slide${page}.xml.rels`);
    const relationships = relFile ? await relFile.async("string") : "";
    const count = (pattern) => [...slide.matchAll(pattern)].length;
    console.log(`\n${file} slide ${page}`);
    console.log({
      shapes: count(/<p:sp\b/g), pictures: count(/<p:pic\b/g), groups: count(/<p:grpSp\b/g),
      graphicFrames: count(/<p:graphicFrame\b/g), oleObjects: count(/<p:oleObj\b/g),
      blips: count(/<a:blip\b/g), svgBlips: count(/<asvg:svgBlip\b/g),
      customGeometry: count(/<a:custGeom\b/g), connectors: count(/<p:cxnSp\b/g)
    });
    for (const match of relationships.matchAll(/<Relationship\b([^>]+?)\/?\s*>/g)) {
      const attrs = match[1];
      const id = attrs.match(/\bId="([^"]+)/)?.[1];
      const type = attrs.match(/\bType="([^"]+)/)?.[1]?.split("/").pop();
      const target = attrs.match(/\bTarget="([^"]+)/)?.[1];
      console.log("relationship", id, type, target);
    }
    for (const match of slide.matchAll(/<(p:sp|p:pic|p:graphicFrame)\b[\s\S]*?<\/\1>/g)) {
      const ids = [...match[0].matchAll(/r:(?:embed|link|id)="([^"]+)/g)].map((item) => item[1]);
      if (ids.length) console.log("element", match[1], ids.join(","));
    }
  }
}
