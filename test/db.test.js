import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';

const sub = (db, extra = {}) =>
  db.prepare(`INSERT INTO subscription (area,name,kind,frequency,currency) VALUES ('A','N',?,?,'COP')`)
    .run(extra.kind ?? 'fijo', extra.frequency ?? 'mensual');

test('openDb crea las cinco tablas', () => {
  const db = openDb(':memory:');
  const names = db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all().map((r) => r.name);
  for (const t of ['subscription', 'payment', 'notification_log', 'recipient', 'settings']) {
    assert.ok(names.includes(t), `falta ${t}`);
  }
});

test('rechaza kind inválido', () => {
  const db = openDb(':memory:');
  assert.throws(() => sub(db, { kind: 'otro' }));
});

test('rechaza dos pagos del mismo ciclo', () => {
  const db = openDb(':memory:');
  const { lastInsertRowid: id } = sub(db);
  const pay = () =>
    db.prepare(`INSERT INTO payment (subscription_id,paid_on,cycle_date,amount,currency,paid_by) VALUES (?,?,?,?,?,?)`)
      .run(id, '2026-12-01', '2026-12-21', 100, 'COP', 'x');
  pay();
  assert.throws(pay);
});
