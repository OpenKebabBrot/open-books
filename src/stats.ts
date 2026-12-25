import type { Book, LogEntry } from '../server/db.ts';

type Read = { day: string; pages: number };

// Seiten kommen aus dem Seitenstand; was bis zum Ende fehlt, zählt am Tag des Beendens.
export function readPages(books: Book[], log: LogEntry[]): Read[] {
  const known = new Map<number, number>();
  const finished = new Map(books.map((b) => [b.id, b.finished]));
  const reads: Read[] = [];
  for (const { book, day, pages, again = 0 } of log) {
    const end = finished.get(book);
    const first = pages - again;
    known.set(book, (known.get(book) ?? 0) + first);
    // Erst nach dem Enddatum eingetragen: spätestens am Enddatum gelesen. Erneutes Lesen zählt am Tag selbst.
    if (day) reads.push({ day: end && end < day ? end : day, pages: first }, { day, pages: again });
  }
  return [
    ...reads,
    ...books.flatMap((b) => (b.finished && b.pages ? [{ day: b.finished, pages: Math.max(0, b.pages - (known.get(b.id) ?? 0)) }] : [])),
  ];
}

const sum = (reads: Read[]) => Math.max(0, reads.reduce((n, r) => n + r.pages, 0));

// period: "2026-12" oder "2026"
export function stats(books: Book[], log: LogEntry[], period: string) {
  const done = books.filter((b) => b.finished?.startsWith(period));
  const reads = readPages(books, log).filter((r) => r.day.startsWith(period));
  const month = period.length === 7;
  const bars = month
    ? ['1–7', '8–14', '15–21', '22–28', '29–'].map((label, i) => ({ label, value: sum(reads.filter((r) => Math.min(4, Math.floor((Number(r.day.slice(8)) - 1) / 7)) === i)) }))
    : Array.from({ length: 12 }, (_, i) => ({ label: String(i + 1), value: done.filter((b) => Number(b.finished!.slice(5, 7)) === i + 1).length }));
  if (month) {
    const last = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5)), 0)).getUTCDate();
    if (last === 28) bars.pop();
    else bars[4].label = last === 29 ? '29' : `29–${last}`;
  }
  const rated = done.filter((b) => b.rating);
  return {
    count: done.length,
    pages: sum(reads),
    bars,
    rating: rated.length ? rated.reduce((n, b) => n + b.rating, 0) / rated.length : null,
    longest: done.reduce((max, b) => Math.max(max, b.pages ?? 0), 0),
  };
}

export function shiftPeriod(period: string, by: number) {
  if (period.length === 4) return String(Number(period) + by);
  const d = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5)) - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}
