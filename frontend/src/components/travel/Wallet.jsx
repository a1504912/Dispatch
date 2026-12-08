import { useEffect, useState } from "react";
import { listAccounts } from "../../api/accounts";
import { deleteTransaction } from "../../api/ledger";
import { exchangeFx, setWalletOpening } from "../../api/travel";
import { Modal, btnPrimary, btnSoft, card, errMsg, field, md, money } from "./ui";

const num = (v) => {
  const n = Number(String(v ?? "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const fmtFx = (n) => Math.round(n).toLocaleString("en-US");
const fmtRate = (r) => (r ? Math.round(r * 10000) / 10000 : "—");

/** 換匯（台幣 → 外幣）或把剩的外幣換回台幣 */
function ExchangeModal({ trip, wallet, dir, onClose, onDone }) {
  const cur = trip.currency;
  const today = new Date().toISOString().slice(0, 10);
  const [accounts, setAccounts] = useState([]);
  const [f, setF] = useState({ date: today, twd: "", fx: dir === "out" && wallet ? String(Math.round(wallet.fx)) : "", account_id: "", note: "" });
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (p) => setF((x) => ({ ...x, ...p }));
  useEffect(() => {
    listAccounts()
      .then((accs) => {
        // 台幣的「末端帳戶」才能選（外幣錢包本身不行）
        const leaf = accs.filter((a) => !a.currency && (a.parent_id || !accs.some((x) => x.parent_id === a.id)));
        setAccounts(leaf);
        const bank = leaf.find((a) => /銀行/.test(a.name)) || leaf.find((a) => !a.exclude_from_total) || leaf[0];
        if (bank) setF((x) => (x.account_id ? x : { ...x, account_id: String(bank.id) }));
      })
      .catch(() => setAccounts([]));
  }, []);
  const twd = num(f.twd);
  const fx = num(f.fx);
  const rate = twd > 0 && fx > 0 ? twd / fx : null;
  const ref = trip.fx_rate;
  // 換回台幣：手上外幣的成本 vs 拿回的台幣
  const cost = dir === "out" && wallet?.rate && fx > 0 ? fx * wallet.rate : null;
  const diff = cost != null && twd > 0 ? cost - twd : null;

  async function save() {
    if (!(twd > 0) || !(fx > 0)) return setErr("台幣和外幣金額都要填");
    if (!f.account_id) return setErr(dir === "out" ? "選換回的台幣存到哪個帳戶" : "選從哪個帳戶付台幣");
    setSaving(true);
    try {
      onDone(await exchangeFx(trip.id, { date: f.date, twd, amount: fx, account_id: Number(f.account_id), wallet_id: wallet?.id || null, direction: dir, note: f.note.trim() }));
    } catch (e) {
      setErr(errMsg(e));
      setSaving(false);
    }
  }

  return (
    <Modal
      title={dir === "out" ? `↩ 剩的 ${cur} 換回台幣` : `💱 換 ${cur}`}
      onClose={onClose}
      footer={
        <>
          <div className="flex-1" />
          <button onClick={onClose} className={btnSoft}>取消</button>
          <button onClick={save} disabled={saving} className={btnPrimary}>{saving ? "儲存中…" : "儲存"}</button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-slate-500">{dir === "out" ? `交出 ${cur}` : `換到 ${cur}`}</span>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-teal-600">{cur}</span>
            <input type="number" inputMode="decimal" value={f.fx} onChange={(e) => set({ fx: e.target.value })} placeholder={ref && twd ? String(Math.round(twd / ref)) : "例：1200"} className={`${field} pl-12 text-lg font-bold`} autoFocus={dir !== "out"} />
          </div>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-slate-500">{dir === "out" ? "拿回台幣" : "付了台幣"}</span>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">$</span>
            <input type="number" inputMode="decimal" value={f.twd} onChange={(e) => set({ twd: e.target.value })} placeholder={ref && fx ? String(Math.round(fx * ref)) : "例：5000"} className={`${field} pl-7 text-lg font-bold`} autoFocus={dir === "out"} />
          </div>
        </label>
      </div>
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
        {rate ? (
          <>這次匯率：1 {cur} = <b>{fmtRate(rate)}</b> 台幣{ref ? <span className="text-slate-400">（旅程設定 {ref}）</span> : null}</>
        ) : (
          "填外幣和台幣，會自動算出這次的匯率（手續費也算進去，比較準）。"
        )}
      </p>
      {diff != null && Math.abs(diff) >= 1 && (
        <p className={`rounded-lg px-3 py-2 text-xs ${diff > 0 ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>
          手上這些 {cur} 當初成本約 {money(cost)}，換回 {money(twd)}：{diff > 0 ? `虧 ${money(diff)}` : `賺 ${money(-diff)}`}，會自動記一筆「匯差」。
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-slate-500">{dir === "out" ? "存回哪個帳戶" : "從哪個帳戶付"}</span>
          <select value={f.account_id} onChange={(e) => set({ account_id: e.target.value })} className={field}>
            <option value="">選帳戶…</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.emoji} {a.name}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-slate-500">日期</span>
          <input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} className={field} />
        </label>
      </div>
      <input value={f.note} onChange={(e) => set({ note: e.target.value })} placeholder={dir === "out" ? "備註（選填）" : "在哪換的（選填，例：台銀、機場）"} className={field} />
      <p className="text-[11px] leading-relaxed text-slate-400">
        換匯是「轉帳」：錢從台幣帳戶搬進「{wallet?.name || `${cur} 現金`}」，不算花費。之後用 {cur} 付的錢才記成支出，照你實際換到的平均匯率換算台幣。
      </p>
      {err && <p className="text-sm text-rose-500">{err}</p>}
    </Modal>
  );
}

/** 起點：原本手上就有的外幣（上次旅行剩的、別人給的…） */
function OpeningModal({ trip, wallet, onClose, onDone }) {
  const cur = trip.currency;
  const [fx, setFx] = useState(wallet?.initial_fx ? String(wallet.initial_fx) : "");
  const [twd, setTwd] = useState(wallet?.initial_fx ? String(wallet.initial_twd || "") : "");
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const fxN = num(fx);
  const twdN = twd === "" ? null : num(twd);
  const est = trip.fx_rate && fxN ? Math.round(fxN * trip.fx_rate) : null;
  const rate = fxN > 0 && (twdN ?? est) > 0 ? (twdN ?? est) / fxN : null;
  async function save() {
    if (fx === "" || fxN < 0) return setErr(`填你手上原本有多少 ${cur}（沒有就填 0）`);
    if (fxN > 0 && twdN == null && !est) return setErr("填這些大概值多少台幣");
    setSaving(true);
    try {
      onDone(await setWalletOpening(trip.id, { fx: fxN, twd: twdN, wallet_id: wallet?.id || null }));
    } catch (e) {
      setErr(errMsg(e));
      setSaving(false);
    }
  }
  return (
    <Modal
      title={`👛 原本就有的 ${cur}`}
      onClose={onClose}
      footer={
        <>
          <div className="flex-1" />
          <button onClick={onClose} className={btnSoft}>取消</button>
          <button onClick={save} disabled={saving} className={btnPrimary}>{saving ? "儲存中…" : "儲存"}</button>
        </>
      }
    >
      <p className="rounded-lg bg-teal-50/70 px-3 py-2 text-xs leading-relaxed text-teal-900">
        手上本來就有 {cur}（上次旅行剩的、朋友給的…），填在這裡當錢包的起點。之後換匯會加上去，用 {cur} 記帳會從這裡扣。
      </p>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-slate-500">原本有多少 {cur}</span>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-teal-600">{cur}</span>
            <input type="number" inputMode="decimal" value={fx} onChange={(e) => setFx(e.target.value)} placeholder="例：500" className={`${field} pl-12 text-lg font-bold`} autoFocus />
          </div>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-slate-500">當初大概花多少台幣</span>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">$</span>
            <input type="number" inputMode="decimal" value={twd} onChange={(e) => setTwd(e.target.value)} placeholder={est ? String(est) : "例：2000"} className={`${field} pl-7 text-lg font-bold`} />
          </div>
        </label>
      </div>
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
        {rate ? <>起點匯率：1 {cur} = <b>{Math.round(rate * 10000) / 10000}</b> 台幣{twdN == null && est ? <span className="text-slate-400">（台幣沒填，照旅程設定的匯率 {trip.fx_rate} 估）</span> : null}</> : "台幣不確定可以空著，會照旅程設定的匯率估。"}
      </p>
      <p className="text-[11px] leading-relaxed text-slate-400">這些外幣的台幣價值會算進總資產（本來就是你的錢），用它付錢時照平均匯率算成台幣支出。之後要改，再按一次「原本就有」或到 記帳 → 資產 調整。</p>
      {err && <p className="text-sm text-rose-500">{err}</p>}
    </Modal>
  );
}

/** 外幣錢包：換了多少、還剩多少、平均匯率；用外幣記帳 */
export default function Wallet({ trip, onChange, onSpend, reload }) {
  const [modal, setModal] = useState(null); // in / out
  const cur = trip.currency;
  if (!cur || cur === "TWD") return null;
  const w = trip.wallets?.[0] || null;
  const exIn = w ? w.exchanges.filter((e) => e.direction === "in") : [];
  const totalIn = exIn.reduce((a, e) => a + (e.fx || 0), 0) + (w?.initial_fx || 0);
  const leftPct = w && totalIn > 0 ? Math.max(0, Math.min(100, (w.fx / totalIn) * 100)) : 0;

  async function removeEx(e) {
    if (!window.confirm(`刪除這筆${e.direction === "in" ? "換匯" : "換回"}（${cur} ${fmtFx(e.fx)}／${money(e.twd)}）？`)) return;
    try {
      await deleteTransaction(e.id);
      reload();
    } catch (er) {
      window.alert(errMsg(er));
    }
  }

  return (
    <div className={`${card} space-y-3`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-black text-slate-700">💴 {cur} 外幣錢包</p>
        <div className="flex-1" />
        <button onClick={() => setModal("open")} className={`${btnSoft} px-3 py-1.5 text-xs`} title="原本手上就有的外幣">👛 原本就有</button>
        <button onClick={() => setModal("in")} className={`${btnSoft} px-3 py-1.5 text-xs`}>💱 換匯</button>
        {w && w.fx > 0.5 && <button onClick={() => setModal("out")} className={`${btnSoft} px-3 py-1.5 text-xs`}>↩ 換回台幣</button>}
      </div>

      {!w ? (
        <div className="rounded-xl bg-teal-50/70 px-3 py-3 text-xs leading-relaxed text-teal-900">
          先記你換了多少 {cur}（例：台幣 $5,000 換到 {cur} 1,200）。之後在旅途中用 {cur} 記帳，會照你實際換到的匯率算成台幣，也看得到身上還剩多少 {cur}。
          <div className="mt-2 flex flex-wrap gap-2">
            <button onClick={() => setModal("in")} className={`${btnPrimary} px-3 py-1.5 text-xs`}>＋ 記第一筆換匯</button>
            <button onClick={() => setModal("open")} className={`${btnSoft} px-3 py-1.5 text-xs`}>👛 我手上本來就有 {cur}</button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div className="rounded-xl bg-gradient-to-br from-teal-500 to-emerald-600 px-3 py-2.5 text-white sm:col-span-1">
              <p className="text-[11px] text-white/80">身上還有</p>
              <p className="text-xl font-black tabular-nums">{cur} {fmtFx(w.fx)}</p>
              <p className="text-[11px] text-white/85">≈ {money(w.twd)}</p>
            </div>
            <div className="rounded-xl bg-slate-50 px-3 py-2.5">
              <p className="text-[11px] text-slate-400">這趟用 {cur} 花了</p>
              <p className="text-lg font-black tabular-nums text-slate-800">{cur} {fmtFx(w.trip_spent_fx)}</p>
              <p className="text-[11px] text-slate-500">≈ {money(w.trip_spent_twd)}</p>
            </div>
            <div className="col-span-2 rounded-xl bg-slate-50 px-3 py-2.5 sm:col-span-1">
              <p className="text-[11px] text-slate-400">平均匯率（手上這些的成本）</p>
              <p className="text-lg font-black tabular-nums text-slate-800">1 {cur} = {fmtRate(w.rate)}</p>
              {trip.fx_rate && w.rate && <p className="text-[11px] text-slate-500">旅程設定 {trip.fx_rate}（{w.rate > trip.fx_rate ? "換得比較貴" : "換得比較便宜"}）</p>}
            </div>
          </div>
          {totalIn > 0 && (
            <div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-teal-500" style={{ width: `${leftPct}%` }} /></div>
              <p className="mt-1 text-[11px] text-slate-400">
                {w.initial_fx ? `原本有 ${cur} ${fmtFx(w.initial_fx)}＋換了 ${cur} ${fmtFx(totalIn - w.initial_fx)}` : `總共換了 ${cur} ${fmtFx(totalIn)}`}，還剩 {Math.round(leftPct)}%
              </p>
            </div>
          )}
          <button onClick={() => onSpend(w)} disabled={!trip.event_id} className="w-full rounded-xl bg-teal-600 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-teal-700 active:scale-[.98] disabled:opacity-40">
            💸 用 {cur} 記一筆
          </button>
          {(w.exchanges.length > 0 || w.initial_fx > 0) && (
            <div className="divide-y divide-slate-50 text-sm">
              {w.exchanges.map((e) => (
                <div key={e.id} className="group flex items-center gap-2 py-1.5">
                  <span className="w-11 shrink-0 text-xs tabular-nums text-slate-400">{md(e.date)}</span>
                  <span className={`shrink-0 rounded px-1 text-[10px] font-bold ${e.direction === "in" ? "bg-teal-50 text-teal-700" : "bg-slate-100 text-slate-500"}`}>{e.direction === "in" ? "換匯" : "換回"}</span>
                  <span className="min-w-0 flex-1 truncate text-slate-700">
                    {e.direction === "in" ? `${money(e.twd)} → ${cur} ${fmtFx(e.fx)}` : `${cur} ${fmtFx(e.fx)} → ${money(e.twd)}`}
                    <span className="ml-1 text-xs text-slate-400">@{fmtRate(e.rate)}{e.note && `・${e.note}`}</span>
                  </span>
                  <button onClick={() => removeEx(e)} className="shrink-0 px-1 text-xs text-slate-300 hover:text-rose-500 md:opacity-0 md:group-hover:opacity-100" title="刪除">✕</button>
                </div>
              ))}
              {w.initial_fx > 0 && (
                <div className="flex items-center gap-2 py-1.5">
                  <span className="w-11 shrink-0 text-xs text-slate-400">起點</span>
                  <span className="shrink-0 rounded bg-amber-50 px-1 text-[10px] font-bold text-amber-700">原本有</span>
                  <button onClick={() => setModal("open")} className="min-w-0 flex-1 truncate text-left text-slate-700 hover:text-indigo-600">
                    {cur} {fmtFx(w.initial_fx)}
                    <span className="ml-1 text-xs text-slate-400">成本 {money(w.initial_twd)}{w.initial_fx ? ` @${fmtRate(w.initial_twd / w.initial_fx)}` : ""}・✎</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {modal === "open" && <OpeningModal trip={trip} wallet={w} onClose={() => setModal(null)} onDone={(t) => { onChange(t); setModal(null); }} />}
      {(modal === "in" || modal === "out") && <ExchangeModal trip={trip} wallet={w} dir={modal} onClose={() => setModal(null)} onDone={(t) => { onChange(t); setModal(null); }} />}
    </div>
  );
}
