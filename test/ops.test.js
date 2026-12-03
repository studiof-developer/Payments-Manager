import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.js';
import { bootstrap } from '../src/bootstrap.js';
import { backupDb } from '../src/backup.js';
import { mk } from './helpers.js';

const FIXTURE = new URL('./fixtures/informe.xlsx', import.meta.url).pathname.replace(/^\/(\w:)/, '$1');

test('arrancar sin SESSION_SECRET falla y nombra la variable', () => {
  const r = spawnSync(process.execPath, ['src/index.js'], {
    encoding: 'utf8', env: { PATH: process.env.PATH, TELEGRAM_TOKEN: 't', ADMIN_PASSWORD: 'p', DB_PATH: ':memory:' },
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /SESSION_SECRET/);
});

test('bootstrap importa el Excel y siembra el admin solo con la base vacía', async () => {
  const db = openDb(':memory:');
  const cfg = { importXlsx: FIXTURE, adminChatId: '111', adminName: 'Laura Díaz' };
  assert.deepEqual(await bootstrap(db, cfg, '2026-12-01'), { imported: 19, seededAdmin: true, defaultAdmin: true });
  assert.deepEqual(await bootstrap(db, cfg, '2026-12-01'), { imported: 0, seededAdmin: false, defaultAdmin: false });
  const admin = db.prepare('SELECT * FROM recipient').get();
  assert.equal(admin.telegram_chat_id, '111');
  assert.equal(admin.is_admin, 1);
});

test('bootstrap sin configuración solo crea el usuario admin', async () => {
  const db = openDb(':memory:');
  assert.deepEqual(await bootstrap(db, {}, '2026-12-01'), { imported: 0, seededAdmin: false, defaultAdmin: true });
  const u = db.prepare('SELECT * FROM recipient').get();
  assert.deepEqual([u.username, u.role, u.must_change], ['admin', 'admin', 1]);
  assert.match(u.pass_hash, /^scrypt\$/);
});

test('backup copia la base, es repetible el mismo día y borra copias de más de 30 días', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bk-'));
  const src = join(dir, 'app.db');
  const db = openDb(src);
  mk(db);
  const out = join(dir, 'backups');
  backupDb(db, out, '2026-12-01');
  for (const old of ['2026-10-01.db', '2026-11-15.db']) { writeFileSync(join(out, old), 'x'); }
  backupDb(db, out, '2026-12-01');
  assert.deepEqual(readdirSync(out).sort(), ['2026-11-15.db', '2026-12-01.db']);
  const copy = new DatabaseSync(join(out, '2026-12-01.db'));
  assert.equal(copy.prepare('SELECT count(*) c FROM subscription').get().c, 1);
  copy.close();
  assert.ok(existsSync(src));
});
