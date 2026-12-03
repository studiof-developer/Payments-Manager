import test from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap } from '../src/bootstrap.js';
import { requireSecrets } from '../src/config.js';
import { member, start } from './client.js';

// clave inicial del usuario de prueba
const INITIAL = '123456';

test('admin entra con la clave inicial y no puede hacer nada hasta cambiarla', async () => {
  const app = await start({ adminPassword: undefined });
  await bootstrap(app.db, {}, '2026-12-16');
  const c = app.client();
  assert.equal((await c.call('POST', '/api/login', { user: 'Admin', password: INITIAL })).status, 200);
  assert.equal((await c.call('GET', '/api/state')).body.mustChange, true);
  assert.equal((await c.call('GET', '/api/audit')).status, 403);
  assert.equal((await c.call('GET', '/api/export.xlsx')).status, 403);
  assert.equal((await c.call('POST', '/api/people', { name: 'X', role: 'admin' })).status, 403);
  assert.equal((await c.call('POST', '/api/password', { password: 'corta' })).status, 400);
  assert.equal((await c.call('POST', '/api/password', { password: 'nueva-clave-1' })).status, 200);
  const state = (await c.call('GET', '/api/state')).body;
  assert.equal(state.mustChange, undefined);
  assert.equal(state.me.role, 'admin');
  assert.equal((await c.call('POST', '/api/password', { password: 'otra-clave-2' })).status, 403);
  assert.equal((await app.client().call('POST', '/api/login', { user: 'admin', password: INITIAL })).status, 401);
  assert.equal((await app.client().call('POST', '/api/login', { user: 'admin', password: 'nueva-clave-1' })).status, 200);
  // reiniciar no devuelve la clave inicial
  assert.equal((await bootstrap(app.db, {}, '2026-12-16')).defaultAdmin, false);
});

test('no se acepta la misma clave como nueva', async () => {
  const app = await start();
  app.db.prepare('UPDATE recipient SET must_change = 1').run();
  await bootstrap(app.db, {}, '2026-12-16');
  app.db.prepare(`UPDATE recipient SET pass_hash = (SELECT pass_hash FROM recipient WHERE username = 'admin')`).run();
  const c = app.client();
  await c.call('POST', '/api/login', { user: 'admin', password: INITIAL });
  assert.equal((await c.call('POST', '/api/password', { password: INITIAL })).status, 400);
});

test('sin ADMIN_PASSWORD no existe la entrada sin usuario', async () => {
  const app = await start({ adminPassword: undefined });
  for (const password of ['', undefined, 'undefined']) {
    assert.equal((await app.client().call('POST', '/api/login', { password })).status, 401);
  }
  assert.doesNotThrow(() => requireSecrets({ sessionSecret: 's' }));
});

test('una persona puede tener usuario sin correo y entrar con él', async () => {
  const app = await start();
  const ana = await member(app, { name: 'Ana', username: 'ana.r', role: 'lectura' });
  assert.equal((await app.client().call('POST', '/api/login', { user: 'ANA.R', password: 'clave-segura' })).status, 200);
  assert.equal((await app.admin('POST', '/api/people', { name: 'Otra', username: 'Ana.R', role: 'lectura' })).status, 400);
  assert.equal((await app.admin('POST', '/api/people', { name: 'Mala', username: 'a b', role: 'lectura' })).status, 400);
  assert.ok(ana.id);
});
