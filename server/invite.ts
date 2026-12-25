// Einladung ohne Oberfläche: node server/invite.ts [--admin | --reset NAME]
import { createInvite } from './auth.ts';
import { openDb } from './db.ts';

const [mode, name] = process.argv.slice(2);
const db = openDb(process.env.DATA ?? 'data');
let user: number | undefined;
if (mode === '--reset') {
  user = (db.prepare('SELECT id FROM users WHERE key = ?').get((name ?? '').normalize('NFKC').toLowerCase()) as { id: number } | undefined)?.id;
  if (!user) throw new Error('Dieses Konto gibt es nicht.');
} else if (mode && mode !== '--admin') throw new Error('Aufruf: node server/invite.ts [--admin | --reset NAME]');
console.log(`/#einladung=${createInvite(db, { user, admin: mode === '--admin' })}`);
db.close();
