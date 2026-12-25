import { lazy, Suspense, useState, type FormEvent } from 'react';
import { addBook, search, type Book, type Hit } from './api.ts';
import { coverColor, fallbackColor } from './color.ts';
import { Cover, Field, go, Icon, message, number, SHELF_KEYS, SHELF_NAMES, today, type Shelf } from './ui.tsx';

const Scanner = lazy(() => import('./scanner.tsx')); // rund 1 MB, nur laden wenn gebraucht
const METHODS = [
  ['scan', 'scan', 'Barcode scannen', 'ISBN mit der Kamera erfassen'],
  ['search', 'search', 'Buch suchen', 'Nach Titel, Autorin oder ISBN'],
  ['manual', 'pen', 'Von Hand eingeben', 'Alle Angaben selbst ausfüllen'],
] as const;
const BLANK: Hit = { isbn: null, title: '', author: '', pages: null, cover: null };

export function AddView({ books, offline, onChange }: { books: Book[]; offline: boolean; onChange: () => Promise<void> }) {
  const [method, setMethod] = useState<(typeof METHODS)[number][0]>();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[]>();
  const [picked, setPicked] = useState<Hit>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  async function find(q: string, scanned = false) {
    setBusy(true);
    setNote('');
    setHits(undefined);
    try {
      const result = await search(q);
      if (scanned && result.length) setPicked(result[0]);
      else if (scanned) {
        setNote('Zu diesem Barcode gibt es keine Angaben. Trag das Buch kurz selbst ein.');
        setPicked({ ...BLANK, isbn: q });
      } else setHits(result);
    } catch (e) {
      setNote(message(e));
      if (scanned) setPicked({ ...BLANK, isbn: q });
    }
    setBusy(false);
  }

  if (offline) return <><h1>Was kommt ins Regal?</h1><p className="sub">Zum Hinzufügen brauchst du eine Verbindung.</p></>;
  if (picked) return <Confirm hit={picked} note={note} books={books} onBack={() => { setPicked(undefined); setNote(''); setMethod((m) => (m === 'search' ? m : undefined)); }} onChange={onChange} />;

  return (
    <>
      <div className="page-head"><div><p className="eyebrow">Neues Buch</p><h1>Was kommt ins Regal?</h1><p className="sub">Wähle, wie du das Buch erfassen möchtest.</p></div></div>
      <div className="methods">
        {METHODS.map(([key, icon, title, sub]) => (
          <button key={key} className="method" type="button" aria-pressed={method === key} onClick={() => { setNote(''); if (key === 'manual') setPicked(BLANK); setMethod(key); }}>
            <span className="method-icon"><Icon name={icon} /></span>
            <span className="method-copy"><strong>{title}</strong><span>{sub}</span></span>
            <span className="chevron" aria-hidden="true">›</span>
          </button>
        ))}
      </div>
      {method === 'scan' && (
        <div className="add-panel">
          {busy ? <p className="sub" role="status">Barcode erkannt, suche das Buch …</p> : (
            <>
              <Suspense fallback={<p className="sub">Scanner lädt …</p>}><Scanner onIsbn={(isbn) => void find(isbn, true)} /></Suspense>
              <p className="sub demo-feedback">Halte den Barcode auf der Rückseite in den Rahmen.</p>
            </>
          )}
        </div>
      )}
      {method === 'search' && (
        <div className="add-panel">
          <form onSubmit={(e) => { e.preventDefault(); if (query.trim()) void find(query.trim()); }}>
            <Field label="Titel, Autorin oder ISBN"><input type="search" enterKeyHint="search" value={query} maxLength={200} autoFocus onChange={(e) => setQuery(e.target.value)} /></Field>
            <button className="primary full" disabled={busy}>{busy ? 'Sucht …' : 'Buch suchen'}</button>
          </form>
          {note && <p className="error demo-feedback" role="alert">{note}</p>}
          {hits && !hits.length && <p className="sub demo-feedback" role="status">Nichts gefunden. Probier weniger Wörter oder trag das Buch von Hand ein.</p>}
          {!!hits?.length && (
            <ul className="hits">
              {hits.map((hit, i) => (
                <li key={i}>
                  <button className="hit" type="button" onClick={() => setPicked(hit)}>
                    <Cover className="hit-cover" book={{ ...hit, color: fallbackColor(hit.title) }} />
                    <span className="hit-copy"><strong>{hit.title}</strong><span>{[hit.author, hit.pages && `${number(hit.pages)} Seiten`].filter(Boolean).join(' · ')}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

function Confirm({ hit, note, books, onBack, onChange }: { hit: Hit; note: string; books: Book[]; onBack: () => void; onChange: () => Promise<void> }) {
  const [title, setTitle] = useState(hit.title);
  const [author, setAuthor] = useState(hit.author);
  const [pages, setPages] = useState(hit.pages ? String(hit.pages) : '');
  const [shelf, setShelf] = useState<Shelf>('want');
  const [page, setPage] = useState('');
  const [finished, setFinished] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const twin = hit.isbn ? books.find((b) => b.isbn === hit.isbn) : undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const color = hit.cover ? await coverColor(hit.cover) : null;
      await addBook({
        isbn: hit.isbn,
        title, author, shelf,
        pages: Number(pages) || null,
        color: color ?? fallbackColor(title),
        cover: color ? hit.cover : null,
        ...(shelf === 'reading' && { started: today(), page: Number(page) || 0 }),
        ...(shelf === 'read' && { finished: finished || null }),
      });
      localStorage.setItem('shelf', shelf);
      await onChange();
      go('regal');
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }

  return (
    <>
      <button className="back-btn" type="button" onClick={onBack}><Icon name="back" />Zurück</button>
      {hit.title ? (
        <div className="book-hero"><Cover book={{ ...hit, color: fallbackColor(hit.title) }} /><div className="book-title"><p className="eyebrow">Neues Buch</p><h1>{hit.title}</h1><p className="sub">{hit.author}</p></div></div>
      ) : <h1>Buch eintragen</h1>}
      {note && <p className="sub" role="status">{note}</p>}
      {twin && <p className="sub" role="status">Dieses Buch steht schon unter „{SHELF_NAMES[twin.shelf]}“. <button className="text-btn" type="button" onClick={() => go(`buch/${twin.id}`)}>Öffnen</button></p>}
      <form className="confirm" onSubmit={submit}>
        <Field label="Kommt ins Regal"><select value={shelf} onChange={(e) => setShelf(e.target.value as Shelf)}>{SHELF_KEYS.map((key) => <option key={key} value={key}>{SHELF_NAMES[key]}</option>)}</select></Field>
        {shelf === 'reading' && <Field label="Ich bin auf Seite"><input type="number" inputMode="numeric" min={0} value={page} placeholder="0" onChange={(e) => setPage(e.target.value)} /></Field>}
        {shelf === 'read' && <Field label="Beendet am" hint="Leer lassen, wenn du es nicht mehr weißt. Dann zählt es nicht in der Statistik."><input type="date" value={finished} onChange={(e) => setFinished(e.target.value)} /></Field>}
        <Field label="Titel"><input value={title} maxLength={300} required onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Autorin oder Autor"><input value={author} maxLength={200} onChange={(e) => setAuthor(e.target.value)} /></Field>
        <Field label="Seitenzahl"><input type="number" inputMode="numeric" min={1} max={20000} value={pages} onChange={(e) => setPages(e.target.value)} /></Field>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary full" disabled={busy}>{busy ? 'Moment …' : 'Ins Regal stellen'}</button>
      </form>
    </>
  );
}
