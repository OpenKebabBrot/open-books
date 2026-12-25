// Buchdaten: Deutsche Nationalbibliothek (deutsche Ausgaben) und Open Library (alles andere). Cover von beiden.
export type Hit = { isbn: string | null; title: string; author: string; pages: number | null; cover: string | null };

const HEADERS = { 'user-agent': 'open-books (https://github.com/OpenKebabBrot/open-books)' };

export function toIsbn13(raw: string): string | null {
  const s = raw.replace(/[\s-]/g, '').toUpperCase();
  const check13 = (d: string) => String((10 - ([...d].reduce((sum, c, i) => sum + Number(c) * (i % 2 ? 3 : 1), 0) % 10)) % 10);
  if (/^97[89]\d{10}$/.test(s)) return check13(s.slice(0, 12)) === s[12] ? s : null;
  if (!/^\d{9}[\dX]$/.test(s)) return null;
  const sum = [...s].reduce((n, c, i) => n + (c === 'X' ? 10 : Number(c)) * (10 - i), 0);
  return sum % 11 ? null : `978${s.slice(0, 9)}${check13(`978${s.slice(0, 9)}`)}`;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] !== '#') return ENTITIES[e] ?? all;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });

export function dnbTitle(raw: string) {
  let s = raw.replace(/[\u0080-\u009f\u00ac]/g, ''); // Sortierzeichen der DNB
  s = s.replace(/^\[[^\]]*\]\s*;\s*/, '').replace(/\s+\/\s.*$/s, '');
  const [title, ...rest] = s.split(' : ');
  const sub = rest.join(': ').trim();
  const useful = sub && sub.length <= 40 && !/[|[]/.test(sub) && !/^(ein(e)? )?\S*(roman|thriller|krimi|erzählung|novelle|geschichten)\b/i.test(sub);
  return (useful ? `${title.trim()}: ${sub}` : title).trim();
}

export function parseDnb(xml: string): Hit[] {
  return [...xml.matchAll(/<recordData>(.*?)<\/recordData>/gs)].flatMap(([, record]) => {
    const all = (tag: string): string[] => [...record.matchAll(new RegExp(`<dc:${tag}\\b[^>]*>([^<]*)<`, 'g'))].map((m) => decode(m[1]).trim());
    const title = dnbTitle(all('title')[0] ?? '');
    if (!title) return [];
    const creators = all('creator');
    const person = (creators.find((c) => c.includes('[Verfasser')) ?? creators.find((c) => !c.includes('[')) ?? '').replace(/\s*\[.*$/, '');
    const pages = all('format').map((f) => /(\d+)\s*(S\.|Seiten)/.exec(f)?.[1]).find(Boolean);
    const isbn = [...record.matchAll(/tel:ISBN">\s*([\dXx-]{10,17})/g)].map((m) => toIsbn13(m[1])).find(Boolean) ?? null;
    return [{ isbn, title, author: person.split(', ').reverse().join(' '), pages: pages ? Number(pages) : null, cover: isbn && `isbn-${isbn}` }];
  });
}

async function dnb(query: string): Promise<Hit[]> {
  const url = new URL('https://services.dnb.de/sru/dnb');
  url.search = String(new URLSearchParams({ version: '1.1', operation: 'searchRetrieve', recordSchema: 'oai_dc', maximumRecords: '40', query }));
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`DNB ${res.status}`);
  return parseDnb(await res.text());
}

type OlDoc = { title?: string; author_name?: string[]; number_of_pages_median?: number; cover_i?: number; editions?: { docs?: { title?: string; cover_i?: number; isbn?: string[] }[] } };
export function parseOpenLibrary(docs: OlDoc[]): Hit[] {
  return docs.flatMap((doc) => {
    const edition = doc.editions?.docs?.[0];
    const title = edition?.title ?? doc.title;
    if (!title) return [];
    const cover = edition?.cover_i ?? doc.cover_i;
    return [{
      isbn: (edition?.isbn ?? []).map(toIsbn13).find(Boolean) ?? null,
      title,
      author: doc.author_name?.[0] ?? '',
      pages: doc.number_of_pages_median || null,
      cover: cover && cover > 0 ? `id-${cover}` : null,
    }];
  });
}

async function openLibrary(q: string): Promise<Hit[]> {
  const url = new URL('https://openlibrary.org/search.json');
  const fields = 'title,author_name,number_of_pages_median,cover_i,editions,editions.title,editions.cover_i,editions.isbn';
  url.search = String(new URLSearchParams({ q, fields, lang: 'de', limit: '15' }));
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Open Library ${res.status}`);
  return parseOpenLibrary(((await res.json()) as { docs?: OlDoc[] }).docs ?? []);
}

const words = (s: string): string[] => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [];

export function rank(query: string, hits: Hit[]): Hit[] {
  const wanted = words(query);
  const score = (h: Hit) => {
    const title = words(h.title);
    const all = new Set([...title, ...words(h.author)]);
    const found = wanted.filter((w) => all.has(w)).length / (wanted.length || 1);
    const extra = title.filter((w) => !wanted.includes(w)).length;
    return found * 10 - Math.min(extra, 8) * 0.5 + (h.pages ? 0.4 : 0) + (h.cover ? 0.2 : 0);
  };
  const seen = new Map<string, Set<number | null>>(); // je Buch bis zu drei Ausgaben mit verschiedener Seitenzahl
  return hits
    .map((h) => ({ h, s: score(h) }))
    .sort((a, b) => b.s - a.s)
    .filter(({ h }) => {
      const id = `${words(h.title).join(' ')}|${words(h.author).sort().join(' ')}`;
      const pages = seen.get(id) ?? new Set();
      if (pages.has(h.pages) || pages.size >= 3 || (pages.size && !h.pages)) return false;
      seen.set(id, pages.add(h.pages));
      return true;
    })
    .slice(0, 20)
    .map(({ h }) => h);
}

export async function search(query: string, hasCover: (ref: string) => Promise<boolean>): Promise<Hit[]> {
  const isbn = toIsbn13(query);
  const terms = words(query);
  if (!isbn && !terms.length) return [];
  const results = await Promise.allSettled([
    dnb(isbn ? `num=${isbn}` : `${terms.map((w) => `WOE=${w}`).join(' and ')} and mat=books`),
    openLibrary(isbn ? `isbn:${isbn}` : terms.join(' ')),
  ]);
  for (const r of results) if (r.status === 'rejected') console.error(String(r.reason));
  if (results.every((r) => r.status === 'rejected')) throw new Error('Keine Buchquelle erreichbar');
  const found = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  if (!isbn) return rank(query, found);
  // Eine ISBN ist genau ein Buch: beste Angaben zusammenführen.
  if (!found.length) return [];
  // Das Cover genau dieser Ausgabe, sonst irgendeins vom selben Werk (oft fremdsprachig).
  const exact = `isbn-${isbn}`;
  const cover = (await hasCover(exact).catch(() => false)) ? exact : (found.find((h) => h.cover?.startsWith('id-'))?.cover ?? null);
  return [{
    isbn,
    title: found[0].title,
    author: found.find((h) => h.author)?.author ?? '',
    pages: found.find((h) => h.pages)?.pages ?? null,
    cover,
  }];
}

export const COVER = /^(id-\d{1,12}|isbn-97[89]\d{10})$/;
const MAX_COVER = 1024 * 1024;
// askOpenLibrary wirft, wenn deren Abrufgrenze für ISBN erreicht ist.
export async function fetchCover(ref: string, askOpenLibrary: () => void): Promise<Buffer | null> {
  const [kind, value] = ref.split('-');
  let failed: unknown;
  if (kind === 'isbn') {
    // Die DNB hat fast alle deutschen Ausgaben, Open Library nur wenige.
    const data = await image(`https://portal.dnb.de/opac/mvb/cover?isbn=${value}`).catch((e) => void (failed = e));
    if (data) return data;
    askOpenLibrary();
  }
  const data = await image(`https://covers.openlibrary.org/b/${kind}/${value}-L.jpg?default=false`);
  if (!data && failed) throw failed; // sonst würde „kein Cover“ dauerhaft gemerkt
  return data;
}

async function image(url: string): Promise<Buffer | null> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
  if (res.status === 404) return null;
  if (!res.ok || !res.body) throw new Error(`Cover ${res.status}`);
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body) {
    size += part.length;
    if (size > MAX_COVER) return null;
    parts.push(part);
  }
  const data = Buffer.concat(parts);
  return data[0] === 0xff && data[1] === 0xd8 ? data : null; // nur echte JPEGs
}
