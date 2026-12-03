import { useMemo, useState } from "react";
import {
  aiPlaces,
  createPlace,
  createPlacesBulk,
  deletePlace,
  deleteTripFile,
  placeFromUrl,
  autoPlacePhotos,
  getTrip,
  schedulePlace,
  waitJob,
  updatePlace,
  uploadTripFile,
} from "../../api/travel";
import { mapSearchUrl, tripDays } from "../../travelGeo";
import {
  AIBusy,
  Check,
  Chip,
  Empty,
  KINDS,
  KindBadge,
  Label,
  Modal,
  PLACE_KINDS,
  PLACE_STATUS,
  PRIORITY,
  Photos,
  ProviderPicker,
  TAG_SUGGEST,
  btnGhost,
  btnPrimary,
  btnSoft,
  card,
  costText,
  errMsg,
  field,
  fileUrl,
  md,
  pastedImages,
  prepImage,
  twd,
  useAIJob,
  useProvider,
  wd, useGuest
} from "./ui";
import TripMap from "./TripMap.jsx";
import MiniMap from "./MiniMap.jsx";

/* ---------- 新增／編輯地點 ---------- */
function PlaceForm({ trip, initial, onClose, onSaved }) {
  const isEdit = Boolean(initial?.id);
  const [f, setF] = useState(() => ({
    name: initial?.name || "",
    kind: initial?.kind || "spot",
    area: initial?.area || "",
    tags: initial?.tags || [],
    priority: initial?.priority || 2,
    status: initial?.status || "want",
    est_cost: initial?.est_cost ?? "",
    cost_local: initial?.cost_local ?? trip.currency !== "TWD",
    duration_min: initial?.duration_min ?? "",
    open_hours: initial?.open_hours || "",
    indoor: Boolean(initial?.indoor),
    rating: initial?.rating ?? "",
    url: initial?.url || "",
    address: initial?.address || "",
    note: initial?.note || "",
    lat: initial?.lat ?? null,
    lon: initial?.lon ?? null,
    image_url: initial?.id ? "" : initial?.image_url || "",
  }));
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const [tagInput, setTagInput] = useState("");
  const [pending, setPending] = useState([]); // 還沒上傳的照片
  const [photos, setPhotos] = useState(initial?.photos || []);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const areas = [...new Set(trip.places.map((p) => p.area).filter(Boolean))];
  const toggleTag = (t) => set({ tags: f.tags.includes(t) ? f.tags.filter((x) => x !== t) : [...f.tags, t] });

  async function save() {
    if (!f.name.trim()) return setErr("請輸入名稱");
    setSaving(true);
    setErr("");
    const extra = tagInput.trim() && !f.tags.includes(tagInput.trim()) ? [tagInput.trim()] : [];
    const body = {
      ...f,
      tags: [...f.tags, ...extra],
      est_cost: f.est_cost === "" ? null : Number(f.est_cost),
      duration_min: f.duration_min === "" ? null : Number(f.duration_min),
      rating: f.rating === "" ? null : Number(f.rating),
    };
    if (isEdit) {
      delete body.lat; // 座標改用地圖調整；地址改了主機會自動重查
      delete body.lon;
      delete body.image_url;
    }
    try {
      let out = isEdit ? await updatePlace(initial.id, body) : await createPlace(trip.id, body);
      const pid = isEdit ? initial.id : Math.max(...out.places.map((p) => p.id));
      for (const file of pending) out = await uploadTripFile(trip.id, await prepImage(file), "place", pid);
      onSaved(out);
    } catch (e) {
      setErr(errMsg(e));
      setSaving(false);
    }
  }
  async function removePhoto(p) {
    const out = await deleteTripFile(p.id);
    setPhotos(out.places.find((x) => x.id === initial.id)?.photos || []);
  }
  return (
    <Modal
      title={isEdit ? "編輯地點" : "新增想去的地方"}
      onClose={onClose}
      footer={
        <>
          {isEdit && (
            <button
              onClick={async () => {
                if (!window.confirm(`刪除「${initial.name}」？（已排進行程的項目會保留）`)) return;
                try {
                  onSaved(await deletePlace(initial.id));
                } catch (e) {
                  setErr(errMsg(e));
                }
              }}
              className="text-sm text-rose-400 hover:text-rose-600"
            >
              刪除
            </button>
          )}
          <div className="flex-1" />
          <button onClick={onClose} className={btnGhost}>取消</button>
          <button onClick={save} disabled={saving} className={btnPrimary}>{saving ? "儲存中…" : "儲存"}</button>
        </>
      }
    >
      <div onPaste={(e) => { const imgs = pastedImages(e); if (imgs.length) setPending((x) => [...x, ...imgs]); }} className="space-y-3.5">
        <div>
          <Label>類型</Label>
          <div className="flex flex-wrap gap-1.5">
            {PLACE_KINDS.map((k) => (
              <button key={k} type="button" onClick={() => set({ kind: k })} className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${f.kind === k ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200"}`}>{KINDS[k].emoji} {KINDS[k].label}</button>
            ))}
          </div>
        </div>
        <div>
          <Label>名稱 *</Label>
          <input autoFocus={!isEdit} value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="例：大三巴牌坊、黃枝記、官也街" className={field} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label>區域</Label>
            <input list="trip-areas" value={f.area} onChange={(e) => set({ area: e.target.value })} placeholder="例：氹仔" className={field} />
            <datalist id="trip-areas">{areas.map((a) => <option key={a} value={a} />)}</datalist>
          </div>
          <div>
            <Label>優先度</Label>
            <div className="flex gap-1">
              {[1, 2, 3].map((p) => (
                <button key={p} type="button" onClick={() => set({ priority: p })} className={`flex-1 rounded-lg py-2 text-xs font-bold ring-1 ${f.priority === p ? `${PRIORITY[p].tone} ring-transparent` : "bg-white text-slate-500 ring-slate-200"}`}>{PRIORITY[p].label}</button>
              ))}
            </div>
          </div>
        </div>
        <div>
          <Label>標籤（篩選用）</Label>
          <div className="flex flex-wrap gap-1.5">
            {[...new Set([...TAG_SUGGEST, ...f.tags])].map((t) => (
              <button key={t} type="button" onClick={() => toggleTag(t)} className={`rounded-full px-2.5 py-0.5 text-xs ring-1 ${f.tags.includes(t) ? "bg-indigo-600 font-semibold text-white ring-indigo-600" : "bg-white text-slate-500 ring-slate-200"}`}>{t}</button>
            ))}
          </div>
          <input value={tagInput} onChange={(e) => setTagInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && tagInput.trim()) { e.preventDefault(); toggleTag(tagInput.trim()); setTagInput(""); } }} placeholder="自訂標籤，Enter 加入" className={`${field} mt-1.5`} />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Check checked={f.indoor} onChange={(v) => set({ indoor: v })}>☔ 室內（雨天也能去）</Check>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <Label hint="每人">花費</Label>
            <input type="number" value={f.est_cost} onChange={(e) => set({ est_cost: e.target.value })} placeholder="免費填 0" className={field} />
          </div>
          <div>
            <Label>幣別</Label>
            <select value={f.cost_local ? "local" : "twd"} onChange={(e) => set({ cost_local: e.target.value === "local" })} disabled={trip.currency === "TWD"} className={field}>
              <option value="twd">台幣</option>
              {trip.currency !== "TWD" && <option value="local">{trip.currency}</option>}
            </select>
          </div>
          <div>
            <Label hint="分鐘">停留</Label>
            <input type="number" value={f.duration_min} onChange={(e) => set({ duration_min: e.target.value })} placeholder="90" className={field} />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div className="col-span-2">
            <Label>營業時間</Label>
            <input value={f.open_hours} onChange={(e) => set({ open_hours: e.target.value })} placeholder="10:00–22:00、週三休" className={field} />
          </div>
          <div>
            <Label hint="0~5">評分</Label>
            <input type="number" step="0.1" min={0} max={5} value={f.rating} onChange={(e) => set({ rating: e.target.value })} placeholder="4.5" className={field} />
          </div>
        </div>
        <div>
          <Label>地址</Label>
          <input value={f.address} onChange={(e) => set({ address: e.target.value })} className={field} />
        </div>
        <div>
          <Label>連結</Label>
          <input value={f.url} onChange={(e) => set({ url: e.target.value })} placeholder="Google 地圖、IG、部落格…" className={field} />
        </div>
        <div>
          <Label>備註</Label>
          <textarea rows={2} value={f.note} onChange={(e) => set({ note: e.target.value })} placeholder="必點的菜、要預約、注意事項" className={field} />
        </div>
        {isEdit && (
          <div>
            <Label>狀態</Label>
            <div className="flex gap-1.5">
              {Object.entries(PLACE_STATUS).map(([k, l]) => (
                <button key={k} type="button" onClick={() => set({ status: k })} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${f.status === k ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200"}`}>{l}</button>
              ))}
            </div>
          </div>
        )}
        <div>
          <Label hint="可以直接 Ctrl+V 貼上">照片</Label>
          {f.image_url && (
            <div className="mb-1.5 flex items-center gap-2">
              <img src={f.image_url} alt="" referrerPolicy="no-referrer" className="h-20 w-28 rounded-lg object-cover ring-1 ring-slate-200" onError={(e) => { e.currentTarget.style.display = "none"; }} />
              <span className="text-xs text-slate-500">從網址抓到的照片，存檔時一起存</span>
              <button type="button" onClick={() => set({ image_url: "" })} className="text-xs text-rose-500">不要</button>
            </div>
          )}
          <Photos photos={photos} onDelete={isEdit ? removePhoto : null} />
          {pending.length > 0 && <p className="mt-1 text-xs text-indigo-600">要上傳 {pending.length} 張（按儲存時上傳）</p>}
          <label className={`${btnSoft} mt-1.5 inline-block cursor-pointer px-3 py-1.5 text-xs`}>
            📷 選照片
            <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => { setPending((x) => [...x, ...e.target.files]); e.target.value = ""; }} />
          </label>
        </div>
        {err && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600">{err}</p>}
      </div>
    </Modal>
  );
}

/* ---------- 貼網址新增 ---------- */
const URL_RE = /https?:\/\/[^\s<>"']+/g;
function UrlAdd({ trip, onSingle, onBulk }) {
  const [provider, setProvider] = useProvider();
  const [useAI, setUseAI] = useState(() => {
    try {
      return localStorage.getItem("dispatch.placeUrlAI") !== "0";
    } catch {
      return true;
    }
  });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  async function go(raw = text) {
    const urls = [...new Set(raw.match(URL_RE) || [])];
    if (!urls.length) return setErr("找不到網址");
    setErr("");
    const got = [];
    const fails = [];
    for (let i = 0; i < urls.length; i++) {
      setBusy(urls.length > 1 ? `讀取 ${i + 1}/${urls.length}…` : useAI ? "讀網頁＋AI 整理中…" : "讀網頁中…");
      try {
        const r = await waitJob(placeFromUrl(trip.id, { url: urls[i], provider, use_ai: useAI }));
        got.push(r.place);
      } catch (e) {
        fails.push(`${urls[i].slice(0, 40)}…：${errMsg(e)}`);
      }
    }
    setBusy("");
    if (got.length === 1 && urls.length === 1) {
      setText("");
      onSingle(got[0]); // 一個網址：打開表單確認
    } else if (got.length) {
      await onBulk(got); // 好幾個：直接全部加入
      setText("");
    }
    if (fails.length) setErr(`讀不到 ${fails.length} 個：${fails.join("；")}`);
  }
  return (
    <div className={`${card} space-y-2 p-3`}>
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const t = e.clipboardData.getData("text");
            if (URL_RE.test(t) && !text.trim()) {
              e.preventDefault();
              setText(t);
              go(t); // 貼上就開始
            }
            URL_RE.lastIndex = 0;
          }}
          onKeyDown={(e) => e.key === "Enter" && go()}
          disabled={Boolean(busy)}
          placeholder="🔗 貼上網址自動新增：Google 地圖、餐廳官網、部落格、IG…（可以一次貼好幾個）"
          className={`${field} min-w-[14rem] flex-1`}
        />
        <button onClick={() => go()} disabled={Boolean(busy) || !text.trim()} className={btnPrimary}>{busy || "讀取"}</button>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={useAI} onChange={(e) => { setUseAI(e.target.checked); try { localStorage.setItem("dispatch.placeUrlAI", e.target.checked ? "1" : "0"); } catch { /* ignore */ } }} className="h-3.5 w-3.5 accent-indigo-600" />
          請 AI 補分類、區域、標籤、花費、停留時間（約 30 秒）
        </label>
        {useAI && <div className="w-40"><ProviderPicker value={provider} onChange={setProvider} /></div>}
      </div>
      {busy && <p className="text-xs text-indigo-600">⏳ {busy}</p>}
      {err && <p className="rounded-lg bg-rose-50 px-3 py-1.5 text-xs text-rose-600">{err}</p>}
    </div>
  );
}

/* ---------- 排進行程 ---------- */
function ScheduleModal({ trip, place, onClose, onDone }) {
  const days = tripDays(trip);
  const [planId, setPlanId] = useState(trip.active_plan_id);
  const [day, setDay] = useState(days[0] || "");
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      onDone(await schedulePlace(place.id, { plan_id: planId, day: day || null, start_time: time }));
    } catch (e) {
      window.alert(errMsg(e));
      setBusy(false);
    }
  }
  return (
    <Modal
      title={`把「${place.name}」排進行程`}
      onClose={onClose}
      footer={
        <>
          <div className="flex-1" />
          <button onClick={onClose} className={btnGhost}>取消</button>
          <button onClick={go} disabled={busy} className={btnPrimary}>排進去</button>
        </>
      }
    >
      {trip.plans.length > 1 && (
        <div>
          <Label>方案</Label>
          <div className="flex flex-wrap gap-1.5">
            {trip.plans.map((p) => (
              <button key={p.id} onClick={() => setPlanId(p.id)} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${planId === p.id ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white text-slate-600 ring-slate-200"}`}>{p.id === trip.active_plan_id && "★ "}{p.name}</button>
            ))}
          </div>
        </div>
      )}
      <div>
        <Label>哪一天</Label>
        <div className="flex flex-wrap gap-1.5">
          {days.map((d, i) => (
            <button key={d} onClick={() => setDay(d)} className={`rounded-xl px-3 py-1.5 text-xs font-semibold ring-1 ${day === d ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200"}`}>Day {i + 1}<span className="block font-normal">{md(d)}（{wd(d)}）</span></button>
          ))}
          <button onClick={() => setDay("")} className={`rounded-xl px-3 py-1.5 text-xs font-semibold ring-1 ${day === "" ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-500 ring-slate-200"}`}>還沒決定</button>
        </div>
      </div>
      <div>
        <Label hint={place.duration_min ? `會自動算結束時間（停留 ${place.duration_min} 分）` : ""}>開始時間（選填）</Label>
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={field} />
      </div>
      {(() => {
        const same = trip.items.filter((i) => i.plan_id === planId && !i.parent_id && i.day === day && day).sort((a, b) => (a.start_time || "99").localeCompare(b.start_time || "99"));
        return same.length ? (
          <div className="rounded-xl bg-slate-50 p-2.5 text-xs text-slate-500">
            <p className="mb-1 font-bold">這天已經排了</p>
            {same.map((i) => <p key={i.id}>{i.start_time || "—"} {KINDS[i.kind]?.emoji} {i.title}</p>)}
          </div>
        ) : null;
      })()}
    </Modal>
  );
}

/* ---------- AI 推薦 ---------- */
function AIRecommend({ trip, onClose, onAdded }) {
  const [provider, setProvider] = useProvider();
  const [prompt, setPrompt] = useState("");
  const [count, setCount] = useState(12);
  const [img, setImg] = useState(null);
  const [res, setRes] = useState(null);
  const [pick, setPick] = useState({});
  const [saving, setSaving] = useState(false);
  const ai = useAIJob();
  async function go() {
    setRes(null);
    const r = await ai.run(aiPlaces(trip.id, { provider, prompt, count, file: img }));
    if (r) {
      setRes(r.places);
      setPick(Object.fromEntries(r.places.map((p, i) => [i, true])));
    }
  }
  async function add() {
    setSaving(true);
    try {
      onAdded(await createPlacesBulk(trip.id, res.filter((_, i) => pick[i])));
    } catch (e) {
      window.alert(errMsg(e));
      setSaving(false);
    }
  }
  const n = Object.values(pick).filter(Boolean).length;
  return (
    <Modal
      title="✨ AI 推薦想去的地方"
      wide
      onClose={ai.busy ? () => {} : onClose}
      footer={
        <>
          <div className="flex-1" />
          <button onClick={onClose} disabled={ai.busy} className={btnGhost}>關閉</button>
          {res ? (
            <button onClick={add} disabled={!n || saving} className={btnPrimary}>{saving ? "加入中…" : `加入 ${n} 個`}</button>
          ) : (
            <button onClick={go} disabled={ai.busy} className={btnPrimary}>{ai.busy ? "找中…" : img ? "從截圖整理" : "推薦"}</button>
          )}
        </>
      }
    >
      {!res && (
        <div onPaste={(e) => { const imgs = pastedImages(e); if (imgs[0]) setImg(imgs[0]); }} className="space-y-3">
          <ProviderPicker value={provider} onChange={setProvider} />
          <div>
            <Label>想要什麼樣的（選填）</Label>
            <textarea rows={2} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="例：喜歡拍照、想吃在地小吃、雨天也能去的、適合帶長輩" className={field} />
          </div>
          <div className="flex items-center gap-3">
            <div className="w-28">
              <Label>幾個</Label>
              <input type="number" min={3} max={30} value={count} onChange={(e) => setCount(e.target.value)} className={field} />
            </div>
            <div className="flex-1">
              <Label hint="IG 貼文、部落格、地圖截圖都可以，Ctrl+V 貼上">或從截圖整理</Label>
              {img ? (
                <div className="flex items-center gap-2 text-xs">
                  <img src={URL.createObjectURL(img)} alt="" className="h-12 w-12 rounded-lg object-cover" />
                  <button onClick={() => setImg(null)} className="text-rose-500">移除</button>
                </div>
              ) : (
                <label className={`${btnSoft} inline-block cursor-pointer px-3 py-1.5 text-xs`}>
                  📷 選截圖
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => { setImg(e.target.files?.[0] || null); e.target.value = ""; }} />
                </label>
              )}
            </div>
          </div>
          {ai.busy && <AIBusy elapsed={ai.elapsed} text="AI 找地點中" />}
          {ai.error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600">{ai.error}</p>}
        </div>
      )}
      {res && (
        <div className="space-y-1.5">
          {res.length === 0 && <p className="py-6 text-center text-sm text-slate-400">AI 沒找到新的地方（可能都已經在清單裡了）</p>}
          {res.map((p, i) => (
            <label key={i} className={`flex cursor-pointer items-start gap-2 rounded-xl px-3 py-2 ring-1 ${pick[i] ? "bg-indigo-50/60 ring-indigo-200" : "bg-white ring-slate-200"}`}>
              <input type="checkbox" checked={Boolean(pick[i])} onChange={(e) => setPick({ ...pick, [i]: e.target.checked })} className="mt-1 h-4 w-4 accent-indigo-600" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <KindBadge kind={p.kind} />
                  <b className="text-sm text-slate-800">{p.name}</b>
                  <span className={`rounded px-1.5 text-[10px] font-bold ${PRIORITY[p.priority].tone}`}>{PRIORITY[p.priority].label}</span>
                  {p.rating && <span className="text-[11px] text-amber-600">★ {p.rating}</span>}
                </span>
                <span className="block text-[11px] text-slate-500">{[p.area, p.indoor ? "室內" : "", p.duration_min ? `${p.duration_min} 分` : "", p.est_cost != null ? costText(trip, p.est_cost, p.cost_local) : "", p.open_hours].filter(Boolean).join("・")}</span>
                {p.note && <span className="block text-[11px] text-slate-400">{p.note}</span>}
                {p.tags?.length > 0 && <span className="mt-0.5 flex flex-wrap gap-1">{p.tags.map((t) => <span key={t} className="rounded bg-slate-100 px-1.5 text-[10px] text-slate-500">{t}</span>)}</span>}
              </span>
            </label>
          ))}
          <button onClick={() => setRes(null)} className="text-xs text-indigo-600 hover:underline">← 重新找</button>
        </div>
      )}
    </Modal>
  );
}

/* ---------- 一張卡 ---------- */
function PlaceCard({ trip, p, scheduled, onEdit, onSchedule, onChange }) {
  const cover = p.photos[0];
  async function setStatus(st) {
    try {
      onChange(await updatePlace(p.id, { ...p, status: st }));
    } catch (e) {
      window.alert(errMsg(e));
    }
  }
  return (
    <div className={`flex flex-col overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-100 ${p.status === "skip" ? "opacity-50" : ""}`}>
      <div className="relative h-28 bg-gradient-to-br from-slate-100 to-slate-200">
        {cover ? (
          <img src={fileUrl(cover)} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : p.lat != null ? (
          <MiniMap lat={p.lat} lon={p.lon} emoji={KINDS[p.kind]?.emoji} />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-5xl opacity-60">{KINDS[p.kind]?.emoji}</span>
        )}
        <span className={`absolute left-2 top-2 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${PRIORITY[p.priority].tone}`}>{PRIORITY[p.priority].label}</span>
        {scheduled.length > 0 && <span className="absolute right-2 top-2 rounded-md bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold text-white">已排 {scheduled.join("、")}</span>}
        {p.status === "visited" && <span className="absolute bottom-2 right-2 rounded-md bg-slate-900/70 px-1.5 py-0.5 text-[10px] font-bold text-white">✓ 去過了</span>}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <div className="flex items-start gap-1.5">
          <KindBadge kind={p.kind} />
          <p className="min-w-0 flex-1 font-bold leading-tight text-slate-800">{p.name}</p>
        </div>
        <p className="text-[11px] text-slate-500">
          {[p.area, p.rating ? `★ ${p.rating}` : "", p.est_cost != null ? (p.est_cost === 0 ? "免費" : costText(trip, p.est_cost, p.cost_local)) : "", p.duration_min ? `${p.duration_min} 分` : ""].filter(Boolean).join("・")}
        </p>
        {p.open_hours && <p className="text-[11px] text-slate-400">🕒 {p.open_hours}</p>}
        {(p.tags.length > 0 || p.indoor) && (
          <div className="flex flex-wrap gap-1">
            {p.indoor && !p.tags.includes("室內") && <span className="rounded bg-sky-50 px-1.5 text-[10px] font-semibold text-sky-600">☔ 室內</span>}
            {p.tags.map((t) => <span key={t} className="rounded bg-slate-100 px-1.5 text-[10px] text-slate-500">{t}</span>)}
          </div>
        )}
        {p.note && <p className="line-clamp-2 text-[11px] text-slate-400">{p.note}</p>}
        <div className="mt-auto flex flex-wrap gap-1 pt-1.5">
          <button onClick={onSchedule} className="rounded-lg bg-indigo-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-indigo-700">＋ 排進行程</button>
          <a href={p.url || mapSearchUrl(p.address || p.name, trip.destination)} target="_blank" rel="noreferrer" className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-200">{p.url ? "🔗" : "🗺"}</a>
          <button onClick={onEdit} className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-200">✎</button>
          <select value={p.status} onChange={(e) => setStatus(e.target.value)} className="ml-auto rounded-lg bg-slate-50 px-1 py-1 text-[11px] text-slate-500 ring-1 ring-slate-200">
            {Object.entries(PLACE_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
      </div>
    </div>
  );
}

export default function Places({ trip, onChange }) {
  const guest = useGuest();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [area, setArea] = useState("");
  const [tags, setTags] = useState([]);
  const [prio, setPrio] = useState(0);
  const [status, setStatus] = useState("active");
  const [rainy, setRainy] = useState(false);
  const [unplanned, setUnplanned] = useState(false);
  const [sort, setSort] = useState("priority");
  const [group, setGroup] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [photoBusy, setPhotoBusy] = useState("");
  const noPhoto = trip.places.filter((p) => !p.photos.length && p.status !== "skip").length;
  async function findPhotos() {
    setPhotoBusy("找照片中…");
    try {
      const r = await waitJob(autoPlacePhotos(trip.id), (sec) => setPhotoBusy(`找照片中…${sec}s`));
      onChange(await getTrip(trip.id));
      if (r.missing.length) window.alert(`找到 ${r.found} 張；找不到：${r.missing.slice(0, 8).join("、")}${r.missing.length > 8 ? "…" : ""}\n（可以編輯地點自己貼照片，或填 Google 地圖網址再找一次）`);
    } catch (e) {
      window.alert(errMsg(e));
    } finally {
      setPhotoBusy("");
    }
  }
  const [form, setForm] = useState(null);
  const [sched, setSched] = useState(null);
  const [aiOpen, setAiOpen] = useState(false);

  const days = tripDays(trip);
  const schedOf = useMemo(() => {
    const m = {};
    for (const i of trip.items) {
      if (!i.place_id || i.plan_id !== trip.active_plan_id) continue;
      const label = i.parent_id ? "備案" : i.day ? `D${days.indexOf(i.day) + 1}` : "未排";
      (m[i.place_id] ??= []).includes(label) || m[i.place_id].push(label);
    }
    return m;
  }, [trip.items, trip.active_plan_id, days]);
  const areas = [...new Set(trip.places.map((p) => p.area).filter(Boolean))];
  const allTags = [...new Set(trip.places.flatMap((p) => p.tags))];

  const list = trip.places
    .filter((p) => (status === "active" ? p.status !== "skip" : status === "all" ? true : p.status === status))
    .filter((p) => !kind || p.kind === kind)
    .filter((p) => !area || p.area === area)
    .filter((p) => !prio || p.priority === prio)
    .filter((p) => !rainy || p.indoor || p.tags.some((t) => t === "室內" || t === "雨天OK"))
    .filter((p) => !unplanned || !schedOf[p.id])
    .filter((p) => tags.every((t) => p.tags.includes(t)))
    .filter((p) => !q || [p.name, p.area, p.note, p.address, ...p.tags].join(" ").toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => {
      if (sort === "rating") return (b.rating ?? -1) - (a.rating ?? -1);
      if (sort === "cost") return (twd(trip, a.est_cost, a.cost_local) ?? 1e12) - (twd(trip, b.est_cost, b.cost_local) ?? 1e12);
      if (sort === "name") return a.name.localeCompare(b.name, "zh-Hant");
      if (sort === "area") return (a.area || "~").localeCompare(b.area || "~", "zh-Hant") || a.priority - b.priority;
      return a.priority - b.priority || (b.rating ?? 0) - (a.rating ?? 0);
    });
  const groups = group ? [...new Set(list.map((p) => p.area || "（沒填區域）"))].map((g) => [g, list.filter((p) => (p.area || "（沒填區域）") === g)]) : [["", list]];
  const filtered = q || kind || area || tags.length || prio || rainy || unplanned || status !== "active";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => setForm({})} className={btnPrimary}>＋ 新增地點</button>
        {!guest && <button onClick={() => setAiOpen(true)} className="rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 px-3.5 py-2 text-sm font-bold text-white shadow-sm hover:brightness-110">✨ AI 推薦／從截圖整理</button>}
        {noPhoto > 0 && (
          <button onClick={findPhotos} disabled={Boolean(photoBusy)} className="rounded-xl bg-white px-3.5 py-2 text-sm font-semibold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-60">
            {photoBusy || `🖼 自動找照片（${noPhoto}）`}
          </button>
        )}
        {trip.places.length > 0 && (
          <button onClick={() => setShowMap((v) => !v)} className={`rounded-xl px-3.5 py-2 text-sm font-semibold ring-1 ${showMap ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200"}`}>🗺 地圖</button>
        )}
        <div className="flex-1" />
        <span className="text-xs text-slate-400">{list.length}／{trip.places.length} 個</span>
      </div>

      {trip.places.length > 0 && (
        <div className={`${card} space-y-2 p-3`}>
          <div className="flex flex-wrap gap-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 搜尋名稱、區域、標籤、備註" className={`${field} min-w-[12rem] flex-1 py-1.5`} />
            <select value={sort} onChange={(e) => setSort(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-2 text-xs text-slate-600">
              <option value="priority">排序：優先度</option>
              <option value="rating">排序：評分高</option>
              <option value="cost">排序：便宜</option>
              <option value="area">排序：區域</option>
              <option value="name">排序：名稱</option>
            </select>
          </div>
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
            <Chip active={!kind} onClick={() => setKind("")}>全部</Chip>
            {PLACE_KINDS.map((k) => <Chip key={k} active={kind === k} onClick={() => setKind(kind === k ? "" : k)}>{KINDS[k].emoji} {KINDS[k].label}</Chip>)}
            <span className="mx-1 w-px shrink-0 bg-slate-200" />
            {[1, 2, 3].map((p) => <Chip key={p} active={prio === p} onClick={() => setPrio(prio === p ? 0 : p)}>{PRIORITY[p].label}</Chip>)}
          </div>
          <div className="-mx-1 flex flex-wrap gap-1.5 px-1">
            {areas.length > 0 && (
              <select value={area} onChange={(e) => setArea(e.target.value)} className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-600">
                <option value="">全部區域</option>
                {areas.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            )}
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-600">
              <option value="active">想去＋去過</option>
              <option value="want">只看想去</option>
              <option value="visited">去過了</option>
              <option value="skip">不去了</option>
              <option value="all">全部</option>
            </select>
            <Chip active={rainy} onClick={() => setRainy(!rainy)}>☔ 雨天可去</Chip>
            <Chip active={unplanned} onClick={() => setUnplanned(!unplanned)}>還沒排進行程</Chip>
            <Chip active={group} onClick={() => setGroup(!group)}>依區域分組</Chip>
            {allTags.map((t) => <Chip key={t} active={tags.includes(t)} onClick={() => setTags(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t])}>#{t}</Chip>)}
            {filtered && <button onClick={() => { setQ(""); setKind(""); setArea(""); setTags([]); setPrio(0); setRainy(false); setUnplanned(false); setStatus("active"); }} className="text-xs text-slate-400 hover:text-slate-600">清除篩選</button>}
          </div>
        </div>
      )}

      <UrlAdd
        trip={trip}
        onSingle={(place) => setForm(place)}
        onBulk={async (places) => {
          try {
            onChange(await createPlacesBulk(trip.id, places));
          } catch (e) {
            window.alert(errMsg(e));
          }
        }}
      />

      {showMap && <TripMap trip={trip} onChange={onChange} planId={trip.active_plan_id} mode="places" />}

      {trip.places.length === 0 ? (
        <Empty icon="📍" title="還沒有想去的地方">
          把景點、餐廳、想逛的店都丟進來，再用篩選（區域、雨天可去、必去…）挑出來排行程。
          {!guest && <><br />懶得找？按「✨ AI 推薦」，或丟一張 IG／部落格截圖讓 AI 整理。</>}
        </Empty>
      ) : list.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-400">沒有符合篩選的地方</p>
      ) : (
        groups.map(([g, ps]) => (
          <div key={g || "all"}>
            {g && <p className="mb-2 mt-1 text-sm font-black text-slate-600">📍 {g} <span className="font-normal text-slate-400">{ps.length}</span></p>}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {ps.map((p) => (
                <PlaceCard key={p.id} trip={trip} p={p} scheduled={schedOf[p.id] || []} onEdit={() => setForm(p)} onSchedule={() => setSched(p)} onChange={onChange} />
              ))}
            </div>
          </div>
        ))
      )}

      {form && (
        <PlaceForm
          trip={trip}
          initial={form.id || form.name ? form : null}
          onClose={() => setForm(null)}
          onSaved={(t) => { onChange(t); setForm(null); }}
        />
      )}
      {sched && <ScheduleModal trip={trip} place={sched} onClose={() => setSched(null)} onDone={(t) => { onChange(t); setSched(null); }} />}
      {aiOpen && <AIRecommend trip={trip} onClose={() => setAiOpen(false)} onAdded={(t) => { onChange(t); setAiOpen(false); }} />}
      {trip.places.some((p) => p.status === "skip") && status === "active" && (
        <p className="text-center text-[11px] text-slate-400">「不去了」的地方先藏起來了，狀態選「不去了」可以看</p>
      )}
    </div>
  );
}
