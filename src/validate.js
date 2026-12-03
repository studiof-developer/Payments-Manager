export class Forbidden extends Error {
  constructor(message = 'No tiene permiso para esta acción') { super(message); }
}

export const str = (x, max = 300) => {
  const s = x == null ? '' : String(x).trim();
  if (s.length > max) throw new Error('Texto demasiado largo');
  return s;
};

const MAGIC = {
  'application/pdf': (b) => b.subarray(0, 4).toString() === '%PDF',
  'image/png': (b) => b.subarray(0, 4).toString('hex') === '89504e47',
  'image/jpeg': (b) => b.subarray(0, 3).toString('hex') === 'ffd8ff',
  'image/webp': (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP',
};
const MAX_RECEIPT = 3 * 1024 * 1024;

/** Comprobante {name, data: data-URL}. Se revisa el contenido, no solo el tipo declarado. */
export function receiptOf(r) {
  const m = /^data:([a-z/]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(r?.data ?? ''));
  const data = m && Buffer.from(m[2], 'base64');
  if (!m || !Object.hasOwn(MAGIC, m[1]) || data.length > MAX_RECEIPT || !MAGIC[m[1]](data)) {
    throw new Error('El comprobante debe ser PDF, PNG, JPG o WebP de máximo 3 MB');
  }
  return { name: str(r.name, 120).replace(/[\\/\r\n"]/g, '_') || 'comprobante', mime: m[1], data };
}
