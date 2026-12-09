/**
 * Güneş konumu (NOAA yaklaşık formülleri; hata ~0.5° altında) ve gökyüzü aydınlığı.
 * Açılar derece; azimut kuzeyden saat yönünde.
 */
const RAD = Math.PI / 180;

export const CITIES = {
  istanbul:   { label: 'İstanbul',   lat: 41.01, lon: 28.98, tz: 3 },
  ankara:     { label: 'Ankara',     lat: 39.93, lon: 32.86, tz: 3 },
  izmir:      { label: 'İzmir',      lat: 38.42, lon: 27.14, tz: 3 },
  antalya:    { label: 'Antalya',    lat: 36.9,  lon: 30.7,  tz: 3 },
  bursa:      { label: 'Bursa',      lat: 40.19, lon: 29.06, tz: 3 },
  adana:      { label: 'Adana',      lat: 37.0,  lon: 35.32, tz: 3 },
  trabzon:    { label: 'Trabzon',    lat: 41.0,  lon: 39.72, tz: 3 },
  erzurum:    { label: 'Erzurum',    lat: 39.9,  lon: 41.27, tz: 3 },
  diyarbakir: { label: 'Diyarbakır', lat: 37.91, lon: 40.24, tz: 3 },
};

export const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
export const SEASONS = [
  { label: 'İlkbahar', month: 3 }, { label: 'Yaz', month: 6 }, { label: 'Sonbahar', month: 9 }, { label: 'Kış', month: 12 },
];

const DAYS_BEFORE = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
export const dayOfYear = (month, day) => DAYS_BEFORE[month - 1] + day;

/** sun: { month, day, lat, lon, tz }, hour: yerel saat (ondalık) */
export function sunPosition(sun, hour = sun.hour) {
  const g = ((2 * Math.PI) / 365) * (dayOfYear(sun.month, sun.day) - 1 + (hour - 12) / 24);
  const eot = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const solarMin = hour * 60 + eot + 4 * sun.lon - 60 * sun.tz;
  const ha = (solarMin / 4 - 180) * RAD;
  const lat = sun.lat * RAD;
  const sinAlt = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha);
  // Doğu ve kuzey bileşenlerinden azimut (çeyrek hatası olmadan)
  const east = -Math.cos(dec) * Math.sin(ha);
  const north = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(ha);
  return { altitude: Math.asin(sinAlt) / RAD, azimuth: (Math.atan2(east, north) / RAD + 360) % 360 };
}

/**
 * Güneşe doğru birim vektör, PLAN eksenlerinde: x sağ, y yukarı (3B), z planın altı.
 * bearing: planın üst kenarının baktığı azimut.
 */
export function sunVector({ altitude, azimuth }, bearing) {
  const a = altitude * RAD, rel = (azimuth - bearing) * RAD, c = Math.cos(a);
  return [Math.sin(rel) * c, Math.sin(a), -Math.cos(rel) * c];
}

/** Gün doğumu / batımı (saat) — yükseklik işaret değişiminden ikiye bölerek. */
export function sunTimes(sun) {
  const f = (h) => sunPosition(sun, h).altitude + 0.833;
  let rise = null, set = null;
  for (let h = 0; h < 24; h += 0.25) {
    const a = f(h), b = f(h + 0.25);
    if (a < 0 && b >= 0) rise = bisect(f, h, h + 0.25);
    if (a >= 0 && b < 0) set = bisect(f, h, h + 0.25);
  }
  return { rise, set };
}
function bisect(f, a, b) {
  const s = Math.sign(f(a));
  for (let i = 0; i < 20; i++) { const m = (a + b) / 2; if (Math.sign(f(m)) === s) a = m; else b = m; }
  return (a + b) / 2;
}

/** IESNA gök modeli (lux): normal yüzeye doğrudan ve yatay düzleme yayılı aydınlık. */
export function skyIlluminance(altitude, sky) {
  if (altitude <= 0) return { direct: 0, diffuse: altitude > -6 ? 400 * (1 + altitude / 6) ** 2 : 0 };
  const s = Math.sin(altitude * RAD);
  switch (sky) {
    case 'overcast': return { direct: 0, diffuse: 300 + 21000 * s };
    case 'partly':   return { direct: 127500 * Math.exp(-0.8 / s), diffuse: 300 + 45000 * s };
    default:         return { direct: 127500 * Math.exp(-0.21 / s), diffuse: 800 + 15500 * Math.sqrt(s) };
  }
}

const COMPASS = ['Kuzey', 'Kuzeydoğu', 'Doğu', 'Güneydoğu', 'Güney', 'Güneybatı', 'Batı', 'Kuzeybatı'];
export const compassName = (az) => COMPASS[Math.round((((az % 360) + 360) % 360) / 45) % 8];

export function formatHour(h) {
  if (h === null || h === undefined) return '–';
  const m = Math.round(h * 60);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
