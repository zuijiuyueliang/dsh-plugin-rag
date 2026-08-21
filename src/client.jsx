// RAG 插件 Web UI（客户端模块）：注册到「设置 → 知识库 (RAG)」。
// 功能：知识库 建/删/重命名/状态统计、文档上传/删除、RAG 配置编辑。
import { useEffect, useMemo, useState } from "react";

// ── 宿主 API（与 lib/routes.js 对应）─────────────────────
async function api(path, options) {
  const res = await fetch(path, options);
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* 非 JSON 响应 */
  }
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

const get = (path) => api(path);
const post = (path, body) => api(path, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body)
});
const del = (path) => api(path, { method: "DELETE" });

/** ArrayBuffer → base64（分块，避免大文件栈溢出） */
function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

// ── 样式（注入一次）──────────────────────────────────────
const CSS = `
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

// ── 子组件 ───────────────────────────────────────────────

function StatCard({ label, value }) {
  return (
    <div className="rag-stat">
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

function StatusBlock({ status }) {
  if (!status) return null;
  return (
    <div className="rag-card">
      <h3>知识库状态</h3>
      <div className="rag-row">
        <StatCard label="文档数" value={status.files} />
        <StatCard label="切片数" value={status.chunks} />
        <StatCard label="知识库" value={status.kbs?.length ?? 0} />
        <StatCard label="模型" value={status.modelReady ? "就绪" : "未加载"} />
        <StatCard label="PPT 渲染" value={status.libreOfficeAvailable ? "LibreOffice" : "未检测"} />
        <StatCard label="扫描中" value={status.scanning ? "是" : "否"} />
      </div>
      <div style={{ opacity: 0.65, marginTop: 8, fontSize: 13 }}>
        数据目录：{status.dataDir}
        {status.libreOfficePath ? ` ｜ LibreOffice：${status.libreOfficePath}` : " ｜ LibreOffice：未检测到（PPT 多图页无法生成高保真整页截图）"}
        {status.lastScanAt ? ` ｜ 最近扫描 ${new Date(status.lastScanAt).toLocaleString()}` : ""}
        {status.lastError ? ` ｜ 最近错误：${status.lastError}` : ""}
      </div>
    </div>
  );
}

function KbManager({ kbs, selectedKb, onSelect, onRefresh, onCreated, onRenamed, onDeleted, notify }) {
  const [newName, setNewName] = useState("");

  async function create() {
    try {
      const res = await post("/rag/kbs", { name: newName });
      setNewName("");
      onCreated();
      notify(`已创建知识库「${res.kb.name}」`, "ok");
    } catch (error) {
      notify(error.message, "err");
    }
  }

  async function rename(kb) {
    const name = prompt("新的知识库名称：", kb.name);
    if (!name || name.trim() === kb.name) return;
    try {
      await post("/rag/kbs/rename", { id: kb.id, name: name.trim() });
      onRenamed();
      notify("已重命名", "ok");
    } catch (error) {
      notify(error.message, "err");
    }
  }

  async function remove(kb) {
    if (!confirm(`确定删除知识库「${kb.name}」？其下 ${kb.documents} 篇文档与 ${kb.chunks} 个切片将一并删除。`)) return;
    try {
      await del(`/rag/kbs?id=${encodeURIComponent(kb.id)}`);
      onDeleted(kb.id);
      notify("已删除知识库", "ok");
    } catch (error) {
      notify(error.message, "err");
    }
  }

  return (
    <div className="rag-card">
      <h3>知识库管理</h3>
      <div className="rag-row" style={{ marginBottom: 10 }}>
        <input
          className="rag-input"
          placeholder="新知识库名称"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && create()}
          style={{ width: 220 }}
        />
        <button className="rag-btn" onClick={create}>创建知识库</button>
        <button className="rag-btn" onClick={onRefresh}>刷新</button>
      </div>
      {kbs.length === 0 ? (
        <div className="rag-empty">还没有知识库</div>
      ) : (
        <table className="rag-table">
          <thead>
            <tr><th>名称</th><th>ID</th><th>文档</th><th>切片</th><th>操作</th></tr>
          </thead>
          <tbody>
            {kbs.map((kb) => (
              <tr
                key={kb.id}
                style={{ background: selectedKb === kb.id ? "var(--dsw-alias-bg-layer-1,#222)" : undefined, cursor: "pointer" }}
                onClick={() => onSelect(kb.id)}
              >
                <td>{kb.name}{selectedKb === kb.id ? " ✓" : ""}</td>
                <td style={{ opacity: 0.6 }}>{kb.id}</td>
                <td>{kb.documents}</td>
                <td>{kb.chunks}</td>
                <td>
                  <button className="rag-btn" style={{ marginRight: 6 }} onClick={(e) => { e.stopPropagation(); rename(kb); }}>重命名</button>
                  <button className="rag-btn danger" onClick={(e) => { e.stopPropagation(); remove(kb); }}>删除</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function DocumentsBlock({ kbId, kbName, maxFileBytes, notify }) {
  const [docs, setDocs] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [fileInputKey, setFileInputKey] = useState(0);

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

  useEffect(() => {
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
          throw new Error(`文件大小 ${formatBytes(file.size)}，超过当前上限 ${formatBytes(maxFileBytes)}；请在 RAG 配置中提高单文件上限`);
        }
        const ext = file.name.toLowerCase().split(".").pop();
        const isBinary = ["pdf", "docx", "ppt", "pptx"].includes(ext);
        const content = isBinary ? arrayBufferToBase64(await file.arrayBuffer()) : await file.text();
        const res = await post("/rag/upload", {
          kb: kbId,
          name: file.name,
          content,
          ...(isBinary ? { encoding: "base64" } : {})
        });
        okCount++;
        notify(`「${file.name}」入库完成，${res.chunks} 个切片${res.warnings?.length ? `；处理提示：${res.warnings.join("；")}` : ""}`, res.warnings?.length ? "err" : "ok");
      } catch (error) {
        errors.push(`${file.name}: ${error.message}`);
      }
    }
    setUploading(false);
    setFileInputKey((k) => k + 1);
    await refresh();
    if (errors.length > 0) notify(errors.join("；"), "err");
  }

  async function removeDoc(doc) {
    if (!confirm(`删除文档「${doc.title}」（${doc.chunks} 个切片）？`)) return;
    try {
      await del(`/rag/documents?docId=${doc.id}`);
      notify("已删除文档", "ok");
      refresh();
    } catch (error) {
      notify(error.message, "err");
    }
  }

  return (
    <div className="rag-card">
      <h3>文档（{kbName || kbId || "未选择"}）</h3>
      <div className="rag-row" style={{ marginBottom: 10 }}>
        <input
          key={fileInputKey}
          type="file"
          multiple
          accept=".md,.markdown,.txt,.pdf,.docx,.ppt,.pptx"
          disabled={!kbId || uploading}
          onChange={(e) => uploadFiles(e.target.files)}
        />
        {uploading && <span style={{ opacity: 0.7 }}>上传并索引中…</span>}
      </div>
      <div style={{ opacity: 0.6, fontSize: 12, marginBottom: 8 }}>支持 .md / .txt / .pdf / .docx / .ppt / .pptx；演示文稿按页解析，老式 PPT 需安装 LibreOffice；当前单文件上限 {formatBytes(maxFileBytes)}</div>
      {!kbId ? (
        <div className="rag-empty">请先在上方选择一个知识库</div>
      ) : docs === null ? (
        <div className="rag-empty">加载中…</div>
      ) : docs.length === 0 ? (
        <div className="rag-empty">该知识库还没有文档</div>
      ) : (
        <table className="rag-table">
          <thead>
            <tr><th>文件名</th><th>切片</th><th>状态</th><th>更新时间</th><th>操作</th></tr>
          </thead>
          <tbody>
            {docs.map((doc) => (
              <tr key={doc.id}>
                <td>{doc.title}</td>
                <td>{doc.chunks}</td>
                <td>{doc.status}{doc.error ? `（${doc.error}）` : ""}</td>
                <td>{new Date(doc.updated_at).toLocaleString()}</td>
                <td><button className="rag-btn danger" onClick={() => removeDoc(doc)}>删除</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

const CONFIG_FIELDS = [
  { key: "chunkSize", label: "分块大小（字符）", type: "number", step: 50, min: 100, max: 2000, hint: "文档切成多长的块" },
  { key: "chunkOverlap", label: "分块重叠（字符）", type: "number", step: 10, min: 0, max: 500, hint: "相邻块之间的重叠，避免语义断裂" },
  { key: "topK", label: "检索返回条数", type: "number", step: 1, min: 1, max: 10, hint: "knowledge_search 默认返回几条" },
  { key: "minScore", label: "相关度阈值", type: "number", step: 0.05, min: 0, max: 1, hint: "低于该分数不返回" },
  { key: "rrfK", label: "RRF 融合系数", type: "number", step: 10, min: 1, max: 100, hint: "混合检索排名平滑参数 k（默认 60）" },
  { key: "candidateK", label: "召回池大小", type: "number", step: 5, min: 5, max: 200, hint: "每路（向量/关键词）召回候选条数" },
  { key: "minChunkChars", label: "最小块字符", type: "number", step: 10, min: 10, max: 200, hint: "小于该长度的碎片不索引" },
  { key: "timeoutMs", label: "工具超时（毫秒）", type: "number", step: 10000, min: 1000, max: 600000, hint: "knowledge_search / knowledge_ingest 调用超时" },
  { key: "bm25K1", label: "BM25 k1", type: "number", step: 0.1, min: 0.1, max: 3, hint: "词频饱和参数（默认 1.5）" },
  { key: "bm25B", label: "BM25 b", type: "number", step: 0.05, min: 0, max: 1, hint: "文档长度归一化（默认 0.75）" },
  { key: "scanIntervalMs", label: "扫描间隔（毫秒）", type: "number", step: 5000, min: 5000, hint: "知识库目录自动扫描周期" },
  { key: "maxFileBytes", label: "单文件上限（字节）", type: "number", step: 1048576, min: 1024, max: 67108864, hint: "PPT/PPTX 建议 32MB；修改后重新上传" }
];

function ConfigBlock({ scope }) {
  const [snapshot, setSnapshot] = useState(() => scope.getSnapshot());
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");

  useEffect(() => scope.subscribe(() => setSnapshot(scope.getSnapshot())), [scope]);

  const value = snapshot.value ?? {};
  const writable = snapshot.status === "ready" && snapshot.writable;

  async function save() {
    if (!writable) return;
    setSaving(true);
    try {
      await Promise.all(CONFIG_FIELDS.map((f) => scope.set(f.key, Number(value[f.key]))));
      setSavedMsg("配置已保存");
      setTimeout(() => setSavedMsg(""), 2000);
    } catch (error) {
      setSavedMsg(`保存失败：${error.message}`);
    } finally {
      setSaving(false);
    }
  }

  async function toggleHybrid(checked) {
    try {
      await scope.set("hybrid", checked);
      setSavedMsg(checked ? "已开启混合检索（向量 + 关键词）" : "已关闭混合检索（仅向量）");
      setTimeout(() => setSavedMsg(""), 2500);
    } catch (error) {
      setSavedMsg(`保存失败：${error.message}`);
    }
  }

  return (
    <div className="rag-card">
      <h3>RAG 配置</h3>
      {snapshot.status === "unavailable" ? (
        <div className="rag-empty">设置服务不可用（远程浏览器暂不支持修改配置）</div>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(240px,1fr))", gap: 12 }}>
            {CONFIG_FIELDS.map((f) => (
              <label className="rag-label" key={f.key}>
                {f.label}
                <input
                  className="rag-input"
                  type={f.type}
                  step={f.step}
                  min={f.min}
                  max={f.max}
                  value={Number.isFinite(Number(value[f.key])) ? Number(value[f.key]) : ""}
                  disabled={!writable}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (!Number.isFinite(next)) return;
                    scope.set(f.key, next).catch(() => {});
                  }}
                />
                <small>{f.hint}</small>
              </label>
            ))}
          </div>
          <label className="rag-row" style={{ marginTop: 12, gap: 8, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={Boolean(value.hybrid)}
              disabled={!writable}
              onChange={(e) => toggleHybrid(e.target.checked)}
            />
            <span>混合检索（向量 + BM25 关键词，RRF 融合）</span>
          </label>
          <div className="rag-row" style={{ marginTop: 12 }}>
            <button className="rag-btn" onClick={save} disabled={!writable || saving}>
              {saving ? "保存中…" : "保存配置"}
            </button>
            {savedMsg && <span className={`rag-msg ${savedMsg.startsWith("保存失败") ? "err" : "ok"}`}>{savedMsg}</span>}
          </div>
          <div style={{ opacity: 0.6, marginTop: 8, fontSize: 12 }}>
            改动实时写入 ~/.dsh/settings.yaml 的 rag: 段；分块大小等改动对之后入库的文档生效。
          </div>
        </>
      )}
    </div>
  );
}

// ── 主面板 ───────────────────────────────────────────────

function RagSection({ scope }) {
  const [status, setStatus] = useState(null);
  const [kbs, setKbs] = useState([]);
  const [selectedKb, setSelectedKb] = useState(null);
  const [message, setMessage] = useState(null);

  const notify = (text, kind = "err") => {
    setMessage({ text, kind });
    if (kind === "ok") setTimeout(() => setMessage(null), 3000);
  };

  const refreshAll = useMemo(() => async () => {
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

  useEffect(() => {
    refreshAll();
    const timer = setInterval(refreshAll, 15000);
    return () => clearInterval(timer);
  }, [refreshAll]);

  const selectedName = kbs.find((kb) => kb.id === selectedKb)?.name ?? selectedKb;

  return (
    <div className="rag-panel">
      {message && <div className={`rag-msg ${message.kind}`}>{message.text}</div>}
      <StatusBlock status={status} />
      <KbManager
        kbs={kbs}
        selectedKb={selectedKb}
        onSelect={setSelectedKb}
        onRefresh={refreshAll}
        onCreated={refreshAll}
        onRenamed={refreshAll}
        onDeleted={(id) => {
          refreshAll();
          if (selectedKb === id) setSelectedKb(null);
        }}
        notify={notify}
      />
      <DocumentsBlock kbId={selectedKb} kbName={selectedName} maxFileBytes={status?.maxFileBytes} notify={notify} />
      <ConfigBlock scope={scope} />
    </div>
  );
}

function formatBytes(bytes) {
  if (!Number.isFinite(Number(bytes)) || Number(bytes) <= 0) return "未知";
  const mb = Number(bytes) / 1024 / 1024;
  return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
}

// ── 客户端模块契约（供 DSH 的 __ModuleLoader__ 加载）──────
export const inject = ["slots", "connection", "settingsScope"];

export function apply(ctx) {
  const scope = ctx.settingsScope.bind({ namespace: "rag" });
  ctx.slots.inject("settings.section", () => ctx.slots.register({
    name: "settings.section",
    id: "rag",
    order: 90,
    label: "知识库 (RAG)"
  }, () => <RagSection scope={scope} />));
}
