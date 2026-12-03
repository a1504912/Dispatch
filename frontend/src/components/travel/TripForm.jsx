import { useEffect, useState } from "react";
import { listCategories } from "../../api/categories";
import { listEventsBrief } from "../../api/events";
import { createTrip, fxRate, travelEventMap, updateTrip } from "../../api/travel";
import { isTravelEvent, tripRange } from "../../trips";
import { CURRENCIES, CURRENCY_BY_COUNTRY, geocode } from "../../travelGeo";
import { Check, Label, Modal, btnGhost, btnPrimary, btnSoft, errMsg, field } from "./ui";

const EMOJIS = ["🧳", "✈️", "🏝️", "🗼", "🏯", "🎡", "🏔️", "🌸", "🍜", "🎢", "🚗", "🚄", "⛩️", "🗽", "🏖️", "🎰"];

export default function TripForm({ initial, onClose, onSaved }) {
  const isEdit = Boolean(initial?.id);
  const [f, setF] = useState(() => ({
    name: initial?.name || "",
    destination: initial?.destination || "",
    emoji: initial?.emoji || "🧳",
    start_date: initial?.start_date || "",
    end_date: initial?.end_date || "",
    status: initial?.status || "planning",
    budget: initial?.budget ?? "",
    currency: initial?.currency || "TWD",
    fx_rate: initial?.fx_rate ?? "",
    travelers: initial?.travelers || 1,
    lat: initial?.lat ?? null,
    lon: initial?.lon ?? null,
    country: initial?.country || "",
    sync_items: Boolean(initial?.sync_items),
    note: initial?.note || "",
    create_event: true,
    create_notebook: true,
    checklist: "auto",
    link_event_id: null,
  }));
  // 行事曆上已經有這趟（例如之前自己建的「澳門行」）→ 直接連過去，不重複建，原本連的記帳也算進來
  const [evOptions, setEvOptions] = useState([]);
  useEffect(() => {
    if (isEdit) return;
    Promise.all([listEventsBrief(), listCategories(), travelEventMap().catch(() => ({ events: {} }))])
      .then(([evs, cats, map]) => {
        const today = new Date().toISOString().slice(0, 10);
        const taken = new Set(Object.keys(map.events || {}).map(Number));
        const list = evs
          .filter((e) => !e.is_task && !taken.has(e.id))
          .map((e) => ({ e, range: tripRange(e), travel: isTravelEvent(e, cats) }))
          .filter((x) => x.range[1] >= today && (x.travel || x.e.all_day || x.range[1] > x.range[0]))
          .sort((a, b) => Number(b.travel) - Number(a.travel) || a.range[0].localeCompare(b.range[0]))
          .slice(0, 40);
        setEvOptions(list);
      })
      .catch(() => {});
  }, [isEdit]);
  function pickEvent(id) {
    const x = evOptions.find((o) => o.e.id === Number(id));
    if (!x) return set({ link_event_id: null });
    const name = x.e.title.replace(/^[\p{Extended_Pictographic}\s]+/u, "").trim();
    set({ link_event_id: x.e.id, name: f.name || name, start_date: x.range[0], end_date: x.range[1] });
  }
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  const [geo, setGeo] = useState(null); // 搜尋結果
  const [geoBusy, setGeoBusy] = useState(false);
  const [fxBusy, setFxBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  async function searchPlace() {
    const q = (f.destination || f.name).trim();
    if (!q) return;
    setGeoBusy(true);
    setErr("");
    try {
      const r = await geocode(q);
      setGeo(r);
      if (!r.length) setErr("找不到這個地點，換個寫法（例：澳門、東京、首爾）");
    } catch {
      setErr("搜尋失敗（網路？）");
    } finally {
      setGeoBusy(false);
    }
  }
  async function pickGeo(g) {
    // 已經自己選了幣別（例：澳門用港幣）就不要蓋掉；還是預設台幣才自動帶
    const cur = f.currency === "TWD" ? CURRENCY_BY_COUNTRY[g.country] || f.currency : f.currency;
    set({ destination: f.destination || g.name, lat: g.lat, lon: g.lon, country: g.country, currency: cur });
    setGeo(null);
    if (cur !== "TWD" && cur !== f.currency) fetchFx(cur);
  }
  async function fetchFx(cur = f.currency) {
    if (cur === "TWD") return;
    setFxBusy(true);
    try {
      const r = await fxRate(cur, "TWD");
      set({ fx_rate: Math.round(r.rate * 10000) / 10000 });
    } catch (e) {
      setErr(`查匯率失敗：${errMsg(e)}（可以自己填）`);
    } finally {
      setFxBusy(false);
    }
  }

  async function save() {
    if (!f.name.trim()) return setErr("請輸入旅程名稱");
    if (f.start_date && f.end_date && f.end_date < f.start_date) return setErr("回程日期不能早於出發日期");
    setSaving(true);
    setErr("");
    const checklist = f.checklist === "auto" ? (f.country && f.country !== "TW" ? "overseas" : f.country === "TW" ? "domestic" : "overseas") : f.checklist;
    const body = {
      ...f,
      start_date: f.start_date || null,
      end_date: f.end_date || f.start_date || null,
      budget: f.budget === "" ? null : Number(f.budget),
      fx_rate: f.fx_rate === "" ? null : Number(f.fx_rate),
      travelers: Number(f.travelers) || 1,
      checklist,
    };
    if (isEdit) body.budget_split = initial.budget_split;
    try {
      const out = isEdit ? await updateTrip(initial.id, body) : await createTrip(body);
      onSaved(out);
    } catch (e) {
      setErr(errMsg(e));
      setSaving(false);
    }
  }

  return (
    <Modal
      title={isEdit ? "編輯旅程" : "新增旅程"}
      onClose={onClose}
      footer={
        <>
          <div className="flex-1" />
          <button onClick={onClose} className={btnGhost}>取消</button>
          <button onClick={save} disabled={saving} className={btnPrimary}>{saving ? "儲存中…" : isEdit ? "儲存" : "建立旅程"}</button>
        </>
      }
    >
      {!isEdit && evOptions.length > 0 && (
        <div className={`rounded-xl p-3 ring-1 ${f.link_event_id ? "bg-sky-50 ring-sky-200" : "bg-slate-50 ring-slate-100"}`}>
          <Label>📅 行事曆上已經有這趟了？</Label>
          <select value={f.link_event_id ?? ""} onChange={(e) => pickEvent(e.target.value)} className={field}>
            <option value="">沒有，幫我建新的</option>
            {evOptions.map(({ e, range, travel }) => (
              <option key={e.id} value={e.id}>{travel ? "🧳 " : ""}{range[0].slice(5).replace("-", "/")}{range[1] !== range[0] ? `–${range[1].slice(5).replace("-", "/")}` : ""} {e.title}</option>
            ))}
          </select>
          {f.link_event_id && <p className="mt-1 text-[11px] text-sky-700">會直接用這個行事曆行程（不重複建），原本連到它的記帳都會算進這趟的花費。</p>}
        </div>
      )}

      <div className="flex gap-2">
        <div>
          <Label>圖示</Label>
          <select value={f.emoji} onChange={(e) => set({ emoji: e.target.value })} className="h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-2 text-xl">
            {EMOJIS.map((e) => <option key={e} value={e}>{e}</option>)}
          </select>
        </div>
        <div className="flex-1">
          <Label>旅程名稱 *</Label>
          <input autoFocus={!isEdit} value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="例：澳門行、東京賞楓" className={field} />
        </div>
      </div>

      <div>
        <Label hint={f.lat ? `📍 已定位（${f.country || "?"}），天氣、幣別會自動帶` : "定位後可以看當地天氣"}>目的地</Label>
        <div className="flex gap-2">
          <input value={f.destination} onChange={(e) => set({ destination: e.target.value })} onKeyDown={(e) => e.key === "Enter" && searchPlace()} placeholder="例：澳門" className={field} />
          <button type="button" onClick={searchPlace} disabled={geoBusy} className={`${btnSoft} shrink-0`}>{geoBusy ? "找…" : "🔍 定位"}</button>
        </div>
        {geo?.length > 0 && (
          <div className="mt-1.5 overflow-hidden rounded-xl ring-1 ring-slate-200">
            {geo.map((g, i) => (
              <button key={i} type="button" onClick={() => pickGeo(g)} className="block w-full border-b border-slate-100 px-3 py-2 text-left text-sm last:border-0 hover:bg-indigo-50">
                {g.label} <span className="text-xs text-slate-400">{g.country}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label>出發日</Label>
          <input type="date" value={f.start_date} onChange={(e) => set({ start_date: e.target.value, end_date: f.end_date && f.end_date >= e.target.value ? f.end_date : e.target.value })} className={field} />
        </div>
        <div>
          <Label>回程日</Label>
          <input type="date" value={f.end_date} min={f.start_date || undefined} onChange={(e) => set({ end_date: e.target.value })} className={field} />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div>
          <Label>人數</Label>
          <input type="number" min={1} value={f.travelers} onChange={(e) => set({ travelers: e.target.value })} className={field} />
        </div>
        <div className="col-span-2">
          <Label hint="台幣">總預算</Label>
          {isEdit && Object.values(initial.budget_split || {}).some((v) => Number(v) > 0) ? (
            <p className={`${field} text-slate-500`}>${Number(initial.budget || 0).toLocaleString()}（各分類預算加總，到「預算」分頁改）</p>
          ) : (
            <input type="number" value={f.budget} onChange={(e) => set({ budget: e.target.value })} placeholder="例：40000" className={field} />
          )}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div>
          <Label>當地幣別</Label>
          <select value={f.currency} onChange={(e) => { set({ currency: e.target.value, fx_rate: e.target.value === "TWD" ? "" : f.fx_rate }); if (e.target.value !== "TWD") fetchFx(e.target.value); }} className={field}>
            {[...new Set([f.currency, ...CURRENCIES])].map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="col-span-2">
          <Label hint={f.currency !== "TWD" ? `1 ${f.currency} = ? 台幣` : ""}>匯率</Label>
          <div className="flex gap-2">
            <input type="number" step="0.0001" disabled={f.currency === "TWD"} value={f.fx_rate} onChange={(e) => set({ fx_rate: e.target.value })} placeholder={f.currency === "TWD" ? "不用換匯" : "例：4.02"} className={`${field} disabled:opacity-50`} />
            {f.currency !== "TWD" && <button type="button" onClick={() => fetchFx()} disabled={fxBusy} className={`${btnSoft} shrink-0`}>{fxBusy ? "…" : "抓即時"}</button>}
          </div>
        </div>
      </div>

      {isEdit && (
        <div>
          <Label>狀態</Label>
          <div className="flex flex-wrap gap-1.5">
            {[["planning", "📝 規劃中"], ["ready", "✅ 準備好了"], ["done", "🏁 已結束"], ["cancelled", "🚫 取消"]].map(([k, l]) => (
              <button key={k} type="button" onClick={() => set({ status: k })} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${f.status === k ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200"}`}>{l}</button>
            ))}
          </div>
        </div>
      )}

      <div>
        <Label>備註</Label>
        <textarea rows={2} value={f.note} onChange={(e) => set({ note: e.target.value })} placeholder="同行的人、航班、想要的節奏（AI 排行程時會參考）" className={field} />
      </div>

      <div className="space-y-1.5 rounded-xl bg-slate-50 p-3">
        <p className="text-xs font-bold text-slate-500">連動</p>
        <div className="flex flex-wrap gap-1.5">
          {!isEdit && !f.link_event_id && <Check checked={f.create_event} onChange={(v) => set({ create_event: v })}>📅 在行事曆建行程</Check>}
          {!isEdit && <Check checked={f.create_notebook} onChange={(v) => set({ create_notebook: v })}>📒 建一本記事本</Check>}
          <Check checked={f.sync_items} onChange={(v) => set({ sync_items: v })}>🗓️ 有時間的行程細項也排進行事曆</Check>
        </div>
        {!isEdit && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs text-slate-500">
            行前清單範本：
            {[["auto", "自動"], ["overseas", "出國"], ["domestic", "國內"], ["", "不要"]].map(([k, l]) => (
              <button key={k} type="button" onClick={() => set({ checklist: k })} className={`rounded-full px-2.5 py-0.5 font-semibold ring-1 ${f.checklist === k ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white ring-slate-200"}`}>{l}</button>
            ))}
          </div>
        )}
        <p className="text-[11px] leading-relaxed text-slate-400">
          行事曆的行程分類是「旅遊」：這段期間記帳會自動帶入這趟，預算頁就看得到實際花費。
        </p>
      </div>
      {err && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600">{err}</p>}
    </Modal>
  );
}
