import { useEffect, useRef, useState } from 'react';
import { canEdit, colorOf, logoSources, money, status } from './lib.js';

const PATHS = {
  home: '<path d="M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 10h18"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M8 3v4M16 3v4M3 10h18"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 8 2.5 8h-17S6 15 6 9M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.5-3.5 3-5.5 6.5-5.5s6 2 6.5 5.5M16 4.7a3.5 3.5 0 0 1 0 6.6M18 14.8c2 .8 3.2 2.6 3.5 5.2"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  up: '<path d="M12 16V5M7 9l5-5 5 5M5 20h14"/>',
  down: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  wallet: '<path d="M4 7h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7zm0 0 11-3v3M16 13h.01"/>',
  out: '<path d="M10 5H5v14h5M15 8l4 4-4 4M19 12H9"/>',
  mark: '<path d="M8 19V5h5a4.5 4.5 0 0 1 0 9h-1.5"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20c.8-3.8 3.7-6 7.5-6s6.7 2.2 7.5 6"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
};
export const Icon = ({ n }) => <svg viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: PATHS[n] }} />;

const initials = (n) => String(n || '?').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
const PEOPLE = ['#7c6bff', '#e255c4', '#0fa6a0', '#ee8a1f', '#2a78d6', '#d8455f'];
export const Avatar = ({ name }) => (
  <span className="av" title={name} style={{ '--c': PEOPLE[[...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % PEOPLE.length] }}>{initials(name)}</span>
);

/** Logo propio; si no, el icono del sitio del proveedor; si no carga, las iniciales. */
export function Logo({ data, s, big }) {
  const sources = s.logo ? [s.logo] : logoSources(s.domain);
  const [state, setState] = useState({ bad: [] });
  const src = sources.find((u) => !state.bad.includes(u));
  return (
    <span className={`logo${big ? ' big' : ''}`} style={{ '--c': colorOf(data, s) }}>
      {initials(s.name)}
      {src && <img key={src} src={src} alt="" referrerPolicy="no-referrer" className={state.ok === src ? 'ok' : ''}
        onLoad={() => setState((x) => ({ ...x, ok: src }))} onError={() => setState((x) => ({ ...x, bad: [...x.bad, src] }))} />}
    </span>
  );
}

export function Badge({ s, today }) {
  const [c, t] = status(s, today);
  return <span className={`badge ${c}`}>{t}</span>;
}

export function Card({ data, s, onOpen, onEdit, onPay }) {
  const per = s.frequency === 'anual' ? 'año' : s.frequency === 'mensual' ? 'mes' : 'consumo';
  return (
    <article className="mcard" style={{ '--c': colorOf(data, s) }}>
      <button type="button" className="mtop" onClick={onOpen}><Logo data={data} s={s} big /><span><b>{s.name || 'Nombre'}</b><small>{s.plan || s.area}</small></span></button>
      <div className="mprice">{money(s.est_amount, s.currency)}<small> / {per}</small></div>
      <div className="mmeta"><Badge s={s} today={data.today} /><span className="sub">{s.next_due ? s.next_due.split('-').reverse().join('/') : ''}</span><span className="grow" />{s.owner && <Avatar name={s.owner} />}</div>
      {canEdit(data, s) && <div className="mact"><button type="button" className="btn sm" onClick={onEdit}>Personalizar</button><button type="button" className="btn sm pri" onClick={onPay} disabled={!s.active}>Ya se pagó</button></div>}
    </article>
  );
}

/** <dialog> nativo: atrapa el foco, cierra con Escape y devuelve el foco. */
export function Layer({ kind = 'drawer', label, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current, back = document.activeElement;
    d.showModal();
    return () => { d.close(); back?.focus?.(); };
  }, []);
  const outside = (e) => {
    if (e.target !== ref.current) return;
    const r = ref.current.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose();
  };
  return (
    <dialog ref={ref} className={kind} aria-label={label} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={outside}>
      {children}
    </dialog>
  );
}

export const Head = ({ title, sub, onClose }) => (
  <div className="dh"><div className="t"><h3>{title}</h3><span className="sub">{sub}</span></div>
    <button type="button" className="btn ico ghost" onClick={onClose} aria-label="Cerrar"><Icon n="x" /></button></div>
);

export const Field = ({ label, help, children, ...props }) => (
  <label className="field"><span>{label}</span>{children ?? <input {...props} />}{help && <small>{help}</small>}</label>
);

export const Select = ({ label, options, ...props }) => (
  <Field label={label}><select {...props}>{options.map((o) => { const [v, t] = Array.isArray(o) ? o : [o, o]; return <option key={v} value={v}>{t}</option>; })}</select></Field>
);

const OTHER = '__otro__';

/** Lista de valores conocidos con salida a "Otro…" para escribir uno nuevo. */
export function Choice({ label, value, onChange, options, other = 'Otro…', required }) {
  const [free, setFree] = useState(false);
  const all = value && !free && !options.includes(value) ? [value, ...options] : options;
  return (
    <div className="field">
      <label><span style={{ display: 'block', fontWeight: 550, marginBottom: 5, fontSize: 12.5 }}>{label}</span>
        <select value={free ? OTHER : value} required={required && !free}
          onChange={(e) => { const o = e.target.value === OTHER; setFree(o); onChange(o ? '' : e.target.value); }}>
          <option value="">{required ? 'Elija…' : '—'}</option>
          {all.map((o) => <option key={o}>{o}</option>)}
          <option value={OTHER}>{other}</option>
        </select></label>
      {free && <input aria-label={`${label}: escribir`} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Escriba aquí" autoFocus required={required} maxLength={80} style={{ marginTop: 8 }} />}
    </div>
  );
}

export function useSubmit(action) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await action(); } catch (err) { setError(err.message); setBusy(false); }
  };
  return { error, setError, busy, submit };
}

export const Sheet = ({ title, sub, onClose, submit, error, busy, left, action = 'Guardar', disabled, children }) => (
  <Layer label={title} onClose={onClose}>
    <form className="sheet" onSubmit={submit}>
      <Head title={title} sub={sub} onClose={onClose} />
      <div className="db">{error && <div className="err-box" role="alert">{error}</div>}{children}</div>
      <div className="df">{left}<button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={busy || disabled}>{busy ? 'Guardando…' : action}</button></div>
    </form>
  </Layer>
);
