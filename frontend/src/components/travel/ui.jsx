import { useState } from "react";
import { createContext, useContext } from "react";
import { authUrl } from "../../api/client";
import { waitJob } from "../../api/travel";

export const field =
  "w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none transition focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-100";
export const btn = "rounded-xl px-3.5 py-2 text-sm font-semibold transition active:scale-95 disabled:opacity-40";
export const btnPrimary = `${btn} bg-indigo-600 text-white shadow-sm hover:bg-indigo-700`;
export const btnGhost = `${btn} text-slate-600 hover:bg-slate-100`;
export const btnSoft = `${btn} bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50`;
export const card = "rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-100";

export const money = (n) => (n == null || n === "" || Number.isNaN(Number(n)) ? "—" : (Number(n) < 0 ? "-$" : "$") + Math.abs(Math.round(Number(n))).toLocaleString("en-US"));
export const num = (v) => (v === "" || v == null ? null : Number(v));
export const md = (s) => (s ? `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}` : "");
export const WD = ["日", "一", "二", "三", "四", "五", "六"];
export const wd = (s) => {
  if (!s) return "";
  const [y, m, d] = s.split("-").map(Number);
  return WD[new Date(y, m - 1, d).getDay()];
};
export const errMsg = (e) => {
  const st = e?.response?.status;
  if (st === 524 || st === 504) return "連線逾時，請再試一次";
  const dd = e?.response?.data?.detail;
  return (typeof dd === "string" && dd) || e?.message || "失敗";
};
export const fileUrl = (f) => (f?.url ? authUrl(f.url) : "");

export const KINDS = {
  spot: { label: "景點", emoji: "📍", tone: "bg-sky-50 text-sky-700 ring-sky-100" },
  food: { label: "美食", emoji: "🍜", tone: "bg-orange-50 text-orange-700 ring-orange-100" },
  shopping: { label: "購物", emoji: "🛍️", tone: "bg-pink-50 text-pink-700 ring-pink-100" },
  activity: { label: "活動", emoji: "🎟️", tone: "bg-violet-50 text-violet-700 ring-violet-100" },
  transport: { label: "交通", emoji: "🚆", tone: "bg-slate-100 text-slate-700 ring-slate-200" },
  hotel: { label: "住宿", emoji: "🏨", tone: "bg-emerald-50 text-emerald-700 ring-emerald-100" },
  other: { label: "其他", emoji: "📌", tone: "bg-slate-50 text-slate-600 ring-slate-100" },
};
export const PLACE_KINDS = ["spot", "food", "shopping", "activity", "other"];
export const PRIORITY = { 1: { label: "必去", tone: "bg-rose-500 text-white" }, 2: { label: "想去", tone: "bg-amber-100 text-amber-800" }, 3: { label: "有空再去", tone: "bg-slate-100 text-slate-500" } };
export const PLACE_STATUS = { want: "想去", visited: "去過了", skip: "不去了" };
export const STAY_STATUS = {
  candidate: { label: "候選", tone: "bg-slate-100 text-slate-600" },
  favorite: { label: "⭐ 首選", tone: "bg-amber-100 text-amber-800" },
  backup: { label: "Plan B 備案", tone: "bg-sky-100 text-sky-700" },
  booked: { label: "✓ 已訂", tone: "bg-emerald-500 text-white" },
  rejected: { label: "淘汰", tone: "bg-slate-100 text-slate-400 line-through" },
};
export const TAG_SUGGEST = ["室內", "戶外", "免費", "夜景", "拍照", "親子", "排隊名店", "需預約", "雨天OK", "在地人推薦"];

// 台幣金額：當地幣就換算（沒有匯率就原樣）
export function twd(trip, amount, local) {
  if (amount == null) return null;
  return local && trip.fx_rate ? amount * trip.fx_rate : amount;
}
export function costText(trip, amount, local) {
  if (amount == null) return "";
  if (Number(amount) === 0) return "免費";
  if (local && trip.currency !== "TWD") {
    const t = trip.fx_rate ? `≈${money(amount * trip.fx_rate)}` : "";
    return `${trip.currency} ${Math.round(amount).toLocaleString("en-US")}${t ? ` ${t}` : ""}`;
  }
  return money(amount);
}

export function Modal({ title, onClose, children, footer, wide, xwide }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div
        className={`flex max-h-[94vh] w-full ${xwide ? "max-w-4xl" : wide ? "max-w-2xl" : "max-w-md"} flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <h2 className="text-base font-black text-slate-900">{title}</h2>
          <button onClick={onClose} className="rounded-md px-2 text-slate-400 hover:text-slate-600">✕</button>
        </div>
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex items-center gap-2 border-t border-slate-100 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Label({ children, hint }) {
  return (
    <label className="mb-1 flex items-baseline justify-between gap-2 text-xs font-bold text-slate-500">
      <span>{children}</span>
      {hint && <span className="font-normal text-slate-400">{hint}</span>}
    </label>
  );
}

export function Check({ checked, onChange, children }) {
  return (
    <label className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 transition ${checked ? "bg-indigo-50 text-indigo-700 ring-indigo-200" : "bg-white text-slate-500 ring-slate-200 hover:bg-slate-50"}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5 accent-indigo-600" />
      {children}
    </label>
  );
}

export function Chip({ active, onClick, children, className = "" }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ring-1 transition ${active ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"} ${className}`}
    >
      {children}
    </button>
  );
}

export function KindBadge({ kind }) {
  const k = KINDS[kind] || KINDS.other;
  return <span className={`inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px] font-bold ring-1 ${k.tone}`}>{k.emoji} {k.label}</span>;
}

export function Empty({ icon, title, children }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-5 py-10 text-center">
      <p className="text-4xl">{icon}</p>
      <p className="mt-2 text-sm font-bold text-slate-700">{title}</p>
      {children && <div className="mt-1 text-xs leading-relaxed text-slate-400">{children}</div>}
    </div>
  );
}

// 用哪個 AI（記住上次選的）
export function useProvider() {
  const [p, setP] = useState(() => {
    try {
      return localStorage.getItem("dispatch.travelAI") || "gpt";
    } catch {
      return "gpt";
    }
  });
  const set = (v) => {
    setP(v);
    try {
      localStorage.setItem("dispatch.travelAI", v);
    } catch {
      /* ignore */
    }
  };
  return [p, set];
}

export function ProviderPicker({ value, onChange }) {
  return (
    <div className="flex rounded-xl bg-slate-100 p-0.5 text-xs font-semibold">
      {[["gpt", "🤖 GPT"], ["claude", "✳️ Claude"]].map(([k, l]) => (
        <button key={k} type="button" onClick={() => onChange(k)} className={`flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 transition ${value === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>
          {l}
        </button>
      ))}
    </div>
  );
}

// 跑 AI 背景工作：busy、經過秒數、錯誤
export function useAIJob() {
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  async function run(startPromise) {
    setBusy(true);
    setElapsed(0);
    setError("");
    try {
      return await waitJob(startPromise, setElapsed);
    } catch (e) {
      setError(errMsg(e));
      return null;
    } finally {
      setBusy(false);
    }
  }
  return { busy, elapsed, error, setError, run };
}

export function AIBusy({ elapsed, text = "AI 思考中" }) {
  return (
    <div className="rounded-xl border border-indigo-100 bg-indigo-50/70 px-4 py-3 text-sm text-indigo-700">
      <div className="flex items-center gap-2">
        <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-indigo-300 border-t-indigo-600" />
        {text}…（{elapsed} 秒，通常 30～90 秒）
      </div>
    </div>
  );
}

// 照片上傳前先壓小（最長邊 1600px、JPEG）；不是圖片就原檔
export async function prepImage(file) {
  if (!file?.type?.startsWith("image/") || file.type === "image/gif") return file;
  const { compressImageFile } = await import("../../imageCompress");
  const dataUrl = await compressImageFile(file, 1600, 0.82);
  if (!dataUrl?.startsWith("data:image/jpeg")) return file;
  const bin = atob(dataUrl.split(",")[1]);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const name = (file.name || "photo").replace(/\.[^.]+$/, "") + ".jpg";
  return new File([arr], name, { type: "image/jpeg" });
}

// 貼上（Ctrl+V）的圖片
export function pastedImages(e) {
  return [...(e.clipboardData?.items || [])].filter((i) => i.type.startsWith("image/")).map((i) => i.getAsFile()).filter(Boolean);
}

export function Photos({ photos = [], onDelete, size = "h-20 w-28" }) {
  if (!photos.length) return null;
  return (
    <div className="flex gap-1.5 overflow-x-auto">
      {photos.map((p) => (
        <div key={p.id} className={`group relative shrink-0 overflow-hidden rounded-lg bg-slate-100 ${size}`}>
          <a href={fileUrl(p)} target="_blank" rel="noreferrer">
            <img src={fileUrl(p)} alt="" loading="lazy" className="h-full w-full object-cover" />
          </a>
          {onDelete && (
            <button onClick={() => window.confirm("刪除這張照片？") && onDelete(p)} className="absolute right-1 top-1 rounded bg-black/50 px-1 text-[10px] text-white opacity-0 transition group-hover:opacity-100">✕</button>
          )}
        </div>
      ))}
    </div>
  );
}

// 更新旅程要送完整欄位：從目前資料組出來再蓋上要改的
export function tripBody(trip, patch = {}) {
  const keys = ["name", "destination", "emoji", "start_date", "end_date", "status", "budget", "budget_split", "currency", "fx_rate", "travelers", "lat", "lon", "country", "sync_items", "note"];
  return { ...Object.fromEntries(keys.map((k) => [k, trip[k]])), ...patch };
}

// 分享連結模式：{ name, can_edit, token }；我自己看時是 null。用來藏起記帳、AI、記事本這些對方不該碰的東西
export const GuestCtx = createContext(null);
export const useGuest = () => useContext(GuestCtx);
