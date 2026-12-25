import type { Book, LogEntry } from '../server/db.ts';
import type { Hit } from '../server/lookup.ts';

export type { Book, Hit, LogEntry };
export type State = { user: { name: string; admin: boolean }; books: Book[]; log: LogEntry[]; offline: boolean };

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call(method: string, path: string, body?: object, keepalive = false) {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body && { 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
      keepalive,
    });
  } catch {
    throw new ApiError(0, 'Keine Verbindung.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Das hat nicht geklappt.');
  return { data, offline: res.headers.has('x-offline') };
}

const send = async <T>(method: string, path: string, body?: object, keepalive = false): Promise<T> => (await call(method, path, body, keepalive)).data;

export async function loadState(): Promise<State> {
  const { data, offline } = await call('GET', '/state');
  return { ...data, offline };
}
// Zwischengespeichertes gehört zum vorigen Konto.
export async function login(name: string, password: string) {
  await send('POST', '/login', { name, password });
  await forget();
}
export const checkInvite = (token: string) => send<{ name: string | null }>('POST', '/invite', { token });
export async function register(token: string, name: string, password: string) {
  await send('POST', '/register', { token, name, password });
  await forget();
}
export async function logout() {
  await send('POST', '/logout', {});
  await forget();
}
// Nach dem Abmelden bleibt nichts Persönliches auf dem Gerät.
export const forget = async () => void ('caches' in window && (await caches.delete('data')));
export const addBook = (book: Partial<Book>) => send<Book>('POST', '/books', book);
export const changeBook = (id: number, change: Partial<Book> & { base: Record<string, string[]> }, keepalive = false) => send<Book>('PATCH', `/books/${id}`, change, keepalive);
export const removeBook = (id: number) => send('DELETE', `/books/${id}`);
export const search = (q: string) => send<Hit[]>('GET', `/search?q=${encodeURIComponent(q)}`);
export const listUsers = () => send<{ id: number; name: string }[]>('GET', '/users');
export const createInvite = (user?: number) => send<{ token: string }>('POST', '/invites', { user });
