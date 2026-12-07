import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { deleteTrip, getTrip, listTrips } from "../api/travel";
import { authUrl } from "../api/client";
import TripForm from "../components/travel/TripForm.jsx";
import Overview from "../components/travel/Overview.jsx";
import Itinerary from "../components/travel/Itinerary.jsx";
import Places from "../components/travel/Places.jsx";
import Stays from "../components/travel/Stays.jsx";
import TripBudget from "../components/travel/TripBudget.jsx";
import Checklist from "../components/travel/Checklist.jsx";
import Files from "../components/travel/Files.jsx";
import ShareModal from "../components/travel/ShareModal.jsx";
import { Empty, btnPrimary, errMsg, md, money } from "../components/travel/ui";

const TABS = [
  ["overview", "🧭 總覽"],
  ["itinerary", "🗓️ 行程"],
  ["places", "📍 景點"],
  ["stays", "🏨 住宿"],
  ["budget", "💰 預算"],
  ["checklist", "✅ 清單"],
  ["files", "📎 文件"],
];

export function countdownText(cd) {
  if (!cd) return "";
  if (cd.phase === "upcoming") return cd.days === 0 ? "今天出發" : `還有 ${cd.days} 天`;
  if (cd.phase === "ongoing") return `旅途中・第 ${cd.days}／${cd.total} 天`;
  if (cd.phase === "past") return "已結束";
  return "還沒定日期";
}

function TripCard({ t, onOpen }) {
  const cd = t.countdown;
  const spentPct = t.budget ? Math.min(100, Math.round((t.spent / t.budget) * 100)) : 0;
  const checkPct = t.checks_total ? Math.round((t.checks_done / t.checks_total) * 100) : 0;
  const past = cd.phase === "past";
  return (
    <button onClick={onOpen} className={`group flex h-full w-full flex-col overflow-hidden rounded-2xl bg-white text-left shadow-sm ring-1 ring-slate-100 transition hover:-translate-y-0.5 hover:shadow-md ${past ? "opacity-80" : ""}`}>
      <div className={`relative h-28 w-full shrink-0 ${t.cover ? "" : "bg-gradient-to-br from-sky-400 via-indigo-500 to-violet-600"}`}>
        {t.cover && <img src={authUrl(t.cover)} alt="" className="absolute inset-0 h-full w-full object-cover" />}
        <div className="absolute inset-0 bg-gradient-to-t from-black/55 to-transparent" />
        <span className="absolute left-3 top-2.5 text-3xl drop-shadow">{t.emoji}</span>
        <span className={`absolute right-3 top-3 rounded-full px-2.5 py-0.5 text-xs font-bold ${cd.phase === "ongoing" ? "bg-emerald-400 text-emerald-950" : cd.phase === "upcoming" ? "bg-white/90 text-slate-900" : "bg-black/40 text-white"}`}>
          {countdownText(cd)}
        </span>
        <div className="absolute bottom-2.5 left-3 right-3 text-white">
          <p className="truncate text-lg font-black drop-shadow">{t.name}</p>
          <p className="truncate text-xs text-white/85">
            {t.destination && `${t.destination}・`}
            {t.start_date ? `${md(t.start_date)}${t.end_date && t.end_date !== t.start_date ? `–${md(t.end_date)}` : ""}（${t.days} 天）` : "日期未定"}
          </p>
        </div>
      </div>
      <div className="w-full space-y-2 p-3 text-xs text-slate-500">
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <span>🗓️ {t.items_total} 項行程</span>
          <span>📍 {t.places_total} 個景點</span>
          <span>🏨 {t.stays_booked ? <b className="text-emerald-600">已訂房</b> : `${t.stays_total} 個候選`}</span>
        </div>
        {t.checks_total > 0 && (
          <div>
            <div className="flex justify-between"><span>行前清單</span><span>{t.checks_done}/{t.checks_total}</span></div>
            <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-400" style={{ width: `${checkPct}%` }} /></div>
          </div>
        )}
        <div>
          <div className="flex justify-between"><span>花費</span><span><b className="text-slate-700">{money(t.spent)}</b>{t.budget ? ` / ${money(t.budget)}` : ""}</span></div>
          {t.budget > 0 && (
            <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${t.spent > t.budget ? "bg-rose-500" : "bg-indigo-400"}`} style={{ width: `${spentPct}%` }} /></div>
          )}
        </div>
      </div>
    </button>
  );
}

function TripList() {
  const navigate = useNavigate();
  const [trips, setTrips] = useState(null);
  const [err, setErr] = useState("");
  const [creating, setCreating] = useState(false);
  const [showPast, setShowPast] = useState(false);
  useEffect(() => {
    listTrips().then(setTrips).catch((e) => { setErr(errMsg(e)); setTrips([]); });
  }, []);
  const active = (trips || []).filter((t) => t.countdown.phase !== "past" && t.status !== "cancelled");
  const past = (trips || []).filter((t) => t.countdown.phase === "past" || t.status === "cancelled");
  const next = active.find((t) => t.countdown.phase === "ongoing" || t.countdown.phase === "upcoming");
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-900 max-md:hidden">旅遊</h1>
          <p className="text-sm text-slate-400 max-md:hidden">行程、景點、住宿比較、預算、行前清單，一次規劃好</p>
        </div>
        <button onClick={() => setCreating(true)} className={btnPrimary}>＋ 新增旅程</button>
      </div>

      {next && (
        <button onClick={() => navigate(`/travel/${next.id}`)} className="relative block w-full overflow-hidden rounded-3xl bg-gradient-to-br from-sky-500 via-indigo-600 to-violet-700 p-5 text-left text-white shadow-lg shadow-indigo-200">
          <div className="pointer-events-none absolute -right-8 -top-10 text-[9rem] opacity-20">{next.emoji}</div>
          <p className="text-xs font-semibold text-white/80">{next.countdown.phase === "ongoing" ? "旅途中" : "下一趟旅程"}</p>
          <p className="mt-1 text-2xl font-black">{next.emoji} {next.name}</p>
          <p className="mt-1 text-sm text-white/85">{next.destination} {next.start_date && `・${md(next.start_date)}–${md(next.end_date)}`}</p>
          <p className="mt-3 text-4xl font-black tracking-tight">
            {next.countdown.phase === "ongoing" ? `第 ${next.countdown.days} 天` : next.countdown.days === 0 ? "今天出發！" : <>{next.countdown.days}<span className="ml-1 text-lg">天後出發</span></>}
          </p>
        </button>
      )}

      {err && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600">{err}</p>}
      {trips === null ? (
        <p className="py-16 text-center text-sm text-slate-400">載入中…</p>
      ) : trips.length === 0 ? (
        <Empty icon="🧳" title="還沒有旅程">
          按「＋ 新增旅程」開始規劃：日期會自動排進行事曆、
          <br />
          旅遊期間記帳自動歸到這趟，住宿可以並排比較，還能請 AI 幫你排行程。
        </Empty>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {active.map((t) => <TripCard key={t.id} t={t} onOpen={() => navigate(`/travel/${t.id}`)} />)}
          </div>
          {past.length > 0 && (
            <div>
              <button onClick={() => setShowPast((v) => !v)} className="mb-2 text-sm font-bold text-slate-500 hover:text-slate-700">
                {showPast ? "▾" : "▸"} 已結束／取消（{past.length}）
              </button>
              {showPast && (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {past.map((t) => <TripCard key={t.id} t={t} onOpen={() => navigate(`/travel/${t.id}`)} />)}
                </div>
              )}
            </div>
          )}
        </>
      )}
      {creating && <TripForm onClose={() => setCreating(false)} onSaved={(t) => navigate(`/travel/${t.id}?tab=overview`)} />}
    </div>
  );
}

function TripDetail({ id }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([k]) => k === params.get("tab")) ? params.get("tab") : "overview";
  const [trip, setTrip] = useState(null);
  const [err, setErr] = useState("");
  const [editing, setEditing] = useState(false);
  const [sharing, setSharing] = useState(false);

  function reload() {
    return getTrip(id).then(setTrip).catch((e) => setErr(errMsg(e)));
  }
  useEffect(() => {
    setTrip(null);
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  const goTab = (k) => {
    const p = new URLSearchParams(params);
    p.set("tab", k);
    setParams(p, { replace: true });
  };

  async function remove() {
    const delEvent = window.confirm(`刪除「${trip.name}」？\n\n按「確定」連行事曆上的行程一起刪；按「取消」再問你要不要只刪旅程。`);
    if (!delEvent && !window.confirm("只刪旅遊規劃、保留行事曆上的行程和記帳？")) return;
    await deleteTrip(trip.id, delEvent);
    navigate("/travel");
  }

  if (err) return <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600">{err} <Link to="/travel" className="underline">回旅遊</Link></p>;
  if (!trip) return <p className="py-16 text-center text-sm text-slate-400">載入中…</p>;

  const props = { trip, onChange: setTrip, reload, goTab };
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex items-center gap-2">
        <Link to="/travel" className="rounded-lg px-2 py-1 text-sm text-slate-400 hover:bg-slate-100 hover:text-slate-700">‹ 旅遊</Link>
        <div className="flex-1" />
        <button onClick={() => setSharing(true)} className="rounded-lg px-2.5 py-1 text-sm font-semibold text-indigo-600 hover:bg-indigo-50">🔗 分享</button>
        <button onClick={() => setEditing(true)} className="rounded-lg px-2.5 py-1 text-sm font-semibold text-slate-500 hover:bg-slate-100">✎ 編輯</button>
        <button onClick={remove} className="rounded-lg px-2.5 py-1 text-sm text-slate-300 hover:bg-rose-50 hover:text-rose-500">刪除</button>
      </div>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
        <h1 className="text-2xl font-black text-slate-900">{trip.emoji} {trip.name}</h1>
        <p className="pb-0.5 text-sm text-slate-400">
          {trip.destination && `${trip.destination}・`}
          {trip.start_date ? `${trip.start_date.replaceAll("-", "/")} – ${md(trip.end_date)}（${trip.days} 天）` : "日期未定"}
          ・{trip.travelers} 人
        </p>
        <span className="mb-0.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-bold text-indigo-600">{countdownText(trip.countdown)}</span>
      </div>

      <div className="no-scrollbar sticky top-0 z-20 -mx-3 flex gap-1 overflow-x-auto bg-slate-100/90 px-3 py-1.5 backdrop-blur sm:-mx-1 sm:px-1">
        {TABS.map(([k, l]) => (
          <button key={k} onClick={() => goTab(k)} className={`shrink-0 rounded-xl px-3.5 py-1.5 text-sm font-semibold transition ${tab === k ? "bg-slate-900 text-white shadow" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}>
            {l}
            {k === "checklist" && trip.summary.checks_total > 0 && <span className={`ml-1 text-[10px] ${tab === k ? "text-slate-300" : "text-slate-400"}`}>{trip.summary.checks_done}/{trip.summary.checks_total}</span>}
          </button>
        ))}
      </div>

      {tab === "overview" && <Overview {...props} onEdit={() => setEditing(true)} />}
      {tab === "itinerary" && <Itinerary {...props} />}
      {tab === "places" && <Places {...props} />}
      {tab === "stays" && <Stays {...props} />}
      {tab === "budget" && <TripBudget {...props} />}
      {tab === "checklist" && <Checklist {...props} />}
      {tab === "files" && <Files {...props} />}

      {sharing && <ShareModal trip={trip} onClose={() => setSharing(false)} />}
      {editing && <TripForm initial={trip} onClose={() => setEditing(false)} onSaved={(t) => { setTrip(t); setEditing(false); }} />}
    </div>
  );
}

export default function Travel() {
  const { id } = useParams();
  return id ? <TripDetail id={Number(id)} /> : <TripList />;
}
