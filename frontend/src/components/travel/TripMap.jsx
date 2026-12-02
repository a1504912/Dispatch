import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { geocodeTrip, getTrip, setCoords, waitJob } from "../../api/travel";
import { dayRouteUrl, mapSearchUrl, tripDays } from "../../travelGeo";
import { KINDS, card, errMsg, md, wd } from "./ui";

// 路線圖：每天一個顏色，照時間順序編號、連線；住宿 🏨；還沒排的地點灰色。
// 座標從地址查（OpenStreetMap，免費），查不準可以拖曳圖釘、或點地圖放位置。
const DAY_COLORS = ["#6366f1", "#f59e0b", "#10b981", "#ef4444", "#0ea5e9", "#a855f7", "#ec4899", "#14b8a6", "#84cc16", "#f97316"];
const TILE = "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png";
const ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/">CARTO</a>';

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function km(a, b) {
  const R = 6371;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLon = ((b[1] - a[1]) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a[0] * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
function pin(label, color, { round = true, faded = false } = {}) {
  return L.divIcon({
    className: "trip-pin",
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
    html: `<div style="width:28px;height:28px;border-radius:${round ? "9999px" : "8px"};background:${color};color:#fff;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;border:2px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,.35);opacity:${faded ? 0.75 : 1}">${label}</div>`,
  });
}

/** mode: itinerary（某個方案的行程）／places（想去的地方） */
export default function TripMap({ trip, onChange, planId, mode = "itinerary" }) {
  const box = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const fitted = useRef("");
  const [day, setDay] = useState("all");
  const [showOthers, setShowOthers] = useState(mode === "places");
  const [adjust, setAdjust] = useState(false);
  const [placing, setPlacing] = useState(null); // {kind, id, name}
  const [geo, setGeo] = useState(null); // {busy, elapsed, msg}
  const days = tripDays(trip);
  const placeById = useMemo(() => Object.fromEntries(trip.places.map((p) => [p.id, p])), [trip.places]);

  // 地圖上要放的點
  const data = useMemo(() => {
    const pos = (o) => (o.lat != null ? [o.lat, o.lon] : null);
    const stops = []; // {kind, id, name, day, time, num, color, ll, addr, src}
    const missing = [];
    if (mode === "itinerary") {
      const items = trip.items.filter((i) => i.plan_id === planId && !i.parent_id && i.kind !== "transport");
      days.forEach((d, di) => {
        const list = items.filter((i) => i.day === d).sort((a, b) => (a.start_time || "99").localeCompare(b.start_time || "99") || a.sort - b.sort);
        list.forEach((it, k) => {
          const place = it.place_id ? placeById[it.place_id] : null;
          const ll = pos(it) || (place ? pos(place) : null);
          const s = { kind: place && it.lat == null ? "place" : "item", id: place && it.lat == null ? place.id : it.id, name: it.title, day: d, di, time: it.start_time, num: k + 1, color: DAY_COLORS[di % DAY_COLORS.length], ll, addr: it.address || place?.address || "", itemKind: it.kind };
          (ll ? stops : missing).push(s);
        });
      });
    }
    const planned = new Set(trip.items.filter((i) => i.plan_id === planId && i.place_id).map((i) => i.place_id));
    const others = trip.places
      .filter((p) => p.status !== "skip" && (mode === "places" || !planned.has(p.id)))
      .map((p) => ({ kind: "place", id: p.id, name: p.name, ll: pos(p), addr: p.address, itemKind: p.kind, planned: planned.has(p.id), priority: p.priority }));
    const stays = trip.stays
      .filter((s) => ["booked", "favorite", "backup"].includes(s.status))
      .map((s) => ({ kind: "stay", id: s.id, name: s.hotel, ll: pos(s), status: s.status }));
    if (mode === "places") others.filter((o) => !o.ll).forEach((o) => missing.push(o));
    stays.filter((s) => !s.ll).forEach((s) => missing.push(s));
    return { stops, missing, others: others.filter((o) => o.ll), stays: stays.filter((s) => s.ll) };
  }, [trip.items, trip.places, trip.stays, planId, mode, days, placeById]);

  // 建地圖（只建一次）
  useEffect(() => {
    const map = L.map(box.current, { zoomControl: true, scrollWheelZoom: true });
    L.tileLayer(TILE, { attribution: ATTR, subdomains: "abcd", maxZoom: 19 }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    const c = trip.lat != null ? [trip.lat, trip.lon] : [23.7, 121];
    map.setView(c, trip.lat != null ? 13 : 7);
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 點地圖放位置
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const onClick = async (e) => {
      if (!placing) return;
      const p = placing;
      setPlacing(null);
      try {
        onChange(await setCoords(trip.id, { kind: p.kind, id: p.id, lat: e.latlng.lat, lon: e.latlng.lng }));
      } catch (err) {
        window.alert(errMsg(err));
      }
    };
    map.on("click", onClick);
    box.current.style.cursor = placing ? "crosshair" : "";
    return () => map.off("click", onClick);
  }, [placing, trip.id, onChange]);

  // 畫圖釘、路線
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const bounds = [];
    const move = async (o, ll) => {
      try {
        onChange(await setCoords(trip.id, { kind: o.kind, id: o.id, lat: ll.lat, lon: ll.lng }));
      } catch (err) {
        window.alert(errMsg(err));
      }
    };
    const addMarker = (o, icon, html) => {
      const m = L.marker(o.ll, { icon, draggable: adjust, riseOnHover: true }).addTo(layer);
      m.bindPopup(html);
      if (adjust) m.on("dragend", () => move(o, m.getLatLng()));
      bounds.push(o.ll);
      return m;
    };
    const gmap = (o) => `<a href="${o.addr ? mapSearchUrl(o.addr) : mapSearchUrl(o.name, trip.destination)}" target="_blank" rel="noreferrer" style="color:#4f46e5;font-weight:600">在 Google 地圖打開 ↗</a>`;
    if (mode === "itinerary") {
      const shown = data.stops.filter((s) => day === "all" || s.day === day);
      days.forEach((d, di) => {
        const pts = shown.filter((s) => s.day === d);
        if (pts.length >= 2) L.polyline(pts.map((s) => s.ll), { color: DAY_COLORS[di % DAY_COLORS.length], weight: 4, opacity: 0.8, dashArray: "1 0" }).addTo(layer);
      });
      shown.forEach((s) =>
        addMarker(
          s,
          pin(s.num, s.color),
          `<div style="min-width:160px"><div style="font-size:11px;color:${s.color};font-weight:800">Day ${s.di + 1}・${md(s.day)}（${wd(s.day)}）#${s.num}</div><div style="font-weight:700;margin:2px 0">${s.time ? `${esc(s.time)} ` : ""}${KINDS[s.itemKind]?.emoji || ""} ${esc(s.name)}</div>${s.addr ? `<div style="font-size:11px;color:#64748b">${esc(s.addr)}</div>` : ""}${gmap(s)}</div>`
        )
      );
    }
    if (showOthers || mode === "places") {
      data.others.forEach((o) =>
        addMarker(
          o,
          pin(KINDS[o.itemKind]?.emoji || "📍", o.planned ? "#64748b" : o.priority === 1 ? "#e11d48" : "#94a3b8", { faded: mode === "itinerary" }),
          `<div style="min-width:150px"><div style="font-weight:700">${esc(o.name)}</div><div style="font-size:11px;color:#64748b">${o.planned ? "已排進行程" : "還沒排"}${o.priority === 1 ? "・必去" : ""}</div>${o.addr ? `<div style="font-size:11px;color:#64748b">${esc(o.addr)}</div>` : ""}${gmap(o)}</div>`
        )
      );
    }
    data.stays.forEach((s) => addMarker(s, pin("🏨", s.status === "booked" ? "#059669" : "#0284c7", { round: false }), `<div><b>🏨 ${esc(s.name)}</b><div style="font-size:11px;color:#64748b">${s.status === "booked" ? "已訂" : s.status === "favorite" ? "首選" : "Plan B 備案"}</div>${gmap(s)}</div>`));
    const key = `${day}|${showOthers}|${mode}|${planId}|${bounds.length > 0}`;
    if (bounds.length && fitted.current !== key) {
      fitted.current = key;
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
    }
  }, [data, day, showOthers, adjust, mode, planId, trip.id, trip.destination, days, onChange]);

  async function runGeocode() {
    setGeo({ busy: true, elapsed: 0, msg: "" });
    try {
      const r = await waitJob(geocodeTrip(trip.id), (s) => setGeo((g) => ({ ...g, elapsed: s })));
      onChange(await getTrip(trip.id));
      setGeo({ busy: false, msg: `找到 ${r.found} 個${r.failed.length ? `；找不到：${r.failed.slice(0, 6).join("、")}${r.failed.length > 6 ? "…" : ""}（可以補地址，或點「放到地圖上」）` : ""}` });
    } catch (e) {
      setGeo({ busy: false, msg: `查座標失敗：${errMsg(e)}` });
    }
  }

  const perDay = days.map((d, di) => {
    const pts = data.stops.filter((s) => s.day === d);
    let dist = 0;
    for (let i = 1; i < pts.length; i++) dist += km(pts[i - 1].ll, pts[i].ll);
    return { d, di, n: pts.length, dist, stops: pts };
  });
  const total = data.missing.length + data.stops.length + data.others.length;

  return (
    <div className={`${card} space-y-2.5 p-3`}>
      <div className="flex flex-wrap items-center gap-1.5">
        {mode === "itinerary" && (
          <>
            <button onClick={() => setDay("all")} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${day === "all" ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200"}`}>整趟</button>
            {perDay.map(({ d, di, n }) => (
              <button key={d} onClick={() => setDay(d)} className={`flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold ring-1 ${day === d ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200"}`}>
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: DAY_COLORS[di % DAY_COLORS.length] }} />Day {di + 1}
                <span className="opacity-60">{n}</span>
              </button>
            ))}
            <label className="ml-1 flex items-center gap-1 text-xs text-slate-500">
              <input type="checkbox" checked={showOthers} onChange={(e) => setShowOthers(e.target.checked)} className="h-3.5 w-3.5 accent-indigo-600" />
              顯示還沒排的地點
            </label>
          </>
        )}
        <div className="flex-1" />
        <button onClick={() => { setAdjust((v) => !v); setPlacing(null); }} className={`rounded-lg px-2.5 py-1 text-xs font-semibold ring-1 ${adjust ? "bg-amber-100 text-amber-800 ring-amber-200" : "bg-white text-slate-600 ring-slate-200"}`}>
          {adjust ? "✋ 拖曳圖釘修正中（完成請按這裡）" : "✋ 調整位置"}
        </button>
        <button onClick={runGeocode} disabled={geo?.busy} className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50">
          {geo?.busy ? `找座標中…${geo.elapsed}s` : `📍 用地址找座標${data.missing.length ? `（${data.missing.length} 個沒有）` : ""}`}
        </button>
      </div>
      {geo?.msg && <p className="rounded-lg bg-slate-50 px-3 py-1.5 text-xs text-slate-600">{geo.msg}</p>}
      {placing && <p className="rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800">在地圖上點一下，把「{placing.name}」放在那裡　<button onClick={() => setPlacing(null)} className="underline">取消</button></p>}

      <div className="relative isolate z-0 overflow-hidden rounded-xl ring-1 ring-slate-200">
        <div ref={box} className="h-[60vh] min-h-[360px] w-full bg-slate-100" />
        {total === 0 && (
          <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center">
            <p className="rounded-xl bg-white/90 px-4 py-2 text-sm text-slate-500 shadow">還沒有{mode === "itinerary" ? "排行程" : "想去的地方"}，排好後按「用地址找座標」就會出現路線</p>
          </div>
        )}
      </div>

      {mode === "itinerary" && (
        <div className="flex flex-wrap gap-2">
          {perDay.filter((x) => day === "all" || x.d === day).filter((x) => x.n).map(({ d, di, n, dist, stops }) => (
            <div key={d} className="flex items-center gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: DAY_COLORS[di % DAY_COLORS.length] }} />
              Day {di + 1}・{n} 站{dist > 0 && `・直線約 ${dist < 10 ? dist.toFixed(1) : Math.round(dist)} km`}
              {n >= 2 && (
                <a href={dayRouteUrl(stops.map((s) => (s.addr ? s.addr : `${s.ll[0]},${s.ll[1]}`)), "")} target="_blank" rel="noreferrer" className="font-semibold text-indigo-600 hover:underline">導航 ↗</a>
              )}
            </div>
          ))}
        </div>
      )}

      {data.missing.length > 0 && (
        <div className="rounded-lg bg-amber-50/60 px-3 py-2 text-xs text-slate-600">
          <p className="mb-1 font-semibold text-amber-800">還沒有座標（{data.missing.length}）：先按「用地址找座標」，找不到的再點一下放到地圖上</p>
          <div className="flex flex-wrap gap-1.5">
            {data.missing.map((m) => (
              <button key={`${m.kind}${m.id}${m.day || ""}`} onClick={() => { setPlacing({ kind: m.kind, id: m.id, name: m.name }); setAdjust(false); }} className={`rounded-full px-2.5 py-0.5 ring-1 ${placing?.id === m.id && placing?.kind === m.kind ? "bg-amber-500 text-white ring-amber-500" : "bg-white ring-amber-200 hover:bg-amber-100"}`}>
                {m.kind === "stay" ? "🏨" : KINDS[m.itemKind]?.emoji || "📍"} {m.name} <span className="text-slate-400">放到地圖上</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="text-[11px] text-slate-400">路線是照每天的時間順序連起來的直線；按「導航」會在 Google 地圖算實際交通路線。交通類的項目不會畫在地圖上。</p>
    </div>
  );
}
