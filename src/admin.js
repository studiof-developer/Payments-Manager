import { DEFAULT_TEMPLATE, formatMessage } from './alerts.js';
import { digest, randomToken, seal, unseal } from './auth.js';
import { tx } from './db.js';
import { importUpload } from './importer.js';
import { runDaily } from './telegram.js';
import { str } from './validate.js';

const ROLES = ['admin', 'responsable', 'lectura'];
const DAY = 86400000;

const setting = (db, k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value;
const save = (db, k, v) => (v
  ? db.prepare('INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v)
  : db.prepare('DELETE FROM settings WHERE key = ?').run(k));

export const botToken = (db, secret) => {
  const sealed = setting(db, 'bot_token');
  return sealed ? unseal(secret, sealed) : null;
};

/** Nunca incluye el token: solo si hay uno. */
export const publicSettings = (db) => ({
  template: setting(db, 'template') ?? '', defaultTemplate: DEFAULT_TEMPLATE, quiet: setting(db, 'quiet') ?? '',
  hasToken: !!setting(db, 'bot_token'), botName: setting(db, 'bot_name') ?? '',
});

function personFields(db, b, id = 0) {
  const name = str(b.name, 80), email = str(b.email, 120).toLowerCase() || null, chat = str(b.chatId, 30) || null;
  if (!name) throw new Error('El nombre es obligatorio');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Correo inválido');
  if (chat && !/^-?\d+$/.test(chat)) throw new Error('El chat id de Telegram es un número');
  if (!ROLES.includes(b.role)) throw new Error('Rol inválido');
  // los nombres enlazan membresías con personas, así que no se repiten
  const username = str(b.username, 30).toLowerCase() || null;
  if (username && !/^[a-z0-9._-]{3,30}$/.test(username)) throw new Error('Usuario: de 3 a 30 letras, números, puntos o guiones');
  if (username && db.prepare('SELECT 1 FROM recipient WHERE lower(username) = ? AND id <> ?').get(username, id)) throw new Error('Ese usuario ya está en uso');
  if (db.prepare('SELECT name FROM recipient WHERE id <> ?').all(id).some((r) => r.name.toLowerCase() === name.toLowerCase())) throw new Error('Ya hay una persona con ese nombre');
  if (email && db.prepare('SELECT 1 FROM recipient WHERE lower(email) = ? AND id <> ?').get(email, id)) throw new Error('Ese correo ya está en uso');
  return [name, email, str(b.area, 80) || null, b.role, b.role === 'admin' ? 1 : 0, chat, username];
}

function ruleFields(b) {
  const name = str(b.name, 80);
  if (!name) throw new Error('Póngale nombre a la regla');
  if (!['antes', 'vence', 'vencida', 'semanal'].includes(b.kind)) throw new Error('Momento inválido');
  if (!['admin', 'responsable', 'area', 'todos'].includes(b.audience)) throw new Error('Destinatarios inválidos');
  const int = (x, min, max, label) => {
    const n = Number(x);
    if (x === '' || x == null || !Number.isInteger(n) || n < min || n > max) throw new Error(`${label} inválido`);
    return n;
  };
  const days = b.kind === 'antes' || b.kind === 'vencida' ? int(b.days, 1, 90, 'Número de días') : null;
  const weekday = b.kind === 'semanal' ? int(b.weekday, 1, 7, 'Día de la semana') : null;
  const min = Number(b.min_amount || 0);
  if (!(Number.isFinite(min) && min >= 0)) throw new Error('Monto mínimo inválido');
  if (min && !['USD', 'COP'].includes(b.currency)) throw new Error('Elija la moneda del monto mínimo');
  return [name, b.kind, days, weekday, int(b.hour, 0, 23, 'Hora'), b.audience, str(b.area, 80) || null, min || null, min ? b.currency : null, b.active === false || b.active === 0 ? 0 : 1];
}
const RULE_COLS = ['name', 'kind', 'days', 'weekday', 'hour', 'audience', 'area', 'min_amount', 'currency', 'active'];

export function adminRoutes(app, db, { route, adminOnly, audit, sessionSecret, now, today, telegram }) {
  const admin = (fn) => route((req, res) => { adminOnly(req); return fn(req, res); });
  const find = (table, id, label) => {
    const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(Number(id));
    if (!row) throw new Error(`${label} no existe`);
    return row;
  };
  const person = (id) => find('recipient', id, 'La persona');
  const bot = () => {
    if (!telegram || telegram.ready?.() === false) throw new Error('Primero guarde el token del bot');
    return telegram;
  };

  // ---- equipo ----
  app.post('/api/people', admin((req) => {
    const f = personFields(db, req.body);
    const r = db.prepare('INSERT INTO recipient (name, email, area, role, is_admin, telegram_chat_id, username) VALUES (?,?,?,?,?,?,?)').run(...f);
    audit(req, 'Persona agregada', f[0]);
    return { id: Number(r.lastInsertRowid) };
  }));

  app.put('/api/people/:id', admin((req) => {
    const old = person(req.params.id);
    const f = personFields(db, req.body, old.id);
    if (old.id === req.user.id && f[3] !== 'admin') throw new Error('No puede quitarse su propio rol de administrador');
    tx(db, () => {
      db.prepare('UPDATE recipient SET name = ?, email = ?, area = ?, role = ?, is_admin = ?, telegram_chat_id = ?, username = ? WHERE id = ?').run(...f, old.id);
      db.prepare('UPDATE subscription SET owner = ? WHERE owner = ?').run(f[0], old.name);
    });
    audit(req, 'Persona editada', f[0]);
  }));

  app.post('/api/people/:id/active', admin((req) => {
    const p = person(req.params.id), active = !!req.body.active;
    if (!active) {
      if (p.id === req.user.id) throw new Error('No puede desactivar su propia cuenta');
      const owned = db.prepare('SELECT count(*) c FROM subscription WHERE owner = ? AND active = 1').get(p.name).c;
      const to = str(req.body.reassignTo, 80);
      if (owned && (!to || to === p.name)) throw new Error(`Tiene ${owned} membresías a cargo: elija a quién reasignarlas`);
      if (owned) db.prepare('UPDATE subscription SET owner = ? WHERE owner = ?').run(to, p.name);
    }
    db.prepare('UPDATE recipient SET active = ?, session_ver = session_ver + 1, invite_hash = NULL, link_hash = NULL WHERE id = ?').run(active ? 1 : 0, p.id);
    audit(req, active ? 'Persona reactivada' : 'Persona desactivada', p.name);
  }));

  app.post('/api/people/:id/invite', admin((req) => {
    const p = person(req.params.id);
    if (!(p.username || p.email) || !p.active) throw new Error('Para invitar, la persona debe estar activa y tener usuario o correo');
    const token = randomToken();
    db.prepare('UPDATE recipient SET invite_hash = ?, invite_expires = ? WHERE id = ?').run(digest(token), now().getTime() + 7 * DAY, p.id);
    audit(req, 'Invitación creada', p.name);
    return { token };
  }));

  // ---- telegram ----
  app.post('/api/people/:id/telegram', admin((req) => {
    const p = person(req.params.id);
    if (!p.active) throw new Error('La persona está desactivada');
    const code = randomToken();
    db.prepare('UPDATE recipient SET link_hash = ?, link_expires = ? WHERE id = ?').run(digest(code), now().getTime() + 2 * DAY, p.id);
    const name = setting(db, 'bot_name');
    return { code, url: name ? `https://t.me/${name}?start=${code}` : null };
  }));

  app.post('/api/people/:id/test', admin(async (req) => {
    const p = person(req.params.id);
    if (!p.telegram_chat_id) throw new Error('Esa persona aún no ha conectado Telegram');
    const sample = db.prepare('SELECT * FROM subscription WHERE active = 1 AND next_due IS NOT NULL ORDER BY next_due').get();
    const text = sample
      ? formatMessage({ subscription: sample, cycleDate: sample.next_due, daysLeft: 5, template: setting(db, 'template') }).text
      : 'Aviso de prueba';
    await bot().send(p.telegram_chat_id, `🔔 <i>Prueba</i>\n${text}`);
  }));

  app.put('/api/bot', admin(async (req) => {
    const token = str(req.body.token, 100);
    if (token && !/^\d{5,15}:[\w-]{30,60}$/.test(token)) throw new Error('Ese no parece un token de BotFather');
    save(db, 'bot_token', token ? seal(sessionSecret, token) : null);
    save(db, 'bot_name', null);
    audit(req, token ? 'Token del bot guardado' : 'Token del bot eliminado');
    let botName = '';
    // el nombre del bot solo sirve para armar el enlace; si Telegram no responde, se reintenta al guardar de nuevo
    if (token && telegram?.getMe) botName = (await telegram.getMe().catch(() => null))?.username ?? '';
    save(db, 'bot_name', botName);
    return { botName };
  }));

  app.put('/api/settings', admin((req) => {
    const template = str(req.body.template, 600), quiet = str(req.body.quiet, 5);
    const m = /^(\d{1,2})-(\d{1,2})$/.exec(quiet);
    if (quiet && !(m && m[1] < 24 && m[2] < 24)) throw new Error('Horario de silencio inválido');
    save(db, 'template', template);
    save(db, 'quiet', quiet);
    audit(req, 'Mensaje y horario de avisos actualizados');
  }));

  app.post('/api/notify/run', admin(async (req) => {
    const sent = await runDaily(db, bot(), now());
    audit(req, 'Envío manual de pendientes', `${sent} enviados`);
    return { sent };
  }));

  // ---- importar Excel ----
  app.post('/api/import', admin(async (req) => {
    const m = /^data:[^,]{0,120};base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(req.body.file ?? ''));
    const buffer = m && Buffer.from(m[1], 'base64');
    // un .xlsx es un zip: empieza por PK
    if (!buffer || buffer.length > 3 * 1024 * 1024 || buffer.toString('latin1', 0, 2) !== 'PK') throw new Error('Suba un archivo Excel (.xlsx) de máximo 3 MB');
    const preview = req.body.preview !== false;
    const out = await importUpload(db, buffer, today(), preview);
    if (!preview) audit(req, 'Excel importado', `${out.nuevas.length} membresías`);
    return out;
  }));

  // ---- reglas ----
  app.post('/api/rules', admin((req) => {
    const f = ruleFields(req.body);
    const r = db.prepare(`INSERT INTO rule (${RULE_COLS}) VALUES (${RULE_COLS.map(() => '?')})`).run(...f);
    audit(req, 'Regla creada', f[0]);
    return { id: Number(r.lastInsertRowid) };
  }));
  app.put('/api/rules/:id', admin((req) => {
    const old = find('rule', req.params.id, 'La regla');
    const f = ruleFields(req.body);
    db.prepare(`UPDATE rule SET ${RULE_COLS.map((c) => `${c} = ?`)} WHERE id = ?`).run(...f, old.id);
    audit(req, 'Regla editada', f[0]);
  }));
  app.delete('/api/rules/:id', admin((req) => {
    const old = find('rule', req.params.id, 'La regla');
    db.prepare('DELETE FROM rule WHERE id = ?').run(old.id);
    audit(req, 'Regla eliminada', old.name);
  }));

  // ---- catálogos ----
  app.post('/api/catalog', admin((req) => {
    const name = str(req.body.name, 80);
    if (!name || !['area', 'metodo'].includes(req.body.kind)) throw new Error('Falta el nombre');
    const r = db.prepare('INSERT INTO catalog (kind, name) VALUES (?,?)').run(req.body.kind, name);
    audit(req, 'Catálogo: agregado', name);
    return { id: Number(r.lastInsertRowid) };
  }));
  app.put('/api/catalog/:id', admin((req) => {
    const old = find('catalog', req.params.id, 'El elemento');
    const name = str(req.body.name, 80);
    if (!name) throw new Error('Falta el nombre');
    tx(db, () => {
      db.prepare('UPDATE catalog SET name = ? WHERE id = ?').run(name, old.id);
      const tables = old.kind === 'area' ? [['subscription', 'area'], ['recipient', 'area'], ['rule', 'area']] : [['subscription', 'pay_method']];
      for (const [t, c] of tables) db.prepare(`UPDATE ${t} SET ${c} = ? WHERE ${c} = ?`).run(name, old.name);
    });
    audit(req, 'Catálogo: renombrado', `${old.name} → ${name}`);
  }));
  app.delete('/api/catalog/:id', admin((req) => {
    const old = find('catalog', req.params.id, 'El elemento');
    const column = old.kind === 'area' ? 'area' : 'pay_method';
    if (db.prepare(`SELECT 1 FROM subscription WHERE ${column} = ?`).get(old.name)) throw new Error('Está en uso por alguna membresía: renómbrelo o cámbielas primero');
    db.prepare('DELETE FROM catalog WHERE id = ?').run(old.id);
    audit(req, 'Catálogo: eliminado', old.name);
  }));

  app.get('/api/audit', admin(() => db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 200').all()));
}
