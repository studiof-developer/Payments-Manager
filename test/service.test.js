import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { markPaid, registerCharge, listByState, totalsByCurrency, monthlyCommitment } from '../src/service.js';

import { mk } from './helpers.js';
const sub = (db, id) => db.prepare('SELECT * FROM subscription WHERE id=?').get(id);
const payments = (db, id) => db.prepare('SELECT * FROM payment WHERE subscription_id=?').all(id);

test('markPaid registra el ciclo y avanza next_due', () => {
  const db = openDb(':memory:');
  const id = mk(db);
  const r = markPaid(db, id, { paidBy: 'Laura', paidOn: '2026-12-18' });
  assert.equal(r.nextDue, '2027-01-21');
  assert.equal(sub(db, id).next_due, '2027-01-21');
  const [p] = payments(db, id);
  assert.equal(p.cycle_date, '2026-12-21');
  assert.equal(p.amount, 54000);
  assert.equal(p.paid_by, 'Laura');
});

test('markPaid dos veces con el mismo ciclo: un solo pago y next_due no se mueve', () => {
  const db = openDb(':memory:');
  const id = mk(db);
  markPaid(db, id, { paidBy: 'Laura', paidOn: '2026-12-18', cycleDate: '2026-12-21' });
  const r = markPaid(db, id, { paidBy: 'Laura', paidOn: '2026-12-18', cycleDate: '2026-12-21' });
  assert.equal(r.already, true);
  assert.equal(payments(db, id).length, 1);
  assert.equal(sub(db, id).next_due, '2027-01-21');
});

test('markPaid usa el valor indicado y rechaza valores inválidos', () => {
  const db = openDb(':memory:');
  const id = mk(db);
  assert.throws(() => markPaid(db, id, { paidBy: 'L', paidOn: '2026-12-18', amount: -5 }));
  assert.throws(() => markPaid(db, id, { paidBy: '', paidOn: '2026-12-18' }));
  markPaid(db, id, { paidBy: 'L', paidOn: '2026-12-18', amount: 60000 });
  assert.equal(payments(db, id)[0].amount, 60000);
});

test('registerCharge guarda el cobro y avanza solo si hay ref_day', () => {
  const db = openDb(':memory:');
  const conRef = mk(db, { name: 'Meta', kind: 'variable', frequency: 'variable', due_day: null, ref_day: 12, next_due: '2026-12-12', est_amount: 1000000 });
  const sinRef = mk(db, { name: 'Claude', kind: 'variable', frequency: 'variable', due_day: null, ref_day: null, next_due: null, currency: 'USD', est_amount: 80 });
  registerCharge(db, conRef, { paidBy: 'Marta', amount: 950000, paidOn: '2026-12-11' });
  registerCharge(db, sinRef, { paidBy: 'Laura', amount: 80, paidOn: '2026-12-05' });
  assert.equal(sub(db, conRef).next_due, '2027-01-12');
  assert.equal(sub(db, sinRef).next_due, null);
  const [p] = payments(db, sinRef);
  assert.equal(p.cycle_date, null);
  assert.equal(p.paid_by, 'Laura');
  assert.equal(p.amount, 80);
  assert.throws(() => registerCharge(db, sinRef, { paidBy: 'Laura', amount: 'abc', paidOn: '2026-12-05' }));
});

test('listByState clasifica por fecha', () => {
  const db = openDb(':memory:');
  mk(db, { name: 'A', next_due: '2026-12-21' });
  mk(db, { name: 'B', next_due: '2026-12-10' });
  mk(db, { name: 'C', next_due: '2027-02-01' });
  mk(db, { name: 'V', kind: 'variable', frequency: 'variable', next_due: null });
  const r = listByState(db, '2026-12-17');
  assert.deepEqual(r.por_pagar.map((s) => s.name), ['A']);
  assert.deepEqual(r.vencida.map((s) => s.name), ['B']);
  assert.deepEqual(r.proxima.map((s) => s.name), ['C']);
  const antes = listByState(db, '2026-12-10');
  assert.deepEqual(antes.por_pagar.map((s) => s.name), ['B']);
  assert.deepEqual(antes.proxima.map((s) => s.name), ['A', 'C']);
});

test('totalsByCurrency suma por moneda y mes', () => {
  const db = openDb(':memory:');
  const a = mk(db, { name: 'A' });
  const b = mk(db, { name: 'B', currency: 'USD', next_due: '2026-12-09' });
  markPaid(db, a, { paidBy: 'L', paidOn: '2026-12-01', amount: 1000 });
  registerCharge(db, b, { paidBy: 'L', paidOn: '2026-12-02', amount: 20 });
  registerCharge(db, b, { paidBy: 'L', paidOn: '2026-12-03', amount: 5 });
  registerCharge(db, b, { paidBy: 'L', paidOn: '2026-11-03', amount: 99 });
  assert.deepEqual(totalsByCurrency(db, '2026-12'), { USD: 25, COP: 1000 });
  assert.deepEqual(totalsByCurrency(db, '2027-01'), { USD: 0, COP: 0 });
});

test('monthlyCommitment suma fijos activos por mes (anual/12) y por área, sin variables', () => {
  const db = openDb(':memory:');
  mk(db, { name: 'Canva' });
  mk(db, { name: 'IONOS', area: 'Programación', currency: 'USD', est_amount: 125 });
  mk(db, { name: 'Shopify Grow', area: 'Tráfico pago', currency: 'USD', est_amount: 588, frequency: 'anual' });
  mk(db, { name: 'Claude', area: 'Programación', currency: 'USD', est_amount: 80, kind: 'variable', frequency: 'variable' });
  mk(db, { name: 'Vieja', currency: 'COP', est_amount: 999, active: 0 });
  const r = monthlyCommitment(db);
  assert.deepEqual(r.totals, { USD: 174, COP: 54000 });
  assert.deepEqual(r.byArea.filter((x) => x.currency === 'USD').map((x) => [x.area, x.amount]), [['Programación', 125], ['Tráfico pago', 49]]);
  assert.deepEqual(r.byArea.filter((x) => x.currency === 'COP').map((x) => [x.area, x.amount]), [['Diseño gráfico', 54000]]);
});
