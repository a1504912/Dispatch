import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { getSharedTrip, setShareToken } from "../api/travel";
import Overview from "../components/travel/Overview.jsx";
import Itinerary from "../components/travel/Itinerary.jsx";
import Places from "../components/travel/Places.jsx";
import Stays from "../components/travel/Stays.jsx";
import Checklist from "../components/travel/Checklist.jsx";
import Files from "../components/travel/Files.jsx";
import { GuestCtx, errMsg, md } from "../components/travel/ui";

// 別人用分享連結打開的旅程：不用登入、沒有側邊欄，只看得到這一趟（沒有記帳、預算；清單是他自己的）
const TABS = [
  ["overview", "🧭 總覽"],
  ["itinerary", "🗓 行程"],
  ["places", "📍 景點"],
  ["stays", "🏨 住宿"],
  ["checklist", "✅ 我的清單"],
  ["files", "📎 文件"],
];

function countdown(c) {
  if (!c) return "";
  if (c.phase === "upcoming") return c.days === 0 ? "今天出發！" : `還有 ${c.days} 天`;
  if (c.phase === "ongoing") return `旅途中・第 ${c.days}/${c.total} 天`;
  if (c.phase === "past") return "已結束";
  return "";
}

export default function SharedTrip() {
  const { token } = useParams();
  // 第一次 render 前就切成分享模式，子畫面打的 API 都會走 /api/share/{token}
  useState(() => setShareToken(token));
  const [trip, setTrip] = useState(null);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    return TABS.some(([k]) => k === t) ? t : "overview";
  });

  function reload() {
    return getSharedTrip(token).then(setTrip).catch((e) => setErr(errMsg(e)));
  }
  useEffect(() => {
    setShareToken(token);
    reload();
    const t = setInterval(() => {
      // 兩個人同時在改：回到這個分頁時重抓一次，看得到對方剛改的
      if (document.visibilityState === "visible") getSharedTrip(token).then(setTrip).catch(() => {});
    }, 60000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  useEffect(() => {
    if (trip) document.title = `${trip.emoji} ${trip.name}`;
  }, [trip?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  const goTab = (k) => {
    setTab(k);
    const u = new URL(window.location.href);
    u.searchParams.set("tab", k);
    window.history.replaceState(null, "", u);
  };

  if (err)
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="max-w-sm rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-slate-100">
          <p className="text-3xl">🔒</p>
          <p className="mt-2 text-sm text-slate-600">{err}</p>
        </div>
      </div>
    );
  if (!trip) return <p className="py-24 text-center text-sm text-slate-400">載入中…</p>;

  const props = { trip, onChange: setTrip, reload, goTab };
  return (
    <GuestCtx.Provider value={trip.share}>
      <div className="min-h-screen bg-slate-50">
        <div className="mx-auto max-w-5xl space-y-4 px-4 py-5">
          <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
            <h1 className="text-2xl font-black text-slate-900">{trip.emoji} {trip.name}</h1>
            <p className="pb-0.5 text-sm text-slate-400">
              {trip.destination && `${trip.destination}・`}
              {trip.start_date ? `${trip.start_date.replaceAll("-", "/")} – ${md(trip.end_date)}（${trip.days} 天）` : "日期未定"}
            </p>
            {countdown(trip.countdown) && <span className="mb-0.5 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-bold text-indigo-600">{countdown(trip.countdown)}</span>}
          </div>
          <p className="rounded-xl bg-white px-3 py-2 text-xs text-slate-500 ring-1 ring-slate-100">
            🔗 這是分享給{trip.share?.name ? ` ${trip.share.name} ` : "你"}的旅程
            {trip.share?.can_edit ? "，行程、景點、住宿都可以一起編輯。" : "（只能看，不能修改）。"}
            「我的清單」只有你自己看得到。
          </p>

          <div className="no-scrollbar sticky top-0 z-20 -mx-4 flex gap-1 overflow-x-auto bg-slate-50/90 px-4 py-1.5 backdrop-blur sm:-mx-1 sm:px-1">
            {TABS.map(([k, l]) => (
              <button key={k} onClick={() => goTab(k)} className={`shrink-0 rounded-xl px-3.5 py-1.5 text-sm font-semibold transition ${tab === k ? "bg-slate-900 text-white shadow" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}>
                {l}
                {k === "checklist" && trip.summary.checks_total > 0 && <span className={`ml-1 text-[10px] ${tab === k ? "text-slate-300" : "text-slate-400"}`}>{trip.summary.checks_done}/{trip.summary.checks_total}</span>}
              </button>
            ))}
          </div>

          {tab === "overview" && <Overview {...props} onEdit={() => {}} />}
          {tab === "itinerary" && <Itinerary {...props} />}
          {tab === "places" && <Places {...props} />}
          {tab === "stays" && <Stays {...props} />}
          {tab === "checklist" && <Checklist {...props} />}
          {tab === "files" && <Files {...props} />}
        </div>
      </div>
    </GuestCtx.Provider>
  );
}
