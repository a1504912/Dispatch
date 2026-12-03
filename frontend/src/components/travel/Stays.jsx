import { useState } from "react";
import { aiStay, createStay, deleteStay, deleteTripFile, patchStay, updateStay, uploadTripFile } from "../../api/travel";
import { mapSearchUrl } from "../../travelGeo";
import TxHost from "./TxHost.jsx";
import {
  AIBusy,
  Check,
  Chip,
  Empty,
  Label,
  Modal,
  Photos,
  ProviderPicker,
  STAY_STATUS,
  btnGhost,
  btnPrimary,
  btnSoft,
  card,
  errMsg,
  field,
  fileUrl,
  md,
  money,
  pastedImages,
  prepImage,
  useAIJob,
  useProvider, useGuest
} from "./ui";

const today = () => new Date().toISOString().slice(0, 10);

/* ---------- 新增／編輯候選 ---------- */
function StayForm({ trip, initial, onClose, onSaved }) {
  const isEdit = Boolean(initial?.id);
  const [f, setF] = useState(() => ({
    hotel: initial?.hotel || "",
    room: initial?.room || "",
    area: initial?.area || "",
    platform: initial?.platform || "",
    check_in: initial?.check_in || trip.start_date || "",
    check_out: initial?.check_out || (trip.end_date && trip.end_date !== trip.start_date ? trip.end_date : ""),
    price_total: initial?.price_total ?? "",
    price_local: initial?.price_local ?? false,
    beds: initial?.beds || "",
    size: initial?.size ?? "",
    capacity: initial?.capacity ?? "",
    breakfast: Boolean(initial?.breakfast),
    free_cancel: Boolean(initial?.free_cancel),
    cancel_deadline: initial?.cancel_deadline || "",
    pay_at_hotel: Boolean(initial?.pay_at_hotel),
    rating: initial?.rating ?? "",
    distance: initial?.distance || "",
    url: initial?.url || "",
    pros: initial?.pros || "",
    cons: initial?.cons || "",
    note: initial?.note || "",
    status: initial?.status || "candidate",
    tx_id: initial?.tx_id ?? null,
  }));
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const [pending, setPending] = useState([]);
  const [photos, setPhotos] = useState(initial?.photos || []);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const nights = f.check_in && f.check_out && f.check_out > f.check_in ? Math.round((new Date(f.check_out) - new Date(f.check_in)) / 86400000) : null;
  const totalTwd = f.price_total === "" ? null : f.price_local && trip.fx_rate ? Number(f.price_total) * trip.fx_rate : Number(f.price_total);

  async function save() {
    if (!f.hotel.trim()) return setErr("請輸入飯店名稱");
    setSaving(true);
    setErr("");
    const body = {
      ...f,
      check_in: f.check_in || null,
      check_out: f.check_out || null,
      cancel_deadline: f.free_cancel ? f.cancel_deadline || null : null,
      price_total: f.price_total === "" ? null : Number(f.price_total),
      size: f.size === "" ? null : Number(f.size),
      capacity: f.capacity === "" ? null : Number(f.capacity),
      rating: f.rating === "" ? null : Number(f.rating),
    };
    try {
      let out = isEdit ? await updateStay(initial.id, body) : await createStay(trip.id, body);
      const sid = isEdit ? initial.id : Math.max(...out.stays.map((x) => x.id));
      for (const file of pending) out = await uploadTripFile(trip.id, await prepImage(file), "stay", sid);
      onSaved(out);
    } catch (e) {
      setErr(errMsg(e));
      setSaving(false);
    }
  }
  async function removePhoto(p) {
    const out = await deleteTripFile(p.id);
    setPhotos(out.stays.find((x) => x.id === initial.id)?.photos || []);
  }
  return (
    <Modal
      title={isEdit ? "編輯住宿候選" : "新增住宿候選"}
      wide
      onClose={onClose}
      footer={
        <>
          {isEdit && (
            <button onClick={async () => window.confirm(`刪除「${initial.hotel}」？`) && onSaved(await deleteStay(initial.id))} className="text-sm text-rose-400 hover:text-rose-600">刪除</button>
          )}
          <div className="flex-1" />
          <button onClick={onClose} className={btnGhost}>取消</button>
          <button onClick={save} disabled={saving} className={btnPrimary}>{saving ? "儲存中…" : "儲存"}</button>
        </>
      }
    >
      <div onPaste={(e) => { const imgs = pastedImages(e); if (imgs.length) setPending((x) => [...x, ...imgs]); }} className="space-y-3.5">
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <Label>飯店 *</Label>
            <input autoFocus={!isEdit} value={f.hotel} onChange={(e) => set({ hotel: e.target.value })} placeholder="例：澳門威尼斯人" className={field} />
          </div>
          <div>
            <Label>房型</Label>
            <input value={f.room} onChange={(e) => set({ room: e.target.value })} placeholder="例：皇室套房、豪華雙床房" className={field} />
          </div>
          <div>
            <Label>區域</Label>
            <input value={f.area} onChange={(e) => set({ area: e.target.value })} placeholder="例：路氹" className={field} />
          </div>
          <div>
            <Label>訂房平台</Label>
            <input list="stay-platforms" value={f.platform} onChange={(e) => set({ platform: e.target.value })} placeholder="Agoda、Booking、官網…" className={field} />
            <datalist id="stay-platforms">{["Agoda", "Booking.com", "Trip.com", "Expedia", "Hotels.com", "官網", "易遊網", "雄獅"].map((x) => <option key={x} value={x} />)}</datalist>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label>入住</Label>
            <input type="date" value={f.check_in} onChange={(e) => set({ check_in: e.target.value })} className={field} />
          </div>
          <div>
            <Label hint={nights ? `${nights} 晚` : ""}>退房</Label>
            <input type="date" value={f.check_out} min={f.check_in || undefined} onChange={(e) => set({ check_out: e.target.value })} className={field} />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div className="col-span-2">
            <Label hint={totalTwd != null && nights ? `每晚約 ${money(totalTwd / nights)}` : ""}>總價（整段住宿）</Label>
            <input type="number" value={f.price_total} onChange={(e) => set({ price_total: e.target.value })} className={field} />
          </div>
          <div>
            <Label>幣別</Label>
            <select value={f.price_local ? "local" : "twd"} onChange={(e) => set({ price_local: e.target.value === "local" })} disabled={trip.currency === "TWD"} className={field}>
              <option value="twd">台幣</option>
              {trip.currency !== "TWD" && <option value="local">{trip.currency}</option>}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-4 gap-2">
          <div className="col-span-2">
            <Label>床型</Label>
            <input value={f.beds} onChange={(e) => set({ beds: e.target.value })} placeholder="1 大床／2 單人床" className={field} />
          </div>
          <div>
            <Label hint="㎡">大小</Label>
            <input type="number" value={f.size} onChange={(e) => set({ size: e.target.value })} className={field} />
          </div>
          <div>
            <Label>可住</Label>
            <input type="number" value={f.capacity} onChange={(e) => set({ capacity: e.target.value })} placeholder="人" className={field} />
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Check checked={f.breakfast} onChange={(v) => set({ breakfast: v })}>🍳 含早餐</Check>
          <Check checked={f.free_cancel} onChange={(v) => set({ free_cancel: v })}>🆓 可免費取消</Check>
          <Check checked={f.pay_at_hotel} onChange={(v) => set({ pay_at_hotel: v })}>💳 到店付款</Check>
        </div>
        {f.free_cancel && (
          <div>
            <Label hint="到期前會推播提醒你">免費取消期限</Label>
            <input type="date" value={f.cancel_deadline} onChange={(e) => set({ cancel_deadline: e.target.value })} className={field} />
          </div>
        )}
        <div className="grid grid-cols-3 gap-2">
          <div>
            <Label hint="10 分制">評分</Label>
            <input type="number" step="0.1" min={0} max={10} value={f.rating} onChange={(e) => set({ rating: e.target.value })} placeholder="8.9" className={field} />
          </div>
          <div className="col-span-2">
            <Label>交通／位置</Label>
            <input value={f.distance} onChange={(e) => set({ distance: e.target.value })} placeholder="例：走路到大三巴 10 分、有免費接駁" className={field} />
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <Label>👍 優點</Label>
            <textarea rows={2} value={f.pros} onChange={(e) => set({ pros: e.target.value })} className={field} />
          </div>
          <div>
            <Label>👎 缺點</Label>
            <textarea rows={2} value={f.cons} onChange={(e) => set({ cons: e.target.value })} className={field} />
          </div>
        </div>
        <div>
          <Label>連結</Label>
          <input value={f.url} onChange={(e) => set({ url: e.target.value })} placeholder="訂房頁網址" className={field} />
        </div>
        <div>
          <Label>備註</Label>
          <input value={f.note} onChange={(e) => set({ note: e.target.value })} className={field} />
        </div>
        <div>
          <Label>狀態</Label>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(STAY_STATUS).map(([k, v]) => (
              <button key={k} type="button" onClick={() => set({ status: k })} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${f.status === k ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200"}`}>{v.label}</button>
            ))}
          </div>
        </div>
        <div>
          <Label hint="房間、浴室、景觀…可以 Ctrl+V 貼上">照片</Label>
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

/* ---------- AI 讀截圖 ---------- */
function AIStay({ trip, onClose, onParsed }) {
  const [provider, setProvider] = useProvider();
  const [text, setText] = useState("");
  const [img, setImg] = useState(null);
  const ai = useAIJob();
  async function go() {
    const r = await ai.run(aiStay(trip.id, { provider, text, file: img }));
    if (r) onParsed(r.stay, img);
  }
  return (
    <Modal
      title="✨ AI 讀訂房頁"
      onClose={ai.busy ? () => {} : onClose}
      footer={
        <>
          <div className="flex-1" />
          <button onClick={onClose} disabled={ai.busy} className={btnGhost}>取消</button>
          <button onClick={go} disabled={ai.busy || (!img && !text.trim())} className={btnPrimary}>{ai.busy ? "讀取中…" : "整理"}</button>
        </>
      }
    >
      <div onPaste={(e) => { const imgs = pastedImages(e); if (imgs[0]) setImg(imgs[0]); }} className="space-y-3">
        <p className="text-sm text-slate-600">把 Agoda、Booking… 的房型截圖貼上來（Ctrl+V），或貼文字，AI 幫你填好比較表。</p>
        <ProviderPicker value={provider} onChange={setProvider} />
        {img ? (
          <div className="flex items-center gap-2">
            <img src={URL.createObjectURL(img)} alt="" className="h-24 rounded-lg object-cover ring-1 ring-slate-200" />
            <button onClick={() => setImg(null)} className="text-xs text-rose-500">移除</button>
          </div>
        ) : (
          <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-200 bg-slate-50 py-6 text-sm text-slate-500 hover:border-indigo-300">
            <span className="text-3xl">🖼️</span>Ctrl+V 貼上，或點這裡選截圖
            <input type="file" accept="image/*" className="hidden" onChange={(e) => { setImg(e.target.files?.[0] || null); e.target.value = ""; }} />
          </label>
        )}
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="或貼上文字：飯店、房型、價格、取消政策…" className={field} />
        {ai.busy && <AIBusy elapsed={ai.elapsed} text="AI 讀取中" />}
        {ai.error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600">{ai.error}</p>}
      </div>
    </Modal>
  );
}

/* ---------- 比較表 ---------- */
function CompareTable({ trip, list, best, onOpen }) {
  const rows = [
    ["照片", (s) => (s.photos[0] ? <img src={fileUrl(s.photos[0])} alt="" className="h-16 w-24 rounded-lg object-cover" /> : <span className="text-slate-300">—</span>)],
    ["狀態", (s) => <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${STAY_STATUS[s.status].tone}`}>{STAY_STATUS[s.status].label}</span>],
    ["房型", (s) => s.room || "—"],
    ["區域", (s) => s.area || "—"],
    ["總價", (s) => (s.total_twd != null ? <b>{money(s.total_twd)}</b> : "—"), "price"],
    ["每晚", (s) => (s.per_night_twd != null ? money(s.per_night_twd) : "—"), "night"],
    ["晚數", (s) => (s.nights ? `${s.nights} 晚（${md(s.check_in)}–${md(s.check_out)}）` : "—")],
    ["評分", (s) => (s.rating != null ? `${s.rating}` : "—"), "rating"],
    ["大小", (s) => (s.size ? `${s.size} ㎡` : "—"), "size"],
    ["床型", (s) => s.beds || "—"],
    ["可住", (s) => (s.capacity ? `${s.capacity} 人` : "—")],
    ["早餐", (s) => (s.breakfast ? "✅ 含早" : "—"), "breakfast"],
    ["免費取消", (s) => (s.free_cancel ? `✅ ${s.cancel_deadline ? `到 ${md(s.cancel_deadline)}` : ""}` : "✗"), "cancel"],
    ["付款", (s) => (s.pay_at_hotel ? "到店付" : "預付")],
    ["交通", (s) => s.distance || "—"],
    ["優點", (s) => <span className="text-emerald-700">{s.pros || "—"}</span>],
    ["缺點", (s) => <span className="text-rose-600">{s.cons || "—"}</span>],
    ["平台", (s) => (s.url ? <a href={s.url} target="_blank" rel="noreferrer" className="text-indigo-600 underline">{s.platform || "連結"}</a> : s.platform || "—")],
  ];
  const isBest = (key, s) =>
    (key === "price" && best.price === s.id) ||
    (key === "night" && best.night === s.id) ||
    (key === "rating" && best.rating === s.id) ||
    (key === "size" && best.size === s.id) ||
    (key === "breakfast" && s.breakfast) ||
    (key === "cancel" && s.free_cancel);
  return (
    <div className="overflow-x-auto rounded-2xl bg-white shadow-sm ring-1 ring-slate-100">
      <table className="min-w-full text-xs">
        <thead>
          <tr>
            <th className="sticky left-0 z-10 bg-white p-2" />
            {list.map((s) => (
              <th key={s.id} className="min-w-[9.5rem] border-l border-slate-100 p-2 text-left align-top">
                <button onClick={() => onOpen(s)} className="text-left font-black text-slate-800 hover:text-indigo-600">{s.hotel}</button>
                {best.value === s.id && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-700">🏆 CP 值</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, render, key]) => (
            <tr key={label} className="border-t border-slate-100">
              <td className="sticky left-0 z-10 whitespace-nowrap bg-slate-50 p-2 font-bold text-slate-500">{label}</td>
              {list.map((s) => (
                <td key={s.id} className={`border-l border-slate-100 p-2 align-top text-slate-700 ${key && isBest(key, s) ? "bg-emerald-50 font-semibold text-emerald-800" : ""}`}>{render(s)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- 一張卡 ---------- */
function StayCard({ trip, s, best, onEdit, onStatus }) {
  const guest = useGuest();
  const badges = [
    best.price === s.id && "💰 最便宜",
    best.rating === s.id && "⭐ 評分最高",
    best.size === s.id && "📐 最大",
    best.value === s.id && "🏆 CP 值最高",
  ].filter(Boolean);
  const cancelSoon = s.free_cancel && s.cancel_deadline && s.cancel_deadline >= today() && (new Date(s.cancel_deadline) - new Date(today())) / 86400000 <= 7;
  return (
    <div className={`flex flex-col overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ${s.status === "booked" ? "ring-2 ring-emerald-400" : s.status === "favorite" ? "ring-2 ring-amber-300" : "ring-slate-100"} ${s.status === "rejected" ? "opacity-50" : ""}`}>
      <div className="relative h-36 bg-gradient-to-br from-emerald-50 to-sky-100">
        {s.photos[0] ? <img src={fileUrl(s.photos[0])} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span className="absolute inset-0 flex items-center justify-center text-5xl opacity-50">🏨</span>}
        <span className={`absolute left-2 top-2 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${STAY_STATUS[s.status].tone}`}>{STAY_STATUS[s.status].label}</span>
        {s.photos.length > 1 && <span className="absolute bottom-2 right-2 rounded bg-black/50 px-1.5 text-[10px] text-white">📷 {s.photos.length}</span>}
        <div className="absolute right-2 top-2 flex flex-col items-end gap-1">
          {badges.map((b) => <span key={b} className="rounded-md bg-white/95 px-1.5 py-0.5 text-[10px] font-bold text-slate-800 shadow">{b}</span>)}
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <div>
          <p className="font-black leading-tight text-slate-800">{s.hotel}</p>
          <p className="text-xs text-slate-500">{[s.room, s.area, s.platform].filter(Boolean).join("・")}</p>
        </div>
        <div className="flex items-end justify-between">
          <div>
            <p className="text-xl font-black text-slate-900">{s.total_twd != null ? money(s.total_twd) : "—"}</p>
            <p className="text-[11px] text-slate-400">
              {s.price_local && s.price_total != null ? `${trip.currency} ${Math.round(s.price_total).toLocaleString()}・` : ""}
              {s.nights ? `${s.nights} 晚・每晚 ${money(s.per_night_twd)}` : "總價"}
            </p>
          </div>
          {s.rating != null && <span className="rounded-lg bg-indigo-600 px-2 py-1 text-sm font-black text-white">{s.rating}</span>}
        </div>
        <div className="flex flex-wrap gap-1 text-[10px] font-semibold">
          {s.breakfast && <span className="rounded bg-orange-50 px-1.5 py-0.5 text-orange-700">🍳 含早</span>}
          {s.free_cancel ? <span className={`rounded px-1.5 py-0.5 ${cancelSoon ? "bg-amber-100 text-amber-800" : "bg-emerald-50 text-emerald-700"}`}>🆓 免費取消{s.cancel_deadline && `到 ${md(s.cancel_deadline)}`}</span> : <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-500">不可取消</span>}
          {s.pay_at_hotel && <span className="rounded bg-sky-50 px-1.5 py-0.5 text-sky-700">到店付</span>}
          {s.size && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">{s.size}㎡</span>}
          {s.beds && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">🛏 {s.beds}</span>}
          {s.capacity && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">👥 {s.capacity}</span>}
        </div>
        {s.distance && <p className="text-[11px] text-slate-500">🚶 {s.distance}</p>}
        {s.pros && <p className="text-[11px] text-emerald-700">👍 {s.pros}</p>}
        {s.cons && <p className="text-[11px] text-rose-600">👎 {s.cons}</p>}
        {s.status === "booked" && !guest && <p className="text-[11px] text-slate-400">{s.tx_id ? "💰 已記帳" : "還沒記帳"}</p>}
        <div className="mt-auto flex flex-wrap gap-1 pt-1">
          {s.status !== "favorite" && s.status !== "booked" && <button onClick={() => onStatus("favorite")} className="rounded-lg bg-amber-100 px-2 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-200">⭐ 首選</button>}
          {s.status !== "backup" && s.status !== "booked" && <button onClick={() => onStatus("backup")} className="rounded-lg bg-sky-100 px-2 py-1 text-[11px] font-bold text-sky-700 hover:bg-sky-200">Plan B</button>}
          {s.status !== "booked" ? (
            <button onClick={() => onStatus("booked")} className="rounded-lg bg-emerald-500 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-600">✓ 已訂</button>
          ) : (
            !s.tx_id && !guest && <button onClick={() => onStatus("record")} className="rounded-lg bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100">💰 記帳</button>
          )}
          {s.status !== "rejected" ? (
            <button onClick={() => onStatus("rejected")} className="rounded-lg px-2 py-1 text-[11px] text-slate-400 hover:bg-slate-100">淘汰</button>
          ) : (
            <button onClick={() => onStatus("candidate")} className="rounded-lg px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-100">恢復</button>
          )}
          <div className="flex-1" />
          <a href={s.url || mapSearchUrl(s.hotel, trip.destination)} target="_blank" rel="noreferrer" className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-200">{s.url ? "🔗" : "🗺"}</a>
          <button onClick={onEdit} className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-200">✎</button>
        </div>
      </div>
    </div>
  );
}

export default function Stays({ trip, onChange }) {
  const guest = useGuest();
  const [view, setView] = useState(() => (window.innerWidth >= 768 ? "cards" : "cards"));
  const [form, setForm] = useState(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [pendingImg, setPendingImg] = useState(null);
  const [tx, setTx] = useState(null); // {stay}
  const [breakfast, setBreakfast] = useState(false);
  const [freeCancel, setFreeCancel] = useState(false);
  const [hideRejected, setHideRejected] = useState(true);
  const [maxPrice, setMaxPrice] = useState("");
  const [minRating, setMinRating] = useState("");
  const [area, setArea] = useState("");
  const [sort, setSort] = useState("status");

  const areas = [...new Set(trip.stays.map((s) => s.area).filter(Boolean))];
  const rank = { booked: 0, favorite: 1, backup: 2, candidate: 3, rejected: 4 };
  const list = trip.stays
    .filter((s) => !hideRejected || s.status !== "rejected")
    .filter((s) => !breakfast || s.breakfast)
    .filter((s) => !freeCancel || s.free_cancel)
    .filter((s) => !area || s.area === area)
    .filter((s) => maxPrice === "" || (s.total_twd != null && s.total_twd <= Number(maxPrice)))
    .filter((s) => minRating === "" || (s.rating != null && s.rating >= Number(minRating)))
    .sort((a, b) => {
      if (sort === "price") return (a.total_twd ?? 1e12) - (b.total_twd ?? 1e12);
      if (sort === "night") return (a.per_night_twd ?? 1e12) - (b.per_night_twd ?? 1e12);
      if (sort === "rating") return (b.rating ?? -1) - (a.rating ?? -1);
      if (sort === "size") return (b.size ?? -1) - (a.size ?? -1);
      return rank[a.status] - rank[b.status] || (a.total_twd ?? 1e12) - (b.total_twd ?? 1e12);
    });
  // 最便宜、評分最高、最大、CP 值（評分 ÷ 每晚價格）
  const live = list.filter((s) => s.status !== "rejected");
  const pickBest = (fn, dir = 1) => {
    let b = null;
    for (const s of live) {
      const v = fn(s);
      if (v == null) continue;
      if (!b || v * dir > b.v * dir) b = { id: s.id, v };
    }
    return live.filter((s) => fn(s) != null).length >= 2 ? b?.id : null;
  };
  const best = {
    price: pickBest((s) => s.total_twd, -1),
    night: pickBest((s) => s.per_night_twd, -1),
    rating: pickBest((s) => s.rating),
    size: pickBest((s) => s.size),
    value: pickBest((s) => (s.rating != null && s.per_night_twd ? s.rating / s.per_night_twd : null)),
  };

  async function setStatus(s, st) {
    if (st === "record") return setTx({ stay: s });
    try {
      const out = await patchStay(s.id, { status: st });
      onChange(out);
      if (!guest && st === "booked" && !s.tx_id && s.total_twd != null && window.confirm(`「${s.hotel}」標成已訂！要順便記一筆帳嗎？（${money(s.total_twd)}）`)) setTx({ stay: s });
    } catch (e) {
      window.alert(errMsg(e));
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => setForm({})} className={btnPrimary}>＋ 新增候選</button>
        {!guest && <button onClick={() => setAiOpen(true)} className="rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 px-3.5 py-2 text-sm font-bold text-white shadow-sm hover:brightness-110">✨ AI 讀訂房截圖</button>}
        <div className="flex-1" />
        <div className="flex rounded-xl bg-slate-100 p-0.5 text-xs font-semibold">
          {[["cards", "🗂 卡片"], ["table", "⚖️ 比較表"]].map(([k, l]) => (
            <button key={k} onClick={() => setView(k)} className={`rounded-lg px-3 py-1.5 ${view === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>{l}</button>
          ))}
        </div>
      </div>

      {trip.stays.length > 0 && (
        <div className={`${card} flex flex-wrap items-center gap-1.5 p-3`}>
          <Chip active={breakfast} onClick={() => setBreakfast(!breakfast)}>🍳 含早</Chip>
          <Chip active={freeCancel} onClick={() => setFreeCancel(!freeCancel)}>🆓 免費取消</Chip>
          <Chip active={hideRejected} onClick={() => setHideRejected(!hideRejected)}>藏起淘汰的</Chip>
          {areas.length > 1 && (
            <select value={area} onChange={(e) => setArea(e.target.value)} className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-600">
              <option value="">全部區域</option>
              {areas.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          )}
          <span className="flex items-center gap-1 text-xs text-slate-500">
            總價 ≤ <input type="number" value={maxPrice} onChange={(e) => setMaxPrice(e.target.value)} placeholder="不限" className="w-20 rounded-full border border-slate-200 px-2 py-0.5 text-xs" />
          </span>
          <span className="flex items-center gap-1 text-xs text-slate-500">
            評分 ≥ <input type="number" step="0.1" value={minRating} onChange={(e) => setMinRating(e.target.value)} placeholder="不限" className="w-14 rounded-full border border-slate-200 px-2 py-0.5 text-xs" />
          </span>
          <select value={sort} onChange={(e) => setSort(e.target.value)} className="ml-auto rounded-full border border-slate-200 bg-white px-2 py-0.5 text-xs text-slate-600">
            <option value="status">排序：已訂／首選優先</option>
            <option value="price">排序：總價低</option>
            <option value="night">排序：每晚低</option>
            <option value="rating">排序：評分高</option>
            <option value="size">排序：房間大</option>
          </select>
        </div>
      )}

      {trip.stays.length === 0 ? (
        <Empty icon="🏨" title="還沒有住宿候選">
          把在看的飯店、房型一個個加進來（截圖貼給 AI 最快），
          <br />
          會自動標出最便宜、評分最高、CP 值最高；選好設「首選」，再留一個「Plan B 備案」。
        </Empty>
      ) : list.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-400">沒有符合篩選的住宿</p>
      ) : view === "table" ? (
        <CompareTable trip={trip} list={list} best={best} onOpen={(s) => setForm(s)} />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((s) => <StayCard key={s.id} trip={trip} s={s} best={best} onEdit={() => setForm(s)} onStatus={(st) => setStatus(s, st)} />)}
        </div>
      )}
      {trip.stays.length > 0 && <p className="text-center text-[11px] text-slate-400">價格會換算成台幣比較（當地幣 × 匯率 {trip.fx_rate || "—"}）；免費取消期限前 3 天、前 1 天、當天會推播提醒。</p>}

      {form && (
        <StayForm
          trip={trip}
          initial={form.id || form.hotel ? form : null}
          onClose={() => { setForm(null); setPendingImg(null); }}
          onSaved={async (t) => {
            // AI 讀出來的那張截圖順便存成照片
            if (pendingImg && !form.id) {
              const sid = Math.max(...t.stays.map((x) => x.id));
              t = await uploadTripFile(trip.id, await prepImage(pendingImg), "stay", sid).catch(() => t);
            }
            onChange(t);
            setForm(null);
            setPendingImg(null);
          }}
        />
      )}
      {aiOpen && (
        <AIStay
          trip={trip}
          onClose={() => setAiOpen(false)}
          onParsed={(stay, img) => {
            setAiOpen(false);
            setPendingImg(img);
            setForm({ ...stay, status: "candidate" });
          }}
        />
      )}
      {tx && !guest && (
        <TxHost
          initial={{
            kind: "expense",
            amount: Math.round(tx.stay.total_twd || 0) || "",
            note: `${tx.stay.hotel}${tx.stay.room ? ` ${tx.stay.room}` : ""}`,
            event_id: trip.event_id,
          }}
          onClose={() => setTx(null)}
          onSaved={async (saved) => {
            const out = saved?.id ? await patchStay(tx.stay.id, { tx_id: saved.id }) : null;
            if (out) onChange(out);
            setTx(null);
          }}
        />
      )}
    </div>
  );
}
