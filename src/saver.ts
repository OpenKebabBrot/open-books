// Änderungen an Büchern bleiben auf dem Gerät, bis der Server sie bestätigt hat.
import { useSyncExternalStore } from 'react';
import { ApiError, changeBook, type Book } from './api.ts';

type Change = Partial<Book>;
let owner = '';
let waiting: Record<number, Change> = {};
let sending: Record<number, Change> = {};
let errors: Record<number, string> = {};
let timer: ReturnType<typeof setTimeout> | undefined;
let chain: Promise<void> = Promise.resolve();
let version = 0;
let onSaved: (book: Book) => void = () => {};
const listeners = new Set<() => void>();

export const changes = (id: number): Change => ({ ...sending[id], ...waiting[id] });
export const errorOf = (id: number) => errors[id] ?? '';
export const openIds = () => [...new Set([...Object.keys(sending), ...Object.keys(waiting)])].map(Number);

function update() {
  version++;
  const all = Object.fromEntries(openIds().map((id) => [id, changes(id)]));
  try {
    if (Object.keys(all).length) localStorage.setItem(`pending:${owner}`, JSON.stringify(all));
    else localStorage.removeItem(`pending:${owner}`);
  } catch (e) {
    console.error(e); // Speicher voll: im laufenden Fenster geht trotzdem nichts verloren
  }
  listeners.forEach((l) => l());
}

export const useSaver = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => version);

export function start(name: string, saved: (book: Book) => void) {
  onSaved = saved;
  if (owner === name) return;
  owner = name;
  sending = {};
  errors = {};
  try {
    waiting = JSON.parse(localStorage.getItem(`pending:${name}`) ?? '{}');
  } catch {
    waiting = {};
  }
  update();
}

export function save(id: number, change: Change) {
  waiting[id] = { ...waiting[id], ...change };
  update();
  clearTimeout(timer);
  timer = setTimeout(flush, 700);
}

export function drop(id: number) {
  delete waiting[id];
  delete sending[id];
  delete errors[id];
  update();
}

export function dropAll() {
  waiting = {};
  sending = {};
  errors = {};
  update();
  owner = '';
}

async function sendBook(id: number) {
  const change = waiting[id];
  if (!change) return;
  const user = owner;
  sending[id] = change;
  delete waiting[id];
  delete errors[id];
  update();
  const failed: Change = {};
  let error: unknown;
  let saved: Book | undefined;
  const attempt = async (part: Change) => {
    try {
      saved = await changeBook(id, part);
    } catch (e) {
      error = e;
      Object.assign(failed, part);
    }
  };
  await attempt(change);
  const fields = Object.entries(change);
  if (error instanceof ApiError && error.status === 400 && fields.length > 1) {
    // Ein ungültiges Feld darf die anderen nicht aufhalten.
    for (const key of Object.keys(failed)) delete failed[key as keyof Book];
    error = undefined;
    for (const [key, value] of fields) await attempt({ [key]: value });
  }
  if (owner !== user || !sending[id]) return; // abgemeldet oder Buch gelöscht
  if (saved) onSaved(saved);
  delete sending[id];
  if (error && !(error instanceof ApiError && error.status === 404)) {
    waiting[id] = { ...failed, ...waiting[id] };
    errors[id] = error instanceof Error ? error.message : 'Das hat nicht geklappt.';
    if (!(error instanceof ApiError) || !error.status || error.status >= 500 || error.status === 429) {
      clearTimeout(timer);
      timer = setTimeout(flush, 15_000);
    }
  }
  update();
}

export function flush(): Promise<void> {
  clearTimeout(timer);
  chain = chain.then(async () => {
    for (const id of Object.keys(waiting)) await sendBook(Number(id));
  });
  return chain;
}

// Beim Schließen der App nicht auf laufende Anfragen warten. Bestätigt wird beim nächsten Öffnen.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  for (const [id, change] of Object.entries(waiting)) changeBook(Number(id), change, true).catch(() => {});
});
