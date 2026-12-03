import { useEffect, useMemo, useState } from "react";
import {
  activatePlan,
  aiItinerary,
  createItem,
  createPlan,
  deleteItem,
  deletePlan,
  getTrip,
  patchItem,
  reorderItems,
  schedulePlace,
  swapBackup,
  updateItem,
  updatePlan,
} from "../../api/travel";
import { weatherIcon } from "../../api/weather";
import TripMap from "./TripMap.jsx";
import { hotelsOf, planDayOrder, staysOfDay } from "./route";
import { dayRouteUrl, mapSearchUrl, tripDays, tripWeather } from "../../travelGeo";
import {
  AIBusy,
  Check,
  KINDS,
  KindBadge,
  Label,
  Modal,
  ProviderPicker,
  btnGhost,
  btnPrimary,
  btnSoft,
  card,
  costText,
  errMsg,
  field,
  md,
  money,
  twd,
  useAIJob,
  useProvider,
  wd, useGuest
} from "./ui";

const sortItems = (a, b) => (a.start_time || "99:99").localeCompare(b.start_time || "99:99") || a.sort - b.sort || a.id - b.id;

/* ---------- 新增／編輯一項 ---------- */
function ItemForm({ trip, initial, onClose, onSaved }) {
  const isEdit = Boolean(initial?.id);
  const [f, setF] = useState(() => ({
    plan_id: initial?.plan_id || trip.active_plan_id,
    day: initial?.day ?? "",
    start_time: initial?.start_time || "",
    end_time: initial?.end_time || "",
    title: initial?.title || "",
    kind: initial?.kind || "spot",
    place_id: initial?.place_id ?? null,
    parent_id: initial?.parent_id ?? null,
    backup_reason: initial?.backup_reason || "",
    cost: initial?.cost ?? "",
    cost_local: initial?.cost_local ?? trip.currency !== "TWD",
    booked: Boolean(initial?.booked),
    done: Boolean(initial?.done),
    url: initial?.url || "",
    address: initial?.address || "",
    note: initial?.note || "",
  }));
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const days = tripDays(trip);
  const isBackup = Boolean(f.parent_id);
  const parent = isBackup ? trip.items.find((i) => i.id === f.parent_id) : null;
  async function save() {
    if (!f.title.trim()) return setErr("請輸入名稱");
    setSaving(true);
    const body = { ...f, day: f.day || null, cost: f.cost === "" ? null : Number(f.cost) };
    try {
      onSaved(isEdit ? await updateItem(initial.id, body) : await createItem(trip.id, body));
    } catch (e) {
      setErr(errMsg(e));
      setSaving(false);
    }
  }
  return (
    <Modal
      title={isBackup ? (isEdit ? "編輯備案" : `幫「${parent?.title || ""}」加備案`) : isEdit ? "編輯行程" : "新增行程"}
      onClose={onClose}
      footer={
        <>
          <div className="flex-1" />
          <button onClick={onClose} className={btnGhost}>取消</button>
          <button onClick={save} disabled={saving} className={btnPrimary}>{saving ? "儲存中…" : "儲存"}</button>
        </>
      }
    >
      <div>
        <Label>類型</Label>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(KINDS).map(([k, v]) => (
            <button key={k} type="button" onClick={() => set({ kind: k })} className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${f.kind === k ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200"}`}>{v.emoji} {v.label}</button>
          ))}
        </div>
      </div>
      <div>
        <Label>名稱 *</Label>
        <input autoFocus value={f.title} onChange={(e) => set({ title: e.target.value })} placeholder={isBackup ? "例：澳門科學館（室內）" : "例：大三巴牌坊、黃枝記、搭船去氹仔"} className={field} />
      </div>
      {isBackup ? (
        <div>
          <Label>什麼情況改去這裡</Label>
          <div className="flex flex-wrap gap-1.5">
            {["雨天", "客滿／排太久", "太累", "時間不夠", "休館"].map((r) => (
              <button key={r} type="button" onClick={() => set({ backup_reason: r })} className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${f.backup_reason === r ? "bg-sky-600 text-white ring-sky-600" : "bg-white text-slate-600 ring-slate-200"}`}>{r}</button>
            ))}
          </div>
          <input value={f.backup_reason} onChange={(e) => set({ backup_reason: e.target.value })} placeholder="或自己寫" className={`${field} mt-1.5`} />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-3 sm:col-span-1">
              <Label>日期</Label>
              <select value={f.day} onChange={(e) => set({ day: e.target.value })} className={field}>
                <option value="">還沒排日期</option>
                {days.map((d, i) => <option key={d} value={d}>Day {i + 1}・{md(d)}（{wd(d)}）</option>)}
              </select>
            </div>
            <div>
              <Label>開始</Label>
              <input type="time" value={f.start_time} onChange={(e) => set({ start_time: e.target.value })} className={field} />
            </div>
            <div>
              <Label>結束</Label>
              <input type="time" value={f.end_time} onChange={(e) => set({ end_time: e.target.value })} className={field} />
            </div>
          </div>
          {trip.plans.length > 1 && (
            <div>
              <Label>方案</Label>
              <select value={f.plan_id} onChange={(e) => set({ plan_id: Number(e.target.value) })} className={field}>
                {trip.plans.map((p) => <option key={p.id} value={p.id}>{p.name}{p.id === trip.active_plan_id ? "（主方案）" : ""}</option>)}
              </select>
            </div>
          )}
        </>
      )}
      <div className="grid grid-cols-3 gap-2">
        <div className="col-span-2">
          <Label hint="每人">預估花費</Label>
          <input type="number" value={f.cost} onChange={(e) => set({ cost: e.target.value })} placeholder="不填也可以" className={field} />
        </div>
        <div>
          <Label>幣別</Label>
          <select value={f.cost_local ? "local" : "twd"} onChange={(e) => set({ cost_local: e.target.value === "local" })} className={field} disabled={trip.currency === "TWD"}>
            <option value="twd">台幣</option>
            {trip.currency !== "TWD" && <option value="local">{trip.currency}</option>}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Check checked={f.booked} onChange={(v) => set({ booked: v })}>🎫 已預約／已買票</Check>
        {isEdit && <Check checked={f.done} onChange={(v) => set({ done: v })}>✓ 去過了</Check>}
      </div>
      <div>
        <Label>地址</Label>
        <input value={f.address} onChange={(e) => set({ address: e.target.value })} className={field} />
      </div>
      <div>
        <Label>連結</Label>
        <input value={f.url} onChange={(e) => set({ url: e.target.value })} placeholder="訂位、官網、Google 地圖…" className={field} />
      </div>
      <div>
        <Label>備註</Label>
        <textarea rows={2} value={f.note} onChange={(e) => set({ note: e.target.value })} placeholder="交通方式、要點的菜、注意事項" className={field} />
      </div>
      {err && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600">{err}</p>}
    </Modal>
  );
}

/* ---------- 從「想去的地方」排進來 ---------- */
function PlacePicker({ trip, day, parent, onClose, onDone, onCustom }) {
  const [q, setQ] = useState("");
  const [time, setTime] = useState("");
  const [busy, setBusy] = useState(null);
  const used = new Set(trip.items.filter((i) => i.plan_id === trip.active_plan_id && i.place_id).map((i) => i.place_id));
  const list = trip.places
    .filter((p) => p.status !== "skip")
    .filter((p) => !q || p.name.includes(q) || p.area.includes(q) || p.tags.some((t) => t.includes(q)))
    .sort((a, b) => (parent ? Number(b.indoor) - Number(a.indoor) : 0) || Number(used.has(a.id)) - Number(used.has(b.id)) || a.priority - b.priority);
  async function pick(p) {
    setBusy(p.id);
    try {
      onDone(await schedulePlace(p.id, { plan_id: parent ? parent.plan_id : trip.active_plan_id, day: parent ? parent.day : day, start_time: parent ? "" : time, parent_id: parent?.id || null, backup_reason: parent ? (p.indoor ? "雨天" : "") : "" }));
    } catch (e) {
      window.alert(errMsg(e));
      setBusy(null);
    }
  }
  return (
    <Modal title={parent ? `選一個地方當「${parent.title}」的備案` : `排進 ${day ? `${md(day)}（${wd(day)}）` : "未排日期"}`} onClose={onClose}>
      <div className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋名稱、區域、標籤" className={field} />
        {!parent && <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={`${field} w-32`} title="開始時間（選填）" />}
      </div>
      <div className="flex items-center justify-between gap-2">
        {parent ? <p className="text-[11px] text-slate-400">室內的排在前面（適合當雨天備案）</p> : <span />}
        <button onClick={onCustom} className="shrink-0 text-xs font-semibold text-indigo-600 hover:underline">✎ 不在清單裡，自己輸入</button>
      </div>
      {list.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">{trip.places.length ? "沒有符合的地方" : "還沒有「想去的地方」，先到景點頁加（也可以請 AI 推薦）"}</p>
      ) : (
        <div className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-100">
          {list.map((p) => (
            <button key={p.id} onClick={() => pick(p)} disabled={busy != null} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-indigo-50 disabled:opacity-50">
              <KindBadge kind={p.kind} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-slate-800">{p.name}{p.priority === 1 && <span className="ml-1 text-[10px] text-rose-500">必去</span>}</span>
                <span className="block truncate text-[11px] text-slate-400">{[p.area, p.indoor ? "室內" : "", p.duration_min ? `${p.duration_min} 分` : "", p.open_hours].filter(Boolean).join("・")}</span>
              </span>
              {used.has(p.id) && <span className="shrink-0 text-[10px] text-slate-400">已排</span>}
              <span className="shrink-0 text-indigo-600">{busy === p.id ? "…" : "＋"}</span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

/* ---------- AI 排一套 ---------- */
function AIPlanModal({ trip, onClose, onDone }) {
  const [provider, setProvider] = useProvider();
  const [prompt, setPrompt] = useState("");
  const ai = useAIJob();
  async function go() {
    const r = await ai.run(aiItinerary(trip.id, { provider, prompt }));
    if (r) onDone(r);
  }
  return (
    <Modal
      title="✨ AI 幫我排一套行程"
      onClose={ai.busy ? () => {} : onClose}
      footer={
        <>
          <div className="flex-1" />
          <button onClick={onClose} disabled={ai.busy} className={btnGhost}>取消</button>
          <button onClick={go} disabled={ai.busy || !trip.start_date} className={btnPrimary}>{ai.busy ? "排行程中…" : "開始排"}</button>
        </>
      }
    >
      <p className="text-sm text-slate-600">
        AI 會參考你的日期、住宿、<b>想去的地方</b>（{trip.places.length} 個）和目前的安排，排成一個<b>新方案</b>，戶外的會附雨天備案。
        原本的方案不會動，可以並排比較後再決定要用哪個。
      </p>
      {!trip.start_date && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700">先在「編輯」設定旅程日期</p>}
      <div>
        <Label>用哪個 AI</Label>
        <ProviderPicker value={provider} onChange={setProvider} />
      </div>
      <div>
        <Label>想要的節奏、需求（選填）</Label>
        <textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="例：不要太趕、每天睡到 9 點、想吃米其林、一定要去威尼斯人逛街、最後一天下午 4 點的飛機" className={field} />
      </div>
      {ai.busy && <AIBusy elapsed={ai.elapsed} text="AI 排行程中" />}
      {ai.error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600">{ai.error}</p>}
    </Modal>
  );
}

/* ---------- 一項（含備案） ---------- */
function ItemRow({ trip, item, backups, onChange, onEdit, onAddBackup, onMove, canUp, canDown }) {
  const [open, setOpen] = useState(false);
  const place = item.place_id ? trip.places.find((p) => p.id === item.place_id) : null;
  const near = trip.destination;
  async function run(p) {
    try {
      onChange(await p);
    } catch (e) {
      window.alert(errMsg(e));
    }
  }
  return (
    <div className={`rounded-xl ring-1 ${item.done ? "bg-slate-50 ring-slate-100" : "bg-white ring-slate-200"}`}>
      <div className="flex items-start gap-2 px-3 py-2">
        <input type="checkbox" checked={item.done} onChange={(e) => run(patchItem(item.id, { done: e.target.checked }))} className="mt-1 h-4 w-4 shrink-0 accent-emerald-500" title="去過了" />
        <div className="w-11 shrink-0 pt-0.5 text-xs font-bold tabular-nums text-slate-500">
          {item.start_time || "—"}
          {item.end_time && <span className="block font-normal text-slate-300">{item.end_time}</span>}
        </div>
        <button onClick={() => setOpen((v) => !v)} className="min-w-0 flex-1 text-left">
          <div className="flex flex-wrap items-center gap-1.5">
            <KindBadge kind={item.kind} />
            <span className={`font-semibold ${item.done ? "text-slate-400 line-through" : "text-slate-800"}`}>{item.title}</span>
            {item.booked && <span className="rounded bg-emerald-50 px-1.5 text-[10px] font-bold text-emerald-600">🎫 已預約</span>}
            {backups.length > 0 && <span className="rounded bg-sky-50 px-1.5 text-[10px] font-bold text-sky-600">Plan B ×{backups.length}</span>}
          </div>
          <p className="mt-0.5 truncate text-[11px] text-slate-400">
            {[place?.area, item.cost != null ? costText(trip, item.cost, item.cost_local) : "", item.note].filter(Boolean).join("・")}
          </p>
        </button>
        <div className="flex shrink-0 flex-col">
          <button disabled={!canUp} onClick={() => onMove(-1)} className="px-1 text-xs leading-4 text-slate-300 hover:text-slate-600 disabled:opacity-20" title="往上">▲</button>
          <button disabled={!canDown} onClick={() => onMove(1)} className="px-1 text-xs leading-4 text-slate-300 hover:text-slate-600 disabled:opacity-20" title="往下">▼</button>
        </div>
      </div>
      {open && (
        <div className="space-y-2 border-t border-slate-100 px-3 py-2 text-xs">
          {(item.address || item.note) && <p className="whitespace-pre-wrap text-slate-500">{[item.address, item.note].filter(Boolean).join("\n")}</p>}
          <div className="flex flex-wrap gap-1.5">
            <button onClick={onEdit} className={`${btnSoft} px-2.5 py-1 text-xs`}>✎ 編輯</button>
            <button onClick={onAddBackup} className={`${btnSoft} px-2.5 py-1 text-xs`}>＋ 備案（Plan B）</button>
            <a href={item.url || mapSearchUrl(item.address || item.title, near)} target="_blank" rel="noreferrer" className={`${btnSoft} px-2.5 py-1 text-xs`}>{item.url ? "🔗 連結" : "🗺 地圖"}</a>
            <button onClick={() => run(patchItem(item.id, { booked: !item.booked }))} className={`${btnSoft} px-2.5 py-1 text-xs`}>{item.booked ? "取消已預約" : "🎫 標已預約"}</button>
            <button onClick={() => window.confirm(`刪除「${item.title}」？${backups.length ? "（第一個備案會升上來接手）" : ""}`) && run(deleteItem(item.id))} className="rounded-xl px-2.5 py-1 text-xs text-rose-400 hover:bg-rose-50">刪除</button>
          </div>
        </div>
      )}
      {backups.length > 0 && (
        <div className="space-y-1 border-t border-dashed border-sky-100 bg-sky-50/40 px-3 py-1.5">
          {backups.map((b) => (
            <div key={b.id} className="flex items-center gap-2 text-xs">
              <span className="shrink-0 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-700">備案{b.backup_reason ? `・${b.backup_reason}` : ""}</span>
              <span className="shrink-0">{KINDS[b.kind]?.emoji}</span>
              <span className="min-w-0 flex-1 truncate text-slate-700">{b.title}{b.cost != null && <span className="ml-1 text-slate-400">{costText(trip, b.cost, b.cost_local)}</span>}</span>
              <button onClick={() => run(swapBackup(b.id))} className="shrink-0 rounded-md bg-sky-600 px-2 py-0.5 text-[11px] font-bold text-white hover:bg-sky-700" title="改用這個（原本的變成備案）">改用</button>
              <button onClick={() => onEdit(b)} className="shrink-0 px-1 text-slate-400 hover:text-slate-700">✎</button>
              <button onClick={() => window.confirm(`刪除備案「${b.title}」？`) && run(deleteItem(b.id))} className="shrink-0 px-1 text-slate-300 hover:text-rose-500">✕</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------- 方案並排比較 ---------- */
function Compare({ trip, days }) {
  const plans = trip.plans.slice(0, 4);
  const sum = (pid) => trip.items.filter((i) => i.plan_id === pid && !i.parent_id && i.cost != null).reduce((s, i) => s + twd(trip, i.cost, i.cost_local), 0);
  const cols = { gridTemplateColumns: `5rem repeat(${plans.length}, minmax(10rem, 1fr))` };
  const rows = [...days, ""];
  return (
    <div className="overflow-x-auto rounded-2xl bg-white shadow-sm ring-1 ring-slate-100">
      <p className="border-b border-slate-100 px-3 py-1.5 text-[11px] text-slate-400"><span className="rounded bg-amber-50 px-1 font-semibold text-amber-800">黃底</span>＝其他方案同一天沒有的安排</p>
      <div className="grid min-w-max text-xs" style={cols}>
        <div className="sticky left-0 border-b border-slate-100 bg-white p-2" />
        {plans.map((p) => (
          <div key={p.id} className="border-b border-l border-slate-100 p-2">
            <p className="font-black text-slate-800">{p.id === trip.active_plan_id && "★ "}{p.name}</p>
            <p className="text-[11px] text-slate-400">{trip.items.filter((i) => i.plan_id === p.id && !i.parent_id).length} 項・預估 {money(sum(p.id))}</p>
          </div>
        ))}
        {rows.map((d) => {
          const has = plans.some((p) => trip.items.some((i) => i.plan_id === p.id && !i.parent_id && (i.day || "") === d));
          if (!d && !has) return null;
          return [
            <div key={`h${d}`} className="sticky left-0 border-b border-slate-100 bg-slate-50 p-2 font-bold text-slate-500">{d ? <>{md(d)}<span className="block font-normal">（{wd(d)}）</span></> : "未排"}</div>,
            ...plans.map((p) => {
              const its = trip.items.filter((i) => i.plan_id === p.id && !i.parent_id && (i.day || "") === d).sort(sortItems);
              // 別的方案同一天沒有的 → 標黃色，一眼看出差在哪
              const others = plans.filter((x) => x.id !== p.id).map((x) => new Set(trip.items.filter((i) => i.plan_id === x.id && !i.parent_id && (i.day || "") === d).map((i) => i.title)));
              return (
                <div key={`${d}-${p.id}`} className="space-y-1 border-b border-l border-slate-100 p-2">
                  {its.map((i) => {
                    const diff = others.some((set) => !set.has(i.title));
                    return (
                      <p key={i.id} className={`flex gap-1 rounded px-1 ${diff ? "bg-amber-50" : ""}`}><span className="w-9 shrink-0 tabular-nums text-slate-400">{i.start_time}</span><span>{KINDS[i.kind]?.emoji}</span><span className={diff ? "font-semibold text-amber-800" : "text-slate-700"}>{i.title}</span></p>
                    );
                  })}
                  {!its.length && <p className="text-slate-300">—</p>}
                </div>
              );
            }),
          ];
        })}
      </div>
    </div>
  );
}

export default function Itinerary({ trip, onChange, goTab }) {
  const guest = useGuest();
  const [planId, setPlanId] = useState(trip.active_plan_id);
  const [form, setForm] = useState(null); // {initial}
  const [picker, setPicker] = useState(null); // {day} 或 {parent}
  const [aiOpen, setAiOpen] = useState(false);
  const [compare, setCompare] = useState(false);
  const [showMap, setShowMap] = useState(false); // 路線圖
  const [aiDone, setAiDone] = useState(null);
  const [weather, setWeather] = useState(null);
  const days = tripDays(trip);
  useEffect(() => {
    if (!trip.plans.some((p) => p.id === planId)) setPlanId(trip.active_plan_id);
  }, [trip.plans, trip.active_plan_id, planId]);
  useEffect(() => {
    if (trip.lat && trip.start_date) tripWeather(trip).then(setWeather).catch(() => {});
  }, [trip.lat, trip.lon, trip.start_date, trip.end_date]); // eslint-disable-line react-hooks/exhaustive-deps
  const plan = trip.plans.find((p) => p.id === planId) || trip.plans[0];
  const items = useMemo(() => trip.items.filter((i) => i.plan_id === plan?.id), [trip.items, plan]);
  const mains = items.filter((i) => !i.parent_id);
  const backupsOf = (id) => items.filter((i) => i.parent_id === id).sort((a, b) => a.sort - b.sort || a.id - b.id);
  const planCost = mains.filter((i) => i.cost != null).reduce((s, i) => s + twd(trip, i.cost, i.cost_local), 0);

  async function run(p) {
    try {
      onChange(await p);
    } catch (e) {
      window.alert(errMsg(e));
    }
  }
  async function newPlan(copy) {
    const name = window.prompt(copy ? `複製「${plan.name}」成新方案，名字：` : "新方案的名字：", copy ? `Plan ${String.fromCharCode(65 + trip.plans.length)}（${plan.name} 改）` : `Plan ${String.fromCharCode(65 + trip.plans.length)}`);
    if (name == null) return;
    const out = await createPlan(trip.id, { name, copy_from: copy ? plan.id : null }).catch((e) => window.alert(errMsg(e)));
    if (out) {
      onChange(out);
      setPlanId(out.plans[out.plans.length - 1].id);
    }
  }
  async function renamePlan() {
    const name = window.prompt("方案名稱：", plan.name);
    if (!name) return;
    const note = window.prompt("說明（選填，例：雨天版、省錢版）：", plan.note || "") ?? plan.note;
    run(updatePlan(plan.id, { name, note }));
  }
  async function move(day, item, dir) {
    const list = mains.filter((i) => (i.day || "") === (day || "")).sort(sortItems);
    const idx = list.findIndex((i) => i.id === item.id);
    const j = idx + dir;
    if (j < 0 || j >= list.length) return;
    const a = list[idx];
    const b = list[j];
    if (a.start_time && b.start_time && a.start_time !== b.start_time) {
      // 有時間的直接交換時間，順序才會真的換
      await run(patchItem(a.id, { start_time: b.start_time }));
      await run(patchItem(b.id, { start_time: a.start_time }));
      return;
    }
    const ids = list.map((i) => i.id);
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    run(reorderItems(trip.id, { ids }));
  }
  const dayList = [...days, ""];
  const [sorting, setSorting] = useState("");
  async function sortDay(d, di, p) {
    const fmt = (v) => (v < 10 ? v.toFixed(1) : Math.round(v));
    const from = p.hotels.start ? `從「${p.hotels.start.name}」出發` : "";
    const to = p.hotels.end ? `最後回「${p.hotels.end.name}」` : "";
    if (!window.confirm(`Day ${di + 1} 照順路排${from || to ? `（${[from, to].filter(Boolean).join("、")}）` : ""}：\n\n${p.names.map((n, i) => `${i + 1}. ${n}`).join("\n")}\n\n直線距離 ${fmt(p.before)} km → ${fmt(p.after)} km\n有時間的項目會照新順序重新分配原本的時段；交通項目不動；沒有座標的不會動（先到路線圖按「用地址找座標」）。`)) return;
    setSorting(d);
    try {
      onChange(await p.apply());
    } catch (e) {
      window.alert(errMsg(e));
    } finally {
      setSorting("");
    }
  }
  // 住宿也顯示在每天的行程裡：已訂的優先；都還沒訂就顯示首選（標「還沒訂」）
  const booked = trip.stays.filter((x) => x.status === "booked" && x.check_in);
  const favs = trip.stays.filter((x) => x.status === "favorite" && x.check_in);
  const live = trip.stays.filter((x) => x.status !== "rejected" && x.check_in);
  // 已訂 → 首選 → 只有一個候選的話就顯示那一個
  const shownStays = booked.length ? booked : favs.length ? favs : live.length === 1 ? live : [];
  function stayRows(d, which) {
    if (!d) return null;
    const rows = [];
    for (const st of shownStays) {
      const out = st.check_out || st.check_in;
      const tag = st.status === "booked" ? null : <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-700">{st.status === "favorite" ? "首選" : "候選"}・還沒訂</span>;
      if ((which === "out" || which === "any") && d === st.check_out && st.check_out !== st.check_in)
        rows.push({ key: `o${st.id}`, icon: "🧳", text: "退房", st, tag });
      if ((which === "in" || which === "any") && d === st.check_in)
        rows.push({ key: `i${st.id}`, icon: "🏨", text: `入住${st.nights ? `（${st.nights} 晚）` : ""}`, st, tag });
      else if ((which === "in" || which === "any") && d > st.check_in && d < out)
        rows.push({ key: `n${st.id}`, icon: "🌙", text: "今晚住", st, tag });
    }
    if (which === "any") return rows.length > 0;
    if (!rows.length) return null;
    return rows.map((r) => (
      <button key={r.key} onClick={() => goTab("stays")} className="flex w-full items-center gap-2 rounded-xl border border-dashed border-emerald-200 bg-emerald-50/60 px-3 py-2 text-left text-sm hover:bg-emerald-50" title="到住宿頁">
        <span className="w-11 shrink-0 text-xs font-bold text-emerald-600">{r.icon} {r.text.startsWith("退房") ? "退房" : r.text.startsWith("入住") ? "入住" : "住宿"}</span>
        <span className="min-w-0 flex-1 truncate font-semibold text-emerald-900">
          {r.st.hotel}
          {r.st.room && <span className="ml-1 text-xs font-normal text-emerald-700/70">{r.st.room}</span>}
          {r.tag}
        </span>
        <span className="shrink-0 text-[11px] text-emerald-700/70">{r.text}</span>
      </button>
    ));
  }

  return (
    <div className="space-y-4">
      {/* 方案列 */}
      <div className={`${card} space-y-2`}>
        <div className="flex flex-wrap items-center gap-1.5">
          {trip.plans.map((p) => (
            <button key={p.id} onClick={() => setPlanId(p.id)} className={`rounded-xl px-3 py-1.5 text-sm font-bold ring-1 transition ${p.id === plan?.id ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"}`}>
              {p.id === trip.active_plan_id && "★ "}{p.name}
            </button>
          ))}
          <button onClick={() => newPlan(true)} className="rounded-xl px-2.5 py-1.5 text-sm font-semibold text-indigo-600 hover:bg-indigo-50" title="複製目前方案再改（做 Plan B）">＋ 複製成 Plan B</button>
          <button onClick={() => newPlan(false)} className="rounded-xl px-2.5 py-1.5 text-sm text-slate-400 hover:bg-slate-50">＋ 空白方案</button>
          <div className="flex-1" />
          {trip.plans.length > 1 && (
            <button onClick={() => { setCompare((v) => !v); setShowMap(false); }} className={`rounded-xl px-3 py-1.5 text-sm font-semibold ring-1 ${compare ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200"}`}>⚖️ 並排比較</button>
          )}
          <button onClick={() => { setShowMap((v) => !v); setCompare(false); }} className={`rounded-xl px-3 py-1.5 text-sm font-semibold ring-1 ${showMap ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200"}`}>🗺 路線圖</button>
          {!guest && <button onClick={() => setAiOpen(true)} className="rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 px-3 py-1.5 text-sm font-bold text-white shadow-sm hover:brightness-110">✨ AI 排行程</button>}
        </div>
        {plan && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            <span>{mains.length} 項・預估每人 {money(planCost)}{plan.note && `・${plan.note}`}</span>
            <button onClick={renamePlan} className="text-slate-400 hover:text-slate-700">✎ 改名／說明</button>
            {plan.id !== trip.active_plan_id ? (
              <button onClick={() => run(activatePlan(plan.id))} className="rounded-full bg-amber-100 px-2.5 py-0.5 font-bold text-amber-800 hover:bg-amber-200">★ 設成主方案</button>
            ) : (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-700">★ 主方案{trip.sync_items ? "（有時間的已排進行事曆）" : ""}</span>
            )}
            {trip.plans.length > 1 && (
              <button onClick={() => window.confirm(`刪除方案「${plan.name}」和裡面 ${items.length} 項？`) && run(deletePlan(plan.id))} className="text-rose-300 hover:text-rose-500">刪除方案</button>
            )}
          </div>
        )}
        {aiDone && (
          <div className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            ✨ AI 排好了「{aiDone.plan_name}」（{aiDone.items} 項）{aiDone.tips && `：${aiDone.tips}`}
            <button onClick={() => setAiDone(null)} className="ml-2 text-emerald-500">✕</button>
          </div>
        )}
      </div>

      {compare && <Compare trip={trip} days={days} />}
      {showMap && plan && <TripMap trip={trip} onChange={onChange} planId={plan.id} mode="itinerary" />}

      {!compare && !showMap &&
        dayList.map((d, di) => {
          const list = mains.filter((i) => (i.day || "") === d).sort(sortItems);
          if (!d && list.length === 0) return null;
          const w = d && weather?.days?.[d];
          const ic = w ? weatherIcon(w.code) : null;
          // 「這天的路線」從飯店出發、最後回飯店
          const hs = d ? hotelsOf(trip, d) : { start: null, end: null };
          const stops = [hs.start && `${hs.start.ll[0]},${hs.start.ll[1]}`, ...list.filter((i) => i.kind !== "transport").map((i) => i.address || i.title), hs.end && `${hs.end.ll[0]},${hs.end.ll[1]}`].filter(Boolean);
          const order = d && plan ? planDayOrder(trip, plan.id, d) : null;
          const outdoorNoBackup = w && !w.ref && (w.rain ?? 0) >= 60 ? list.filter((i) => ["spot", "activity"].includes(i.kind) && !backupsOf(i.id).length && !trip.places.find((p) => p.id === i.place_id)?.indoor) : [];
          return (
            <div key={d || "none"} className={card}>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <p className="font-black text-slate-800">
                  {d ? <>Day {di + 1}<span className="ml-2 text-sm font-semibold text-slate-500">{md(d)}（{wd(d)}）</span></> : "📥 還沒排日期"}
                </p>
                {ic && <span className={`rounded-full px-2 py-0.5 text-xs ${w.ref ? "bg-slate-50 text-slate-400" : "bg-sky-50 text-sky-700"}`} title={w.ref ? "去年同一天" : "預報"}>{ic.emoji} {Math.round(w.max)}°/{Math.round(w.min)}°{!w.ref && w.rain != null ? ` 💧${w.rain}%` : ""}</span>}
                <div className="flex-1" />
                {order && !order.same && (
                  <button onClick={() => sortDay(d, di, order)} disabled={sorting === d} className="rounded-lg bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100" title="照距離排成最順的路線，從飯店出發、最後回飯店">
                    {sorting === d ? "排序中…" : "🔀 順路排"}
                  </button>
                )}
                {stops.length >= 2 && <a href={dayRouteUrl(stops, trip.destination)} target="_blank" rel="noreferrer" className="text-xs font-semibold text-indigo-600 hover:underline">🗺 這天的路線</a>}
              </div>
              {outdoorNoBackup.length > 0 && (
                <p className="mb-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-700">☔ 這天降雨機率高，{outdoorNoBackup.map((i) => i.title).join("、")} 還沒有雨天備案</p>
              )}
              <div className="space-y-1.5">
                {d && stayRows(d, "out")}
                {list.map((it, k) => (
                  <ItemRow
                    key={it.id}
                    trip={trip}
                    item={it}
                    backups={backupsOf(it.id)}
                    onChange={onChange}
                    onEdit={(b) => setForm({ initial: b && b.id ? b : it })}
                    onAddBackup={() => (trip.places.length ? setPicker({ parent: it }) : setForm({ initial: { parent_id: it.id, plan_id: it.plan_id, kind: "spot" } }))}
                    onMove={(dir) => move(d, it, dir)}
                    canUp={k > 0}
                    canDown={k < list.length - 1}
                  />
                ))}
                {list.length === 0 && !stayRows(d, "any") && <p className="py-2 text-center text-xs text-slate-300">這天還沒有安排</p>}
                {d && stayRows(d, "in")}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button onClick={() => setForm({ initial: { day: d, plan_id: plan.id } })} className={`${btnSoft} px-2.5 py-1 text-xs`}>＋ 新增</button>
                <button onClick={() => setPicker({ day: d })} className={`${btnSoft} px-2.5 py-1 text-xs`}>📍 從想去的地方加</button>
                {d && staysOfDay(trip, d).map((st) => (
                  <button key={st.id} onClick={() => setForm({ initial: { day: d, plan_id: plan.id, kind: "hotel", title: `回飯店（${st.hotel}）`, address: st.address || "" } })}
                    className={`${btnSoft} px-2.5 py-1 text-xs`} title="中途回飯店（放行李、休息），填個時間就會排進去；路線圖、順路排會把它當成固定點">
                    🏨 回飯店{staysOfDay(trip, d).length > 1 ? `（${st.hotel}）` : ""}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      {!compare && !showMap && days.length === 0 && (
        <div className={`${card} text-center text-sm text-slate-500`}>
          旅程還沒設定日期，行程先放在「還沒排日期」；設好日期就能一天一天排。
          <div className="mt-2 flex justify-center gap-2">
            <button onClick={() => setForm({ initial: { day: "", plan_id: plan?.id } })} className={btnSoft}>＋ 新增</button>
            <button onClick={() => goTab("places")} className={btnSoft}>📍 去加想去的地方</button>
          </div>
        </div>
      )}

      {form && (
        <ItemForm
          trip={trip}
          initial={form.initial}
          onClose={() => setForm(null)}
          onSaved={(t) => { onChange(t); setForm(null); }}
        />
      )}
      {picker && (
        <PlacePicker
          trip={trip}
          day={picker.day}
          parent={picker.parent}
          onClose={() => setPicker(null)}
          onDone={(t) => { onChange(t); setPicker(null); }}
          onCustom={() => {
            const pk = picker;
            setPicker(null);
            setForm({ initial: pk.parent ? { parent_id: pk.parent.id, plan_id: pk.parent.plan_id, kind: "spot" } : { day: pk.day, plan_id: plan.id } });
          }}
        />
      )}
      {aiOpen && (
        <AIPlanModal
          trip={trip}
          onClose={() => setAiOpen(false)}
          onDone={async (r) => {
            setAiOpen(false);
            setAiDone(r);
            const t = await getTrip(trip.id);
            onChange(t);
            setPlanId(r.plan_id);
            if (trip.plans.length >= 1) setCompare(false);
          }}
        />
      )}
    </div>
  );
}
