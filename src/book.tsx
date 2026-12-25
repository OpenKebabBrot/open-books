import { useEffect, useRef, useState } from 'react';
import { removeBook, type Book } from './api.ts';
import * as saver from './saver.ts';
import { Cover, Field, go, Icon, message, SHELF_KEYS, SHELF_NAMES, today, type Shelf } from './ui.tsx';

const LABELS: Partial<Record<keyof Book, string>> = { title: 'Titel', author: 'Autorin oder Autor', pages: 'Seitenzahl', shelf: 'Regal', page: 'Seite', started: 'Begonnen', finished: 'Beendet', rating: 'Bewertung', notes: 'Notizen', color: 'Farbe' };
const show = (field: keyof Book, value: unknown) => (field === 'shelf' ? SHELF_NAMES[value as Shelf] : String(value ?? '') || 'leer');

// Zahlen erst beim Verlassen speichern: Zwischenstände beim Tippen würden den Leseverlauf verändern.
function NumberInput({ value, min, max, onSave }: { value: number | null; min: number; max?: number; onSave: (n: number | null) => void }) {
  const [text, setText] = useState<string>();
  const commit = () => {
    if (text === undefined) return;
    setText(undefined);
    const n = text === '' ? null : Math.max(0, Math.floor(Number(text)));
    if (n !== value) onSave(n);
  };
  const latest = useRef(commit);
  useEffect(() => void (latest.current = commit));
  useEffect(() => {
    const leave = () => latest.current();
    const hide = () => void (document.visibilityState === 'hidden' && leave());
    window.addEventListener('visibilitychange', hide, true); // vor dem Senden in saver.ts
    return () => {
      window.removeEventListener('visibilitychange', hide, true);
      leave(); // iOS nimmt beim Tippen auf einen Knopf den Fokus nicht weg
    };
  }, []);
  return <input type="number" inputMode="numeric" min={min} max={max} value={text ?? (value || '')} placeholder={min ? undefined : '0'} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />;
}

export function BookView({ book, offline, onChange }: { book: Book; offline: boolean; onChange: () => Promise<void> }) {
  saver.useSaver();
  const open = saver.changes(book.id);
  const draft = { ...book, ...open };
  const error = saver.errorOf(book.id);
  const conflicts = saver.conflictsOf(book.id);
  const [touched, setTouched] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const status = error || conflicts.length || !touched ? '' : Object.keys(open).length ? 'Speichert …' : 'Gespeichert';

  const set = (change: Partial<Book>) => {
    setTouched(true);
    saver.save(book.id, change, book);
  };
  const trim = (field: 'title' | 'author') => {
    const value = draft[field].trim();
    if (value !== draft[field]) set({ [field]: value });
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
        {conflicts.length > 0 && (
          <section className="conflict" role="alert">
            <h2>Zwei Fassungen</h2>
            <p>Das wurde inzwischen auch auf einem anderen Gerät geändert. Unten steht deine Fassung, hier die andere:</p>
            {conflicts.map((field) => <p key={field} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}><strong>{LABELS[field]}:</strong> {show(field, book[field])}</p>)}
            <div className="row">
              <button className="secondary" type="button" onClick={() => saver.resolve(book.id, book, true)}>Meine behalten</button>
              <button className="secondary" type="button" onClick={() => saver.resolve(book.id, book, false)}>Andere nehmen</button>
            </div>
          </section>
        )}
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
                <Field label="Ich bin auf Seite"><NumberInput value={draft.page} min={0} max={draft.pages ?? undefined} onSave={(n) => n !== null && set({ page: n })} /></Field>
                <button className="secondary full" type="button" onClick={() => set({ shelf: 'read', finished: draft.finished ?? today() })}>Zu Ende gelesen</button>
              </div>
            )}
          </section>
        )}

        <section className="detail-section">
          <h2>Daten</h2>
          <div className="row">
            <Field label="Begonnen"><input type="date" value={draft.started ?? ''} onChange={(e) => set({ started: e.target.value || null })} /></Field>
            {(draft.shelf === 'read' || draft.finished) && <Field label="Beendet"><input type="date" value={draft.finished ?? ''} onChange={(e) => set({ finished: e.target.value || null })} /></Field>}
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
          <Field label="Titel"><input value={draft.title} maxLength={300} onChange={(e) => set({ title: e.target.value })} onBlur={() => trim('title')} /></Field>
          <Field label="Autorin oder Autor"><input value={draft.author} maxLength={200} onChange={(e) => set({ author: e.target.value })} onBlur={() => trim('author')} /></Field>
          <div className="row">
            <Field label="Seitenzahl"><NumberInput value={draft.pages} min={1} onSave={(n) => set({ pages: n || null })} /></Field>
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
