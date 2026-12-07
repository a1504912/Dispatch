import { useEffect, useMemo, useState } from "react";
import { listMembers, createMember, updateMember, deleteMember } from "../api/members";
import { listSplitBills, createSplitBill, updateSplitBill, deleteSplitBill } from "../api/splitbills";
import { listSettlements, createSettlement, deleteSettlement, offsetPreview } from "../api/settlements";
import { listAccounts } from "../api/accounts";
import { evalExpr, hasOperator } from "../calc";
import CalcButtons from "./CalcButtons.jsx";

const money = (n) => "$" + Math.round(n).toLocaleString("en-US");
const r2 = (n) => Math.round(n * 100) / 100;
const todayStr = () => {
  const d = new Date();
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const MEMBER_EMOJIS = ["🙂", "🧑", "👩", "👨", "🧒", "👵", "👴", "🐶", "🐱", "💼", "🎓", "🏠"];

// 依方法算出每個參與者分攤金額
function computeShares(method, parts, total, inputs) {
  const out = {};
  if (parts.length === 0) return out;
  if (method === "equal") {
    const base = r2(total / parts.length);
    parts.forEach((p) => (out[p] = base));
    out[parts[0]] = r2(base + (total - base * parts.length));
  } else if (method === "exact") {
    parts.forEach((p) => (out[p] = Number(inputs[p]) || 0));
  } else {
    const weights = parts.map((p) => Number(inputs[p]) || 0);
    const sumW = weights.reduce((a, b) => a + b, 0) || 1;
    let acc = 0;
    parts.forEach((p, i) => {
      out[p] = r2((total * weights[i]) / sumW);
      acc += out[p];
    });
    out[parts[0]] = r2(out[parts[0]] + (total - acc));
  }
  return out;
}

/* ---------------- 成員管理 ---------------- */
function MembersModal({ open, members, onClose, onChanged }) {
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("🙂");
  if (!open) return null;

  const field =
    "rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100";

  async function add() {
    if (!name.trim()) return;
    await createMember({ name: name.trim(), emoji });
    setName("");
    setEmoji("🙂");
    onChanged();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div className="flex max-h-[92vh] sm:max-h-[85vh] w-full max-w-sm flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-2xl pb-[env(safe-area-inset-bottom)] sm:pb-0rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 className="text-lg font-black text-slate-900">成員名單</h2>
          <button onClick={onClose} className="rounded-md px-2 text-slate-400 hover:text-slate-600">✕</button>
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-5 py-4">
          {members.length === 0 && <p className="py-6 text-center text-sm text-slate-400">還沒有成員，在下面新增。</p>}
          {members.map((m) => (
            <div key={m.id} className="flex items-center gap-2">
              <select
                value={m.emoji}
                onChange={(e) => updateMember(m.id, { name: m.name, emoji: e.target.value }).then(onChanged)}
                className="rounded-lg bg-slate-50 px-1.5 py-1.5 text-lg ring-1 ring-slate-200"
              >
                {MEMBER_EMOJIS.map((e) => <option key={e} value={e}>{e}</option>)}
              </select>
              <input
                defaultValue={m.name}
                onBlur={(e) => e.target.value.trim() && e.target.value !== m.name && updateMember(m.id, { name: e.target.value.trim(), emoji: m.emoji }).then(onChanged)}
                className={`${field} flex-1`}
              />
              <button
                onClick={() => window.confirm(`刪除成員「${m.name}」？`) && deleteMember(m.id).then(onChanged)}
                className="rounded-lg px-2 py-1.5 text-sm text-slate-300 hover:bg-red-50 hover:text-red-500"
              >🗑</button>
            </div>
          ))}
        </div>
        <div className="border-t border-slate-100 px-5 py-4">
          <div className="flex items-center gap-2">
            <select value={emoji} onChange={(e) => setEmoji(e.target.value)} className="rounded-lg bg-slate-50 px-1.5 py-1.5 text-lg ring-1 ring-slate-200">
              {MEMBER_EMOJIS.map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
            <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="新增成員名字" className={`${field} flex-1`} />
            <button onClick={add} disabled={!name.trim()} className="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-40">＋</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------- 新增分帳 ---------------- */
function SplitBillModal({ open, initial, members, expenseCats, itemsFor, onClose, onSaved }) {
  const [title, setTitle] = useState("");
  const [total, setTotal] = useState("");
  const [date, setDate] = useState(todayStr());
  const [category, setCategory] = useState("");
  const [payer, setPayer] = useState("self");
  const [method, setMethod] = useState("equal");
  const [checked, setChecked] = useState({}); // who -> bool
  const [inputs, setInputs] = useState({}); // who -> string (exact 金額 / shares 份數)
  const [offsets, setOffsets] = useState(() => new Set()); // 互抵：這筆要抵掉對方哪幾筆

  useEffect(() => {
    if (!open) return;
    if (initial) {
      // 編輯：帶入原本的內容；份數法存的是算好的金額，改用「各自指定」帶出每人金額
      let arr = [];
      try {
        arr = JSON.parse(initial.shares || "[]");
      } catch {
        arr = [];
      }
      const c = {};
      const w = {};
      arr.forEach((x) => {
        c[String(x.who)] = true;
        w[String(x.who)] = String(x.value ?? "");
      });
      setChecked(c);
      setInputs(w);
      setTitle(initial.title || "");
      setTotal(String(initial.total ?? ""));
      setDate(String(initial.date || todayStr()));
      setCategory(initial.category || "");
      setPayer(String(initial.payer || "self"));
      setMethod(initial.method === "equal" ? "equal" : "exact");
      setOffsets(new Set(parseIds(initial.offset_ids)));
      return;
    }
    // 預設只勾你自己，要跟誰分再自己勾（成員多時不要全部自動打勾）；份數各 1
    const c = { self: true };
    const w = { self: "1" };
    members.forEach((m) => {
      w[String(m.id)] = "1";
    });
    setChecked(c);
    setInputs(w);
    setTitle("");
    setTotal("");
    setDate(todayStr());
    setCategory("");
    setPayer("self");
    setMethod("equal");
    setOffsets(new Set());
  }, [open, members, initial]);

  if (!open) return null;

  const totalNum = evalExpr(total);
  const everyone = ["self", ...members.map((m) => String(m.id))];
  const parts = everyone.filter((w) => checked[w]);
  const shares = computeShares(method, parts, totalNum, inputs);
  const shareSum = parts.reduce((s, p) => s + (shares[p] || 0), 0);

  const nameOf = (who) => (who === "self" ? "你" : members.find((m) => String(m.id) === who)?.name || "?");
  const emojiOf = (who) => (who === "self" ? "🧑‍💻" : members.find((m) => String(m.id) === who)?.emoji || "🙂");

  const field =
    "rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-100";

  // 朋友先付、我有份 → 我欠他的這筆，可以指定抵掉他欠我的哪幾筆
  const myShare = payer !== "self" && checked.self ? shares.self || 0 : 0;
  const offsetCands = myShare > 0 && itemsFor ? itemsFor(payer, initial?.id) : [];
  const offsetPicked = offsetCands.filter((it) => offsets.has(it.id));
  const offsetSum = offsetPicked.reduce((a, it) => a + it.left, 0);
  const exactMismatch = method === "exact" && Math.abs(shareSum - totalNum) > 0.5;
  const canSave = title.trim() && totalNum > 0 && parts.length > 0 && !exactMismatch;

  async function save() {
    if (!canSave) return;
    const arr = parts.map((p) => ({ who: p, value: shares[p] || 0 }));
    const body = {
      title: title.trim(),
      total: totalNum,
      date,
      category,
      payer,
      method,
      shares: JSON.stringify(arr),
      note: initial?.note || "",
      offset_ids: offsetPicked.length ? JSON.stringify(offsetPicked.map((it) => it.id)) : null,
    };
    try {
      if (initial) await updateSplitBill(initial.id, body);
      else await createSplitBill(body);
    } catch (e) {
      window.alert(e?.response?.data?.detail || e.message || "儲存失敗");
      return;
    }
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div className="flex max-h-[92vh] sm:max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-2xl pb-[env(safe-area-inset-bottom)] sm:pb-0rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 className="text-lg font-black text-slate-900">{initial ? "編輯分帳" : "新增分帳"}</h2>
          <button onClick={onClose} className="rounded-md px-2 text-slate-400 hover:text-slate-600">✕</button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="項目，例：火鍋聚餐" className={`${field} w-full`} autoFocus />
          <div className="flex gap-2">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">$</span>
              <input type="text" inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="總金額（可算式）" className={`${field} w-full pl-6 text-lg font-bold`} />
              {hasOperator(total) && (
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-emerald-600">＝ {money(totalNum)}</span>
              )}
            </div>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${field} w-36`} />
          </div>
          <CalcButtons value={total} onChange={setTotal} />

          {expenseCats?.length > 0 && (
            <select value={category} onChange={(e) => setCategory(e.target.value)} className={`${field} w-full`}>
              <option value="">（不分類）</option>
              {expenseCats.map((c) => <option key={c.id ?? c.name} value={c.name}>{c.emoji} {c.name}</option>)}
            </select>
          )}

          {/* 誰付的 */}
          <div>
            <p className="mb-1 text-xs font-bold text-slate-500">誰付的</p>
            <div className="flex flex-wrap gap-1.5">
              {everyone.map((w) => (
                <button key={w} type="button" onClick={() => setPayer(w)}
                  className={`rounded-full px-3 py-1 text-sm font-medium transition ${payer === w ? "bg-slate-800 text-white" : "bg-slate-50 text-slate-600 ring-1 ring-slate-200"}`}>
                  {emojiOf(w)} {nameOf(w)}
                </button>
              ))}
            </div>
          </div>

          {/* 分法 */}
          <div className="flex rounded-xl bg-slate-100 p-1 text-sm font-medium">
            {[["equal", "平均分"], ["exact", "各自指定"], ["shares", "份數"]].map(([k, label]) => (
              <button key={k} type="button" onClick={() => setMethod(k)}
                className={`flex-1 rounded-lg px-2 py-1.5 transition ${method === k ? "bg-white text-slate-800 shadow-sm" : "text-slate-500"}`}>
                {label}
              </button>
            ))}
          </div>

          {/* 參與者 + 分攤 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-500">這筆錢算誰的（勾選要分攤的人）</p>
              {payer !== "self" && (
                <button type="button" onClick={() => { setChecked({ self: true }); setMethod("equal"); }}
                  className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-700 ring-1 ring-amber-200 hover:bg-amber-100">
                  💡 {nameOf(payer)} 幫我墊（全部算我的）
                </button>
              )}
            </div>
            {everyone.map((w) => (
              <div key={w} className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5">
                <input type="checkbox" checked={!!checked[w]} onChange={(e) => setChecked({ ...checked, [w]: e.target.checked })} className="h-4 w-4 accent-indigo-600" />
                <span className="flex-1 text-sm text-slate-700">{emojiOf(w)} {nameOf(w)}</span>
                {checked[w] && method === "exact" && (
                  <input type="number" inputMode="decimal" min="0" value={inputs[w] ?? ""} onChange={(e) => setInputs({ ...inputs, [w]: e.target.value })} placeholder="金額" className="w-24 rounded-md border border-slate-200 px-2 py-1 text-sm" />
                )}
                {checked[w] && method === "shares" && (
                  <input type="number" inputMode="numeric" min="0" value={inputs[w] ?? ""} onChange={(e) => setInputs({ ...inputs, [w]: e.target.value })} placeholder="份" className="w-16 rounded-md border border-slate-200 px-2 py-1 text-sm" />
                )}
                {checked[w] && (
                  <span className="w-16 shrink-0 text-right text-sm font-bold text-slate-700">{money(shares[w] || 0)}</span>
                )}
              </div>
            ))}
          </div>

          <p className={`text-right text-xs ${exactMismatch ? "text-red-500" : "text-slate-400"}`}>
            分攤合計 {money(shareSum)} / 總額 {money(totalNum)}
            {exactMismatch && "（需相符才能儲存）"}
          </p>

          {/* 存下去會變成怎樣：先講清楚誰欠誰，避免勾錯 */}
          {totalNum > 0 && parts.length > 0 && (() => {
            if (payer === "self") {
              const owe = parts.filter((p) => p !== "self" && (shares[p] || 0) > 0);
              return owe.length ? (
                <div className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800 ring-1 ring-emerald-100">
                  存檔後：{owe.map((p) => `${nameOf(p)} 欠你 ${money(shares[p])}`).join("、")}
                </div>
              ) : (
                <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">
                  ⚠ 只有你自己分攤，存了也沒有人欠錢。要別人還你的話，請勾他。
                </div>
              );
            }
            const mine = checked.self ? shares.self || 0 : 0;
            return mine > 0 ? (
              <div className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800 ring-1 ring-rose-100">
                存檔後：<b>你要還 {nameOf(payer)} {money(mine)}</b>
                <p className="mt-0.5 text-xs text-rose-600/80">你那一份會自動記成這天的一筆支出（算進本月支出和預算，不扣帳戶）；之後還錢時才從帳戶轉出。</p>
              </div>
            ) : (
              <div className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">
                ⚠ 你沒有勾「你」，這筆跟你無關，不會產生欠款。如果是 {nameOf(payer)} 幫你代墊，請勾「你」，或按上面的「全部算我的」。
              </div>
            );
          })()}

          {/* 互抵：自己選要抵掉對方欠你的哪幾筆 */}
          {offsetCands.length > 0 && (
            <div className="rounded-xl border border-slate-200 p-2.5">
              <p className="text-xs font-bold text-slate-600">
                要抵掉 {nameOf(payer)} 欠你的哪幾筆？
                <span className="font-normal text-slate-400">（不選＝從最早的開始抵）</span>
              </p>
              <div className="mt-1.5 max-h-40 space-y-1 overflow-y-auto">
                {offsetCands.map((it) => (
                  <label key={it.id} className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-sm ${offsets.has(it.id) ? "bg-indigo-50" : "hover:bg-slate-50"}`}>
                    <input type="checkbox" checked={offsets.has(it.id)} className="h-4 w-4 accent-indigo-600"
                      onChange={() => setOffsets((o) => { const n = new Set(o); n.has(it.id) ? n.delete(it.id) : n.add(it.id); return n; })} />
                    <span className="w-11 shrink-0 text-xs tabular-nums text-slate-400">{it.date.slice(5).replace("-", "/")}</span>
                    <span className="min-w-0 flex-1 truncate text-slate-700">{it.title}</span>
                    {it.partial && <span className="text-[10px] text-amber-600">剩</span>}
                    <b className="shrink-0 tabular-nums text-slate-700">{money(it.left)}</b>
                  </label>
                ))}
              </div>
              {offsetPicked.length > 0 && (
                <p className="mt-1.5 text-[11px] text-indigo-600">
                  {offsetSum >= myShare
                    ? `你的 ${money(myShare)} 會抵掉勾選的項目（共 ${money(offsetSum)}，抵完還剩 ${money(offsetSum - myShare)} 要 ${nameOf(payer)} 還你）`
                    : `勾選的共 ${money(offsetSum)} 會全部抵掉，你還剩 ${money(myShare - offsetSum)} 會再從最早的開始抵`}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-5 py-4">
          <button onClick={onClose} className="rounded-xl px-4 py-2 text-sm font-medium text-slate-500 hover:bg-slate-100">取消</button>
          <button onClick={save} disabled={!canSave} className="rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 px-5 py-2 text-sm font-bold text-white shadow-md shadow-indigo-200 transition hover:brightness-110 active:scale-95 disabled:opacity-40 disabled:shadow-none">
            儲存
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------- 結算/沖帳 ---------------- */
function SettleModal({ target, accounts, items = [], onClose, onSaved }) {
  const net = target.net;
  const dir = net > 0 ? "in" : "out"; // in：對方還你；out：你還對方
  const billItems = items.filter((it) => it.id != null);
  // 這次還哪幾筆（不選＝從最早的開始抵）
  const [picked, setPicked] = useState(() => new Set(target.preselect || []));
  const pickedSum = billItems.filter((it) => picked.has(it.id)).reduce((x, it) => x + it.left, 0);
  const [amount, setAmount] = useState(String(Math.round(picked.size ? pickedSum : Math.abs(net))));
  function togglePick(id) {
    const next = new Set(picked);
    next.has(id) ? next.delete(id) : next.add(id);
    setPicked(next);
    const sum = billItems.filter((it) => next.has(it.id)).reduce((x, it) => x + it.left, 0);
    setAmount(String(Math.round(next.size ? sum : Math.abs(net))));
  }
  const pickedIds = billItems.filter((it) => picked.has(it.id)).map((it) => it.id);
  const [date, setDate] = useState(todayStr());
  const [method, setMethod] = useState(dir === "in" ? "income" : "pay");
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(null); // 沖銷支出會扣回哪些分類
  const amtNum = evalExpr(amount);
  useEffect(() => {
    if (method !== "offset" || !(amtNum > 0)) return setPreview(null);
    let alive = true;
    const t = setTimeout(() => offsetPreview(target.id, amtNum, pickedIds).then((p) => alive && setPreview(p)).catch(() => alive && setPreview(null)), 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [method, amtNum, target.id, pickedIds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  const inMethods = [
    ["income", "記為收入", "還款當成一筆收入"],
    ["offset", "沖銷支出", "扣回原本的支出（負支出）"],
    ["none", "不記帳", "只把帳清掉，不進記帳"],
  ];
  const outMethods = [
    ["pay", "從帳戶付出", "錢從帳戶轉出去；你那份當初已記成支出，不會重算"],
    ["expense", "記為支出", "舊的分帳（你那份沒有先記成支出）才用"],
    ["none", "不記帳", "只把帳清掉，不進記帳"],
  ];
  const methods = dir === "in" ? inMethods : outMethods;
  const needAccount = method !== "none";

  const field =
    "rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-100";

  async function save() {
    const amt = evalExpr(amount);
    if (!amt || amt <= 0 || saving) return;
    setSaving(true);
    try {
      await createSettlement({
        member_id: target.id,
        amount: amt,
        direction: dir,
        date,
        method,
        account_id: needAccount ? accountId : null,
        note: "",
        bill_ids: pickedIds.length ? JSON.stringify(pickedIds) : null,
      });
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div className="flex max-h-[92vh] w-full max-w-sm flex-col rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 className="text-lg font-black text-slate-900">{dir === "in" ? "收款結清" : "還款結清"}</h2>
          <button onClick={onClose} className="rounded-md px-2 text-slate-400 hover:text-slate-600">✕</button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <p className="text-sm text-slate-600">
            {target.emoji} <b>{target.name}</b>
            {dir === "in" ? ` 欠你 ${money(Math.abs(net))}` : `：你欠 ${money(Math.abs(net))}`}
          </p>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">$</span>
              <input type="text" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${field} w-full pl-7 text-lg font-bold`} />
              {hasOperator(amount) && (
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-bold text-emerald-600">＝ {money(evalExpr(amount))}</span>
              )}
            </div>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${field} w-36`} />
          </div>
          <CalcButtons value={amount} onChange={setAmount} />

          {billItems.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-bold text-slate-500">
                這次{dir === "in" ? "收" : "還"}哪幾筆？<span className="font-normal text-slate-400">（不選＝從最早的開始抵）</span>
              </p>
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-1.5">
                {billItems.map((it) => (
                  <label key={it.id} className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs ${picked.has(it.id) ? "bg-indigo-50" : "hover:bg-slate-50"}`}>
                    <input type="checkbox" checked={picked.has(it.id)} onChange={() => togglePick(it.id)} className="h-3.5 w-3.5 accent-indigo-600" />
                    <span className="w-10 shrink-0 tabular-nums text-slate-400">{it.date.slice(5).replace("-", "/")}</span>
                    <span className="min-w-0 flex-1 truncate text-slate-700">{it.title}</span>
                    {it.partial && <span className="shrink-0 text-[10px] text-amber-600">剩</span>}
                    <b className="shrink-0 tabular-nums text-slate-800">{money(it.left)}</b>
                  </label>
                ))}
              </div>
              {picked.size > 0 && (
                <p className="mt-1 text-[11px] text-indigo-600">
                  已選 {picked.size} 筆共 {money(pickedSum)}，金額已自動帶入（可以改，少給就先抵選的那幾筆）
                </p>
              )}
            </div>
          )}

          <div>
            <p className="mb-1 text-xs font-bold text-slate-500">記帳方式</p>
            <div className="space-y-1.5">
              {methods.map(([k, label, desc]) => (
                <button key={k} type="button" onClick={() => setMethod(k)}
                  className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left transition ${method === k ? "border-indigo-400 bg-indigo-50" : "border-slate-200 hover:bg-slate-50"}`}>
                  <span className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 ${method === k ? "border-indigo-500 bg-indigo-500" : "border-slate-300"}`} />
                  <span className="min-w-0">
                    <span className="text-sm font-semibold text-slate-800">{label}</span>
                    <span className="block text-[11px] text-slate-400">{desc}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>

          {method === "offset" && preview?.length > 0 && (
            <div className="rounded-xl bg-indigo-50/70 px-3 py-2 text-xs text-indigo-800">
              <p className="mb-1 font-bold">會扣回原本的支出分類：</p>
              {preview.map((p, i) => (
                <p key={i} className="flex justify-between gap-2">
                  <span className="min-w-0 truncate">
                    {p.category}{p.subcategory && `・${p.subcategory}`}
                    {p.titles?.filter(Boolean).length > 0 && <span className="text-indigo-500">（{p.titles.filter(Boolean).join("、")}）</span>}
                  </span>
                  <b className="shrink-0">-{money(p.amount)}</b>
                </p>
              ))}
            </div>
          )}

          {needAccount && accounts.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-bold text-slate-500">{dir === "in" ? "款項進哪個帳戶" : "從哪個帳戶付"}</p>
              <select value={accountId ?? ""} onChange={(e) => setAccountId(Number(e.target.value))} className={`${field} w-full`}>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.emoji} {a.name}</option>)}
              </select>
            </div>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-5 py-4">
          <button onClick={onClose} className="rounded-xl px-4 py-2 text-sm font-medium text-slate-500 hover:bg-slate-100">取消</button>
          <button onClick={save} disabled={!evalExpr(amount) || saving} className="rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 px-5 py-2 text-sm font-bold text-white shadow-md shadow-indigo-200 transition hover:brightness-110 active:scale-95 disabled:opacity-40">
            {saving ? "處理中…" : "確認結清"}
          </button>
        </div>
      </div>
    </div>
  );
}

const parseIds = (raw) => {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.map(Number) : [];
  } catch {
    return [];
  }
};

/**
 * 某個人「目前還欠的項目」：有指定還哪幾筆的還款先扣那幾筆，
 * 其餘的還款（和反方向的帳）照時間先抵最早的帳，剩下沒抵完的就是還欠的。
 * sign > 0：對方欠你（列對方該付的分帳）；sign < 0：你欠對方（列你該付的分帳）。
 */
function outstandingItems(who, bills, settlements, sign, other = "對方") {
  const plus = []; // 讓「欠款」增加的項目
  const pool = []; // 沒指定項目、從最早開始抵的來源 {date, label, amt, bid}
  const targeted = []; // 指定抵哪幾筆的 [ids, amt, date, label]
  let paid = 0;
  const md = (d) => String(d).slice(5).replace("-", "/");
  for (const bill of bills) {
    let shares = [];
    try {
      shares = JSON.parse(bill.shares || "[]");
    } catch {
      shares = [];
    }
    const smap = {};
    shares.forEach((x) => (smap[String(x.who)] = Number(x.value) || 0));
    let v = 0; // 正＝對方欠你
    if (bill.payer === "self") v = smap[who] || 0;
    else if (String(bill.payer) === who) v = -(smap.self || 0);
    if (!v) continue;
    const signed = v * sign;
    const offs = parseIds(bill.offset_ids);
    if (signed > 0) plus.push({ id: bill.id, date: String(bill.date), title: bill.title, category: bill.category, amount: signed, total: bill.total, left: signed, used: [], offs });
    else {
      // 反方向的帳（例：對方欠你，但這筆是對方先幫你付）→ 互相抵掉；有指定就抵指定的那幾筆
      const label = `${bill.title}・${bill.payer === "self" ? "你" : other}先付互抵`;
      if (offs.length) targeted.push([offs, -signed, String(bill.date), label, bill.id]);
      else pool.push({ date: String(bill.date), label, amt: -signed, bid: bill.id });
      paid += -signed;
    }
  }
  for (const st of settlements) {
    if (String(st.member_id) !== who) continue;
    const v = (st.direction === "in" ? -st.amount : st.amount) * sign;
    if (v > 0) plus.push({ date: String(st.date), title: st.direction === "in" ? "收款超過的部分" : "你先付給對方", amount: v, left: v, settlement: true, used: [] });
    else {
      paid += -v;
      const label = `${md(st.date)} ${st.direction === "in" ? "收款" : "還款"}`;
      const ids = parseIds(st.bill_ids);
      if (ids.length) targeted.push([ids, -v, String(st.date), label]);
      else pool.push({ date: String(st.date), label, amt: -v });
    }
  }
  plus.sort((a, b) => a.date.localeCompare(b.date) || (a.id ?? 0) - (b.id ?? 0));
  // 指定項目的還款：先扣那幾筆，用不完的併進「從最早開始抵」
  targeted.sort((a, b) => a[2].localeCompare(b[2]));
  for (const [ids, amt, date, label, bid] of targeted) {
    let m = amt;
    for (const it of plus) {
      if (m <= 0) break;
      if (it.id == null || !ids.includes(it.id)) continue;
      const use = Math.min(it.left, m);
      if (use > 0.004) it.used.push({ label: bid != null ? `${label}・指定` : `${label}（指定這筆）`, amt: use });
      it.left -= use;
      m -= use;
    }
    if (m > 0.004) pool.push({ date, label, amt: m, bid });
  }
  pool.sort((a, b) => a.date.localeCompare(b.date));
  // 反過來：這筆自己指定要被對方哪幾筆抵（從另一個方向看同一組互抵，兩邊算式才一致）
  for (const it of plus) {
    if (!it.offs?.length) continue;
    for (const src of pool) {
      if (it.left <= 0.004) break;
      if (src.bid == null || !it.offs.includes(src.bid) || src.amt <= 0.004) continue;
      const use = Math.min(it.left, src.amt);
      it.left -= use;
      src.amt -= use;
      it.used.push({ label: `${src.label}・指定`, amt: use });
    }
  }
  // 其餘照時間：最早的錢先抵最早的帳（記下每一筆是被誰抵掉的，畫面上看得到算式）
  let pi = 0;
  for (const it of plus) {
    while (it.left > 0.004 && pi < pool.length) {
      const src = pool[pi];
      if (src.amt <= 0.004) {
        pi++;
        continue;
      }
      const use = Math.min(it.left, src.amt);
      it.left -= use;
      src.amt -= use;
      if (use > 0.004) it.used.push({ label: src.label, amt: use });
      if (src.amt <= 0.004) pi++;
    }
  }
  const all = plus.map((it) => {
    const left = r2(it.left);
    const partial = it.left < it.amount - 0.004;
    return { ...it, left, partial, status: left < 0.5 ? "paid" : partial ? "partial" : "unpaid", sign };
  });
  const out = all.filter((it) => it.left >= 0.5);
  return { items: out.reverse(), all: all.reverse(), paid: r2(paid) }; // 新的在上面
}

function PersonChip({ active, onClick, label, sub, tone }) {
  const color = tone === "in" ? "text-emerald-600" : tone === "out" ? "text-red-500" : "text-slate-400";
  return (
    <button onClick={onClick}
      className={`shrink-0 rounded-xl px-3 py-1.5 text-left transition ${active ? "bg-slate-900 text-white shadow" : "bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"}`}>
      <span className="block whitespace-nowrap text-sm font-bold">{label}</span>
      <span className={`block whitespace-nowrap text-[11px] font-semibold ${active ? "text-slate-300" : color}`}>{sub}</span>
    </button>
  );
}

function StatusBadge({ status }) {
  const [cls, label] =
    status === "paid" ? ["bg-slate-100 text-slate-400", "已還"] : status === "partial" ? ["bg-amber-100 text-amber-700", "還一部分"] : ["bg-rose-50 text-rose-500", "未還"];
  return <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${cls}`}>{label}</span>;
}

/* ---------------- 主畫面 ---------------- */
export default function SplitBills({ expenseCats = [] }) {
  const [members, setMembers] = useState([]);
  const [bills, setBills] = useState([]);
  const [settlements, setSettlements] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [membersOpen, setMembersOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [settleFor, setSettleFor] = useState(null); // {id,name,emoji,net}
  const [editBill, setEditBill] = useState(null); // 正在編輯的分帳單
  const [picks, setPicks] = useState(() => new Set()); // 勾的分帳（要先還的）
  // 篩選：看誰、看什麼、狀態、關鍵字、月份
  const [person, setPerson] = useState("all");
  const [view, setView] = useState("items"); // items 欠款項目 / pays 還款紀錄 / bills 分帳單
  const [status, setStatus] = useState("open"); // open 未還清 / all 全部 / paid 已還清
  const [q, setQ] = useState("");
  const [month, setMonth] = useState("");

  function reload() {
    setLoading(true);
    Promise.all([listMembers(), listSplitBills(), listSettlements(), listAccounts()])
      .then(([m, b, s, a]) => {
        setMembers(m);
        setBills(b);
        setSettlements(s);
        setAccounts(a);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }
  useEffect(() => {
    reload();
  }, []);

  const nameOf = (who) => (who === "self" ? "你" : members.find((m) => String(m.id) === String(who))?.name || "（已刪成員）");
  const emojiOf = (who) => (who === "self" ? "🧑‍💻" : members.find((m) => String(m.id) === String(who))?.emoji || "🙂");

  // 誰欠誰：正數＝對方欠你
  const balances = useMemo(() => {
    const net = {};
    for (const bill of bills) {
      let shares = [];
      try {
        shares = JSON.parse(bill.shares || "[]");
      } catch {
        shares = [];
      }
      const smap = {};
      shares.forEach((s) => (smap[String(s.who)] = Number(s.value) || 0));
      if (bill.payer === "self") {
        Object.entries(smap).forEach(([who, val]) => {
          if (who !== "self") net[who] = r2((net[who] || 0) + val);
        });
      } else {
        const selfShare = smap.self || 0;
        if (selfShare) net[bill.payer] = r2((net[bill.payer] || 0) - selfShare);
      }
    }
    // 扣掉已結算：in（對方還你）減少對方欠你；out（你還對方）增加
    for (const s of settlements) {
      const key = String(s.member_id);
      const delta = s.direction === "in" ? -s.amount : s.amount;
      net[key] = r2((net[key] || 0) + delta);
    }
    return net;
  }, [bills, settlements]);

  // 每人差額先四捨五入到元；上方總額、欠誰、下方結算清單都用這一份，不會互相矛盾
  // （例：平均分帳除不盡，欠三個人各 0.3 元 → 都算 0，不會總額顯示 $1 卻說結清）
  const rounded = Object.entries(balances)
    .map(([who, v]) => [who, Math.round(v)])
    .filter(([, v]) => v !== 0);
  const owedList = rounded.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const oweList = rounded.filter(([, v]) => v < 0).sort((a, b) => a[1] - b[1]);
  const owedToYou = owedList.reduce((sum, [, v]) => sum + v, 0);
  const youOwe = oweList.reduce((sum, [, v]) => sum - v, 0);
  const whoText = (list) => list.map(([who, v]) => `${nameOf(who)} ${money(Math.abs(v))}`).join("、");

  // 有往來的人（欠款大的排前面，結清的放後面）
  const people = useMemo(() => {
    const set = new Set();
    for (const b of bills) {
      if (b.payer !== "self") set.add(String(b.payer));
      try {
        JSON.parse(b.shares || "[]").forEach((x) => String(x.who) !== "self" && set.add(String(x.who)));
      } catch {
        /* 壞資料略過 */
      }
    }
    settlements.forEach((x) => set.add(String(x.member_id)));
    return [...set].sort((a, b) => Math.abs(Math.round(balances[b] || 0)) - Math.abs(Math.round(balances[a] || 0)));
  }, [bills, settlements, balances]);
  const netOf = (who) => Math.round(balances[who] || 0);
  const itemsCache = useMemo(() => ({}), [bills, settlements]); // eslint-disable-line react-hooks/exhaustive-deps
  // 一個人的所有項目（他要給你的＋你要給他的），各自算出還了多少
  function itemsOf(who) {
    if (!itemsCache[who]) {
      const a = outstandingItems(who, bills, settlements, 1, nameOf(who)).all;
      const b = outstandingItems(who, bills, settlements, -1, nameOf(who)).all;
      itemsCache[who] = [...a, ...b].filter((it) => !it.settlement || it.status !== "paid").sort((x, y) => y.date.localeCompare(x.date));
    }
    return itemsCache[who];
  }
  const kw = q.trim().toLowerCase();
  const itemPass = (it) =>
    (status === "all" || (status === "open" ? it.status !== "paid" : it.status === "paid")) &&
    (!month || it.date.startsWith(month)) &&
    (!kw || String(it.title || "").toLowerCase().includes(kw));
  const months = useMemo(() => {
    const set = new Set();
    bills.forEach((b) => set.add(String(b.date).slice(0, 7)));
    settlements.forEach((x) => set.add(String(x.date).slice(0, 7)));
    return [...set].sort().reverse();
  }, [bills, settlements]);
  const paysShown = settlements.filter((x) => (person === "all" || String(x.member_id) === person) && (!month || String(x.date).startsWith(month)));
  const billsShown = bills.filter((b) => {
    if (month && !String(b.date).startsWith(month)) return false;
    if (kw && !String(b.title || "").toLowerCase().includes(kw)) return false;
    if (person === "all") return true;
    if (String(b.payer) === person) return true;
    try {
      return JSON.parse(b.shares || "[]").some((x) => String(x.who) === person);
    } catch {
      return false;
    }
  });
  function pickPerson(who) {
    setPerson(who);
    setPicks(new Set());
  }

  // 欠款項目裡直接刪（誤記的分帳）：整張分帳單一起刪，綁著的記帳保留
  async function removeItem(it) {
    const bill = bills.find((b) => b.id === it.id);
    if (!bill) return;
    let others = [];
    try {
      others = JSON.parse(bill.shares || "[]").filter((x) => x.who !== "self").map((x) => nameOf(String(x.who)));
    } catch {
      others = [];
    }
    const multi = others.length > 1 ? `\n這張分帳單有 ${others.join("、")}，大家的這筆都會一起刪掉。` : "";
    if (!window.confirm(`刪除分帳「${bill.title}」（整筆 ${money(bill.total)}）？${multi}\n\n記帳那筆會保留，只是不再算分帳；已經收過的款不會動。`)) return;
    await deleteSplitBill(bill.id);
    reload();
  }

  async function handleDeleteBill(bill) {
    if (!window.confirm(`刪除分帳「${bill.title}」？`)) return;
    await deleteSplitBill(bill.id);
    reload();
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:gap-2 sm:space-y-0">
        {/* 手機：兩塊小卡；桌面：一行字 */}
        <div className="grid grid-cols-2 gap-2 text-sm sm:flex sm:flex-wrap sm:gap-x-4 sm:gap-y-1">
          <div className="min-w-0 rounded-2xl bg-white px-3 py-2 shadow-sm ring-1 ring-slate-100 sm:rounded-none sm:bg-transparent sm:p-0 sm:shadow-none sm:ring-0">
            <span className="block text-[11px] text-slate-400 sm:inline sm:text-sm sm:text-slate-800">別人共欠你 </span>
            <b className="text-lg text-emerald-600 sm:text-sm">{money(owedToYou)}</b>
            {owedList.length > 0 && <span className="block truncate text-[11px] text-slate-500 sm:ml-1 sm:inline sm:text-xs">（{whoText(owedList)}）</span>}
          </div>
          <div className="min-w-0 rounded-2xl bg-white px-3 py-2 shadow-sm ring-1 ring-slate-100 sm:rounded-none sm:bg-transparent sm:p-0 sm:shadow-none sm:ring-0">
            <span className="block text-[11px] text-slate-400 sm:inline sm:text-sm sm:text-slate-800">你共欠 </span>
            <b className="text-lg text-red-500 sm:text-sm">{money(youOwe)}</b>
            {oweList.length > 0 && <span className="block truncate text-[11px] text-slate-500 sm:ml-1 sm:inline sm:text-xs">（欠 {whoText(oweList)}）</span>}
          </div>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setMembersOpen(true)} className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-bold text-slate-600 shadow-sm transition hover:bg-slate-50">
            👥 成員
          </button>
          <button onClick={() => setAddOpen(true)} className="flex-1 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 px-4 py-2 text-sm font-bold text-white shadow-md shadow-indigo-200 transition hover:brightness-110 active:scale-95 sm:flex-none">
            ＋ 新增分帳
          </button>
        </div>
      </div>

      {/* 人：點一個人只看他的 */}
      {!loading && people.length > 0 && (
        <div className="no-scrollbar -mx-3 flex gap-1.5 overflow-x-auto px-3 pb-1 sm:-mx-1 sm:px-1">
          <PersonChip active={person === "all"} onClick={() => pickPerson("all")} label="👥 全部" sub={`${people.length} 人`} />
          {people.map((who) => {
            const v = netOf(who);
            return (
              <PersonChip key={who} active={person === who} onClick={() => pickPerson(who)}
                label={`${emojiOf(who)} ${nameOf(who)}`}
                sub={v > 0 ? `欠你 ${money(v)}` : v < 0 ? `你欠 ${money(-v)}` : "結清 ✓"}
                tone={v > 0 ? "in" : v < 0 ? "out" : "done"} />
            );
          })}
        </div>
      )}

      {/* 篩選列 */}
      {!loading && (bills.length > 0 || settlements.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-white p-2.5 shadow-sm ring-1 ring-slate-100">
          <div className="flex rounded-xl bg-slate-100 p-0.5 text-xs font-semibold">
            {[["items", "欠款項目"], ["pays", "還款紀錄"], ["bills", "分帳單"]].map(([k, l]) => (
              <button key={k} onClick={() => setView(k)} className={`rounded-lg px-2.5 py-1 transition ${view === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{l}</button>
            ))}
          </div>
          {view === "items" && (
            <div className="flex rounded-xl bg-slate-100 p-0.5 text-xs font-semibold">
              {[["open", "未還清"], ["paid", "已還清"], ["all", "全部"]].map(([k, l]) => (
                <button key={k} onClick={() => setStatus(k)} className={`rounded-lg px-2.5 py-1 transition ${status === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700"}`}>{l}</button>
              ))}
            </div>
          )}
          <select value={month} onChange={(e) => setMonth(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600">
            <option value="">全部月份</option>
            {months.map((m) => <option key={m} value={m}>{m.replace("-", " 年 ")} 月</option>)}
          </select>
          {view !== "pays" && (
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 搜尋項目名稱" className="min-w-[8rem] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs outline-none focus:border-indigo-400 focus:bg-white" />
          )}
        </div>
      )}

      {loading ? (
        <p className="py-12 text-center text-sm text-slate-400">載入中…</p>
      ) : bills.length === 0 && settlements.length === 0 ? (
        <p className="rounded-2xl bg-slate-50 py-12 text-center text-sm text-slate-400">
          還沒有分帳紀錄。先到「👥 成員」加人，再按「＋ 新增分帳」。
        </p>
      ) : view === "items" ? (
        <div className="space-y-3">
          {(person === "all" ? people : [person]).map((who) => {
            const v = netOf(who);
            const rows = itemsOf(who).filter(itemPass);
            if (person === "all" && rows.length === 0) return null;
            const canSettle = who !== "self" && members.some((m) => String(m.id) === who);
            const pickable = rows.filter((it) => it.id != null && it.status !== "paid" && it.sign > 0 === v > 0);
            const picked = pickable.filter((it) => picks.has(`${who}:${it.id}`));
            const shown = person === "all" ? rows.slice(0, 5) : rows;
            const sumLeft = rows.reduce((x, it) => x + (it.sign > 0 ? it.left : -it.left), 0);
            return (
              <div key={who} className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-100 sm:p-4">
                <div className="mb-2 flex items-center gap-2">
                  <button onClick={() => pickPerson(who)} className="min-w-0 flex-1 text-left">
                    <p className="font-black text-slate-800">{emojiOf(who)} {nameOf(who)}</p>
                    <p className="text-xs text-slate-400">
                      {status === "paid" ? `已還清 ${rows.length} 筆` : `${rows.length} 筆${status === "open" ? "未還清" : ""}`}
                      {status !== "paid" && sumLeft !== 0 && `，合計 ${money(Math.abs(sumLeft))}`}
                    </p>
                  </button>
                  <span className={`shrink-0 text-sm font-bold ${v > 0 ? "text-emerald-600" : v < 0 ? "text-red-500" : "text-slate-400"}`}>
                    {v > 0 ? `欠你 ${money(v)}` : v < 0 ? `你欠 ${money(-v)}` : "結清"}
                  </span>
                  {canSettle && v !== 0 && (
                    <button onClick={() => setSettleFor({ id: Number(who), name: nameOf(who), emoji: emojiOf(who), net: v })}
                      className="shrink-0 rounded-full bg-slate-800 px-3 py-1 text-xs font-bold text-white transition hover:bg-slate-700 active:scale-95">
                      {v > 0 ? "收款" : "還款"}
                    </button>
                  )}
                </div>
                {rows.length === 0 ? (
                  <p className="py-3 text-center text-xs text-slate-400">沒有符合的項目</p>
                ) : (
                  <div className="divide-y divide-slate-50 rounded-xl ring-1 ring-slate-100">
                    {shown.map((it, i) => {
                      const key = `${who}:${it.id}`;
                      const canPick = canSettle && pickable.includes(it);
                      return (
                        <div key={i} className="group/row flex gap-2.5 px-3 py-2.5 text-sm">
                          {canPick ? (
                            <input type="checkbox" checked={picks.has(key)} title="勾起來＝這次收／還這筆"
                              onChange={() => setPicks((p) => { const n = new Set(p); n.has(key) ? n.delete(key) : n.add(key); return n; })}
                              className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-600" />
                          ) : (
                            <span className="w-4 shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            {/* 第一行：項目 ＋ 金額 */}
                            <div className="flex items-baseline gap-2">
                              <p className={`min-w-0 flex-1 truncate font-semibold ${it.status === "paid" ? "text-slate-400" : "text-slate-800"}`}>{it.title}</p>
                              <b className={`shrink-0 text-[15px] tabular-nums ${it.status === "paid" ? "text-slate-300 line-through" : it.sign > 0 ? "text-emerald-600" : "text-red-500"}`}>
                                {money(it.status === "paid" ? it.amount : it.left)}
                              </b>
                            </div>
                            {/* 第二行：日期・誰給誰・狀態・動作 */}
                            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                              <span className="shrink-0 tabular-nums">{it.date.slice(5).replace("-", "/")}</span>
                              <span className="min-w-0 truncate">
                                {it.sign > 0 ? `${nameOf(who)} 要給你` : `你要給 ${nameOf(who)}`} {money(it.amount)}
                                {it.total != null && it.total !== it.amount && `・整筆 ${money(it.total)}`}
                              </span>
                              <span className="ml-auto flex shrink-0 items-center gap-0.5">
                                <StatusBadge status={it.status} />
                                {it.id != null && (
                                  <>
                                    <button onClick={() => setEditBill(bills.find((b) => b.id === it.id) || null)} className="rounded-md px-1.5 py-0.5 text-xs text-slate-400 transition hover:bg-indigo-50 hover:text-indigo-600 md:opacity-0 md:group-hover/row:opacity-100" title="編輯這筆分帳">✏️</button>
                                    <button onClick={() => removeItem(it)} className="rounded-md px-1.5 py-0.5 text-xs text-slate-400 transition hover:bg-rose-50 hover:text-rose-500 md:opacity-0 md:group-hover/row:opacity-100" title="刪除這筆分帳">🗑</button>
                                  </>
                                )}
                              </span>
                            </div>
                            {/* 被抵掉的算式：一行一筆，手機上才不會擠成直條 */}
                            {it.used?.some((u) => u.amt >= 0.5) && it.status !== "unpaid" && (
                              <div className={`mt-1.5 rounded-lg px-2.5 py-1.5 text-[11px] leading-5 ${it.status === "partial" ? "bg-amber-50 text-amber-800" : "bg-slate-50 text-slate-500"}`} title="這筆被哪些錢抵掉">
                                <div className="flex justify-between gap-2"><span>原本</span><span className="tabular-nums">{money(it.amount)}</span></div>
                                {/* 不到 1 元的零頭（以前收款除不盡剩的幾毛）不列，免得出現「− $0」 */}
                                {it.used.filter((u) => u.amt >= 0.5).map((u, k) => (
                                  <div key={k} className="flex justify-between gap-2">
                                    <span className="min-w-0 truncate opacity-80">− {u.label}</span>
                                    <span className="shrink-0 tabular-nums">−{money(u.amt)}</span>
                                  </div>
                                ))}
                                <div className="mt-0.5 flex justify-between gap-2 border-t border-current/10 pt-0.5 font-bold"><span>{it.status === "paid" ? "已抵完" : "還剩"}</span><span className="tabular-nums">{money(it.left)}</span></div>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {person === "all" && rows.length > shown.length && (
                  <button onClick={() => pickPerson(who)} className="mt-1.5 w-full rounded-lg py-1 text-xs font-semibold text-indigo-600 hover:bg-indigo-50">看 {nameOf(who)} 全部 {rows.length} 筆 →</button>
                )}
                {picked.length > 0 && (
                  <button
                    onClick={() => setSettleFor({ id: Number(who), name: nameOf(who), emoji: emojiOf(who), net: v, preselect: picked.map((it) => it.id) })}
                    className="mt-2 w-full rounded-lg bg-indigo-600 py-2 text-xs font-bold text-white transition hover:bg-indigo-700 active:scale-[.98]">
                    {v > 0 ? "收" : "還"}勾選的 {picked.length} 筆 {money(picked.reduce((x, it) => x + it.left, 0))}
                  </button>
                )}
              </div>
            );
          })}
          {(person === "all" ? people : [person]).every((who) => itemsOf(who).filter(itemPass).length === 0) && person === "all" && (
            <p className="rounded-2xl bg-slate-50 py-10 text-center text-sm text-slate-400">{status === "open" ? "目前都結清了 🎉" : "沒有符合的項目"}</p>
          )}
        </div>
      ) : view === "pays" ? (
        <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100">
          <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
            <span className="text-sm font-black text-slate-700">還款紀錄</span>
            <span>
              {paysShown.length} 筆・收 <b className="text-emerald-600">{money(paysShown.filter((x) => x.direction === "in").reduce((t, x) => t + x.amount, 0))}</b>
              {paysShown.some((x) => x.direction !== "in") && <>・付 <b className="text-red-500">{money(paysShown.filter((x) => x.direction !== "in").reduce((t, x) => t + x.amount, 0))}</b></>}
            </span>
          </div>
          {paysShown.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">沒有符合的還款</p>
          ) : (
            <div className="divide-y divide-slate-50">
              {paysShown.map((st) => {
                const methodLabel = { income: "記收入", offset: "沖銷支出", expense: "記支出", pay: "帳戶付出", none: "未記帳" }[st.method] || "";
                const ids = parseIds(st.bill_ids);
                const titles = ids.map((id) => bills.find((b) => b.id === id)?.title).filter(Boolean);
                return (
                  <div key={st.id} className="group flex items-center gap-2 py-2 text-sm">
                    <span className="w-12 shrink-0 text-xs tabular-nums text-slate-400">{String(st.date).slice(5).replace("-", "/")}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-slate-700">{st.direction === "in" ? "收" : "付"} {emojiOf(String(st.member_id))} {nameOf(String(st.member_id))}</span>
                      <span className="block truncate text-[11px] text-slate-400">{methodLabel}{titles.length > 0 && `・指定：${titles.join("、")}`}</span>
                    </span>
                    <b className={`shrink-0 tabular-nums ${st.direction === "in" ? "text-emerald-600" : "text-red-500"}`}>{money(st.amount)}</b>
                    <button
                      onClick={async () => {
                        if (!window.confirm("撤銷這筆還款？（連同它建立的記帳也會刪除）")) return;
                        await deleteSettlement(st.id);
                        reload();
                      }}
                      className="shrink-0 rounded-md px-1 text-slate-300 transition hover:text-red-500 sm:opacity-0 sm:group-hover:opacity-100"
                      title="撤銷"
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {billsShown.length === 0 && <p className="rounded-2xl bg-slate-50 py-10 text-center text-sm text-slate-400">沒有符合的分帳單</p>}
          {billsShown.map((bill) => {
            let shares = [];
            try {
              shares = JSON.parse(bill.shares || "[]");
            } catch {
              shares = [];
            }
            return (
              <div key={bill.id} className="group rounded-2xl bg-white ring-1 ring-slate-100 p-4 shadow-sm">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold text-slate-800">{bill.title}</p>
                    <p className="text-xs text-slate-400">
                      {String(bill.date).slice(5).replace("-", "/")}　·　{emojiOf(bill.payer)} {nameOf(bill.payer)} 先付　·　共 {shares.length} 人
                    </p>
                  </div>
                  <span className="shrink-0 text-lg font-black text-slate-800">{money(bill.total)}</span>
                  <button onClick={() => setEditBill(bill)} className="shrink-0 rounded-md px-1 text-slate-300 transition hover:text-indigo-600 sm:opacity-0 sm:group-hover:opacity-100" title="編輯">✏️</button>
                  <button onClick={() => handleDeleteBill(bill)} className="shrink-0 rounded-md px-1 text-slate-300 transition hover:text-red-500 sm:opacity-0 sm:group-hover:opacity-100">✕</button>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {shares.map((x) => (
                    <span key={x.who} className={`rounded-full px-2.5 py-0.5 text-xs ring-1 ${person !== "all" && String(x.who) === person ? "bg-indigo-50 text-indigo-700 ring-indigo-200" : "bg-slate-50 text-slate-500 ring-slate-100"}`}>
                      {emojiOf(String(x.who))} {nameOf(String(x.who))} {money(x.value)}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {settleFor && (
        <SettleModal
          target={settleFor}
          accounts={accounts}
          items={outstandingItems(String(settleFor.id), bills, settlements, settleFor.net > 0 ? 1 : -1, settleFor.name).items}
          onClose={() => setSettleFor(null)}
          onSaved={() => {
            setSettleFor(null);
            setPicks(new Set());
            reload();
          }}
        />
      )}

      <MembersModal open={membersOpen} members={members} onClose={() => setMembersOpen(false)} onChanged={reload} />
      <SplitBillModal
        open={addOpen || !!editBill}
        initial={editBill}
        itemsFor={(who, excl) => outstandingItems(String(who), bills.filter((b) => b.id !== excl), settlements, 1, nameOf(String(who))).items.filter((it) => it.id != null).reverse()}
        members={members}
        expenseCats={expenseCats}
        onClose={() => { setAddOpen(false); setEditBill(null); }}
        onSaved={() => {
          setAddOpen(false);
          setEditBill(null);
          reload();
        }}
      />
    </div>
  );
}
