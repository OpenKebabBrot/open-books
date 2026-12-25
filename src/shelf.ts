import type { Book } from '../server/db.ts';

const LINE = 17; // so viele Zeichen passen ungefähr in eine Zeile auf dem Buchrücken

// Lange Titel an der Wortgrenze teilen, die der Mitte am nächsten liegt.
export function splitTitle(title: string): string[] {
  if (title.length <= LINE) return [title];
  const gaps = [...title.matchAll(/\s+/g)].map((m) => m.index);
  if (!gaps.length) return [title];
  // Die erste Zeile soll möglichst ganz lesbar sein.
  const goal = Math.min(title.length / 2, LINE);
  const at = gaps.reduce((best, g) => (Math.abs(g - goal) < Math.abs(best - goal) ? g : best));
  return [title.slice(0, at), title.slice(at).trim()];
}

export function spine(book: Pick<Book, 'id' | 'pages' | 'title'>) {
  const lines = splitTitle(book.title);
  const width = Math.round(Math.min(50, Math.max(32, 27 + (book.pages ?? 300) * 0.026)));
  return { lines, width: Math.max(width, lines.length > 1 ? 40 : 32), height: 138 + ((book.id * 7) % 5) * 5 };
}

export const DECOR = [
  { name: 'plant', width: 45 },
  { name: 'stack', width: 58 },
  { name: 'candle', width: 30 },
  { name: 'cherries', width: 40 },
] as const;
export const GAP = 4;

// Bücher der Reihe nach auf Bretter verteilen, am Ende jedes Bretts bleibt Platz für die Deko.
export function boards(widths: number[], available: number): number[][] {
  const rows: number[][] = [];
  let row: number[] = [];
  let used = 0;
  widths.forEach((w, i) => {
    if (row.length && used + w + GAP + DECOR[rows.length % DECOR.length].width > available) {
      rows.push(row);
      row = [];
      used = 0;
    }
    row.push(i);
    used += w + GAP;
  });
  if (row.length) rows.push(row);
  return rows;
}
