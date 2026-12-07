import { useEffect, useRef, useState } from "react";
import FullCalendar from "@fullcalendar/react";
import { useNavigate, useSearchParams } from "react-router-dom";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import interactionPlugin from "@fullcalendar/interaction";
import zhTwLocale from "@fullcalendar/core/locales/zh-tw";
import { listEvents, setEventCompleted, updateEvent } from "../api/events";
import { listAgents } from "../api/agents";
import { listCategories } from "../api/categories";
import { listSubtasks, updateSubtask } from "../api/subtasks";
import { NO_BACKEND } from "../localMode";
import ImageScheduleModal from "../components/ImageScheduleModal.jsx";
import EventModal from "../components/EventModal.jsx";
import EventList from "../components/EventList.jsx";
import GoogleSync from "../components/GoogleSync.jsx";
import WeekBoard from "../components/WeekBoard.jsx";
import EventSearch from "../components/EventSearch.jsx";
import DayTimeline from "../components/DayTimeline.jsx";
import { getWeatherLoc, setWeatherLoc, getWeekForecast } from "../api/weather";
import { useHolidays } from "../api/holidays";
import { coversDay } from "../eventSpan";
import { travelEventMap } from "../api/travel";

// 手機上行事曆改用精簡設定（預設日檢視、短標題）
const IS_MOBILE = typeof window !== "undefined" && window.innerWidth < 768;
const ymd = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function StatCard({ emoji, label, value, hint, onClick, accent }) {
  const clickable = Boolean(onClick);
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!clickable}
      className={`flex min-w-0 items-center gap-2.5 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 text-left shadow-sm transition sm:gap-4 sm:px-5 sm:py-4 ${
        clickable ? "cursor-pointer hover:-translate-y-0.5 hover:shadow-md" : "cursor-default"
      }`}
    >
      <div
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-lg ring-1 sm:h-11 sm:w-11 sm:text-xl ${
          accent === "red"
            ? "bg-red-50 ring-red-100"
            : accent === "amber"
              ? "bg-amber-50 ring-amber-100"
              : "bg-gradient-to-br from-indigo-50 to-violet-50 ring-indigo-100"
        }`}
      >
        {emoji}
      </div>
      <div className="min-w-0">
        <p className="truncate text-[11px] font-medium text-slate-400 sm:text-xs">
          {label}
          {clickable && <span className="ml-1 text-slate-300">›</span>}
        </p>
        <p className="truncate text-lg font-black text-slate-800 sm:text-xl">
          {value}
          {hint && <span className="ml-1 text-[11px] font-medium text-slate-400 sm:text-xs">{hint}</span>}
        </p>
      </div>
    </button>
  );
}

// 統計卡點開後列出項目的視窗
function StatListModal({ open, title, empty, toolbar, children, onClose }) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] sm:max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-2xl pb-[env(safe-area-inset-bottom)] sm:pb-0rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h2 className="text-lg font-black text-slate-900">{title}</h2>
          <button onClick={onClose} className="rounded-md px-2 text-slate-400 hover:text-slate-600">
            ✕
          </button>
        </div>
        {toolbar && <div className="border-b border-slate-100 px-6 py-3">{toolbar}</div>}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-6 py-4">
          {children ?? <p className="py-10 text-center text-sm text-slate-400">{empty}</p>}
        </div>
      </div>
    </div>
  );
}

function CategoryFilterDropdown({ categories, catFilter, onToggle, onClear }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    function onClickOutside(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const label =
    catFilter.length === 0 ? "分類：全部" : `分類：已選 ${catFilter.length} 項`;

  const row = (active) =>
    `flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition ${
      active ? "bg-indigo-50 font-medium text-indigo-700" : "text-slate-600 hover:bg-slate-50"
    }`;

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className={`flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-sm font-medium shadow-sm transition active:scale-95 ${
          catFilter.length > 0
            ? "border-indigo-300 bg-indigo-50 text-indigo-700"
            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
        }`}
      >
        🏷️ {label}
        <svg
          className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          strokeWidth="2.5"
          stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
        </svg>
      </button>

      {open && (
        <div className="absolute left-0 top-full z-20 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
          <button className={row(catFilter.length === 0)} onClick={onClear}>
            全部
            {catFilter.length === 0 && <span className="ml-auto">✓</span>}
          </button>
          <div className="my-1 border-t border-slate-100" />
          {categories.map((c) => {
            const key = String(c.id);
            const active = catFilter.includes(key);
            return (
              <button key={c.id} className={row(active)} onClick={() => onToggle(key)}>
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                {c.name}
                {active && <span className="ml-auto">✓</span>}
              </button>
            );
          })}
          <button className={row(catFilter.includes("none"))} onClick={() => onToggle("none")}>
            <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
            未分類
            {catFilter.includes("none") && <span className="ml-auto">✓</span>}
          </button>
        </div>
      )}
    </div>
  );
}

export default function Dashboard() {
  const [rawEvents, setRawEvents] = useState([]);
  const [agents, setAgents] = useState([]);
  const [categories, setCategories] = useState([]);
  // 篩選：選中的分類 id（空陣列 = 全部；"none" 代表未分類）、是否顯示 Google 事件
  const [catFilter, setCatFilter] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("dispatch.catFilter")) || [];
    } catch {
      return [];
    }
  });
  const [showGoogle, setShowGoogle] = useState(
    () => localStorage.getItem("dispatch.showGoogle") !== "0"
  );

  function toggleCatFilter(key) {
    setCatFilter((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      localStorage.setItem("dispatch.catFilter", JSON.stringify(next));
      return next;
    });
  }

  function toggleShowGoogle() {
    setShowGoogle((v) => {
      localStorage.setItem("dispatch.showGoogle", v ? "0" : "1");
      return !v;
    });
  }
  const [imageModalOpen, setImageModalOpen] = useState(false);
  const [pastedFile, setPastedFile] = useState(null);
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState(null);
  // 行事曆目前檢視範圍（月/週/日），清單依此過濾
  const [viewRange, setViewRange] = useState(null);
  // 行事曆檢視：月／週用 FullCalendar；「天」改用自己做的橫向時間軸（左邊日期、上面時間）
  const [calMode, setCalMode] = useState(() => {
    try {
      const v = localStorage.getItem("dispatch.calMode");
      if (["dayGridMonth", "timeGridWeek", "hday"].includes(v)) return v;
    } catch {
      /* 無痕模式 */
    }
    return IS_MOBILE ? "hday" : "timeGridWeek";
  });
  const [calDate, setCalDate] = useState(() => new Date());
  const calRef = useRef(null);
  useEffect(() => {
    try {
      localStorage.setItem("dispatch.calMode", calMode);
    } catch {
      /* 無痕模式 */
    }
  }, [calMode]);
  useEffect(() => {
    if (calMode !== "hday") return;
    const start = new Date(calDate.getFullYear(), calDate.getMonth(), calDate.getDate());
    setViewRange({ start, end: new Date(start.getTime() + 86400000), type: "timeGridDay" });
  }, [calMode, calDate]);
  const shiftDay = (n) => setCalDate((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
  // 國定假日 / 補班（月、週、日檢視都標示）
  const holidays = useHolidays([
    new Date().getFullYear(),
    viewRange?.start?.getFullYear(),
    viewRange?.end && new Date(viewRange.end.getTime() - 1).getFullYear(),
  ]);
  const holClass = (date) => {
    const h = holidays[ymd(date)];
    return h ? [h.type === "off" ? "tw-holiday" : "tw-workday"] : [];
  };
  const holBadge = (h, cls = "") => (
    <span
      className={`tw-hol-badge ${h.type === "off" ? "is-off" : "is-work"} ${cls}`}
      title={h.type === "off" ? `放假：${h.name}` : `補班：${h.name}`}
    >
      {h.type === "off" ? h.name : "補班"}
    </span>
  );
  // 檢視模式：行事曆 / 週看板（記住偏好）
  const [viewMode, setViewMode] = useState(
    () => localStorage.getItem("dispatch.viewMode") || "calendar"
  );

  function switchMode(mode) {
    setViewMode(mode);
    localStorage.setItem("dispatch.viewMode", mode);
  }

  // 從記事本「相關行程」過來（/dashboard?event=ID）：行程載好後直接打開編輯
  const [params, setParams] = useSearchParams();
  const wantEvent = params.get("event");
  useEffect(() => {
    if (!wantEvent || !rawEvents.length) return;
    const raw = rawEvents.find((e) => String(e.id) === wantEvent);
    if (raw) openNewEvent(raw);
    setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantEvent, rawEvents]);

  // 統計卡點開的清單視窗："overdue" | "postponed" | null
  const [statModal, setStatModal] = useState(null);
  // 未來事項查詢：範圍（天數，0＝全部）與關鍵字
  const [futureDays, setFutureDays] = useState(30);
  const [futureQ, setFutureQ] = useState("");

  // 天氣（併進週看板）
  const [weatherLoc, setWeatherLocState] = useState(getWeatherLoc);
  const [weather, setWeather] = useState({});
  const [weatherHourly, setWeatherHourly] = useState({});
  useEffect(() => {
    let alive = true;
    getWeekForecast(weatherLoc)
      .then((d) => {
        if (!alive) return;
        const map = {};
        d.daily.time.forEach((day, i) => {
          map[day] = {
            code: d.daily.weather_code[i],
            max: d.daily.temperature_2m_max[i],
            min: d.daily.temperature_2m_min[i],
            rain: d.daily.precipitation_probability_max?.[i],
          };
        });
        setWeather(map);

        const hourly = {};
        if (d.hourly) {
          d.hourly.time.forEach((t, i) => {
            const day = t.slice(0, 10);
            (hourly[day] ??= []).push({
              time: t.slice(11, 16),
              rain: d.hourly.precipitation_probability?.[i],
              temp: d.hourly.temperature_2m?.[i],
              code: d.hourly.weather_code?.[i],
            });
          });
        }
        setWeatherHourly(hourly);
      })
      .catch(() => {
        if (alive) {
          setWeather({});
          setWeatherHourly({});
        }
      });
    return () => {
      alive = false;
    };
  }, [weatherLoc]);
  function changeCity(loc) {
    setWeatherLoc(loc);
    setWeatherLocState(loc);
  }

  // 旅遊規劃：行事曆行程 → 旅程（編輯視窗顯示「打開旅遊規劃」）、最近一趟旅程的倒數
  const navigate = useNavigate();
  const [travel, setTravel] = useState({ events: {}, trips: [] });
  useEffect(() => {
    if (!NO_BACKEND) travelEventMap().then(setTravel).catch(() => {});
  }, []);
  const nextTrip = travel.trips
    .filter((t) => t.countdown.phase === "ongoing" || (t.countdown.phase === "upcoming" && t.countdown.days <= 45))
    .sort((a, b) => (a.start_date || "").localeCompare(b.start_date || ""))[0];
  const aiDoneRef = useRef(null); // AI 排程「完整編輯」存好後要做的事
  function openNewEvent(initial = null) {
    // 新增（不是編輯）時，分類篩選只選了一個分類 → 預設帶這個分類
    const isNew = !initial?.id;
    const onlyCat = catFilter.length === 1 && catFilter[0] !== "none" ? Number(catFilter[0]) : null;
    if (isNew && onlyCat != null && initial?.category_id == null) {
      const cat = categories.find((c) => c.id === onlyCat);
      initial = { ...(initial || {}), category_id: onlyCat, ...(cat?.color && !initial?.color ? { color: cat.color } : {}) };
    }
    setEditingEvent(initial);
    setEventModalOpen(true);
  }

  // 在總覽頁任何地方 Ctrl+V 貼圖，直接開啟截圖排程（離線模式無 AI，停用）
  useEffect(() => {
    if (NO_BACKEND) return;
    function onPaste(e) {
      if (imageModalOpen || eventModalOpen) return; // 視窗開著時交給視窗自己處理
      const item = [...(e.clipboardData?.items ?? [])].find((i) =>
        i.type.startsWith("image/")
      );
      if (item) {
        setPastedFile(item.getAsFile());
        setImageModalOpen(true);
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [imageModalOpen, eventModalOpen]);

  const [subtasks, setSubtasks] = useState([]);

  function loadEvents() {
    listSubtasks()
      .then(setSubtasks)
      .catch(() => setSubtasks([]));
    return listEvents()
      .then(setRawEvents)
      .catch(() => setRawEvents([]));
  }

  // 每個行程的明細進度 {event_id: {done, total}} 與分組明細
  const subtaskCounts = {};
  const subtasksByEvent = {};
  for (const st of subtasks) {
    const c = (subtaskCounts[st.event_id] ??= { done: 0, total: 0 });
    c.total += 1;
    if (st.done) c.done += 1;
    (subtasksByEvent[st.event_id] ??= []).push(st);
  }

  // 看板上直接打勾明細
  async function toggleSubtask(st) {
    await updateSubtask(st.id, { done: !st.done });
    loadEvents();
  }

  // 整項遞延：把主項（含時長）移到 targetDate（"YYYY-MM-DD"），保留時間點
  async function rescheduleEvent(e, targetDate) {
    const p2 = (n) => String(n).padStart(2, "0");
    let start_time, end_time;
    if (e.all_day) {
      const spanDays = Math.max(
        0,
        Math.round(
          (new Date(`${e.end_time.slice(0, 10)}T00:00`) -
            new Date(`${e.start_time.slice(0, 10)}T00:00`)) /
            86400000
        )
      );
      const endD = new Date(`${targetDate}T00:00`);
      endD.setDate(endD.getDate() + spanDays);
      start_time = `${targetDate}T00:00:00`;
      end_time = `${endD.getFullYear()}-${p2(endD.getMonth() + 1)}-${p2(endD.getDate())}T00:00:00`;
    } else {
      const dur = new Date(e.end_time) - new Date(e.start_time);
      const t = new Date(e.start_time);
      start_time = `${targetDate}T${p2(t.getHours())}:${p2(t.getMinutes())}:00`;
      const ne = new Date(new Date(start_time).getTime() + dur);
      end_time = `${ne.getFullYear()}-${p2(ne.getMonth() + 1)}-${p2(ne.getDate())}T${p2(
        ne.getHours()
      )}:${p2(ne.getMinutes())}:00`;
    }
    await updateEvent(e.id, { ...e, start_time, end_time });
    loadEvents();
  }

  // 點行事曆上的事件 → 開啟編輯
  function handleEventClick(info) {
    // 分身事件：點了打開主項
    const parentId = info.event.extendedProps.parentId ?? info.event.id;
    const raw = rawEvents.find((e) => String(e.id) === String(parentId));
    if (raw) openNewEvent(raw);
  }

  // 拖選一段空白時段 → 用該時間預填新增
  function handleSelect(info) {
    openNewEvent({ start_time: info.start, end_time: info.end, all_day: info.allDay });
  }

  // 行事曆上直接勾選完成/未完成
  async function toggleCompleted(id, completed) {
    await setEventCompleted(Number(id), completed);
    loadEvents();
  }

  useEffect(() => {
    loadEvents();
    listAgents()
      .then(setAgents)
      .catch(() => setAgents([]));
    listCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, []);

  // 套用篩選後的原始事件（待辦事項不進行事曆）
  const visibleRaw = rawEvents.filter((e) => {
    if (e.is_task) return false;
    if (!showGoogle && e.source === "google") return false;
    if (catFilter.length > 0) {
      const key = e.category_id != null ? String(e.category_id) : "none";
      if (!catFilter.includes(key)) return false;
    }
    return true;
  });

  // FullCalendar 用的格式
  const events = visibleRaw.map((e) => ({
    id: String(e.id),
    title: e.title,
    start: e.start_time,
    end: e.end_time,
    color: e.color,
    allDay: Boolean(e.all_day),
    completed: e.completed,
    classNames: e.completed ? ["event-done"] : [],
  }));

  // 明細延期 → 在目標日補一個整天的「分身」事件
  const pad2 = (n) => String(n).padStart(2, "0");
  const eventDateStr = (e) => {
    const d = new Date(e.start_time);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  };
  for (const e of visibleRaw) {
    const evStr = eventDateStr(e);
    const byDate = {};
    for (const st of subtasksByEvent[e.id] ?? []) {
      if (st.due_date && st.due_date !== evStr) {
        (byDate[st.due_date] ??= []).push(st);
      }
    }
    for (const [date, subs] of Object.entries(byDate)) {
      events.push({
        id: `spill-${e.id}-${date}`,
        title: `${e.title}（${subs.length} 項明細）`,
        start: date,
        allDay: true,
        color: e.color,
        spillover: true,
        parentId: e.id,
        // 延到這天的明細全部勾完 → 這張分身卡也算完成（今日行程的完成數才會對）
        completed: subs.every((st) => st.done),
        classNames: subs.every((st) => st.done) ? ["event-done"] : [],
      });
    }
  }

  // 落在目前檢視範圍內的事項（給下方清單用）
  const rangedEvents = viewRange
    ? visibleRaw.filter((e) => {
        const d = new Date(e.start_time);
        if (d >= viewRange.start && d < viewRange.end) return true;
        // 從範圍之前開始、延續到範圍裡的跨天行程也列出來
        const en = e.end_time ? new Date(e.end_time) : null;
        return Boolean(en && en > d && d < viewRange.start && en > viewRange.start);
      })
    : visibleRaw;

  const today = new Date();
  // 跨天的行程（例：請假兩天）每一天都算今日行程
  const todayEvents = events.filter((e) => new Date(e.start).toDateString() === today.toDateString() || coversDay(e.start, e.end, today));
  const todayDone = todayEvents.filter((e) => e.completed).length;

  // 逾期未完成：日期在今天之前、且尚未完成的行程（不含待辦）
  const todayStr = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`;
  // 統計卡（逾期/延期/今日/未來）都跟著上方的分類篩選與「顯示 Google 事件」
  const overdueEvents = visibleRaw
    .filter((e) => !e.completed && eventDateStr(e) < todayStr)
    .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));

  // 延期項目：設了到期日的明細（附主項資訊）
  const eventById = {};
  for (const e of rawEvents) eventById[e.id] = e;
  // 未來事項：明天以後、尚未完成的行程（不含待辦），依時間排序
  const futureAll = visibleRaw
    .filter((e) => !e.completed && eventDateStr(e) > todayStr)
    .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));
  const futureLimit = (() => {
    if (!futureDays) return null;
    const d = new Date(today);
    d.setDate(d.getDate() + futureDays);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  })();
  const futureKw = futureQ.trim().toLowerCase();
  const futureShown = futureAll.filter((e) => {
    if (futureLimit && eventDateStr(e) > futureLimit) return false;
    if (!futureKw) return true;
    const subs = (subtasksByEvent[e.id] ?? []).map((s) => s.title).join(" ");
    return `${e.title} ${e.description || ""} ${subs}`.toLowerCase().includes(futureKw);
  });
  const future7 = (() => {
    const d = new Date(today);
    d.setDate(d.getDate() + 7);
    const lim = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    return futureAll.filter((e) => eventDateStr(e) <= lim).length;
  })();
  const fmtFutureDay = (iso) => {
    const d = new Date(`${iso}T00:00`);
    const diff = Math.round((d - new Date(`${todayStr}T00:00`)) / 86400000);
    const wk = "日一二三四五六"[d.getDay()];
    const rel = diff === 1 ? "明天" : diff === 2 ? "後天" : `${diff} 天後`;
    return `${d.getMonth() + 1}/${d.getDate()}（${wk}）・${rel}`;
  };
  const fmtEventTime = (e) => {
    if (e.all_day) return "整天";
    const s = new Date(e.start_time);
    const en = new Date(e.end_time);
    return `${pad2(s.getHours())}:${pad2(s.getMinutes())}–${pad2(en.getHours())}:${pad2(en.getMinutes())}`;
  };

  const visibleIds = new Set(visibleRaw.map((e) => e.id));
  const postponed = subtasks
    .filter((s) => s.due_date && !s.done) // 已完成的不算延期項目
    .map((s) => ({ ...s, parent: eventById[s.event_id] }))
    .filter((s) => s.parent && visibleIds.has(s.parent.id))
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  return (
    <div className="space-y-6 max-md:space-y-4">
      {/* 頁首 */}
      <div className="flex flex-wrap items-center justify-between gap-3 max-md:gap-2">
        <div>
          <h1 className="text-2xl font-black text-slate-900 max-md:hidden">總覽</h1>
          <p className="mt-1 text-sm text-slate-500 max-md:mt-0 max-md:text-xs">
            {today.toLocaleDateString("zh-TW", {
              year: "numeric",
              month: "long",
              day: "numeric",
              weekday: "long",
            })}
            ，把今天交給你的團隊吧。
          </p>
        </div>
        <div className="flex gap-2 max-md:w-full max-md:[&>*]:min-w-0 md:flex-wrap">
          {!NO_BACKEND && <GoogleSync onSynced={loadEvents} />}
          <button
            onClick={() => openNewEvent()}
            className="whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm transition hover:bg-slate-50 active:scale-95 max-md:flex-1 max-md:px-2"
          >
            ＋ 新增行程
          </button>
          {!NO_BACKEND && (
            <button
              onClick={() => setImageModalOpen(true)}
              className="whitespace-nowrap rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-indigo-200 transition hover:brightness-110 active:scale-95 max-md:flex-1 max-md:px-2"
            >
              ✨ AI 排程
            </button>
          )}
        </div>
      </div>

      {nextTrip && (
        <button
          onClick={() => navigate(`/travel/${nextTrip.id}`)}
          className="flex w-full items-center gap-3 rounded-2xl bg-gradient-to-r from-sky-500 via-indigo-500 to-violet-600 px-4 py-3 text-left text-white shadow-md shadow-indigo-100 transition hover:brightness-110"
        >
          <span className="text-3xl">{nextTrip.emoji}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-black">{nextTrip.name}</span>
            <span className="block truncate text-xs text-white/85">
              {nextTrip.destination && `${nextTrip.destination}・`}
              {nextTrip.start_date && `${Number(nextTrip.start_date.slice(5, 7))}/${Number(nextTrip.start_date.slice(8, 10))}–${Number((nextTrip.end_date || nextTrip.start_date).slice(5, 7))}/${Number((nextTrip.end_date || nextTrip.start_date).slice(8, 10))}`}
            </span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block text-2xl font-black leading-none">
              {nextTrip.countdown.phase === "ongoing" ? `第 ${nextTrip.countdown.days} 天` : nextTrip.countdown.days === 0 ? "今天！" : nextTrip.countdown.days}
            </span>
            <span className="text-[11px] text-white/85">{nextTrip.countdown.phase === "ongoing" ? "旅途中" : nextTrip.countdown.days === 0 ? "出發" : "天後出發"}</span>
          </span>
          <span className="shrink-0 text-white/70">›</span>
        </button>
      )}

      {/* 統計卡 */}
      <div className="grid grid-cols-2 gap-2 sm:gap-4 xl:grid-cols-4">
        <StatCard
          emoji="🔴"
          accent="red"
          label="逾期未完成"
          value={overdueEvents.length}
          hint="件"
          onClick={() => setStatModal("overdue")}
        />
        <StatCard
          emoji="📮"
          accent="amber"
          label="延期項目"
          value={postponed.length}
          hint="項"
          onClick={() => setStatModal("postponed")}
        />
        <StatCard
          emoji="📌"
          label="今日行程"
          value={todayEvents.length === 0 ? 0 : `${todayDone}/${todayEvents.length}`}
          hint={todayEvents.length === 0 ? "件" : "件完成"}
        />
        <StatCard
          emoji="🔭"
          label="未來事項"
          value={futureAll.length}
          hint={future7 ? `件（7 天內 ${future7}）` : "件"}
          onClick={() => setStatModal("future")}
        />
      </div>

      {/* 行事曆 + 清單 + 對話 */}
      <div>
        <div className="space-y-6">
        {/* 檢視切換 + 搜尋 + 篩選 */}
        <div className="flex flex-wrap items-center gap-3">
        <div className="flex w-fit rounded-xl bg-slate-100 p-1 text-sm font-medium">
          <button
            onClick={() => switchMode("calendar")}
            className={`rounded-lg px-4 py-1.5 transition ${
              viewMode === "calendar"
                ? "bg-white text-slate-800 shadow-sm"
                : "text-slate-500 hover:text-slate-700"
            }`}
          >
            🗓 行事曆
          </button>
          <button
            onClick={() => switchMode("board")}
            className={`rounded-lg px-4 py-1.5 transition ${
              viewMode === "board"
                ? "bg-white text-slate-800 shadow-sm"
                : "text-slate-500 hover:text-slate-700"
            }`}
          >
            📋 週看板
          </button>
        </div>

        {/* 分類篩選（下拉收合） */}
        {categories.length > 0 && (
          <CategoryFilterDropdown
            categories={categories}
            catFilter={catFilter}
            onToggle={toggleCatFilter}
            onClear={() => {
              setCatFilter([]);
              localStorage.setItem("dispatch.catFilter", "[]");
            }}
          />
        )}

        {/* 搜尋（手機整行、桌面填滿中間空間） */}
        <div className="w-full sm:min-w-[200px] sm:flex-1">
          <EventSearch
            events={rawEvents}
            subtasks={subtasks}
            categories={categories}
            onOpen={openNewEvent}
          />
        </div>

        {/* Google 事件開關 */}
        <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm font-medium text-slate-600">
          <input
            type="checkbox"
            checked={showGoogle}
            onChange={toggleShowGoogle}
            className="h-4 w-4 accent-indigo-600"
          />
          顯示 Google 事件
        </label>
        </div>

        {viewMode === "board" ? (
          <WeekBoard
            events={visibleRaw}
            subtasksByEvent={subtasksByEvent}
            weather={weather}
            hourly={weatherHourly}
            weatherLoc={weatherLoc}
            onChangeCity={changeCity}
            onToggleSubtask={toggleSubtask}
            onToggle={toggleCompleted}
            onEdit={openNewEvent}
            onAdd={(d) => {
              const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
                d.getDate()
              ).padStart(2, "0")}`;
              openNewEvent({
                start_time: `${day}T09:00`,
                end_time: `${day}T10:00`,
              });
            }}
          />
        ) : (
          <>
        {/* 行程清單（跟著行事曆檢視範圍） */}
        <EventList
          events={rangedEvents}
          agents={agents}
          subtaskCounts={subtaskCounts}
          type={viewRange?.type}
          onToggle={toggleCompleted}
          onEdit={openNewEvent}
        />

        <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-5">
          {calMode === "hday" ? (
            <DayTimeline
              date={calDate}
              events={events}
              holiday={holidays[ymd(calDate)]}
              mobile={IS_MOBILE}
              onPrev={() => shiftDay(-1)}
              onNext={() => shiftDay(1)}
              onToday={() => setCalDate(new Date())}
              onView={(k) => k !== "hday" && setCalMode(k)}
              onEventClick={(e) => handleEventClick({ event: { id: e.id, extendedProps: { parentId: e.parentId } } })}
              onAdd={(start, end) => openNewEvent({ start_time: start, end_time: end, all_day: false })}
              onToggle={(id, done) => toggleCompleted(id, done)}
            />
          ) : (
          <FullCalendar
            ref={calRef}
            plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
            locale={zhTwLocale}
            initialView={calMode}
            initialDate={calDate}
            customButtons={{
              hday: {
                text: "天",
                click: () => {
                  setCalDate(calRef.current?.getApi().getDate() || new Date());
                  setCalMode("hday");
                },
              },
            }}
            headerToolbar={{
              left: "prev,next today",
              center: "title",
              right: "dayGridMonth,timeGridWeek,hday",
            }}
            titleFormat={
              IS_MOBILE ? { month: "numeric", day: "numeric" } : undefined
            }
            dayHeaderFormat={
              IS_MOBILE
                ? { month: "numeric", day: "numeric", weekday: "narrow" }
                : undefined
            }
            views={{
              // 月檢視：標題顯示「2026年10月」、欄頭只顯示星期（手機的「月/日」格式不適用）
              dayGridMonth: {
                titleFormat: { year: "numeric", month: "long" },
                dayHeaderFormat: { weekday: IS_MOBILE ? "narrow" : "short" },
              },
            }}
            height={IS_MOBILE ? (viewRange?.type === "dayGridMonth" ? "auto" : 560) : 620}
            nowIndicator
            eventDisplay="block"
            dayMaxEventRows={4}
            scrollTime="08:00:00"
            datesSet={(arg) => {
              setCalMode(arg.view.type);
              setCalDate(arg.view.calendar.getDate());
              // 手機從月檢視（高度 auto）切到週/日時高度會變，捲動位置跑掉 → 拉回早上 8 點
              if (IS_MOBILE && arg.view.type !== viewRange?.type && arg.view.type.startsWith("timeGrid"))
                setTimeout(() => arg.view.calendar.scrollToTime("08:00:00"), 50);
              setViewRange({
                start: arg.view.currentStart,
                end: arg.view.currentEnd,
                type: arg.view.type,
              });
            }}
            dayCellClassNames={(arg) => holClass(arg.date)}
            dayHeaderClassNames={(arg) => holClass(arg.date)}
            dayCellContent={(arg) => {
              const h = arg.view.type === "dayGridMonth" && holidays[ymd(arg.date)];
              // 手機月檢視格子很窄：只顯示數字，節日標籤放在數字下方
              const num = IS_MOBILE ? arg.dayNumberText.replace("日", "") : arg.dayNumberText;
              if (!h) return num;
              if (IS_MOBILE)
                return (
                  <span className="flex w-full min-w-0 flex-col items-end gap-0.5">
                    <span>{num}</span>
                    {holBadge(h, "tw-hol-badge-sm max-w-full")}
                  </span>
                );
              return (
                <span className="flex min-w-0 items-center gap-1">
                  {holBadge(h, "min-w-0 max-w-[6.5rem]")}
                  <span className="shrink-0 whitespace-nowrap">{arg.dayNumberText}</span>
                </span>
              );
            }}
            dayHeaderContent={(arg) => {
              const h = arg.view.type !== "dayGridMonth" && holidays[ymd(arg.date)];
              if (!h) return arg.text;
              return (
                <span className="flex flex-col items-center gap-0.5">
                  <span>{arg.text}</span>
                  {holBadge(h, IS_MOBILE ? "tw-hol-badge-sm max-w-full" : "max-w-full")}
                </span>
              );
            }}
            selectable
            selectMirror
            events={events}
            eventClick={handleEventClick}
            select={handleSelect}
            eventContent={(arg) => {
              const completed = arg.event.extendedProps.completed;
              const spillover = arg.event.extendedProps.spillover;
              // 分身事件：只顯示 ↪ + 標題，不給完成勾選框
              if (spillover) {
                return (
                  <div className="flex items-center gap-1 overflow-hidden px-0.5">
                    <span className="shrink-0 text-[10px]">↪</span>
                    <span className="truncate">{arg.event.title}</span>
                  </div>
                );
              }
              const checkbox = (
                <input
                  type="checkbox"
                  checked={Boolean(completed)}
                  onChange={() => {}}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleCompleted(arg.event.id, !completed);
                  }}
                  className="h-3 w-3 shrink-0 cursor-pointer accent-emerald-500"
                  title={completed ? "標記為未完成" : "標記為完成"}
                />
              );

              // 週/日檢視的直式方塊：時間一行、標題換行顯示
              const isTimeBlock =
                arg.view.type.startsWith("timeGrid") && !arg.event.allDay;
              if (isTimeBlock) {
                return (
                  <div className="flex h-full flex-col gap-0.5 overflow-hidden px-1 py-0.5">
                    <div className="flex items-center gap-1">
                      {checkbox}
                      {arg.timeText && (
                        <span className="truncate text-[10px] leading-none opacity-80">
                          {arg.timeText}
                        </span>
                      )}
                    </div>
                    <span
                      className={`break-words text-xs font-medium leading-tight ${
                        completed ? "line-through opacity-70" : ""
                      }`}
                    >
                      {arg.event.title}
                    </span>
                  </div>
                );
              }

              // 手機月檢視：格子太窄，只留標題（點開可編輯、勾完成）
              if (IS_MOBILE && arg.view.type === "dayGridMonth") {
                return (
                  <div
                    className={`overflow-hidden whitespace-nowrap px-0.5 text-[10px] leading-snug ${
                      completed ? "line-through opacity-70" : ""
                    }`}
                  >
                    {arg.event.title}
                  </div>
                );
              }

              // 月檢視、整天列：單行精簡
              return (
                <div className="flex items-center gap-1 overflow-hidden px-0.5">
                  {checkbox}
                  {arg.timeText && (
                    <span className="shrink-0 text-[10px] opacity-80">{arg.timeText}</span>
                  )}
                  <span className={`truncate ${completed ? "line-through opacity-70" : ""}`}>
                    {arg.event.title}
                  </span>
                </div>
              );
            }}
          />
          )}
        </div>
          </>
        )}
        </div>
      </div>

      <ImageScheduleModal
        open={imageModalOpen}
        initialFile={pastedFile}
        categories={categories}
        onOpenFull={(initial, done) => {
          aiDoneRef.current = done;
          openNewEvent(initial);
        }}
        onClose={() => {
          setImageModalOpen(false);
          setPastedFile(null);
        }}
        onSaved={loadEvents}
      />

      <EventModal
        open={eventModalOpen}
        initial={editingEvent}
        tripId={editingEvent?.id ? travel.events[String(editingEvent.id)] || null : null}
        agents={agents}
        categories={categories}
        onClose={() => {
          setEventModalOpen(false);
          setEditingEvent(null);
          aiDoneRef.current = null;
        }}
        onSaved={() => {
          // 從 AI 排程「完整編輯」存好的：從 AI 清單拿掉那一筆
          aiDoneRef.current?.();
          aiDoneRef.current = null;
          loadEvents();
        }}
      />

      {/* 未來事項查詢 */}
      <StatListModal
        open={statModal === "future"}
        title="🔭 未來事項"
        onClose={() => setStatModal(null)}
        toolbar={
        <div className="space-y-2">
          <input
            value={futureQ}
            onChange={(e) => setFutureQ(e.target.value)}
            placeholder="搜尋標題、備註、明細…"
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm outline-none focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-100"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {[[7, "7 天"], [30, "30 天"], [90, "90 天"], [0, "全部"]].map(([d, l]) => (
              <button
                key={d}
                onClick={() => setFutureDays(d)}
                className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                  futureDays === d ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {l}
              </button>
            ))}
            <span className="ml-auto text-xs text-slate-400">{futureShown.length} 件</span>
          </div>
        </div>
        }
      >
        {futureShown.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-400">
            {futureAll.length ? "這個範圍沒有符合的事項" : "沒有未來的行程"}
          </p>
        ) : (
          futureShown.map((e, i) => {
            const day = eventDateStr(e);
            const newDay = i === 0 || eventDateStr(futureShown[i - 1]) !== day;
            const subs = subtasksByEvent[e.id] ?? [];
            const done = subs.filter((x) => x.done).length;
            return (
              <div key={e.id}>
                {newDay && <p className={`mb-1 text-xs font-black text-slate-500 ${i === 0 ? "" : "mt-3"}`}>{fmtFutureDay(day)}</p>}
                <button
                  onClick={() => {
                    setStatModal(null);
                    openNewEvent(e);
                  }}
                  className="flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-left transition hover:bg-slate-50"
                  style={{ borderLeft: `4px solid ${e.color}` }}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-800">{e.title}</p>
                    <p className="text-xs text-slate-400">
                      {fmtEventTime(e)}
                      {subs.length > 0 && `　·　明細 ${done}/${subs.length}`}
                      {e.source === "google" && "　·　Google"}
                    </p>
                  </div>
                </button>
              </div>
            );
          })
        )}
      </StatListModal>

      {/* 逾期未完成 */}
      <StatListModal
        open={statModal === "overdue"}
        title="🔴 逾期未完成"
        empty="太棒了，沒有逾期的項目！"
        onClose={() => setStatModal(null)}
      >
        {overdueEvents.length > 0 &&
          overdueEvents.map((e) => {
            const subs = subtasksByEvent[e.id] ?? [];
            const done = subs.filter((s) => s.done).length;
            return (
              <div
                key={e.id}
                className="flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 transition hover:bg-slate-50"
                style={{ borderLeft: `4px solid ${e.color}` }}
              >
                <input
                  type="checkbox"
                  checked={Boolean(e.completed)}
                  onChange={async () => {
                    await setEventCompleted(e.id, !e.completed);
                    loadEvents();
                  }}
                  className="h-5 w-5 shrink-0 cursor-pointer accent-emerald-500"
                  title="標記為已完成"
                />
                <button
                  onClick={() => {
                    setStatModal(null);
                    openNewEvent(e);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-800">{e.title}</p>
                    <p className="text-xs text-slate-400">
                      {eventDateStr(e).slice(5).replace("-", "/")}
                      {subs.length > 0 && `　·　明細 ${done}/${subs.length}`}
                    </p>
                  </div>
                </button>
                <label
                  className="shrink-0 cursor-pointer rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-600 ring-1 ring-amber-200 transition hover:bg-amber-100"
                  title="整項遞延到別天"
                >
                  遞延
                  <input
                    type="date"
                    className="sr-only"
                    onChange={(ev) => ev.target.value && rescheduleEvent(e, ev.target.value)}
                  />
                </label>
              </div>
            );
          })}
      </StatListModal>

      {/* 延期項目 */}
      <StatListModal
        open={statModal === "postponed"}
        title="📮 延期項目"
        empty="沒有延期的明細。"
        onClose={() => setStatModal(null)}
      >
        {postponed.length > 0 &&
          postponed.map((s) => (
            <button
              key={s.id}
              onClick={() => {
                setStatModal(null);
                openNewEvent(s.parent);
              }}
              className="flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-left transition hover:bg-slate-50"
              style={{ borderLeft: `4px solid ${s.parent.color}` }}
            >
              <input
                type="checkbox"
                checked={s.done}
                onClick={(e) => e.stopPropagation()}
                onChange={async () => {
                  await updateSubtask(s.id, { done: !s.done });
                  loadEvents();
                }}
                className="h-4 w-4 shrink-0 cursor-pointer accent-emerald-500"
              />
              <div className="min-w-0 flex-1">
                <p
                  className={`truncate text-sm font-semibold ${
                    s.done ? "text-slate-400 line-through" : "text-slate-800"
                  }`}
                >
                  {s.title}
                </p>
                <p className="truncate text-xs text-slate-400">來自「{s.parent.title}」</p>
              </div>
              <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-600 ring-1 ring-amber-200">
                📅 {Number(s.due_date.slice(5, 7))}/{Number(s.due_date.slice(8, 10))}
              </span>
            </button>
          ))}
      </StatListModal>
    </div>
  );
}
