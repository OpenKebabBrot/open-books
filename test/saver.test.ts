import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Book } from '../server/db.ts';
import { print } from '../server/print.ts';

// Browser und Server so weit nachgestellt, wie saver.ts sie braucht.
const kept = new Map<string, string>();
const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
Object.assign(globalThis, {
  document: doc,
  localStorage: {
    get length() { return kept.size; },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  },
});
let server: Record<string, unknown>;
let mode: 'ok' | 'weg' | 'antwort-weg' | 404;
let hold: Promise<void> | undefined;
globalThis.fetch = (async (_: string, init: RequestInit) => {
  await hold;
  const { base, ...change } = JSON.parse(init.body as string);
  if (mode === 'weg') throw new Error('Funkloch');
  if (mode === 404) return Response.json({ error: 'weg' }, { status: 404 });
  for (const [f, v] of Object.entries(change)) if (![...base[f], print(v)].includes(print(server[f]))) return Response.json({ error: 'überholt' }, { status: 409 });
  Object.assign(server, change);
  if (mode === 'antwort-weg') throw new Error('Funkloch');
  return Response.json(server);
}) as typeof fetch;

let n = 0;
let stale = 0;
const open = async (name = 'Anna') => {
  const saver = (await import(`../src/saver.ts?${n++}`)) as typeof import('../src/saver.ts');
  saver.start(name, () => {}, () => void stale++);
  return saver;
};
const book = () => ({ ...server }) as unknown as Book;
const ended: { stop: () => void }[] = [];
beforeEach(() => {
  ended.splice(0).forEach((s) => s.stop());
  kept.clear();
  server = { id: 1, title: 'Momo', notes: '', page: 0 };
  mode = 'ok';
  hold = undefined;
  stale = 0;
});
const device = async (name?: string) => {
  const s = await open(name);
  ended.push(s);
  return s;
};

test('offline getippt, anderes Gerät war schneller: nachfragen statt überschreiben', async () => {
  let a = await device();
  mode = 'weg';
  a.save(1, { notes: 'alt', title: 'Momo 2' }, book());
  await a.flush();
  a.stop(); // App beendet
  server.notes = 'neu von B';
  mode = 'ok';
  a = await device();
  await a.flush();
  assert.deepEqual([server.notes, server.title], ['neu von B', 'Momo 2']);
  assert.deepEqual(a.conflictsOf(1), ['notes']);
  assert.equal(stale, 1);
  assert.equal(a.changes(1).notes, 'alt');
  a.resolve(1, book(), true);
  await a.flush();
  assert.equal(server.notes, 'alt');
  assert.equal(kept.size, 0);
});

test('andere Fassung nehmen verwirft nur den Widerspruch', async () => {
  const a = await device();
  a.save(1, { notes: 'a' }, book());
  server.notes = 'b';
  await a.flush();
  a.resolve(1, book(), false);
  assert.deepEqual([a.openIds(), server.notes, kept.size], [[], 'b', 0]);
});

test('Antwort ging verloren, weitergetippt: kein falscher Widerspruch', async () => {
  const a = await device();
  mode = 'antwort-weg';
  a.save(1, { notes: 'eins' }, book());
  await a.flush();
  mode = 'ok';
  a.save(1, { notes: 'eins zwei' }, { ...book(), notes: '' });
  await a.flush();
  assert.deepEqual([server.notes, a.conflictsOf(1), kept.size], ['eins zwei', [], 0]);
});

test('während des Sendens weitergetippt und geschlossen', async () => {
  const a = await device();
  let go = () => {};
  hold = new Promise((r) => (go = r));
  a.save(1, { notes: 'eins' }, book());
  const running = a.flush();
  await new Promise((r) => setTimeout(r, 5));
  a.save(1, { notes: 'eins zwei' }, book());
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  doc.visibilityState = 'visible';
  go();
  await running;
  await a.flush();
  assert.deepEqual([server.notes, a.conflictsOf(1), kept.size], ['eins zwei', [], 0]);
});

test('zwei Tabs löschen sich nichts', async () => {
  const [one, two] = [await device(), await device()];
  mode = 'weg';
  one.save(1, { notes: 'aus Tab 1' }, book());
  two.save(1, { title: 'aus Tab 2' }, book());
  mode = 'ok';
  await two.flush();
  one.stop();
  assert.equal((await device()).changes(1).notes, 'aus Tab 1');
});

test('Kontowechsel und fremde Anmeldung lassen offene Änderungen liegen', async () => {
  const a = await device();
  mode = 404;
  a.save(1, { notes: 'Annas Notiz' }, book());
  await a.flush();
  assert.equal(stale, 1);
  a.stop();
  a.start('Ben');
  assert.deepEqual(a.openIds(), []);
  a.start('Anna');
  assert.equal(a.changes(1).notes, 'Annas Notiz');
  await a.flush();
  a.dropGone([]); // Stand desselben Kontos ohne das Buch
  assert.deepEqual([a.openIds(), kept.size], [[], 0]);
});

test('offene Änderung aus der ersten Version wird übernommen', async () => {
  kept.set('pending:Anna', JSON.stringify({ 1: { notes: 'von früher' } }));
  server.notes = 'inzwischen anders';
  const a = await device();
  await a.flush();
  assert.deepEqual([a.changes(1).notes, a.conflictsOf(1), kept.has('pending:Anna')], ['von früher', ['notes'], false]);
});

test('Hintergrund-Speichern räumt die alte Fehlermeldung weg', async () => {
  const a = await device();
  mode = 'weg';
  a.save(1, { notes: 'x' }, book());
  await a.flush();
  assert.notEqual(a.errorOf(1), '');
  mode = 'ok';
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  doc.visibilityState = 'visible';
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([server.notes, a.errorOf(1), a.openIds()], ['x', '', []]);
});
