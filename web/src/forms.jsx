import { useState } from 'react';
import { addDays, api, canEdit, catalogOf, dm, dmy, fileToDataUrl, isAdmin, methodOf, money, monthName, nowTime, peopleOf, uniq } from './lib.js';
import { Badge, Card, Choice, Field, Head, Icon, Layer, Logo, Select, Sheet, useSubmit } from './ui.jsx';

const SWATCH = ['', '#5546d6', '#0f9d8a', '#e0851a', '#d6455f', '#2a78d6', '#1f1f29'];
const AUTO = 'Aviso automático';
const MONTHS = Array.from({ length: 12 }, (_, i) => [i + 1, monthName(`2026-${String(i + 1).padStart(2, '0')}`)]);

const BLANK = { name: '', plan: '', domain: '', logo: '', color: '', area: '', owner: '', est_amount: '', currency: 'COP', kind: 'fijo', frequency: 'mensual', due_day: '', due_month: 1, pay_method: '', bank: '', last4: '', use: '' };
const editable = (s) => Object.fromEntries(Object.keys(BLANK).map((k) => [k, (k === 'due_day' && s.frequency === 'variable' ? s.ref_day : s[k]) ?? BLANK[k]]));
const cleanDomain = (d) => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];

export function SubForm({ data, sub, copy, onClose, onSave, onArchive }) {
  const [v, setV] = useState(() => (sub ? editable(sub) : copy ? { ...editable(copy), name: `${copy.name} (copia)` } : BLANK));
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  const { error, setError, busy, submit } = useSubmit(() => onSave(sub, v, sub && editable(sub)));
  const file = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type) || f.size > 300 * 1024) return setError('El logo debe ser PNG, JPG o WebP de máximo 300 KB');
    const reader = new FileReader();
    reader.onload = () => { setError(''); set('logo')(reader.result); };
    reader.readAsDataURL(f);
  };
  const preview = { ...v, est_amount: +v.est_amount, domain: cleanDomain(v.domain), active: sub?.active ?? 1, next_due: sub?.next_due ?? null };
  return (
    <Sheet title={sub ? 'Personalizar membresía' : 'Nueva membresía'} sub="La vista previa cambia mientras escribe" onClose={onClose} submit={submit} error={error} busy={busy}
      left={sub && isAdmin(data) && <button type="button" className="btn danger left" onClick={() => onArchive(sub)}>{sub.active ? 'Archivar' : 'Restaurar'}</button>}>
      <div className="pv"><Card data={data} s={preview} /></div>
      <div className="group">Identidad</div>
      <Field label="Nombre" required maxLength={120} placeholder="Ej. Hostinger" value={v.name} onChange={set('name')} />
      <div className="grid2">
        <Field label="Plan o detalle" placeholder="Ej. VPS KVM 8" value={v.plan} onChange={set('plan')} />
        <Field label="Sitio web del proveedor" placeholder="hostinger.com" help="De aquí se toma el logo" value={v.domain} onChange={set('domain')} />
      </div>
      <div className="field"><span>Logo propio (opcional)</span>
        <label className="drop">{v.logo ? 'Cambiar imagen' : 'Subir imagen, máximo 300 KB'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={file} /></label>
        {v.logo && <button type="button" className="btn sm ghost" onClick={() => set('logo')('')}>Quitar logo</button>}
      </div>
      <div className="field"><span>Color de la tarjeta</span><div className="swatches">{SWATCH.map((c) => (
        <label key={c} title={c || 'Según el área'}><input type="radio" name="color" aria-label={c || 'Según el área'} checked={v.color === c} onChange={() => set('color')(c)} />
          <i style={{ '--c': c || 'conic-gradient(#2a78d6,#eb6834,#1baf7a,#2a78d6)' }} /></label>))}</div></div>
      <div className="group">Cobro</div>
      <div className="grid2">
        <Choice label="Área" required other="Nueva área…" options={catalogOf(data, 'area')} value={v.area} onChange={set('area')} />
        {isAdmin(data) && <Choice label="Responsable" other="Otra persona…" options={peopleOf(data)} value={v.owner} onChange={set('owner')} />}
        <Field label="Valor estimado" required={v.kind === 'fijo'} type="number" min={v.kind === 'fijo' ? '0.01' : '0'} step="any" value={v.est_amount} onChange={set('est_amount')} />
        <Select label="Moneda" options={['COP', 'USD']} value={v.currency} onChange={set('currency')} />
        <Select label="Tipo" options={[['fijo', 'Fijo'], ['variable', 'Variable']]} value={v.kind} onChange={set('kind')} />
        <Select label="Frecuencia" options={[['mensual', 'Mensual'], ['anual', 'Anual'], ['variable', 'Sin periodo fijo']]} value={v.frequency} onChange={set('frequency')} />
        <Field label={v.frequency === 'variable' ? 'Día de referencia (opcional)' : 'Día de cobro'} type="number" min="1" max="31" required={v.frequency !== 'variable'} value={v.due_day} onChange={set('due_day')} />
        {v.frequency === 'anual' && <Select label="Mes de cobro" options={MONTHS} value={v.due_month} onChange={set('due_month')} />}
      </div>
      <div className="group">Método de pago</div>
      <div className="grid2">
        <Field label="Banco o billetera" value={v.bank} onChange={set('bank')} />
        <Field label="Últimos 4 de la tarjeta" inputMode="numeric" pattern="\d{1,4}" maxLength={4} value={v.last4} onChange={set('last4')} />
      </div>
      <Choice label="Forma de pago" options={catalogOf(data, 'metodo')} value={v.pay_method} onChange={set('pay_method')} />
      <Field label="Para qué se usa" value={v.use} onChange={set('use')} />
    </Sheet>
  );
}

const RECEIPT_TYPES = 'application/pdf,image/png,image/jpeg,image/webp';
const tooBig = (f) => f.size > 3 * 1024 * 1024 || !RECEIPT_TYPES.split(',').includes(f.type);
const RECEIPT_ERROR = 'El comprobante debe ser PDF, PNG, JPG o WebP de máximo 3 MB';

function ReceiptInput({ file, onFile, onError }) {
  const pick = (e) => {
    const f = e.target.files[0];
    if (f && tooBig(f)) return onError(RECEIPT_ERROR);
    onError('');
    onFile(f ?? null);
  };
  return <div className="field"><span>Comprobante (opcional)</span><label className="drop">{file ? file.name : 'Adjuntar factura o captura, máximo 3 MB'}<input type="file" accept={RECEIPT_TYPES} onChange={pick} /></label></div>;
}

export function EditPayment({ data, payment, onClose, act }) {
  const [v, setV] = useState({ paidOn: payment.paid_on, paidTime: payment.paid_time ?? '', notifiedBy: payment.notified_by ?? '', paidBy: payment.paid_by, amount: String(payment.amount), method: payment.method ?? '', note: payment.note ?? '' });
  const [file, setFile] = useState(null);
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  const people = peopleOf(data);
  const form = useSubmit(() => act.submit(async () => {
    await api(`/payments/${payment.id}`, { ...v, amount: Number(v.amount) }, 'PUT');
    if (file) await api(`/payments/${payment.id}/receipt`, { name: file.name, data: await fileToDataUrl(file) });
  }, { title: 'Pago corregido', desc: payment.name }));
  return (
    <Sheet title="Corregir pago" sub={`${payment.name} · no cambia la próxima fecha`} onClose={onClose} {...form}>
      <div className="grid2">
        <Field label="Día del pago" type="date" required max={data.today} value={v.paidOn} onChange={set('paidOn')} />
        <Field label="Hora aproximada" type="time" value={v.paidTime} onChange={set('paidTime')} />
        <Choice label="Quién notificó" other="Otra persona…" options={[AUTO, ...people]} value={v.notifiedBy} onChange={set('notifiedBy')} />
        <Choice label="Quién hizo el pago" required other="Otra persona…" options={people} value={v.paidBy} onChange={set('paidBy')} />
        <Field label={`Valor (${payment.currency})`} type="number" min="0.01" step="any" required value={v.amount} onChange={set('amount')} />
        <Choice label="Método" options={catalogOf(data, 'metodo')} value={v.method} onChange={set('method')} />
      </div>
      <ReceiptInput file={file} onFile={setFile} onError={form.setError} />
      {payment.receipt_name && <p className="sub">Actual: {payment.receipt_name}. Si adjunta otro, lo reemplaza.</p>}
      <Field label="Nota" maxLength={300} value={v.note} onChange={set('note')} />
    </Sheet>
  );
}

export function PayForm({ data, sub, onClose, onPay }) {
  const cycle = sub.kind === 'fijo' ? sub.next_due : null;
  const people = peopleOf(data);
  const [v, setV] = useState(() => ({
    paidOn: data.today, paidTime: nowTime(), notifiedBy: AUTO, paidBy: sub.owner ?? '',
    amount: sub.kind === 'fijo' && sub.est_amount ? String(sub.est_amount) : '', method: methodOf(sub), note: '', nextDate: sub.suggestNext ?? '',
  }));
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  const [file, setFile] = useState(null);
  const methods = uniq([...data.subs.map(methodOf), ...catalogOf(data, 'metodo')]);
  const min = cycle ? addDays(cycle, 1) : [addDays(v.paidOn || data.today, 1), sub.next_due ?? ''].sort().pop();
  const { error, setError, busy, submit } = useSubmit(async () => onPay(sub, {
    ...v, amount: Number(v.amount), cycleDate: cycle ?? undefined, receipt: file ? { name: file.name, data: await fileToDataUrl(file) } : undefined,
    // sin cambios se deja que el servidor calcule según el día en que se pagó
    nextDate: v.nextDate && (v.nextDate !== sub.suggestNext || !sub.next_due) ? v.nextDate : undefined,
  }));
  return (
    <Sheet title={sub.kind === 'fijo' ? 'Ya se pagó' : 'Registrar cobro'} sub={`${sub.name} · ${cycle ? `vence el ${dm(cycle)}` : 'cobro variable'}`} onClose={onClose} submit={submit} error={error} busy={busy}>
      <div className="group">Cuándo</div>
      <div className="grid2">
        <Field label="Día del pago" type="date" required max={data.today} value={v.paidOn} onChange={set('paidOn')} />
        <Field label="Hora aproximada" type="time" required value={v.paidTime} onChange={set('paidTime')} />
      </div>
      <div className="group">Quiénes</div>
      <div className="grid2">
        <Choice label="Quién notificó" required other="Otra persona…" options={[AUTO, ...people]} value={v.notifiedBy} onChange={set('notifiedBy')} />
        <Choice label="Quién hizo el pago" required other="Otra persona…" options={people} value={v.paidBy} onChange={set('paidBy')} />
      </div>
      <div className="group">Cuánto</div>
      <div className="grid2">
        <Field label={`Valor pagado (${sub.currency})`} type="number" min="0.01" step="any" required value={v.amount} onChange={set('amount')} />
        <Choice label="Método" options={methods} value={v.method} onChange={set('method')} />
      </div>
      <ReceiptInput file={file} onFile={setFile} onError={setError} />
      <Field label="Nota (opcional)" maxLength={300} value={v.note} onChange={set('note')} />
      <div className="group">Siguiente cobro</div>
      <Field label="Próxima fecha a pagar" type="date" required={!!cycle} min={min} value={v.nextDate} onChange={set('nextDate')}
        help={sub.suggestNext ? 'Calculada según la frecuencia. Si la cambia, aplica solo a este próximo cobro.' : 'Sin periodo fijo: déjela vacía si no se sabe.'} />
    </Sheet>
  );
}

export const when = (p) => `${p.paid_on.split('-').reverse().join('/')}${p.paid_time ? ` · ~${p.paid_time}` : ''}`;

export function Detail({ data, sub, onClose, onEdit, onPay, onCopy }) {
  const history = data.payments.filter((p) => p.subscription_id === sub.id);
  const rows = [['Plan', sub.plan], ['Área', sub.area], ['Próximo cobro', dmy(sub.next_due)], ['Responsable', sub.owner], ['Método de pago', methodOf(sub)], ['Sitio', sub.domain], ['Uso', sub.use]];
  return (
    <Layer label={sub.name} onClose={onClose}>
      <Head title={<span className="cell"><Logo data={data} s={sub} />{sub.name}</span>} sub={`${sub.frequency} · ${sub.kind}`} onClose={onClose} />
      <div className="db">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <b style={{ fontSize: 26, letterSpacing: '-.03em' }}>{money(sub.est_amount, sub.currency)}</b><Badge s={sub} today={data.today} />
        </div>
        <div className="card">{rows.map(([a, b]) => <div className="row" key={a}><span className="t sub">{a}</span><span>{b || '—'}</span></div>)}</div>
        <h3 style={{ margin: '20px 0 8px' }}>Historial</h3>
        <div className="card">{history.map((p) => (
          <div className="row" key={p.id} style={p.voided_at ? { opacity: 0.5 } : undefined}>
            <div className="t"><b>{when(p)}</b><small>Pagó {p.paid_by}{p.notified_by ? ` · Notificó ${p.notified_by}` : ''}{p.note ? ` · ${p.note}` : ''}{p.voided_at ? ' · anulado' : ''}</small></div>
            <span className="amt">{money(p.amount, p.currency)}</span></div>
        ))}{!history.length && <div className="empty">Sin pagos todavía</div>}</div>
      </div>
      <div className="df">{isAdmin(data) && <button type="button" className="btn left" onClick={onCopy}>Duplicar</button>}
        {canEdit(data, sub) ? <><button type="button" className="btn" onClick={onEdit}>Editar</button><button type="button" className="btn pri" onClick={onPay} disabled={!sub.active}><Icon n="check" />Ya se pagó</button></>
          : <button type="button" className="btn pri" onClick={onClose}>Cerrar</button>}</div>
    </Layer>
  );
}
