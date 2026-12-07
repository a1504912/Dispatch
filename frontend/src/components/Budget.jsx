import { useMemo, useState } from "react";
import { setBudget, deleteBudget } from "../api/budgets";

const money = (n) => "$" + Math.round(n).toLocaleString("en-US");

function Bar({ spent, amount }) {
  const pct = amount > 0 ? Math.min((spent / amount) * 100, 100) : 0;
  const over = spent > amount;
  const near = !over && spent >= amount * 0.8;
  const color = over ? "bg-red-500" : near ? "bg-amber-500" : "bg-emerald-500";
  return (
    <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-100">
      <div className={`h-full rounded-full ${color} transition-all`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export default function Budget({ budgets = [], monthTxs = [], categories = [], monthLabel, offset = 0, setOffset, onChanged }) {
  const [overallInput, setOverallInput] = useState("");
  const [newCat, setNewCat] = useState("");
  const [newAmt, setNewAmt] = useState("");
  const [otherOpen, setOtherOpen] = useState(false);

  const expense = monthTxs.filter((t) => t.kind === "expense").reduce((s, t) => s + t.amount, 0);
  const byCat = useMemo(() => {
    const m = {};
    for (const t of monthTxs) if (t.kind === "expense") m[t.category] = (m[t.category] || 0) + t.amount;
    return m;
  }, [monthTxs]);

  const overall = budgets.find((b) => b.category === "");
  const catBudgets = budgets.filter((b) => b.category !== "");
  const catSum = catBudgets.reduce((s, b) => s + b.amount, 0); // 分類預算加總
  const unallocated = overall ? overall.amount - catSum : 0; // 總預算還沒分配掉的部分
  const emojiOf = (name) => categories.find((c) => c.name === name && c.kind === "expense" && !c.parent_id)?.emoji || "📦";

  // 沒設分類預算的分類：花費一樣要算出來，不然上面總額跟下面加不起來
  const otherCats = Object.entries(byCat)
    .filter(([name, v]) => !catBudgets.some((b) => b.category === name) && Math.round(v) !== 0)
    .sort((a, b) => b[1] - a[1]);
  const otherSpent = otherCats.reduce((s, [, v]) => s + v, 0);
  const otherLimit = overall ? Math.max(0, unallocated) : 0;

  const topCats = categories.filter((c) => c.kind === "expense" && !c.parent_id);
  const budgetableCats = topCats.filter((c) => !catBudgets.some((b) => b.category === c.name));

  async function saveOverall() {
    const amt = Number(overallInput);
    if (!amt || amt <= 0) return;
    await setBudget("", amt);
    setOverallInput("");
    onChanged?.();
  }
  async function addCatBudget() {
    const amt = Number(newAmt);
    if (!newCat || !amt || amt <= 0) return;
    await setBudget(newCat, amt);
    setNewCat("");
    setNewAmt("");
    onChanged?.();
  }

  const field =
    "rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-100";
  const navBtn =
    "flex h-8 w-8 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700";

  return (
    <div className="space-y-5">
      {/* 月份切換（預算每月共用，花費依所選月份計算） */}
      <div className="flex items-center gap-1">
        <button onClick={() => setOffset?.((o) => o - 1)} className={navBtn}>‹</button>
        <span className="min-w-[7rem] text-center text-sm font-black text-slate-800">{monthLabel}</span>
        <button onClick={() => setOffset?.((o) => o + 1)} className={navBtn}>›</button>
        {offset !== 0 && (
          <button
            onClick={() => setOffset?.(0)}
            className="ml-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-600 hover:bg-emerald-100"
          >
            今天
          </button>
        )}
        <span className="ml-1 text-sm text-slate-400">的預算與花費</span>
      </div>

      {/* 總預算 */}
      <div className="rounded-2xl bg-white ring-1 ring-slate-100 p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <p className="text-sm font-black text-slate-700">每月總預算</p>
          {overall && (
            <button onClick={() => deleteBudget(overall.id).then(onChanged)} className="text-xs text-slate-300 hover:text-red-500">移除</button>
          )}
        </div>
        {overall ? (
          <>
            <div className="mt-2 flex items-end justify-between">
              <span className={`text-2xl font-black ${expense > overall.amount ? "text-red-500" : "text-slate-900"}`}>{money(expense)}</span>
              <span className="text-sm text-slate-400">/ {money(overall.amount)}</span>
            </div>
            <Bar spent={expense} amount={overall.amount} />
            <p className="mt-1.5 text-xs">
              {expense > overall.amount ? (
                <span className="font-bold text-red-500">超出 {money(expense - overall.amount)}</span>
              ) : (
                <span className="text-slate-500">還可花 {money(overall.amount - expense)}</span>
              )}
            </p>
            {/* 連動：分類預算佔用了多少總預算 */}
            {catBudgets.length > 0 && (
              <div className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">已分配到分類</span>
                  <span className="font-semibold text-slate-700">{money(catSum)} / {money(overall.amount)}</span>
                </div>
                <p className="mt-1">
                  {unallocated < 0 ? (
                    <span className="font-bold text-red-500">⚠️ 分類預算超出總預算 {money(-unallocated)}，請調高總預算或降低分類上限</span>
                  ) : (
                    <span className="text-slate-500">尚可分配給其他分類 {money(unallocated)}</span>
                  )}
                </p>
              </div>
            )}
            <div className="mt-3 flex gap-2">
              <input type="number" value={overallInput} onChange={(e) => setOverallInput(e.target.value)} placeholder={`改預算（現為 ${money(overall.amount)}）`} className={`${field} flex-1`} />
              <button onClick={saveOverall} disabled={!Number(overallInput)} className="rounded-xl bg-slate-800 px-4 text-sm font-bold text-white disabled:opacity-40">更新</button>
            </div>
          </>
        ) : (
          <div className="mt-3 flex gap-2">
            <input type="number" value={overallInput} onChange={(e) => setOverallInput(e.target.value)} placeholder="設定每月總預算" className={`${field} flex-1`} />
            <button onClick={saveOverall} disabled={!Number(overallInput)} className="rounded-xl bg-indigo-600 px-4 text-sm font-bold text-white disabled:opacity-40">設定</button>
          </div>
        )}
      </div>

      {/* 分類預算 */}
      <div className="rounded-2xl bg-white ring-1 ring-slate-100 p-5 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-sm font-black text-slate-700">分類預算</p>
          {overall && catBudgets.length > 0 && (
            <span className={`text-xs font-semibold ${unallocated < 0 ? "text-red-500" : "text-slate-400"}`}>
              已分配 {money(catSum)} / {money(overall.amount)}
            </span>
          )}
        </div>
        <div className="space-y-3">
          {catBudgets.map((b) => {
            const spent = byCat[b.category] || 0;
            return (
              <div key={b.id}>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-slate-700">{emojiOf(b.category)} {b.category}</span>
                  <span className="flex items-center gap-2">
                    <span className={spent > b.amount ? "font-bold text-red-500" : "text-slate-500"}>{money(spent)} / {money(b.amount)}</span>
                    <button onClick={() => deleteBudget(b.id).then(onChanged)} className="text-xs text-slate-300 hover:text-red-500">✕</button>
                  </span>
                </div>
                <Bar spent={spent} amount={b.amount} />
              </div>
            );
          })}
          {catBudgets.length === 0 && <p className="text-sm text-slate-400">還沒有分類預算。可以幫特定分類(例如飲食)設上限。</p>}
          {catBudgets.length > 0 && otherCats.length > 0 && (
            <div className="rounded-xl border border-dashed border-slate-200 p-2.5">
              <button onClick={() => setOtherOpen((v) => !v)} className="flex w-full items-center justify-between gap-2 text-left text-sm">
                <span className="min-w-0 font-medium text-slate-700">
                  <span className={`mr-1 inline-block text-xs text-slate-400 transition ${otherOpen ? "rotate-90" : ""}`}>▸</span>
                  📦 其他分類 <span className="block text-xs font-normal text-slate-400 sm:inline">（沒設預算的 {otherCats.length} 個）</span>
                </span>
                <span className={`shrink-0 whitespace-nowrap tabular-nums ${otherLimit > 0 && otherSpent > otherLimit ? "font-bold text-red-500" : "text-slate-500"}`}>
                  {money(otherSpent)}{otherLimit > 0 && ` / ${money(otherLimit)}`}
                </span>
              </button>
              {otherLimit > 0 ? (
                <Bar spent={otherSpent} amount={otherLimit} />
              ) : (
                overall && otherSpent > 0 && (
                  <p className="mt-1 text-[11px] text-amber-600">總預算已經全分給上面的分類，這些花費沒有預算額度（會讓總預算提早用完）</p>
                )
              )}
              {otherOpen && (
                <ul className="mt-2 space-y-1">
                  {otherCats.map(([name, v]) => (
                    <li key={name || "(未分類)"} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-600">{emojiOf(name)} {name || "（未分類）"}</span>
                      <span className="flex items-center gap-2">
                        <span className="tabular-nums text-slate-700">{money(v)}</span>
                        {budgetableCats.some((c) => c.name === name) && (
                          <button onClick={() => setNewCat(name)} className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-600 hover:bg-indigo-100">設預算</button>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {catBudgets.length > 0 && (
            <p className="text-right text-[11px] text-slate-400">
              分類合計 {money(catBudgets.reduce((s, b) => s + (byCat[b.category] || 0), 0) + otherSpent)}＝本月支出 {money(expense)}
            </p>
          )}
        </div>

        {/* 新增分類預算 */}
        {budgetableCats.length > 0 && (
          <div className="mt-4 grid grid-cols-[1fr_auto] gap-2 border-t border-slate-100 pt-4 sm:flex">
            <select value={newCat} onChange={(e) => setNewCat(e.target.value)} className={`${field} col-span-2 min-w-0 sm:flex-1`}>
              <option value="">選分類…</option>
              {budgetableCats.map((c) => <option key={c.id} value={c.name}>{c.emoji} {c.name}</option>)}
            </select>
            <input type="number" value={newAmt} onChange={(e) => setNewAmt(e.target.value)} placeholder={overall ? `上限（可分配 ${money(Math.max(0, unallocated))}）` : "上限"} className={`${field} min-w-0 sm:w-44`} />
            <button onClick={addCatBudget} disabled={!newCat || !Number(newAmt)} className="rounded-xl bg-indigo-600 px-4 text-sm font-bold text-white disabled:opacity-40">＋</button>
          </div>
        )}
      </div>

      <p className="text-[11px] text-slate-400">超過預算時，會自動推播提醒到你的裝置（每月每項提醒一次）。</p>
    </div>
  );
}
