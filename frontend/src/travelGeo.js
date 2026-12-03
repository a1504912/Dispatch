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

// 常去的目的地直接內建（Open-Meteo 用繁體中文常常查不到，例如「澳門」）
const PRESETS = [
  ["澳門", "Macau", 22.1987, 113.5439, "MO", ["澳门", "macau", "macao"]],
  ["香港", "Hong Kong", 22.3193, 114.1694, "HK", ["hong kong", "hk"]],
  ["東京", "Tokyo", 35.6762, 139.6503, "JP", ["东京", "tokyo"]],
  ["大阪", "Osaka", 34.6937, 135.5023, "JP", ["osaka"]],
  ["京都", "Kyoto", 35.0116, 135.7681, "JP", ["kyoto"]],
  ["沖繩", "Okinawa", 26.2124, 127.6809, "JP", ["冲绳", "那霸", "okinawa", "naha"]],
  ["北海道", "Sapporo", 43.0618, 141.3545, "JP", ["札幌", "sapporo", "hokkaido"]],
  ["福岡", "Fukuoka", 33.5904, 130.4017, "JP", ["福冈", "fukuoka"]],
  ["名古屋", "Nagoya", 35.1815, 136.9066, "JP", ["nagoya"]],
  ["首爾", "Seoul", 37.5665, 126.978, "KR", ["首尔", "seoul"]],
  ["釜山", "Busan", 35.1796, 129.0756, "KR", ["busan"]],
  ["濟州島", "Jeju", 33.4996, 126.5312, "KR", ["济州", "濟州", "jeju"]],
  ["曼谷", "Bangkok", 13.7563, 100.5018, "TH", ["bangkok"]],
  ["清邁", "Chiang Mai", 18.7883, 98.9853, "TH", ["清迈", "chiang mai"]],
  ["新加坡", "Singapore", 1.3521, 103.8198, "SG", ["singapore"]],
  ["吉隆坡", "Kuala Lumpur", 3.139, 101.6869, "MY", ["kuala lumpur"]],
  ["峇里島", "Bali", -8.6705, 115.2126, "ID", ["巴厘岛", "bali"]],
  ["胡志明市", "Ho Chi Minh City", 10.8231, 106.6297, "VN", ["胡志明", "ho chi minh"]],
  ["河內", "Hanoi", 21.0278, 105.8342, "VN", ["河内", "hanoi"]],
  ["峴港", "Da Nang", 16.0544, 108.2022, "VN", ["岘港", "da nang"]],
  ["上海", "Shanghai", 31.2304, 121.4737, "CN", ["shanghai"]],
  ["北京", "Beijing", 39.9042, 116.4074, "CN", ["beijing"]],
  ["宿霧", "Cebu", 10.3157, 123.8854, "PH", ["宿务", "cebu"]],
  ["關島", "Guam", 13.4443, 144.7937, "GU", ["关岛", "guam"]],
];

function presetHits(q) {
  const k = q.trim().toLowerCase();
  return PRESETS.filter(([zh, en, , , , alias]) => [zh, en.toLowerCase(), ...alias].some((x) => x === k || (k.length >= 2 && x.includes(k)) || k.includes(x))).map(
    ([zh, en, lat, lon, country]) => ({ name: zh, label: `${zh}・${en}`, lat, lon, country })
  );
}

async function openMeteo(q, lang) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=${lang}&format=json`;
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

export async function geocode(q) {
  const pre = presetHits(q);
  let online = [];
  try {
    online = await openMeteo(q, "zh");
    // 繁體查不到：試試英文名（有內建的就用內建的英文名）、再試英文介面
    if (!online.length && pre.length) online = await openMeteo(pre[0].label.split("・")[1], "zh");
    if (!online.length) online = await openMeteo(q, "en");
  } catch (e) {
    if (!pre.length) throw e;
  }
  // 內建的放最前面，線上結果去掉重複（同一個地方 5 公里內）
  const near = (a, b) => Math.abs(a.lat - b.lat) < 0.05 && Math.abs(a.lon - b.lon) < 0.05;
  return [...pre, ...online.filter((o) => !pre.some((p) => near(p, o)))].slice(0, 8);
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
