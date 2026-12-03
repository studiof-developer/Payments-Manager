const TZ = 'America/Bogota';
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

export const todayBogota = (now = new Date()) => fmt.format(now);

export const timeBogota = (now = new Date()) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(now);

export const hourBogota = (now = new Date()) => Number(timeBogota(now).slice(0, 2)) % 24;

const pad = (n) => String(n).padStart(2, '0');
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1-12
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(Math.min(d, daysInMonth(y, m)))}`;
const parse = (s) => s.split('-').map(Number);

export function daysBetween(from, to) {
  const [a, b] = [from, to].map((s) => Date.UTC(...parse(s).map((n, i) => (i === 1 ? n - 1 : n))));
  return Math.round((b - a) / 86400000);
}

export function addDays(isoDate, n) {
  const [y, m, d] = parse(isoDate);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Primer vencimiento >= onOrAfter, o null si la suscripción no tiene fecha. */
export function nextDue(sub, onOrAfter) {
  const [y, m] = parse(onOrAfter);
  if (sub.frequency === 'anual') {
    for (let yy = y; yy <= y + 1; yy++) {
      const d = iso(yy, sub.due_month, sub.due_day);
      if (d >= onOrAfter) return d;
    }
  }
  const day = sub.frequency === 'mensual' ? sub.due_day : sub.ref_day;
  if (!day) return null;
  for (let i = 0; i <= 1; i++) {
    const mm = m + i;
    const d = iso(y + (mm > 12 ? 1 : 0), ((mm - 1) % 12) + 1, day);
    if (d >= onOrAfter) return d;
  }
}

export function cycleState(next, today, maxWindow) {
  if (!next) return 'proxima';
  const left = daysBetween(today, next);
  if (left < 0) return 'vencida';
  return left <= maxWindow ? 'por_pagar' : 'proxima';
}
