import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { getToken } from "../api/client";
import { logout } from "../api/auth";
import { NO_BACKEND } from "../localMode";
import { SUPABASE_MODE, supabase } from "../supabase";
import Lightbox from "./Lightbox.jsx";
import UpdateBanner from "./UpdateBanner.jsx";
import SidebarUsage from "./SidebarUsage.jsx";

function CalendarIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5"
      />
    </svg>
  );
}

function UsersIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M15 19.128a9.38 9.38 0 0 0 2.625.372 9.337 9.337 0 0 0 4.121-.952 4.125 4.125 0 0 0-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 0 1 8.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0 1 11.964-3.07M12 6.375a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0Zm8.25 2.25a2.625 2.625 0 1 1-5.25 0 2.625 2.625 0 0 1 5.25 0Z"
      />
    </svg>
  );
}

function PlaneIcon({ className }) {
  return (
    <svg className={className} fill="currentColor" viewBox="0 0 24 24">
      <path d="M3.478 2.404a.75.75 0 0 0-.926.941l2.432 7.905H13.5a.75.75 0 0 1 0 1.5H4.984l-2.432 7.905a.75.75 0 0 0 .926.94 60.519 60.519 0 0 0 18.445-8.986.75.75 0 0 0 0-1.218A60.517 60.517 0 0 0 3.478 2.404Z" />
    </svg>
  );
}

function NoteIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M8.625 12a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H8.25m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H12m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 0 1-2.555-.337A5.972 5.972 0 0 1 5.41 20.97a5.969 5.969 0 0 1-.474-.065 4.48 4.48 0 0 0 .978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25Z"
      />
    </svg>
  );
}

function TodoIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"
      />
    </svg>
  );
}

function WalletIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M21 12a2.25 2.25 0 0 0-2.25-2.25H15a3 3 0 1 1-6 0H5.25A2.25 2.25 0 0 0 3 12m18 0v6a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 18v-6m18 0V9M3 12V9m18 0a2.25 2.25 0 0 0-2.25-2.25H5.25A2.25 2.25 0 0 0 3 9m18 0V6a2.25 2.25 0 0 0-2.25-2.25H5.25A2.25 2.25 0 0 0 3 6v3"
      />
    </svg>
  );
}

function ChartIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M2.25 18 9 11.25l4.306 4.306a11.95 11.95 0 0 1 5.814-5.518l2.74-1.22m0 0-5.94-2.281m5.94 2.28-2.28 5.941"
      />
    </svg>
  );
}

function ShieldIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z"
      />
    </svg>
  );
}

function JournalIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25"
      />
    </svg>
  );
}

function HeartIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z"
      />
    </svg>
  );
}

function MapIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 6.75V15m6-6v8.25m.503 3.498 4.875-2.437c.381-.19.622-.58.622-1.006V4.82c0-.836-.88-1.38-1.628-1.006l-3.869 1.934c-.317.159-.69.159-1.006 0L9.503 3.252a1.125 1.125 0 0 0-1.006 0L3.622 5.689C3.24 5.88 3 6.27 3 6.695V19.18c0 .836.88 1.38 1.628 1.006l3.869-1.934c.317-.159.69-.159 1.006 0l4.994 2.497c.317.158.69.158 1.006 0Z" />
    </svg>
  );
}

function TagIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9.568 3H5.25A2.25 2.25 0 0 0 3 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 0 0 5.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 0 0 9.568 3Z"
      />
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 6h.008v.008H6V6Z" />
    </svg>
  );
}

function NewsIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 7.5h1.5m-1.5 3h1.5m-7.5 3h7.5m-7.5 3h7.5m3-9h3.375c.621 0 1.125.504 1.125 1.125V18a2.25 2.25 0 0 1-2.25 2.25M16.5 7.5V18a2.25 2.25 0 0 0 2.25 2.25M16.5 7.5V4.875c0-.621-.504-1.125-1.125-1.125H4.125C3.504 3.75 3 4.254 3 4.875V18a2.25 2.25 0 0 0 2.25 2.25h13.5M6 7.5h3v3H6v-3Z"
      />
    </svg>
  );
}

function GameIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M6.75 9.75h1.5m-.75-.75v1.5m5.03-.375h.008m2.212-.75h.008M6.911 5.25h10.178a2.25 2.25 0 0 1 2.174 1.671l1.35 5.115a2.652 2.652 0 0 1-4.977 1.815 2.25 2.25 0 0 0-2.087-1.416H10.05a2.25 2.25 0 0 0-2.086 1.416 2.652 2.652 0 0 1-4.978-1.815l1.35-5.115A2.25 2.25 0 0 1 6.911 5.25Z"
      />
    </svg>
  );
}

function InfoIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 5.25h.008v.008H12v-.008Z"
      />
    </svg>
  );
}

function ChevronIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="2.2" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
    </svg>
  );
}

function GearIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.325.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.24-.438.613-.43.992a7.723 7.723 0 0 1 0 .255c-.008.378.137.75.43.991l1.004.827c.424.35.534.955.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.47 6.47 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.213 1.281c-.09.543-.56.94-1.11.94h-2.594c-.55 0-1.019-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.992a7.723 7.723 0 0 1 0-.255c.007-.378-.138-.75-.43-.991l-1.004-.827a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.086.22-.128.332-.183.582-.495.644-.869l.214-1.28Z"
      />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" />
    </svg>
  );
}

function BriefcaseIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M20.25 14.15v4.25c0 1.094-.787 2.036-1.872 2.18-2.087.277-4.216.42-6.378.42s-4.291-.143-6.378-.42c-1.085-.144-1.872-1.086-1.872-2.18v-4.25m16.5 0a2.18 2.18 0 0 0 .75-1.661V8.706c0-1.081-.768-2.015-1.837-2.175a48.114 48.114 0 0 0-3.413-.387m4.5 8.006c-.194.165-.42.295-.673.38A23.978 23.978 0 0 1 12 15.75c-2.648 0-5.195-.429-7.577-1.22a2.016 2.016 0 0 1-.673-.38m0 0A2.18 2.18 0 0 1 3 12.489V8.706c0-1.081.768-2.015 1.837-2.175a48.111 48.111 0 0 1 3.413-.387m7.5 0V5.25A2.25 2.25 0 0 0 13.5 3h-3a2.25 2.25 0 0 0-2.25 2.25v.894m7.5 0a48.667 48.667 0 0 0-7.5 0M12 12.75h.008v.008H12v-.008Z"
      />
    </svg>
  );
}

function BuildingIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3.75 21h16.5M4.5 3h15M5.25 3v18m13.5-18v18M9 6.75h1.5m-1.5 3h1.5m-1.5 3h1.5m3-6H15m-1.5 3H15m-1.5 3H15M9 21v-3.375c0-.621.504-1.125 1.125-1.125h3.75c.621 0 1.125.504 1.125 1.125V21"
      />
    </svg>
  );
}

function MegaphoneIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M10.34 15.84c-.688-.06-1.386-.09-2.09-.09H7.5a4.5 4.5 0 1 1 0-9h.75c.704 0 1.402-.03 2.09-.09m0 9.18c.253.962.584 1.892.985 2.783.247.55.06 1.21-.463 1.511l-.657.38c-.551.318-1.26.117-1.527-.461a20.845 20.845 0 0 1-1.44-4.282m3.102.069a18.03 18.03 0 0 1-.59-4.59c0-1.586.205-3.124.59-4.59m0 9.18a23.848 23.848 0 0 1 8.835 2.535M10.34 6.66a23.847 23.847 0 0 0 8.835-2.535m0 0A23.74 23.74 0 0 0 18.795 3m.38 1.125a23.91 23.91 0 0 1 1.014 5.395m-1.014 8.855c-.118.38-.245.754-.38 1.125m.38-1.125a23.91 23.91 0 0 0 1.014-5.395m0-3.46c.495.413.811 1.035.811 1.73 0 .695-.316 1.317-.811 1.73m0-3.46a24.347 24.347 0 0 1 0 3.46"
      />
    </svg>
  );
}

function PencilIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10"
      />
    </svg>
  );
}

function CompassIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="m15.5 8.5-2 5-5 2 2-5 5-2Z" />
    </svg>
  );
}

function BarsIcon({ className }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z"
      />
    </svg>
  );
}

const navItems = [
  { to: "/dashboard", label: "總覽", icon: CalendarIcon },
  // 記事本、記帳、健康收進「日常紀錄」群組
  {
    label: "日常紀錄",
    icon: JournalIcon,
    children: [
      { to: "/notes", label: "記事本", icon: NoteIcon },
      { to: "/ledger", label: "記帳", icon: WalletIcon },
      { to: "/invest", label: "投資", icon: ChartIcon },
      { to: "/health", label: "健康", icon: HeartIcon },
      { to: "/property", label: "身家財產", icon: ShieldIcon },
      // 旅遊規劃要後端（行事曆、記帳連動、AI），離線模式不顯示
      ...(NO_BACKEND ? [] : [{ to: "/travel", label: "旅遊", icon: MapIcon }]),
    ],
  },
  // 新聞、免費遊戲、比價收進「情報站」群組；自媒體、AI 員工需要後端，離線/雲端同步模式隱藏
  ...(NO_BACKEND
    ? []
    : [
        // 工作：自媒體（內容／主題方向／數據分析）＋ 廠商紀錄
        {
          label: "工作",
          icon: BriefcaseIcon,
          children: [
            {
              section: "自媒體",
              icon: MegaphoneIcon,
              items: [
                { to: "/media/posts", label: "內容", icon: PencilIcon },
                { to: "/media/pillars", label: "主題方向", icon: CompassIcon },
                { to: "/media/analytics", label: "數據分析", icon: BarsIcon },
              ],
            },
            {
              section: "客戶 / 廠商",
              icon: BuildingIcon,
              items: [{ to: "/work/vendors", label: "廠商紀錄", icon: BuildingIcon }],
            },
          ],
        },
        {
          label: "情報站",
          icon: InfoIcon,
          children: [
            { to: "/news", label: "新聞", icon: NewsIcon },
            { to: "/games", label: "免費遊戲", icon: GameIcon },
            { to: "/pricing", label: "比價", icon: TagIcon },
          ],
        },
        { to: "/agents", label: "AI 員工", icon: UsersIcon },
      ]),
  { to: "/settings", label: "設定", icon: GearIcon },
];

// 側邊欄（桌面）連結樣式
const sideLink = (active) =>
  `flex w-full items-center gap-3 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-medium transition ${
    active
      ? "bg-indigo-500/15 text-white shadow-inner ring-1 ring-indigo-400/30"
      : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
  }`;

// 底部分頁（手機）連結樣式：圖示在上、小字在下
const tabLink = (active) =>
  `flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[10px] font-semibold transition ${
    active ? "text-white" : "text-slate-400 active:text-slate-200"
  }`;
// 手機底部分頁的圖示：選中時底下墊一顆膠囊，比只變色更好認
const tabIcon = (active) =>
  `flex h-7 w-12 items-center justify-center rounded-full transition ${active ? "bg-indigo-500/25 text-indigo-200" : ""}`;

function NavLeaf({ to, label, icon: Icon, variant }) {
  const tab = variant === "tab";
  return (
    <NavLink to={to} className={({ isActive }) => (tab ? tabLink(isActive) : sideLink(isActive))}>
      {({ isActive }) =>
        tab ? (
          <>
            <span className={tabIcon(isActive)}><Icon className="h-5 w-5 shrink-0" /></span>
            <span className="max-w-full truncate">{label}</span>
          </>
        ) : (
          <>
            <Icon className="h-5 w-5 shrink-0" />
            {label}
          </>
        )
      }
    </NavLink>
  );
}

// 手機頂欄顯示目前在哪一頁（取代原本每頁自己的大標題）
function pageTitle(path) {
  for (const item of navItems) {
    if (item.to && path.startsWith(item.to)) return item.label;
    for (const c of item.children || []) {
      if (c.items) {
        const hit = c.items.find((x) => path.startsWith(x.to));
        if (hit) return `${c.section}・${hit.label}`;
      } else if (c.to && path.startsWith(c.to)) return c.label;
    }
  }
  return "Dispatch";
}

// 群組裡可收合的小分類（例：工作 → 自媒體 / 客戶 / 廠商）；開合狀態記在這台瀏覽器
const SECTION_KEY = (name) => `dispatch.navSection.${name}`;
function NavSection({ section, icon: Icon, items }) {
  const location = useLocation();
  const active = items.some((c) => location.pathname.startsWith(c.to));
  const [open, setOpen] = useState(() => {
    try {
      const v = localStorage.getItem(SECTION_KEY(section));
      return v === null ? active : v === "1";
    } catch {
      return active;
    }
  });
  // 進到這個小分類裡的頁面時自動展開
  useEffect(() => {
    if (active) setOpen(true);
  }, [active]);
  function toggle() {
    setOpen((v) => {
      try {
        localStorage.setItem(SECTION_KEY(section), v ? "0" : "1");
      } catch {
        /* 無痕模式 */
      }
      return !v;
    });
  }
  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        className={`flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-bold tracking-wider transition hover:bg-white/5 ${
          active && !open ? "text-indigo-300" : "text-slate-500 hover:text-slate-300"
        }`}
      >
        {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
        {section}
        <ChevronIcon className={`ml-auto h-3 w-3 shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open && (
        <div className="mt-0.5 flex flex-col gap-1 pl-2">
          {items.map((c) => (
            <NavLeaf key={c.to} {...c} variant="side" />
          ))}
        </div>
      )}
    </div>
  );
}
const leafPaths = (children) => children.flatMap((c) => (c.items ? c.items : [c]));

// 可展開的分類（桌面往下展開、手機底部跳出上浮小選單）
function NavGroup({ label, icon: Icon, children, variant }) {
  const location = useLocation();
  const childActive = leafPaths(children).some((c) => c.to && location.pathname.startsWith(c.to));
  const isSide = variant === "side";
  const [open, setOpen] = useState(isSide ? childActive : false);
  const ref = useRef(null);

  // 進入子頁時，桌面自動展開；手機選完自動收起
  useEffect(() => {
    if (isSide) {
      if (childActive) setOpen(true);
    } else {
      setOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  // 手機：點外面自動收起
  useEffect(() => {
    if (isSide || !open) return;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [isSide, open]);

  const headerActive = childActive || (!isSide && open);

  // 手機底部分頁版：上浮選單
  if (!isSide) {
    return (
      <div ref={ref} className="relative flex flex-1">
        <button type="button" onClick={() => setOpen((v) => !v)} className={tabLink(headerActive)}>
          <span className={tabIcon(childActive || open)}><Icon className="h-5 w-5 shrink-0" /></span>
          <span className="max-w-full truncate">{label}</span>
        </button>
        {open && (
          <div className="absolute bottom-full left-1/2 z-40 mb-3 flex min-w-[11rem] -translate-x-1/2 flex-col gap-1 rounded-2xl bg-slate-800/95 p-1.5 shadow-2xl ring-1 ring-white/10 backdrop-blur">
            {children.map((c) => (c.section ? <NavSection key={c.section} {...c} /> : <NavLeaf key={c.to} {...c} variant="side" />))}
          </div>
        )}
      </div>
    );
  }

  // 桌面側邊欄版：往下展開
  return (
    <div ref={ref}>
      <button type="button" onClick={() => setOpen((v) => !v)} className={sideLink(headerActive)}>
        <Icon className="h-5 w-5 shrink-0" />
        {label}
        <ChevronIcon
          className={`ml-auto h-3.5 w-3.5 shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
        />
      </button>
      {open && (
        <div className="mt-1 flex flex-col gap-1 pl-4">
          {children.map((c) => (c.section ? <NavSection key={c.section} {...c} /> : <NavLeaf key={c.to} {...c} variant="side" />))}
        </div>
      )}
    </div>
  );
}

function NavItems({ variant }) {
  return navItems.map((item) =>
    item.children ? (
      <NavGroup key={item.label} {...item} variant={variant} />
    ) : (
      <NavLeaf key={item.to} {...item} variant={variant} />
    )
  );
}

export default function Layout() {
  const [supaAuthed, setSupaAuthed] = useState(false);
  const location = useLocation();

  // Supabase 模式：沒有登入 session 就導回登入頁
  useEffect(() => {
    if (!SUPABASE_MODE) return;
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) window.location.replace("/login");
      else setSupaAuthed(true);
    });
  }, []);

  const showLogout = SUPABASE_MODE ? supaAuthed : Boolean(getToken());

  return (
    <div className="flex h-full flex-col md:flex-row">
      {/* 桌面版側邊欄 */}
      <aside className="hidden w-60 shrink-0 flex-col bg-slate-900 md:flex">
        <div className="flex items-center gap-3 px-5 pb-6 pt-7">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 shadow-lg shadow-indigo-900/50">
            <PlaneIcon className="h-5 w-5 text-white" />
          </div>
          <div>
            <p className="text-lg font-black tracking-wide text-white">Dispatch</p>
            <p className="text-[11px] text-slate-500">AI 助理團隊</p>
          </div>
        </div>

        <nav className="flex flex-col gap-1 px-3">
          <NavItems variant="side" />
        </nav>

        {/* AI 用量（Codex / Claude）—— 側邊欄常駐，可捲動 */}
        {!NO_BACKEND && (
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
            <SidebarUsage />
          </div>
        )}

        <div className="mt-auto space-y-2 p-4">
          {showLogout && (
            <button
              onClick={logout}
              className="w-full rounded-xl px-4 py-2 text-left text-sm font-medium text-slate-400 transition hover:bg-white/5 hover:text-slate-200"
            >
              ⏻ 登出
            </button>
          )}
        </div>
      </aside>

      {/* 手機版頂欄（只有品牌 + 登出，導覽移到底部分頁） */}
      <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-2.5 bg-slate-900 px-3 pt-[env(safe-area-inset-top)] md:hidden">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600">
          <PlaneIcon className="h-3.5 w-3.5 text-white" />
        </div>
        <span className="min-w-0 truncate text-[17px] font-black tracking-wide text-white">{pageTitle(location.pathname)}</span>
        {showLogout && (
          <button
            onClick={logout}
            className="ml-auto shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-400 transition active:bg-white/5 active:text-slate-200"
            title="登出"
          >
            ⏻ 登出
          </button>
        )}
      </header>

      <main className="flex-1 overflow-y-auto">
        <UpdateBanner />
        <div className="w-full px-3 pt-3 pb-24 sm:px-4 md:px-8 md:pt-4 md:pb-8">
          <Outlet />
        </div>
      </main>

      {/* 手機版底部分頁列 */}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex items-stretch gap-0.5 border-t border-white/10 bg-slate-900/95 px-1 pt-1.5 pb-[max(0.35rem,env(safe-area-inset-bottom))] backdrop-blur md:hidden">
        <NavItems variant="tab" />
      </nav>

      <Lightbox />
    </div>
  );
}
