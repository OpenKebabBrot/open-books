import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { Book } from './api.ts';
import { DECOR_SVG, EMPTY_SVG } from './decor.ts';
import { boards, DECOR, spine } from './shelf.ts';
import { go, SHELF_KEYS, SHELF_NAMES, type Shelf } from './ui.tsx';

const PATTERN = ['', '', 'pattern', '', '', 'dots', ''];

export function ShelfView({ books }: { books: Book[] }) {
  const [shelf, setShelf] = useState<Shelf>(() => {
    const saved = localStorage.getItem('shelf') as Shelf;
    return SHELF_KEYS.includes(saved) ? saved : 'reading';
  });
  const list = books.filter((b) => b.shelf === shelf);
  // Gelesene nach Datum, sonst neueste zuerst.
  list.sort((a, b) => (shelf === 'read' ? (b.finished ?? '').localeCompare(a.finished ?? '') : 0) || b.id - a.id);

  if (!books.length)
    return (
      <div className="empty">
        <div dangerouslySetInnerHTML={{ __html: EMPTY_SVG }} />
        <p className="eyebrow">Willkommen bei Cherry Shelf</p>
        <h1>Dein Regal wartet auf seine erste Geschichte.</h1>
        <p className="sub">Scanne einen Barcode, suche ein Buch oder trage es von Hand ein.</p>
        <button className="primary" type="button" onClick={() => go('neu')}>Erstes Buch hinzufügen</button>
      </div>
    );

  return (
    <>
      <div className="page-head shelf-page-head">
        <p className="eyebrow">Deine Bibliothek</p>
        <h1>Schön, dass du da bist.</h1>
        <p className="sub">Alle Geschichten an einem Platz.</p>
      </div>
      <div className="shelf-tabs" role="group" aria-label="Regal wählen">
        {SHELF_KEYS.map((key) => (
          <button key={key} className="shelf-tab" type="button" aria-pressed={key === shelf} onClick={() => { localStorage.setItem('shelf', key); setShelf(key); }}>{SHELF_NAMES[key]}</button>
        ))}
      </div>
      <div className="shelf-intro"><h2>{SHELF_NAMES[shelf]} · {list.length} {list.length === 1 ? 'Buch' : 'Bücher'}</h2></div>
      <Boards list={list} />
    </>
  );
}

function Boards({ list }: { list: Book[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      const s = getComputedStyle(box.current!);
      setWidth(box.current!.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - 8); // 8 = Innenabstand eines Bretts
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const spines = list.map(spine);
  const rows = width > 0 ? boards(spines.map((s) => s.width), width) : [];
  return (
    <div className="shelf-case" ref={box}>
      {!list.length && <><p className="shelf-empty">Hier steht noch nichts.</p><div className="wood" /></>}
      {rows.map((row, r) => {
        const decor = DECOR[r % DECOR.length];
        return (
          <div key={row[0]}>
            {r > 0 && <div className="shelf-gap" />}
            <div className="shelf-row">
              {row.map((i) => (
                <button key={list[i].id} type="button" className={`book ${PATTERN[list[i].id % PATTERN.length]}`} aria-label={`${list[i].title}${list[i].author && `, ${list[i].author}`}`}
                  style={{ '--book': list[i].color, '--w': `${spines[i].width}px`, '--h': `${spines[i].height}px` } as CSSProperties} onClick={() => go(`buch/${list[i].id}`)}>
                  {spines[i].lines.map((line, n) => <span key={n}>{line}</span>)}
                </button>
              ))}
              <span className={`shelf-decor ${decor.name}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: DECOR_SVG[decor.name] }} />
            </div>
            <div className="wood" />
          </div>
        );
      })}
    </div>
  );
}
