import { useEffect, useMemo, useState } from "react";
import { listEventsBrief } from "../api/events";
import { listCategories } from "../api/categories";
import { travelEventMap } from "../api/travel";
import { useNavigate } from "react-router-dom";
import { isTravelEvent, tripRange } from "../trips";

const money = (n) => (n < 0 ? "-$" : "$") + Math.abs(Math.round(n)).toLocaleString("en-US");
const md = (s) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
const COLORS = ["#6366f1", "#f59e0b", "#10b981", "#ef4444", "#0ea5e9", "#8b5cf6", "#ec4899", "#14b8a6", "#f97316", "#64748b"];

// 一筆記帳算進行程花費多少：支出算正（退款是負的會自動扣掉）、收入（退款／退刷）扣掉
const costOf = (t) => (t.kind === "expense" ? Number(t.amount) || 0 : t.kind === "income" ? -(Number(t.amount) || 0) : 0);

/** 行程花費：每趟行程（記帳時選了「所屬行程」的）花了多少、各分類多少、行前預訂 vs 旅途中 */
export default function TripCosts({ txs = [], ledgerCats = [] }) {
  const [events, setEvents] = useState([]);
  const [plan, setPlan] = useState({ events: {}, trips: [] }); // 旅遊規劃的旅程（有預算、可以跳過去）
  const [calCats, setCalCats] = useState([]);
  const [sel, setSel] = useState(null);
  const [openCat, setOpenCat] = useState(null);
  const [onlyTravel, setOnlyTravel] = useState(false);

  useEffect(() => {
    listEventsBrief().then(setEvents).catch(() => setEvents([]));
    travelEventMap().then(setPlan).catch(() => {});
    listCategories().then(setCalCats).catch(() => setCalCats([]));
  }, []);

  const emojiOf = (name) => ledgerCats.find((c) => c.name === name && c.kind === "expense" && !c.parent_id)?.emoji || "📦";

  // 有連結記帳的行程 + 還沒記帳的旅遊行程（之後要出發的）
  const trips = useMemo(() => {
    const by = {};
    for (const t of txs) {
      if (!t.event_id || (t.kind !== "expense" && t.kind !== "income")) continue;
      (by[t.event_id] ??= []).push(t);
    }
    const today = new Date().toISOString().slice(0, 10);
    const list = [];
    for (const ev of events) {
      const items = by[ev.id] || [];
      const travel = isTravelEvent(ev, calCats);
      if (!items.length && !(travel && tripRange(ev)[1] >= today)) continue;
      if (onlyTravel && !travel) continue;
      list.push({ ev, items, travel, total: items.reduce((x, t) => x + costOf(t), 0), range: tripRange(ev) });
    }
    return list.sort((a, b) => b.range[0].localeCompare(a.range[0]));
  }, [txs, events, calCats, onlyTravel]);

  const cur = trips.find((x) => x.ev.id === sel) || null;

  if (!events.length) return <p className="py-10 text-center text-sm text-slate-400">載入中…</p>;

  return (
    <div className="space-y-4">
      {/* 行程清單 */}
      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-sm font-black text-slate-700">行程花費</p>
          <label className="flex items-center gap-1.5 text-xs text-slate-500">
            <input type="checkbox" checked={onlyTravel} onChange={(e) => setOnlyTravel(e.target.checked)} className="h-3.5 w-3.5 accent-indigo-600" />
            只看旅遊分類
          </label>
        </div>
        {trips.length === 0 ? (
          <p className="py-6 text-center text-xs leading-relaxed text-slate-400">
            還沒有連結行程的記帳。記帳時在「所屬行程」選那趟行程，這裡就會統計；
            <br />
            行事曆分類叫「旅遊」的行程，期間內記帳會自動帶入。
          </p>
        ) : (
          <div className="divide-y divide-slate-50">
            {trips.map(({ ev, items, travel, total, range }) => (
              <button key={ev.id} onClick={() => { setSel(sel === ev.id ? null : ev.id); setOpenCat(null); }}
                className={`flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition ${sel === ev.id ? "bg-indigo-50" : "hover:bg-slate-50"}`}>
                <span className="text-xl">{travel ? "🧳" : "📍"}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-slate-800">{ev.title}</span>
                  <span className="block text-[11px] text-slate-400">
                    {md(range[0])}{range[1] !== range[0] && `–${md(range[1])}`}・{items.length} 筆
                    {!items.length && "（還沒記帳）"}
                  </span>
                </span>
                <span className="shrink-0 text-sm font-black tabular-nums text-slate-800">{money(total)}</span>
                <span className={`shrink-0 text-slate-300 transition ${sel === ev.id ? "rotate-90" : ""}`}>›</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {cur && <TripDetail trip={cur} emojiOf={emojiOf} openCat={openCat} setOpenCat={setOpenCat} planTrip={plan.trips.find((t) => t.id === plan.events[String(cur.ev.id)])} />}
    </div>
  );
}

function TripDetail({ trip, emojiOf, openCat, setOpenCat, planTrip }) {
  const navigate = useNavigate();
  const { ev, items, total, range } = trip;
  const [s, e] = range;
  const days = Math.round((new Date(e) - new Date(s)) / 86400000) + 1;

  const cats = useMemo(() => {
    const m = {};
    for (const t of items) {
      const k = t.category || "其他";
      const c = (m[k] ??= { name: k, total: 0, subs: {}, items: [] });
      c.total += costOf(t);
      const sk = t.subcategory || "（未分類）";
      c.subs[sk] = (c.subs[sk] || 0) + costOf(t);
      c.items.push(t);
    }
    return Object.values(m).sort((a, b) => b.total - a.total);
  }, [items]);

  // 行前預訂（出發前）／旅途中／回來之後
  const phase = (t) => (t.date < s ? "before" : t.date > e ? "after" : "during");
  const phases = { before: 0, during: 0, after: 0 };
  items.forEach((t) => (phases[phase(t)] += costOf(t)));

  // 旅途中每天花多少
  const daily = [];
  for (let i = 0; i < days && i < 31; i++) {
    const d = new Date(`${s}T00:00`);
    d.setDate(d.getDate() + i);
    const p = (x) => String(x).padStart(2, "0");
    const ds = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    daily.push({ ds, v: items.filter((t) => t.date === ds).reduce((x, t) => x + costOf(t), 0) });
  }
  const dailyMax = Math.max(1, ...daily.map((d) => d.v));
  const pos = Math.max(1, cats.reduce((x, c) => x + Math.max(0, c.total), 0));

  return (
    <div className="space-y-4">
      <div className="relative overflow-hidden rounded-3xl bg-slate-900 p-5 text-white shadow-lg">
        <p className="text-xs text-slate-400">{md(s)}{e !== s && `–${md(e)}`}（{days} 天）</p>
        <p className="mt-0.5 text-lg font-black">{ev.title}</p>
        {planTrip && (
          <button onClick={() => navigate(`/travel/${planTrip.id}?tab=budget`)} className="absolute right-4 top-4 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white hover:bg-white/25">
            🧳 旅遊規劃 ›
          </button>
        )}
        <p className="mt-2 text-3xl font-black tracking-tight">{money(total)}</p>
        {planTrip?.budget > 0 && (
          <p className={`text-xs ${total > planTrip.budget ? "text-rose-300" : "text-slate-400"}`}>
            預算 {money(planTrip.budget)}・{total > planTrip.budget ? `超出 ${money(total - planTrip.budget)}` : `還剩 ${money(planTrip.budget - total)}`}
          </p>
        )}
        <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
          {[["before", "行前預訂"], ["during", "旅途中"], ["after", "回來後"]].map(([k, l]) => (
            <div key={k} className="rounded-xl bg-white/10 px-2 py-1.5">
              <p className="text-slate-400">{l}</p>
              <p className="font-bold">{money(phases[k])}</p>
            </div>
          ))}
        </div>
        {days > 1 && phases.during > 0 && <p className="mt-2 text-[11px] text-slate-400">旅途中平均每天 {money(phases.during / days)}</p>}
      </div>

      {/* 各分類 */}
      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
        <p className="mb-2 text-sm font-black text-slate-700">各分類花費</p>
        {cats.length === 0 && <p className="py-4 text-center text-xs text-slate-400">這趟還沒有記帳</p>}
        <div className="space-y-1">
          {cats.map((c, i) => {
            const pct = Math.round((Math.max(0, c.total) / pos) * 100);
            const isOpen = openCat === c.name;
            return (
              <div key={c.name}>
                <button onClick={() => setOpenCat(isOpen ? null : c.name)} className="block w-full rounded-lg px-1 py-1 text-left hover:bg-slate-50">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: COLORS[i % COLORS.length] }} />
                    <span className="flex-1 truncate text-slate-700">{emojiOf(c.name)} {c.name}</span>
                    <span className="text-xs text-slate-400">{c.items.length} 筆</span>
                    <span className="w-20 text-right font-bold tabular-nums text-slate-800">{money(c.total)}</span>
                    <span className="w-9 text-right text-xs text-slate-400">{pct}%</span>
                  </div>
                  <div className="ml-5 mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: COLORS[i % COLORS.length] }} />
                  </div>
                </button>
                {isOpen && (
                  <div className="mb-2 ml-5 mt-1 space-y-2 rounded-xl bg-slate-50 p-2.5">
                    {Object.keys(c.subs).length > 1 && (
                      <div className="flex flex-wrap gap-1.5">
                        {Object.entries(c.subs).sort((a, b) => b[1] - a[1]).map(([n, v]) => (
                          <span key={n} className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-600 ring-1 ring-slate-200">{n} {money(v)}</span>
                        ))}
                      </div>
                    )}
                    {c.items.slice().sort((a, b) => a.date.localeCompare(b.date)).map((t) => (
                      <div key={t.id} className="flex items-center gap-2 text-xs">
                        <span className="w-10 shrink-0 tabular-nums text-slate-400">{md(t.date)}</span>
                        <span className={`shrink-0 rounded px-1 text-[10px] ${phase(t) === "before" ? "bg-sky-100 text-sky-700" : phase(t) === "after" ? "bg-slate-200 text-slate-500" : "bg-emerald-100 text-emerald-700"}`}>
                          {phase(t) === "before" ? "行前" : phase(t) === "after" ? "之後" : "旅途"}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-slate-600">{[t.subcategory, t.note].filter(Boolean).join("・") || c.name}</span>
                        <span className={`shrink-0 tabular-nums ${costOf(t) < 0 ? "text-emerald-600" : "text-slate-700"}`}>{money(costOf(t))}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 每天 */}
      {days > 1 && days <= 31 && (
        <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
          <p className="mb-3 text-sm font-black text-slate-700">旅途中每天</p>
          <div className="flex items-end gap-1.5" style={{ height: 130 }}>
            {daily.map((d) => (
              <div key={d.ds} className="flex h-full flex-1 flex-col items-center justify-end" title={`${md(d.ds)} ${money(d.v)}`}>
                <span className="mb-0.5 text-[10px] font-semibold text-slate-500">{d.v ? money(d.v) : ""}</span>
                <div className="w-full max-w-[2.5rem] rounded-t bg-indigo-400" style={{ height: `${(Math.max(0, d.v) / dailyMax) * 75}%` }} />
                <span className="mt-1 text-[11px] text-slate-400">{md(d.ds)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
