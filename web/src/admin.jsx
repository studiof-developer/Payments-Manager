import { useEffect, useState } from 'react';
import { api, daysBetween, dm, fileToDataUrl, money, uniq, urgentOf } from './lib.js';
import { Avatar, Field, Head, Icon, Layer, Select, Sheet, useSubmit } from './ui.jsx';
import { PageHead } from './views.jsx';

export const ROLE = { admin: 'Administrador', responsable: 'Responsable', lectura: 'Solo lectura' };
const WEEKDAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const AUDIENCE = { admin: 'Administradores', responsable: 'Responsable y administradores', area: 'Personas del área y administradores', todos: 'Todo el equipo' };
const HOURS = Array.from({ length: 24 }, (_, h) => [h, `${String(h).padStart(2, '0')}:00`]);
const areasOf = (data) => data.catalog.filter((c) => c.kind === 'area').map((c) => c.name);

const ruleWhen = (r) => ({
  antes: `${r.days} ${r.days === 1 ? 'día' : 'días'} antes`, vence: 'El día del cobro',
  vencida: r.days === 1 ? 'Cada día de atraso' : `Cada ${r.days} días de atraso`, semanal: `Resumen cada ${WEEKDAYS[r.weekday - 1]?.toLowerCase()}`,
}[r.kind]);

// SQLite guarda UTC sin zona.
const localTime = (at) => new Date(`${at.replace(' ', 'T')}Z`).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' });

// ---------- equipo ----------
export function Team({ data, act }) {
  const owned = (name) => data.subs.filter((s) => s.active && s.owner === name).length;
  return (
    <>
      <PageHead view="equipo" title="Equipo" sub="Personas, permisos y conexión de avisos">
        <button type="button" className="btn pri" onClick={() => act.layer({ type: 'person' })}><Icon n="plus" />Agregar persona</button>
      </PageHead>
      <section className="card scroll">
        {data.people.length ? <table className="cards"><thead><tr><th>Persona</th><th>Rol</th><th>Área</th><th>A cargo</th><th>Telegram</th><th>Acceso</th></tr></thead>
          <tbody>{data.people.map((p) => <tr key={p.id} data-open tabIndex={0} style={p.active ? undefined : { opacity: 0.55 }}
            onClick={() => act.layer({ type: 'person', id: p.id })} onKeyDown={(e) => e.key === 'Enter' && act.layer({ type: 'person', id: p.id })}>
            <td><span className="cell"><Avatar name={p.name} /><span style={{ textAlign: 'left' }}><b>{p.name}</b><br /><span className="sub">{p.username ? `@${p.username}` : p.email || 'Sin usuario'}</span></span></span></td>
            <td data-l="Rol">{ROLE[p.role]}</td><td data-l="Área">{p.area || '—'}</td><td data-l="A cargo">{owned(p.name)}</td>
            <td data-l="Telegram"><span className={`badge ${p.telegram_chat_id ? 'ok' : 'warn'}`}>{p.telegram_chat_id ? 'Conectado' : 'Pendiente'}</span></td>
            <td data-l="Acceso"><span className={`badge ${!p.active ? '' : p.has_password ? 'ok' : 'info'}`}>{!p.active ? 'Desactivada' : p.has_password ? 'Con cuenta' : 'Sin cuenta'}</span></td></tr>)}</tbody></table>
          : <div className="empty"><h3>Sin personas</h3>Agregue a quienes pagan o reciben avisos.</div>}
      </section>
    </>
  );
}

export function PersonForm({ data, person, onClose, act }) {
  const [v, setV] = useState({ name: person?.name ?? '', username: person?.username ?? '', email: person?.email ?? '', role: person?.role ?? 'responsable', area: person?.area ?? '', chatId: person?.telegram_chat_id ?? '' });
  const [reassign, setReassign] = useState('');
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  const form = useSubmit(() => act.submit(() => api(person ? `/people/${person.id}` : '/people', v, person ? 'PUT' : 'POST'), { title: `${v.name} ${person ? 'actualizada' : 'agregada'}`, desc: ROLE[v.role] }));
  const run = async (fn) => { try { await fn(); } catch (e) { form.setError(e.message); } };
  const owned = person ? data.subs.filter((s) => s.active && s.owner === person.name).length : 0;
  const invite = () => run(async () => {
    const { token } = await api(`/people/${person.id}/invite`, {});
    act.layer({ type: 'share', title: `Invitación para ${person.name}`, url: `${location.origin}/#invitacion=${token}`, help: 'Sirve una sola vez y vence en 7 días. Envíela por un canal privado.' });
  });
  const connect = () => run(async () => {
    const { url, code } = await api(`/people/${person.id}/telegram`, {});
    act.layer({ type: 'share', title: `Conectar Telegram de ${person.name}`, url: url ?? `/start ${code}`, help: url ? 'La persona abre el enlace y toca “Iniciar”. Vence en 2 días.' : 'Falta el nombre del bot: la persona debe enviarle este mensaje al bot. Vence en 2 días.' });
  });
  const test = () => run(async () => { await api(`/people/${person.id}/test`, {}); act.notify({ title: 'Prueba enviada', desc: person.name }); });
  const toggle = () => run(() => act.submit(() => api(`/people/${person.id}/active`, { active: !person.active, reassignTo: reassign }), { title: `${person.name} ${person.active ? 'desactivada' : 'reactivada'}`, desc: 'Su historial se conserva' }));
  return (
    <Sheet title={person ? 'Editar persona' : 'Agregar persona'} sub={person ? ROLE[person.role] : 'Luego puede invitarla y conectar su Telegram'} onClose={onClose} {...form}>
      <Field label="Nombre completo" required maxLength={80} value={v.name} onChange={set('name')} />
      <div className="grid2">
        <Field label="Usuario" maxLength={30} autoCapitalize="none" pattern="[A-Za-z0-9._\-]{3,30}" value={v.username} onChange={set('username')} help="Con usuario o correo puede tener cuenta" />
        <Field label="Correo (opcional)" type="email" value={v.email} onChange={set('email')} />
      </div>
      <div className="grid2">
        <Select label="Rol" options={Object.entries(ROLE)} value={v.role} onChange={set('role')} />
        <Select label="Área" options={[['', 'Ninguna'], ...areasOf(data)]} value={v.area} onChange={set('area')} />
      </div>
      <Field label="Chat id de Telegram (opcional)" inputMode="numeric" pattern="-?\d+" value={v.chatId} onChange={set('chatId')} help="Más fácil: use “Conectar Telegram” después de guardar" />
      {person && <>
        <div className="group">Acciones</div>
        <div className="actions">
          <button type="button" className="btn" onClick={invite} disabled={!person.active || !(person.username || person.email)}>Crear invitación</button>
          <button type="button" className="btn" onClick={connect} disabled={!person.active}>Conectar Telegram</button>
          <button type="button" className="btn" onClick={test} disabled={!person.telegram_chat_id}>Enviar prueba</button>
        </div>
        <div className="group">{person.active ? 'Desactivar' : 'Reactivar'}</div>
        {person.active && owned > 0 && <Select label={`Reasignar sus ${owned} membresías a`} value={reassign} onChange={(e) => setReassign(e.target.value)}
          options={[['', 'Elija…'], ...data.people.filter((p) => p.active && p.id !== person.id).map((p) => p.name)]} />}
        <button type="button" className={`btn${person.active ? ' danger' : ''}`} onClick={toggle}>{person.active ? 'Desactivar persona' : 'Reactivar persona'}</button>
      </>}
    </Sheet>
  );
}

export function Share({ title, url, help, onClose }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); } };
  return (
    <Layer kind="modal" label={title} onClose={onClose}><Head title={title} onClose={onClose} />
      <div className="db"><Field label="Copie y envíe" readOnly value={url} onFocus={(e) => e.target.select()} help={help} /></div>
      <div className="df"><button type="button" className="btn" onClick={copy}>{copied ? 'Copiado' : 'Copiar'}</button><button type="button" className="btn pri" onClick={onClose}>Listo</button></div>
    </Layer>
  );
}

// ---------- importar Excel ----------
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function ImportForm({ onClose, act }) {
  const [file, setFile] = useState('');
  const [found, setFound] = useState(null);
  const [reading, setReading] = useState(false);
  const count = found?.nuevas.length ?? 0;
  const form = useSubmit(() => act.submit(() => api('/import', { file, preview: false }),
    { title: 'Excel importado', desc: plural(count, 'membresía nueva', 'membresías nuevas') }));
  const choose = async (e) => {
    const picked = e.target.files[0];
    setFound(null); setFile(''); form.setError('');
    if (!picked) return;
    if (picked.size > 3 * 1024 * 1024) return form.setError('El archivo pesa más de 3 MB');
    setReading(true);
    try {
      const data = await fileToDataUrl(picked);
      setFound(await api('/import', { file: data, preview: true }));
      setFile(data);
    } catch (err) { form.setError(err.message); }
    setReading(false);
  };
  const created = found && [['Áreas nuevas', found.areas], ['Formas de pago nuevas', found.metodos], ['Personas nuevas', found.personas]].filter(([, l]) => l.length);
  return (
    <Sheet title="Importar Excel" sub="Primero se muestra qué se va a crear" onClose={onClose} {...form}
      action={count ? `Importar ${plural(count, 'membresía', 'membresías')}` : 'Importar'} disabled={!count || reading}>
      <Field label="Archivo .xlsx" help="Primera hoja, con estas columnas: Área, Herramienta / cuenta, Uso, Frecuencia, Importe / umbral, Moneda, Fecha o condición, Tipo, Método de pago, Banco / emisor, Últimos 4 dígitos, Responsable">
        <input type="file" accept=".xlsx" onChange={choose} /></Field>
      {reading && <p className="sub" role="status">Leyendo…</p>}
      {found && <div aria-live="polite">
        <p><b>{plural(count, 'membresía nueva', 'membresías nuevas')}</b>{found.repetidas > 0 && ` · ${plural(found.repetidas, 'ya existía y no se toca', 'ya existían y no se tocan')}`}</p>
        {found.errores.length > 0 && <><div className="group">{plural(found.errores.length, 'fila no se importará', 'filas no se importarán')}</div>
          <div className="card">{found.errores.map((x) => <div className="row" key={x.row}><span className="t"><b>Fila {x.row}{x.name && ` · ${x.name}`}</b><small>{x.why}</small></span></div>)}</div></>}
        {created.map(([title, list]) => <div key={title}><div className="group">{title}</div><p>{list.join(', ')}</p></div>)}
        {count > 0 && <><div className="group">Membresías</div>
          <div className="card">{found.nuevas.map((s) => <div className="row" key={`${s.area}|${s.name}`}><span className="t"><b>{s.name}</b><small>{[s.area, s.owner].filter(Boolean).join(' · ')}</small></span></div>)}</div></>}
      </div>}
    </Sheet>
  );
}

// ---------- notificaciones ----------
export function RuleForm({ data, rule, onClose, act }) {
  const [v, setV] = useState(rule ? { ...rule, days: rule.days ?? 1, weekday: rule.weekday ?? 1, area: rule.area ?? '', min_amount: rule.min_amount ?? '', currency: rule.currency ?? 'COP' }
    : { name: '', kind: 'antes', days: 3, weekday: 1, hour: 8, audience: 'responsable', area: '', min_amount: '', currency: 'COP', active: 1 });
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  const form = useSubmit(() => act.submit(() => api(rule ? `/rules/${rule.id}` : '/rules', v, rule ? 'PUT' : 'POST'), { title: 'Regla guardada', desc: v.name }));
  const remove = async () => { try { await act.submit(() => api(`/rules/${rule.id}`, {}, 'DELETE'), { type: 'info', title: 'Regla eliminada', desc: rule.name }); } catch (e) { form.setError(e.message); } };
  return (
    <Sheet title={rule ? 'Editar regla' : 'Nueva regla'} sub="Cuándo avisa y a quién" onClose={onClose} {...form}
      left={rule && <button type="button" className="btn danger left" onClick={remove}>Eliminar</button>}>
      <Field label="Nombre" required maxLength={80} value={v.name} onChange={set('name')} />
      <div className="grid2">
        <Select label="Momento" value={v.kind} onChange={set('kind')} options={[['antes', 'Días antes'], ['vence', 'El día del cobro'], ['vencida', 'Si está vencida'], ['semanal', 'Resumen semanal']]} />
        <Select label="Hora" options={HOURS} value={v.hour} onChange={set('hour')} />
        {(v.kind === 'antes' || v.kind === 'vencida') && <Field label={v.kind === 'antes' ? 'Cuántos días antes' : 'Repetir cada (días)'} type="number" min="1" max="90" required value={v.days} onChange={set('days')} />}
        {v.kind === 'semanal' && <Select label="Día" options={WEEKDAYS.map((d, i) => [i + 1, d])} value={v.weekday} onChange={set('weekday')} />}
      </div>
      <Select label="A quién" options={Object.entries(AUDIENCE)} value={v.audience} onChange={set('audience')} />
      <div className="group">Filtros (opcional)</div>
      <Select label="Solo el área" options={[['', 'Todas'], ...areasOf(data)]} value={v.area} onChange={set('area')} />
      <div className="grid2">
        <Field label="Solo desde este valor" type="number" min="0" step="any" value={v.min_amount} onChange={set('min_amount')} />
        <Select label="Moneda" options={['COP', 'USD']} value={v.currency} onChange={set('currency')} />
      </div>
    </Sheet>
  );
}

const kindLabel = (k) => (k.startsWith('overdue') ? 'Vencido' : k === 'pre0' ? 'Vence hoy' : `${k.slice(3)} días antes`);

export function Alerts({ data, act }) {
  const [template, setTemplate] = useState(data.settings.template || data.settings.defaultTemplate);
  const [from, to] = (data.settings.quiet || '-').split('-');
  const [quiet, setQuiet] = useState({ from, to });
  const [token, setToken] = useState('');
  const example = urgentOf(data)[0] ?? data.subs.find((s) => s.active && s.next_due);
  const left = example ? daysBetween(data.today, example.next_due) : 0;
  const preview = () => {
    const estado = left < 0 ? `🚨 Vencido hace ${-left} días` : left === 0 ? '⚠️ Vence hoy' : `⚠️ Pago pendiente en ${left} días`;
    const vars = { estado, cuando: left < 0 ? `hace ${-left} días` : `en ${left} días`, herramienta: example.name, area: example.area, valor: money(example.est_amount, example.currency),
      fecha: example.next_due.split('-').reverse().join('/'), responsable: example.owner ?? '', tarjeta: example.last4 ? `Tarjeta ${example.bank ?? ''} ••${example.last4}\n` : '' };
    return template.replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(vars, k) ? vars[k] : m));
  };
  const saveMessage = (e) => {
    e.preventDefault();
    const value = template === data.settings.defaultTemplate ? '' : template;
    act.run(() => api('/settings', { template: value, quiet: quiet.from !== '' && quiet.to !== '' ? `${quiet.from}-${quiet.to}` : '' }, 'PUT'), { title: 'Mensaje guardado', desc: 'Se usará en los próximos avisos' });
  };
  const saveToken = async (e) => {
    e.preventDefault();
    if (await act.run(() => api('/bot', { token }, 'PUT'), { title: 'Token guardado', desc: 'Quedó cifrado en el servidor' })) setToken('');
  };
  const runNow = () => act.run(async () => { const { sent } = await api('/notify/run', {}); act.notify({ type: 'info', title: `${sent} avisos enviados`, desc: 'Pendientes y fallidos de hoy' }); });
  const toggle = (r) => act.run(() => api(`/rules/${r.id}`, { ...r, active: !r.active }, 'PUT'));
  const hourOptions = [['', '—'], ...HOURS];
  return (
    <>
      <PageHead view="avisos" title="Notificaciones" sub="Cuándo, a quién y con qué mensaje avisa Telegram">
        <button type="button" className="btn" onClick={runNow}>Enviar pendientes ahora</button>
        <button type="button" className="btn pri" onClick={() => act.layer({ type: 'rule' })}><Icon n="plus" />Nueva regla</button>
      </PageHead>
      <div className="two"><div className="stack">
        <section className="card"><div className="ch"><h3>Reglas</h3></div>
          {data.rules.map((r) => <div className="row" key={r.id}>
            <button type="button" className="sw" role="switch" aria-checked={!!r.active} aria-label={`Activar ${r.name}`} onClick={() => toggle(r)} />
            <button type="button" className="t" style={{ textAlign: 'left' }} onClick={() => act.layer({ type: 'rule', id: r.id })}><b>{r.name}</b><small>{[ruleWhen(r), `${String(r.hour).padStart(2, '0')}:00`, AUDIENCE[r.audience], r.area, r.min_amount && `desde ${money(r.min_amount, r.currency)}`].filter(Boolean).join(' · ')}</small></button>
            <button type="button" className="btn sm" onClick={() => act.layer({ type: 'rule', id: r.id })}>Editar</button></div>)}
          {!data.rules.length && <div className="empty"><h3>Sin reglas</h3>Nadie recibirá avisos.</div>}
        </section>
        <section className="card"><div className="ch"><h3>Bot de Telegram</h3><span className="grow" /><span className={`badge ${data.settings.hasToken ? 'ok' : 'warn'}`}>{data.settings.hasToken ? `Token guardado${data.settings.botName ? ` · @${data.settings.botName}` : ''}` : 'Sin token en la app'}</span></div>
          <form className="pad" onSubmit={saveToken}>
            <Field label="Token de BotFather" type="password" autoComplete="off" required value={token} onChange={(e) => setToken(e.target.value)} help="Se guarda cifrado y no se vuelve a mostrar. Para cambiarlo, pegue uno nuevo." />
            <button className="btn">Guardar token</button></form></section>
        <section className="card scroll"><div className="ch"><h3>Registro de envíos</h3></div>
          {data.log.length ? <table><tbody>{data.log.map((l) => <tr key={l.id}><td className="sub">{dm(l.sent_at.slice(0, 10))}</td><td>{l.recipient}</td><td>{l.name} · {kindLabel(l.kind)}</td><td className="r"><span className={`badge ${l.ok ? 'ok' : 'bad'}`}>{l.ok ? 'Entregado' : 'Falló'}</span></td></tr>)}</tbody></table>
            : <div className="empty">Aún no se ha enviado ningún aviso</div>}</section>
      </div>
        <section className="card"><div className="ch"><h3>Mensaje y horario</h3></div>
          <form className="pad" onSubmit={saveMessage}>
            <Field label="Plantilla" help="Variables: {estado} {cuando} {herramienta} {area} {valor} {fecha} {responsable} {tarjeta}"><textarea rows={6} maxLength={600} value={template} onChange={(e) => setTemplate(e.target.value)} /></Field>
            <div className="grid2">
              <Select label="Silencio desde" options={hourOptions} value={quiet.from ?? ''} onChange={(e) => setQuiet({ ...quiet, from: e.target.value })} />
              <Select label="Silencio hasta" options={hourOptions} value={quiet.to ?? ''} onChange={(e) => setQuiet({ ...quiet, to: e.target.value })} />
            </div>
            <div className="actions"><button className="btn pri">Guardar</button><button type="button" className="btn" onClick={() => setTemplate(data.settings.defaultTemplate)}>Restaurar texto</button></div>
          </form>
          {example && <div className="chat"><div className="bubble">{preview()}</div>{example.kind === 'fijo' && <div className="tgbtn">Marcar pagado</div>}</div>}
        </section>
      </div>
    </>
  );
}

// ---------- catálogos y auditoría ----------
function Catalog({ data, kind, title, act }) {
  const [name, setName] = useState('');
  const [edit, setEdit] = useState(null);
  const add = async (e) => { e.preventDefault(); if (await act.run(() => api('/catalog', { kind, name }))) setName(''); };
  const rename = async (e) => { e.preventDefault(); if (await act.run(() => api(`/catalog/${edit.id}`, { name: edit.name }, 'PUT'))) setEdit(null); };
  const column = kind === 'area' ? 'area' : 'pay_method';
  return (
    <section className="card"><div className="ch"><h3>{title}</h3></div>
      {data.catalog.filter((c) => c.kind === kind).map((c) => {
        const used = data.subs.filter((s) => s[column] === c.name).length;
        return edit?.id === c.id
          ? <form className="row" key={c.id} onSubmit={rename}><input className="inline" aria-label="Nuevo nombre" autoFocus required maxLength={80} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /><button className="btn sm pri">Guardar</button><button type="button" className="btn sm" onClick={() => setEdit(null)}>Cancelar</button></form>
          : <div className="row" key={c.id}><span className="t"><b>{c.name}</b><small>{used} {used === 1 ? 'membresía' : 'membresías'}</small></span><button type="button" className="btn sm" onClick={() => setEdit(c)}>Renombrar</button>
            <button type="button" className="btn sm danger" disabled={used > 0} onClick={() => act.run(() => api(`/catalog/${c.id}`, {}, 'DELETE'))}>Quitar</button></div>;
      })}
      <form className="row" onSubmit={add}><input className="inline" aria-label={`Agregar a ${title}`} placeholder="Agregar…" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /><button className="btn sm">Agregar</button></form>
    </section>
  );
}

export function Settings({ data, act }) {
  const [audit, setAudit] = useState(null);
  const [q, setQ] = useState('');
  useEffect(() => { api('/audit').then(setAudit, () => setAudit([])); }, [data]);
  const rows = (audit ?? []).filter((a) => `${a.who} ${a.action} ${a.detail ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <PageHead view="ajustes" title="Catálogos y auditoría" sub="Listas de la app y quién cambió qué" />
      <div className="grid2 gap"><Catalog data={data} kind="area" title="Áreas" act={act} /><Catalog data={data} kind="metodo" title="Formas de pago" act={act} /></div>
      <section className="card"><div className="ch"><h3>Auditoría</h3></div>
        <div className="tools"><input placeholder="Filtrar…" aria-label="Filtrar auditoría" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {rows.length ? <div className="scroll"><table className="cards"><thead><tr><th>Cuándo</th><th>Quién</th><th>Acción</th><th>Detalle</th></tr></thead>
          <tbody>{rows.map((a) => <tr key={a.id}><td className="sub">{localTime(a.at)}</td><td data-l="Quién">{a.who}</td><td data-l="Acción">{a.action}</td><td data-l="Detalle">{a.detail || '—'}</td></tr>)}</tbody></table></div>
          : <div className="empty">{audit ? 'Sin registros' : 'Cargando…'}</div>}
      </section>
    </>
  );
}
