import ExcelJS from 'exceljs';
import { nextDue } from './dates.js';

const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const HEADERS = {
  area: 'area', name: 'herramienta / cuenta', use: 'uso', freq: 'frecuencia', amount: 'importe / umbral',
  currency: 'moneda', fecha: 'fecha o condicion', tipo: 'tipo', pay: 'metodo de pago',
  bank: 'banco / emisor', last4: 'ultimos 4 digitos', owner: 'responsable',
};

export function parseFecha(raw, frequency) {
  const out = { due_day: null, due_month: null, ref_day: null };
  const s = norm(raw);
  let m;
  if (/^\d+$/.test(s)) out[frequency === 'variable' ? 'ref_day' : 'due_day'] = Number(s);
  else if ((m = s.match(/^(\d+)\s+([a-z]+)$/)) && MESES[m[2]]) Object.assign(out, { due_day: Number(m[1]), due_month: MESES[m[2]] });
  else if ((m = s.match(/umbral o (\d+)/))) out.ref_day = Number(m[1]);
  return out;
}

const cellValue = (cell) => {
  const v = cell.value;
  if (v && typeof v === 'object' && v.richText) return v.richText.map((t) => t.text).join('');
  return v ?? null;
};

/** Inserta las filas nuevas (clave área+nombre) y devuelve cuántas insertó. */
export async function importXlsx(db, path, today) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  const ws = wb.worksheets[0];
  const cols = {};
  ws.getRow(1).eachCell((c, i) => { cols[norm(cellValue(c))] = i; });
  const get = (row, key) => cellValue(row.getCell(cols[HEADERS[key]]));

  const ins = db.prepare(`INSERT OR IGNORE INTO subscription
    (area,name,use,kind,frequency,due_day,due_month,ref_day,est_amount,currency,pay_method,bank,last4,owner,next_due)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  let n = 0;
  ws.eachRow((row, i) => {
    if (i === 1 || !get(row, 'name')) return;
    const f = norm(get(row, 'freq'));
    const frequency = f === 'mensual' ? 'mensual' : f === 'anual' ? 'anual' : 'variable';
    const fecha = parseFecha(get(row, 'fecha'), frequency);
    const last4 = get(row, 'last4');
    n += Number(ins.run(
      get(row, 'area'), get(row, 'name'), get(row, 'use'),
      norm(get(row, 'tipo')) === 'fijo' ? 'fijo' : 'variable', frequency,
      fecha.due_day, fecha.due_month, fecha.ref_day,
      Number(get(row, 'amount')), String(get(row, 'currency')).toUpperCase(),
      get(row, 'pay'), get(row, 'bank'), last4 == null ? null : String(last4), get(row, 'owner'),
      nextDue({ frequency, ...fecha }, today),
    ).changes);
  });
  return n;
}
