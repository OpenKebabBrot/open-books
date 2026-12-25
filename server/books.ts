import type { DatabaseSync } from 'node:sqlite';
import { SHELVES, type Book, type LogEntry, type Shelf } from './db.ts';
import { Fail } from './fail.ts';
import { COVER, toIsbn13 } from './lookup.ts';


const MAX_BOOKS = 5000;
const FIELDS = ['isbn', 'title', 'author', 'pages', 'shelf', 'page', 'started', 'finished', 'rating', 'notes', 'color', 'cover'] as const;
const EMPTY: Omit<Book, 'id'> = {
  isbn: null, title: '', author: '', pages: null, shelf: 'want', page: 0, started: null, finished: null, rating: 0, notes: '', color: '#455c57', cover: null,
};

export const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });

const text = (label: string, max: number) => (v: unknown) => {
  if (typeof v !== 'string' || v.length > max) throw new Fail(400, `${label}: höchstens ${max} Zeichen.`);
  return v;
};
const int = (label: string, min: number, max: number) => (v: unknown) => {
  if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) throw new Fail(400, `${label}: Zahl von ${min} bis ${max}.`);
  return v as number;
};
const orNull = <T>(check: (v: unknown) => T) => (v: unknown) => (v === null || v === '' ? null : check(v));
const match = (label: string, re: RegExp) => (v: unknown) => {
  if (typeof v !== 'string' || !re.test(v)) throw new Fail(400, `${label} ist ungültig.`);
  return v;
};
const date = (v: unknown) => {
  const s = match('Datum', /^\d{4}-\d\d-\d\d$/)(v);
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(+d) || d.toISOString().slice(0, 10) !== s) throw new Fail(400, 'Datum ist ungültig.');
  return s;
};
const CHECK: { [K in (typeof FIELDS)[number]]: (v: unknown) => Book[K] } = {
  isbn: orNull((v) => {
    const isbn = typeof v === 'string' ? toIsbn13(v) : null;
    if (!isbn) throw new Fail(400, 'Die ISBN stimmt nicht.');
    return isbn;
  }),
  title: (v) => {
    const s = text('Titel', 300)(v).trim();
    if (!s) throw new Fail(400, 'Der Titel fehlt.');
    return s;
  },
  author: (v) => text('Autor', 200)(v).trim(),
  pages: orNull(int('Seitenzahl', 1, 20_000)),
  shelf: (v) => {
    if (!SHELVES.includes(v as Shelf)) throw new Fail(400, 'Dieses Regal gibt es nicht.');
    return v as Shelf;
  },
  page: int('Seite', 0, 20_000),
  started: orNull(date),
  finished: orNull(date),
  rating: int('Bewertung', 0, 5),
  notes: text('Notizen', 20_000),
  color: match('Farbe', /^#[\da-f]{6}$/i),
  cover: orNull(match('Cover', COVER)),
};

function merge<T extends Omit<Book, 'id'>>(old: T, input: Record<string, unknown>): T {
  const next: any = { ...old };
  for (const field of FIELDS) if (Object.hasOwn(input, field)) next[field] = CHECK[field](input[field]);
  if (next.pages && next.page > next.pages) throw new Fail(400, `Das Buch hat nur ${next.pages} Seiten.`);
  if (next.started && next.finished && next.finished < next.started) throw new Fail(400, 'Das Ende liegt vor dem Anfang.');
  return next;
}

const COLUMNS = `id, ${FIELDS.join(', ')}`;
export const listBooks = (db: DatabaseSync, user: number) =>
  db.prepare(`SELECT ${COLUMNS} FROM books WHERE user = ? ORDER BY id`).all(user) as unknown as Book[];
export const listLog = (db: DatabaseSync, user: number) =>
  db.prepare('SELECT l.book, l.day, l.pages FROM log l JOIN books b ON b.id = l.book WHERE b.user = ?').all(user) as unknown as LogEntry[];
export function getBook(db: DatabaseSync, user: number, id: number): Book {
  const book = db.prepare(`SELECT ${COLUMNS} FROM books WHERE user = ? AND id = ?`).get(user, id);
  if (!book) throw new Fail(404, 'Dieses Buch gibt es nicht mehr.');
  return book as unknown as Book;
}

function addLog(db: DatabaseSync, book: number, day: string, pages: number) {
  if (pages > 0) db.prepare('INSERT INTO log VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET pages = pages + excluded.pages').run(book, day, pages);
}

// Seitenstand nach unten korrigiert: zuletzt gezählte Seiten zurücknehmen.
// Bei einem beendeten Buch beginnt erneutes Lesen, das erste Lesen bleibt gezählt.
function takeBack(db: DatabaseSync, book: Book, pages: number) {
  const entries = db.prepare('SELECT day, pages FROM log WHERE book = ? AND day > ? ORDER BY day DESC').all(book.id, book.finished ?? '-') as { day: string; pages: number }[];
  const before = book.finished ? undefined : (db.prepare("SELECT day, pages FROM log WHERE book = ? AND day = ''").get(book.id) as { day: string; pages: number } | undefined);
  for (const entry of before ? [...entries, before] : entries) {
    const taken = Math.min(pages, entry.pages);
    db.prepare('UPDATE log SET pages = pages - ? WHERE book = ? AND day = ?').run(taken, book.id, entry.day);
    pages -= taken;
  }
  db.prepare('DELETE FROM log WHERE book = ? AND pages = 0').run(book.id);
}

function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function addBook(db: DatabaseSync, user: number, input: Record<string, unknown>): Book {
  const book = merge(EMPTY, { title: '', ...input });
  const { n } = db.prepare('SELECT count(*) n FROM books WHERE user = ?').get(user) as { n: number };
  if (n >= MAX_BOOKS) throw new Fail(400, 'Das Regal ist voll.');
  return transaction(db, () => {
    const { lastInsertRowid } = db
      .prepare(`INSERT INTO books (user, ${FIELDS.join(', ')}) VALUES (?, ${FIELDS.map(() => '?').join(', ')})`)
      .run(user, ...FIELDS.map((f) => book[f]));
    addLog(db, Number(lastInsertRowid), '', book.page);
    return getBook(db, user, Number(lastInsertRowid));
  });
}

export function changeBook(db: DatabaseSync, user: number, id: number, input: Record<string, unknown>): Book {
  const old = getBook(db, user, id);
  const book = merge(old, input);
  return transaction(db, () => {
    db.prepare(`UPDATE books SET ${FIELDS.map((f) => `${f} = ?`).join(', ')} WHERE id = ? AND user = ?`).run(...FIELDS.map((f) => book[f]), id, user);
    if (book.page < old.page) takeBack(db, old, old.page - book.page);
    else addLog(db, id, today(), book.page - old.page);
    return getBook(db, user, id);
  });
}

export function removeBook(db: DatabaseSync, user: number, id: number) {
  getBook(db, user, id);
  db.prepare('DELETE FROM books WHERE id = ? AND user = ?').run(id, user);
}
