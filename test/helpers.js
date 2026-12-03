export function mk(db, o = {}) {
  const s = {
    area: 'Diseño gráfico', name: 'Canva', kind: 'fijo', frequency: 'mensual', due_day: 21, due_month: null,
    ref_day: null, est_amount: 54000, currency: 'COP', owner: 'Laura Díaz', next_due: '2026-12-21',
    bank: 'Banco A', last4: '1111', active: 1, ...o,
  };
  return Number(db.prepare(`INSERT INTO subscription
    (area,name,kind,frequency,due_day,due_month,ref_day,est_amount,currency,owner,next_due,bank,last4,active)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(s.area, s.name, s.kind, s.frequency, s.due_day, s.due_month, s.ref_day,
    s.est_amount, s.currency, s.owner, s.next_due, s.bank, s.last4, s.active).lastInsertRowid);
}

/** Deja una sola regla, por defecto "5 días antes, solo administradores, desde las 08:00". */
export function rules(db, o = {}) {
  const r = { kind: 'antes', days: 5, weekday: null, hour: 8, audience: 'admin', area: null, min_amount: null, currency: null, active: 1, ...o };
  db.exec('DELETE FROM rule');
  db.prepare('INSERT INTO rule (name,kind,days,weekday,hour,audience,area,min_amount,currency,active) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run('prueba', r.kind, r.days, r.weekday, r.hour, r.audience, r.area, r.min_amount, r.currency, r.active);
}

export function rcpt(db, o = {}) {
  const r = { name: 'Laura Díaz', telegram_chat_id: '111', area: null, is_admin: 1, ...o };
  return Number(db.prepare('INSERT INTO recipient (name,telegram_chat_id,area,is_admin) VALUES (?,?,?,?)')
    .run(r.name, r.telegram_chat_id, r.area, r.is_admin).lastInsertRowid);
}
