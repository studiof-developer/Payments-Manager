import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.js';
import { markPaid, registerCharge, suggestNext, voidPayment } from '../src/service.js';
import { mk } from './helpers.js';

const row = (db, table, id) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
const base = { paidBy: 'Pedro', paidOn: '2026-12-18' };

test('"Ya se pagó" guarda hora, quién notificó, método y la próxima fecha elegida', () => {
  const db = openDb(':memory:');
  const id = mk(db);
  const r = markPaid(db, id, { ...base, paidTime: '14:30', notifiedBy: 'Marta', method: 'Banco A', nextDate: '2027-01-25' });
  assert.equal(r.nextDue, '2027-01-25');
  const p = row(db, 'payment', r.payment.id);
  assert.deepEqual([p.paid_time, p.notified_by, p.method], ['14:30', 'Marta', 'Banco A']);
});

test('próxima fecha no posterior al ciclo pagado: se rechaza sin guardar', () => {
  const db = openDb(':memory:');
  const id = mk(db);
  for (const nextDate of ['2026-12-21', '2026-11-30', '2027-02-30', 'mañana']) {
    assert.throws(() => markPaid(db, id, { ...base, nextDate }), /Próxima fecha/);
  }
  assert.equal(db.prepare('SELECT count(*) c FROM payment').get().c, 0);
  assert.equal(row(db, 'subscription', id).next_due, '2026-12-21');
});

test('adelantar la fecha unos días no cobra dos veces el mismo mes', () => {
  const db = openDb(':memory:');
  const id = mk(db);
  markPaid(db, id, { ...base, nextDate: '2027-01-18' });
  assert.equal(markPaid(db, id, { ...base, paidOn: '2027-01-18' }).nextDue, '2027-02-21');
});

test('la fecha sugerida es la misma que aplica el pago', () => {
  const db = openDb(':memory:');
  const id = mk(db, { due_day: 31, next_due: '2027-01-31' });
  assert.equal(suggestNext(db, row(db, 'subscription', id), '2027-01-20'), '2027-02-28');
  assert.equal(markPaid(db, id, base).nextDue, '2027-02-28');
});

test('deshacer un cobro que puso fecha donde no había la deja sin fecha', () => {
  const db = openDb(':memory:');
  const id = mk(db, { name: 'Claude', kind: 'variable', frequency: 'variable', due_day: null, next_due: null });
  const p = registerCharge(db, id, { ...base, amount: 80, nextDate: '2027-01-10' });
  assert.equal(row(db, 'subscription', id).next_due, '2027-01-10');
  voidPayment(db, p.id);
  assert.equal(row(db, 'subscription', id).next_due, null);
});

test('un cobro variable no acepta una próxima fecha anterior a la pendiente', () => {
  const db = openDb(':memory:');
  const id = mk(db, { kind: 'variable', frequency: 'variable', due_day: null, ref_day: 23, next_due: '2026-12-23' });
  assert.throws(() => registerCharge(db, id, { ...base, amount: 5, nextDate: '2026-12-20' }), /Próxima fecha/);
});

test('una base de la versión anterior abre, conserva filas y recibe dominios una sola vez', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'v1-')), 'app.db');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE subscription (id INTEGER PRIMARY KEY, area TEXT NOT NULL, name TEXT NOT NULL, use TEXT,
    kind TEXT NOT NULL, frequency TEXT NOT NULL, due_day INTEGER, due_month INTEGER, ref_day INTEGER, est_amount REAL,
    currency TEXT NOT NULL, pay_method TEXT, bank TEXT, last4 TEXT, owner TEXT, next_due TEXT, active INTEGER NOT NULL DEFAULT 1, UNIQUE(area,name));
    INSERT INTO subscription (area,name,kind,frequency,currency) VALUES ('D','Canva','fijo','mensual','COP'), ('P','Interno','fijo','mensual','COP')`);
  old.close();
  let db = openDb(path);
  assert.deepEqual(db.prepare('SELECT name, domain FROM subscription ORDER BY id').all().map((r) => [r.name, r.domain]),
    [['Canva', 'canva.com'], ['Interno', null]]);
  db.exec('UPDATE subscription SET domain = NULL');
  db.close();
  db = openDb(path);
  assert.equal(db.prepare('SELECT count(domain) c FROM subscription').get().c, 0);
  db.close();
});
