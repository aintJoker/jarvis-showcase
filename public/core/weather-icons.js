// Weather icons for the info rail: Open-Meteo's WMO weather codes turned into small LED-style line
// icons (sun or moon by day/night, cloud, fog, rain, snow, thunder) and a short description.
const DESC = {
  0: "Clear", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Icy fog",
  51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 56: "Freezing drizzle", 57: "Freezing drizzle",
  61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Freezing rain",
  71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
  80: "Rain showers", 81: "Rain showers", 82: "Heavy showers", 85: "Snow showers", 86: "Snow showers",
  95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Thunderstorm with hail",
};
export const describe = code => DESC[code] ?? "Unknown";

function kindOf(code) {
  if (code <= 1) return "clear";
  if (code === 2) return "partly";
  if (code === 3) return "cloud";
  if (code === 45 || code === 48) return "fog";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 95) return "thunder";
  return "rain"; // drizzle, rain and showers
}

const SUN = `<g stroke="#ffb52e"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/></g>`;
const MOON = `<path stroke="#d6dceb" d="M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a6 6 0 0 0 10 10z"/>`;
const CLOUD = (dy = 0) => `<path transform="translate(0 ${dy})" stroke="#b9c0cc" fill="#17181b" d="M7 19h10.5a4 4 0 0 0 .4-7.98A6 6 0 0 0 6.3 10.2 4.4 4.4 0 0 0 7 19z"/>`;
const BODY = {
  partly: day => `<g transform="translate(-1.5 -2.5) scale(.72)">${day ? SUN : MOON}</g>${CLOUD(1.5)}`,
  cloud: () => CLOUD(),
  fog: () => `<path stroke="#b9c0cc" d="M4 8h16M6 12h12M4 16h16M7 20h10"/>`,
  rain: () => `${CLOUD(-3.5)}<path stroke="#38b6ff" d="M9 17.5l-1 3M13 17.5l-1 3M17 17.5l-1 3"/>`,
  snow: () => `${CLOUD(-3.5)}<g fill="#e6ecf5" stroke="none"><circle cx="8.5" cy="19" r="1.1"/><circle cx="12.5" cy="21" r="1.1"/><circle cx="16.5" cy="19" r="1.1"/></g>`,
  thunder: () => `${CLOUD(-3.5)}<path stroke="#ffb52e" d="M13 15l-3 4h4l-2.5 4"/>`,
};

// An inline SVG for a WMO code; `day` picks sun or moon for clear and partly cloudy skies
export function weatherIcon(code, day) {
  const kind = kindOf(code);
  const body = kind === "clear" ? (day ? SUN : MOON) : BODY[kind](day);
  return `<svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
