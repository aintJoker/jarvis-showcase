// Current weather for the info rail (/api/weather), from Open-Meteo (free, no account or key).
// The place is saved in %LOCALAPPDATA%\FocusTimer\weather.json; change it in the settings panel, which
// looks the name up with Open-Meteo's place search (/api/weather/place).
const fs = require("fs");
const path = require("path");
const { DATA_DIR } = require("./paths");

const CONFIG = path.join(DATA_DIR, "weather.json");
const DEFAULT_PLACE = { name: "Oslo", country: "Norway", lat: 59.9139, lon: 10.7522 };
const CACHE_MS = 10 * 60 * 1000; // Open-Meteo updates every 15 minutes; no need to ask more often
const TIMEOUT_MS = 10 * 1000;

let cache = null; // { at, data }

function readPlace() {
  try { return { ...DEFAULT_PLACE, ...JSON.parse(fs.readFileSync(CONFIG, "utf8")) }; } catch { return DEFAULT_PLACE; }
}

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`weather service answered ${r.status}`);
  return r.json();
}

async function getWeather(force) {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.data;
  const place = readPlace();
  const q = new URLSearchParams({
    latitude: place.lat, longitude: place.lon, timezone: "auto", forecast_days: "2", wind_speed_unit: "ms",
    current: "temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m",
    hourly: "temperature_2m,weather_code,precipitation_probability,is_day",
    daily: "temperature_2m_max,temperature_2m_min",
  });
  try {
    const d = await getJson("https://api.open-meteo.com/v1/forecast?" + q);
    // The next hours, every 3 h, for the details card
    const now = d.current.time.slice(0, 13); // "2026-10-29T18"
    const start = Math.max(0, d.hourly.time.findIndex(t => t.slice(0, 13) === now));
    const hours = [3, 6, 9, 12].map(h => start + h).filter(i => i < d.hourly.time.length).map(i => ({
      time: d.hourly.time[i], temp: d.hourly.temperature_2m[i], code: d.hourly.weather_code[i],
      rain: d.hourly.precipitation_probability[i], day: !!d.hourly.is_day[i],
    }));
    const data = {
      place: { name: place.name, country: place.country },
      temp: d.current.temperature_2m, feels: d.current.apparent_temperature, code: d.current.weather_code,
      day: !!d.current.is_day, wind: d.current.wind_speed_10m,
      high: d.daily.temperature_2m_max[0], low: d.daily.temperature_2m_min[0], hours,
      updated: new Date().toISOString(),
    };
    cache = { at: Date.now(), data };
    return data;
  } catch (e) {
    if (cache) return { ...cache.data, stale: true }; // keep showing the last reading when offline
    return { error: e.name === "TimeoutError" ? "weather service timed out" : e.message, place: { name: place.name } };
  }
}

// Look a place up by name, save it, and return its weather
async function setPlace(name) {
  name = String(name || "").trim().slice(0, 80);
  if (!name) return { error: "Type a place name" };
  const g = await getJson("https://geocoding-api.open-meteo.com/v1/search?" + new URLSearchParams({ name, count: "1", language: "en", format: "json" }));
  const hit = g.results?.[0];
  if (!hit) return { error: `Couldn't find "${name}"` };
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  fs.writeFileSync(CONFIG, JSON.stringify({ name: hit.name, country: hit.country, lat: hit.latitude, lon: hit.longitude }, null, 2));
  cache = null;
  return getWeather(true);
}

module.exports = { getWeather, setPlace };
