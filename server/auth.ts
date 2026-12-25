import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import { Fail } from './fail.ts';

const derive = promisify<string, Buffer, number, object, Buffer>(scrypt);
const OPTIONS = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const DAY = 24 * 60 * 60 * 1000;
export const SESSION_DAYS = 365;
const INVITE_DAYS = 7;

// Jede Berechnung braucht 64 MB, deshalb nacheinander und mit kurzer Schlange.
const MAX_WAITING = 8;
let waiting = 0;
let queue: Promise<unknown> = Promise.resolve();
async function key(password: string, salt: Buffer): Promise<Buffer> {
  if (waiting >= MAX_WAITING) throw new Fail(503, 'Gerade ist viel los. Versuch es gleich noch einmal.');
  waiting++;
  const run = queue.then(() => derive(password.normalize('NFKC'), salt, 32, OPTIONS));
  queue = run.catch(() => {}).finally(() => waiting--);
  return run;
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}:${(await key(password, salt)).toString('base64')}`;
}

const DUMMY = `${Buffer.alloc(16).toString('base64')}:${Buffer.alloc(32).toString('base64')}`;
// Ohne Konto genauso lange rechnen, sonst verrät die Dauer, welche Namen es gibt.
export async function checkPassword(password: string, stored = DUMMY) {
  const [salt, hash] = stored.split(':').map((x) => Buffer.from(x, 'base64'));
  return timingSafeEqual(await key(password, salt), hash) && stored !== DUMMY;
}

// In der Datenbank stehen nur Hashes: ein Backup allein reicht nicht zum Anmelden.
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

export type User = { id: number; name: string; admin: number };

export function createSession(db: DatabaseSync, user: number) {
  const token = newToken();
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(digest(token), user, Date.now() + SESSION_DAYS * DAY);
  return token;
}

export function sessionUser(db: DatabaseSync, token: string): User | undefined {
  return db
    .prepare('SELECT u.id, u.name, u.admin FROM sessions s JOIN users u ON u.id = s.user WHERE s.token = ? AND s.expires > ?')
    .get(digest(token), Date.now()) as User | undefined;
}

export function renewSession(db: DatabaseSync, token: string) {
  db.prepare('UPDATE sessions SET expires = ? WHERE token = ?').run(Date.now() + SESSION_DAYS * DAY, digest(token));
}

export function endSession(db: DatabaseSync, token: string) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(digest(token));
}

export function createInvite(db: DatabaseSync, options: { user?: number; admin?: boolean } = {}) {
  const token = newToken();
  if (options.user) db.prepare('DELETE FROM invites WHERE user = ?').run(options.user); // nur der neueste Link gilt
  db.prepare('INSERT INTO invites VALUES (?, ?, ?, ?)').run(
    digest(token), options.user ?? null, options.admin ? 1 : 0, Date.now() + INVITE_DAYS * DAY);
  return token;
}

export function findInvite(db: DatabaseSync, token: string) {
  return db
    .prepare('SELECT i.user, i.admin, u.name FROM invites i LEFT JOIN users u ON u.id = i.user WHERE i.token = ? AND i.expires > ?')
    .get(digest(token), Date.now()) as { user: number | null; admin: number; name: string | null } | undefined;
}

export function useInvite(db: DatabaseSync, token: string) {
  return db.prepare('DELETE FROM invites WHERE token = ? AND expires > ?').run(digest(token), Date.now()).changes === 1;
}

export function cleanUp(db: DatabaseSync) {
  db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
  db.prepare('DELETE FROM invites WHERE expires <= ?').run(Date.now());
}
