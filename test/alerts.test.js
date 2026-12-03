import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { markPaid } from '../src/service.js';
import { pendingAlerts, formatMessage, recordSent } from '../src/alerts.js';
import { mk, rcpt, rules } from './helpers.js';

const setup = (o) => { const db = openDb(':memory:'); rcpt(db); const id = mk(db, o); return { db, id }; };
const kinds = (db, today) => pendingAlerts(db, today).map((a) => a.kind);

test('avisa a 5 y 1 día, no a 3', () => {
  const { db } = setup();
  assert.deepEqual(kinds(db, '2026-12-16'), ['pre5']);
  assert.deepEqual(kinds(db, '2026-12-20'), ['pre1']);
  assert.deepEqual(kinds(db, '2026-12-18'), []);
});

test('vencida: un aviso distinto cada día hasta marcar pagada', () => {
  const { db, id } = setup();
  assert.deepEqual(kinds(db, '2026-12-23'), ['overdue:2026-12-23']);
  assert.deepEqual(kinds(db, '2026-12-24'), ['overdue:2026-12-24']);
  markPaid(db, id, { paidBy: 'Laura', paidOn: '2026-12-24', cycleDate: '2026-12-21' });
  assert.deepEqual(kinds(db, '2026-12-25'), []);
});

test('un aviso enviado no se repite, uno fallido sí', () => {
  const { db } = setup();
  const [a] = pendingAlerts(db, '2026-12-16');
  recordSent(db, a, false);
  assert.equal(pendingAlerts(db, '2026-12-16').length, 1);
  recordSent(db, a, true);
  assert.equal(pendingAlerts(db, '2026-12-16').length, 0);
  assert.equal(db.prepare('SELECT count(*) c FROM notification_log').get().c, 1);
});

test('sin fecha o inactiva no genera avisos', () => {
  const { db } = setup({ name: 'Claude', next_due: null, kind: 'variable', frequency: 'variable' });
  mk(db, { name: 'Vieja', active: 0 });
  assert.deepEqual(kinds(db, '2026-12-16'), []);
});

test('días de aviso configurables', () => {
  const { db } = setup();
  rules(db, { days: 7 });
  assert.deepEqual(kinds(db, '2026-12-14'), ['pre7']);
  assert.deepEqual(kinds(db, '2026-12-16'), []);
});

test('enrutamiento: solo al admin o también al área', () => {
  const { db } = setup();
  rcpt(db, { name: 'Marta', telegram_chat_id: '222', area: 'Diseño gráfico', is_admin: 0 });
  assert.deepEqual(pendingAlerts(db, '2026-12-16').map((a) => a.recipient.name), ['Laura Díaz']);
  rules(db, { audience: 'area' });
  assert.deepEqual(pendingAlerts(db, '2026-12-16').map((a) => a.recipient.name).sort(), ['Laura Díaz', 'Marta']);
});

test('formatMessage incluye los datos y el botón de pago', () => {
  const { db, id } = setup();
  const m = formatMessage(pendingAlerts(db, '2026-12-16')[0]);
  for (const t of ['Canva', 'Diseño gráfico', 'COP 54.000', '••1111', 'Laura Díaz', 'en 5 días']) {
    assert.ok(m.text.includes(t), `falta "${t}" en: ${m.text}`);
  }
  assert.deepEqual(m.buttons, [{ label: 'Marcar pagado', data: `paid:${id}:2026-12-21` }]);
});

test('formatMessage vencida y sin tarjeta; escapa HTML', () => {
  const { db } = setup({ last4: null, name: 'A<b>&' });
  const m = formatMessage(pendingAlerts(db, '2026-12-23')[0]);
  assert.ok(m.text.includes('hace 2 días'));
  assert.ok(!m.text.includes('••'));
  assert.ok(m.text.includes('A&lt;b&gt;&amp;'));
});
