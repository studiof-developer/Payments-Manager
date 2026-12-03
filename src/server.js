import express from 'express';
import { fileURLToPath } from 'node:url';
import { checkPassword, cookieOf, digest, hashPassword, issueSession, validSession, verifyPassword } from './auth.js';
import { adminRoutes, publicSettings } from './admin.js';
import { exportWorkbook } from './export.js';
import { addDays, nextDue, todayBogota } from './dates.js';
import { correctPayment, markPaid, registerCharge, rescheduled, suggestNext, voidPayment } from './service.js';
import { Forbidden, receiptOf, str } from './validate.js';

const MAX_FAILS = 5;
const WINDOW_MS = 15 * 60_000;
const MAX_LOGO = 300 * 1024;
const PERSON_PUBLIC = 'id, name, area, active';
const DIST = fileURLToPath(new URL('../dist', import.meta.url));

function domainOf(x) {
  const d = str(x).toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, '');
  if (!d) return null;
  if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(d)) throw new Error('Sitio inválido: escriba algo como hostinger.com');
  return d;
}

function logoOf(x) {
  if (!x) return null;
  const m = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(x));
  if (!m || Buffer.byteLength(m[1], 'base64') > MAX_LOGO) throw new Error('El logo debe ser PNG, JPG o WebP de máximo 300 KB');
  return x;
}

function subFields(b) {
  const area = str(b.area), name = str(b.name);
  if (!area || !name) throw new Error('Área y herramienta son obligatorias');
  if (!['fijo', 'variable'].includes(b.kind)) throw new Error('Tipo inválido');
  if (!['mensual', 'anual', 'variable'].includes(b.frequency)) throw new Error('Frecuencia inválida');
  if (!['USD', 'COP'].includes(b.currency)) throw new Error('Moneda inválida');
  const int = (x, min, max, label) => {
    if (x == null || x === '') return null;
    const n = Number(x);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label} inválido`);
    return n;
  };
  const day = int(b.due_day, 1, 31, 'Día');
  const due_month = int(b.due_month, 1, 12, 'Mes');
  if (b.frequency !== 'variable' && !day) throw new Error('Falta el día de cobro');
  if (b.frequency === 'anual' && !due_month) throw new Error('Falta el mes del cobro anual');
  const est_amount = Number(b.est_amount || 0);
  if (!(Number.isFinite(est_amount) && est_amount >= 0)) throw new Error('Valor estimado inválido');
  const color = str(b.color).toLowerCase() || null;
  if (color && !/^#[0-9a-f]{6}$/.test(color)) throw new Error('Color inválido');
  const last4 = str(b.last4) || null;
  if (last4 && !/^\d{1,4}$/.test(last4)) throw new Error('De la tarjeta solo los últimos 4 dígitos');
  const text = (k) => str(b[k]) || null;
  return {
    area, name, use: text('use'), kind: b.kind, frequency: b.frequency,
    due_day: b.frequency === 'variable' ? null : day, due_month: b.frequency === 'anual' ? due_month : null,
    ref_day: b.frequency === 'variable' ? day : null, est_amount, currency: b.currency,
    pay_method: text('pay_method'), bank: text('bank'), last4, owner: text('owner'),
    plan: text('plan'), domain: domainOf(b.domain), color, logo: logoOf(b.logo),
  };
}

const COLS = ['area', 'name', 'use', 'kind', 'frequency', 'due_day', 'due_month', 'ref_day', 'est_amount', 'currency',
  'pay_method', 'bank', 'last4', 'owner', 'plan', 'domain', 'color', 'logo'];

export function createApp(db, { adminPassword, sessionSecret, secureCookie = false, now = () => new Date(), telegram }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  const fails = new Map(); // ip -> [timestamps]; shortcut: en memoria, se reinicia con la app
  const today = () => todayBogota(now());
  const getSub = (id) => {
    const s = db.prepare('SELECT * FROM subscription WHERE id = ?').get(Number(id));
    if (!s) throw new Error('La suscripción no existe');
    return s;
  };
  const fail = (res, e) => res.status(e instanceof Forbidden ? 403 : 400)
    .json({ error: /UNIQUE/.test(e.message) ? 'Ya existe un registro con ese nombre' : e.message });
  const route = (fn) => async (req, res) => {
    try {
      const out = await fn(req, res);
      if (!res.headersSent) res.json(out ?? { ok: true });
    } catch (e) { fail(res, e); }
  };
  const audit = (req, action, detail) => db.prepare('INSERT INTO audit (who, action, detail) VALUES (?,?,?)').run(req.user.name, action, detail ?? null);
  const adminOnly = (req) => { if (req.user.role !== 'admin') throw new Forbidden(); };
  const canEdit = (req, s) => {
    if (req.user.role === 'admin' || (req.user.role === 'responsable' && s.owner === req.user.name)) return s;
    throw new Forbidden('Solo el administrador o el responsable pueden hacer esto');
  };
  const getPayment = (id) => {
    const p = db.prepare('SELECT * FROM payment WHERE id = ?').get(Number(id));
    if (!p) throw new Error('El pago no existe');
    return p;
  };
  const saveReceipt = (paymentId, r) => db.prepare(`INSERT INTO receipt VALUES (?,?,?,?)
    ON CONFLICT (payment_id) DO UPDATE SET name = excluded.name, mime = excluded.mime, data = excluded.data`).run(paymentId, r.name, r.mime, r.data);
  const startSession = (res, uid, ver) => res.setHeader('Set-Cookie',
    `sid=${issueSession(sessionSecret, now(), uid, ver)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${secureCookie ? '; Secure' : ''}`);

  app.get('/health', (q, r) => r.type('text').send('ok'));
  app.use(express.static(DIST));

  // exigir JSON impide que un formulario de otro sitio escriba con la sesión del usuario
  app.use('/api', (req, res, next) => (req.method === 'GET' || String(req.headers['content-type']).startsWith('application/json')
    ? next() : res.status(415).json({ error: 'Se espera JSON' })));
  const small = express.json({ limit: '10kb' });

  /** Frena la fuerza bruta: 5 fallos por IP en 15 minutos. */
  const guarded = (check) => (req, res) => {
    const t = now().getTime();
    const recent = (fails.get(req.ip) ?? []).filter((x) => t - x < WINDOW_MS);
    if (recent.length >= MAX_FAILS) return res.status(429).json({ error: 'Demasiados intentos. Espere unos minutos.' });
    const out = check(req.body ?? {});
    if (out.error) {
      fails.set(req.ip, [...recent, t]);
      return res.status(out.status).json({ error: out.error });
    }
    fails.delete(req.ip);
    startSession(res, out.uid, out.ver);
    res.json({ ok: true });
  };

  const badLogin = { status: 401, error: 'Usuario o contraseña incorrectos' };
  const goodPassword = (p) => String(p ?? '').length >= 8 && String(p).length <= 200;

  app.post('/api/login', small, guarded((b) => {
    const user = String(b.user ?? '').trim().toLowerCase();
    // sin usuario: clave de recuperación, solo si se definió ADMIN_PASSWORD
    if (!user) return adminPassword && checkPassword(b.password, adminPassword) ? { uid: 0, ver: 0 } : badLogin;
    const u = db.prepare('SELECT * FROM recipient WHERE (lower(username) = ? OR lower(email) = ?) AND active = 1').get(user, user);
    return u && verifyPassword(b.password, u.pass_hash) ? { uid: u.id, ver: u.session_ver } : badLogin;
  }));

  app.post('/api/invite', small, guarded((b) => {
    const u = db.prepare('SELECT * FROM recipient WHERE invite_hash = ? AND invite_expires > ? AND active = 1').get(digest(String(b.token ?? '')), now().getTime());
    if (!u) return { status: 400, error: 'La invitación no es válida o ya venció' };
    if (!goodPassword(b.password)) return { status: 400, error: 'La contraseña debe tener al menos 8 caracteres' };
    db.prepare('UPDATE recipient SET pass_hash = ?, invite_hash = NULL, invite_expires = NULL, must_change = 0, session_ver = session_ver + 1 WHERE id = ?').run(hashPassword(b.password), u.id);
    return { uid: u.id, ver: u.session_ver + 1 };
  }));

  app.use('/api', (req, res, next) => {
    const s = validSession(sessionSecret, cookieOf(req, 'sid'), now());
    req.user = !s ? null : s.uid === 0 ? { id: 0, name: 'Administrador', role: 'admin' }
      : db.prepare('SELECT id, name, role, must_change FROM recipient WHERE id = ? AND active = 1 AND session_ver = ?').get(s.uid, s.ver);
    if (!req.user) return res.status(401).json({ error: 'Sesión vencida' });
    // con la clave inicial no se puede hacer nada más que cambiarla
    if (req.user.must_change && !['/state', '/password', '/logout'].includes(req.path)) return res.status(403).json({ error: 'Primero cambie su contraseña' });
    next();
  });
  app.use('/api', express.json({ limit: '5mb' }));

  app.post('/api/logout', (q, res) => { res.setHeader('Set-Cookie', 'sid=; Max-Age=0; Path=/'); res.json({ ok: true }); });

  app.post('/api/password', route((req, res) => {
    if (!req.user.must_change) throw new Forbidden('No hay un cambio de contraseña pendiente');
    const u = db.prepare('SELECT * FROM recipient WHERE id = ?').get(req.user.id);
    const next = req.body.password;
    if (!goodPassword(next)) throw new Error('La contraseña debe tener al menos 8 caracteres');
    if (verifyPassword(next, u.pass_hash)) throw new Error('Use una contraseña distinta a la actual');
    db.prepare('UPDATE recipient SET pass_hash = ?, must_change = 0, session_ver = session_ver + 1 WHERE id = ?').run(hashPassword(next), u.id);
    startSession(res, u.id, u.session_ver + 1);
    audit(req, 'Contraseña cambiada', u.name);
  }));

  // shortcut: devuelve todo en una sola respuesta; paginar cuando el historial pese
  app.get('/api/state', route((req) => {
    if (req.user.must_change) return { mustChange: true, me: { name: req.user.name } };
    const admin = req.user.role === 'admin';
    return {
      me: { ...req.user },
      today: today(),
      subs: db.prepare('SELECT * FROM subscription ORDER BY name').all().map((s) => ({ ...s, suggestNext: suggestNext(db, s, today()) })),
      payments: db.prepare(`SELECT p.*, s.name, s.area, s.bank, s.last4, r.name receipt_name FROM payment p
        JOIN subscription s ON s.id = p.subscription_id LEFT JOIN receipt r ON r.payment_id = p.id ORDER BY p.paid_on DESC, p.id DESC`).all(),
      people: db.prepare(admin
        ? `SELECT ${PERSON_PUBLIC}, username, email, role, is_admin, telegram_chat_id, pass_hash IS NOT NULL has_password FROM recipient ORDER BY active DESC, name`
        : `SELECT ${PERSON_PUBLIC} FROM recipient ORDER BY name`).all(),
      catalog: db.prepare('SELECT * FROM catalog ORDER BY kind, name').all(),
      listeners: db.prepare('SELECT count(*) c FROM recipient WHERE telegram_chat_id IS NOT NULL AND active = 1').get().c,
      ...(admin && {
        rules: db.prepare('SELECT * FROM rule ORDER BY id').all(),
        settings: publicSettings(db),
        log: db.prepare(`SELECT n.id, n.sent_at, n.ok, n.kind, n.cycle_date, s.name, r.name recipient FROM notification_log n
          JOIN subscription s ON s.id = n.subscription_id JOIN recipient r ON r.id = n.recipient_id ORDER BY n.sent_at DESC, n.id DESC LIMIT 50`).all(),
      }),
    };
  }));

  app.get('/api/export.xlsx', route(async (req, res) => {
    const buffer = await exportWorkbook(db);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="suscripciones-${today()}.xlsx"`);
    res.end(Buffer.from(buffer));
  }));

  adminRoutes(app, db, { route, adminOnly, audit, sessionSecret, now, today, telegram });

  const remember = (f) => {
    const add = db.prepare('INSERT OR IGNORE INTO catalog (kind, name) VALUES (?,?)');
    add.run('area', f.area);
    if (f.pay_method) add.run('metodo', f.pay_method);
  };

  app.post('/api/subs', route((req) => {
    adminOnly(req);
    const f = subFields(req.body);
    const r = db.prepare(`INSERT INTO subscription (${COLS.join(',')},next_due) VALUES (${[...COLS, 'n'].map(() => '?').join(',')})`)
      .run(...COLS.map((c) => f[c]), nextDue(f, today()) ?? null);
    remember(f);
    audit(req, 'Membresía creada', f.name);
    return { id: Number(r.lastInsertRowid) };
  }));

  app.put('/api/subs/:id', route((req) => {
    const old = canEdit(req, getSub(req.params.id));
    const f = subFields(req.body);
    if (req.user.role !== 'admin') f.owner = old.owner;
    const moved = ['frequency', 'due_day', 'due_month', 'ref_day'].some((k) => f[k] !== old[k]);
    const next = moved ? rescheduled(db, old, f, today()) : old.next_due;
    db.prepare(`UPDATE subscription SET ${COLS.map((c) => `${c} = ?`).join(',')}, next_due = ? WHERE id = ?`)
      .run(...COLS.map((c) => f[c]), next ?? null, old.id);
    remember(f);
    audit(req, 'Membresía editada', f.name);
  }));

  app.post('/api/subs/:id/archive', route((req) => {
    adminOnly(req);
    const s = getSub(req.params.id);
    db.prepare('UPDATE subscription SET active = ? WHERE id = ?').run(req.body.archived ? 0 : 1, s.id);
    audit(req, req.body.archived ? 'Membresía archivada' : 'Membresía restaurada', s.name);
  }));

  const paymentFields = (b) => {
    const paidOn = str(b.paidOn) || today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || addDays(paidOn, 0) !== paidOn || paidOn > today()) throw new Error('Fecha de pago inválida');
    const paidTime = str(b.paidTime) || undefined;
    if (paidTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(paidTime)) throw new Error('Hora inválida');
    return {
      paidOn, paidTime, paidBy: str(b.paidBy, 80), notifiedBy: str(b.notifiedBy, 80) || undefined,
      method: str(b.method, 80) || undefined, note: str(b.note) || undefined,
      amount: b.amount == null || b.amount === '' ? undefined : Number(b.amount),
    };
  };

  app.post('/api/subs/:id/pay', route((req) => {
    const b = req.body, s = canEdit(req, getSub(req.params.id));
    const receipt = b.receipt ? receiptOf(b.receipt) : null;
    const data = { ...paymentFields(b), nextDate: str(b.nextDate) || undefined };
    let out;
    if (s.kind === 'fijo' && s.next_due) {
      const r = markPaid(db, s.id, { ...data, cycleDate: str(b.cycleDate) || undefined });
      out = { paymentId: r.payment.id, nextDue: r.nextDue, already: !!r.already };
    } else {
      const p = registerCharge(db, s.id, data);
      out = { paymentId: p.id, nextDue: getSub(s.id).next_due, already: false };
    }
    if (!out.already) {
      if (receipt) saveReceipt(out.paymentId, receipt);
      audit(req, 'Pago registrado', `${s.name} · pagó ${data.paidBy}`);
    }
    return out;
  }));

  const ownPayment = (req) => {
    const p = getPayment(req.params.id);
    return { p, s: canEdit(req, getSub(p.subscription_id)) };
  };

  app.put('/api/payments/:id', route((req) => {
    const { p, s } = ownPayment(req);
    correctPayment(db, p.id, paymentFields(req.body));
    audit(req, 'Pago corregido', s.name);
  }));

  app.post('/api/payments/:id/void', route((req) => {
    const { p, s } = ownPayment(req);
    voidPayment(db, p.id);
    audit(req, 'Pago anulado', s.name);
  }));

  app.post('/api/payments/:id/receipt', route((req) => {
    const { p, s } = ownPayment(req);
    saveReceipt(p.id, receiptOf(req.body));
    audit(req, 'Comprobante adjuntado', s.name);
  }));

  app.get('/api/payments/:id/receipt', route((req, res) => {
    const r = db.prepare('SELECT * FROM receipt WHERE payment_id = ?').get(Number(req.params.id));
    if (!r) throw new Error('Ese pago no tiene comprobante');
    // siempre como descarga: un archivo subido no se interpreta dentro de la app
    res.setHeader('Content-Type', r.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(r.name)}`);
    res.end(Buffer.from(r.data));
  }));

  return app;
}
