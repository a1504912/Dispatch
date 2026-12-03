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

/** 這天早上從哪間飯店出發（昨晚住的；沒有就今晚住的）、晚上回哪間（今晚住的） */
export function hotelsOf(trip, d) {
  const stays = shownStays(trip).filter((s) => ll(s));
  const tonight = stays.find((s) => s.check_in <= d && d < (s.check_out || s.check_in));
  const lastNight = stays.find((s) => s.check_in < d && d <= (s.check_out || s.check_in));
  const start = lastNight || tonight || null;
  return {
    start: start ? { name: start.hotel, ll: ll(start), id: start.id } : null,
    end: tonight ? { name: tonight.hotel, ll: ll(tonight), id: tonight.id } : null,
  };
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
 * 回傳 null＝沒什麼好排（少於 2 個點）；否則 { before, after, names, hotels, apply() }
 */
export function planDayOrder(trip, planId, d) {
  const places = Object.fromEntries(trip.places.map((p) => [p.id, p]));
  const dayItems = trip.items.filter((i) => i.plan_id === planId && !i.parent_id && i.day === d).sort(sortItems);
  const movable = dayItems.filter((i) => i.kind !== "transport" && (ll(i) || ll(places[i.place_id])));
  if (movable.length < 2) return null;
  const pts = movable.map((i) => ll(i) || ll(places[i.place_id]));
  const { start, end } = hotelsOf(trip, d);
  const order = bestOrder(pts, start?.ll, end?.ll);
  const after = order.map((k) => movable[k]);
  const before = pathLen(pts, start?.ll, end?.ll);
  const afterLen = pathLen(order.map((k) => pts[k]), start?.ll, end?.ll);
  const same = after.every((it, k) => it.id === movable[k].id);
  async function apply() {
    // 有時間的：時段不變，照新順序重新分配（例：10:00、13:00、15:00 三個時段給新的前三站）
    const slots = movable.map((i) => i.start_time).filter(Boolean).sort();
    let out = null; // eslint-disable-line no-unused-vars
    if (slots.length) {
      for (let k = 0; k < after.length; k++) {
        const it = after[k];
        const want = k < slots.length ? slots[k] : null;
        if ((it.start_time || null) === want) continue;
        const body = { start_time: want || "" };
        if (it.end_time && it.start_time && want) {
          // 原本有結束時間：保留同樣的長度
          const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
          const dur = mins(it.end_time) - mins(it.start_time);
          const e = Math.min(23 * 60 + 59, mins(want) + Math.max(0, dur));
          body.end_time = `${String(Math.floor(e / 60)).padStart(2, "0")}:${String(e % 60).padStart(2, "0")}`;
        } else if (!want) body.end_time = "";
        out = await patchItem(it.id, body);
      }
    }
    // 沒時間的：照新順序排 sort；交通項目留在原本位置
    const rest = dayItems.filter((i) => !movable.includes(i));
    const ids = [...after.map((i) => i.id), ...rest.map((i) => i.id)];
    out = await reorderItems(trip.id, { ids });
    return out;
  }
  return { same, before, after: afterLen, names: after.map((i) => i.title), hotels: { start, end }, apply };
}
