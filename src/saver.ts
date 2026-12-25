// Änderungen an Büchern bleiben auf dem Gerät, bis der Server sie bestätigt hat.
import { useSyncExternalStore } from 'react';
import { ApiError, changeBook, type Book } from './api.ts';
import { print } from '../server/print.ts';

type Change = Partial<Book>;
// base: Fingerabdrücke der Werte, die der Server haben darf, ohne dass wir Fremdes überschreiben.
type Entry = { value: unknown; base: string[]; conflict?: boolean; seq?: number };
let seq = 0;
let owner = '';
let pending: Record<number, Record<string, Entry>> = {};
let errors: Record<number, string> = {};
const gone = new Set<number>();
let timer: ReturnType<typeof setTimeout> | undefined;
let chain: Promise<void> = Promise.resolve();
let version = 0;
let onSaved: (book: Book) => void = () => {};
let onStale: () => void = () => {};
const listeners = new Set<() => void>();

const same = (a: unknown, b: unknown) => print(a) === print(b);
const values = (entries: Record<string, Entry>) => Object.fromEntries(Object.entries(entries).map(([f, e]) => [f, e.value])) as Change;
export const changes = (id: number): Change => values(pending[id] ?? {});
export const errorOf = (id: number) => errors[id] ?? '';
export const conflictsOf = (id: number) => Object.entries(pending[id] ?? {}).filter(([, e]) => e.conflict).map(([f]) => f as keyof Book);
export const openIds = () => Object.keys(pending).map(Number);

// Je Feld ein eigener Schlüssel, damit sich zwei Tabs nichts gegenseitig löschen.
const prefix = (name: string) => `pending:${name}:`;
const slot = (id: number, field: string) => `${prefix(owner)}${id}:${field}`;
const slots = (start: string) => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((k) => k.startsWith(start));

function store(id: number, field: string) {
  const { value, base } = pending[id][field];
  try {
    localStorage.setItem(slot(id, field), JSON.stringify({ value, base }));
  } catch (e) {
    console.error(e); // Speicher voll: im laufenden Fenster geht trotzdem nichts verloren
  }
}

function forgetField(id: number, field: string) {
  const { value } = pending[id][field];
  delete pending[id][field];
  if (!Object.keys(pending[id]).length) delete pending[id];
  const kept = localStorage.getItem(slot(id, field));
  if (kept && same(JSON.parse(kept).value, value)) localStorage.removeItem(slot(id, field)); // sonst gehört es einem anderen Tab
}

function update() {
  version++;
  listeners.forEach((l) => l());
}

export const useSaver = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => version);

export function start(name: string, saved = onSaved, stale = onStale) {
  onSaved = saved;
  onStale = stale;
  if (owner === name) return;
  stop();
  owner = name;
  try {
    // Offenes aus der ersten Version übernehmen.
    for (const [id, change] of Object.entries(JSON.parse(localStorage.getItem(`pending:${name}`) ?? '{}') as Record<string, Change>))
      for (const [field, value] of Object.entries(change)) localStorage.setItem(slot(Number(id), field), JSON.stringify({ value, base: [] }));
    localStorage.removeItem(`pending:${name}`);
  } catch (e) {
    console.error(e);
  }
  for (const key of slots(prefix(name))) {
    const [id, field] = key.slice(prefix(name).length).split(':');
    try {
      (pending[Number(id)] ??= {})[field] = JSON.parse(localStorage.getItem(key)!);
    } catch {
      localStorage.removeItem(key);
    }
  }
  update();
}

// Vor einem Kontowechsel: nichts mehr senden, auf dem Gerät bleibt es liegen.
export function stop() {
  const name = owner;
  clearTimeout(timer);
  owner = '';
  pending = {};
  errors = {};
  gone.clear();
  update();
  return name;
}

export function save(id: number, change: Change, book: Book) {
  const entries = (pending[id] ??= {});
  for (const [field, value] of Object.entries(change)) {
    entries[field] = { ...(entries[field] ?? { base: [print(book[field as keyof Book])] }), value };
    store(id, field);
  }
  update();
  clearTimeout(timer);
  timer = setTimeout(flush, 700);
}

export function drop(id: number) {
  for (const key of slots(`${prefix(owner)}${id}:`)) localStorage.removeItem(key);
  delete pending[id];
  delete errors[id];
  gone.delete(id);
  update();
}

export function dropAll() {
  for (const key of slots(prefix(owner))) localStorage.removeItem(key);
  stop();
}

// Erst wegwerfen, wenn der Stand desselben Kontos das Buch wirklich nicht mehr enthält.
export function dropGone(books: Book[]) {
  for (const id of [...gone]) if (!books.some((b) => b.id === id)) drop(id);
  gone.clear();
}

// Widerspruch auflösen. book ist die Fassung, die gerade daneben zu sehen war.
export function resolve(id: number, book: Book, mine: boolean) {
  for (const field of conflictsOf(id)) {
    if (mine) {
      pending[id][field] = { value: pending[id][field].value, base: [print(book[field])] };
      store(id, field);
    } else forgetField(id, field);
  }
  update();
  void flush();
}

// Ob eine Anfrage ankam, weiß man bei Funkloch nicht: der gesendete Wert darf also schon dort stehen.
function prepare(id: number, fields: string[]) {
  const base: Record<string, string[]> = {};
  const change: Record<string, unknown> = {};
  const mine = ++seq;
  for (const field of fields) {
    const entry = pending[id][field];
    base[field] = entry.base;
    entry.seq = mine;
    change[field] = entry.value;
    const sent = print(entry.value);
    if (!entry.base.includes(sent)) entry.base = [...entry.base, sent];
    store(id, field);
  }
  return { change, body: { ...change, base }, mine };
}

function confirmed(id: number, change: Record<string, unknown>, book: Book, mine: number) {
  onSaved(book);
  for (const [field, value] of Object.entries(change)) {
    const entry = pending[id]?.[field];
    if (!entry || entry.seq !== mine) continue;
    if (same(entry.value, value)) forgetField(id, field);
    else {
      entry.base = [print(value)];
      store(id, field);
    }
  }
  if (!pending[id]) delete errors[id];
  update();
}

const sendable = (id: number) => Object.keys(pending[id] ?? {}).filter((f) => !pending[id][f].conflict);

async function sendBook(id: number) {
  const user = owner;
  const fields = sendable(id);
  if (!fields.length) return;
  delete errors[id];
  update();
  let stale = false;
  const attempt = async (part: string[]) => {
    const { change, body, mine } = prepare(id, part);
    try {
      const book = await changeBook(id, body);
      if (owner === user) confirmed(id, change, book, mine);
    } catch (e) {
      if (owner !== user) return;
      const status = e instanceof ApiError ? e.status : 0;
      // Ein ungültiges oder überholtes Feld darf die anderen nicht aufhalten.
      if ((status === 400 || status === 409) && part.length > 1) {
        for (const field of part) if (owner === user && pending[id]?.[field]) await attempt([field]);
        return;
      }
      if (status === 409) {
        const entry = pending[id]?.[part[0]];
        if (entry && same(entry.value, change[part[0]])) entry.conflict = stale = true;
        else if (entry) retry(700); // inzwischen weitergetippt
        return;
      }
      if (!pending[id]) return; // Buch gelöscht
      if (status === 404) gone.add(id);
      if (status === 404 || status === 401) stale = true;
      errors[id] = e instanceof Error ? e.message : 'Das hat nicht geklappt.';
      if (!status || status >= 500 || status === 429) retry(15_000);
    }
  };
  await attempt(fields);
  if (owner !== user) return;
  update();
  if (stale) onStale();
}

function retry(ms: number) {
  clearTimeout(timer);
  timer = setTimeout(flush, ms);
}

export function flush(): Promise<void> {
  clearTimeout(timer);
  chain = chain.then(async () => {
    for (const id of openIds()) await sendBook(id);
  });
  return chain;
}

// Beim Schließen der App nicht auf laufende Anfragen warten. Kommt keine Antwort an, wird beim nächsten Öffnen bestätigt.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  const user = owner;
  for (const id of openIds()) {
    const fields = sendable(id);
    if (!fields.length) continue;
    const { change, body, mine } = prepare(id, fields);
    changeBook(id, body, true).then((book) => owner === user && confirmed(id, change, book, mine), () => {});
  }
});
