import { todayBogota } from './dates.js';
import { handleUpdate, runDaily } from './telegram.js';

const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bogota', hour: '2-digit', hourCycle: 'h23' });

/** Cada 10 min desde `hour`: envía lo que las reglas tengan pendiente y reintenta lo fallido (el log evita duplicados). */
export const shouldRun = (now, lastRun, hour = 8, everyMs = 600_000) =>
  Number(hourFmt.format(now)) >= hour && (!lastRun || now - lastRun >= everyMs);

export function startScheduler(db, tg, { onDaily } = {}) {
  let lastRun = null;
  const tick = async () => {
    const now = new Date();
    // la hora de envío la pone cada regla
    if (!shouldRun(now, lastRun, 0)) return;
    lastRun = now;
    if (tg.ready()) await runDaily(db, tg, now);
    onDaily?.(db, now);
  };
  tick().catch(console.error);
  const timer = setInterval(() => tick().catch(console.error), 60_000);

  let stop = false;
  (async () => {
    let offset = 0;
    while (!stop) {
      if (!tg.ready()) { await new Promise((r) => setTimeout(r, 5000)); continue; }
      try {
        for (const u of await tg.getUpdates(offset)) {
          offset = u.update_id + 1;
          await handleUpdate(db, tg, u);
        }
      } catch (e) {
        console.error('Polling de Telegram:', e.message);
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  })();
  return () => { stop = true; clearInterval(timer); };
}
