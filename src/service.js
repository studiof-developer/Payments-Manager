import { tx } from './db.js';
import { addDays, cycleState, nextDue } from './dates.js';

const getSub = (db, id) => {
  const s = db.prepare('SELECT * FROM subscription WHERE id = ?').get(id);
  if (!s) throw new Error('La suscripción no existe');
  return s;
};

function check({ paidBy, amount }) {
  if (!paidBy || !String(paidBy).trim()) throw new Error('Falta quién pagó');
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('El valor debe ser un número mayor que cero');
}

const insertPayment = (db, s, cycleDate, { paidBy, amount, paidOn, note, paidTime, notifiedBy, method }) =>
  db.prepare(`INSERT INTO payment (subscription_id, paid_on, cycle_date, amount, currency, paid_by, note, paid_time, notified_by, method)
    VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING *`).get(s.id, paidOn, cycleDate, amount, s.currency, String(paidBy).trim(), note ?? null,
    paidTime ?? null, notifiedBy ?? null, method ?? null);

/** Mueve next_due y guarda en el pago la fecha anterior ('' si no tenía), para poder anularlo. */
const moveDue = (db, s, next, payment) => {
  db.prepare('UPDATE subscription SET next_due = ? WHERE id = ?').run(next, s.id);
  db.prepare('UPDATE payment SET prev_due = ? WHERE id = ?').run(s.next_due ?? '', payment.id);
  return next;
};

const paidCycle = (db, subId, date) => db.prepare('SELECT 1 FROM payment WHERE subscription_id = ? AND cycle_date = ?').get(subId, date);

/** Ciclo que sigue al pendiente. Hay máximo uno por mes: no repite el mes aunque la fecha se haya adelantado. */
const following = (db, s) => {
  let next = nextDue(s, addDays(s.next_due, 1));
  while (next && (next.slice(0, 7) === s.next_due.slice(0, 7) || paidCycle(db, s.id, next))) next = nextDue(s, addDays(next, 1));
  return next ?? null;
};

function checkNext(nextDate, ok) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate) || addDays(nextDate, 0) !== nextDate || !ok(nextDate)) {
    throw new Error('Próxima fecha inválida: debe ser posterior a lo que se está pagando');
  }
}

const nextMonth = (date) => addDays(`${date.slice(0, 7)}-28`, 4).slice(0, 7) + '-01';

/** Próxima fecha que se propone al confirmar un pago, o null si no se puede calcular. */
export function suggestNext(db, s, today) {
  if (s.kind === 'fijo') return s.next_due ? following(db, s) : null;
  const n = nextDue(s, nextMonth(today)) ?? null;
  if (!s.next_due) return n;
  return n > s.next_due ? n : s.next_due;
}

/** next_due tras editar una suscripción: no pierde el ciclo pendiente ni repite un mes ya pagado. */
export function rescheduled(db, old, f, today) {
  const fromToday = nextDue(f, today);
  if (!old.next_due) return fromToday;
  const samePeriod = nextDue(f, `${old.next_due.slice(0, 7)}-01`);
  let next = [fromToday, samePeriod].filter(Boolean).sort()[0] ?? null;
  const overdue = old.next_due < today;
  if (overdue && (!next || next.slice(0, 7) > old.next_due.slice(0, 7))) return old.next_due;
  const covered = db.prepare(`SELECT 1 FROM payment WHERE subscription_id = ? AND voided_at IS NULL
    AND substr(COALESCE(cycle_date, paid_on), 1, 7) = ?`);
  while (next && covered.get(old.id, next.slice(0, 7))) next = nextDue(f, addDays(next, 1));
  return next;
}

/** Paga un ciclo (por defecto el actual) y avanza al siguiente, o a nextDate. Idempotente por ciclo. */
export function markPaid(db, subId, { amount, cycleDate, nextDate, ...data }) {
  return tx(db, () => {
    const s = getSub(db, subId);
    const cycle = cycleDate ?? s.next_due;
    if (!cycle) throw new Error('Sin ciclo pendiente: registre un cobro');
    const prev = db.prepare('SELECT * FROM payment WHERE subscription_id = ? AND cycle_date = ?').get(subId, cycle);
    if (prev) return { already: true, payment: prev, nextDue: s.next_due };
    const value = amount ?? s.est_amount;
    check({ ...data, amount: value });
    const current = cycle === s.next_due;
    if (nextDate && current) checkNext(nextDate, (d) => d > cycle && !paidCycle(db, s.id, d));
    const payment = insertPayment(db, s, cycle, { ...data, amount: value });
    return { payment, nextDue: current ? moveDue(db, s, nextDate ?? following(db, s), payment) : s.next_due };
  });
}

/** Cobro variable: queda sin ciclo y da por atendido su mes; varios cobros no corren más la fecha. */
export function registerCharge(db, subId, { nextDate, ...data }) {
  return tx(db, () => {
    const s = getSub(db, subId);
    check(data);
    if (nextDate) checkNext(nextDate, (d) => d > data.paidOn && (!s.next_due || d >= s.next_due));
    const payment = insertPayment(db, s, null, data);
    let next = nextDate;
    if (!next && s.next_due) next = nextDue(s, nextMonth(data.paidOn));
    if (next && (!s.next_due || next > s.next_due)) moveDue(db, s, next, payment);
    return payment;
  });
}

/** Anula sin borrar: el pago queda marcado en el historial y la fecha que cerró vuelve a estar pendiente. */
export function voidPayment(db, paymentId) {
  return tx(db, () => {
    const p = db.prepare('SELECT * FROM payment WHERE id = ?').get(paymentId);
    if (!p) throw new Error('El pago no existe');
    if (p.voided_at) return;
    // cycle_date se libera para poder volver a pagar ese ciclo (UNIQUE)
    db.prepare('UPDATE payment SET voided_at = CURRENT_TIMESTAMP, cycle_date = NULL WHERE id = ?').run(p.id);
    if (p.prev_due === '') {
      const later = db.prepare('SELECT 1 FROM payment WHERE subscription_id = ? AND id > ? AND voided_at IS NULL').get(p.subscription_id, p.id);
      if (!later) db.prepare('UPDATE subscription SET next_due = NULL WHERE id = ?').run(p.subscription_id);
      return;
    }
    const restore = p.prev_due ?? p.cycle_date;
    if (restore) db.prepare('UPDATE subscription SET next_due = ? WHERE id = ? AND next_due > ?').run(restore, p.subscription_id, restore);
  });
}

/** Corrige los datos de un pago vigente. No mueve fechas: para eso se anula y se registra de nuevo. */
export function correctPayment(db, paymentId, { amount, paidBy, paidOn, paidTime, notifiedBy, method, note }) {
  check({ paidBy, amount });
  const r = db.prepare(`UPDATE payment SET amount = ?, paid_by = ?, paid_on = ?, paid_time = ?, notified_by = ?, method = ?, note = ?
    WHERE id = ? AND voided_at IS NULL`).run(amount, paidBy, paidOn, paidTime ?? null, notifiedBy ?? null, method ?? null, note ?? null, paymentId);
  if (!r.changes) throw new Error('Un pago anulado no se puede corregir');
}

export function listByState(db, today, window = 5) {
  const out = { proxima: [], por_pagar: [], vencida: [] };
  const rows = db.prepare('SELECT * FROM subscription WHERE active = 1 AND next_due IS NOT NULL ORDER BY next_due, name').all();
  for (const s of rows) out[cycleState(s.next_due, today, window)].push(s);
  return out;
}

/** Gasto fijo por mes (los anuales entre 12), total por moneda y por área. Los variables no cuentan. */
export function monthlyCommitment(db) {
  const byArea = db.prepare(`SELECT area, currency, SUM(CASE frequency WHEN 'anual' THEN est_amount / 12.0 ELSE est_amount END) amount
    FROM subscription WHERE active = 1 AND kind = 'fijo' GROUP BY area, currency ORDER BY currency, amount DESC`).all();
  const totals = { USD: 0, COP: 0 };
  for (const r of byArea) totals[r.currency] += r.amount;
  return { totals, byArea };
}

export function totalsByCurrency(db, month) {
  const out = { USD: 0, COP: 0 };
  const rows = db.prepare('SELECT currency, SUM(amount) t FROM payment WHERE voided_at IS NULL AND substr(paid_on,1,7) = ? GROUP BY currency').all(month);
  for (const r of rows) out[r.currency] = r.t;
  return out;
}
