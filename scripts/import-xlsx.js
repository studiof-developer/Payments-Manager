import { openDb } from '../src/db.js';
import { importXlsx } from '../src/importer.js';
import { todayBogota } from '../src/dates.js';
import { loadConfig } from '../src/config.js';

const [xlsx, dbPath = loadConfig().dbPath] = process.argv.slice(2);
if (!xlsx) { console.error('Uso: node scripts/import-xlsx.js <informe.xlsx> [base.db]'); process.exit(1); }
console.log(`Insertadas: ${await importXlsx(openDb(dbPath), xlsx, todayBogota())}`);
