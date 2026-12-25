import { backup, DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export type Shelf = 'want' | 'reading' | 'read' | 'wish';
export const SHELVES: readonly Shelf[] = ['want', 'reading', 'read', 'wish'];
export type Book = {
  id: number;
  isbn: string | null;
  title: string;
  author: string;
  pages: number | null;
  shelf: Shelf;
  page: number;
  started: string | null;
  finished: string | null;
  rating: number;
  notes: string;
  color: string;
  cover: string | null;
};
// day = '' heißt: schon vor dem Eintragen gelesen, zählt in keinem Zeitraum.
// again = so viele der Seiten gehören zum erneuten Lesen nach dem Beenden.
export type LogEntry = { book: number; day: string; pages: number; again?: number };

export function openDb(dir: string) {
  mkdirSync(join(dir, 'covers'), { recursive: true });
  mkdirSync(join(dir, 'backups'), { recursive: true });
  const db = new DatabaseSync(join(dir, 'books.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, key TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL, admin INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS invites (
      token TEXT PRIMARY KEY, user INTEGER REFERENCES users ON DELETE CASCADE,
      admin INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS books (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
      isbn TEXT, title TEXT NOT NULL, author TEXT NOT NULL, pages INTEGER, shelf TEXT NOT NULL,
      page INTEGER NOT NULL, started TEXT, finished TEXT, rating INTEGER NOT NULL,
      notes TEXT NOT NULL, color TEXT NOT NULL, cover TEXT);
    CREATE INDEX IF NOT EXISTS books_user ON books (user);
    CREATE TABLE IF NOT EXISTS log (
      book INTEGER NOT NULL REFERENCES books ON DELETE CASCADE, day TEXT NOT NULL, pages INTEGER NOT NULL,
      again INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (book, day));
  `);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('log') WHERE name = 'again'").get()) db.exec(`BEGIN; ALTER TABLE log ADD COLUMN again INTEGER NOT NULL DEFAULT 0;
    UPDATE log SET again = pages WHERE day > (SELECT finished FROM books WHERE books.id = log.book); COMMIT`);
  return db;
}

const KEEP = 14;
export async function dailyBackup(db: DatabaseSync, dir: string, day: string) {
  const folder = join(dir, 'backups');
  const file = `books-${day}.db`;
  const old = readdirSync(folder).filter((f) => /^books-.*\.db$/.test(f)).sort();
  if (old.includes(file)) return;
  // Erst unter anderem Namen: ein abgebrochenes Backup darf nicht als fertig gelten.
  const part = join(folder, 'part.tmp');
  rmSync(part, { force: true });
  await backup(db, part);
  renameSync(part, join(folder, file));
  for (const f of [...old, file].slice(0, -KEEP)) rmSync(join(folder, f));
}
