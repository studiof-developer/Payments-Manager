export function loadConfig(env = process.env) {
  return {
    tz: 'America/Bogota',
    hour: 8,
    port: Number(env.PORT ?? 3000),
    telegramToken: env.TELEGRAM_TOKEN,
    adminPassword: env.ADMIN_PASSWORD,
    sessionSecret: env.SESSION_SECRET,
    dbPath: env.DB_PATH ?? './data/app.db',
    importXlsx: env.IMPORT_XLSX,
    adminChatId: env.ADMIN_CHAT_ID,
    adminName: env.ADMIN_NAME ?? 'Administrador',
  };
}

export function requireSecrets(cfg) {
  // ADMIN_PASSWORD es opcional: solo habilita la clave de recuperación
  const missing = [['SESSION_SECRET', cfg.sessionSecret]].filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) throw new Error(`Faltan variables de entorno: ${missing.join(', ')}`);
}
