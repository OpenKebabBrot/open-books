import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, forget, loadState, type State } from './api.ts';
import { Account } from './account.tsx';
import { AddView } from './add.tsx';
import { BookView } from './book.tsx';
import * as saver from './saver.ts';
import { ShelfView } from './shelfview.tsx';
import { Start } from './start.tsx';
import { StatsView } from './statsview.tsx';
import { go, Icon, message } from './ui.tsx';

const route = () => decodeURIComponent(location.hash.slice(1));
const NAV = [['regal', 'shelf', 'Regal'], ['neu', 'plus', 'Hinzufügen'], ['statistik', 'stats', 'Statistik']] as const;

function useTheme() {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content = theme === 'dark' ? '#1b1215' : '#f6efe5';
  }, [theme]);
  return [theme, () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('theme', next);
    setTheme(next);
  }] as const;
}

export function App() {
  const [state, setState] = useState<State | null>();
  const [error, setError] = useState('');
  const [path, setPath] = useState(route);
  const [theme, toggleTheme] = useTheme();

  const saves = useRef(0);
  saver.useSaver();

  const reload = useCallback(async () => {
    try {
      let next: State;
      let before;
      // Wurde währenddessen etwas gespeichert, ist die Antwort schon wieder alt.
      do {
        before = saves.current;
        next = await loadState();
      } while (before !== saves.current);
      saver.start(next.user.name, (book) => {
        saves.current++;
        setState((s) => s && { ...s, books: s.books.map((b) => (b.id === book.id ? book : b)) });
        // Statistik und Offline-Stand nachziehen.
        const now = saves.current;
        loadState().then((s) => !s.offline && s.user.name === next.user.name && now === saves.current && setState(s), () => {});
      }, () => void reload());
      if (!next.offline) saver.dropGone(next.books);
      setState(next);
      setError('');
      if (!next.offline && saver.openIds().length) void saver.flush();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        await forget();
        setState(null);
      } else setError(e instanceof ApiError && !e.status ? 'Keine Verbindung.' : message(e));
    }
  }, []);

  useEffect(() => {
    void reload();
    const onHash = () => {
      if (route() === 'statistik') void saver.flush().then(reload);
      setPath(route());
      window.scrollTo(0, 0);
    };
    const onVisible = () => void (document.visibilityState === 'visible' && reload());
    const onOnline = () => void reload();
    addEventListener('hashchange', onHash);
    addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      removeEventListener('hashchange', onHash);
      removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload]);

  // Vorlesehilfen sollen nach einem Wechsel bei der neuen Ansicht beginnen.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false);
    const heading = document.querySelector<HTMLElement>('main h1');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }, [path]);

  const invite = path.startsWith('einladung=') ? path.slice(10) : undefined;
  const [page, id] = path.split('/');
  const book = page === 'buch' ? state?.books.find((b) => b.id === Number(id)) : undefined;

  let view;
  if (invite || state === null) view = <Start key={invite} invite={invite} onSwitch={() => setState(undefined)} onDone={reload} />;
  else if (!state) view = error ? <><p className="error" role="alert">{error}</p><button className="primary" onClick={reload}>Erneut versuchen</button></> : <p className="sub" role="status">Lädt …</p>;
  else if (book) view = <BookView key={book.id} book={book} offline={state.offline} onChange={reload} />;
  else if (page === 'neu') view = <AddView books={state.books} offline={state.offline} onChange={reload} />;
  else if (page === 'statistik') view = <StatsView books={state.books} log={state.log} />;
  else if (page === 'konto') view = <Account user={state.user} offline={state.offline} onLogout={() => { setState(null); go('regal'); }} />;
  else view = <ShelfView books={state.books} />;

  const signedIn = !!state && !invite;
  const stuck = signedIn ? state.books.filter((b) => b !== book && (saver.errorOf(b.id) || saver.conflictsOf(b.id).length)) : [];
  const active = NAV.some(([key]) => key === page) ? page : page === 'konto' ? '' : 'regal';
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brandmark" aria-hidden="true">
            <svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M12 8c-3-5-8-3-8 2 0 6 5 9 8 10 3-1 8-4 8-10 0-5-5-7-8-2Z" /><path d="M12 8c0-3 2-5 5-5M13 5c-2 0-3-1-4-3" /></svg>
          </div>
          <span className="brandtext">Cherry Shelf</span>
        </div>
        <div className="topbar-actions">
          <button className="icon-btn" type="button" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Hellen Modus einschalten' : 'Dunklen Modus einschalten'}><Icon name={theme === 'dark' ? 'sun' : 'moon'} /></button>
          {signedIn && <button className="icon-btn" type="button" onClick={() => go('konto')} aria-label="Konto" aria-current={page === 'konto' ? 'page' : undefined}><Icon name="person" /></button>}
        </div>
      </header>
      {signedIn && (state.offline || error) && <p className="banner" role="status">Keine Verbindung. Du kannst alles ansehen, aber gerade nichts ändern.</p>}
      {stuck.map((b) => <p key={b.id} className="banner" role="status">Eine Änderung an „{b.title}“ ist noch nicht gespeichert. <button className="text-btn" type="button" onClick={() => go(`buch/${b.id}`)}>Ansehen</button></p>)}
      <main>{view}</main>
      {signedIn && (
        <nav className="bottom-nav" aria-label="Hauptnavigation">
          {NAV.map(([key, icon, label]) => (
            <button key={key} className="nav-btn" type="button" aria-current={active === key ? 'page' : undefined} onClick={() => go(key)}><Icon name={icon} />{label}</button>
          ))}
        </nav>
      )}
    </div>
  );
}
