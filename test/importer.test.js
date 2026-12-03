import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { parseFecha, importXlsx } from '../src/importer.js';

const FIXTURE = new URL('./fixtures/informe.xlsx', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');
const nulls = { due_day: null, due_month: null, ref_day: null };

test('parseFecha', () => {
  assert.deepEqual(parseFecha(9, 'mensual'), { ...nulls, due_day: 9 });
  assert.deepEqual(parseFecha('16 julio', 'anual'), { ...nulls, due_day: 16, due_month: 7 });
  assert.deepEqual(parseFecha('Umbral o 23', 'variable'), { ...nulls, ref_day: 23 });
  assert.deepEqual(parseFecha(11, 'variable'), { ...nulls, ref_day: 11 });
  assert.deepEqual(parseFecha('Al alcanzar USD 35', 'variable'), nulls);
  assert.deepEqual(parseFecha('Umbral', 'variable'), nulls);
});

test('importa las 19 filas del informe, una sola vez', async () => {
  const db = openDb(':memory:');
  assert.equal(await importXlsx(db, FIXTURE, '2026-12-01'), 19);
  assert.equal(await importXlsx(db, FIXTURE, '2026-12-01'), 0);
  const count = (w) => db.prepare(`SELECT count(*) c FROM subscription WHERE ${w}`).get().c;
  assert.equal(count('1=1'), 19);
  assert.equal(count(`kind='fijo'`), 12);
  assert.equal(count(`kind='variable'`), 7);
});

test('datos y próximos vencimientos', async () => {
  const db = openDb(':memory:');
  await importXlsx(db, FIXTURE, '2026-12-01');
  const get = (name) => db.prepare(`SELECT * FROM subscription WHERE name LIKE ?`).get(name);
  assert.equal(get('CapCut').last4, null);
  assert.equal(get('Artlist').last4, '1111');
  assert.equal(get('Artlist').est_amount, 99.99);
  assert.equal(get('Artlist').owner, 'Laura Díaz');
  assert.equal(get('Artlist').next_due, '2026-12-09');
  assert.equal(get('Shopify Grow').next_due, '2027-01-11');
  assert.equal(get('Meta Ads%Sur').next_due, '2026-12-02');
  assert.equal(get('Meta Ads%Sur').kind, 'variable');
  assert.equal(get('Claude').next_due, null);
  assert.equal(get('Shopify%cargos%').ref_day, 11);
});
