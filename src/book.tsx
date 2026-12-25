import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, changeBook, removeBook, type Book } from './api.ts';
import { Cover, Field, go, Icon, message, SHELF_KEYS, SHELF_NAMES, today, type Shelf } from './ui.tsx';

// Sammelt Änderungen und schickt sie kurz danach, immer nacheinander.
function useSaver(id: number, onSaved: () => void) {
  const pending = useRef<Partial<Book>>({});
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const running = useRef<Promise<void>>(Promise.resolve());
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    running.current = running.current.then(async () => {
      const change = pending.current;
      if (!Object.keys(change).length) return;
      pending.current = {};
      try {
        await changeBook(id, change);
        setError('');
        if (!Object.keys(pending.current).length) setStatus('Gespeichert');
        onSaved();
      } catch (e) {
        // Nichts verlieren: neuere Eingaben gehen vor, der Rest wartet auf den nächsten Versuch.
        pending.current = { ...change, ...pending.current };
        if (e instanceof ApiError && e.status === 404) pending.current = {};
        setStatus('');
        setError(message(e));
      }
    });
    return running.current;
  }, [id, onSaved]);

  const save = (change: Partial<Book>) => {
    pending.current = { ...pending.current, ...change };
    setStatus('Speichert …');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 700);
  };

  useEffect(() => {
    const onHide = () => void (document.visibilityState === 'hidden' && flush());
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      void flush();
    };
  }, [flush]);
  return { save, flush, status, error, drop: () => { clearTimeout(timer.current); pending.current = {}; return running.current; } };
}

export function BookView({ book, offline, onChange }: { book: Book; offline: boolean; onChange: () => Promise<void> }) {
  const [draft, setDraft] = useState(book);
  const { save, flush, status, error, drop } = useSaver(book.id, onChange);
  const [removeError, setRemoveError] = useState('');

  const edit = (change: Partial<Book>) => setDraft((d) => ({ ...d, ...change }));
  const set = (change: Partial<Book>) => {
    edit(change);
    save(change);
  };
  // Leere Pflichtfelder erst gar nicht abschicken.
  const text = (field: 'title' | 'author' | 'notes', value: string) => (field === 'title' && !value.trim() ? edit({ title: value }) : set({ [field]: value }));
  const numeric = (field: 'page' | 'pages', value: string) => {
    const n = value === '' ? null : Math.max(0, Math.floor(Number(value)));
    set(field === 'page' ? { page: n ?? 0 } : { pages: n || null });
  };
  const move = (shelf: Shelf) =>
    set({ shelf, ...(shelf === 'read' ? { finished: draft.finished ?? today() } : { finished: null }), ...(shelf === 'reading' && !draft.started && { started: today() }) });

  async function remove() {
    if (!confirm(`„${book.title}“ wirklich löschen? Notizen und Lesestand sind dann weg.`)) return;
    try {
      await drop();
      await removeBook(book.id);
      await onChange();
      go('regal');
    } catch (e) {
      setRemoveError(message(e));
    }
  }

  const percent = draft.shelf === 'read' ? 100 : draft.pages ? Math.min(100, Math.round((draft.page / draft.pages) * 100)) : null;
  return (
    <>
      <button className="back-btn" type="button" onClick={() => go('regal')}><Icon name="back" />Zurück zum Regal</button>
      <div className="book-hero">
        <Cover book={draft} />
        <div className="book-title">
          <h1>{draft.title || 'Ohne Titel'}</h1>
          <p className="sub">{draft.author}</p>
          <p className="saved" role="status">{status}</p>
        </div>
      </div>
      {error && <p className="error" role="alert">{error} <button className="text-btn" type="button" onClick={() => void flush()}>Erneut versuchen</button></p>}
      <fieldset disabled={offline}>
        <Field label="Regal">
          <select value={draft.shelf} onChange={(e) => move(e.target.value as Shelf)}>
            {SHELF_KEYS.map((key) => <option key={key} value={key}>{SHELF_NAMES[key]}</option>)}
          </select>
        </Field>

        {draft.shelf !== 'wish' && draft.shelf !== 'want' && (
          <section className="detail-section">
            <h2>Lesefortschritt</h2>
            {percent !== null && (
              <>
                <div className="progress-meta"><span>{draft.shelf === 'read' ? 'Zu Ende gelesen' : `Seite ${draft.page} von ${draft.pages}`}</span><strong>{percent} %</strong></div>
                <div className="progress" role="progressbar" aria-label="Lesefortschritt" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{ width: `${percent}%` }} /></div>
              </>
            )}
            {draft.shelf === 'reading' && (
              <div className="after-progress">
                <Field label="Ich bin auf Seite"><input type="number" inputMode="numeric" min={0} max={draft.pages ?? undefined} value={draft.page || ''} placeholder="0" onChange={(e) => numeric('page', e.target.value)} /></Field>
                <button className="secondary full" type="button" onClick={() => move('read')}>Zu Ende gelesen</button>
              </div>
            )}
          </section>
        )}

        <section className="detail-section">
          <h2>Daten</h2>
          <div className="row">
            <Field label="Begonnen"><input type="date" value={draft.started ?? ''} onChange={(e) => set({ started: e.target.value || null })} /></Field>
            {draft.shelf === 'read' && <Field label="Beendet"><input type="date" value={draft.finished ?? ''} onChange={(e) => set({ finished: e.target.value || null })} /></Field>}
          </div>
          {draft.shelf === 'read' && !draft.finished && <p className="sub">Ohne Enddatum zählt das Buch nicht in der Statistik.</p>}
        </section>

        <section className="detail-section">
          <h2>Meine Bewertung</h2>
          <div className="stars" role="group" aria-label="Bewertung">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} className={`star ${n <= draft.rating ? 'active' : ''}`} type="button" aria-label={n === 1 ? '1 Stern' : `${n} Sterne`} aria-pressed={n === draft.rating} onClick={() => set({ rating: n === draft.rating ? 0 : n })}><Icon name="star" /></button>
            ))}
          </div>
        </section>

        <section className="detail-section">
          <h2>Notizen</h2>
          <div className="field"><textarea aria-label="Notizen" rows={5} maxLength={20000} value={draft.notes} placeholder="Gedanken, Lieblingsstellen, Zitate …" onChange={(e) => text('notes', e.target.value)} /></div>
        </section>

        <section className="detail-section">
          <h2>Angaben zum Buch</h2>
          <Field label="Titel"><input value={draft.title} maxLength={300} onChange={(e) => text('title', e.target.value)} /></Field>
          <Field label="Autorin oder Autor"><input value={draft.author} maxLength={200} onChange={(e) => text('author', e.target.value)} /></Field>
          <div className="row">
            <Field label="Seitenzahl"><input type="number" inputMode="numeric" min={1} value={draft.pages ?? ''} onChange={(e) => numeric('pages', e.target.value)} /></Field>
            <Field label="Farbe im Regal"><input type="color" value={draft.color} onChange={(e) => set({ color: e.target.value })} /></Field>
          </div>
          {draft.isbn && <p className="sub">ISBN {draft.isbn}</p>}
        </section>

        <section className="detail-section">
          {removeError && <p className="error" role="alert">{removeError}</p>}
          <button className="secondary full danger" type="button" onClick={remove}>Buch löschen</button>
        </section>
      </fieldset>
    </>
  );
}
