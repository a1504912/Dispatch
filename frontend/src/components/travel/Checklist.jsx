import { useState } from "react";
import { aiChecklist, applyTemplate, createCheck, deleteCheck, getTrip, resetChecks, updateCheck } from "../../api/travel";
import { AIBusy, Empty, Modal, ProviderPicker, btnGhost, btnPrimary, btnSoft, card, errMsg, field, useAIJob, useProvider, useGuest } from "./ui";

const ORDER = ["證件", "金錢", "電子", "衣物", "盥洗", "藥品", "出發前", "其他"];
const ICON = { 證件: "🛂", 金錢: "💵", 電子: "🔌", 衣物: "👕", 盥洗: "🪥", 藥品: "💊", 出發前: "📋", 其他: "📦" };

function AIModal({ trip, onClose, onDone }) {
  const [provider, setProvider] = useProvider();
  const [prompt, setPrompt] = useState("");
  const ai = useAIJob();
  async function go() {
    const r = await ai.run(aiChecklist(trip.id, { provider, prompt }));
    if (r) onDone(r.added);
  }
  return (
    <Modal
      title="✨ AI 補行前清單"
      onClose={ai.busy ? () => {} : onClose}
      footer={
        <>
          <div className="flex-1" />
          <button onClick={onClose} disabled={ai.busy} className={btnGhost}>取消</button>
          <button onClick={go} disabled={ai.busy} className={btnPrimary}>{ai.busy ? "想中…" : "補清單"}</button>
        </>
      }
    >
      <p className="text-sm text-slate-600">AI 會依{trip.destination || "目的地"}的季節、插座、貨幣、入境規定、交通卡…補上還沒列的東西（不會重複）。</p>
      <ProviderPicker value={provider} onChange={setProvider} />
      <textarea rows={2} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="補充（選填）：例：有帶小孩、要去海邊、會去高級餐廳" className={field} />
      {ai.busy && <AIBusy elapsed={ai.elapsed} />}
      {ai.error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600">{ai.error}</p>}
    </Modal>
  );
}

function Section({ name, items, onChange, tripId }) {
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(null);
  const done = items.filter((c) => c.done).length;
  async function run(p) {
    try {
      onChange(await p);
    } catch (e) {
      window.alert(errMsg(e));
    }
  }
  async function add() {
    if (!text.trim()) return;
    await run(createCheck(tripId, { title: text, section: name }));
    setText("");
  }
  return (
    <div className={card}>
      <div className="mb-1.5 flex items-center justify-between">
        <p className="font-black text-slate-700">{ICON[name] || "📦"} {name}</p>
        <span className={`text-xs font-semibold ${done === items.length && items.length ? "text-emerald-600" : "text-slate-400"}`}>{done}/{items.length}</span>
      </div>
      <div className="space-y-0.5">
        {items.map((c) => (
          <div key={c.id} className="group flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-slate-50">
            <input type="checkbox" checked={c.done} onChange={(e) => run(updateCheck(c.id, { title: c.title, section: c.section, done: e.target.checked }))} className="h-4 w-4 shrink-0 accent-emerald-500" />
            {editing === c.id ? (
              <input
                autoFocus
                defaultValue={c.title}
                onBlur={(e) => { setEditing(null); if (e.target.value.trim() && e.target.value !== c.title) run(updateCheck(c.id, { title: e.target.value, section: c.section })); }}
                onKeyDown={(e) => e.key === "Enter" && e.target.blur()}
                className="min-w-0 flex-1 rounded border border-indigo-300 px-1.5 py-0.5 text-sm outline-none"
              />
            ) : (
              <span onDoubleClick={() => setEditing(c.id)} className={`min-w-0 flex-1 text-sm ${c.done ? "text-slate-400 line-through" : "text-slate-700"}`}>{c.title}</span>
            )}
            <button onClick={() => setEditing(c.id)} className="shrink-0 px-1 text-xs text-slate-300 hover:text-slate-600 sm:opacity-0 sm:group-hover:opacity-100">✎</button>
            <button onClick={() => run(deleteCheck(c.id))} className="shrink-0 px-1 text-xs text-slate-300 hover:text-rose-500 sm:opacity-0 sm:group-hover:opacity-100">✕</button>
          </div>
        ))}
      </div>
      <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="＋ 新增（Enter；用逗號一次加好幾項）" className="mt-1.5 w-full rounded-lg border border-dashed border-slate-200 bg-transparent px-2 py-1 text-sm outline-none focus:border-indigo-300" />
    </div>
  );
}

export default function Checklist({ trip, onChange }) {
  const guest = useGuest();
  const [aiOpen, setAiOpen] = useState(false);
  const [onlyUndone, setOnlyUndone] = useState(false);
  const [newSec, setNewSec] = useState("");
  const [extraSecs, setExtraSecs] = useState([]);
  const [msg, setMsg] = useState("");
  const s = trip.summary;
  const secs = [...new Set([...ORDER.filter((x) => trip.checks.some((c) => c.section === x)), ...trip.checks.map((c) => c.section), ...extraSecs])];
  const list = (sec) => trip.checks.filter((c) => c.section === sec && (!onlyUndone || !c.done));
  const pct = s.checks_total ? Math.round((s.checks_done / s.checks_total) * 100) : 0;
  async function run(p) {
    try {
      onChange(await p);
    } catch (e) {
      window.alert(errMsg(e));
    }
  }
  return (
    <div className="space-y-3">
      <div className={`${card} space-y-2`}>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-black text-slate-700">行前準備 {s.checks_done}/{s.checks_total}</p>
          <div className="flex-1" />
          {!guest && <button onClick={() => setAiOpen(true)} className="rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:brightness-110">✨ AI 補清單</button>}
          <button onClick={() => run(applyTemplate(trip.id, "overseas"))} className={`${btnSoft} px-3 py-1.5 text-xs`}>＋ 出國範本</button>
          <button onClick={() => run(applyTemplate(trip.id, "domestic"))} className={`${btnSoft} px-3 py-1.5 text-xs`}>＋ 國內範本</button>
        </div>
        {s.checks_total > 0 && (
          <>
            <div className="h-2.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-500 transition-all" style={{ width: `${pct}%` }} /></div>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={onlyUndone} onChange={(e) => setOnlyUndone(e.target.checked)} className="h-3.5 w-3.5 accent-indigo-600" />只看還沒準備的</label>
              {s.checks_done > 0 && <button onClick={() => window.confirm("全部取消勾選？（下次出遊重複用）") && run(resetChecks(trip.id))} className="text-slate-400 hover:text-slate-600">全部取消勾選</button>}
              {pct === 100 && <span className="font-bold text-emerald-600">都準備好了，出發吧！🎉</span>}
            </div>
          </>
        )}
        {msg && <p className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs text-emerald-700">{msg}</p>}
      </div>
      {trip.checks.length === 0 && extraSecs.length === 0 ? (
        <Empty icon="✅" title="還沒有行前清單">按上面的「出國範本」一鍵帶入常用清單（護照、轉接頭、網卡…）{guest ? "。" : "，或請 AI 依目的地補齊。"}</Empty>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {secs.map((sec) => (list(sec).length > 0 || !onlyUndone ? <Section key={sec} name={sec} items={list(sec)} onChange={onChange} tripId={trip.id} /> : null))}
        </div>
      )}
      <div className="flex gap-2">
        <input value={newSec} onChange={(e) => setNewSec(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && newSec.trim()) { setExtraSecs([...extraSecs, newSec.trim()]); setNewSec(""); } }} placeholder="＋ 新增分組（例：送禮清單、伴手禮）" className={`${field} max-w-xs`} />
      </div>
      {aiOpen && (
        <AIModal
          trip={trip}
          onClose={() => setAiOpen(false)}
          onDone={async (added) => {
            setAiOpen(false);
            setMsg(added ? `AI 幫你補了 ${added} 項` : "清單已經很完整了，AI 沒有要補的");
            onChange(await getTrip(trip.id));
          }}
        />
      )}
    </div>
  );
}
