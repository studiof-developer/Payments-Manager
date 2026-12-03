import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createTelegram, handleUpdate, runDaily } from '../src/telegram.js';
import { shouldRun } from '../src/scheduler.js';
import { mk, rcpt } from './helpers.js';

const fakeFetch = (status = 200) => {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { ok: status < 400, status, json: async () => ({ ok: status < 400, result: [] }) };
  };
  f.calls = calls;
  return f;
};
const setup = () => { const db = openDb(':memory:'); rcpt(db); const id = mk(db); return { db, id }; };
const payments = (db) => db.prepare('SELECT * FROM payment').all();
const cb = (fromId, subId) => ({ update_id: 1, callback_query: { id: 'q1', from: { id: fromId }, data: `paid:${subId}:2026-12-21` } });
const spyTg = () => { const answers = []; return { answers, answerCallback: async (id, text) => answers.push(text) }; };

test('send arma la petición de Telegram con HTML y botón', async () => {
  const f = fakeFetch();
  await createTelegram({ token: 'TKN', fetchImpl: f }).send('111', '<b>hola</b>', [{ label: 'Marcar pagado', data: 'paid:1:2026-12-21' }]);
  const [c] = f.calls;
  assert.equal(c.url, 'https://api.telegram.org/botTKN/sendMessage');
  assert.equal(c.body.chat_id, '111');
  assert.equal(c.body.parse_mode, 'HTML');
  assert.deepEqual(c.body.reply_markup.inline_keyboard, [[{ text: 'Marcar pagado', callback_data: 'paid:1:2026-12-21' }]]);
});

test('un chat no registrado se ignora sin tocar datos', async () => {
  const { db, id } = setup();
  const tg = spyTg();
  await handleUpdate(db, tg, cb(999, id));
  assert.equal(payments(db).length, 0);
  assert.deepEqual(tg.answers, []);
});

test('el botón paga una vez; repetido responde que ya estaba pagado', async () => {
  const { db, id } = setup();
  const tg = spyTg();
  await handleUpdate(db, tg, cb(111, id));
  await handleUpdate(db, tg, cb(111, id));
  assert.equal(payments(db).length, 1);
  assert.equal(payments(db)[0].paid_by, 'Laura Díaz');
  assert.deepEqual(tg.answers, ['Pagado ✅', 'Ya estaba pagado']);
});

test('datos de botón inválidos no rompen ni pagan', async () => {
  const { db } = setup();
  const tg = spyTg();
  await handleUpdate(db, tg, { update_id: 2, callback_query: { id: 'q', from: { id: 111 }, data: 'paid:x:y' } });
  await handleUpdate(db, tg, { update_id: 3, message: { chat: { id: 111 }, text: 'hola' } });
  assert.equal(payments(db).length, 0);
});

const NOW = new Date('2026-12-16T13:00:00Z'); // 08:00 Bogotá

test('runDaily no repite avisos el mismo día', async () => {
  const { db } = setup();
  const f = fakeFetch();
  const tg = createTelegram({ token: 'T', fetchImpl: f });
  assert.equal(await runDaily(db, tg, NOW), 1);
  assert.equal(await runDaily(db, tg, NOW), 0);
  assert.equal(f.calls.length, 1);
});

test('si Telegram falla, se registra ok=0, no lanza y se reintenta', async () => {
  const { db } = setup();
  assert.equal(await runDaily(db, createTelegram({ token: 'T', fetchImpl: fakeFetch(500) }), NOW), 0);
  assert.equal(db.prepare('SELECT ok FROM notification_log').get().ok, 0);
  assert.equal(await runDaily(db, createTelegram({ token: 'T', fetchImpl: fakeFetch() }), NOW), 1);
  assert.equal(db.prepare('SELECT ok FROM notification_log').get().ok, 1);
});

test('shouldRun: desde las 08:00 de Bogotá, reintentando cada 10 minutos', () => {
  const at = (hhmm) => new Date(`2026-12-16T${hhmm}:00Z`); // 13:00Z = 08:00 Bogotá
  assert.equal(shouldRun(at('12:59'), null), false);
  assert.equal(shouldRun(at('13:00'), null), true);
  assert.equal(shouldRun(at('13:05'), at('13:00')), false);
  assert.equal(shouldRun(at('13:10'), at('13:00')), true);
  assert.equal(shouldRun(at('13:00'), new Date('2026-12-15T23:00:00Z')), true);
});
