import { useState } from 'react';
import { removeBook, type Book } from './api.ts';
import * as saver from './saver.ts';
import { Cover, Field, go, Icon, message, SHELF_KEYS, SHELF_NAMES, today, type Shelf } from './ui.tsx';

export function BookView({ book, offline, onChange }: { book: Book; offline: boolean; onChange: () => Promise<void> }) {
  saver.useSaver();
  const open = saver.changes(book.id);
  const draft = { ...book, ...open };
  const error = saver.errorOf(book.id);
  const [touched, setTouched] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const status = error || !touched ? '' : Object.keys(open).length ? 'Speichert …' : 'Gespeichert';

  const set = (change: Partial<Book>) => {
    setTouched(true);
    saver.save(book.id, change);
  };
  const numeric = (field: 'page' | 'pages', value: string) => {
    const n = value === '' ? null : Math.max(0, Math.floor(Number(value)));
    set(field === 'page' ? { page: n ?? 0 } : { pages: n || null });
  };
  // Das Enddatum bleibt beim Umstellen erhalten, sonst verfälscht ein Versehen die Statistik.
  const move = (shelf: Shelf) =>
    set({ shelf, ...(shelf === 'read' && !draft.finished && { finished: today() }), ...(shelf === 'reading' && !draft.started && !draft.finished && { started: today() }) });

  async function remove() {
    if (!confirm(`„${book.title}“ wirklich löschen? Notizen und Lesestand sind dann weg.`)) return;
    try {
      await removeBook(book.id);
      saver.drop(book.id);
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
      {error && <p className="error" role="alert">{error} <button className="text-btn" type="button" onClick={() => void saver.flush()}>Erneut versuchen</button></p>}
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
                <button className="secondary full" type="button" onClick={() => set({ shelf: 'read', finished: today() })}>Zu Ende gelesen</button>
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
          <div className="field"><textarea aria-label="Notizen" rows={5} maxLength={20000} value={draft.notes} placeholder="Gedanken, Lieblingsstellen, Zitate …" onChange={(e) => set({ notes: e.target.value })} /></div>
        </section>

        <section className="detail-section">
          <h2>Angaben zum Buch</h2>
          <Field label="Titel"><input value={draft.title} maxLength={300} onChange={(e) => set({ title: e.target.value })} /></Field>
          <Field label="Autorin oder Autor"><input value={draft.author} maxLength={200} onChange={(e) => set({ author: e.target.value })} /></Field>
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
