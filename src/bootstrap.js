import { ensureOwners, seedCatalog, suggestDomains } from './db.js';
import { importXlsx } from './importer.js';

// usuario de prueba "admin" (clave inicial documentada en el README); la app obliga a cambiarla al primer ingreso
const INITIAL_HASH = 'scrypt$1711aa6918c5436753ae00ab65ae2438$3c16ecb131a0b8618aeca240c52d7e23a312d96533e9db93c61dc14a5368ffd9';

/** Si ningún administrador puede entrar todavía, deja listo el usuario "admin". */
function seedDefaultAdmin(db) {
  if (db.prepare(`SELECT 1 FROM recipient WHERE (role = 'admin' AND pass_hash IS NOT NULL) OR username = 'admin'`).get()) return false;
  const free = db.prepare(`SELECT id FROM recipient WHERE pass_hash IS NULL AND email IS NULL AND (role = 'admin' OR lower(name) = 'administrador') ORDER BY id`).get();
  const id = free?.id ?? db.prepare(`INSERT INTO recipient (name) VALUES ('Administrador')`).run().lastInsertRowid;
  db.prepare(`UPDATE recipient SET username = 'admin', pass_hash = ?, must_change = 1, role = 'admin', is_admin = 1, active = 1 WHERE id = ?`).run(INITIAL_HASH, id);
  return true;
}

const count = (db, table) => db.prepare(`SELECT count(*) c FROM ${table}`).get().c;

/** Primer arranque: carga el Excel si no hay membresías y asegura que haya un administrador. */
export async function bootstrap(db, cfg, today) {
  let imported = 0, seededAdmin = false;
  if (cfg.importXlsx && count(db, 'subscription') === 0) {
    imported = await importXlsx(db, cfg.importXlsx, today);
    suggestDomains(db);
    seedCatalog(db);
  }
  if (cfg.adminChatId && !db.prepare('SELECT 1 FROM recipient WHERE telegram_chat_id IS NOT NULL OR is_admin = 1').get()) {
    const name = cfg.adminName ?? 'Administrador', chat = String(cfg.adminChatId);
    const same = db.prepare('SELECT id FROM recipient WHERE lower(name) = lower(?)').get(name);
    if (same) db.prepare(`UPDATE recipient SET telegram_chat_id = ?, is_admin = 1, role = 'admin', active = 1 WHERE id = ?`).run(chat, same.id);
    else db.prepare(`INSERT INTO recipient (name, telegram_chat_id, is_admin, role) VALUES (?,?,1,'admin')`).run(name, chat);
    seededAdmin = true;
  }
  if (imported) ensureOwners(db);
  return { imported, seededAdmin, defaultAdmin: seedDefaultAdmin(db) };
}
