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

async function call(method: string, path: string, body?: object) {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body && { 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw new ApiError(0, 'Keine Verbindung. Das wurde nicht gespeichert.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Das hat nicht geklappt.');
  return { data, offline: res.headers.has('x-offline') };
}

const send = async <T>(method: string, path: string, body?: object): Promise<T> => (await call(method, path, body)).data;

export async function loadState(): Promise<State> {
  const { data, offline } = await call('GET', '/state');
  return { ...data, offline };
}
export const login = (name: string, password: string) => send('POST', '/login', { name, password });
export const checkInvite = (token: string) => send<{ name: string | null }>('POST', '/invite', { token });
export const register = (token: string, name: string, password: string) => send('POST', '/register', { token, name, password });
export async function logout() {
  await send('POST', '/logout', {});
  await forget();
}
// Nach dem Abmelden bleibt nichts Persönliches auf dem Gerät.
export const forget = async () => void ('caches' in window && (await caches.delete('data')));
export const addBook = (book: Partial<Book>) => send<Book>('POST', '/books', book);
export const changeBook = (id: number, change: Partial<Book>) => send<Book>('PATCH', `/books/${id}`, change);
export const removeBook = (id: number) => send('DELETE', `/books/${id}`);
export const search = (q: string) => send<Hit[]>('GET', `/search?q=${encodeURIComponent(q)}`);
export const listUsers = () => send<{ id: number; name: string }[]>('GET', '/users');
export const createInvite = (user?: number) => send<{ token: string }>('POST', '/invites', { user });
