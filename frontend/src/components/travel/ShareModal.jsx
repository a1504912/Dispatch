import { useEffect, useState } from "react";
import { createShare, deleteShare, listShares, updateShare } from "../../api/travel";
import { Modal, btnPrimary, errMsg } from "./ui";

// 分享這趟旅程：產生連結給同行的人，對方不用登入，只看得到這一趟（沒有記帳、預算；清單各自一份）
export default function ShareModal({ trip, onClose }) {
  const [rows, setRows] = useState(null);
  const [name, setName] = useState("");
  const [canEdit, setCanEdit] = useState(true);
  const [copied, setCopied] = useState(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    listShares(trip.id).then(setRows).catch((e) => setErr(errMsg(e)));
  }, [trip.id]);

  const origin = window.location.origin;
  const localOnly = /localhost|127\.0\.0\.1|192\.168\.|\/\/10\.|:5173/.test(origin);
  const linkOf = (s) => `${origin}/share/trip/${s.token}`;

  async function add() {
    try {
      const s = await createShare(trip.id, { name: name.trim(), can_edit: canEdit });
      setRows((r) => [...(r || []), s]);
      setName("");
      copy(s);
    } catch (e) {
      setErr(errMsg(e));
    }
  }
  async function copy(s) {
    const url = linkOf(s);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt("複製這個連結：", url);
    }
    setCopied(s.id);
    setTimeout(() => setCopied(null), 2000);
  }
  async function toggle(s) {
    const n = await updateShare(s.id, { name: s.name, can_edit: !s.can_edit });
    setRows((r) => r.map((x) => (x.id === s.id ? n : x)));
  }
  async function revoke(s) {
    if (!window.confirm(`收回${s.name ? `給「${s.name}」` : "這個"}的連結？\n收回後那個網址就打不開了，對方自己的清單也會一起刪掉。`)) return;
    await deleteShare(s.id);
    setRows((r) => r.filter((x) => x.id !== s.id));
  }

  return (
    <Modal title="🔗 分享這趟旅程" onClose={onClose}>
      <div className="space-y-3 text-sm">
        <div className="rounded-xl bg-indigo-50/70 px-3 py-2 text-xs leading-relaxed text-indigo-900">
          拿到連結的人<b>不用登入</b>，只看得到「{trip.name}」的行程、景點、住宿、文件，可以一起改。
          <br />
          看不到你的記帳、預算和其他頁面；「清單」是各自一份，對方的不會混進你的。
        </div>
        {localOnly && (
          <p className="rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-700">⚠ 你現在是用內網／本機網址開的，產生的連結外面打不開。請用平常從外面連的網址（例如 ts.net）打開這頁再分享。</p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="給誰？（例：亮）" className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-400 focus:bg-white" />
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <input type="checkbox" checked={canEdit} onChange={(e) => setCanEdit(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
            可以編輯
          </label>
          <button onClick={add} className={btnPrimary}>產生連結</button>
        </div>
        {err && <p className="text-xs text-rose-500">{err}</p>}

        <div className="space-y-2">
          {rows == null ? (
            <p className="py-3 text-center text-xs text-slate-400">載入中…</p>
          ) : rows.length === 0 ? (
            <p className="py-3 text-center text-xs text-slate-400">還沒有分享出去的連結</p>
          ) : (
            rows.map((s) => (
              <div key={s.id} className="rounded-xl border border-slate-200 p-2.5">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-semibold text-slate-800">{s.name || "（沒取名）"}</span>
                  <button onClick={() => toggle(s)} className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${s.can_edit ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`} title="點一下切換">
                    {s.can_edit ? "可編輯" : "只能看"}
                  </button>
                  <button onClick={() => revoke(s)} className="rounded-md px-1.5 text-xs text-slate-300 hover:bg-rose-50 hover:text-rose-500">收回</button>
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <input readOnly value={linkOf(s)} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 rounded-lg bg-slate-50 px-2 py-1 text-[11px] text-slate-500" />
                  <button onClick={() => copy(s)} className="shrink-0 rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-bold text-white">{copied === s.id ? "已複製 ✓" : "複製"}</button>
                </div>
                <p className="mt-1 text-[10px] text-slate-400">{s.last_seen ? `最近打開：${new Date(s.last_seen).toLocaleString("zh-TW", { hour12: false })}` : "對方還沒打開過"}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}
