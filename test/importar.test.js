import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { member, start } from './client.js';

const url = (buffer) => `data:application/octet-stream;base64,${Buffer.from(buffer).toString('base64')}`;
const FIXTURE = url(readFileSync(new URL('./fixtures/informe.xlsx', import.meta.url)));
const HEAD = ['Área', 'Herramienta / cuenta', 'Uso', 'Frecuencia', 'Importe / umbral', 'Moneda', 'Fecha o condición', 'Tipo', 'Método de pago', 'Banco / emisor', 'Últimos 4 dígitos', 'Responsable'];

async function book(rows, head = HEAD) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Hoja');
  ws.addRow(head);
  rows.forEach((r) => ws.addRow(r));
  return url(await wb.xlsx.writeBuffer());
}
const row = (o = {}) => Object.values({ area: 'Diseño gráfico', name: 'Figma', use: 'Diseño', freq: 'Mensual', amount: 15, cur: 'usd', date: 5, type: 'Fijo', pay: 'Tarjeta débito', bank: 'Banco A', last4: 1111, owner: 'Marta Gil', ...o });
const count = (db, table) => db.prepare(`SELECT count(*) c FROM ${table}`).get().c;

test('la vista previa no guarda nada; importar crea membresías, áreas, formas de pago y personas una sola vez', async () => {
  const app = await start();
  const preview = (await app.admin('POST', '/api/import', { file: FIXTURE })).body;
  assert.equal(preview.nuevas.length, 19);
  assert.deepEqual(preview.errores, []);
  assert.deepEqual([count(app.db, 'subscription'), count(app.db, 'recipient'), count(app.db, 'catalog')], [0, 0, 0]);
  const done = (await app.admin('POST', '/api/import', { file: FIXTURE, preview: false })).body;
  assert.equal(done.nuevas.length, 19);
  assert.equal(done.areas.length, 3);
  assert.equal(done.personas.length, 3);
  assert.equal(count(app.db, 'subscription'), 19);
  assert.ok(app.db.prepare('SELECT count(*) c FROM subscription WHERE domain IS NOT NULL').get().c > 5);
  const again = (await app.admin('POST', '/api/import', { file: FIXTURE, preview: false })).body;
  assert.deepEqual([again.nuevas.length, again.repetidas, again.personas.length], [0, 19, 0]);
});

test('respeta lo que ya existe y explica las filas malas', async () => {
  const app = await start();
  await app.admin('POST', '/api/people', { name: 'Marta Gil', role: 'lectura' });
  await app.admin('POST', '/api/catalog', { kind: 'area', name: 'Diseño gráfico' });
  const file = await book([
    row({ area: 'DISEÑO GRÁFICO', owner: 'marta gil ' }),
    row({ name: 'figma' }),
    row({ name: 'Sin moneda', cur: 'EUR' }),
    row({ name: 'Tarjeta completa', last4: '4111111111111111' }),
    row({ name: 'Sin día', date: 'cuando sea' }),
    row({ name: 'Texto', amount: '$ 20' }),
    row({ name: 'Anual con fecha', freq: 'Anual', date: new Date(Date.UTC(2026, 6, 16)) }),
    row({ area: '', name: '' }),
  ]);
  const out = (await app.admin('POST', '/api/import', { file, preview: false })).body;
  assert.deepEqual(out.nuevas.map((s) => s.name), ['Figma', 'Anual con fecha']);
  assert.equal(out.repetidas, 1);
  assert.deepEqual(out.errores.map((e) => e.row), [4, 5, 6, 7]);
  assert.ok(!JSON.stringify(out).includes('4111111111111111'));
  assert.deepEqual([out.areas, out.personas], [[], []]);
  const s = app.db.prepare(`SELECT * FROM subscription WHERE name = 'Figma'`).get();
  assert.deepEqual([s.area, s.owner, s.currency, s.last4], ['Diseño gráfico', 'Marta Gil', 'USD', '1111']);
  const yearly = app.db.prepare(`SELECT due_day, due_month FROM subscription WHERE name = 'Anual con fecha'`).get();
  assert.deepEqual([yearly.due_day, yearly.due_month], [16, 7]);
});

test('solo el administrador, y solo archivos Excel con las columnas', async () => {
  const app = await start();
  const reader = await member(app, { name: 'Ana', username: 'ana', role: 'lectura' });
  assert.equal((await reader.call('POST', '/api/import', { file: FIXTURE })).status, 403);
  for (const file of [undefined, url('hola'), url('PK basura'), await book([row()], ['Nombre', 'Valor'])]) {
    assert.equal((await app.admin('POST', '/api/import', { file })).status, 400);
  }
  assert.equal(count(app.db, 'subscription'), 0);
});
