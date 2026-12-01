// 旅遊：目的地搜尋、天氣（預報／去年同期）、幣別、地圖連結。Open-Meteo 免費、免金鑰，瀏覽器直接呼叫。

export const CURRENCY_BY_COUNTRY = {
  TW: "TWD", MO: "MOP", HK: "HKD", JP: "JPY", KR: "KRW", CN: "CNY", TH: "THB", SG: "SGD", MY: "MYR", VN: "VND",
  PH: "PHP", ID: "IDR", US: "USD", GB: "GBP", AU: "AUD", NZ: "NZD", CA: "CAD", CH: "CHF", IN: "INR", AE: "AED",
  TR: "TRY", KH: "USD", LA: "LAK", MM: "MMK", NP: "NPR", LK: "LKR", MV: "USD", GU: "USD", PW: "USD",
  ...Object.fromEntries(
    ["DE", "FR", "IT", "ES", "NL", "BE", "AT", "PT", "GR", "FI", "IE", "SK", "SI", "EE", "LV", "LT", "LU", "MT", "CY", "HR"].map((c) => [c, "EUR"])
  ),
  CZ: "CZK", HU: "HUF", PL: "PLN", SE: "SEK", NO: "NOK", DK: "DKK", IS: "ISK",
};

export const CURRENCIES = ["TWD", "MOP", "HKD", "JPY", "KRW", "CNY", "THB", "SGD", "MYR", "VND", "PHP", "IDR", "USD", "EUR", "GBP", "AUD", "NZD", "CAD", "CHF"];

export async function geocode(q) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=zh&format=json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("搜尋失敗");
  const data = await res.json();
  return (data.results || []).map((r) => ({
    name: r.name,
    label: [r.name, r.admin1, r.country].filter((x, i, a) => x && a.indexOf(x) === i).join("・"),
    lat: r.latitude,
    lon: r.longitude,
    country: r.country_code || "",
  }));
}

const pad = (n) => String(n).padStart(2, "0");
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseYmd = (s) => {
  const [y, m, dd] = String(s).slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, dd);
};
export const addDays = (s, n) => {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
};
export function tripDays(trip) {
  if (!trip?.start_date) return [];
  const end = trip.end_date || trip.start_date;
  const out = [];
  for (let s = trip.start_date; s <= end && out.length < 60; s = addDays(s, 1)) out.push(s);
  return out;
}

/**
 * 旅程每天的天氣：16 天內用預報；更遠的用「去年同一天」的實際天氣當參考。
 * 回傳 { mode: "forecast" | "lastyear" | "mixed", days: { "YYYY-MM-DD": {code, max, min, rain, ref} } }
 */
export async function tripWeather(trip) {
  if (!trip?.lat || !trip?.lon || !trip?.start_date) return null;
  const days = tripDays(trip);
  const key = `dispatch.tripWeather:${trip.lat},${trip.lon}:${days[0]}:${days[days.length - 1]}`;
  try {
    const c = JSON.parse(localStorage.getItem(key) || "null");
    if (c && Date.now() - c.ts < 60 * 60 * 1000) return c.data;
  } catch {
    /* ignore */
  }
  const today = ymd(new Date());
  const lastForecast = addDays(today, 15);
  const fc = days.filter((d) => d >= today && d <= lastForecast);
  const rest = days.filter((d) => !fc.includes(d));
  const out = {};
  if (fc.length) {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${trip.lat}&longitude=${trip.lon}` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto` +
      `&start_date=${fc[0]}&end_date=${fc[fc.length - 1]}`;
    const r = await fetch(url);
    if (r.ok) {
      const j = await r.json();
      (j.daily?.time || []).forEach((t, i) => {
        out[t] = { code: j.daily.weather_code[i], max: j.daily.temperature_2m_max[i], min: j.daily.temperature_2m_min[i], rain: j.daily.precipitation_probability_max?.[i], ref: false };
      });
    }
  }
  if (rest.length) {
    const ly = (s) => `${Number(s.slice(0, 4)) - 1}${s.slice(4)}`;
    // 去年同期（archive 只有到大約 5 天前，太近的跳過）
    const from = ly(rest[0]);
    const to = ly(rest[rest.length - 1]);
    if (to < addDays(today, -6)) {
      const url =
        `https://archive-api.open-meteo.com/v1/archive?latitude=${trip.lat}&longitude=${trip.lon}` +
        `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto&start_date=${from}&end_date=${to}`;
      const r = await fetch(url);
      if (r.ok) {
        const j = await r.json();
        (j.daily?.time || []).forEach((t, i) => {
          const real = `${Number(t.slice(0, 4)) + 1}${t.slice(4)}`;
          if (!rest.includes(real)) return;
          out[real] = { code: j.daily.weather_code[i], max: j.daily.temperature_2m_max[i], min: j.daily.temperature_2m_min[i], rainMm: j.daily.precipitation_sum?.[i], ref: true };
        });
      }
    }
  }
  const data = { mode: fc.length && rest.length ? "mixed" : fc.length ? "forecast" : "lastyear", days: out };
  try {
    localStorage.setItem(key, JSON.stringify({ ts: Date.now(), data }));
  } catch {
    /* ignore */
  }
  return data;
}

export const mapSearchUrl = (name, near = "") =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([name, near].filter(Boolean).join(" "))}`;

// 一天的路線：照順序串起來（Google 地圖最多 9 個中途點）
export function dayRouteUrl(stops, near = "") {
  const q = (s) => encodeURIComponent([s, near].filter(Boolean).join(" "));
  const list = stops.filter(Boolean).slice(0, 11);
  if (list.length < 2) return list.length ? mapSearchUrl(list[0], near) : "";
  const mid = list.slice(1, -1).map(q).join("|");
  return `https://www.google.com/maps/dir/?api=1&origin=${q(list[0])}&destination=${q(list[list.length - 1])}${mid ? `&waypoints=${mid}` : ""}&travelmode=transit`;
}
