import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import { readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import sirv from 'sirv';
import * as auth from './auth.ts';
import { Fail } from './fail.ts';
import { addBook, changeBook, listBooks, listLog, removeBook } from './books.ts';
import { limiter, visitor } from './limit.ts';
import { COVER, fetchCover, search } from './lookup.ts';

const COOKIE = '__Host-session';
const cookie = (value: string, days: number) => `${COOKIE}=${value}; Path=/; Max-Age=${days * 86400}; HttpOnly; Secure; SameSite=Lax`;
const HEADERS = {
  'content-security-policy':
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
  'strict-transport-security': 'max-age=31536000',
};
const MAX_COVERS = 3000;
const TOO_FAST = 'Zu viele Versuche, warte ein paar Minuten.';

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new Fail(415, 'JSON erwartet.');
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > 100_000) throw new Fail(413, 'Das ist zu viel auf einmal.');
    parts.push(part);
  }
  try {
    const data = JSON.parse(Buffer.concat(parts).toString());
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  throw new Fail(400, 'Die Anfrage ist ungültig.');
}

const password = (v: unknown) => {
  if (typeof v !== 'string' || v.length < 8 || v.length > 200) throw new Fail(400, 'Das Passwort braucht mindestens 8 Zeichen.');
  return v;
};
const nameKey = (name: string) => name.normalize('NFKC').toLowerCase();

export function createApp(db: DatabaseSync, dir: string, proxy?: string) {
  const wrong = limiter(10, 10 * 60 * 1000); // falsche Passwörter je Besucher
  const wrongName = limiter(30, 10 * 60 * 1000); // und je Konto, falls jemand die Adresse wechselt
  const wrongInvite = limiter(20, 10 * 60 * 1000);
  const requests = limiter(600, 60_000);
  const lookups = limiter(60, 60_000); // Rücksicht auf DNB und Open Library
  const newCovers = limiter(150, 5 * 60 * 1000); // je Konto
  const isbnCovers = limiter(90, 5 * 60 * 1000); // für alle: Open Library erlaubt 100 je Adresse
  const loading = new Map<string, Promise<Buffer | null>>();

  // Cover lassen sich neu laden: ist der Ordner voll, fliegen die ältesten raus.
  async function trimCovers() {
    const folder = join(dir, 'covers');
    const names = await readdir(folder);
    if (names.length <= MAX_COVERS) return;
    const aged = await Promise.all(names.map(async (name) => ({ name, at: (await stat(join(folder, name)).catch(() => null))?.mtimeMs ?? 0 })));
    aged.sort((a, b) => a.at - b.at);
    for (const { name } of aged.slice(0, names.length - MAX_COVERS + 100)) await rm(join(folder, name), { force: true });
  }

  async function cover(ref: string, user: number) {
    const file = join(dir, 'covers', `${ref}.jpg`);
    if (existsSync(file)) return readFile(file);
    let job = loading.get(ref);
    if (!job) {
      if (newCovers.full(String(user)) || loading.size >= 25) throw new Fail(503, 'Cover kommt später.');
      newCovers.hit(String(user));
      job = fetchCover(ref, () => {
        if (isbnCovers.full('all')) throw new Fail(503, 'Cover kommt später.');
        isbnCovers.hit('all');
      })
        .then(async (data) => {
          const part = `${file}.${randomUUID()}`;
          await writeFile(part, data ?? ''); // leer = es gibt keins, nicht jedes Mal neu fragen
          await rename(part, file);
          await trimCovers();
          return data;
        })
        .finally(() => loading.delete(ref));
      loading.set(ref, job);
    }
    return job;
  }

  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<unknown> {
    const ip = visitor(req.socket.remoteAddress ?? '', req.headers['x-real-ip'], proxy);
    if (requests.full(ip)) throw new Fail(429, TOO_FAST);
    requests.hit(ip);

    const { method = 'GET' } = req;
    const route = `${method} ${url.pathname.slice(4)}`;
    if (method !== 'GET') {
      // Fremde Seiten dürfen das Konto eines angemeldeten Besuchers nicht benutzen.
      const { origin, host } = req.headers;
      if (!origin || !URL.canParse(origin) || new URL(origin).host !== host) throw new Fail(403, 'Fremde Anfrage.');
    }
    const token = /(?:^|;\s*)__Host-session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];

    if (route === 'POST /login') {
      const { name, password: given } = await readJson(req);
      if (typeof name !== 'string' || typeof given !== 'string' || name.length > 200 || given.length > 200) throw new Fail(400, 'Name und Passwort eingeben.');
      const key = nameKey(name.trim());
      if (wrong.full(ip) || wrongName.full(key)) throw new Fail(429, TOO_FAST);
      // Vor dem Rechnen zählen, sonst zählen gleichzeitige Versuche nicht.
      wrong.hit(ip);
      wrongName.hit(key);
      const user = db.prepare('SELECT id, password FROM users WHERE key = ?').get(key) as { id: number; password: string } | undefined;
      const right = await auth.checkPassword(given, user?.password).catch((e) => {
        // Überlastung ist kein falsches Passwort.
        wrong.undo(ip);
        wrongName.undo(key);
        throw e;
      });
      if (!right) throw new Fail(401, 'Name oder Passwort stimmt nicht.');
      wrong.undo(ip);
      wrongName.clear(key);
      res.setHeader('set-cookie', cookie(auth.createSession(db, user!.id), auth.SESSION_DAYS));
      return {};
    }

    if (route === 'POST /invite' || route === 'POST /register') {
      const body = await readJson(req);
      if (wrongInvite.full(ip)) throw new Fail(429, TOO_FAST);
      const invite = typeof body.token === 'string' ? auth.findInvite(db, body.token) : undefined;
      if (!invite) {
        wrongInvite.hit(ip);
        throw new Fail(404, 'Dieser Link gilt nicht mehr. Bitte um einen neuen.');
      }
      if (route === 'POST /invite') return { name: invite.name };

      const secret = password(body.password);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!invite.user) {
        if (!/^[\p{L}\p{N}][\p{L}\p{N} ._-]{1,29}$/u.test(name)) throw new Fail(400, 'Der Name braucht 2 bis 30 Zeichen, nur Buchstaben und Zahlen.');
        if (db.prepare('SELECT 1 FROM users WHERE key = ?').get(nameKey(name))) throw new Fail(409, 'Dieser Name ist schon vergeben.');
      }
      const hash = await auth.hashPassword(secret);
      // Ab hier ohne await: ein Link gilt genau einmal.
      let id = invite.user;
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!auth.useInvite(db, body.token as string)) throw new Fail(404, 'Dieser Link gilt nicht mehr.');
        if (id) {
          db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash, id);
          db.prepare('DELETE FROM sessions WHERE user = ?').run(id);
          db.prepare('DELETE FROM invites WHERE user = ?').run(id);
        } else {
          if (db.prepare('SELECT 1 FROM users WHERE key = ?').get(nameKey(name))) throw new Fail(409, 'Dieser Name ist schon vergeben.');
          id = Number(db.prepare('INSERT INTO users (name, key, password, admin) VALUES (?, ?, ?, ?)').run(name, nameKey(name), hash, invite.admin).lastInsertRowid);
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      res.setHeader('set-cookie', cookie(auth.createSession(db, id), auth.SESSION_DAYS));
      return {};
    }

    const user = token ? auth.sessionUser(db, token) : undefined;
    if (!user) throw new Fail(401, 'Bitte melde dich an.');

    switch (route) {
      case 'GET /state':
        auth.renewSession(db, token!);
        res.setHeader('set-cookie', cookie(token!, auth.SESSION_DAYS));
        return { user: { name: user.name, admin: !!user.admin }, books: listBooks(db, user.id), log: listLog(db, user.id) };
      case 'POST /logout':
        auth.endSession(db, token!);
        res.setHeader('set-cookie', cookie('', 0));
        return {};
      case 'POST /books':
        return addBook(db, user.id, await readJson(req));
      case 'GET /search': {
        const q = (url.searchParams.get('q') ?? '').trim();
        if (q.length > 200) throw new Fail(400, 'Die Suche ist zu lang.');
        if (lookups.full(ip)) throw new Fail(429, TOO_FAST);
        lookups.hit(ip);
        return search(q, async (ref) => !!(await cover(ref, user.id))?.length).catch((e) => {
          console.error(String(e));
          throw new Fail(502, 'Die Buchsuche ist gerade nicht erreichbar.');
        });
      }
    }

    const id = /^\/api\/books\/(\d{1,15})$/.exec(url.pathname)?.[1];
    if (id && method === 'PATCH') return changeBook(db, user.id, Number(id), await readJson(req));
    if (id && method === 'DELETE') return removeBook(db, user.id, Number(id)), {};

    const ref = /^\/api\/cover\/([\w-]+)$/.exec(url.pathname)?.[1];
    if (ref && method === 'GET' && COVER.test(ref)) {
      const data = await cover(ref, user.id).catch((e) => {
        if (e instanceof Fail) throw e;
        console.error(String(e));
        throw new Fail(502, 'Cover nicht erreichbar.');
      });
      if (!data?.length) throw new Fail(404, 'Kein Cover.');
      res.setHeader('content-type', 'image/jpeg');
      res.setHeader('cache-control', 'private, max-age=31536000, immutable');
      return data;
    }

    if (user.admin && route === 'GET /users') return db.prepare('SELECT id, name FROM users ORDER BY name').all();
    if (user.admin && route === 'POST /invites') {
      const { user: target } = await readJson(req);
      if (target !== undefined && !(Number.isInteger(target) && db.prepare('SELECT 1 FROM users WHERE id = ?').get(target as number)))
        throw new Fail(404, 'Dieses Konto gibt es nicht.');
      return { token: auth.createInvite(db, { user: target as number | undefined }) };
    }
    throw new Fail(404, 'Nicht gefunden.');
  }

  const dist = fileURLToPath(new URL('../dist', import.meta.url));
  const files = existsSync(dist)
    ? sirv(dist, {
        single: true,
        setHeaders: (res, path) => res.setHeader('cache-control', path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'),
      })
    : undefined;

  const http = createServer(async (req, res) => {
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    const url = URL.canParse(req.url ?? '', 'http://x') ? new URL(req.url!, 'http://x') : undefined;
    if (!url?.pathname.startsWith('/api/')) {
      delete req.headers.range; // sirv stürzt bei unsinnigen Bereichen ab
      if (url && files && (req.method === 'GET' || req.method === 'HEAD')) files(req, res);
      else res.writeHead(404).end();
      return;
    }
    res.setHeader('cache-control', 'no-store');
    try {
      const result = await api(req, res, url);
      if (Buffer.isBuffer(result)) res.end(result);
      else res.setHeader('content-type', 'application/json').end(JSON.stringify(result));
    } catch (e) {
      const known = e instanceof Fail;
      if (!known) console.error(req.method, url.pathname, e);
      if (res.headersSent) return void res.destroy();
      if (known && e.status === 413) res.setHeader('connection', 'close');
      res.writeHead(known ? e.status : 500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: known ? e.message : 'Das hat nicht geklappt.' }));
    }
  });
  http.requestTimeout = 30_000;
  const sweep = () => {
    for (const l of [wrong, wrongName, wrongInvite, requests, lookups, newCovers, isbnCovers]) l.sweep();
  };
  return { http, sweep };
}
