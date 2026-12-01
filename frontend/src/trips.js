// 旅遊行程：行事曆分類名稱有「旅遊／旅行」的行程，記帳時用來自動帶入「所屬行程」。
export const TRAVEL_RE = /旅遊|旅行|出國|度假/;

const ymd = (v) => String(v || "").slice(0, 10);
const addDays = (s, n) => {
  const d = new Date(`${s}T00:00`);
  d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

// 行程涵蓋的日期（含頭尾）。整天行程的 end 是「最後一天的隔天 0 點」
export function tripRange(ev) {
  const s = ymd(ev.start_time);
  let e = ymd(ev.end_time) || s;
  if (ev.all_day && e > s) e = addDays(e, -1);
  else if (!ev.all_day && String(ev.end_time || "").slice(11, 16) === "00:00" && e > s) e = addDays(e, -1);
  return [s, e < s ? s : e];
}

export function isTravelEvent(ev, categories = []) {
  if (!ev?.category_id) return false;
  const c = categories.find((x) => x.id === ev.category_id);
  return Boolean(c && TRAVEL_RE.test(c.name || ""));
}

// 這天落在哪個旅遊行程裡（好幾個就挑天數最短、最精準的）
export function travelEventOn(dateStr, events, categories) {
  let best = null;
  for (const ev of events) {
    if (!isTravelEvent(ev, categories)) continue;
    const [s, e] = tripRange(ev);
    if (dateStr < s || dateStr > e) continue;
    const span = (new Date(e) - new Date(s)) / 86400000;
    if (!best || span < best.span) best = { ev, span };
  }
  return best?.ev || null;
}
