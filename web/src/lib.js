import { addDays, daysBetween, nextDue } from '../../src/dates.js';

export { addDays, daysBetween, nextDue };

export class AuthError extends Error {}

export async function api(path, body, method = body === undefined ? 'GET' : 'POST') {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => { throw new Error('Sin conexión con el servidor'); });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/login') throw new AuthError(data.error);
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

export const money = (n, cur) => `${cur} ${new Intl.NumberFormat('es-CO', { maximumFractionDigits: cur === 'USD' ? 2 : 0 }).format(n || 0)}`;
const fmt = (d, o) => new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', ...o }).format(new Date(`${d}T12:00Z`));
export const dm = (d) => (d ? fmt(d, { day: 'numeric', month: 'short' }) : 'sin fecha');
export const dmy = (d) => (d ? fmt(d, { day: 'numeric', month: 'short', year: 'numeric' }) : 'sin fecha');
export const longDate = (d) => fmt(d, { weekday: 'long', day: 'numeric', month: 'long' });
export const monthName = (ym, month = 'long') => fmt(`${ym}-15`, { month });
export const addMonths = (ym, n) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 15)).toISOString().slice(0, 7);
export const nowTime = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit' }).format(new Date());

export const uniq = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
export const peopleOf = (data) => uniq(data.people.filter((p) => p.active).map((p) => p.name));
export const catalogOf = (data, kind) => data.catalog.filter((c) => c.kind === kind).map((c) => c.name);
export const isAdmin = (data) => data.me.role === 'admin';
export const canEdit = (data, s) => isAdmin(data) || (data.me.role === 'responsable' && s.owner === data.me.name);

export const fileToDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error('No se pudo leer el archivo'));
  reader.readAsDataURL(file);
});
// estos sitios no dejan cargar su icono desde otra página: pedirlo solo deja un error en la consola
const NO_ICON = ['capcut.com', 'chatgpt.com', 'whatsapp.com'];

/** Icono del sitio del proveedor; de respaldo, el servicio de iconos de DuckDuckGo. */
export const logoSources = (domain) => {
  if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(domain || '')) return [];
  const own = NO_ICON.includes(domain.toLowerCase()) ? [] : [`https://${domain}/favicon.ico`];
  return [...own, `https://icons.duckduckgo.com/ip3/${domain}.ico`];
};

export const methodOf = (s) => (s.last4 ? `${s.bank ?? ''} ••${s.last4}`.trim() : s.pay_method || s.bank || '');

const AREA_COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#8a5cf6', '#d6455f', '#0f9d8a', '#e0851a'];
export const areaColor = (data, area) => AREA_COLORS[Math.max(0, uniq(data.subs.map((s) => s.area)).indexOf(area)) % AREA_COLORS.length];
export const colorOf = (data, s) => s.color || areaColor(data, s.area);

/** [clase, texto, grupo] del estado de una membresía. */
export function status(s, today) {
  if (!s.active) return ['', 'Archivada', 'archivada'];
  if (!s.next_due) return ['info', 'Sin fecha', 'sinfecha'];
  const d = daysBetween(today, s.next_due);
  if (d < 0) return ['bad', `Vencida ${-d} d`, 'vencida'];
  if (d <= 5) return ['warn', d === 0 ? 'Vence hoy' : `En ${d} d`, 'pronto'];
  return ['ok', 'Al día', 'aldia'];
}

export const urgentOf = (data) => data.subs.filter((s) => s.active && s.next_due && daysBetween(data.today, s.next_due) <= 5)
  .sort((a, b) => a.next_due.localeCompare(b.next_due));

export function sumBy(list, key = 'amount') {
  const t = { COP: 0, USD: 0 };
  for (const x of list) t[x.currency] += x[key] || 0;
  return t;
}

/** Lo que cuesta al mes una membresía fija (las anuales entre 12). */
export const monthlyOf = (s) => (s.kind !== 'fijo' ? 0 : s.frequency === 'anual' ? s.est_amount / 12 : s.est_amount);

/** Cobros de un mes: la fecha pendiente y las que le siguen. */
export function eventsOf(subs, ym) {
  const out = {};
  for (const s of subs) {
    let d = s.active ? s.next_due : null;
    for (let i = 0; d && d.slice(0, 7) <= ym && i < 60; i++) {
      if (d.slice(0, 7) === ym) (out[d] ??= []).push(s);
      d = nextDue(s, addDays(d, 1));
    }
  }
  return out;
}
