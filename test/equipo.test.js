import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.js';
import { member, start } from './client.js';
import { mk } from './helpers.js';

const ANA = { name: 'Ana', email: 'ana@ejemplo.co', role: 'responsable', area: 'Diseño gráfico' };

test('una base anterior crea una persona por cada responsable, sin duplicar ni borrar', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'eq-')), 'app.db');
  let db = openDb(path);
  mk(db, { name: 'Canva', owner: 'Marta' });
  mk(db, { name: 'CapCut', owner: 'marta ' });
  db.exec('DROP TABLE catalog; ALTER TABLE recipient DROP COLUMN role');
  db.close();
  db = openDb(path);
  assert.deepEqual(db.prepare('SELECT name, role, area FROM recipient').all().map((r) => ({ ...r })),
    [{ name: 'Marta', role: 'responsable', area: 'Diseño gráfico' }]);
  assert.deepEqual(db.prepare(`SELECT name FROM catalog WHERE kind = 'area'`).all().map((r) => r.name), ['Diseño gráfico']);
  db.close();
  openDb(path).close();
  const raw = new DatabaseSync(path);
  assert.equal(raw.prepare('SELECT count(*) c FROM recipient').get().c, 1);
  raw.close();
});

test('invitación de un solo uso y luego ingreso con correo y contraseña', async () => {
  const app = await start();
  const ana = await member(app, ANA);
  assert.equal((await ana.call('GET', '/api/state')).body.me.name, 'Ana');
  const again = await app.client().call('POST', '/api/invite', { token: ana.token, password: 'otra-clave-larga' });
  assert.equal(again.status, 400);
  const c = app.client();
  assert.equal((await c.call('POST', '/api/login', { user: 'ANA@ejemplo.co', password: 'mala' })).status, 401);
  assert.equal((await c.call('POST', '/api/login', { user: 'ANA@ejemplo.co', password: 'clave-segura' })).status, 200);
});

test('invitación: contraseña corta y enlace vencido se rechazan', async () => {
  let now = new Date('2026-12-16T15:00:00Z');
  const app = await start({ now: () => now });
  const { id } = (await app.admin('POST', '/api/people', ANA)).body;
  const { token } = (await app.admin('POST', `/api/people/${id}/invite`, {})).body;
  assert.equal((await app.client().call('POST', '/api/invite', { token, password: 'corta' })).status, 400);
  now = new Date('2026-12-30T15:00:00Z');
  assert.equal((await app.client().call('POST', '/api/invite', { token, password: 'clave-segura' })).status, 400);
});

test('cada rol hace solo lo que le toca', async () => {
  const app = await start();
  const mine = mk(app.db, { name: 'Canva', owner: 'Ana' });
  const other = mk(app.db, { name: 'IONOS', owner: 'Otro' });
  const ana = await member(app, ANA);
  const eva = await member(app, { name: 'Eva', email: 'eva@ejemplo.co', role: 'lectura' });
  assert.equal((await ana.call('POST', `/api/subs/${mine}/pay`, { paidBy: 'Ana' })).status, 200);
  assert.equal((await ana.call('POST', `/api/subs/${other}/pay`, { paidBy: 'Ana' })).status, 403);
  assert.equal((await eva.call('POST', `/api/subs/${mine}/pay`, { paidBy: 'Eva' })).status, 403);
  for (const c of [ana, eva]) {
    for (const [m, p] of [['POST', '/api/people'], ['POST', '/api/rules'], ['PUT', '/api/settings'], ['PUT', '/api/bot'], ['POST', '/api/catalog'], ['POST', '/api/subs']]) {
      assert.equal((await c.call(m, p, {})).status, 403, `${m} ${p}`);
    }
    assert.equal((await c.call('GET', '/api/audit')).status, 403);
  }
});

test('un responsable edita lo suyo pero no puede cambiar de dueño', async () => {
  const app = await start();
  const id = mk(app.db, { owner: 'Ana' });
  const ana = await member(app, ANA);
  const body = { area: 'Diseño gráfico', name: 'Canva', kind: 'fijo', frequency: 'mensual', due_day: 21, est_amount: 1, currency: 'COP', owner: 'Otro' };
  assert.equal((await ana.call('PUT', `/api/subs/${id}`, body)).status, 200);
  assert.equal(app.db.prepare('SELECT owner FROM subscription').get().owner, 'Ana');
});

test('el estado no expone hashes y a los no administradores tampoco datos de contacto', async () => {
  const app = await start();
  const ana = await member(app, ANA);
  const all = JSON.stringify((await app.admin('GET', '/api/state')).body);
  assert.ok(!/pass_hash|invite_hash|link_hash|bot_token|scrypt/.test(all));
  assert.ok(!JSON.stringify((await ana.call('GET', '/api/state')).body).includes('ana@ejemplo.co'));
});

test('desactivar reasigna sus membresías y cierra su sesión; reactivar la devuelve', async () => {
  const app = await start();
  mk(app.db, { owner: 'Ana' });
  const ana = await member(app, ANA);
  assert.equal((await app.admin('POST', `/api/people/${ana.id}/active`, { active: false })).status, 400);
  assert.equal((await app.admin('POST', `/api/people/${ana.id}/active`, { active: false, reassignTo: 'Laura' })).status, 200);
  assert.equal(app.db.prepare('SELECT owner FROM subscription').get().owner, 'Laura');
  assert.equal((await ana.call('GET', '/api/state')).status, 401);
  await app.admin('POST', `/api/people/${ana.id}/active`, { active: true });
  assert.equal((await app.client().call('POST', '/api/login', { user: ANA.email, password: 'clave-segura' })).status, 200);
});

test('renombrar una persona o un área actualiza las membresías; un área usada no se borra', async () => {
  const app = await start();
  mk(app.db, { owner: 'Ana' });
  const { id } = (await app.admin('POST', '/api/people', ANA)).body;
  await app.admin('PUT', `/api/people/${id}`, { ...ANA, name: 'Ana María' });
  assert.equal(app.db.prepare('SELECT owner FROM subscription').get().owner, 'Ana María');
  const area = (await app.admin('POST', '/api/catalog', { kind: 'area', name: 'Viejo' })).body.id;
  app.db.exec(`UPDATE subscription SET area = 'Viejo'`);
  assert.equal((await app.admin('DELETE', `/api/catalog/${area}`, {})).status, 400);
  assert.equal((await app.admin('PUT', `/api/catalog/${area}`, { name: 'Nuevo' })).status, 200);
  assert.equal(app.db.prepare('SELECT area FROM subscription').get().area, 'Nuevo');
});

test('la auditoría dice quién hizo qué', async () => {
  const app = await start();
  const id = mk(app.db, { owner: 'Ana' });
  const ana = await member(app, ANA);
  await ana.call('POST', `/api/subs/${id}/pay`, { paidBy: 'Ana' });
  const { body } = await app.admin('GET', '/api/audit');
  assert.ok(body.some((a) => a.who === 'Ana' && a.action === 'Pago registrado' && a.detail.includes('Canva')));
});
