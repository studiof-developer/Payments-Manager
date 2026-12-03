import { existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { daysBetween } from './dates.js';

const KEEP_DAYS = 30;

/** Copia consistente de la base a <dir>/<fecha>.db (una por día) y borra las de más de 30 días. */
export function backupDb(db, dir, today) {
  mkdirSync(dir, { recursive: true });
  const target = join(dir, `${today}.db`);
  if (!existsSync(target)) db.prepare('VACUUM INTO ?').run(target);
  for (const f of readdirSync(dir)) {
    const m = /^(\d{4}-\d{2}-\d{2})\.db$/.exec(f);
    if (m && daysBetween(m[1], today) > KEEP_DAYS) unlinkSync(join(dir, f));
  }
}
