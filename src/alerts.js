import { daysBetween } from './dates.js';

const money = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const setting = (db, k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value;
const listeners = (db) => db.prepare('SELECT * FROM recipient WHERE telegram_chat_id IS NOT NULL AND active = 1').all();

const wants = (rule, s, r) => !!r.is_admin || rule.audience === 'todos'
  || (rule.audience === 'area' && !!r.area && r.area === s.area)
  || (rule.audience === 'responsable' && r.name === s.owner);

const inScope = (rule, s) => (!rule.area || rule.area === s.area)
  && (!rule.min_amount || (s.currency === rule.currency && s.est_amount >= rule.min_amount));

/** Clave del aviso si la regla toca hoy para una membresía a `left` días, o null. */
function kindFor(rule, left, today) {
  if (rule.kind === 'antes') return left === rule.days ? `pre${left}` : null;
  if (rule.kind === 'vence') return left === 0 ? 'pre0' : null;
  if (rule.kind === 'vencida') return left < 0 && (-left - 1) % (rule.days || 1) === 0 ? `overdue:${today}` : null;
  return null;
}

const activeRules = (db, hour) => db.prepare('SELECT * FROM rule WHERE active = 1 AND hour <= ? ORDER BY id').all(hour);

/** Avisos que toca enviar: según las reglas, nada ya enviado (ok=1), nada sin fecha ni archivado. */
export function pendingAlerts(db, today, hour = 23) {
  const rules = activeRules(db, hour);
  const recipients = listeners(db);
  const template = setting(db, 'template');
  const sent = db.prepare('SELECT 1 FROM notification_log WHERE subscription_id=? AND cycle_date=? AND kind=? AND recipient_id=? AND ok=1');

  const out = [], seen = new Set();
  for (const s of db.prepare('SELECT * FROM subscription WHERE active = 1 AND next_due IS NOT NULL ORDER BY next_due, name').all()) {
    const daysLeft = daysBetween(today, s.next_due);
    for (const rule of rules) {
      const kind = kindFor(rule, daysLeft, today);
      if (!kind || !inScope(rule, s)) continue;
      for (const r of recipients) {
        const id = `${s.id}|${kind}|${r.id}`;
        if (!wants(rule, s, r) || seen.has(id) || sent.get(s.id, s.next_due, kind, r.id)) continue;
        seen.add(id);
        out.push({ subscription: s, cycleDate: s.next_due, kind, daysLeft, recipient: r, template });
      }
    }
  }
  return out;
}

const dmy = (d) => d.split('-').reverse().join('/');
const amountOf = (s) => `${s.currency} ${money.format(s.est_amount)}${s.kind === 'variable' ? ' (estimado)' : ''}`;

export const DEFAULT_TEMPLATE = `{estado}: {herramienta} ({area})
{valor} · vence el {fecha}
{tarjeta}Responsable: {responsable}
Apóyenos con este pago.`;

export function formatMessage({ subscription: s, cycleDate, daysLeft, template }) {
  const cuando = daysLeft < 0 ? `hace ${plural(-daysLeft, 'día', 'días')}` : daysLeft === 0 ? 'hoy' : daysLeft === 1 ? 'mañana' : `en ${daysLeft} días`;
  const estado = daysLeft < 0 ? `🚨 Vencido ${cuando}` : daysLeft === 0 ? '⚠️ Vence hoy' : `⚠️ Pago pendiente ${cuando}`;
  const card = s.last4 ? `Tarjeta ${esc(s.bank)} ••${esc(s.last4)}` : '';
  let text;
  if (template) {
    const vars = { estado, cuando, herramienta: esc(s.name), area: esc(s.area), valor: amountOf(s), fecha: dmy(cycleDate), responsable: esc(s.owner), tarjeta: card };
    text = esc(template).replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(vars, k) ? vars[k] : m));
  } else {
    text = [
      `${estado}: <b>${esc(s.name)}</b> (${esc(s.area)})`,
      `${amountOf(s)} · vence el ${dmy(cycleDate)}`,
      card ? `${card} · Responsable: ${esc(s.owner)}` : `Responsable: ${esc(s.owner)}`,
      'Apóyenos con este pago.',
    ].join('\n');
  }
  // un cobro variable necesita su valor real: no se puede cerrar con un botón
  if (s.kind === 'variable') return { text: `${text}\nRegistre el valor real en la app.`, buttons: [] };
  return { text, buttons: [{ label: 'Marcar pagado', data: `paid:${s.id}:${cycleDate}` }] };
}

/** Resúmenes semanales pendientes: lo vencido y lo de los próximos 7 días, según lo que ve cada quien. */
export function pendingDigests(db, today, hour = 23) {
  const weekday = ((new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7) + 1; // 1 = lunes
  const sent = db.prepare('SELECT 1 FROM digest_log WHERE rule_id=? AND day=? AND recipient_id=? AND ok=1');
  const subs = db.prepare('SELECT * FROM subscription WHERE active = 1 AND next_due IS NOT NULL ORDER BY next_due, name').all()
    .filter((s) => daysBetween(today, s.next_due) <= 7);
  const out = [];
  for (const rule of activeRules(db, hour)) {
    if (rule.kind !== 'semanal' || rule.weekday !== weekday) continue;
    for (const r of listeners(db)) {
      const mine = subs.filter((s) => inScope(rule, s) && wants(rule, s, r));
      if (!mine.length || sent.get(rule.id, today, r.id)) continue;
      const lines = mine.map((s) => `• ${dmy(s.next_due)} ${esc(s.name)} · ${amountOf(s)}${s.next_due < today ? ' (vencido)' : ''}`);
      out.push({ ruleId: rule.id, day: today, recipient: r, text: [`📋 <b>Resumen de pagos</b>`, ...lines].join('\n') });
    }
  }
  return out;
}

export function recordDigest(db, { ruleId, day, recipient }, ok) {
  db.prepare(`INSERT INTO digest_log VALUES (?,?,?,?) ON CONFLICT (rule_id, day, recipient_id) DO UPDATE SET ok = excluded.ok`)
    .run(ruleId, day, recipient.id, ok ? 1 : 0);
}

/** Silencio "20-7": desde las 20:00 hasta antes de las 07:00. */
export function isQuiet(db, hour) {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(setting(db, 'quiet') ?? '');
  if (!m) return false;
  const [from, to] = [Number(m[1]), Number(m[2])];
  return from <= to ? hour >= from && hour < to : hour >= from || hour < to;
}

export function recordSent(db, { subscription, cycleDate, kind, recipient }, ok) {
  db.prepare(`INSERT INTO notification_log (subscription_id, cycle_date, kind, recipient_id, ok) VALUES (?,?,?,?,?)
    ON CONFLICT (subscription_id, cycle_date, kind, recipient_id) DO UPDATE SET ok = excluded.ok, sent_at = CURRENT_TIMESTAMP`)
    .run(subscription.id, cycleDate, kind, recipient.id, ok ? 1 : 0);
}
