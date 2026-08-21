window.__ModuleLoader__.load({
  id: "dsh-plugin-rag",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    var __defProp = Object.defineProperty;
    var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
    var __getOwnPropNames = Object.getOwnPropertyNames;
    var __hasOwnProp = Object.prototype.hasOwnProperty;
    var __export = (target, all) => {
      for (var name in all)
        __defProp(target, name, { get: all[name], enumerable: true });
    };
    var __copyProps = (to, from, except, desc) => {
      if (from && typeof from === "object" || typeof from === "function") {
        for (let key of __getOwnPropNames(from))
          if (!__hasOwnProp.call(to, key) && key !== except)
            __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
      }
      return to;
    };
    var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
    
    // src/client.jsx
    var client_exports = {};
    __export(client_exports, {
      apply: () => apply,
      inject: () => inject
    });
    module.exports = __toCommonJS(client_exports);
    var import_react = require("react");
    var import_jsx_runtime = require("react/jsx-runtime");
    async function api(path, options) {
      const res = await fetch(path, options);
      let data = {};
      try {
        data = await res.json();
      } catch {
      }
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `\u8BF7\u6C42\u5931\u8D25 (${res.status})`);
      }
      return data;
    }
    var get = (path) => api(path);
    var post = (path, body) => api(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    var del = (path) => api(path, { method: "DELETE" });
    function arrayBufferToBase64(buffer) {
      const bytes = new Uint8Array(buffer);
      let binary = "";
      const CHUNK = 32768;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
      }
      return btoa(binary);
    }
    var CSS = `
    .rag-panel { display:flex; flex-direction:column; gap:16px; color:var(--dsw-alias-label-primary,#e8e8e8); font-size:14px; line-height:22px; }
    .rag-card { border:1px solid var(--dsw-alias-border-subtle,#333); border-radius:12px; padding:14px 16px; background:var(--dsw-alias-bg-layer-2,transparent); }
    .rag-card h3 { margin:0 0 10px; font-size:15px; font-weight:600; }
    .rag-row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
    .rag-stat { display:inline-flex; flex-direction:column; min-width:96px; padding:8px 12px; border-radius:10px; background:var(--dsw-alias-bg-layer-1,#1e1e1e); }
    .rag-stat b { font-size:18px; }
    .rag-stat span { font-size:12px; opacity:.7; }
    .rag-btn { cursor:pointer; border:1px solid var(--dsw-alias-border-subtle,#444); border-radius:8px; background:var(--dsw-alias-bg-layer-1,#222); color:inherit; padding:5px 12px; font:inherit; }
    .rag-btn:hover { border-color:var(--dsw-alias-border-strong,#888); }
    .rag-btn.danger:hover { border-color:#e5484d; color:#e5484d; }
    .rag-input, .rag-select { background:var(--dsw-alias-bg-layer-1,#1c1c1c); color:inherit; border:1px solid var(--dsw-alias-border-subtle,#444); border-radius:8px; padding:6px 10px; font:inherit; }
    .rag-input:focus, .rag-select:focus { outline:none; border-color:var(--dsw-alias-border-strong,#888); }
    .rag-table { width:100%; border-collapse:collapse; font-size:13px; }
    .rag-table th, .rag-table td { text-align:left; padding:6px 10px; border-bottom:1px solid var(--dsw-alias-border-subtle,#2c2c2c); }
    .rag-table th { opacity:.7; font-weight:500; }
    .rag-msg { padding:8px 12px; border-radius:8px; font-size:13px; }
    .rag-msg.err { color:#e5484d; background:rgba(229,72,77,.08); }
    .rag-msg.ok { color:#30a46c; background:rgba(48,164,108,.08); }
    .rag-empty { opacity:.6; padding:8px 0; }
    .rag-label { display:flex; flex-direction:column; gap:4px; font-size:13px; }
    .rag-label small { opacity:.6; }
    `;
    if (typeof document !== "undefined" && !document.querySelector("style[data-plugin-css='dsh-plugin-rag/ui']")) {
      const tag = document.createElement("style");
      tag.dataset.plugin = "dsh-plugin-rag";
      tag.dataset.pluginCss = "dsh-plugin-rag/ui";
      tag.textContent = CSS;
      document.head.appendChild(tag);
    }
    function StatCard({ label, value }) {
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "rag-stat", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("b", { children: value }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: label })
      ] });
    }
    function StatusBlock({ status }) {
      if (!status) return null;
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "rag-card", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { children: "\u77E5\u8BC6\u5E93\u72B6\u6001" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "rag-row", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(StatCard, { label: "\u6587\u6863\u6570", value: status.files }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(StatCard, { label: "\u5207\u7247\u6570", value: status.chunks }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(StatCard, { label: "\u77E5\u8BC6\u5E93", value: status.kbs?.length ?? 0 }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(StatCard, { label: "\u6A21\u578B", value: status.modelReady ? "\u5C31\u7EEA" : "\u672A\u52A0\u8F7D" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(StatCard, { label: "PPT \u6E32\u67D3", value: status.libreOfficeAvailable ? "LibreOffice" : "\u672A\u68C0\u6D4B" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(StatCard, { label: "\u626B\u63CF\u4E2D", value: status.scanning ? "\u662F" : "\u5426" })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { opacity: 0.65, marginTop: 8, fontSize: 13 }, children: [
          "\u6570\u636E\u76EE\u5F55\uFF1A",
          status.dataDir,
          status.libreOfficePath ? ` \uFF5C LibreOffice\uFF1A${status.libreOfficePath}` : " \uFF5C LibreOffice\uFF1A\u672A\u68C0\u6D4B\u5230\uFF08PPT \u591A\u56FE\u9875\u65E0\u6CD5\u751F\u6210\u9AD8\u4FDD\u771F\u6574\u9875\u622A\u56FE\uFF09",
          status.lastScanAt ? ` \uFF5C \u6700\u8FD1\u626B\u63CF ${new Date(status.lastScanAt).toLocaleString()}` : "",
          status.lastError ? ` \uFF5C \u6700\u8FD1\u9519\u8BEF\uFF1A${status.lastError}` : ""
        ] })
      ] });
    }
    function KbManager({ kbs, selectedKb, onSelect, onRefresh, onCreated, onRenamed, onDeleted, notify }) {
      const [newName, setNewName] = (0, import_react.useState)("");
      async function create() {
        try {
          const res = await post("/rag/kbs", { name: newName });
          setNewName("");
          onCreated();
          notify(`\u5DF2\u521B\u5EFA\u77E5\u8BC6\u5E93\u300C${res.kb.name}\u300D`, "ok");
        } catch (error) {
          notify(error.message, "err");
        }
      }
      async function rename(kb) {
        const name = prompt("\u65B0\u7684\u77E5\u8BC6\u5E93\u540D\u79F0\uFF1A", kb.name);
        if (!name || name.trim() === kb.name) return;
        try {
          await post("/rag/kbs/rename", { id: kb.id, name: name.trim() });
          onRenamed();
          notify("\u5DF2\u91CD\u547D\u540D", "ok");
        } catch (error) {
          notify(error.message, "err");
        }
      }
      async function remove(kb) {
        if (!confirm(`\u786E\u5B9A\u5220\u9664\u77E5\u8BC6\u5E93\u300C${kb.name}\u300D\uFF1F\u5176\u4E0B ${kb.documents} \u7BC7\u6587\u6863\u4E0E ${kb.chunks} \u4E2A\u5207\u7247\u5C06\u4E00\u5E76\u5220\u9664\u3002`)) return;
        try {
          await del(`/rag/kbs?id=${encodeURIComponent(kb.id)}`);
          onDeleted(kb.id);
          notify("\u5DF2\u5220\u9664\u77E5\u8BC6\u5E93", "ok");
        } catch (error) {
          notify(error.message, "err");
        }
      }
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "rag-card", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { children: "\u77E5\u8BC6\u5E93\u7BA1\u7406" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "rag-row", style: { marginBottom: 10 }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "input",
            {
              className: "rag-input",
              placeholder: "\u65B0\u77E5\u8BC6\u5E93\u540D\u79F0",
              value: newName,
              onChange: (e) => setNewName(e.target.value),
              onKeyDown: (e) => e.key === "Enter" && create(),
              style: { width: 220 }
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { className: "rag-btn", onClick: create, children: "\u521B\u5EFA\u77E5\u8BC6\u5E93" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { className: "rag-btn", onClick: onRefresh, children: "\u5237\u65B0" })
        ] }),
        kbs.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "rag-empty", children: "\u8FD8\u6CA1\u6709\u77E5\u8BC6\u5E93" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("table", { className: "rag-table", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { children: "\u540D\u79F0" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { children: "ID" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { children: "\u6587\u6863" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { children: "\u5207\u7247" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { children: "\u64CD\u4F5C" })
          ] }) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("tbody", { children: kbs.map((kb) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
            "tr",
            {
              style: { background: selectedKb === kb.id ? "var(--dsw-alias-bg-layer-1,#222)" : void 0, cursor: "pointer" },
              onClick: () => onSelect(kb.id),
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { children: [
                  kb.name,
                  selectedKb === kb.id ? " \u2713" : ""
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: { opacity: 0.6 }, children: kb.id }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { children: kb.documents }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { children: kb.chunks }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { className: "rag-btn", style: { marginRight: 6 }, onClick: (e) => {
                    e.stopPropagation();
                    rename(kb);
                  }, children: "\u91CD\u547D\u540D" }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { className: "rag-btn danger", onClick: (e) => {
                    e.stopPropagation();
                    remove(kb);
                  }, children: "\u5220\u9664" })
                ] })
              ]
            },
            kb.id
          )) })
        ] })
      ] });
    }
    function DocumentsBlock({ kbId, kbName, maxFileBytes, notify }) {
      const [docs, setDocs] = (0, import_react.useState)(null);
      const [uploading, setUploading] = (0, import_react.useState)(false);
      const [fileInputKey, setFileInputKey] = (0, import_react.useState)(0);
      async function refresh() {
        if (!kbId) return;
        setDocs(null);
        try {
          const res = await get(`/rag/documents?kb=${encodeURIComponent(kbId)}`);
          setDocs(res.documents);
        } catch (error) {
          setDocs([]);
          notify(error.message, "err");
        }
      }
      (0, import_react.useEffect)(() => {
        refresh();
      }, [kbId]);
      async function uploadFiles(files) {
        if (!kbId || files.length === 0) return;
        setUploading(true);
        let okCount = 0;
        const errors = [];
        for (const file of Array.from(files)) {
          try {
            if (maxFileBytes && file.size > maxFileBytes) {
              throw new Error(`\u6587\u4EF6\u5927\u5C0F ${formatBytes(file.size)}\uFF0C\u8D85\u8FC7\u5F53\u524D\u4E0A\u9650 ${formatBytes(maxFileBytes)}\uFF1B\u8BF7\u5728 RAG \u914D\u7F6E\u4E2D\u63D0\u9AD8\u5355\u6587\u4EF6\u4E0A\u9650`);
            }
            const ext = file.name.toLowerCase().split(".").pop();
            const isBinary = ["pdf", "docx", "ppt", "pptx"].includes(ext);
            const content = isBinary ? arrayBufferToBase64(await file.arrayBuffer()) : await file.text();
            const res = await post("/rag/upload", {
              kb: kbId,
              name: file.name,
              content,
              ...isBinary ? { encoding: "base64" } : {}
            });
            okCount++;
            notify(`\u300C${file.name}\u300D\u5165\u5E93\u5B8C\u6210\uFF0C${res.chunks} \u4E2A\u5207\u7247${res.warnings?.length ? `\uFF1B\u5904\u7406\u63D0\u793A\uFF1A${res.warnings.join("\uFF1B")}` : ""}`, res.warnings?.length ? "err" : "ok");
          } catch (error) {
            errors.push(`${file.name}: ${error.message}`);
          }
        }
        setUploading(false);
        setFileInputKey((k) => k + 1);
        await refresh();
        if (errors.length > 0) notify(errors.join("\uFF1B"), "err");
      }
      async function removeDoc(doc) {
        if (!confirm(`\u5220\u9664\u6587\u6863\u300C${doc.title}\u300D\uFF08${doc.chunks} \u4E2A\u5207\u7247\uFF09\uFF1F`)) return;
        try {
          await del(`/rag/documents?docId=${doc.id}`);
          notify("\u5DF2\u5220\u9664\u6587\u6863", "ok");
          refresh();
        } catch (error) {
          notify(error.message, "err");
        }
      }
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "rag-card", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("h3", { children: [
          "\u6587\u6863\uFF08",
          kbName || kbId || "\u672A\u9009\u62E9",
          "\uFF09"
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "rag-row", style: { marginBottom: 10 }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "input",
            {
              type: "file",
              multiple: true,
              accept: ".md,.markdown,.txt,.pdf,.docx,.ppt,.pptx",
              disabled: !kbId || uploading,
              onChange: (e) => uploadFiles(e.target.files)
            },
            fileInputKey
          ),
          uploading && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { opacity: 0.7 }, children: "\u4E0A\u4F20\u5E76\u7D22\u5F15\u4E2D\u2026" })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { opacity: 0.6, fontSize: 12, marginBottom: 8 }, children: [
          "\u652F\u6301 .md / .txt / .pdf / .docx / .ppt / .pptx\uFF1B\u6F14\u793A\u6587\u7A3F\u6309\u9875\u89E3\u6790\uFF0C\u8001\u5F0F PPT \u9700\u5B89\u88C5 LibreOffice\uFF1B\u5F53\u524D\u5355\u6587\u4EF6\u4E0A\u9650 ",
          formatBytes(maxFileBytes)
        ] }),
        !kbId ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "rag-empty", children: "\u8BF7\u5148\u5728\u4E0A\u65B9\u9009\u62E9\u4E00\u4E2A\u77E5\u8BC6\u5E93" }) : docs === null ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "rag-empty", children: "\u52A0\u8F7D\u4E2D\u2026" }) : docs.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "rag-empty", children: "\u8BE5\u77E5\u8BC6\u5E93\u8FD8\u6CA1\u6709\u6587\u6863" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("table", { className: "rag-table", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { children: "\u6587\u4EF6\u540D" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { children: "\u5207\u7247" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { children: "\u72B6\u6001" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { children: "\u66F4\u65B0\u65F6\u95F4" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { children: "\u64CD\u4F5C" })
          ] }) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("tbody", { children: docs.map((doc) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { children: doc.title }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { children: doc.chunks }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { children: [
              doc.status,
              doc.error ? `\uFF08${doc.error}\uFF09` : ""
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { children: new Date(doc.updated_at).toLocaleString() }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { className: "rag-btn danger", onClick: () => removeDoc(doc), children: "\u5220\u9664" }) })
          ] }, doc.id)) })
        ] })
      ] });
    }
    var CONFIG_FIELDS = [
      { key: "chunkSize", label: "\u5206\u5757\u5927\u5C0F\uFF08\u5B57\u7B26\uFF09", type: "number", step: 50, min: 100, max: 2e3, hint: "\u6587\u6863\u5207\u6210\u591A\u957F\u7684\u5757" },
      { key: "chunkOverlap", label: "\u5206\u5757\u91CD\u53E0\uFF08\u5B57\u7B26\uFF09", type: "number", step: 10, min: 0, max: 500, hint: "\u76F8\u90BB\u5757\u4E4B\u95F4\u7684\u91CD\u53E0\uFF0C\u907F\u514D\u8BED\u4E49\u65AD\u88C2" },
      { key: "topK", label: "\u68C0\u7D22\u8FD4\u56DE\u6761\u6570", type: "number", step: 1, min: 1, max: 10, hint: "knowledge_search \u9ED8\u8BA4\u8FD4\u56DE\u51E0\u6761" },
      { key: "minScore", label: "\u76F8\u5173\u5EA6\u9608\u503C", type: "number", step: 0.05, min: 0, max: 1, hint: "\u4F4E\u4E8E\u8BE5\u5206\u6570\u4E0D\u8FD4\u56DE" },
      { key: "rrfK", label: "RRF \u878D\u5408\u7CFB\u6570", type: "number", step: 10, min: 1, max: 100, hint: "\u6DF7\u5408\u68C0\u7D22\u6392\u540D\u5E73\u6ED1\u53C2\u6570 k\uFF08\u9ED8\u8BA4 60\uFF09" },
      { key: "candidateK", label: "\u53EC\u56DE\u6C60\u5927\u5C0F", type: "number", step: 5, min: 5, max: 200, hint: "\u6BCF\u8DEF\uFF08\u5411\u91CF/\u5173\u952E\u8BCD\uFF09\u53EC\u56DE\u5019\u9009\u6761\u6570" },
      { key: "minChunkChars", label: "\u6700\u5C0F\u5757\u5B57\u7B26", type: "number", step: 10, min: 10, max: 200, hint: "\u5C0F\u4E8E\u8BE5\u957F\u5EA6\u7684\u788E\u7247\u4E0D\u7D22\u5F15" },
      { key: "timeoutMs", label: "\u5DE5\u5177\u8D85\u65F6\uFF08\u6BEB\u79D2\uFF09", type: "number", step: 1e4, min: 1e3, max: 6e5, hint: "knowledge_search / knowledge_ingest \u8C03\u7528\u8D85\u65F6" },
      { key: "bm25K1", label: "BM25 k1", type: "number", step: 0.1, min: 0.1, max: 3, hint: "\u8BCD\u9891\u9971\u548C\u53C2\u6570\uFF08\u9ED8\u8BA4 1.5\uFF09" },
      { key: "bm25B", label: "BM25 b", type: "number", step: 0.05, min: 0, max: 1, hint: "\u6587\u6863\u957F\u5EA6\u5F52\u4E00\u5316\uFF08\u9ED8\u8BA4 0.75\uFF09" },
      { key: "scanIntervalMs", label: "\u626B\u63CF\u95F4\u9694\uFF08\u6BEB\u79D2\uFF09", type: "number", step: 5e3, min: 5e3, hint: "\u77E5\u8BC6\u5E93\u76EE\u5F55\u81EA\u52A8\u626B\u63CF\u5468\u671F" },
      { key: "maxFileBytes", label: "\u5355\u6587\u4EF6\u4E0A\u9650\uFF08\u5B57\u8282\uFF09", type: "number", step: 1048576, min: 1024, max: 67108864, hint: "PPT/PPTX \u5EFA\u8BAE 32MB\uFF1B\u4FEE\u6539\u540E\u91CD\u65B0\u4E0A\u4F20" }
    ];
    function ConfigBlock({ scope }) {
      const [snapshot, setSnapshot] = (0, import_react.useState)(() => scope.getSnapshot());
      const [saving, setSaving] = (0, import_react.useState)(false);
      const [savedMsg, setSavedMsg] = (0, import_react.useState)("");
      (0, import_react.useEffect)(() => scope.subscribe(() => setSnapshot(scope.getSnapshot())), [scope]);
      const value = snapshot.value ?? {};
      const writable = snapshot.status === "ready" && snapshot.writable;
      async function save() {
        if (!writable) return;
        setSaving(true);
        try {
          await Promise.all(CONFIG_FIELDS.map((f) => scope.set(f.key, Number(value[f.key]))));
          setSavedMsg("\u914D\u7F6E\u5DF2\u4FDD\u5B58");
          setTimeout(() => setSavedMsg(""), 2e3);
        } catch (error) {
          setSavedMsg(`\u4FDD\u5B58\u5931\u8D25\uFF1A${error.message}`);
        } finally {
          setSaving(false);
        }
      }
      async function toggleHybrid(checked) {
        try {
          await scope.set("hybrid", checked);
          setSavedMsg(checked ? "\u5DF2\u5F00\u542F\u6DF7\u5408\u68C0\u7D22\uFF08\u5411\u91CF + \u5173\u952E\u8BCD\uFF09" : "\u5DF2\u5173\u95ED\u6DF7\u5408\u68C0\u7D22\uFF08\u4EC5\u5411\u91CF\uFF09");
          setTimeout(() => setSavedMsg(""), 2500);
        } catch (error) {
          setSavedMsg(`\u4FDD\u5B58\u5931\u8D25\uFF1A${error.message}`);
        }
      }
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "rag-card", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { children: "RAG \u914D\u7F6E" }),
        snapshot.status === "unavailable" ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "rag-empty", children: "\u8BBE\u7F6E\u670D\u52A1\u4E0D\u53EF\u7528\uFF08\u8FDC\u7A0B\u6D4F\u89C8\u5668\u6682\u4E0D\u652F\u6301\u4FEE\u6539\u914D\u7F6E\uFF09" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(240px,1fr))", gap: 12 }, children: CONFIG_FIELDS.map((f) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "rag-label", children: [
            f.label,
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              "input",
              {
                className: "rag-input",
                type: f.type,
                step: f.step,
                min: f.min,
                max: f.max,
                value: Number.isFinite(Number(value[f.key])) ? Number(value[f.key]) : "",
                disabled: !writable,
                onChange: (e) => {
                  const next = Number(e.target.value);
                  if (!Number.isFinite(next)) return;
                  scope.set(f.key, next).catch(() => {
                  });
                }
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("small", { children: f.hint })
          ] }, f.key)) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { className: "rag-row", style: { marginTop: 12, gap: 8, cursor: "pointer" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              "input",
              {
                type: "checkbox",
                checked: Boolean(value.hybrid),
                disabled: !writable,
                onChange: (e) => toggleHybrid(e.target.checked)
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "\u6DF7\u5408\u68C0\u7D22\uFF08\u5411\u91CF + BM25 \u5173\u952E\u8BCD\uFF0CRRF \u878D\u5408\uFF09" })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "rag-row", style: { marginTop: 12 }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { className: "rag-btn", onClick: save, disabled: !writable || saving, children: saving ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u914D\u7F6E" }),
            savedMsg && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: `rag-msg ${savedMsg.startsWith("\u4FDD\u5B58\u5931\u8D25") ? "err" : "ok"}`, children: savedMsg })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { opacity: 0.6, marginTop: 8, fontSize: 12 }, children: "\u6539\u52A8\u5B9E\u65F6\u5199\u5165 ~/.dsh/settings.yaml \u7684 rag: \u6BB5\uFF1B\u5206\u5757\u5927\u5C0F\u7B49\u6539\u52A8\u5BF9\u4E4B\u540E\u5165\u5E93\u7684\u6587\u6863\u751F\u6548\u3002" })
        ] })
      ] });
    }
    function RagSection({ scope }) {
      const [status, setStatus] = (0, import_react.useState)(null);
      const [kbs, setKbs] = (0, import_react.useState)([]);
      const [selectedKb, setSelectedKb] = (0, import_react.useState)(null);
      const [message, setMessage] = (0, import_react.useState)(null);
      const notify = (text, kind = "err") => {
        setMessage({ text, kind });
        if (kind === "ok") setTimeout(() => setMessage(null), 3e3);
      };
      const refreshAll = (0, import_react.useMemo)(() => async () => {
        try {
          const [statusRes, kbsRes] = await Promise.all([get("/rag/status"), get("/rag/kbs")]);
          setStatus(statusRes);
          setKbs(kbsRes.kbs);
          setSelectedKb((prev) => {
            if (prev && kbsRes.kbs.some((kb) => kb.id === prev)) return prev;
            return kbsRes.kbs[0]?.id ?? null;
          });
        } catch (error) {
          notify(error.message);
        }
      }, []);
      (0, import_react.useEffect)(() => {
        refreshAll();
        const timer = setInterval(refreshAll, 15e3);
        return () => clearInterval(timer);
      }, [refreshAll]);
      const selectedName = kbs.find((kb) => kb.id === selectedKb)?.name ?? selectedKb;
      return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "rag-panel", children: [
        message && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: `rag-msg ${message.kind}`, children: message.text }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(StatusBlock, { status }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          KbManager,
          {
            kbs,
            selectedKb,
            onSelect: setSelectedKb,
            onRefresh: refreshAll,
            onCreated: refreshAll,
            onRenamed: refreshAll,
            onDeleted: (id) => {
              refreshAll();
              if (selectedKb === id) setSelectedKb(null);
            },
            notify
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(DocumentsBlock, { kbId: selectedKb, kbName: selectedName, maxFileBytes: status?.maxFileBytes, notify }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ConfigBlock, { scope })
      ] });
    }
    function formatBytes(bytes) {
      if (!Number.isFinite(Number(bytes)) || Number(bytes) <= 0) return "\u672A\u77E5";
      const mb = Number(bytes) / 1024 / 1024;
      return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
    }
    var inject = ["slots", "connection", "settingsScope"];
    function apply(ctx) {
      const scope = ctx.settingsScope.bind({ namespace: "rag" });
      ctx.slots.inject("settings.section", () => ctx.slots.register({
        name: "settings.section",
        id: "rag",
        order: 90,
        label: "\u77E5\u8BC6\u5E93 (RAG)"
      }, () => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(RagSection, { scope })));
    }
    return module.exports;
  }
});
