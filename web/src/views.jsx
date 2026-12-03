import { useState } from 'react';
import { addMonths, areaColor, canEdit, colorOf, dm, dmy, eventsOf, isAdmin, longDate, methodOf, money, monthlyOf, monthName, status, sumBy, uniq, urgentOf } from './lib.js';
import { Avatar, Badge, Card, Icon, Logo } from './ui.jsx';
import { when } from './forms.jsx';

export const NAV = [['inicio', 'Inicio', 'home'], ['membresias', 'Membresías', 'layers'], ['pagos', 'Pagos', 'card'], ['calendario', 'Calendario', 'cal'], ['reportes', 'Reportes', 'chart']];
export const ADMIN_NAV = [['equipo', 'Equipo', 'users'], ['avisos', 'Notificaciones', 'bell'], ['ajustes', 'Catálogos', 'sliders']];

export function PageHead({ view, title, sub, children }) {
  return (
    <div className="head"><div className="hi"><span className="hicon"><Icon n={[...NAV, ...ADMIN_NAV].find((n) => n[0] === view)[2]} /></span><div><h1>{title}</h1><p>{sub}</p></div></div>{children}</div>
  );
}

const Seg = ({ label, options, value, onChange }) => (
  <span className="seg" role="group" aria-label={label}>{options.map(([k, t]) => <button type="button" key={k} aria-pressed={value === k} onClick={() => onChange(k)}>{t}</button>)}</span>
);

const short = (n) => new Intl.NumberFormat('es-CO', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

const Kpi = ({ color, icon, label, value, note }) => (
  <div className="kpi" style={{ '--c': color }}><i><Icon n={icon} /></i><span>{label}</span><b>{value}</b><small>{note}</small></div>
);

function Home({ data, act }) {
  const [cur, setCur] = useState('COP');
  const live = data.subs.filter((s) => s.active);
  const urgent = urgentOf(data);
  const dateless = live.filter((s) => !s.next_due);
  const valid = data.payments.filter((p) => !p.voided_at);
  const month = data.today.slice(0, 7);
  const paid = sumBy(valid.filter((p) => p.paid_on.startsWith(month)));
  const due = sumBy(urgent, 'est_amount');
  const fixed = sumBy(live.map((s) => ({ currency: s.currency, amount: monthlyOf(s) })));
  const late = urgent.filter((s) => s.next_due < data.today).length;
  const listeners = data.listeners;
  const setup = isAdmin(data) ? [
    !listeners && ['Nadie recibe avisos todavía', 'Conecte el Telegram de al menos una persona.', 'equipo'],
    !data.settings.hasToken && ['El bot no está configurado en la app', 'Pegue el token en Notificaciones (o use la variable del servidor).', 'avisos'],
    data.people.some((p) => p.active && !p.telegram_chat_id) && listeners > 0 && ['Hay personas sin Telegram', data.people.filter((p) => p.active && !p.telegram_chat_id).map((p) => p.name).join(', '), 'equipo'],
  ].filter(Boolean) : [];
  const areas = uniq(live.map((s) => s.area))
    .map((a) => [a, live.filter((s) => s.area === a && s.currency === cur).reduce((t, s) => t + monthlyOf(s), 0)])
    .filter(([, v]) => v > 0);
  const total = areas.reduce((t, x) => t + x[1], 0);
  let acc = 0;
  const stops = areas.map(([a, v]) => { const from = acc; acc += (v / total) * 100; return `${areaColor(data, a)} ${from}% ${Math.max(from, acc - 0.7)}%, var(--panel) 0 ${acc}%`; }).join(',');
  const trend = [-5, -4, -3, -2, -1, 0].map((i) => { const m = addMonths(month, i); return [m, sumBy(valid.filter((p) => p.paid_on.startsWith(m)))[cur]]; });
  const top = Math.max(1, ...trend.map((x) => x[1]));
  const queueRow = (s) => (
    <div className="row pago" key={s.id}><Logo data={data} s={s} />
      <button type="button" className="t" onClick={() => act.open(s)} style={{ textAlign: 'left' }}><b>{s.name}</b><small>{[dm(s.next_due), s.owner, methodOf(s)].filter(Boolean).join(' · ')}</small></button>
      <span className="hide"><Badge s={s} today={data.today} /></span><span className="amt">{money(s.est_amount, s.currency)}</span>
      {canEdit(data, s) && <button type="button" className="btn sm pri" onClick={() => act.pay(s)}>{s.kind === 'fijo' ? 'Ya se pagó' : 'Registrar'}</button>}</div>
  );
  return (
    <>
      <section className="hero"><div className="t"><h1>Control de pagos</h1><p>{longDate(data.today)} · {urgent.length ? `${urgent.length} pagos en la mira` : 'sin pagos urgentes'}</p></div>
        <div className="total"><small>Por pagar en 5 días</small>{money(due.COP, 'COP')}<small>+ {money(due.USD, 'USD')}</small></div>
        <button type="button" className="btn pri" onClick={() => act.go('membresias')}>Revisar membresías</button></section>
      <div className="kpis">
        <Kpi color="#e5484d" icon="info" label="Vencidas" value={late} note={late ? 'Requieren acción hoy' : 'Todo al día'} />
        <Kpi color="#12a06a" icon="check" label={`Pagado en ${monthName(month)}`} value={money(paid.COP, 'COP')} note={`+ ${money(paid.USD, 'USD')}`} />
        <Kpi color="#5b45e0" icon="wallet" label="Gasto fijo mensual" value={money(fixed.COP, 'COP')} note={`+ ${money(fixed.USD, 'USD')}`} />
        <Kpi color="#e0851a" icon="bell" label="Reciben avisos" value={listeners} note={listeners ? `${live.length} membresías activas` : 'Configure Telegram'} />
      </div>
      <div className="two"><div className="stack">
        <section className="card"><div className="ch"><h3>Cola de pagos</h3><span className="grow" /><button type="button" className="btn sm ghost" onClick={() => act.go('membresias')}>Ver todas</button></div>
          {urgent.map(queueRow)}{!urgent.length && <div className="empty"><h3>Todo al día</h3>No hay pagos en los próximos 5 días.</div>}</section>
        {dateless.length > 0 && <section className="card"><div className="ch"><h3>Cobros sin fecha</h3></div>{dateless.map(queueRow)}</section>}
        <section className="card"><div className="ch"><h3>Pagado por mes · {cur}</h3><span className="grow" /><Seg label="Moneda" options={[['COP', 'COP'], ['USD', 'USD']]} value={cur} onChange={setCur} /></div>
          <div className="pad"><div className="trend">{trend.map(([m, v]) => <div key={m} className={m === month ? 'now' : ''}><b>{short(v)}</b><i style={{ height: Math.max(4, (v / top) * 118) }} /><small>{monthName(m, 'short')}</small></div>)}</div></div></section>
      </div><div className="stack">
        <section className="card"><div className="ch"><h3>Gasto fijo por área · {cur}</h3></div>
          {total > 0 ? <div className="pad donut"><div className="ring" style={{ background: `conic-gradient(${stops})` }} role="img" aria-label="Distribución por área"><div><b>{short(total)}</b><small>{cur} / mes</small></div></div>
            <div className="legend">{areas.map(([a, v]) => <div key={a}><i style={{ background: areaColor(data, a) }} /><span>{a}</span><b>{Math.round((v / total) * 100)} %</b></div>)}</div></div>
            : <div className="empty">Sin gasto fijo en {cur}</div>}</section>
        {setup.map(([title, text, view]) => <section className="card pad" key={title}><h3>{title}</h3><p className="sub">{text}</p><button type="button" className="btn sm" onClick={() => act.go(view)}>Resolver</button></section>)}
      </div></div>
    </>
  );
}

const Th = ({ k, sort, onSort, className, children }) => (
  <th className={className} aria-sort={sort === k ? 'ascending' : undefined}><button type="button" onClick={() => onSort(k)}>{children} ↕</button></th>
);

function Subs({ data, act, ui, setUi }) {
  const f = ui.subs;
  const set = (patch) => setUi((u) => ({ ...u, subs: { ...u.subs, ...patch } }));
  const rows = data.subs.filter((s) => {
    const group = status(s, data.today)[2];
    return (f.st === 'archivada' ? !s.active : s.active && (f.st === 'todas' || group === f.st)) && (!f.area || s.area === f.area)
      && `${s.name} ${s.plan ?? ''} ${s.owner ?? ''} ${s.last4 ?? ''}`.toLowerCase().includes(f.q.toLowerCase());
  }).sort((a, b) => (f.sort === 'est_amount' ? b.est_amount - a.est_amount : String(a[f.sort] ?? '9999').localeCompare(String(b[f.sort] ?? '9999'), 'es')));
  const total = sumBy(rows, 'est_amount');
  const th = { sort: f.sort, onSort: (sort) => set({ sort }) };
  return (
    <>
      <PageHead view="membresias" title="Membresías" sub="Cree, personalice y archive todo lo que paga la empresa">
        <Seg label="Vista" options={[['cards', 'Tarjetas'], ['table', 'Lista']]} value={f.mode} onChange={(mode) => set({ mode })} />
        {isAdmin(data) && <button type="button" className="btn" onClick={() => act.layer({ type: 'import' })}><Icon n="up" />Importar Excel</button>}
        {isAdmin(data) && <button type="button" className="btn pri" onClick={() => act.edit(null)}><Icon n="plus" />Nueva</button>}
      </PageHead>
      <section className="card">
        <div className="tools"><input placeholder="Buscar nombre, responsable o tarjeta…" aria-label="Buscar" value={f.q} onChange={(e) => set({ q: e.target.value })} />
          <Seg label="Estado" options={[['todas', 'Todas'], ['vencida', 'Vencidas'], ['pronto', 'Por vencer'], ['aldia', 'Al día'], ['sinfecha', 'Sin fecha'], ['archivada', 'Archivadas']]} value={f.st} onChange={(st) => set({ st })} />
          <select aria-label="Área" value={f.area} onChange={(e) => set({ area: e.target.value })}><option value="">Todas las áreas</option>{uniq(data.subs.map((s) => s.area)).map((a) => <option key={a}>{a}</option>)}</select></div>
        {!rows.length && (data.subs.length ? <div className="empty"><h3>Sin resultados</h3>Pruebe otro filtro.</div>
          : <div className="empty"><h3>Aún no hay membresías</h3>{isAdmin(data) ? 'Créelas una por una o impórtelas desde su Excel.' : 'El administrador todavía no las ha creado.'}</div>)}
        {rows.length > 0 && f.mode === 'cards' && <div className="gallery">{rows.map((s) => <Card key={s.id} data={data} s={s} onOpen={() => act.open(s)} onEdit={() => act.edit(s)} onPay={() => act.pay(s)} />)}</div>}
        {rows.length > 0 && f.mode === 'table' && <div className="scroll"><table className="cards"><thead><tr><Th k="name" {...th}>Nombre</Th><th>Estado</th><Th k="next_due" {...th}>Próximo cobro</Th><th>Responsable</th><th>Método</th><Th k="est_amount" className="r" {...th}>Valor</Th></tr></thead>
          <tbody>{rows.map((s) => <tr key={s.id} data-open tabIndex={0} onClick={() => act.open(s)} onKeyDown={(e) => e.key === 'Enter' && act.open(s)}>
            <td><span className="cell"><Logo data={data} s={s} /><span style={{ textAlign: 'left' }}><b>{s.name}</b><br /><span className="sub">{s.area} · {s.kind}</span></span></span></td>
            <td data-l="Estado"><Badge s={s} today={data.today} /></td><td data-l="Próximo cobro">{dmy(s.next_due)}</td>
            <td data-l="Responsable">{s.owner ? <span className="cell"><Avatar name={s.owner} />{s.owner}</span> : '—'}</td><td data-l="Método">{methodOf(s) || '—'}</td>
            <td data-l="Valor" className="r amt">{money(s.est_amount, s.currency)}</td></tr>)}</tbody></table></div>}
        {rows.length > 0 && <div className="foot">{rows.length} membresías · {money(total.COP, 'COP')} · {money(total.USD, 'USD')}</div>}
      </section>
    </>
  );
}

function VoidButton({ onConfirm }) {
  const [sure, setSure] = useState(false);
  return <button type="button" className="btn sm danger" onBlur={() => setSure(false)} onClick={() => (sure ? onConfirm() : setSure(true))}>{sure ? '¿Confirmar?' : 'Anular'}</button>;
}

function Payments({ data, act }) {
  const [q, setQ] = useState('');
  const [area, setArea] = useState('');
  const rows = data.payments.filter((p) => (!area || p.area === area) && `${p.name} ${p.paid_by} ${p.last4 ?? ''} ${p.paid_on}`.toLowerCase().includes(q.toLowerCase()));
  const total = sumBy(rows.filter((p) => !p.voided_at));
  return (
    <>
      <PageHead view="pagos" title="Pagos" sub="Cada pago con su día, su hora, quién notificó y quién pagó">
        <a className="btn" href="/api/export.xlsx" download><Icon n="down" />Exportar</a>
      </PageHead>
      <section className="card">
        <div className="tools"><input placeholder="Buscar concepto, persona, fecha…" aria-label="Buscar" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Área" value={area} onChange={(e) => setArea(e.target.value)}><option value="">Todas las áreas</option>{uniq(data.payments.map((p) => p.area)).map((a) => <option key={a}>{a}</option>)}</select></div>
        {rows.length ? <div className="scroll"><table className="cards"><thead><tr><th>Concepto</th><th>Cuándo</th><th>Notificó</th><th>Pagó</th><th>Método</th><th>Soporte</th><th className="r">Valor</th><th /></tr></thead>
          <tbody>{rows.map((p) => {
            const s = data.subs.find((x) => x.id === p.subscription_id);
            return <tr key={p.id} style={p.voided_at ? { opacity: 0.5 } : undefined}>
              <td><span className="cell"><Logo data={data} s={s} /><span style={{ textAlign: 'left' }}><b>{p.name}</b>{p.note && <><br /><span className="sub">{p.note}</span></>}</span></span></td>
              <td data-l="Cuándo">{when(p)}</td><td data-l="Notificó">{p.notified_by || '—'}</td>
              <td data-l="Pagó"><span className="cell"><Avatar name={p.paid_by} />{p.paid_by}</span></td><td data-l="Método">{p.method || methodOf(s) || '—'}</td>
              <td data-l="Soporte">{p.receipt_name ? <a className="badge info" href={`/api/payments/${p.id}/receipt`} download title={p.receipt_name}>Descargar</a> : <span className="badge warn">Falta</span>}</td>
              <td data-l="Valor" className="r amt">{money(p.amount, p.currency)}</td>
              <td data-l="" className="r">{p.voided_at ? <span className="badge">Anulado</span> : s && canEdit(data, s) && <span className="actions end"><button type="button" className="btn sm" onClick={() => act.layer({ type: 'payment', id: p.id })}>Corregir</button><VoidButton onConfirm={() => act.voidPayment(p)} /></span>}</td></tr>;
          })}</tbody></table></div> : <div className="empty"><h3>Sin pagos</h3>Cuando marque “Ya se pagó” aparecerá aquí.</div>}
        <div className="foot">{rows.length} registros · {money(total.COP, 'COP')} · {money(total.USD, 'USD')}</div>
      </section>
    </>
  );
}

function Calendar({ data, act }) {
  const [ym, setYm] = useState(data.today.slice(0, 7));
  const [y, m] = ym.split('-').map(Number);
  const first = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const events = eventsOf(data.subs, ym);
  return (
    <>
      <PageHead view="calendario" title="Calendario" sub="Dónde se concentran los cobros">
        <button type="button" className="btn" onClick={() => setYm(addMonths(ym, -1))}>Anterior</button>
        <b className="cal-title">{monthName(ym)} {y}</b>
        <button type="button" className="btn" onClick={() => setYm(addMonths(ym, 1))}>Siguiente</button>
      </PageHead>
      <section className="card cal" style={{ overflow: 'hidden' }}>
        {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((d) => <div className="dw" key={d}>{d}</div>)}
        {Array.from({ length: first }, (_, i) => <div key={`a${i}`} />)}
        {Array.from({ length: count }, (_, i) => {
          const date = `${ym}-${String(i + 1).padStart(2, '0')}`;
          return <div key={date} className={date === data.today ? 'today' : ''}><b>{i + 1}</b>{(events[date] ?? []).map((s) =>
            <button type="button" key={s.id} className="ev" style={{ '--c': colorOf(data, s) }} title={`${s.name} · ${money(s.est_amount, s.currency)}`} aria-label={`${s.name}, ${dm(date)}`} onClick={() => act.open(s)}>{s.name}</button>)}</div>;
        })}
        {Array.from({ length: (7 - ((first + count) % 7)) % 7 }, (_, i) => <div key={`z${i}`} />)}
      </section>
    </>
  );
}

const monthsBack = (month, n) => Array.from({ length: n }, (_, i) => addMonths(month, -i));

function Reports({ data }) {
  const [cur, setCur] = useState('COP');
  const valid = data.payments.filter((p) => !p.voided_at && p.currency === cur);
  const months = monthsBack(data.today.slice(0, 7), 12);
  const used = valid.filter((p) => months.includes(p.paid_on.slice(0, 7)));
  const areas = uniq(used.map((p) => p.area));
  const sum = (list) => list.reduce((t, p) => t + p.amount, 0);
  const rows = months.filter((m) => used.some((p) => p.paid_on.startsWith(m)));
  const people = uniq(used.map((p) => p.paid_by)).map((n) => [n, used.filter((p) => p.paid_by === n)]).sort((a, b) => sum(b[1]) - sum(a[1]));
  const missing = data.payments.filter((p) => !p.voided_at && !p.receipt_name).length;
  return (
    <>
      <PageHead view="reportes" title="Reportes" sub="Lo pagado en los últimos 12 meses">
        <Seg label="Moneda" options={[['COP', 'COP'], ['USD', 'USD']]} value={cur} onChange={setCur} />
        <a className="btn pri" href="/api/export.xlsx" download><Icon n="down" />Exportar a Excel</a>
      </PageHead>
      <section className="card"><div className="ch"><h3>Por mes y área · {cur}</h3></div>
        {rows.length ? <div className="scroll"><table><thead><tr><th>Mes</th>{areas.map((a) => <th key={a} className="r">{a}</th>)}<th className="r">Total</th></tr></thead>
          <tbody>{rows.map((m) => { const list = used.filter((p) => p.paid_on.startsWith(m)); return <tr key={m}><td className="cap">{monthName(m)} {m.slice(0, 4)}</td>{areas.map((a) => <td key={a} className="r amt">{money(sum(list.filter((p) => p.area === a)), cur)}</td>)}<td className="r amt">{money(sum(list), cur)}</td></tr>; })}</tbody></table></div>
          : <div className="empty">Sin pagos en {cur}</div>}</section>
      <div className="grid2 gap" style={{ marginTop: 18 }}>
        <section className="card"><div className="ch"><h3>Quién ha pagado · {cur}</h3></div>
          {people.map(([n, list]) => <div className="row" key={n}><Avatar name={n} /><span className="t"><b>{n}</b><small>{list.length} {list.length === 1 ? 'pago' : 'pagos'}</small></span><span className="amt">{money(sum(list), cur)}</span></div>)}
          {!people.length && <div className="empty">Sin datos</div>}</section>
        <section className="card pad"><h3>Soportes pendientes</h3><p className="sub">{missing ? `${missing} ${missing === 1 ? 'pago vigente no tiene' : 'pagos vigentes no tienen'} comprobante adjunto.` : 'Todos los pagos vigentes tienen comprobante.'}</p></section>
      </div>
    </>
  );
}

export const VIEWS = { inicio: Home, membresias: Subs, pagos: Payments, calendario: Calendar, reportes: Reports };
