import { after } from 'node:test';
import { openDb } from '../src/db.js';
import { createApp } from '../src/server.js';

const servers = [];
after(() => servers.forEach((s) => s.close()));

/** App en memoria con un cliente que guarda su propia cookie. */
export async function start(options = {}) {
  const db = openDb(':memory:');
  const app = createApp(db, { adminPassword: 'pw', sessionSecret: 's3cret', now: () => new Date('2026-12-16T15:00:00Z'), ...options });
  const server = app.listen(0);
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = () => {
    let cookie;
    const call = async (method, path, body) => {
      const r = await fetch(base + path, {
        method, redirect: 'manual',
        headers: { ...(cookie && { cookie }), ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
      });
      const set = r.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const type = r.headers.get('content-type') ?? '';
      return { status: r.status, headers: r.headers, body: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
    };
    return { call };
  };
  const admin = client();
  await admin.call('POST', '/api/login', { password: 'pw' });
  return { db, base, client, admin: admin.call };
}

/** Crea una persona, la invita, acepta la invitación y devuelve su cliente. */
export async function member(app, person, password = 'clave-segura') {
  const { id } = (await app.admin('POST', '/api/people', person)).body;
  const { token } = (await app.admin('POST', `/api/people/${id}/invite`, {})).body;
  const c = app.client();
  await c.call('POST', '/api/invite', { token, password });
  return { id, token, call: c.call };
}
