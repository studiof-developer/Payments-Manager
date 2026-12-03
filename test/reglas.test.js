import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { formatMessage, pendingAlerts } from '../src/alerts.js';
import { handleUpdate, runDaily } from '../src/telegram.js';
import { member, start } from './client.js';
import { mk, rcpt, rules } from './helpers.js';

const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T13:00:00Z'); // 08:00 Bogotá
const spy = () => { const sent = []; return { sent, send: async (chat, text) => sent.push({ chat, text }), answerCallback: async () => {} }; };
const names = (list) => list.map((a) => a.recipient.name).sort();

test('una base nueva trae las reglas de siempre: 5 y 1 día antes y cada día de atraso', () => {
  const db = openDb(':memory:');
  assert.deepEqual(db.prepare('SELECT kind, days, hour, audience FROM rule ORDER BY id').all().map((r) => Object.values(r)),
    [['antes', 5, 8, 'admin'], ['antes', 1, 8, 'admin'], ['vencida', 1, 8, 'admin']]);
});

test('la regla decide a quién: responsable, área o todos; y filtra por área y monto', () => {
  const db = openDb(':memory:');
  rcpt(db);
  rcpt(db, { name: 'Ana', telegram_chat_id: '2', area: 'Otra', is_admin: 0 });
  rcpt(db, { name: 'Eva', telegram_chat_id: '3', area: 'Diseño gráfico', is_admin: 0 });
  mk(db, { owner: 'Ana' });
  rules(db, { audience: 'responsable' });
  assert.deepEqual(names(pendingAlerts(db, TODAY)), ['Ana', 'Laura Díaz']);
  rules(db, { audience: 'area' });
  assert.deepEqual(names(pendingAlerts(db, TODAY)), ['Eva', 'Laura Díaz']);
  rules(db, { audience: 'todos' });
  assert.equal(pendingAlerts(db, TODAY).length, 3);
  rules(db, { audience: 'todos', area: 'Otra' });
  assert.equal(pendingAlerts(db, TODAY).length, 0);
  rules(db, { min_amount: 100000, currency: 'COP' });
  assert.equal(pendingAlerts(db, TODAY).length, 0);
});

test('hora de la regla, atraso cada N días, regla apagada y persona inactiva', () => {
  const db = openDb(':memory:');
  const admin = rcpt(db);
  mk(db);
  rules(db, { hour: 10 });
  assert.equal(pendingAlerts(db, TODAY, 9).length, 0);
  assert.equal(pendingAlerts(db, TODAY, 10).length, 1);
  rules(db, { kind: 'vencida', days: 3 });
  assert.deepEqual(['22', '23', '24', '25'].map((d) => pendingAlerts(db, `2026-12-${d}`).length), [1, 0, 0, 1]);
  rules(db, { active: 0 });
  assert.equal(pendingAlerts(db, TODAY).length, 0);
  rules(db, {});
  db.prepare('UPDATE recipient SET active = 0 WHERE id = ?').run(admin);
  assert.equal(pendingAlerts(db, TODAY).length, 0);
});

test('plantilla propia: reemplaza variables y escapa HTML', () => {
  const db = openDb(':memory:');
  rcpt(db);
  mk(db, { name: 'A<b>' });
  db.prepare(`INSERT INTO settings VALUES ('template', '{herramienta} {cuando} <i> {valor} {responsable} {nada}')`).run();
  assert.equal(formatMessage(pendingAlerts(db, TODAY)[0]).text, 'A&lt;b&gt; en 5 días &lt;i&gt; COP 54.000 Laura Díaz {nada}');
});

test('en horario de silencio no sale nada', async () => {
  const db = openDb(':memory:');
  rcpt(db);
  mk(db);
  db.prepare(`INSERT INTO settings VALUES ('quiet', '7-9')`).run();
  assert.equal(await runDaily(db, spy(), NOW), 0);
  db.prepare(`UPDATE settings SET value = '20-7' WHERE key = 'quiet'`).run();
  assert.equal(await runDaily(db, spy(), NOW), 1);
});

test('resumen semanal: sale el día elegido, una sola vez', async () => {
  const db = openDb(':memory:');
  rcpt(db);
  mk(db);
  rules(db, { kind: 'semanal', weekday: 3 }); // 2026-12-16 es miércoles
  const tg = spy();
  assert.equal(await runDaily(db, tg, NOW), 1);
  assert.equal(await runDaily(db, tg, NOW), 0);
  assert.match(tg.sent[0].text, /Resumen[\s\S]*Canva/);
  assert.equal(await runDaily(db, tg, new Date('2026-12-17T13:00:00Z')), 0);
});

test('el enlace de Telegram conecta a la persona una sola vez', async () => {
  const app = await start();
  const { id } = (await app.admin('POST', '/api/people', { name: 'Ana', role: 'responsable' })).body;
  const { code } = (await app.admin('POST', `/api/people/${id}/telegram`, {})).body;
  const tg = spy();
  const msg = (chat) => ({ message: { chat: { id: chat, type: 'private' }, from: { id: chat }, text: `/start ${code}` } });
  const now = new Date('2026-12-16T15:05:00Z');
  await handleUpdate(app.db, tg, msg(555), now);
  await handleUpdate(app.db, tg, msg(777), now);
  assert.equal(app.db.prepare('SELECT telegram_chat_id FROM recipient WHERE id = ?').get(id).telegram_chat_id, '555');
  assert.equal(tg.sent.length, 1);
});

test('reglas por la API: crear, apagar, borrar y validar', async () => {
  const app = await start();
  const ok = { name: 'Tres días', kind: 'antes', days: 3, hour: 9, audience: 'responsable' };
  const { id } = (await app.admin('POST', '/api/rules', ok)).body;
  assert.equal((await app.admin('PUT', `/api/rules/${id}`, { ...ok, active: false })).status, 200);
  assert.equal(app.db.prepare('SELECT active FROM rule WHERE id = ?').get(id).active, 0);
  for (const bad of [{ kind: 'otra' }, { hour: 30 }, { days: 0 }, { audience: 'nadie' }, { name: '' }]) {
    assert.equal((await app.admin('POST', '/api/rules', { ...ok, ...bad })).status, 400, Object.keys(bad)[0]);
  }
  assert.equal((await app.admin('DELETE', `/api/rules/${id}`, {})).status, 200);
});

test('token del bot: se guarda cifrado y nunca vuelve; la prueba usa el chat de la persona', async () => {
  const tg = spy();
  const app = await start({ telegram: tg });
  const token = '123456:ABCdefGhIJKlmnoPQRstuVWxyz012345678';
  assert.equal((await app.admin('PUT', '/api/bot', { token: 'no-es-token' })).status, 400);
  assert.equal((await app.admin('PUT', '/api/bot', { token })).status, 200);
  assert.ok(!app.db.prepare(`SELECT value FROM settings WHERE key = 'bot_token'`).get().value.includes('ABCdef'));
  assert.ok(!JSON.stringify((await app.admin('GET', '/api/state')).body).includes('ABCdef'));
  const ana = await member(app, { name: 'Ana', email: 'a@ejemplo.co', role: 'lectura' });
  assert.equal((await app.admin('POST', `/api/people/${ana.id}/test`, {})).status, 400);
  app.db.prepare(`UPDATE recipient SET telegram_chat_id = '9' WHERE id = ?`).run(ana.id);
  assert.equal((await app.admin('POST', `/api/people/${ana.id}/test`, {})).status, 200);
  assert.equal(tg.sent[0].chat, '9');
});
