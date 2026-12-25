import { useEffect, useState, type ReactNode } from 'react';
import type { Book } from './api.ts';

export type Shelf = Book['shelf'];
export const SHELF_NAMES: Record<Shelf, string> = { want: 'Will ich lesen', reading: 'Lese ich', read: 'Gelesen', wish: 'Wunschliste' };
export const SHELF_KEYS = Object.keys(SHELF_NAMES) as Shelf[];
export const today = () => new Date().toLocaleDateString('sv-SE');
export const number = (n: number) => n.toLocaleString('de-DE');
export const go = (route: string) => void (location.hash = route);
export const message = (e: unknown) => (e instanceof Error ? e.message : 'Das hat nicht geklappt.');

const PATHS = {
  moon: <path d="M20 15.4A8 8 0 0 1 8.6 4 8.5 8.5 0 1 0 20 15.4Z" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  person: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" /></>,
  back: <path d="m15 5-7 7 7 7" />,
  next: <path d="m9 5 7 7-7 7" />,
  shelf: <path d="M4 4h4v16H4zM10 4h4v16h-4zM16 5l3-1 3 15-4 1z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  stats: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  scan: <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10" />,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></>,
  pen: <path d="m4 20 4-1 11-11-3-3L5 16l-1 4ZM14 7l3 3" />,
  star: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z" />,
};
export const Icon = ({ name }: { name: keyof typeof PATHS }) => <svg viewBox="0 0 24 24" aria-hidden="true">{PATHS[name]}</svg>;

export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="field">
    <strong>{label}</strong>
    {children}
    {hint && <span className="hint">{hint}</span>}
  </label>
);

export function Cover({ book, className = 'cover' }: { book: Pick<Book, 'title' | 'author' | 'color' | 'cover'>; className?: string }) {
  const [missing, setMissing] = useState(false);
  useEffect(() => setMissing(false), [book.cover]);
  if (book.cover && !missing)
    return <div className={`${className} has-image`}><img loading="lazy" src={`/api/cover/${book.cover}`} alt={`Cover von ${book.title}`} onError={() => setMissing(true)} /></div>;
  return (
    <div className={className} style={{ background: book.color, borderLeftColor: 'rgba(0,0,0,.3)' }} aria-hidden="true">
      {className === 'cover' && <><strong>{book.title}</strong><span>{book.author}</span></>}
    </div>
  );
}
