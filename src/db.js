import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS subscription (
  id INTEGER PRIMARY KEY,
  area TEXT NOT NULL,
  name TEXT NOT NULL,
  use TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('fijo','variable')),
  frequency TEXT NOT NULL CHECK (frequency IN ('mensual','anual','variable')),
  due_day INTEGER, due_month INTEGER, ref_day INTEGER,
  est_amount REAL,
  currency TEXT NOT NULL CHECK (currency IN ('USD','COP')),
  pay_method TEXT, bank TEXT, last4 TEXT, owner TEXT,
  next_due TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (area, name)
);
CREATE TABLE IF NOT EXISTS payment (
  id INTEGER PRIMARY KEY,
  subscription_id INTEGER NOT NULL REFERENCES subscription(id),
  paid_on TEXT NOT NULL,
  cycle_date TEXT,
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  paid_by TEXT NOT NULL,
  note TEXT,
  voided_at TEXT,
  prev_due TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (subscription_id, cycle_date)
);
CREATE TABLE IF NOT EXISTS recipient (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  telegram_chat_id TEXT,
  email TEXT,
  area TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS notification_log (
  id INTEGER PRIMARY KEY,
  subscription_id INTEGER NOT NULL REFERENCES subscription(id),
  cycle_date TEXT NOT NULL,
  kind TEXT NOT NULL,
  recipient_id INTEGER NOT NULL REFERENCES recipient(id),
  sent_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ok INTEGER NOT NULL,
  UNIQUE (subscription_id, cycle_date, kind, recipient_id)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, who TEXT NOT NULL, action TEXT NOT NULL, detail TEXT
);
CREATE TABLE IF NOT EXISTS receipt (
  payment_id INTEGER PRIMARY KEY REFERENCES payment(id), name TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS digest_log (
  rule_id INTEGER NOT NULL, day TEXT NOT NULL, recipient_id INTEGER NOT NULL, ok INTEGER NOT NULL,
  PRIMARY KEY (rule_id, day, recipient_id)
);
`;

// Sitio sugerido (para el logo) según el nombre; editable en la app.
const DOMAINS = [[/artlist/i, 'artlist.io'], [/capcut/i, 'capcut.com'], [/canva/i, 'canva.com'], [/ionos/i, 'ionos.com'],
  [/hosting(er|uer)|vps kvm/i, 'hostinger.com'], [/claude/i, 'claude.ai'], [/meta ads/i, 'facebook.com'], [/whatsapp/i, 'whatsapp.com'],
  [/chatgpt/i, 'chatgpt.com'], [/google workspace/i, 'workspace.google.com'], [/shopify/i, 'shopify.com'], [/clientify/i, 'clientify.com']];

export const domainFor = (name) => DOMAINS.find(([re]) => re.test(name))?.[1] ?? null;

export function suggestDomains(db) {
  const set = db.prepare('UPDATE subscription SET domain = ? WHERE id = ? AND domain IS NULL');
  for (const s of db.prepare('SELECT id, name FROM subscription').all()) {
    const domain = domainFor(s.name);
    if (domain) set.run(domain, s.id);
  }
}

// columnas añadidas después de la primera versión
const ADDED = {
  payment: ['voided_at TEXT', 'prev_due TEXT', 'paid_time TEXT', 'notified_by TEXT', 'method TEXT'],
  subscription: ['plan TEXT', 'domain TEXT', 'color TEXT', 'logo TEXT'],
  recipient: ['role TEXT', 'active INTEGER NOT NULL DEFAULT 1', 'pass_hash TEXT', 'invite_hash TEXT', 'invite_expires INTEGER',
    'link_hash TEXT', 'link_expires INTEGER', 'session_ver INTEGER NOT NULL DEFAULT 0', 'username TEXT', 'must_change INTEGER NOT NULL DEFAULT 0'],
};

const hasTable = (db, name) => !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name);
const key = (s) => String(s ?? '').trim().toLowerCase();

/** Una persona por cada responsable escrito en las membresías que aún no exista. */
export function ensureOwners(db) {
  const known = new Set(db.prepare('SELECT name FROM recipient').all().map((r) => key(r.name)));
  const add = db.prepare(`INSERT INTO recipient (name, area, role) VALUES (?, ?, 'responsable')`);
  for (const s of db.prepare(`SELECT owner, CASE WHEN count(DISTINCT area) = 1 THEN min(area) END area FROM subscription
    WHERE trim(coalesce(owner, '')) <> '' GROUP BY owner ORDER BY min(id)`).all()) {
    if (known.has(key(s.owner))) continue;
    known.add(key(s.owner));
    add.run(s.owner.trim(), s.area);
  }
}

export function seedCatalog(db) {
  db.exec(`INSERT OR IGNORE INTO catalog (kind, name) SELECT 'area', area FROM subscription GROUP BY area;
    INSERT OR IGNORE INTO catalog (kind, name) SELECT 'metodo', pay_method FROM subscription WHERE trim(coalesce(pay_method, '')) <> '' GROUP BY pay_method`);
}

/** Reglas equivalentes a los ajustes que existían antes de poder configurarlas. */
function seedRules(db) {
  const setting = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value;
  const audience = setting('route_by_area') === '1' ? 'area' : 'admin';
  const add = db.prepare('INSERT INTO rule (name, kind, days, hour, audience) VALUES (?,?,?,8,?)');
  for (const n of (setting('days_before') ?? '5,1').split(',').map(Number).filter((x) => x > 0)) {
    add.run(n === 1 ? 'Último recordatorio' : 'Aviso anticipado', 'antes', n, audience);
  }
  add.run('Vencidos, cada día', 'vencida', 1, audience);
}

export function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  const newRules = !hasTable(db, 'rule'), newCatalog = !hasTable(db, 'catalog');
  db.exec(`CREATE TABLE IF NOT EXISTS rule (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('antes','vence','vencida','semanal')),
    days INTEGER, weekday INTEGER, hour INTEGER NOT NULL, audience TEXT NOT NULL CHECK (audience IN ('admin','responsable','area','todos')),
    area TEXT, min_amount REAL, currency TEXT, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS catalog (id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('area','metodo')), name TEXT NOT NULL, UNIQUE (kind, name))`);
  const added = [];
  for (const [table, wanted] of Object.entries(ADDED)) {
    const has = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    for (const c of wanted) {
      if (has.includes(c.split(' ')[0])) continue;
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${c}`);
      added.push(`${table}.${c.split(' ')[0]}`);
    }
  }
  if (added.includes('subscription.domain')) suggestDomains(db);
  if (added.includes('recipient.role')) {
    db.exec(`UPDATE recipient SET role = CASE WHEN is_admin = 1 THEN 'admin' ELSE 'responsable' END`);
    ensureOwners(db);
  }
  if (newRules) seedRules(db);
  if (newCatalog) seedCatalog(db);
  return db;
}

// Transacción con rollback; node:sqlite no trae helper.
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
