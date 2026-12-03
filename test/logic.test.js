import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { markPaid, registerCharge, rescheduled, voidPayment, totalsByCurrency } from '../src/service.js';
import { handleUpdate, createTelegram } from '../src/telegram.js';
import { pendingAlerts, formatMessage } from '../src/alerts.js';
import { mk, rcpt } from './helpers.js';

const sub = (db, id) => db.prepare('SELECT * FROM subscription WHERE id=?').get(id);
const variable = { name: 'Meta', kind: 'variable', frequency: 'variable', due_day: null, ref_day: 5, next_due: '2026-12-05' };
const charge = (db, id, paidOn) => registerCharge(db, id, { paidBy: 'L', amount: 10, paidOn });
const TODAY = '2026-12-16';
const edit = (db, id, patch, today = TODAY) => rescheduled(db, sub(db, id), { ...sub(db, id), ...patch }, today);

test('varios cobros en el mismo mes cierran un solo ciclo', () => {
  const db = openDb(':memory:');
  const id = mk(db, variable);
  for (const d of ['2026-12-02', '2026-12-02', '2026-12-20']) charge(db, id, d);
  assert.equal(sub(db, id).next_due, '2027-01-05');
  charge(db, id, '2027-01-03');
  assert.equal(sub(db, id).next_due, '2027-02-05');
});

test('cobro de una variable con frecuencia mensual también cierra el mes', () => {
  const db = openDb(':memory:');
  const id = mk(db, { kind: 'variable', next_due: '2026-12-21' });
  charge(db, id, '2026-12-20');
  assert.equal(sub(db, id).next_due, '2027-01-21');
});

test('editar el día de cobro no borra el ciclo pendiente', () => {
  const db = openDb(':memory:');
  const vencida = mk(db, { name: 'A', due_day: 1, next_due: '2026-12-01' });
  assert.equal(edit(db, vencida, { due_day: 3 }), '2026-12-03');
  const vieja = mk(db, { name: 'B', due_day: 5, next_due: '2026-11-05' });
  assert.equal(edit(db, vieja, { due_day: 20 }), '2026-11-20');
  const porVencer = mk(db, { name: 'C', due_day: 3, next_due: '2026-12-03' });
  assert.equal(edit(db, porVencer, { due_day: 1 }, '2026-12-02'), '2026-12-01');
  assert.equal(edit(db, vencida, { frequency: 'variable', due_day: null }), '2026-12-01');
  const anual = mk(db, { name: 'D', frequency: 'anual', due_day: 1, due_month: 9, next_due: '2026-09-01' });
  assert.equal(edit(db, anual, { due_month: 3 }), '2026-09-01');
});

test('editar el día no vuelve a cobrar un mes ya pagado', () => {
  const db = openDb(':memory:');
  const id = mk(db, { due_day: 1, next_due: '2026-12-01' });
  markPaid(db, id, { paidBy: 'L', paidOn: '2026-12-01' });
  assert.equal(edit(db, id, { due_day: 20 }, '2026-12-02'), '2027-01-20');
});

test('anular un pago devuelve la deuda y lo saca de los totales', () => {
  const db = openDb(':memory:');
  const id = mk(db);
  const { payment } = markPaid(db, id, { paidBy: 'L', paidOn: TODAY });
  voidPayment(db, payment.id);
  assert.equal(sub(db, id).next_due, '2026-12-21');
  assert.equal(totalsByCurrency(db, '2026-12').COP, 0);
  assert.ok(db.prepare('SELECT voided_at FROM payment').get().voided_at, 'queda en el historial');
  assert.equal(markPaid(db, id, { paidBy: 'L', paidOn: TODAY }).nextDue, '2027-01-21');
});

test('anular un ciclo antiguo y repagarlo salta los ciclos ya pagados', () => {
  const db = openDb(':memory:');
  const id = mk(db);
  const first = markPaid(db, id, { paidBy: 'L', paidOn: TODAY }).payment;
  markPaid(db, id, { paidBy: 'L', paidOn: TODAY });
  voidPayment(db, first.id);
  assert.equal(sub(db, id).next_due, '2026-12-21');
  assert.equal(markPaid(db, id, { paidBy: 'L', paidOn: TODAY }).nextDue, '2027-02-21');
});

test('anular un cobro variable devuelve la fecha anterior; anular dos veces no hace nada', () => {
  const db = openDb(':memory:');
  const id = mk(db, variable);
  const p = charge(db, id, '2026-12-02');
  voidPayment(db, p.id);
  voidPayment(db, p.id);
  assert.equal(sub(db, id).next_due, '2026-12-05');
  assert.throws(() => voidPayment(db, 999));
});

test('Telegram no marca pagada una variable con el valor estimado', async () => {
  const db = openDb(':memory:');
  rcpt(db);
  const id = mk(db, { ...variable, next_due: '2026-12-21' });
  const m = formatMessage(pendingAlerts(db, TODAY)[0]);
  assert.deepEqual(m.buttons, []);
  assert.match(m.text, /valor real/);
  const answers = [];
  await handleUpdate(db, { answerCallback: async (q, t) => answers.push(t) },
    { callback_query: { id: 'q', from: { id: 111 }, data: `paid:${id}:2026-12-21` } });
  assert.equal(db.prepare('SELECT count(*) c FROM payment').get().c, 0);
  assert.match(answers[0], /valor real/);
  let body;
  const tg = createTelegram({ token: 't', fetchImpl: async (u, i) => { body = JSON.parse(i.body); return { ok: true, json: async () => ({}) }; } });
  await tg.send('1', 'x', []);
  assert.equal(body.reply_markup, undefined);
});
