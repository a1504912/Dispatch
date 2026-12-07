import { useEffect, useState } from "react";
import { listLedgerCategories } from "../../api/ledgerCategories";
import { linkCandidates, linkTxs, updateTrip } from "../../api/travel";
import TxHost from "./TxHost.jsx";
import Wallet from "./Wallet.jsx";
import { KINDS, Modal, btnGhost, btnPrimary, btnSoft, card, errMsg, md, money, tripBody } from "./ui";

const costOf = (t) => (t.kind === "expense" ? t.amount : t.kind === "income" ? -t.amount : 0);

function LinkModal({ trip, onClose, onDone }) {
  const [rows, setRows] = useState(null);
  const [pick, setPick] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    linkCandidates(trip.id).then(setRows).catch(() => setRows([]));
  }, [trip.id]);
  const ids = Object.keys(pick).filter((k) => pick[k]).map(Number);
  async function go() {
    setBusy(true);
    try {
      onDone(await linkTxs(trip.id, ids));
    } catch (e) {
      window.alert(errMsg(e));
      setBusy(false);
    }
  }
  return (
    <Modal
      title="🔗 連結既有的記帳"
      onClose={onClose}
      footer={
        <>
          <div className="flex-1" />
          <button onClick={onClose} className={btnGhost}>取消</button>
          <button onClick={go} disabled={!ids.length || busy} className={btnPrimary}>連結 {ids.length} 筆</button>
        </>
      }
    >
      <p className="text-xs text-slate-500">出發前先訂的機票、飯店、門票…勾起來就會算進這趟的花費（列出出發前 120 天到回來後 14 天、還沒連到行程的記帳）。</p>
      {rows === null ? (
        <p className="py-6 text-center text-sm text-slate-400">載入中…</p>
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">沒有可以連結的記帳</p>
      ) : (
        <div className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-100">
          {rows.map((t) => (
            <label key={t.id} className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-slate-50">
              <input type="checkbox" checked={Boolean(pick[t.id])} onChange={(e) => setPick({ ...pick, [t.id]: e.target.checked })} className="h-4 w-4 accent-indigo-600" />
              <span className="w-11 shrink-0 text-xs tabular-nums text-slate-400">{md(t.date)}</span>
              <span className="min-w-0 flex-1 truncate">{t.category}{t.subcategory && `・${t.subcategory}`}{t.note && <span className="text-slate-400">｜{t.note}</span>}</span>
              <b className={`shrink-0 tabular-nums ${costOf(t) < 0 ? "text-emerald-600" : "text-slate-800"}`}>{money(costOf(t))}</b>
            </label>
          ))}
        </div>
      )}
    </Modal>
  );
}

export default function TripBudget({ trip, onChange, reload }) {
  const s = trip.summary;
  const [cats, setCats] = useState([]);
  const [tx, setTx] = useState(null); // {initial}
  const [linking, setLinking] = useState(false);
  const [budget, setBudget] = useState(trip.budget ?? "");
  const [split, setSplit] = useState(() => ({ ...(trip.budget_split || {}) }));
  const [newCat, setNewCat] = useState("");
  useEffect(() => {
    listLedgerCategories().then((c) => setCats(c.filter((x) => x.kind === "expense" && !x.parent_id))).catch(() => {});
  }, []);
  useEffect(() => {
    setBudget(trip.budget ?? "");
    setSplit({ ...(trip.budget_split || {}) });
  }, [trip.budget, trip.budget_split]);

  async function saveBudget(patch) {
    try {
      onChange(await updateTrip(trip.id, tripBody(trip, patch)));
    } catch (e) {
      window.alert(errMsg(e));
    }
  }
  const emojiOf = (name) => cats.find((c) => c.name === name)?.emoji || "📦";
  // 換匯（轉進外幣錢包）不是花費，在錢包卡片看就好
  const txRows = trip.txs.filter((t) => t.kind !== "transfer");
  const catRows = [...new Set([...Object.keys(split), ...Object.keys(s.spent_by_cat)])];
  const total = s.spent + s.planned;
  // 有替分類設預算 → 總預算就是各分類加總（打字時即時跟著變）；沒設才用手填的總額
  const splitSum = Object.values(split).reduce((a, v) => a + (Number(v) > 0 ? Number(v) : 0), 0);
  const fromSplit = splitSum > 0;
  const left = trip.budget ? trip.budget - total : null;
  const today = new Date().toISOString().slice(0, 10);
  const defaultDate = trip.start_date && today >= trip.start_date && today <= (trip.end_date || trip.start_date) ? today : today;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className={`${card} p-3`}>
          <p className="text-xs text-slate-400">總預算</p>
          {fromSplit ? (
            <>
              <p className="text-xl font-black text-slate-900">{money(splitSum)}</p>
              <p className="text-[10px] text-slate-400">＝下面各分類預算加總</p>
            </>
          ) : (
            <div className="flex items-center gap-1">
              <span className="text-slate-400">$</span>
              <input type="number" value={budget} onChange={(e) => setBudget(e.target.value)} onBlur={() => Number(budget || 0) !== Number(trip.budget || 0) && saveBudget({ budget: budget === "" ? null : Number(budget) })} placeholder="設定" className="w-full bg-transparent text-xl font-black text-slate-900 outline-none" />
            </div>
          )}
        </div>
        <div className={`${card} p-3`}>
          <p className="text-xs text-slate-400">{s.advanced > 0 ? "我自己花的" : `已花（${trip.txs.length} 筆記帳）`}</p>
          <p className="text-xl font-black text-rose-500">{money(s.spent)}</p>
          {s.advanced > 0 && <p className="text-[10px] text-slate-400">實際刷 {money(s.paid_total)}，其中幫別人代墊 {money(s.advanced)}</p>}
        </div>
        <div className={`${card} p-3`}>
          <p className="text-xs text-slate-400">預計還會花</p>
          <p className="text-xl font-black text-indigo-600">{money(s.planned)}</p>
          <p className="text-[10px] text-slate-400">行程預估＋已訂未記帳的住宿</p>
        </div>
        <div className={`${card} p-3`}>
          <p className="text-xs text-slate-400">{left == null ? "每人" : left >= 0 ? "預算還剩" : "會超出"}</p>
          <p className={`text-xl font-black ${left != null && left < 0 ? "text-rose-500" : "text-emerald-600"}`}>{left == null ? money(total / Math.max(1, trip.travelers)) : money(Math.abs(left))}</p>
          {left != null && <p className="text-[10px] text-slate-400">每人約 {money(total / Math.max(1, trip.travelers))}</p>}
        </div>
      </div>

      {trip.budget > 0 && (
        <div className={card}>
          <div className="relative h-4 overflow-hidden rounded-full bg-slate-100">
            <div className="absolute inset-y-0 left-0 bg-indigo-200" style={{ width: `${Math.min(100, (total / trip.budget) * 100)}%` }} />
            <div className={`absolute inset-y-0 left-0 ${total > trip.budget ? "bg-rose-500" : "bg-indigo-500"}`} style={{ width: `${Math.min(100, (s.spent / trip.budget) * 100)}%` }} />
          </div>
          <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-slate-500">
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-indigo-500" />已花 {Math.round((s.spent / trip.budget) * 100)}%</span>
            <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-indigo-200" />含預估 {Math.round((total / trip.budget) * 100)}%</span>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* 各分類 */}
        <div className={card}>
          <p className="mb-2 text-sm font-black text-slate-700">各分類（預算 vs 實際）</p>
          {catRows.length === 0 && <p className="py-3 text-center text-xs text-slate-400">還沒有花費；可以先替分類設預算</p>}
          <div className="space-y-2">
            {catRows.map((c) => {
              const spent = s.spent_by_cat[c] || 0;
              const b = Number(split[c]) || 0;
              const pct = b ? Math.min(100, (spent / b) * 100) : 0;
              return (
                <div key={c}>
                  <div className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate text-slate-700">{emojiOf(c)} {c}</span>
                    <b className={`tabular-nums ${b && spent > b ? "text-rose-500" : "text-slate-800"}`}>{money(spent)}</b>
                    <span className="text-xs text-slate-400">/</span>
                    <input type="number" value={split[c] ?? ""} placeholder="預算" onChange={(e) => setSplit({ ...split, [c]: e.target.value })} onBlur={() => saveBudget({ budget_split: Object.fromEntries(Object.entries(split).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Number(v)])) })} className="w-20 rounded-lg border border-slate-200 px-1.5 py-0.5 text-right text-xs" />
                  </div>
                  {b > 0 && <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${spent > b ? "bg-rose-500" : "bg-emerald-400"}`} style={{ width: `${pct}%` }} /></div>}
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex gap-2 border-t border-slate-100 pt-3">
            <select value={newCat} onChange={(e) => setNewCat(e.target.value)} className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm">
              <option value="">＋ 替分類設預算…</option>
              {cats.filter((c) => !catRows.includes(c.name)).map((c) => <option key={c.id} value={c.name}>{c.emoji} {c.name}</option>)}
            </select>
            <button disabled={!newCat} onClick={() => { setSplit({ ...split, [newCat]: "" }); setNewCat(""); }} className={`${btnSoft} py-1.5`}>加</button>
          </div>
        </div>

        {/* 花在什麼時候 + 預估 */}
        <div className="space-y-4">
          <div className={card}>
            <p className="mb-2 text-sm font-black text-slate-700">什麼時候花的</p>
            {[["before", "✈️ 行前預訂", "bg-sky-400"], ["during", "📍 旅途中", "bg-emerald-400"], ["after", "🏠 回來後", "bg-slate-300"]].map(([k, l, c]) => {
              const v = s.phase[k] || 0;
              const pct = s.spent > 0 ? Math.max(0, Math.min(100, (v / s.spent) * 100)) : 0;
              return (
                <div key={k} className="mb-1.5">
                  <div className="flex justify-between text-sm"><span className="text-slate-600">{l}</span><b className="tabular-nums text-slate-800">{money(v)}</b></div>
                  <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${c}`} style={{ width: `${pct}%` }} /></div>
                </div>
              );
            })}
            {trip.days > 1 && s.phase.during > 0 && <p className="mt-1 text-[11px] text-slate-400">旅途中平均每天 {money(s.phase.during / trip.days)}</p>}
          </div>
          <div className={card}>
            <p className="mb-2 text-sm font-black text-slate-700">預計還會花（主方案）</p>
            {Object.keys(s.planned_by_kind).length === 0 && !s.stays_planned ? (
              <p className="text-xs text-slate-400">行程裡填「預估花費」、住宿標「已訂」，這裡就會算出來</p>
            ) : (
              <div className="space-y-1 text-sm">
                {Object.entries(s.planned_by_kind).map(([k, v]) => (
                  <div key={k} className="flex justify-between"><span className="text-slate-600">{KINDS[k]?.emoji} {KINDS[k]?.label}</span><span className="tabular-nums">{money(v)}</span></div>
                ))}
                {s.stays_planned > 0 && <div className="flex justify-between"><span className="text-slate-600">🏨 已訂住宿（未記帳）</span><span className="tabular-nums">{money(s.stays_planned)}</span></div>}
                <p className="pt-1 text-[10px] text-slate-400">行程填的是每人金額，這裡已乘上 {trip.travelers} 人</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 外幣錢包（當地幣別不是台幣才有） */}
      <Wallet
        trip={trip}
        onChange={onChange}
        reload={reload}
        onSpend={(w) => setTx({ initial: { kind: "expense", date: defaultDate, event_id: trip.event_id, account_id: w.id, account: w.name }, fxHint: { currency: w.currency, rate: w.rate || trip.fx_rate } })}
      />

      {/* 記帳明細 */}
      <div className={card}>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <p className="text-sm font-black text-slate-700">這趟的記帳</p>
          <div className="flex-1" />
          <button onClick={() => setLinking(true)} className={`${btnSoft} px-3 py-1.5 text-xs`}>🔗 連結既有記帳</button>
          <button onClick={() => setTx({ initial: { kind: "expense", date: defaultDate, event_id: trip.event_id } })} disabled={!trip.event_id} className={`${btnPrimary} px-3 py-1.5 text-xs`}>＋ 記一筆</button>
        </div>
        {!trip.event_id && <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">設定旅程日期後會在行事曆建行程，記帳才能連到這趟。</p>}
        {s.advanced > 0 && <p className="mb-2 rounded-lg bg-sky-50 px-3 py-1.5 text-[11px] text-sky-700">有分帳的記帳只算你自己負擔的那一份（別人的部分是代墊，到「記帳 → 分帳」收款）。</p>}
        {txRows.length === 0 ? (
          <p className="py-4 text-center text-xs leading-relaxed text-slate-400">
            還沒有記帳。在記帳頁「所屬行程」選這趟就會出現；旅遊期間記帳會自動帶入。
          </p>
        ) : (
          <div className="divide-y divide-slate-50">
            {[...txRows].reverse().map((t) => (
              <div key={t.id} className="group flex items-center gap-2 py-2 text-sm">
                <span className="w-11 shrink-0 text-xs tabular-nums text-slate-400">{md(t.date)}</span>
                <span className={`shrink-0 rounded px-1 text-[10px] font-semibold ${trip.start_date && t.date < trip.start_date ? "bg-sky-100 text-sky-700" : trip.end_date && t.date > trip.end_date ? "bg-slate-100 text-slate-500" : "bg-emerald-100 text-emerald-700"}`}>
                  {trip.start_date && t.date < trip.start_date ? "行前" : trip.end_date && t.date > trip.end_date ? "之後" : "旅途"}
                </span>
                <button onClick={() => setTx({ initial: t })} className="min-w-0 flex-1 truncate text-left text-slate-700 hover:text-indigo-600">
                  {emojiOf(t.category)} {t.category}{t.subcategory && `・${t.subcategory}`}
                  {t.note && <span className="text-slate-400">｜{t.note}</span>}
                  {Number(t.fx_amount) ? <span className="ml-1 rounded bg-teal-50 px-1 text-[10px] font-bold text-teal-700">{t.fx_currency} {Math.abs(t.fx_amount).toLocaleString()}</span> : null}
                </button>
                {t.my_share != null && Math.abs(t.my_share - costOf(t)) >= 1 ? (
                  <span className="shrink-0 text-right leading-tight" title="有分帳：預算只算你負擔的部分">
                    <b className="block tabular-nums text-slate-800">{money(t.my_share)}</b>
                    <span className="block text-[10px] text-slate-400">整筆 {money(costOf(t))}・代墊 {money(costOf(t) - t.my_share)}</span>
                  </span>
                ) : (
                  <b className={`shrink-0 tabular-nums ${costOf(t) < 0 ? "text-emerald-600" : "text-slate-800"}`}>{money(costOf(t))}</b>
                )}
                <button onClick={async () => window.confirm("把這筆從這趟移除？（記帳本身不會刪）") && onChange(await linkTxs(trip.id, [t.id], true))} className="shrink-0 px-1 text-xs text-slate-300 hover:text-rose-500 sm:opacity-0 sm:group-hover:opacity-100" title="從這趟移除">✕</button>
              </div>
            ))}
          </div>
        )}
      </div>

      {tx && <TxHost initial={tx.initial} fxHint={tx.fxHint || (trip.currency !== "TWD" ? { currency: trip.currency, rate: trip.wallets?.[0]?.rate || trip.fx_rate } : null)} onClose={() => setTx(null)} onSaved={() => { setTx(null); reload(); }} />}
      {linking && <LinkModal trip={trip} onClose={() => setLinking(false)} onDone={(t) => { onChange(t); setLinking(false); }} />}
    </div>
  );
}
