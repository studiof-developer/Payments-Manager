import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/server.js';
import { mk, rcpt } from './helpers.js';

const servers = [];
after(() => servers.forEach((s) => s.close()));

async function start() {
  const db = openDb(':memory:');
  rcpt(db);
  const app = createApp(db, { adminPassword: 'pw', sessionSecret: 's3cret', now: () => new Date('2026-12-16T15:00:00Z') });
  const server = app.listen(0);
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie;
  const call = async (method, path, body) => {
    const r = await fetch(base + path, {
      method, redirect: 'manual',
      headers: { ...(cookie && { cookie }), ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) };
  };
  const login = async () => {
    const r = await call('POST', '/api/login', { password: 'pw' });
    cookie = r.headers.get('set-cookie').split(';')[0];
  };
  return { db, base, call, login, getCookie: () => cookie };
}
const payments = (db) => db.prepare('SELECT * FROM payment').all();
const NEW = { area: 'Programación', name: 'Nueva', kind: 'fijo', frequency: 'mensual', due_day: 5, est_amount: 10, currency: 'USD', owner: 'Laura' };
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

test('sin sesión la API responde 401; /health es público', async () => {
  const { base, call } = await start();
  assert.equal((await call('GET', '/api/state')).status, 401);
  assert.equal((await call('POST', '/api/subs', NEW)).status, 401);
  assert.equal((await fetch(base + '/health')).status, 200);
});

test('login: clave errónea 401 y tras 5 fallos se bloquea', async () => {
  const { call } = await start();
  assert.equal((await call('POST', '/api/login', { password: 'mala' })).status, 401);
  for (let i = 0; i < 4; i++) await call('POST', '/api/login', { password: 'x' });
  assert.equal((await call('POST', '/api/login', { password: 'pw' })).status, 429);
});

test('un formulario de otro sitio (no JSON) no puede escribir', async () => {
  const { db, base, login, getCookie } = await start();
  const id = mk(db);
  await login();
  const r = await fetch(`${base}/api/subs/${id}/pay`, {
    method: 'POST', headers: { cookie: getCookie(), 'content-type': 'application/x-www-form-urlencoded' }, body: 'paidBy=x',
  });
  assert.equal(r.status, 415);
  assert.equal(payments(db).length, 0);
});

test('el estado trae suscripciones con fecha sugerida y pagos con su nombre', async () => {
  const { db, call, login } = await start();
  const id = mk(db);
  await login();
  await call('POST', `/api/subs/${id}/pay`, { paidBy: 'Laura', cycleDate: '2026-12-21', paidTime: '09:15', notifiedBy: 'Aviso automático' });
  const { body } = await call('GET', '/api/state');
  assert.equal(body.today, '2026-12-16');
  assert.equal(body.subs[0].suggestNext, '2027-02-21');
  assert.equal(body.payments[0].name, 'Canva');
  assert.equal(body.payments[0].notified_by, 'Aviso automático');
});

test('pagar dos veces el mismo ciclo deja un solo pago', async () => {
  const { db, call, login } = await start();
  const id = mk(db);
  await login();
  const body = { paidBy: 'Laura', cycleDate: '2026-12-21' };
  assert.equal((await call('POST', `/api/subs/${id}/pay`, body)).status, 200);
  assert.equal((await call('POST', `/api/subs/${id}/pay`, body)).body.already, true);
  assert.equal(payments(db).length, 1);
});

test('pago: valor, fecha y hora inválidos devuelven 400 sin guardar', async () => {
  const { db, call, login } = await start();
  const id = mk(db, { name: 'Claude', kind: 'variable', frequency: 'variable', next_due: null, currency: 'USD' });
  await login();
  const bad = [{ amount: 'abc' }, { amount: -3 }, {}, { amount: 5, paidOn: '2026-12-17' }, { amount: 5, paidOn: '2026-02-30' },
    { amount: 5, paidTime: '25:00' }, { amount: 5, paidBy: ' ' }];
  for (const b of bad) assert.equal((await call('POST', `/api/subs/${id}/pay`, { paidBy: 'Laura', ...b })).status, 400, JSON.stringify(b));
  assert.equal(payments(db).length, 0);
  assert.equal((await call('POST', `/api/subs/${id}/pay`, { paidBy: 'Laura', amount: 80, note: 'recarga' })).status, 200);
  assert.equal(payments(db)[0].amount, 80);
});

test('crear, editar, archivar y restaurar una membresía', async () => {
  const { db, call, login } = await start();
  await login();
  const created = await call('POST', '/api/subs', { ...NEW, plan: 'Pro', domain: 'https://www.Hostinger.com/panel', color: '#5546D6', logo: PNG });
  assert.equal(created.status, 200);
  const get = () => db.prepare('SELECT * FROM subscription WHERE id = ?').get(created.body.id);
  assert.deepEqual([get().next_due, get().plan, get().domain, get().color, get().logo], ['2027-01-05', 'Pro', 'hostinger.com', '#5546d6', PNG]);
  assert.equal((await call('PUT', `/api/subs/${created.body.id}`, { ...NEW, due_day: 20 })).status, 200);
  assert.equal(get().next_due, '2026-12-20');
  await call('POST', `/api/subs/${created.body.id}/archive`, { archived: true });
  assert.equal(get().active, 0);
  await call('POST', `/api/subs/${created.body.id}/archive`, { archived: false });
  assert.equal(get().active, 1);
  const dup = await call('POST', '/api/subs', NEW);
  assert.match(dup.body.error, /Ya existe/);
});

test('datos inválidos de una membresía se rechazan', async () => {
  const { db, call, login } = await start();
  await login();
  const bad = [{ currency: 'EUR' }, { name: ' ' }, { due_day: 40 }, { color: 'red;}' }, { domain: 'no es dominio' }, { domain: '127.0.0.1' },
    { logo: 'data:image/svg+xml;base64,PHN2Zz4=' }, { logo: 'javascript:alert(1)' }, { logo: `data:image/png;base64,${'A'.repeat(420_000)}` },
    { last4: '1234567812345678' }];
  for (const b of bad) assert.equal((await call('POST', '/api/subs', { ...NEW, ...b })).status, 400, Object.keys(b)[0]);
  assert.equal(db.prepare('SELECT count(*) c FROM subscription').get().c, 0);
});

test('anular un pago desde la API', async () => {
  const { db, call, login } = await start();
  const id = mk(db);
  await login();
  const r = await call('POST', `/api/subs/${id}/pay`, { paidBy: 'L', amount: 60000 });
  assert.equal((await call('POST', `/api/payments/${r.body.paymentId}/void`, {})).status, 200);
  assert.ok(payments(db)[0].voided_at);
  assert.equal(db.prepare('SELECT next_due FROM subscription WHERE id = ?').get(id).next_due, '2026-12-21');
});

test('ajustes: mensaje y horario de silencio', async () => {
  const { db, call, login } = await start();
  await login();
  assert.equal((await call('PUT', '/api/settings', { template: '{herramienta}', quiet: '20-7' })).status, 200);
  assert.equal(db.prepare(`SELECT value FROM settings WHERE key='quiet'`).get().value, '20-7');
  assert.equal((await call('PUT', '/api/settings', { quiet: '99-1' })).status, 400);
});
