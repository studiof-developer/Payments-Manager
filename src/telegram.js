import { formatMessage, isQuiet, pendingAlerts, pendingDigests, recordDigest, recordSent } from './alerts.js';
import { digest } from './auth.js';
import { markPaid } from './service.js';
import { hourBogota, timeBogota, todayBogota } from './dates.js';

/** `token` puede ser un texto o una función: el token se puede cambiar desde la app sin reiniciar. */
export function createTelegram({ token, fetchImpl = fetch }) {
  const current = () => (typeof token === 'function' ? token() : token);
  const call = async (method, body) => {
    const value = current();
    if (!value) throw new Error('Falta el token del bot');
    const res = await fetchImpl(`https://api.telegram.org/bot${value}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Telegram ${method} respondió ${res.status}`);
    return (await res.json()).result;
  };
  return {
    ready: () => !!current(),
    send: (chatId, text, buttons = []) => call('sendMessage', {
      chat_id: chatId, text, parse_mode: 'HTML',
      ...(buttons.length && { reply_markup: { inline_keyboard: [buttons.map((b) => ({ text: b.label, callback_data: b.data }))] } }),
    }),
    answerCallback: (id, text) => call('answerCallbackQuery', { callback_query_id: id, text }),
    getUpdates: (offset) => call('getUpdates', { offset, timeout: 25, allowed_updates: ['callback_query', 'message'] }),
    getMe: () => call('getMe', {}),
  };
}

/** "/start <código>" en un chat privado conecta a la persona dueña de ese enlace. */
async function link(db, tg, message, now) {
  const m = /^\/start ([\w-]{20,64})$/.exec(message.text ?? '');
  if (!m || message.chat?.type !== 'private') return;
  const who = db.prepare('SELECT * FROM recipient WHERE link_hash = ? AND link_expires > ? AND active = 1').get(digest(m[1]), now.getTime());
  if (!who) return;
  db.prepare('UPDATE recipient SET telegram_chat_id = ?, link_hash = NULL, link_expires = NULL WHERE id = ?').run(String(message.chat.id), who.id);
  await tg.send(String(message.chat.id), 'Listo ✅ Aquí llegarán los avisos de Payments Manager.');
}

/** Atiende el enlace de conexión y los botones "paid:<sub>:<ciclo>" de personas registradas; lo demás se ignora. */
export async function handleUpdate(db, tg, update, now = new Date()) {
  if (update.message) return link(db, tg, update.message, now);
  const q = update.callback_query;
  if (!q) return;
  const who = db.prepare('SELECT * FROM recipient WHERE telegram_chat_id = ? AND active = 1').get(String(q.from.id));
  if (!who) return;
  if (who.role === 'lectura') return tg.answerCallback(q.id, 'Su rol es de solo lectura');
  const m = /^paid:(\d+):(\d{4}-\d{2}-\d{2})$/.exec(q.data ?? '');
  if (!m) return;
  // botones de mensajes antiguos
  if (db.prepare('SELECT kind FROM subscription WHERE id = ?').get(Number(m[1]))?.kind === 'variable') {
    return tg.answerCallback(q.id, 'Es variable: registre el valor real en la app');
  }
  try {
    const r = markPaid(db, Number(m[1]), { paidBy: who.name, paidOn: todayBogota(), paidTime: timeBogota(), notifiedBy: 'Aviso automático', cycleDate: m[2] });
    if (!r.already) db.prepare('INSERT INTO audit (who, action, detail) VALUES (?,?,?)').run(who.name, 'Pago desde Telegram', `Membresía ${m[1]}, ciclo ${m[2]}`);
    await tg.answerCallback(q.id, r.already ? 'Ya estaba pagado' : 'Pagado ✅');
  } catch (e) {
    await tg.answerCallback(q.id, `No se pudo: ${e.message}`);
  }
}

export async function runDaily(db, tg, now = new Date()) {
  const today = todayBogota(now), hour = hourBogota(now);
  if (isQuiet(db, hour)) return 0;
  let sent = 0;
  const deliver = async (chatId, message, record) => {
    try {
      await tg.send(chatId, message.text, message.buttons ?? []);
      record(true);
      sent++;
    } catch (e) {
      console.error('Aviso fallido:', e.message);
      record(false);
    }
  };
  for (const a of pendingAlerts(db, today, hour)) await deliver(a.recipient.telegram_chat_id, formatMessage(a), (ok) => recordSent(db, a, ok));
  for (const d of pendingDigests(db, today, hour)) await deliver(d.recipient.telegram_chat_id, d, (ok) => recordDigest(db, d, ok));
  return sent;
}
