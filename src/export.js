import ExcelJS from 'exceljs';

const SHEETS = {
  Membresías: [`SELECT name "Herramienta", area "Área", plan "Plan", kind "Tipo", frequency "Frecuencia", est_amount "Valor", currency "Moneda",
    next_due "Próximo cobro", owner "Responsable", pay_method "Forma de pago", bank "Banco", last4 "Últimos 4", use "Uso",
    CASE active WHEN 1 THEN 'Activa' ELSE 'Archivada' END "Estado" FROM subscription ORDER BY area, name`],
  Pagos: [`SELECT p.paid_on "Día", p.paid_time "Hora", s.name "Herramienta", s.area "Área", p.amount "Valor", p.currency "Moneda",
    p.paid_by "Pagó", p.notified_by "Notificó", p.method "Método", p.note "Nota", r.name "Comprobante",
    CASE WHEN p.voided_at IS NULL THEN 'Vigente' ELSE 'Anulado' END "Estado"
    FROM payment p JOIN subscription s ON s.id = p.subscription_id LEFT JOIN receipt r ON r.payment_id = p.id ORDER BY p.paid_on DESC, p.id DESC`],
};

export async function exportWorkbook(db) {
  const wb = new ExcelJS.Workbook();
  for (const [name, [sql]] of Object.entries(SHEETS)) {
    const query = db.prepare(sql);
    const headers = query.columns().map((c) => c.name);
    const ws = wb.addWorksheet(name);
    ws.addRow(headers).font = { bold: true };
    // exceljs escribe los textos como texto: un "=..." no se vuelve fórmula
    for (const row of query.all()) ws.addRow(headers.map((h) => row[h]));
    ws.columns.forEach((c) => { c.width = 18; });
  }
  return wb.xlsx.writeBuffer();
}
