import { useState } from 'react';
import type { Book, LogEntry } from './api.ts';
import { shiftPeriod, stats } from './stats.ts';
import { Icon, number, today } from './ui.tsx';

const label = (period: string) => (period.length === 4 ? period : new Date(`${period}-15`).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }));

export function StatsView({ books, log }: { books: Book[]; log: LogEntry[] }) {
  const [period, setPeriod] = useState(today().slice(0, 7));
  const month = period.length === 7;
  const { count, pages, bars, rating, longest } = stats(books, log, period);
  const max = Math.max(1, ...bars.map((b) => b.value));
  const title = month ? 'Gelesene Seiten pro Woche' : 'Gelesene Bücher pro Monat';
  return (
    <>
      <div className="page-head"><div><p className="eyebrow">Dein Lesejahr</p><h1>Statistik</h1><p className="sub">Kleine Schritte, viele Geschichten.</p></div></div>
      <div className="period" role="group" aria-label="Zeitraum">
        <button type="button" aria-pressed={month} onClick={() => setPeriod(today().slice(0, 7))}>Monat</button>
        <button type="button" aria-pressed={!month} onClick={() => setPeriod(period.slice(0, 4))}>Jahr</button>
      </div>
      <div className="period-nav">
        <button className="icon-btn" type="button" aria-label="Früher" onClick={() => setPeriod(shiftPeriod(period, -1))}><Icon name="back" /></button>
        <span aria-live="polite">{label(period)}</span>
        <button className="icon-btn" type="button" aria-label="Später" disabled={period >= today().slice(0, period.length)} onClick={() => setPeriod(shiftPeriod(period, 1))}><Icon name="next" /></button>
      </div>
      <div className="stat-lead"><p className="eyebrow">Gelesen</p><div className="big-stat">{count} {count === 1 ? 'Buch' : 'Bücher'}</div><p className="sub">{number(pages)} Seiten gelesen</p></div>
      <div className="chart-card">
        <h2>{title}</h2>
        <div className="chart" role="img" aria-label={`${title}: ${bars.map((b) => `${b.label}: ${b.value}`).join(', ')}`}>
          {bars.map((b) => <div key={b.label} className="bar-item"><span className="bar-value">{b.value ? number(b.value) : ''}</span><div className="bar" style={{ height: `${Math.round((b.value / max) * 145)}px` }} /></div>)}
        </div>
        <div className="chart-labels" aria-hidden="true">{bars.map((b) => <span key={b.label}>{b.label}</span>)}</div>
      </div>
      <div className="stats-facts">
        <div className="stat-small"><strong>{rating === null ? '–' : rating.toLocaleString('de-DE', { maximumFractionDigits: 1 })}</strong><span>Sterne im Schnitt</span></div>
        <div className="stat-small"><strong>{longest ? number(longest) : '–'}</strong><span>Seiten im dicksten Buch</span></div>
      </div>
    </>
  );
}
