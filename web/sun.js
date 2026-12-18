// Sun position for a place and instant (low-precision NOAA/Astronomical Almanac formulae, ~0.1°).
const rad = Math.PI / 180;

// Returns {az, el} in degrees: azimuth clockwise from north, apparent elevation with refraction.
export function sunPosition(date, lat, lon) {
  const n = date.getTime() / 86400000 + 2440587.5 - 2451545;   // days since J2000
  const L = 280.46 + 0.9856474 * n;
  const g = (357.528 + 0.9856003 * n) * rad;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const eps = (23.439 - 4e-7 * n) * rad;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const gmst = 280.46061837 + 360.98564736629 * n;               // degrees
  const ha = (gmst + lon) * rad - ra;
  const phi = lat * rad;
  const h = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha)) / rad;
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(ha)) / rad;
  const refraction = h > -2 ? 1.02 / Math.tan((h + 10.3 / (h + 5.11)) * rad) / 60 : 0;   // Bennett, degrees
  return {az: (az + 360) % 360, el: h + refraction};
}

const ROME = new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Rome', hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric'});

// Wall-clock time in Europe/Rome (CET/CEST) to a Date.
export function romeTime(isoDate, hours) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d) + hours * 3600e3;
  const parts = Object.fromEntries(ROME.formatToParts(new Date(guess)).map(p => [p.type, +p.value]));
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return new Date(guess - (wall - guess));
}

// Sunrise and sunset (local hours, upper limb at the horizon) by scanning the day minute by minute.
export function sunTimes(isoDate, lat, lon) {
  let rise = null, set = null, prev = sunPosition(romeTime(isoDate, 0), lat, lon).el;
  for (let m = 1; m <= 1440; m++) {
    const el = sunPosition(romeTime(isoDate, m / 60), lat, lon).el;
    if (prev < -0.27 && el >= -0.27) rise = m / 60;
    if (prev >= -0.27 && el < -0.27) set = m / 60;
    prev = el;
  }
  return {rise, set};
}
