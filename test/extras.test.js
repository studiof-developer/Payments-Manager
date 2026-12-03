import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { member, start } from './client.js';
import { mk } from './helpers.js';

const url = (mime, bytes) => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
const PDF = url('application/pdf', '%PDF-1.4 recibo');

test('comprobante: se adjunta al pagar, se descarga como archivo y exige sesión', async () => {
  const app = await start();
  const id = mk(app.db);
  const r = await app.admin('POST', `/api/subs/${id}/pay`, { paidBy: 'L', receipt: { name: 'factura ñ.pdf', data: PDF } });
  assert.equal(r.status, 200);
  assert.equal((await app.admin('GET', '/api/state')).body.payments[0].receipt_name, 'factura ñ.pdf');
  const file = await app.admin('GET', `/api/payments/${r.body.paymentId}/receipt`);
  assert.equal(file.headers.get('content-type'), 'application/pdf');
  assert.match(file.headers.get('content-disposition'), /^attachment/);
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(file.body.toString().startsWith('%PDF'));
  assert.equal((await app.client().call('GET', `/api/payments/${r.body.paymentId}/receipt`)).status, 401);
});

test('un comprobante falso o enorme se rechaza sin registrar el pago', async () => {
  const app = await start();
  const id = mk(app.db);
  const bad = [url('application/pdf', '<script>x</script>'), url('text/html', '<p>'), url('image/png', 'no'),
    url('application/pdf', `%PDF${'a'.repeat(3 * 1024 * 1024)}`)];
  for (const data of bad) assert.equal((await app.admin('POST', `/api/subs/${id}/pay`, { paidBy: 'L', receipt: { name: 'x', data } })).status, 400);
  assert.equal(app.db.prepare('SELECT count(*) c FROM payment').get().c, 0);
});

test('corregir un pago cambia sus datos sin mover la próxima fecha', async () => {
  const app = await start();
  const id = mk(app.db);
  const { paymentId } = (await app.admin('POST', `/api/subs/${id}/pay`, { paidBy: 'L' })).body;
  const fix = { paidBy: 'Ana', amount: 60000, paidOn: '2026-12-15', paidTime: '10:00', notifiedBy: 'Eva', method: 'PSE', note: 'corregido' };
  assert.equal((await app.admin('PUT', `/api/payments/${paymentId}`, fix)).status, 200);
  const p = app.db.prepare('SELECT * FROM payment').get();
  assert.deepEqual([p.paid_by, p.amount, p.paid_on, p.method], ['Ana', 60000, '2026-12-15', 'PSE']);
  assert.equal(app.db.prepare('SELECT next_due FROM subscription').get().next_due, '2027-01-21');
  assert.equal((await app.admin('PUT', `/api/payments/${paymentId}`, { ...fix, amount: 0 })).status, 400);
});

test('exportar a Excel trae membresías y pagos, y lo puede hacer "solo lectura"', async () => {
  const app = await start();
  const id = mk(app.db, { name: '=1+1' });
  await app.admin('POST', `/api/subs/${id}/pay`, { paidBy: 'L' });
  const eva = await member(app, { name: 'Eva', email: 'eva@ejemplo.co', role: 'lectura' });
  const r = await eva.call('GET', '/api/export.xlsx');
  assert.equal(r.status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(r.body);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Membresías', 'Pagos']);
  assert.equal(wb.getWorksheet('Membresías').getRow(2).getCell(1).value, '=1+1'); // texto, no fórmula
  assert.equal(wb.getWorksheet('Pagos').rowCount, 2);
});
