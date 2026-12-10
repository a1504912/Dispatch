import { useEffect, useMemo, useState } from "react";
import { listTransactions, deleteTransaction, listDrafts, createDraft, updateDraft, deleteDraft } from "../api/ledger";
import { listLedgerCategories } from "../api/ledgerCategories";
import { listBudgets } from "../api/budgets";
import { listAccounts } from "../api/accounts";
import { listInvoices, invoiceLoginStart, invoiceLoginSubmit, invoiceLink } from "../api/invoices";
import { NO_BACKEND } from "../localMode";
import Budget from "../components/Budget.jsx";
import Analysis from "../components/Analysis.jsx";
import MonthCalendar from "../components/MonthCalendar.jsx";
import LedgerCategoryManager from "../components/LedgerCategoryManager.jsx";
import SplitBills from "../components/SplitBills.jsx";
import Assets from "../components/Assets.jsx";
import Subscriptions from "../components/Subscriptions.jsx";
import TransactionModal from "../components/TransactionModal.jsx";
import LedgerAIModal from "../components/LedgerAIModal.jsx";
import LedgerSearch from "../components/LedgerSearch.jsx";
import QuickLedger from "../components/QuickLedger.jsx";
import { quickEntries } from "../api/ledger";
import { getSplitSummary } from "../api/splitbills";

const emojiFrom = (cats, kind, name) =>
  cats.find((c) => c.kind === kind && c.name === name)?.emoji ||
  (kind === "income" ? "💵" : "📦");

const pad2 = (n) => String(n).padStart(2, "0");
const money = (n) => "$" + Math.round(n).toLocaleString("en-US");
const WD = ["日", "一", "二", "三", "四", "五", "六"];
const weekdayOf = (ds) => WD[new Date(`${ds}T00:00`).getDay()];
// 依收支別給圖示底色一點色調，畫面比較有層次（不是一片灰）
const tintOf = (kind) =>
  kind === "income"
    ? "bg-emerald-50 text-emerald-600"
    : kind === "transfer"
      ? "bg-sky-50 text-sky-600"
      : kind === "adjust"
        ? "bg-violet-50 text-violet-600"
        : "bg-rose-50 text-rose-600";

// 單一帳戶餘額（跟資產頁同一套算法）
function balanceOf(acc, txs) {
  let bal = Number(acc.initial) || 0;
  for (const t of txs) {
    const isThis = t.account_id === acc.id || (t.account_id == null && t.account === acc.name);
    if (t.kind === "transfer") {
      if (t.account_id === acc.id) bal -= t.amount;
      if (t.to_account_id === acc.id) bal += t.amount;
    } else if (t.kind === "adjust") {
      if (t.account_id === acc.id) bal += t.amount;
    } else if (t.kind === "income" && isThis) {
      bal += t.amount;
    } else if (t.kind === "expense" && isThis) {
      bal -= t.amount;
    }
  }
  return bal;
}

function StatChip({ label, value, tone, onClick }) {
  return (
    <button
      onClick={onClick}
      className="rounded-2xl bg-white px-4 py-3 text-left shadow-sm ring-1 ring-slate-100 transition hover:-translate-y-0.5 hover:shadow active:scale-[0.98]"
    >
      <p className="text-xs font-medium text-slate-400">
        {label} <span className="text-slate-300">›</span>
      </p>
      <p className={`mt-0.5 text-lg font-black ${tone === "income" ? "text-emerald-500" : "text-slate-800"}`}>
        {money(value)}
      </p>
    </button>
  );
}

export default function Ledger() {
  const [txs, setTxs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [offset, setOffset] = useState(0); // 0 = 本月
  const [allCats, setAllCats] = useState([]);
  const [managerOpen, setManagerOpen] = useState(false);
  const [tab, setTab] = useState("records"); // records（記錄）/ split（分帳）
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [editingTx, setEditingTx] = useState(null);
  const [budgets, setBudgets] = useState([]);
  const [selectedDay, setSelectedDay] = useState(null); // "YYYY-MM-DD" 或 null（整月）
  const [statModal, setStatModal] = useState(null); // {title, items, kind} 點統計看清單
  const [statCat, setStatCat] = useState(null); // 在統計彈窗裡點進的大分類
  const [invoices, setInvoices] = useState([]); // 本月載具發票
  const [invModal, setInvModal] = useState(null); // {title, day} 發票清單彈窗
  const [invBusy, setInvBusy] = useState(false); // 抓取中
  const [invMsg, setInvMsg] = useState(""); // 抓取結果訊息
  const [captcha, setCaptcha] = useState(null); // { sid, image } 驗證碼輸入彈窗
  const [captchaVal, setCaptchaVal] = useState("");
  const [linkInvoiceId, setLinkInvoiceId] = useState(null); // 記成支出後要綁定的發票
  const [accounts, setAccounts] = useState([]); // 算總資產用
  const [assetView, setAssetView] = useState("all"); // 總資產卡片：all 或某個帳戶類型 id
  const [searchOpen, setSearchOpen] = useState(false); // 搜尋記錄
  // 手機通知自動記帳；從推播點進來（/ledger?quick=1）直接打開
  const [quickOpen, setQuickOpen] = useState(() => new URLSearchParams(window.location.search).get("quick") === "1");
  const [quickPending, setQuickPending] = useState(0);
  useEffect(() => {
    if (NO_BACKEND) return;
    quickEntries().then((es) => setQuickPending(es.filter((e) => e.status === "pending").length)).catch(() => {});
  }, [quickOpen, txs]);
  // 分帳待還：扣掉還款後我欠朋友／朋友欠我多少（記錄頁上方提示，切回記錄或資料變動就重抓）
  const [splitSum, setSplitSum] = useState(null);
  useEffect(() => {
    if (NO_BACKEND || tab !== "records") return;
    getSplitSummary().then(setSplitSum).catch(() => setSplitSum(null));
  }, [tab, txs]);
  const [aiOpen, setAiOpen] = useState(false); // AI 記帳（截圖／打字）
  const [aiFile, setAiFile] = useState(null);

  // 暫存記帳（還沒存入的）
  const [drafts, setDrafts] = useState([]);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(null); // 正在整理的那筆暫存
  function loadDrafts() {
    if (NO_BACKEND) return;
    listDrafts().then(setDrafts).catch(() => setDrafts([]));
  }
  function organizeDraft(d) {
    setDraftFrom(d);
    setEditingTx({ kind: d.kind, amount: d.amount, account_id: d.account_id, account: accounts.find((a) => a.id === d.account_id)?.name || "", date: d.date, note: d.note, category: d.category, subcategory: d.subcategory, event_id: d.event_id, fx_amount: d.fx_amount, fx_currency: d.fx_currency });
    setDraftsOpen(false);
    setTxModalOpen(true);
  }
  async function removeDraft(d) {
    if (!window.confirm(`刪除這筆暫存（${money(Math.abs(d.amount))}${d.note ? `・${d.note}` : ""}）？`)) return;
    await deleteDraft(d.id);
    loadDrafts();
  }

  function load() {
    setLoading(true);
    loadDrafts();
    listTransactions()
      .then(setTxs)
      .catch(() => setTxs([]))
      .finally(() => setLoading(false));
    // 記錄有變（新增、編輯時選了對應發票、刪除）→ 發票的「已記帳」狀態也要跟著更新
    loadInvoices(curYM);
  }
  function loadCats() {
    listLedgerCategories()
      .then(setAllCats)
      .catch(() => setAllCats([]));
  }
  function loadBudgets() {
    listBudgets()
      .then(setBudgets)
      .catch(() => setBudgets([]));
  }
  function loadInvoices(ym) {
    if (NO_BACKEND) return;
    listInvoices({ month: ym })
      .then(setInvoices)
      .catch(() => setInvoices([]));
  }
  function loadAccounts() {
    listAccounts()
      .then(setAccounts)
      .catch(() => setAccounts([]));
  }
  useEffect(() => {
    load();
    loadCats();
    loadBudgets();
    loadAccounts();
  }, []);
  // 從分帳等分頁切回記錄：那邊可能新增了記帳（朋友代墊自動記的那份、還款），重抓一次
  const [prevTab, setPrevTab] = useState(tab);
  if (prevTab !== tab) {
    setPrevTab(tab);
    if (tab === "records" && prevTab !== "records") setTimeout(load, 0);
  }

  // 記帳頁任何地方 Ctrl+V 貼截圖 → 直接開 AI 記帳（其他視窗開著時不搶）
  useEffect(() => {
    if (NO_BACKEND) return;
    function onPaste(e) {
      if (aiOpen || txModalOpen || document.querySelector(".fixed.inset-0")) return;
      const tag = (e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea") return;
      const f = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"))?.getAsFile();
      if (!f) return;
      e.preventDefault();
      setAiFile(f);
      setAiOpen(true);
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [aiOpen, txModalOpen]);

  // 目前選到的年月
  const base = new Date();
  const cur = new Date(base.getFullYear(), base.getMonth() + offset, 1);
  const curYM = `${cur.getFullYear()}-${pad2(cur.getMonth() + 1)}`;
  const monthLabel = `${cur.getFullYear()} 年 ${cur.getMonth() + 1} 月`;

  const monthTxs = useMemo(
    () => txs.filter((t) => (t.date || "").startsWith(curYM)),
    [txs, curYM]
  );

  const expense = monthTxs.filter((t) => t.kind === "expense").reduce((s, t) => s + t.amount, 0);
  const income = monthTxs.filter((t) => t.kind === "income").reduce((s, t) => s + t.amount, 0);
  const balance = income - expense;

  // 是否「不計入總資產」（自己或所屬主類型被標記）
  const isExcl = (a) =>
    a.exclude_from_total ||
    (a.parent_id && accounts.find((p) => p.id === a.parent_id)?.exclude_from_total);

  // 總資產：所有「末端帳戶」餘額加總，扣掉標記「不計入」的
  const totalAssets = useMemo(() => {
    const leaves = accounts.filter(
      (a) => a.parent_id || !accounts.some((x) => x.parent_id === a.id)
    );
    return leaves.filter((a) => !isExcl(a)).reduce((s, a) => s + balanceOf(a, txs), 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts, txs]);

  // 各帳戶類型（頂層）的餘額，供「總資產」下拉切換
  // 顯示用帳戶名稱：以帳戶編號為準（舊資料存的名稱可能不對），轉帳顯示「從 → 到」
  const accNameById = (id) => accounts.find((a) => a.id === id)?.name;
  const accLabel = (t) => {
    const from = accNameById(t.account_id) ?? t.account ?? "";
    if (t.kind === "transfer") {
      const to = accNameById(t.to_account_id);
      return to ? `${from || "?"} → ${to}` : from;
    }
    return from;
  };
  const topAccounts = accounts.filter((a) => !a.parent_id);
  const topBalance = (top) => {
    const kids = accounts.filter((a) => a.parent_id === top.id);
    // 選某個「類型」時排除不計入的子帳戶；直接選某個帳戶時照實顯示
    if (kids.length) {
      return kids
        .filter((k) => !k.exclude_from_total && !top.exclude_from_total)
        .reduce((s, k) => s + balanceOf(k, txs), 0);
    }
    return balanceOf(top, txs);
  };
  const shownAsset =
    assetView === "all"
      ? totalAssets
      : (() => {
          const top = accounts.find((a) => String(a.id) === String(assetView));
          return top ? topBalance(top) : 0;
        })();

  // 支出分類統計已移到「分析」分頁

  // 月曆每日資料 + 今天
  const todayStr = `${base.getFullYear()}-${pad2(base.getMonth() + 1)}-${pad2(base.getDate())}`;
  const dayData = useMemo(() => {
    const m = {};
    for (const t of monthTxs) {
      const d = (m[t.date] ??= { expense: 0, income: 0 });
      if (t.kind === "expense") d.expense += t.amount;
      else if (t.kind === "income") d.income += t.amount;
    }
    return m;
  }, [monthTxs]);
  const dayTotal = selectedDay ? dayData[selectedDay]?.expense || 0 : 0;
  const dayIncome = selectedDay ? dayData[selectedDay]?.income || 0 : 0;

  // 點統計 → 跳出清單（先看大分類，再點進單一分類明細）
  function openStat(title, kind, day) {
    const items = txs
      .filter((t) => t.kind === kind && (day ? t.date === day : (t.date || "").startsWith(curYM)))
      .sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.id - a.id);
    setStatCat(null);
    setStatModal({ title, items, kind });
  }

  // 換月時清掉選取的日、重抓當月發票
  useEffect(() => {
    setSelectedDay(null);
    loadInvoices(curYM);
  }, [curYM]);

  // 發票：本月 / 當日
  const dayInvoices = useMemo(
    () => (selectedDay ? invoices.filter((i) => i.date === selectedDay) : []),
    [invoices, selectedDay]
  );
  const invModalItems = useMemo(() => {
    const list = invModal?.day
      ? invoices.filter((i) => i.date === invModal.day)
      : invoices;
    return [...list].sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.id - a.id);
  }, [invoices, invModal]);

  function openInvoices(day) {
    const title = day
      ? `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} 發票`
      : `${monthLabel} 發票`;
    setInvMsg("");
    setInvModal({ title, day: day || null });
  }

  // 開始抓發票：先叫後端開瀏覽器登入，拿到驗證碼圖 → 跳出讓使用者輸入
  async function handleSync() {
    setInvBusy(true);
    setInvMsg("正在開啟登入…（第一次較久）");
    setCaptchaVal("");
    try {
      const r = await invoiceLoginStart();
      setCaptcha({ sid: r.sid, image: r.captcha_image });
      setInvMsg("");
    } catch (e) {
      setInvMsg("⚠️ " + (e?.response?.data?.detail || "無法開始登入，請到設定→系統確認發票載具設定"));
    } finally {
      setInvBusy(false);
    }
  }

  // 送出驗證碼 → 後端登入並抓發票
  async function submitCaptcha() {
    if (!captcha) return;
    setInvBusy(true);
    setInvMsg("登入中並抓取發票…（約 10–30 秒）");
    try {
      const r = await invoiceLoginSubmit(captcha.sid, captchaVal.trim());
      setCaptcha(null);
      loadInvoices(curYM);
      let m;
      if (r.fetched === 0) {
        // 把 API 診斷直接印在畫面上，貼給我就能校準
        m = `登入成功但 API 沒回發票。診斷：API=${r.api_err || "(空)"}`;
      } else {
        m = r.added > 0 ? `已新增 ${r.added} 張發票` : "沒有新的發票（都抓過了）";
        if (r.total_pages && r.pages_captured && r.pages_captured < r.total_pages)
          m += `（只抓到 ${r.pages_captured}/${r.total_pages} 頁，可再抓一次）`;
      }
      setInvMsg(m);
    } catch (e) {
      setInvMsg("⚠️ " + (e?.response?.data?.detail || "登入或抓取失敗"));
    } finally {
      setInvBusy(false);
    }
  }

  // 記成支出：跳出編輯視窗、帶好金額/店家/日期，讓使用者選分類帳戶再存
  function handleInvToTx(inv) {
    setLinkInvoiceId(inv.id);
    setEditingTx({
      kind: "expense",
      amount: inv.amount,
      note: `發票 ${inv.inv_num}｜${inv.seller_name || ""}`.trim(),
      date: inv.date,
      category: "購物",
    });
    setInvModal(null);
    setTxModalOpen(true);
  }

  // 依日期分組（選了某天就只顯示那天）
  const grouped = useMemo(() => {
    const src = selectedDay ? monthTxs.filter((t) => t.date === selectedDay) : monthTxs;
    const g = {};
    for (const t of src) (g[t.date] ??= []).push(t);
    return Object.entries(g).sort((a, b) => b[0].localeCompare(a[0]));
  }, [monthTxs, selectedDay]);

  function startEdit(t) {
    setEditingTx(t);
    setTxModalOpen(true);
  }

  async function handleDelete(t) {
    const owed = t.split_bill_id && t.kind === "expense" && t.account_id == null;
    const msg = owed
      ? "刪除這筆記錄？\n\n這筆是「朋友代墊」自動記的：只刪記錄的話，分帳那邊還是會算你欠對方。整筆不要了請到「分帳」刪那張分帳單（記錄會一起刪）。"
      : "刪除這筆記錄？";
    if (!window.confirm(msg)) return false;
    try {
      await deleteTransaction(t.id);
    } catch (e) {
      window.alert(e?.response?.data?.detail || e.message || "刪除失敗");
      return false;
    }
    load();
    return true;
  }

  const field =
    "rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm outline-none transition focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-100";

  return (
    <div className="max-w-6xl space-y-5 max-md:space-y-0">
      {/* 手機才顯示的頁首標題（桌面版標題移進左側選單頂端，跟右邊卡片對齊） */}
      <h1 className="hidden text-2xl font-black tracking-tight text-slate-900 md:block lg:hidden">記帳</h1>

      {/* 內容區：手機上下排；桌面左側直向分頁 + 右側內容 */}
      <div className="lg:flex lg:items-start lg:gap-4">
      {/* 分頁：手機在上方橫向；桌面轉成左側直向選單，捲動時釘住 */}
      <div className="no-scrollbar sticky top-0 z-20 -mx-3 flex gap-1 overflow-x-auto bg-slate-100/90 px-3 py-2 text-sm font-semibold backdrop-blur sm:-mx-1 sm:px-1 lg:mx-0 lg:w-28 lg:shrink-0 lg:flex-col lg:self-start lg:overflow-visible lg:bg-transparent lg:px-0 lg:py-0 lg:top-4 lg:backdrop-blur-none">
        <h1 className="mb-3 hidden text-2xl font-black tracking-tight text-slate-900 lg:block">記帳</h1>
        {[
          ["records", "記錄"],
          ["split", "分帳"],
          ["budget", "預算"],
          ["subs", "訂閱"],
          ["assets", "資產"],
          ["analysis", "分析"],
        ].map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`shrink-0 rounded-full px-4 py-1.5 transition lg:w-full lg:rounded-xl lg:px-3 lg:py-2 lg:text-left ${
              tab === key
                ? "bg-slate-900 text-white shadow-sm"
                : "bg-white text-slate-500 ring-1 ring-slate-200 hover:text-slate-700"
            }`}
          >
            {label}
          </button>
        ))}
        <button
          onClick={() => setSearchOpen(true)}
          className="shrink-0 rounded-full bg-white px-4 py-1.5 text-slate-500 ring-1 ring-slate-200 transition hover:text-slate-700 lg:mt-3 lg:w-full lg:rounded-xl lg:px-3 lg:py-2 lg:text-left"
          title="搜尋全部記錄（分類、金額、備註…）"
        >
          🔍 搜尋
        </button>
        {!NO_BACKEND && (
          <button
            onClick={() => setQuickOpen(true)}
            className="relative shrink-0 rounded-full bg-white px-4 py-1.5 text-slate-500 ring-1 ring-slate-200 transition hover:text-slate-700 lg:w-full lg:rounded-xl lg:px-3 lg:py-2 lg:text-left"
            title="手機收到付款通知自動記帳（安卓 MacroDroid）"
          >
            📲 通知記帳
            {quickPending > 0 && <span className="ml-1 rounded-full bg-amber-500 px-1.5 text-[10px] font-bold text-white">{quickPending}</span>}
          </button>
        )}
      </div>

      {/* 右側內容 */}
      <div className="min-w-0 flex-1">
      {tab === "split" ? (
        <div className="mx-auto max-w-2xl"><SplitBills expenseCats={allCats.filter((c) => c.kind === "expense")} /></div>
      ) : tab === "assets" ? (
        <div className="mx-auto max-w-2xl"><Assets /></div>
      ) : tab === "subs" ? (
        <div className="mx-auto max-w-2xl"><Subscriptions categories={allCats} onChanged={load} /></div>
      ) : tab === "budget" ? (
        <div className="mx-auto max-w-2xl"><Budget budgets={budgets} monthTxs={monthTxs} categories={allCats} monthLabel={monthLabel} offset={offset} setOffset={setOffset} onChanged={loadBudgets} /></div>
      ) : tab === "analysis" ? (
        <div className="mx-auto max-w-2xl"><Analysis monthTxs={monthTxs} txs={txs} categories={allCats} monthLabel={monthLabel} offset={offset} setOffset={setOffset} /></div>
      ) : (
       <div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-2 lg:h-[calc(100vh-3rem)] lg:items-stretch">
        {/* 左欄：月結 + 月曆（兩欄等高，上下都對齊） */}
        <div className="min-w-0 space-y-5 lg:flex lg:min-h-0 lg:flex-col lg:overflow-hidden">
      {/* 月結 hero */}
      <div className="relative overflow-hidden rounded-3xl bg-slate-900 p-5 text-white shadow-lg shadow-slate-900/10">
        <div className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-indigo-500/25 blur-2xl" />
        <div className="pointer-events-none absolute -bottom-14 -left-8 h-40 w-40 rounded-full bg-emerald-500/15 blur-2xl" />
        <div className="relative">
          <p className="text-xs font-medium text-slate-400">{monthLabel}・支出</p>
          <p className="mt-1 text-4xl font-black tracking-tight">{money(expense)}</p>
          <div className="mt-3 flex gap-6 text-sm">
            <span>
              <span className="text-slate-400">收入 </span>
              <b className="text-emerald-400">{money(income)}</b>
            </span>
            <span>
              <span className="text-slate-400">結餘 </span>
              <b className={balance >= 0 ? "text-white" : "text-rose-400"}>{money(balance)}</b>
            </span>
          </div>
          {(() => {
            const ob = budgets.find((b) => b.category === "");
            if (!ob || ob.amount <= 0) return null;
            const pct = Math.min((expense / ob.amount) * 100, 100);
            const over = expense > ob.amount;
            const near = !over && expense >= ob.amount * 0.8;
            return (
              <div className="mt-4">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>本月預算</span>
                  <span>{money(expense)} / {money(ob.amount)}</span>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10">
                  <div className={`h-full rounded-full transition-all ${over ? "bg-rose-500" : near ? "bg-amber-400" : "bg-emerald-400"}`} style={{ width: `${pct}%` }} />
                </div>
                <p className="mt-1 text-[11px]">
                  {over ? (
                    <span className="font-bold text-rose-400">超出 {money(expense - ob.amount)}</span>
                  ) : (
                    <span className="text-slate-400">還可花 {money(ob.amount - expense)}</span>
                  )}
                </p>
              </div>
            );
          })()}
        </div>
      </div>

      {/* 總資產：下拉可切「總資產 / 現金 / 銀行…」看各自的錢 */}
      <div className="flex items-center gap-2 rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-slate-100">
        <span className="text-lg">💰</span>
        <select
          value={assetView}
          onChange={(e) => setAssetView(e.target.value)}
          className="min-w-0 flex-1 cursor-pointer bg-transparent text-sm font-semibold text-slate-600 outline-none"
        >
          <option value="all">總資產</option>
          {topAccounts.flatMap((a) => {
            const kids = accounts.filter((x) => x.parent_id === a.id);
            return [
              <option key={a.id} value={a.id}>{a.emoji} {a.name}</option>,
              ...kids.map((k) => (
                <option key={k.id} value={k.id}>　└ {k.name}</option>
              )),
            ];
          })}
        </select>
        <span className={`shrink-0 text-xl font-black ${shownAsset < 0 ? "text-rose-500" : "text-slate-900"}`}>{money(shownAsset)}</span>
      </div>

      {/* 月曆 */}
      <MonthCalendar
        year={cur.getFullYear()}
        month={cur.getMonth() + 1}
        dayData={dayData}
        todayStr={todayStr}
        selectedDay={selectedDay}
        onSelectDay={setSelectedDay}
        onPrev={() => setOffset((o) => o - 1)}
        onNext={() => setOffset((o) => o + 1)}
        onToday={() => setOffset(0)}
        monthLabel={monthLabel}
      />
        </div>

        {/* 右欄：統計/發票 + 明細（明細固定高度、框內捲動，整頁不再往下） */}
        <div className="min-w-0 space-y-3 lg:flex lg:min-h-0 lg:flex-col">
      {/* 統計 + 發票（移到明細上方） */}
      <div className="space-y-2 lg:shrink-0">
        {selectedDay && (
          <div className="grid grid-cols-2 gap-2">
            <StatChip
              label={`${Number(selectedDay.slice(5, 7))}/${Number(selectedDay.slice(8, 10))} 支出`}
              value={dayTotal}
              tone="expense"
              onClick={() => openStat(`${Number(selectedDay.slice(5, 7))}/${Number(selectedDay.slice(8, 10))} 支出`, "expense", selectedDay)}
            />
            <StatChip
              label="當日收入"
              value={dayIncome}
              tone="income"
              onClick={() => openStat(`${Number(selectedDay.slice(5, 7))}/${Number(selectedDay.slice(8, 10))} 收入`, "income", selectedDay)}
            />
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <StatChip label="本月支出" value={expense} tone="expense" onClick={() => openStat("本月支出", "expense", null)} />
          <StatChip label="本月收入" value={income} tone="income" onClick={() => openStat("本月收入", "income", null)} />
        </div>

        {/* 分帳：還欠朋友多少（朋友先付的那份已經算進支出／預算了，這裡提醒還要付出去的錢） */}
        {/* 暫存記帳：還沒存入的，提醒去整理 */}
        {drafts.length > 0 && (
          <button onClick={() => setDraftsOpen(true)}
            className="flex w-full items-center gap-2 rounded-2xl bg-amber-50 px-3.5 py-2.5 text-left text-sm shadow-sm ring-1 ring-amber-200 transition hover:ring-amber-300">
            <span className="text-lg">📥</span>
            <span className="min-w-0 flex-1 truncate">
              <span className="text-amber-800">暫存 <b>{drafts.length}</b> 筆，共 </span>
              <b className="text-amber-900">{money(drafts.reduce((a, d) => a + (d.kind === "income" ? -d.amount : d.amount), 0))}</b>
              <span className="text-xs text-amber-700/80">（還沒存入記帳）</span>
            </span>
            <span className="shrink-0 rounded-full bg-amber-500 px-2.5 py-0.5 text-xs font-bold text-white">整理</span>
          </button>
        )}
        {splitSum && (splitSum.i_owe > 0 || splitSum.owed_to_me > 0) && (
          <button onClick={() => setTab("split")}
            className="flex w-full items-center gap-2 rounded-2xl bg-white px-3.5 py-2.5 text-left text-sm shadow-sm ring-1 ring-slate-100 transition hover:ring-indigo-200">
            <span className="text-lg">🤝</span>
            <span className="min-w-0 flex-1 truncate">
              {splitSum.i_owe > 0 && (
                <>
                  <span className="text-slate-500">待還朋友 </span>
                  <b className="text-rose-600">{money(splitSum.i_owe)}</b>
                  <span className="text-xs text-slate-400">
                    （{splitSum.people.filter((p) => p.net < 0).map((p) => `${p.name} ${money(-p.net)}`).join("、")}）
                  </span>
                </>
              )}
              {splitSum.i_owe > 0 && splitSum.owed_to_me > 0 && <span className="text-slate-300">　·　</span>}
              {splitSum.owed_to_me > 0 && (
                <>
                  <span className="text-slate-500">別人欠你 </span>
                  <b className="text-emerald-600">{money(splitSum.owed_to_me)}</b>
                </>
              )}
            </span>
            <span className="text-slate-300">›</span>
          </button>
        )}

        {/* 載具發票 */}
        {!NO_BACKEND && (
          <div className="space-y-2">
            {selectedDay && (
              <button
                onClick={() => openInvoices(selectedDay)}
                className="flex w-full items-center gap-2 rounded-2xl bg-white px-4 py-3 text-left shadow-sm ring-1 ring-slate-100 transition hover:-translate-y-0.5 hover:shadow active:scale-[0.98]"
              >
                <span className="text-lg">🧾</span>
                <span className="flex-1 text-sm font-semibold text-slate-700">
                  當日發票 <span className="text-slate-400">·</span> {dayInvoices.length} 張
                </span>
                <span className="text-slate-300">›</span>
              </button>
            )}
            <div className="flex items-center gap-2">
              <button
                onClick={() => openInvoices(null)}
                className="flex flex-1 items-center gap-2 rounded-2xl bg-white px-4 py-3 text-left shadow-sm ring-1 ring-slate-100 transition hover:-translate-y-0.5 hover:shadow active:scale-[0.98]"
              >
                <span className="text-lg">🧾</span>
                <span className="flex-1 text-sm font-semibold text-slate-700">
                  本月發票 <span className="text-slate-400">·</span> {invoices.length} 張
                </span>
                <span className="text-slate-300">›</span>
              </button>
              <button
                onClick={handleSync}
                disabled={invBusy}
                className="shrink-0 rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 active:scale-95 disabled:opacity-60"
                title="登入財政部載具抓發票"
              >
                {invBusy ? "處理中…" : "🔄 抓發票"}
              </button>
            </div>
            {invMsg && <p className="px-1 text-xs text-slate-500">{invMsg}</p>}
          </div>
        )}
      </div>

      {/* 選取某天時，顯示當天標題 */}
      {selectedDay && (
        <div className="flex items-center justify-between px-1 lg:shrink-0">
          <span className="text-sm font-bold text-slate-700">
            {Number(selectedDay.slice(5, 7))}/{Number(selectedDay.slice(8, 10))}（週{weekdayOf(selectedDay)}）
            {dayTotal > 0 && <span className="ml-2 font-normal text-rose-500">支出 {money(dayTotal)}</span>}
          </span>
          <button onClick={() => setSelectedDay(null)} className="text-xs font-semibold text-emerald-600 hover:underline">
            看整月
          </button>
        </div>
      )}

      {/* 明細（超過高度就在這個框內捲，整頁不會變長） */}
      <div className="space-y-4 pb-36 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pb-0 lg:pr-1">
      {loading ? (
        <p className="py-12 text-center text-sm text-slate-400">載入中…</p>
      ) : grouped.length === 0 ? (
        <div className="rounded-2xl bg-white py-14 text-center shadow-sm ring-1 ring-slate-100">
          <p className="text-3xl">🧾</p>
          <p className="mt-2 text-sm text-slate-400">
            {selectedDay ? "這天沒有紀錄。" : "這個月還沒有記錄，按上面「新增記錄」開始。"}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {grouped.map(([date, rows]) => {
            const daySum = rows.reduce(
              (s, t) => s + (t.kind === "expense" ? -t.amount : t.kind === "income" ? t.amount : 0),
              0
            );
            return (
              <div key={date}>
                <div className="mb-2 flex items-baseline justify-between px-1">
                  <span className="text-sm font-bold text-slate-700">
                    {Number(date.slice(5, 7))}/{Number(date.slice(8, 10))}
                    <span className="ml-1.5 text-xs font-medium text-slate-400">週{weekdayOf(date)}</span>
                  </span>
                  <span className="text-xs font-medium text-slate-400">
                    {daySum >= 0 ? "+" : ""}
                    {money(daySum)}
                  </span>
                </div>
                <div className="divide-y divide-slate-50 overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-100">
                  {rows.map((t) => {
                    const refund = t.kind === "expense" && t.amount < 0;
                    const positive =
                      t.kind === "income" || refund || (t.kind === "adjust" && t.amount >= 0);
                    const negative =
                      (t.kind === "expense" && t.amount >= 0) || (t.kind === "adjust" && t.amount < 0);
                    return (
                      <div key={t.id} className="group flex items-center gap-3 px-3.5 py-2.5">
                        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-lg ${tintOf(t.kind)}`}>
                          {t.kind === "transfer" ? "🔁" : t.kind === "adjust" ? "🔧" : emojiFrom(allCats, t.kind, t.category)}
                        </span>
                        <button onClick={() => startEdit(t)} className="min-w-0 flex-1 text-left">
                          <p className="truncate text-sm font-semibold text-slate-800">
                            {t.kind === "transfer" ? (!t.to_account_id && t.category ? t.category : "轉帳") : t.kind === "adjust" ? "餘額校正" : t.category}
                            {t.subcategory && (
                              <span className="font-normal text-slate-400"> · {t.subcategory}</span>
                            )}
                            {refund && <span className="ml-1.5 rounded bg-emerald-50 px-1 py-0.5 align-middle text-[10px] font-bold text-emerald-600">退款</span>}
                            {t.kind === "income" && t.amount < 0 && <span className="ml-1.5 rounded bg-rose-50 px-1 py-0.5 align-middle text-[10px] font-bold text-rose-500">沖銷</span>}
                            {Number(t.fx_amount) ? <span className="ml-1.5 rounded bg-teal-50 px-1 py-0.5 align-middle text-[10px] font-bold text-teal-700" title="用外幣付的">{t.kind === "transfer" ? "換 " : ""}{t.fx_currency} {Math.abs(t.fx_amount).toLocaleString()}</span> : null}
                            {t.installments > 1 && <span className="ml-1.5 rounded bg-indigo-50 px-1 py-0.5 align-middle text-[10px] font-bold text-indigo-600" title="信用卡分期">分 {t.installments} 期</span>}
                            {t.split_bill_id && (t.kind === "expense" && t.account_id == null
                              ? <span className="ml-1.5 rounded bg-amber-50 px-1 py-0.5 align-middle text-[10px] font-bold text-amber-700" title="朋友先付，我的那一份（不扣帳戶）">朋友代墊</span>
                              : <span className="ml-1" title="有分帳">🧾</span>)}
                            {t.event_id && <span className="ml-0.5" title="連結行程">✈️</span>}
                          </p>
                          {(accLabel(t) || t.note) && (
                            <p className="truncate text-xs text-slate-400">
                              {accLabel(t)}
                              {accLabel(t) && t.note && "　·　"}
                              {t.note}
                            </p>
                          )}
                        </button>
                        <span
                          className={`shrink-0 text-[15px] font-black tabular-nums ${
                            positive
                              ? "text-emerald-500"
                              : t.kind === "expense"
                                ? "text-slate-800"
                                : t.kind === "adjust"
                                  ? "text-rose-500"
                                  : "text-sky-500"
                          }`}
                        >
                          {positive ? "+" : negative ? "−" : ""}
                          {money(Math.abs(t.amount))}
                        </span>
                        <button
                          onClick={() => handleDelete(t)}
                          className="shrink-0 rounded-md px-1.5 py-1 text-slate-300 transition hover:text-rose-500 sm:px-0.5 sm:py-0 sm:opacity-0 sm:group-hover:opacity-100"
                          title="刪除"
                        >
                          ✕
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
      </div>
        </div>
       </div>
      )}
      </div>
      </div>

      <LedgerCategoryManager
        open={managerOpen}
        onClose={() => setManagerOpen(false)}
        onChanged={loadCats}
      />

      <QuickLedger
        open={quickOpen}
        categories={allCats}
        accounts={accounts}
        onClose={() => {
          setQuickOpen(false);
          if (window.location.search.includes("quick=1")) window.history.replaceState(null, "", "/ledger");
        }}
        onChanged={() => { load(); loadAccounts(); }}
      />

      <LedgerSearch
        open={searchOpen}
        txs={txs}
        categories={allCats}
        accounts={accounts}
        accLabel={accLabel}
        emojiOf={(kind, name) => emojiFrom(allCats, kind, name)}
        onClose={() => setSearchOpen(false)}
        onOpenTx={startEdit}
      />

      {draftsOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4" onClick={() => setDraftsOpen(false)}>
          <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:rounded-2xl sm:pb-0" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h2 className="text-lg font-black text-slate-900">📥 暫存的記帳</h2>
              <button onClick={() => setDraftsOpen(false)} className="rounded-md px-2 text-slate-400 hover:text-slate-600">✕</button>
            </div>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3">
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                暫存的還不算進餘額和支出。點「整理」補上分類、分帳、所屬行程，按「存入記帳」才會變成正式的一筆。
              </p>
              {drafts.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-400">沒有暫存的記帳 🎉</p>
              ) : (
                drafts.map((d) => {
                  const acc = accounts.find((a) => a.id === d.account_id);
                  return (
                    <div key={d.id} className="flex items-center gap-2.5 rounded-xl bg-white px-3 py-2.5 ring-1 ring-slate-100">
                      <span className="w-11 shrink-0 text-xs tabular-nums text-slate-400">{d.date ? `${Number(d.date.slice(5, 7))}/${Number(d.date.slice(8, 10))}` : ""}</span>
                      <button onClick={() => organizeDraft(d)} className="min-w-0 flex-1 text-left">
                        <p className="truncate text-sm font-semibold text-slate-800">
                          {d.note || d.category || (d.kind === "income" ? "收入" : "支出")}
                          {Number(d.fx_amount) ? <span className="ml-1.5 rounded bg-teal-50 px-1 text-[10px] font-bold text-teal-700">{d.fx_currency} {Math.abs(d.fx_amount).toLocaleString()}</span> : null}
                        </p>
                        <p className="truncate text-[11px] text-slate-400">
                          {acc ? `${acc.emoji || ""} ${acc.name}` : "沒選帳戶"}{d.category ? `・${d.category}${d.subcategory ? `・${d.subcategory}` : ""}` : "・還沒分類"}
                        </p>
                      </button>
                      <b className={`shrink-0 text-[15px] tabular-nums ${d.kind === "income" ? "text-emerald-600" : "text-slate-800"}`}>{d.kind === "income" ? "+" : "−"}{money(Math.abs(d.amount))}</b>
                      <button onClick={() => organizeDraft(d)} className="shrink-0 rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-indigo-700">整理</button>
                      <button onClick={() => removeDraft(d)} className="shrink-0 px-1 text-xs text-slate-300 hover:text-rose-500" title="刪除">✕</button>
                    </div>
                  );
                })
              )}
            </div>
            <div className="flex items-center gap-2 border-t border-slate-100 px-5 py-3">
              <button onClick={() => { setDraftsOpen(false); setEditingTx(null); setDraftFrom(null); setTxModalOpen(true); }} className="rounded-xl px-3 py-2 text-sm font-bold text-amber-600 ring-1 ring-amber-200 hover:bg-amber-50">＋ 再暫存一筆</button>
              <div className="flex-1" />
              <button onClick={() => setDraftsOpen(false)} className="rounded-xl px-4 py-2 text-sm font-medium text-slate-500 hover:bg-slate-100">關閉</button>
            </div>
          </div>
        </div>
      )}

      <TransactionModal
        open={txModalOpen}
        initial={editingTx}
        categories={allCats}
        txs={txs}
        onManageCategories={() => setManagerOpen(true)}
        onDelete={async (t) => {
          if (!(await handleDelete(t))) return;
          setTxModalOpen(false);
          setEditingTx(null);
          setLinkInvoiceId(null);
        }}
        draftMode={Boolean(draftFrom)}
        onDraft={NO_BACKEND || linkInvoiceId ? null : async (body) => {
          if (draftFrom) await updateDraft(draftFrom.id, body);
          else await createDraft(body);
          setTxModalOpen(false);
          setEditingTx(null);
          setDraftFrom(null);
          loadDrafts();
        }}
        onClose={() => {
          setTxModalOpen(false);
          setEditingTx(null);
          setLinkInvoiceId(null);
          setDraftFrom(null);
        }}
        onSaved={async (tx) => {
          setTxModalOpen(false);
          setEditingTx(null);
          // 從暫存整理來的：存入記帳後把暫存刪掉
          if (draftFrom) {
            await deleteDraft(draftFrom.id).catch(() => {});
            setDraftFrom(null);
          }
          // 從發票記帳的：把發票綁到剛建立的這筆記錄
          if (linkInvoiceId && tx?.id) {
            try {
              await invoiceLink(linkInvoiceId, tx.id);
            } catch (e) {
              window.alert(`記錄已存，但發票沒有標成已記帳：${e?.response?.data?.detail || e.message}`);
            }
          }
          setLinkInvoiceId(null);
          load();
        }}
      />

      {/* 點統計 → 該類項目清單 */}
      {statModal && (() => {
        const grand = statModal.items.reduce((s, t) => s + t.amount, 0);
        // 大分類彙總
        const gmap = {};
        for (const t of statModal.items) {
          const g = (gmap[t.category || "其他"] ??= { name: t.category || "其他", total: 0, count: 0 });
          g.total += t.amount;
          g.count += 1;
        }
        const groups = Object.values(gmap).sort((a, b) => b.total - a.total);
        const drillItems = statCat ? statModal.items.filter((t) => (t.category || "其他") === statCat) : [];
        const drillTotal = drillItems.reduce((s, t) => s + t.amount, 0);
        return (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4" onClick={() => setStatModal(null)}>
          <div className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div className="flex items-center gap-2">
                {statCat && (
                  <button onClick={() => setStatCat(null)} className="rounded-md px-1 text-slate-400 hover:text-slate-700" title="返回分類">‹</button>
                )}
                <h2 className="text-lg font-black text-slate-900">{statCat ? `${emojiFrom(allCats, statModal.kind, statCat)} ${statCat}` : statModal.title}</h2>
              </div>
              <button onClick={() => setStatModal(null)} className="rounded-md px-2 text-slate-400 hover:text-slate-600">✕</button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {statModal.items.length === 0 ? (
                <p className="py-12 text-center text-sm text-slate-400">沒有項目。</p>
              ) : !statCat ? (
                /* 第一層：大分類金額，點了進明細 */
                <div className="divide-y divide-slate-50">
                  {groups.map((g) => (
                    <button
                      key={g.name}
                      onClick={() => setStatCat(g.name)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-slate-50"
                    >
                      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-lg ${tintOf(statModal.kind)}`}>
                        {emojiFrom(allCats, statModal.kind, g.name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-slate-800">{g.name}</p>
                        <p className="text-xs text-slate-400">{g.count} 筆 · {grand > 0 ? Math.round((g.total / grand) * 100) : 0}%</p>
                      </div>
                      <span className={`shrink-0 text-base font-black tabular-nums ${statModal.kind === "income" ? "text-emerald-500" : "text-slate-800"}`}>
                        {money(g.total)}
                      </span>
                      <span className="shrink-0 text-slate-300">›</span>
                    </button>
                  ))}
                </div>
              ) : (
                /* 第二層：該分類的每一筆，點了去編輯 */
                <div className="divide-y divide-slate-50">
                  {drillItems.map((t) => (
                    <button
                      key={t.id}
                      onClick={() => { setStatModal(null); startEdit(t); }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-slate-50"
                    >
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-lg ${tintOf(t.kind)}`}>
                        {emojiFrom(allCats, t.kind, t.category)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-800">
                          {t.subcategory || t.category}
                          {t.note && <span className="font-normal text-slate-400"> · {t.note}</span>}
                        </p>
                        <p className="truncate text-xs text-slate-400">
                          {Number(t.date.slice(5, 7))}/{Number(t.date.slice(8, 10))}
                          {accLabel(t) && `　·　${accLabel(t)}`}
                        </p>
                      </div>
                      <span className={`shrink-0 text-sm font-black tabular-nums ${t.kind === "income" ? "text-emerald-500" : "text-slate-800"}`}>
                        {money(Math.abs(t.amount))}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm">
              <span className="text-slate-400">{statCat ? `共 ${drillItems.length} 筆` : `${groups.length} 個分類`}</span>
              <span className="font-black text-slate-800">合計 {money(statCat ? drillTotal : grand)}</span>
            </div>
          </div>
        </div>
        );
      })()}

      {/* 驗證碼輸入（登入財政部平台） */}
      {captcha && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4" onClick={() => !invBusy && setCaptcha(null)}>
          <div className="w-full max-w-xs rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-black text-slate-900">輸入驗證碼</h2>
            <p className="mt-1 text-xs text-slate-400">財政部平台的圖形驗證碼，登入用（一次）。</p>
            {captcha.image ? (
              <img src={captcha.image} alt="驗證碼" className="mt-3 w-full rounded-lg border border-slate-200 bg-white" />
            ) : (
              <p className="mt-3 text-sm text-amber-600">（沒抓到驗證碼圖，請看主機除錯截圖）</p>
            )}
            <input
              autoFocus
              value={captchaVal}
              onChange={(e) => setCaptchaVal(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submitCaptcha()}
              placeholder="照著圖片打"
              className="mt-3 w-full rounded-xl border border-slate-200 px-3 py-2 text-center text-lg font-bold tracking-widest outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
            />
            {invMsg && <p className="mt-2 text-xs text-slate-500">{invMsg}</p>}
            <div className="mt-4 flex gap-2">
              <button onClick={() => setCaptcha(null)} disabled={invBusy} className="flex-1 rounded-xl border border-slate-200 py-2 text-sm font-bold text-slate-500 hover:bg-slate-50 disabled:opacity-50">取消</button>
              <button onClick={submitCaptcha} disabled={invBusy || !captchaVal.trim()} className="flex-1 rounded-xl bg-emerald-600 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
                {invBusy ? "抓取中…" : "登入抓發票"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 發票清單（載具） */}
      {invModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4" onClick={() => setInvModal(null)}>
          <div className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h2 className="text-lg font-black text-slate-900">{invModal.title}</h2>
              <div className="flex items-center gap-1">
                <button
                  onClick={handleSync}
                  disabled={invBusy}
                  className="rounded-lg px-2.5 py-1 text-xs font-bold text-emerald-600 hover:bg-emerald-50 disabled:opacity-50"
                >
                  {invBusy ? "處理中…" : "🔄 抓發票"}
                </button>
                <button onClick={() => setInvModal(null)} className="rounded-md px-2 text-slate-400 hover:text-slate-600">✕</button>
              </div>
            </div>
            {invMsg && <p className="border-b border-slate-100 px-5 py-2 text-xs text-slate-500">{invMsg}</p>}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {invModalItems.length === 0 ? (
                <p className="px-5 py-12 text-center text-sm text-slate-400">
                  沒有發票。按右上「同步」向財政部載具抓取，<br />或到設定→系統填入發票載具資料。
                </p>
              ) : (
                <div className="divide-y divide-slate-50">
                  {invModalItems.map((inv) => (
                    <div key={inv.id} className="flex items-center gap-3 px-4 py-2.5">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-lg text-amber-600">🧾</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-800">
                          {inv.seller_name || inv.inv_num}
                        </p>
                        <p className="truncate text-xs text-slate-400">
                          {Number(inv.date.slice(5, 7))}/{Number(inv.date.slice(8, 10))}　·　{inv.inv_num}
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-black tabular-nums text-slate-800">{money(inv.amount)}</span>
                      {inv.transaction_id ? (
                        <span className="shrink-0 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-400">已記帳</span>
                      ) : (
                        <button
                          onClick={() => handleInvToTx(inv)}
                          className="shrink-0 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-emerald-700 active:scale-95"
                        >
                          記成支出
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm">
              <span className="text-slate-400">共 {invModalItems.length} 張</span>
              <span className="font-black text-slate-800">合計 {money(invModalItems.reduce((s, i) => s + i.amount, 0))}</span>
            </div>
          </div>
        </div>
      )}

      <LedgerAIModal
        open={aiOpen}
        initialFile={aiFile}
        categories={allCats}
        txs={txs}
        onClose={() => { setAiOpen(false); setAiFile(null); }}
        onSaved={(n) => {
          setAiOpen(false);
          setAiFile(null);
          load();
          loadAccounts();
          window.alert(`已加入 ${n} 筆記錄`);
        }}
      />

      {/* AI 記帳鈕（在 ＋ 上面） */}
      {tab === "records" && !NO_BACKEND && (
        <button
          onClick={() => { setAiFile(null); setAiOpen(true); }}
          className="fixed bottom-[9.5rem] right-6 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-white text-xl shadow-lg ring-1 ring-emerald-200 transition hover:bg-emerald-50 active:scale-95 md:bottom-[6.5rem] md:right-9"
          title="AI 記帳：截圖或打字，GPT / Claude 自動填（記帳頁也可以直接 Ctrl+V 貼截圖）"
          aria-label="AI 記帳"
        >
          📷
        </button>
      )}

      {/* 浮動新增鈕（記錄頁；捲到哪都在，手機自動避開底部分頁列） */}
      {tab === "records" && (
        <button
          onClick={() => { setEditingTx(selectedDay ? { date: selectedDay } : null); setTxModalOpen(true); }}
          className="fixed bottom-20 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-500/40 transition hover:bg-emerald-600 active:scale-95 md:bottom-8 md:right-8"
          title="新增記錄"
          aria-label="新增記錄"
        >
          <span className="text-3xl font-light leading-none">＋</span>
        </button>
      )}
    </div>
  );
}
