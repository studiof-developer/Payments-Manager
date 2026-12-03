import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadConfig, requireSecrets } from './config.js';
import { openDb } from './db.js';
import { todayBogota } from './dates.js';
import { bootstrap } from './bootstrap.js';
import { backupDb } from './backup.js';
import { createApp } from './server.js';
import { botToken } from './admin.js';
import { createTelegram } from './telegram.js';
import { startScheduler } from './scheduler.js';

const cfg = loadConfig();
try {
  requireSecrets(cfg);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

if (cfg.dbPath !== ':memory:') mkdirSync(dirname(cfg.dbPath), { recursive: true });
const db = openDb(cfg.dbPath);
console.log('Arranque inicial:', await bootstrap(db, cfg, todayBogota()));

// el token pegado en la app manda; el de la variable de entorno queda de respaldo
const telegram = createTelegram({ token: () => botToken(db, cfg.sessionSecret) || cfg.telegramToken });

createApp(db, {
  adminPassword: cfg.adminPassword, sessionSecret: cfg.sessionSecret, secureCookie: process.env.NODE_ENV === 'production', telegram,
}).listen(cfg.port, () => console.log(`Escuchando en :${cfg.port}`));

const backups = join(dirname(cfg.dbPath), 'backups');
startScheduler(db, telegram, {
  onDaily: (d, now) => backupDb(d, backups, todayBogota(now)),
});
