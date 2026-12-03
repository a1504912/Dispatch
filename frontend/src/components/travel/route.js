// 每天的路線：從飯店出發、最後回飯店；「順路排」幫你把當天要去的點排成最短的順序。
import { patchItem, reorderItems } from "../../api/travel";

export function km(a, b) {
  const R = 6371;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLon = ((b[1] - a[1]) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a[0] * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

const ll = (o) => (o && o.lat != null ? [o.lat, o.lon] : null);

// 跟行程頁一樣：已訂 → 首選 → 只有一個候選就用那個
export function shownStays(trip) {
  const booked = trip.stays.filter((x) => x.status === "booked" && x.check_in);
  const favs = trip.stays.filter((x) => x.status === "favorite" && x.check_in);
  const live = trip.stays.filter((x) => x.status !== "rejected" && x.check_in);
  return booked.length ? booked : favs.length ? favs : live.length === 1 ? live : [];
}

/** 這天早上從哪間飯店出發（昨晚住的）、晚上回哪間（今晚住的） */
export function hotelsOf(trip, d) {
  const stays = shownStays(trip).filter((s) => ll(s));
  const tonight = stays.find((s) => s.check_in <= d && d < (s.check_out || s.check_in));
  const lastNight = stays.find((s) => s.check_in < d && d <= (s.check_out || s.check_in));
  // 入住那天是從機場／車站過來，不是從飯店出發
  const start = lastNight || null;
  return {
    start: start ? { name: start.hotel, ll: ll(start), id: start.id } : null,
    end: tonight ? { name: tonight.hotel, ll: ll(tonight), id: tonight.id } : null,
  };
}

/** 這天會住到的飯店（不管有沒有座標）：給「🏨 回飯店」按鈕用 */
export function staysOfDay(trip, d) {
  const out = [];
  for (const s of shownStays(trip)) {
    const co = s.check_out || s.check_in;
    if (s.check_in <= d && d <= co && !out.includes(s)) out.push(s);
  }
  return out;
}

/** 行程項目的座標：自己的 → 對應的景點 → 「回飯店」這種住宿項目就用那間飯店的位置 */
export function itemLL(trip, it, places) {
  const p = places || Object.fromEntries(trip.places.map((x) => [x.id, x]));
  const own = ll(it) || ll(p[it.place_id]);
  if (own || it.kind !== "hotel") return own;
  const stays = trip.stays.filter((s) => ll(s));
  const byName = stays.find((s) => s.hotel && it.title.includes(s.hotel));
  if (byName) return ll(byName);
  const day = it.day ? staysOfDay(trip, it.day).filter((s) => ll(s)) : [];
  return day.length ? ll(day[day.length - 1]) : null;
}

function pathLen(pts, start, end) {
  let t = 0;
  const all = [start, ...pts, end].filter(Boolean);
  for (let i = 1; i < all.length; i++) t += km(all[i - 1], all[i]);
  return t;
}

/** 起點、終點固定，中間的點排成最短：最近鄰先排一次，再用 2-opt 修 */
export function bestOrder(pts, start, end) {
  if (pts.length <= 1) return pts.map((_, i) => i);
  const left = pts.map((_, i) => i);
  const order = [];
  let cur = start || null;
  if (!cur) {
    // 沒有飯店當起點：從離其他點最遠的那個（通常是一端）開始
    let bi = 0, bd = -1;
    left.forEach((i) => {
      const dsum = left.reduce((a, j) => a + km(pts[i], pts[j]), 0);
      if (dsum > bd) { bd = dsum; bi = i; }
    });
    order.push(bi);
    left.splice(left.indexOf(bi), 1);
    cur = pts[bi];
  }
  while (left.length) {
    let bi = 0;
    left.forEach((i, k) => { if (km(cur, pts[i]) < km(cur, pts[left[bi]])) bi = k; });
    const i = left.splice(bi, 1)[0];
    order.push(i);
    cur = pts[i];
  }
  const len = (o) => pathLen(o.map((i) => pts[i]), start, end);
  let improved = true;
  let best = len(order);
  for (let guard = 0; improved && guard < 50; guard++) {
    improved = false;
    for (let i = 0; i < order.length - 1; i++) {
      for (let j = i + 1; j < order.length; j++) {
        const cand = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
        const l = len(cand);
        if (l < best - 1e-6) { best = l; order.splice(0, order.length, ...cand); improved = true; }
      }
    }
  }
  return order;
}

const sortItems = (a, b) => (a.start_time || "99:99").localeCompare(b.start_time || "99:99") || a.sort - b.sort || a.id - b.id;

/**
 * 算出這天「順路」的新順序。只動有座標、不是交通的項目；交通（搭機、搭船）時間不動。
 * 中途插的「🏨 回飯店」當成固定點：前後兩段各自排（例：機場 → 回飯店放行李 → 下午的點）。
 * 回傳 null＝沒什麼好排；否則 { same, before, after, names, hotels, apply() }
 */
export function planDayOrder(trip, planId, d) {
  const places = Object.fromEntries(trip.places.map((p) => [p.id, p]));
  const dayItems = trip.items.filter((i) => i.plan_id === planId && !i.parent_id && i.day === d).sort(sortItems);
  const { start, end } = hotelsOf(trip, d);
  // 依「回飯店」切段
  const segs = [];
  let cur = { from: start?.ll || null, items: [] };
  for (const it of dayItems) {
    const p = itemLL(trip, it, places);
    if (it.kind === "hotel" && p) {
      cur.to = p;
      segs.push(cur);
      cur = { from: p, items: [] };
    } else if (it.kind !== "transport" && p) cur.items.push({ it, p });
  }
  cur.to = end?.ll || null;
  segs.push(cur);
  if (!segs.some((g) => g.items.length >= 2)) return null;

  let before = 0;
  let afterLen = 0;
  const newSegs = segs.map((g) => {
    const pts = g.items.map((x) => x.p);
    const order = g.items.length >= 2 ? bestOrder(pts, g.from, g.to) : g.items.map((_, i) => i);
    before += pathLen(pts, g.from, g.to);
    afterLen += pathLen(order.map((k) => pts[k]), g.from, g.to);
    return { old: g.items.map((x) => x.it), now: order.map((k) => g.items[k].it) };
  });
  const same = newSegs.every((g) => g.now.every((it, k) => it.id === g.old[k].id));
  const names = [];
  newSegs.forEach((g, k) => {
    g.now.forEach((it) => names.push(it.title));
    if (k < newSegs.length - 1) names.push("🏨 回飯店");
  });
  const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

  async function apply() {
    let out = null;
    // 有時間的：每一段各自保留原本的時段，照新順序重新分配（停留長度不變）
    for (const g of newSegs) {
      const slots = g.old.map((i) => i.start_time).filter(Boolean).sort();
      if (!slots.length) continue;
      for (let k = 0; k < g.now.length; k++) {
        const it = g.now[k];
        const want = k < slots.length ? slots[k] : null;
        if ((it.start_time || null) === want) continue;
        const body = { start_time: want || "" };
        if (it.end_time && it.start_time && want) body.end_time = hhmm(Math.min(23 * 60 + 59, mins(want) + Math.max(0, mins(it.end_time) - mins(it.start_time))));
        else if (!want) body.end_time = "";
        out = await patchItem(it.id, body);
      }
    }
    // 沒時間的：照新順序排 sort（回飯店、交通照原本位置穿插）
    const moved = new Map();
    newSegs.forEach((g) => g.old.forEach((it, k) => moved.set(it.id, g.now[k])));
    const ids = dayItems.map((it) => (moved.get(it.id) || it).id);
    out = await reorderItems(trip.id, { ids });
    return out;
  }
  return { same, before, after: afterLen, names, hotels: { start, end }, apply };
}
