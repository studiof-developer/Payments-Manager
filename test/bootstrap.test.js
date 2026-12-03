import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { bootstrap } from '../src/bootstrap.js';

test('el admin de Telegram reutiliza a la persona ya migrada con su nombre', async () => {
  const db = openDb(':memory:');
  db.prepare(`INSERT INTO recipient (name, role) VALUES ('Laura Díaz', 'responsable')`).run();
  await bootstrap(db, { adminChatId: 123, adminName: 'laura díaz' }, '2026-12-03');
  await bootstrap(db, { adminChatId: 123, adminName: 'laura díaz' }, '2026-12-03');
  const rows = db.prepare('SELECT name, role, is_admin, telegram_chat_id FROM recipient').all();
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ name: 'Laura Díaz', role: 'admin', is_admin: 1, telegram_chat_id: '123' }]);
});
