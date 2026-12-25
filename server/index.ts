import { createApp } from './app.ts';
import { cleanUp } from './auth.ts';
import { today } from './books.ts';
import { dailyBackup, openDb } from './db.ts';

const PORT = Number(process.env.PORT ?? 8798);
const HOST = process.env.HOST ?? '127.0.0.1';
const DATA = process.env.DATA ?? 'data';

const db = openDb(DATA);
const { http, sweep } = createApp(db, DATA, process.env.PROXY_IP);

const daily = () => {
  cleanUp(db);
  dailyBackup(db, DATA, today()).catch((e) => console.error('Backup fehlgeschlagen', e));
};
daily();
setInterval(daily, 60 * 60 * 1000).unref();
setInterval(sweep, 60_000).unref();

// als PID 1 im Container sonst wirkungslos
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    db.close();
    process.exit(0);
  });

http.listen(PORT, HOST, () => console.log(`open-books auf http://${HOST}:${PORT}`));
