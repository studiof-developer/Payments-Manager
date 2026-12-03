import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const mac = (secret, v) => createHmac('sha256', secret).update(v).digest('hex');
const sha = (s) => createHash('sha256').update(String(s ?? '')).digest();

export const checkPassword = (input, expected) => timingSafeEqual(sha(input), sha(expected));

/** La sesión lleva persona y versión: subir la versión la revoca. uid 0 es la clave principal. */
export function issueSession(secret, now, uid = 0, ver = 0, ttlMs = 7 * 86400000) {
  const body = `${now.getTime() + ttlMs}.${uid}.${ver}`;
  return `${body}.${mac(secret, body)}`;
}

export function validSession(secret, token, now) {
  const [exp, uid, ver, sig] = String(token ?? '').split('.');
  if (!sig) return null;
  const good = Buffer.from(mac(secret, `${exp}.${uid}.${ver}`));
  const got = Buffer.from(sig);
  if (got.length !== good.length || !timingSafeEqual(got, good) || !(Number(exp) > now.getTime())) return null;
  return { uid: Number(uid), ver: Number(ver) };
}

export function hashPassword(password, salt = randomBytes(16)) {
  return `scrypt$${salt.toString('hex')}$${scryptSync(String(password), salt, 32).toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [, salt, hash] = String(stored ?? '').split('$');
  if (!hash) return false;
  return timingSafeEqual(scryptSync(String(password ?? ''), Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
}

export const randomToken = () => randomBytes(24).toString('base64url');
export const digest = (token) => sha(token).toString('hex');

const cipherKey = (secret) => sha(`bot:${secret}`);

export function seal(secret, text) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', cipherKey(secret), iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

export function unseal(secret, sealed) {
  try {
    const [iv, tag, data] = String(sealed).split('.').map((p) => Buffer.from(p, 'base64'));
    const d = createDecipheriv('aes-256-gcm', cipherKey(secret), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch {
    return null; // cambió SESSION_SECRET: hay que volver a pegar el token
  }
}

export function cookieOf(req, name) {
  const m = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${name}=`));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}
