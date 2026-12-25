import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server/app.ts';
import { createInvite } from '../server/auth.ts';
import { dailyBackup, openDb } from '../server/db.ts';

const dir = mkdtempSync(join(tmpdir(), 'open-books-'));
const db = openDb(dir);
const { http } = createApp(db, dir);
let base = '';
before(async () => {
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
after(() => {
  http.close();
  http.closeAllConnections();
  db.close();
  rmSync(dir, { recursive: true });
});

type Client = { cookie: string };
async function call(client: Client, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { origin: base, cookie: client.cookie, ...(body !== undefined && { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get('set-cookie');
  if (set) client.cookie = set.split(';')[0];
  return { status: res.status, set, data: (await res.json()) as any };
}
async function join_(name: string, admin = false) {
  const client = { cookie: '' };
  const { status, set } = await call(client, 'POST', '/register', { token: createInvite(db, { admin }), name, password: 'geheim123' });
  assert.equal(status, 200);
  assert.match(set!, /HttpOnly; Secure; SameSite=Lax/);
  return client;
}

test('ohne Anmeldung gibt es nichts', async () => {
  for (const [method, path] of [['GET', '/state'], ['GET', '/search?q=x'], ['GET', '/cover/id-1'], ['GET', '/users'], ['POST', '/books'], ['POST', '/invites'], ['DELETE', '/books/1']])
    assert.equal((await call({ cookie: '' }, method, path, method === 'POST' ? {} : undefined)).status, 401, path);
});

test('Einladung gilt einmal, auch bei gleichzeitigen Versuchen', async () => {
  const token = createInvite(db);
  const tries = await Promise.all(['Eins', 'Zwei'].map((name) => call({ cookie: '' }, 'POST', '/register', { token, name, password: 'geheim123' })));
  assert.deepEqual(tries.map((t) => t.status).sort(), [200, 404]);
  assert.equal((await call({ cookie: '' }, 'POST', '/register', { token: 'falsch', name: 'Drei', password: 'geheim123' })).status, 404);
});

test('vergebener Name verbraucht die Einladung nicht', async () => {
  await join_('Lea');
  const token = createInvite(db);
  assert.equal((await call({ cookie: '' }, 'POST', '/register', { token, name: 'LEA', password: 'geheim123' })).status, 409);
  assert.equal((await call({ cookie: '' }, 'POST', '/register', { token, name: 'Lea2', password: 'geheim123' })).status, 200);
});

test('jeder sieht und ändert nur die eigenen Bücher', async () => {
  const [anna, ben] = [await join_('Anna'), await join_('Ben')];
  const { data: book } = await call(anna, 'POST', '/books', { title: 'Momo', pages: 300, shelf: 'reading' });
  assert.equal((await call(ben, 'GET', '/state')).data.books.length, 0);
  assert.equal((await call(ben, 'PATCH', `/books/${book.id}`, { title: 'weg' })).status, 404);
  assert.equal((await call(ben, 'DELETE', `/books/${book.id}`)).status, 404);
  assert.equal((await call(anna, 'GET', '/state')).data.books[0].title, 'Momo');
  assert.equal((await call(ben, 'GET', '/users')).status, 404);
  assert.equal((await call(ben, 'POST', '/invites', {})).status, 404);
});

test('Bücher: Seitenstand, Prüfungen, Löschen', async () => {
  const c = await join_('Cleo');
  const { data: book } = await call(c, 'POST', '/books', { title: ' Faust ', pages: 100, shelf: 'reading', page: 10, user: 1, id: 999 });
  assert.equal(book.title, 'Faust');
  assert.notEqual(book.id, 999);
  await call(c, 'PATCH', `/books/${book.id}`, { page: 40 });
  await call(c, 'PATCH', `/books/${book.id}`, { page: 35 });
  const { data: state } = await call(c, 'GET', '/state');
  assert.deepEqual(state.log.map((l: any) => [l.day === '', l.pages]).sort(), [[false, 25], [true, 10]]);
  for (const bad of [{ page: 101 }, { page: -1 }, { title: ' ' }, { shelf: 'x' }, { started: '2026-02-30' }, { rating: 6 }, { cover: '../../x' }, { color: 'red;' }, { isbn: '123' }, { pages: '5' }])
    assert.equal((await call(c, 'PATCH', `/books/${book.id}`, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await call(c, 'PATCH', `/books/${book.id}`, { shelf: 'read', started: '2026-12-05', finished: '2026-12-01' })).status, 400);
  assert.equal((await call(c, 'PATCH', `/books/${book.id}`, { shelf: 'read', finished: '2026-12-24' })).data.finished, '2026-12-24');
  assert.equal((await call(c, 'PATCH', `/books/${book.id}`, { shelf: 'want' })).data.finished, null);
  assert.equal((await call(c, 'DELETE', `/books/${book.id}`)).status, 200);
  assert.deepEqual((await call(c, 'GET', '/state')).data.log, []);
});

test('fremde Seiten und kaputte Anfragen werden abgelehnt', async () => {
  const c = await join_('Dora');
  assert.equal((await call(c, 'POST', '/books', { title: 'x' }, { origin: 'https://boese.example' })).status, 403);
  assert.equal((await call(c, 'POST', '/books', { title: 'x' }, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await call(c, 'POST', '/books', [])).status, 400);
  assert.equal((await call(c, 'POST', '/books', { title: 'x', notes: 'x'.repeat(200_000) })).status, 413);
  assert.equal((await fetch(`${base}/api/%E0%A4%A`)).status, 401);
});

test('Abmelden, neues Passwort, Sperre nach vielen falschen Versuchen', async () => {
  const admin = await join_('Chef', true);
  const old = await join_('Emma');
  const { data: users } = await call(admin, 'GET', '/users');
  const { data: invite } = await call(admin, 'POST', '/invites', { user: users.find((u: any) => u.name === 'Emma').id });
  assert.equal((await call({ cookie: '' }, 'POST', '/invite', { token: invite.token })).data.name, 'Emma');
  const fresh = { cookie: '' };
  assert.equal((await call(fresh, 'POST', '/register', { token: invite.token, password: 'neues-passwort' })).status, 200);
  assert.equal((await call(old, 'GET', '/state')).status, 401);
  assert.equal((await call(fresh, 'GET', '/state')).data.user.name, 'Emma');
  const before = { ...fresh };
  await call(fresh, 'POST', '/logout', {});
  assert.equal((await call(before, 'GET', '/state')).status, 401);
  assert.equal((await call(before, 'POST', '/login', { name: 'Emma', password: 'geheim123' })).status, 401);
  assert.equal((await call(before, 'POST', '/login', { name: ' emma ', password: 'neues-passwort' })).status, 200);
  const tries = await Promise.all(Array.from({ length: 12 }, () => call({ cookie: '' }, 'POST', '/login', { name: 'Emma', password: 'falsch' })));
  assert.equal(tries.filter((t) => t.status === 401).length, 10);
  assert.equal(tries.filter((t) => t.status === 429).length, 2);
});

test('Backup ist lesbar und behält 14 Tage', async () => {
  for (let i = 1; i <= 16; i++) await dailyBackup(db, dir, `2026-01-${String(i).padStart(2, '0')}`);
  const files = readdirSync(join(dir, 'backups')).sort();
  assert.equal(files.length, 14);
  assert.equal(files[0], 'books-2026-01-03.db');
  const copy = new DatabaseSync(join(dir, 'backups', files[13]), { readOnly: true });
  assert.ok((copy.prepare('SELECT count(*) n FROM users').get() as any).n > 0);
  copy.close();
});
