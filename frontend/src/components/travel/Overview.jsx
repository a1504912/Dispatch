import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { aiAdvice, ensureNotebook, resyncTrip, updateCheck } from "../../api/travel";
import { weatherIcon } from "../../api/weather";
import { tripDays, tripWeather, ymd } from "../../travelGeo";
import { AIBusy, KindBadge, ProviderPicker, STAY_STATUS, btnPrimary, btnSoft, card, costText, errMsg, field, md, money, useAIJob, useGuest, useProvider, wd } from "./ui";

function Weather({ trip }) {
  const guest = useGuest();
  const [w, setW] = useState(null);
  const [state, setState] = useState("idle");
  useEffect(() => {
    if (!trip.lat || !trip.start_date) return;
    setState("loading");
    tripWeather(trip)
      .then((d) => { setW(d); setState("ok"); })
      .catch(() => setState("err"));
  }, [trip.lat, trip.lon, trip.start_date, trip.end_date]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!trip.lat) return <p className="text-xs text-slate-400">{guest ? "目的地還沒定位，暫時看不到天氣。" : "編輯旅程時把目的地「🔍 定位」，這裡就會顯示當地天氣。"}</p>;
  if (!trip.start_date) return <p className="text-xs text-slate-400">設定日期後顯示天氣。</p>;
  if (state === "loading") return <p className="text-xs text-slate-400">天氣載入中…</p>;
  if (state === "err" || !w) return <p className="text-xs text-slate-400">天氣暫時查不到。</p>;
  const days = tripDays(trip);
  const anyRef = days.some((d) => w.days[d]?.ref);
  return (
    <div>
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {days.map((d) => {
          const x = w.days[d];
          const ic = x ? weatherIcon(x.code) : null;
          return (
            <div key={d} className={`min-w-[4.5rem] flex-1 rounded-xl px-2 py-2 text-center ${x?.ref ? "bg-slate-50" : "bg-sky-50"}`}>
              <p className="text-[11px] font-semibold text-slate-500">{md(d)}（{wd(d)}）</p>
              <p className="text-2xl leading-8">{ic ? ic.emoji : "—"}</p>
              {x ? (
                <>
                  <p className="text-xs font-bold text-slate-700">{Math.round(x.max)}° <span className="font-normal text-slate-400">{Math.round(x.min)}°</span></p>
                  <p className="text-[10px] text-sky-600">{x.ref ? (x.rainMm ? `💧${Math.round(x.rainMm)}mm` : "") : x.rain != null ? `💧${x.rain}%` : ""}</p>
                </>
              ) : (
                <p className="text-[10px] text-slate-400">還太遠</p>
              )}
            </div>
          );
        })}
      </div>
      {anyRef && <p className="mt-1 text-[11px] text-slate-400">灰底是「去年同一天」的實際天氣，當參考；出發前 16 天內會換成預報。</p>}
    </div>
  );
}

function Fx({ trip }) {
  const [local, setLocal] = useState("100");
  const guest = useGuest();
  if (trip.currency === "TWD" || (!trip.fx_rate && !trip.wallets?.[0])) return null;
  const v = Number(local) || 0;
  return (
    <div className={card}>
      <p className="mb-2 text-sm font-black text-slate-700">💱 換算</p>
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">{trip.currency}</span>
          <input type="number" value={local} onChange={(e) => setLocal(e.target.value)} className={`${field} pl-12 text-right font-bold`} />
        </div>
        <span className="text-slate-400">=</span>
        <p className="flex-1 text-right text-lg font-black text-slate-800">{money(v * (trip.fx_rate || trip.wallets?.[0]?.rate || 0))}</p>
      </div>
      <p className="mt-1 text-[11px] text-slate-400">1 {trip.currency} = {trip.fx_rate} 台幣{!guest && "（編輯旅程可以更新匯率）"}</p>
      {trip.wallets?.[0] && (
        <p className="mt-2 rounded-lg bg-teal-50 px-2.5 py-1.5 text-xs text-teal-800">
          💴 錢包還有 <b>{trip.currency} {Math.round(trip.wallets[0].fx).toLocaleString()}</b>（≈ {money(trip.wallets[0].twd)}，平均 1 {trip.currency} = {trip.wallets[0].rate ?? "—"}）
        </p>
      )}
    </div>
  );
}

function AskAI({ trip }) {
  const [provider, setProvider] = useProvider();
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState("");
  const ai = useAIJob();
  async function ask(topic) {
    setAnswer("");
    const r = await ai.run(aiAdvice(trip.id, { provider, topic, question: q }));
    if (r) setAnswer(r.answer);
  }
  return (
    <div className={card}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-sm font-black text-slate-700">🤖 問旅遊顧問</p>
        <div className="w-40"><ProviderPicker value={provider} onChange={setProvider} /></div>
      </div>
      <textarea rows={2} value={q} onChange={(e) => setQ(e.target.value)} placeholder="例：澳門 12 月要穿什麼？哪裡買手信比較好？從機場到飯店怎麼去？" className={field} />
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button onClick={() => ask("free")} disabled={ai.busy || !q.trim()} className={btnPrimary}>問</button>
        <button onClick={() => ask("itinerary")} disabled={ai.busy} className={btnSoft}>幫我檢查行程</button>
        <button onClick={() => ask("stays")} disabled={ai.busy} className={btnSoft}>住宿怎麼選</button>
        <button onClick={() => ask("budget")} disabled={ai.busy} className={btnSoft}>預算夠嗎</button>
      </div>
      {ai.busy && <div className="mt-2"><AIBusy elapsed={ai.elapsed} /></div>}
      {ai.error && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600">{ai.error}</p>}
      {answer && <div className="mt-2 whitespace-pre-wrap rounded-xl bg-slate-50 p-3 text-sm leading-relaxed text-slate-700">{answer}</div>}
    </div>
  );
}

export default function Overview({ trip, onChange, goTab, onEdit }) {
  const navigate = useNavigate();
  const guest = useGuest(); // 分享連結進來的人：沒有行事曆、記事本、記帳、預算、AI
  const [busy, setBusy] = useState("");
  const s = trip.summary;
  const cd = trip.countdown;
  const today = ymd(new Date());
  const active = trip.items.filter((i) => i.plan_id === trip.active_plan_id && !i.parent_id);
  const showDay = cd.phase === "ongoing" ? today : trip.start_date;
  const dayItems = active.filter((i) => i.day === showDay);
  const undone = trip.checks.filter((c) => !c.done);
  const booked = trip.stays.filter((x) => x.status === "booked");
  const fav = trip.stays.find((x) => x.status === "favorite");
  const backup = trip.stays.filter((x) => x.status === "backup");
  const soonCancel = trip.stays.filter((x) => x.free_cancel && x.cancel_deadline && ["booked", "favorite", "backup"].includes(x.status) && x.cancel_deadline >= today && x.cancel_deadline <= addDaysStr(today, 7));
  const total = (s.spent || 0) + (s.planned || 0);
  const budgetPct = trip.budget ? Math.min(100, Math.round((total / trip.budget) * 100)) : 0;
  const spentPct = trip.budget ? Math.min(100, Math.round((s.spent / trip.budget) * 100)) : 0;

  async function act(kind) {
    setBusy(kind);
    try {
      onChange(kind === "sync" ? await resyncTrip(trip.id) : await ensureNotebook(trip.id));
    } catch (e) {
      window.alert(errMsg(e));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        {/* 倒數 */}
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-sky-500 via-indigo-600 to-violet-700 p-5 text-white shadow-lg shadow-indigo-200">
          <div className="pointer-events-none absolute -right-6 -top-8 text-[8rem] opacity-20">{trip.emoji}</div>
          <p className="text-xs font-semibold text-white/80">{trip.destination || "目的地未填"}・{trip.travelers} 人</p>
          <p className="mt-2 text-4xl font-black tracking-tight">
            {cd.phase === "upcoming" ? (cd.days === 0 ? "今天出發！" : <>{cd.days}<span className="ml-1 text-lg">天後出發</span></>) : cd.phase === "ongoing" ? <>第 {cd.days}<span className="ml-1 text-lg">天／共 {cd.total} 天</span></> : cd.phase === "past" ? "旅程結束了" : "還沒定日期"}
          </p>
          <p className="mt-1 text-sm text-white/85">
            {trip.start_date ? `${trip.start_date.replaceAll("-", "/")}（${wd(trip.start_date)}）– ${md(trip.end_date)}（${wd(trip.end_date)}）` : guest ? "日期還沒定" : <button onClick={onEdit} className="underline">設定日期</button>}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {!guest && (trip.event_exists ? (
              <button onClick={() => navigate(`/dashboard?event=${trip.event_id}`)} className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold backdrop-blur hover:bg-white/25">📅 行事曆</button>
            ) : trip.start_date ? (
              <button onClick={() => act("sync")} disabled={busy === "sync"} className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold hover:bg-white/25">📅 排進行事曆</button>
            ) : null)}
            {!guest && (trip.notebook_exists ? (
              <button onClick={() => navigate(`/notes?nb=${trip.notebook_id}`)} className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold hover:bg-white/25">📒 記事本</button>
            ) : (
              <button onClick={() => act("nb")} disabled={busy === "nb"} className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold hover:bg-white/25">📒 建記事本</button>
            ))}
            {!guest && <button onClick={() => goTab("budget")} className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold hover:bg-white/25">💰 記一筆</button>}
            {guest && <button onClick={() => goTab("places")} className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold hover:bg-white/25">📍 想去的地方</button>}
            <button onClick={() => goTab("itinerary")} className="rounded-full bg-white px-3 py-1 text-xs font-bold text-indigo-700 hover:bg-white/90">🗓️ 排行程</button>
          </div>
        </div>

        {/* 天氣 */}
        <div className={card}>
          <p className="mb-2 text-sm font-black text-slate-700">🌤️ {trip.destination || "當地"}天氣</p>
          <Weather trip={trip} />
        </div>

        {/* 當天行程 */}
        <div className={card}>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-black text-slate-700">{cd.phase === "ongoing" ? "📍 今天的行程" : "🗓️ 第一天的行程"}{showDay && <span className="ml-1 font-normal text-slate-400">{md(showDay)}（{wd(showDay)}）</span>}</p>
            <button onClick={() => goTab("itinerary")} className="text-xs font-semibold text-indigo-600 hover:underline">全部行程 →</button>
          </div>
          {dayItems.length === 0 ? (
            <p className="py-3 text-center text-xs text-slate-400">
              {active.length ? "這天還沒排" : "還沒排行程，"}
              <button onClick={() => goTab("itinerary")} className="font-semibold text-indigo-600 underline">{guest ? "去排" : "去排（可以請 AI 幫忙）"}</button>
            </p>
          ) : (
            <ul className="space-y-1.5">
              {dayItems.map((i) => (
                <li key={i.id} className="flex items-center gap-2 text-sm">
                  <span className="w-12 shrink-0 text-xs font-bold tabular-nums text-slate-400">{i.start_time || "—"}</span>
                  <KindBadge kind={i.kind} />
                  <span className={`min-w-0 flex-1 truncate ${i.done ? "text-slate-400 line-through" : "text-slate-800"}`}>{i.title}</span>
                  {i.booked && <span className="shrink-0 rounded bg-emerald-50 px-1.5 text-[10px] font-bold text-emerald-600">已預約</span>}
                </li>
              ))}
            </ul>
          )}
        </div>

        {!guest && <AskAI trip={trip} />}
      </div>

      <div className="space-y-4">
        {/* 預算（分享連結看不到） */}
        {!guest && <button onClick={() => goTab("budget")} className={`${card} block w-full text-left transition hover:ring-indigo-200`}>
          <p className="mb-1 text-sm font-black text-slate-700">💰 預算</p>
          <p className="text-2xl font-black text-slate-900">{money(s.spent)}<span className="ml-1 text-xs font-medium text-slate-400">{s.advanced > 0 ? "我自己花的" : "已花"}</span></p>
          {s.advanced > 0 && <p className="text-[11px] text-slate-400">另外幫別人代墊 {money(s.advanced)}</p>}
          <p className="text-xs text-slate-500">
            預計還會花 {money(s.planned)}{trip.budget ? `・預算 ${money(trip.budget)}` : ""}
          </p>
          {trip.budget > 0 && (
            <div className="relative mt-2 h-2.5 overflow-hidden rounded-full bg-slate-100">
              <div className="absolute inset-y-0 left-0 rounded-full bg-indigo-200" style={{ width: `${budgetPct}%` }} />
              <div className={`absolute inset-y-0 left-0 rounded-full ${total > trip.budget ? "bg-rose-500" : "bg-indigo-500"}`} style={{ width: `${spentPct}%` }} />
            </div>
          )}
          {trip.budget > 0 && total > trip.budget && <p className="mt-1 text-[11px] font-semibold text-rose-500">加上預估會超出 {money(total - trip.budget)}</p>}
          <p className="mt-1 text-[11px] text-slate-400">每人約 {money(total / Math.max(1, trip.travelers))}</p>
        </button>}

        {/* 住宿 */}
        <button onClick={() => goTab("stays")} className={`${card} block w-full text-left transition hover:ring-indigo-200`}>
          <p className="mb-1.5 text-sm font-black text-slate-700">🏨 住宿</p>
          {booked.length > 0 ? (
            booked.map((x) => (
              <p key={x.id} className="text-sm"><span className="mr-1 rounded bg-emerald-500 px-1.5 text-[10px] font-bold text-white">已訂</span><b>{x.hotel}</b> <span className="text-xs text-slate-400">{x.room}</span><br /><span className="text-xs text-slate-500">{md(x.check_in)}–{md(x.check_out)}・{costText(trip, x.price_total, x.price_local)}</span></p>
            ))
          ) : fav ? (
            <p className="text-sm"><span className={`mr-1 rounded px-1.5 text-[10px] font-bold ${STAY_STATUS.favorite.tone}`}>首選</span>{fav.hotel} <span className="text-xs text-slate-400">還沒訂</span></p>
          ) : (
            <p className="text-xs text-slate-400">{trip.stays.length ? `${trip.stays.length} 個候選在比較中` : "還沒有候選，去加幾個來比較"}</p>
          )}
          {backup.length > 0 && <p className="mt-1 text-xs text-sky-600">Plan B：{backup.map((x) => x.hotel).join("、")}</p>}
          {soonCancel.map((x) => (
            <p key={x.id} className="mt-1 rounded-lg bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700">⏰ {x.hotel} 免費取消到 {md(x.cancel_deadline)}</p>
          ))}
        </button>

        {/* 清單 */}
        <div className={card}>
          <div className="mb-1.5 flex items-center justify-between">
            <p className="text-sm font-black text-slate-700">✅ {guest ? "我的清單" : "行前清單"} <span className="font-normal text-slate-400">{s.checks_done}/{s.checks_total}</span></p>
            <button onClick={() => goTab("checklist")} className="text-xs font-semibold text-indigo-600 hover:underline">全部 →</button>
          </div>
          {s.checks_total > 0 && (
            <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-400" style={{ width: `${Math.round((s.checks_done / s.checks_total) * 100)}%` }} /></div>
          )}
          {undone.slice(0, 6).map((c) => (
            <label key={c.id} className="flex cursor-pointer items-center gap-2 py-0.5 text-sm text-slate-700">
              <input type="checkbox" checked={false} onChange={async () => onChange(await updateCheck(c.id, { title: c.title, section: c.section, done: true }))} className="h-4 w-4 accent-emerald-500" />
              <span className="truncate">{c.title}</span>
            </label>
          ))}
          {s.checks_total > 0 && undone.length === 0 && <p className="text-xs font-semibold text-emerald-600">都準備好了 🎉</p>}
          {s.checks_total === 0 && <p className="text-xs text-slate-400">還沒有清單</p>}
        </div>

        <Fx trip={trip} />
      </div>
    </div>
  );
}

function addDaysStr(s, n) {
  const [y, m, d] = s.split("-").map(Number);
  const x = new Date(y, m - 1, d + n);
  return ymd(x);
}
