import { useCallback, useEffect, useRef, useState } from 'react';
import { Toaster, toast } from 'sonner';
import { api, AuthError, canEdit, dmy, isAdmin, methodOf, money, status, urgentOf } from './lib.js';
import { Alerts, ImportForm, PersonForm, ROLE, RuleForm, Settings, Share, Team } from './admin.jsx';
import { Detail, EditPayment, PayForm, SubForm } from './forms.jsx';
import { Head, Icon, Layer, Logo, useSubmit } from './ui.jsx';
import { ADMIN_NAV, NAV, VIEWS } from './views.jsx';

const KIND = { success: 'check', warn: 'info', error: 'info', info: 'bell' };
const ADMIN_VIEWS = { equipo: Team, avisos: Alerts, ajustes: Settings };
const viewFromHash = () => { const v = location.hash.slice(1); return Object.hasOwn(VIEWS, v) || Object.hasOwn(ADMIN_VIEWS, v) ? v : 'inicio'; };
const inviteFromHash = () => (location.hash.startsWith('#invitacion=') ? location.hash.slice(12) : null);

const FEATURES = [['bell', 'Avisos antes de cada vencimiento'], ['check', 'Quién pagó, cuándo y con qué soporte'], ['chart', 'Reportes y exportación a Excel']];

const Gate = ({ title, sub, onSubmit, error, action, busy, children }) => (
  <main className="gate">
    <section className="brand">
      <div className="who"><span className="mark"><Icon n="mark" /></span><span><b>Payments Manager</b><small>for Brands Clothing SAS</small></span></div>
      <div className="pitch"><h2>Cada pago,<br />a tiempo.</h2><p>Suscripciones y membresías de la empresa en un solo lugar.</p>
        <ul>{FEATURES.map(([i, t]) => <li key={i}><span><Icon n={i} /></span>{t}</li>)}</ul></div>
      <small className="foot">Uso interno · Brands Clothing SAS</small>
    </section>
    <section className="access"><form onSubmit={onSubmit}>
      <div className="who only-narrow"><span className="mark"><Icon n="mark" /></span><span><b>Payments Manager</b><small>for Brands Clothing SAS</small></span></div>
      <h1>{title}</h1><p className="sub">{sub}</p>
      {error && <div className="err-box" role="alert">{error}</div>}
      {children}
      <button className="btn pri" disabled={busy}>{busy ? 'Un momento…' : action}</button>
    </form></section>
  </main>
);

function Secret({ label, icon = 'lock', ...props }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="field"><label htmlFor={props.name}>{label}</label>
      <span className="input"><Icon n={icon} /><input id={props.name} type={shown ? 'text' : 'password'} required {...props} />
        <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={shown}><Icon n="eye" /></button></span></div>
  );
}

function Login({ onDone }) {
  const [v, setV] = useState({ user: '', password: '' });
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  const form = useSubmit(async () => { await api('/login', v); onDone(); });
  return (
    <Gate title="Iniciar sesión" sub="Entre con su usuario y contraseña" onSubmit={form.submit} error={form.error} busy={form.busy} action="Entrar">
      <div className="field"><label htmlFor="user">Usuario</label>
        <span className="input"><Icon n="user" /><input id="user" name="user" autoComplete="username" autoCapitalize="none" spellCheck="false" autoFocus value={v.user} onChange={set('user')} placeholder="Usuario o correo" /></span></div>
      <Secret label="Contraseña" name="password" autoComplete="current-password" value={v.password} onChange={set('password')} />
    </Gate>
  );
}

/** Formulario de contraseña nueva: lo usan la invitación y el primer ingreso. */
function NewPassword({ title, sub, action, save }) {
  const [v, setV] = useState({ password: '', again: '' });
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  const form = useSubmit(async () => {
    if (v.password !== v.again) throw new Error('Las contraseñas no coinciden');
    await save(v.password);
  });
  return (
    <Gate title={title} sub={sub} onSubmit={form.submit} error={form.error} busy={form.busy} action={action}>
      <Secret label="Contraseña nueva (mínimo 8 caracteres)" name="password" minLength={8} autoFocus autoComplete="new-password" value={v.password} onChange={set('password')} />
      <Secret label="Repítala" name="again" autoComplete="new-password" value={v.again} onChange={set('again')} />
    </Gate>
  );
}

function NoteDialog({ data, notes, id, act, onClose, onOpenNote, onUndo, onReadAll }) {
  const n = notes.find((x) => x.id === id);
  if (!n) return <Layer kind="modal" label="Notificaciones" onClose={onClose}><Head title="Notificaciones" onClose={onClose} /><div className="db empty"><h3>Sin notificaciones</h3>Aquí verá los avisos y cambios.</div></Layer>;
  const sub = data.subs.find((s) => s.id === n.sid);
  const queue = notes.filter((x) => x.id !== id);
  return (
    <Layer kind="modal" label={n.title} onClose={onClose}>
      <Head title={n.title} sub={`Hoy ${n.at}`} onClose={onClose} />
      <div className="db">
        <div className={`nd ${n.type}`}><span className="sni"><Icon n={KIND[n.type]} /></span><span>{n.desc}</span></div>
        {n.rows.length > 0 && <div className="card">{n.rows.map(([a, b]) => <div className="row" key={a}><span className="t sub">{a}</span><b>{b}</b></div>)}</div>}
        <h3 style={{ margin: '18px 0 8px' }}>En cola ({queue.length})</h3>
        <div className="card queue">{queue.map((x) => <button type="button" className="row" key={x.id} onClick={() => onOpenNote(x.id)}><span className={`dot${x.read ? '' : ' on'}`} /><span className="t"><b>{x.title}</b><small>{x.at} · {x.desc}</small></span></button>)}
          {!queue.length && <div className="empty">No hay más en la cola</div>}</div>
      </div>
      <div className="df"><button type="button" className="btn ghost left" onClick={onReadAll}>Marcar todo leído</button>
        {n.undo && <button type="button" className="btn" onClick={() => onUndo(n)}>Deshacer</button>}
        {sub?.active && canEdit(data, sub) ? <><button type="button" className="btn" onClick={() => act.open(sub)}>Ver membresía</button><button type="button" className="btn pri" onClick={() => act.pay(sub)}>Ya se pagó</button></>
          : <button type="button" className="btn pri" onClick={onClose}>Entendido</button>}</div>
    </Layer>
  );
}

function Palette({ data, act, nav, onClose }) {
  const [q, setQ] = useState('');
  const query = q.toLowerCase();
  const subs = query ? data.subs.filter((s) => s.active && s.name.toLowerCase().includes(query)) : [];
  const pages = nav.filter((n) => n[1].toLowerCase().includes(query));
  return (
    <Layer kind="modal" label="Buscar o ejecutar" onClose={onClose}><Head title="Buscar o ejecutar" onClose={onClose} />
      <div className="db"><div className="field"><input aria-label="Buscar" placeholder="Escriba una membresía o sección…" autoFocus value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="card">{pages.map(([k, t]) => <button type="button" className="row" key={k} onClick={() => act.go(k)}><span className="t">Ir a {t}</span></button>)}
          {subs.map((s) => <button type="button" className="row" key={s.id} onClick={() => act.open(s)}><Logo data={data} s={s} /><span className="t">{s.name}</span><span className="amt">{money(s.est_amount, s.currency)}</span></button>)}
          {!pages.length && !subs.length && <div className="empty">Sin coincidencias</div>}</div></div>
    </Layer>
  );
}

export default function App() {
  const [data, setData] = useState(null);
  const [auth, setAuth] = useState(true);
  const [pending, setPending] = useState(null);
  const [fail, setFail] = useState('');
  const [view, setView] = useState(viewFromHash);
  const [invite, setInvite] = useState(inviteFromHash);
  const [layer, setLayer] = useState(null);
  const [notes, setNotes] = useState([]);
  const [ui, setUi] = useState({ subs: { q: '', st: 'todas', area: '', sort: 'next_due', mode: 'cards' } });
  const nextId = useRef(0);
  const seeded = useRef(false);
  const undoRef = useRef(null);

  const close = useCallback(() => setLayer(null), []);

  const openNote = useCallback((id) => {
    if (id != null) { toast.dismiss(`n${id}`); setNotes((list) => list.map((n) => (n.id === id ? { ...n, read: true } : n))); }
    setLayer({ type: 'note', id });
  }, []);

  const notify = useCallback(({ type = 'success', title, desc = '', rows = [], undo = null, sid = null, silent = false }) => {
    const id = ++nextId.current;
    const note = { id, type, title, desc, rows, undo, sid, read: false, at: new Date().toTimeString().slice(0, 5) };
    setNotes((list) => [note, ...list].slice(0, 50));
    if (silent) return;
    const duration = type === 'error' ? 12000 : 7000;
    toast.custom(() => (
      <div className={`sn2 ${type}`}>
        <button type="button" className="snb" onClick={() => openNote(id)}><span className="sni"><Icon n={KIND[type]} /></span><span className="snt"><b>{title}</b><small>{desc}</small></span></button>
        {undo && <button type="button" className="btn sm" onClick={() => undoRef.current(note)}>Deshacer</button>}
        <button type="button" className="snx" onClick={() => toast.dismiss(`n${id}`)} aria-label="Cerrar"><Icon n="x" /></button>
        <i className="snp" style={{ animationDuration: `${duration}ms` }} />
      </div>
    ), { id: `n${id}`, duration });
  }, [openNote]);

  const load = useCallback(async () => {
    try {
      const state = await api('/state');
      setPending(state.mustChange ? state.me : null); setData(state.mustChange ? null : state); setAuth(true); setFail('');
    } catch (e) {
      if (e instanceof AuthError) { setAuth(false); setData(null); } else setFail(e.message);
    }
  }, []);

  const expired = (e) => { if (e instanceof AuthError) { setAuth(false); setLayer(null); return true; } return false; };

  /** Ejecuta una acción del servidor; los errores se muestran y la sesión vencida vuelve al ingreso. */
  const attempt = async (fn) => {
    try { await fn(); return true; } catch (e) {
      if (!expired(e)) notify({ type: 'error', title: 'No se pudo completar', desc: e.message });
      return false;
    }
  };

  // el toast conserva el primer render; la referencia apunta siempre al deshacer vigente
  undoRef.current = async (note) => {
    toast.dismiss(`n${note.id}`);
    setLayer(null);
    setNotes((list) => list.map((n) => (n.id === note.id ? { ...n, undo: null, read: true } : n)));
    await attempt(async () => { await note.undo(); await load(); notify({ type: 'info', title: 'Cambio deshecho', desc: note.title }); });
  };

  useEffect(() => { load(); }, [load]);
  // en el celular la barra inferior se desliza: la pestaña actual queda a la vista
  useEffect(() => { document.querySelector('.tabs [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [view, !!data]);
  useEffect(() => {
    const hash = () => { setInvite(inviteFromHash()); setView(viewFromHash()); scrollTo(0, 0); };
    const key = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setLayer({ type: 'palette' }); } };
    // al volver a la pestaña se refresca: Telegram pudo marcar pagos
    const back = () => { if (!document.hidden) load(); };
    addEventListener('hashchange', hash); addEventListener('keydown', key); document.addEventListener('visibilitychange', back);
    return () => { removeEventListener('hashchange', hash); removeEventListener('keydown', key); document.removeEventListener('visibilitychange', back); };
  }, [load]);

  useEffect(() => {
    if (!data || seeded.current) return;
    seeded.current = true;
    // el más urgente se agrega de último para que quede al frente; solo tres saltan en pantalla
    const pending = urgentOf(data).reverse();
    // un tick de espera: el Toaster aún no está montado en el primer render con datos
    setTimeout(() => pending.forEach((s, i) => {
      const [, text, group] = status(s, data.today);
      notify({
        type: group === 'vencida' ? 'error' : 'warn', sid: s.id, silent: i < pending.length - 3,
        title: `${s.name}: ${text.toLowerCase()}`, desc: [money(s.est_amount, s.currency), s.owner].filter(Boolean).join(' · '),
        rows: [['Vence', dmy(s.next_due)], ['Valor', money(s.est_amount, s.currency)], ['Responsable', s.owner || '—'], ['Método', methodOf(s) || '—']],
      });
    }), 50);
  }, [data, notify]);

  const restart = () => { seeded.current = false; setNotes([]); setData(null); setPending(null); setAuth(true); load(); };
  if (invite) return <NewPassword title="Active su cuenta" sub="Cree su contraseña para entrar" action="Activar mi cuenta"
    save={async (password) => { await api('/invite', { token: invite, password }); history.replaceState(null, '', location.pathname); setInvite(null); setView('inicio'); restart(); }} />;
  if (!auth) return <Login onDone={restart} />;
  if (pending) return <NewPassword title="Cambie su contraseña" sub={`${pending.name}, es su primer ingreso: cree una contraseña propia para continuar`} action="Guardar y entrar"
    save={async (password) => { await api('/password', { password }); location.hash = ''; restart(); }} />;
  if (!data) return <main className="login">{fail ? <div className="card pad"><p>{fail}</p><button type="button" className="btn" onClick={load}>Reintentar</button></div> : <p className="sub">Cargando…</p>}</main>;

  const act = {
    go: (v) => { setLayer(null); location.hash = v; },
    open: (s) => setLayer({ type: 'detail', id: s.id }),
    edit: (s) => setLayer({ type: 'sub', id: s?.id }),
    pay: (s) => setLayer({ type: 'pay', id: s.id }),
    voidPayment: (p) => attempt(async () => { await api(`/payments/${p.id}/void`, {}); await load(); notify({ type: 'info', title: 'Pago anulado', desc: `${p.name} · ${money(p.amount, p.currency)}`, sid: p.subscription_id }); }),
    layer: setLayer,
    notify,
    // para botones: el error sale como aviso. Para formularios (submit): el error se muestra dentro
    run: (fn, note) => attempt(async () => { await fn(); await load(); if (note) notify(note); }),
    submit: (fn, note) => guard(async () => { await fn(); await load(); setLayer(null); if (note) notify(note); }),
  };

  // propaga el error para mostrarlo dentro del formulario
  async function guard(fn) { try { return await fn(); } catch (e) { expired(e); throw e; } }
  const save = (sub, values, previous) => guard(async () => {
    let id = sub?.id;
    if (sub) await api(`/subs/${id}`, values, 'PUT');
    else ({ id } = await api('/subs', values));
    await load(); setLayer(null);
    notify({
      title: `${values.name} ${sub ? 'actualizada' : 'creada'}`, desc: money(+values.est_amount, values.currency), sid: id,
      rows: [['Área', values.area], ['Responsable', values.owner || '—'], ['Valor', money(+values.est_amount, values.currency)]],
      undo: sub ? () => api(`/subs/${id}`, previous, 'PUT') : () => api(`/subs/${id}/archive`, { archived: true }),
    });
  });
  const pay = (sub, body) => guard(async () => {
    const r = await api(`/subs/${sub.id}/pay`, body);
    await load(); setLayer(null);
    if (r.already) return notify({ type: 'info', title: `${sub.name}: ya estaba pagado`, desc: 'No se registró un segundo pago', sid: sub.id });
    notify({
      title: `${sub.name}: pago registrado`, desc: r.nextDue ? `Próximo cobro el ${dmy(r.nextDue)}` : 'Sin próxima fecha',
      rows: [['Valor', money(body.amount, sub.currency)], ['Cuándo', `${dmy(body.paidOn)} · ~${body.paidTime}`], ['Notificó', body.notifiedBy], ['Pagó', body.paidBy], ['Próxima fecha', dmy(r.nextDue)]],
      undo: () => api(`/payments/${r.paymentId}/void`, {}),
    });
  });
  const archive = (s) => attempt(async () => {
    const archived = !!s.active;
    await api(`/subs/${s.id}/archive`, { archived }); await load(); setLayer(null);
    notify({ title: `${s.name} ${archived ? 'archivada' : 'restaurada'}`, desc: 'El historial de pagos se conserva', undo: () => api(`/subs/${s.id}/archive`, { archived: !archived }) });
  });

  const theme = () => { const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = t; localStorage.theme = t; };
  const logout = () => attempt(async () => { await api('/logout', {}); toast.dismiss(); setLayer(null); setAuth(false); setData(null); });
  const unread = notes.filter((n) => !n.read).length;
  const late = data.subs.filter((s) => s.active && s.next_due && s.next_due < data.today).length;
  const navButton = ([k, t, i], label = t) => (
    <button type="button" className="nav" key={k} aria-current={view === k ? 'page' : undefined} onClick={() => act.go(k)}><Icon n={i} />{label}{k === 'membresias' && late > 0 && <span className="n">{late}</span>}</button>
  );
  const admin = isAdmin(data);
  const nav = admin ? [...NAV, ...ADMIN_NAV] : NAV;
  const shown = nav.some((n) => n[0] === view) ? view : 'inicio';
  const View = VIEWS[shown] ?? ADMIN_VIEWS[shown];
  const current = layer && data.subs.find((s) => s.id === layer.id);
  const byId = (list) => list?.find((x) => x.id === layer.id);

  return (
    <>
      <div className="app">
        <aside>
          <div className="org"><span className="mark"><Icon n="mark" /></span><div><b>Payments Manager</b><small>Brands Clothing SAS</small></div></div>
          {NAV.map((n) => navButton(n))}{admin && <><div className="sec">Administración</div>{ADMIN_NAV.map((n) => navButton(n))}</>}
          <div className="me"><div><b>{data.me.name}</b><small>{ROLE[data.me.role]}</small></div><button type="button" className="btn ico ghost" onClick={logout} aria-label="Salir" title="Salir"><Icon n="out" /></button></div>
        </aside>
        <div>
          <header>
            <button type="button" className="search" onClick={() => setLayer({ type: 'palette' })}><Icon n="search" /><span>Buscar<span className="hide"> o ejecutar…</span></span><kbd>Ctrl K</kbd></button>
            <span className="grow" />
            <button type="button" className="btn ico ghost bell" onClick={() => openNote((notes.find((n) => !n.read) ?? notes[0])?.id)} aria-label={`Ver notificaciones${unread ? `, ${unread} sin leer` : ''}`}><Icon n="bell" />{unread > 0 && <em>{unread}</em>}</button>
            <button type="button" className="btn ico ghost" onClick={theme} aria-label="Cambiar tema"><Icon n="moon" /></button>
            <button type="button" className="btn ico ghost only-mobile" onClick={logout} aria-label="Salir"><Icon n="out" /></button>
            {admin && <button type="button" className="btn pri" onClick={() => act.edit(null)} aria-label="Nueva membresía"><Icon n="plus" /><span className="hide">Nueva membresía</span></button>}
          </header>
          <main><div className="enter" key={shown}><View data={data} act={act} ui={ui} setUi={setUi} /></div></main>
        </div>
      </div>
      <nav className="tabs">{nav.map((n) => navButton(n, n[0] === 'membresias' ? 'Planes' : n[0] === 'avisos' ? 'Avisos' : n[1]))}</nav>
      {layer?.type === 'sub' && <SubForm key={`s${layer.id}-${layer.copy}`} data={data} sub={current} copy={data.subs.find((s) => s.id === layer.copy)} onClose={close} onSave={save} onArchive={archive} />}
      {layer?.type === 'payment' && byId(data.payments) && <EditPayment key={`e${layer.id}`} data={data} payment={byId(data.payments)} onClose={close} act={act} />}
      {layer?.type === 'person' && <PersonForm key={`u${layer.id}`} data={data} person={byId(data.people)} onClose={close} act={act} />}
      {layer?.type === 'import' && <ImportForm onClose={close} act={act} />}
      {layer?.type === 'rule' && <RuleForm key={`r${layer.id}`} data={data} rule={byId(data.rules)} onClose={close} act={act} />}
      {layer?.type === 'share' && <Share key={layer.url} title={layer.title} url={layer.url} help={layer.help} onClose={close} />}
      {layer?.type === 'pay' && current && <PayForm key={`p${layer.id}`} data={data} sub={current} onClose={close} onPay={pay} />}
      {layer?.type === 'detail' && current && <Detail key={`d${layer.id}`} data={data} sub={current} onClose={close} onEdit={() => act.edit(current)} onPay={() => act.pay(current)} onCopy={() => setLayer({ type: 'sub', copy: current.id })} />}
      {layer?.type === 'note' && <NoteDialog data={data} notes={notes} id={layer.id} act={act} onClose={close} onOpenNote={openNote} onUndo={(n) => undoRef.current(n)}
        onReadAll={() => { toast.dismiss(); setNotes((l) => l.map((n) => ({ ...n, read: true }))); close(); }} />}
      {layer?.type === 'palette' && <Palette data={data} act={act} nav={nav} onClose={close} />}
      <Toaster position="bottom-right" visibleToasts={3} mobileOffset={{ bottom: 76 }} />
    </>
  );
}
