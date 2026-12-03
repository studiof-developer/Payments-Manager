import ExcelJS from 'exceljs';
import { domainFor, ensureOwners, seedCatalog, tx } from './db.js';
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
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if (v.richText) return v.richText.map((t) => t.text).join('');
    return v.result ?? v.text ?? null; // fórmula o enlace
  }
  return v ?? null;
};

const MAX_ROWS = 2000;
const REQUIRED = ['area', 'name', 'freq', 'amount', 'currency', 'fecha', 'tipo'];
const text = (v) => String(v ?? '').trim().slice(0, 200);

function parseRow(get) {
  const area = text(get('area')), name = text(get('name'));
  if (!area) throw new Error('Falta el área');
  if (!name) throw new Error('Falta la herramienta o cuenta');
  const f = norm(get('freq'));
  const frequency = f === 'mensual' ? 'mensual' : f === 'anual' ? 'anual' : 'variable';
  const raw = get('fecha');
  const fecha = raw instanceof Date
    ? { due_day: frequency === 'variable' ? null : raw.getUTCDate(), due_month: frequency === 'anual' ? raw.getUTCMonth() + 1 : null, ref_day: frequency === 'variable' ? raw.getUTCDate() : null }
    : parseFecha(raw, frequency);
  const day = fecha.due_day ?? fecha.ref_day;
  if (day != null && !(day >= 1 && day <= 31)) throw new Error('El día debe estar entre 1 y 31');
  if (frequency === 'mensual' && !fecha.due_day) throw new Error('Falta el día de cobro (1 a 31)');
  if (frequency === 'anual' && !(fecha.due_day && fecha.due_month)) throw new Error('La fecha anual se escribe como “16 julio”');
  const amount = Number(get('amount') ?? 0);
  if (!(Number.isFinite(amount) && amount >= 0)) throw new Error('Importe: escriba solo el número');
  const currency = text(get('currency')).toUpperCase();
  if (!['USD', 'COP'].includes(currency)) throw new Error('La moneda debe ser USD o COP');
  const card = get('last4');
  const last4 = typeof card === 'number' ? String(card).padStart(4, '0') : text(card) || null;
  // nunca se guarda un número de tarjeta completo, y el mensaje no lo repite
  if (last4 && !/^\d{1,4}$/.test(last4)) throw new Error('De la tarjeta van solo los últimos 4 dígitos');
  return {
    area, name, use: text(get('use')) || null, kind: norm(get('tipo')) === 'fijo' ? 'fijo' : 'variable', frequency, ...fecha,
    est_amount: amount, currency, pay_method: text(get('pay')) || null, bank: text(get('bank')) || null, last4, owner: text(get('owner')) || null,
  };
}

/** Lee la primera hoja: filas válidas y filas con problema (con su número en Excel). */
function readRows(wb) {
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('El archivo no tiene hojas');
  const cols = {};
  ws.getRow(1).eachCell((c, i) => { cols[norm(cellValue(c))] = i; });
  const missing = REQUIRED.filter((k) => !cols[HEADERS[k]]).map((k) => HEADERS[k]);
  if (missing.length) throw new Error(`Faltan columnas en la primera fila: ${missing.join(', ')}`);
  if (ws.rowCount > MAX_ROWS) throw new Error(`Máximo ${MAX_ROWS} filas`);
  const rows = [], errors = [];
  ws.eachRow((row, i) => {
    const get = (key) => (cols[HEADERS[key]] ? cellValue(row.getCell(cols[HEADERS[key]])) : null);
    // sin área ni herramienta es una fila de totales o de notas
    if (i === 1 || (!text(get('name')) && !text(get('area')))) return;
    try { rows.push(parseRow(get)); } catch (e) { errors.push({ row: i, name: text(get('name')), why: e.message }); }
  });
  return { rows, errors };
}

const COLS = ['area', 'name', 'use', 'kind', 'frequency', 'due_day', 'due_month', 'ref_day', 'est_amount', 'currency', 'pay_method', 'bank', 'last4', 'owner'];
const key = (s) => String(s ?? '').trim().toLowerCase();

/** Inserta lo que no exista (área + nombre, sin distinguir mayúsculas), reutilizando la escritura ya conocida. */
function insertRows(db, rows, today) {
  const column = (sql) => db.prepare(sql).all().map((r) => r.v);
  const known = (values) => {
    const map = new Map(values.filter(Boolean).map((v) => [key(v), v]));
    return (v) => (v == null ? v : map.get(key(v)) ?? (map.set(key(v), v), v));
  };
  const area = known(column(`SELECT name v FROM catalog WHERE kind = 'area' UNION ALL SELECT area FROM subscription`));
  const method = known(column(`SELECT name v FROM catalog WHERE kind = 'metodo' UNION ALL SELECT pay_method FROM subscription`));
  const owner = known(column('SELECT name v FROM recipient'));
  const seen = new Set(db.prepare('SELECT area, name FROM subscription').all().map((s) => `${key(s.area)}|${key(s.name)}`));
  const add = db.prepare(`INSERT INTO subscription (${COLS},next_due,domain) VALUES (${[...COLS, 'n', 'd'].map(() => '?')})`);
  const added = [];
  for (const r of rows) {
    const id = `${key(r.area)}|${key(r.name)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const s = { ...r, area: area(r.area), pay_method: method(r.pay_method), owner: owner(r.owner) };
    add.run(...COLS.map((c) => s[c] ?? null), nextDue(s, today) ?? null, domainFor(s.name));
    added.push(s);
  }
  return added;
}

/** Importación del primer arranque o por consola: devuelve cuántas insertó. */
export async function importXlsx(db, path, today) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  const { rows } = readRows(wb);
  return tx(db, () => insertRows(db, rows, today).length);
}

class Preview extends Error {}

/** Importación desde la app: crea membresías, áreas, formas de pago y personas. Con preview no guarda nada. */
export async function importUpload(db, buffer, today, preview) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { throw new Error('No se pudo leer el archivo: debe ser un Excel .xlsx'); }
  const { rows, errors } = readRows(wb);
  const names = (kind) => db.prepare('SELECT name FROM catalog WHERE kind = ?').all(kind).map((r) => r.name);
  const people = () => db.prepare('SELECT name FROM recipient').all().map((r) => r.name);
  let result;
  try {
    tx(db, () => {
      const before = { area: names('area'), metodo: names('metodo'), people: people() };
      const added = insertRows(db, rows, today);
      seedCatalog(db);
      ensureOwners(db);
      const fresh = (now, old) => now.filter((n) => !old.includes(n));
      result = {
        nuevas: added.map((s) => ({ name: s.name, area: s.area, owner: s.owner })),
        repetidas: rows.length - added.length, errores: errors,
        areas: fresh(names('area'), before.area), metodos: fresh(names('metodo'), before.metodo), personas: fresh(people(), before.people),
      };
      if (preview) throw new Preview();
    });
  } catch (e) {
    if (!(e instanceof Preview)) throw e;
  }
  return result;
}
