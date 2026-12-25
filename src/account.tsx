import { useEffect, useState } from 'react';
import { createInvite, listUsers, logout, type State } from './api.ts';
import * as saver from './saver.ts';
import { message } from './ui.tsx';

export function Account({ user, offline, onLogout }: { user: State['user']; offline: boolean; onLogout: () => void }) {
  const [error, setError] = useState('');
  async function leave() {
    await saver.flush();
    if (saver.openIds().length && !confirm('Es gibt Änderungen, die noch nicht gespeichert sind. Trotzdem abmelden?')) return;
    try {
      await logout();
      saver.dropAll();
      onLogout();
    } catch (e) {
      setError(message(e));
    }
  }
  return (
    <>
      <div className="page-head"><div><p className="eyebrow">Konto</p><h1>{user.name}</h1></div></div>
      {user.admin && !offline && <Invites />}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="secondary full" type="button" disabled={offline} onClick={leave}>Abmelden</button>
    </>
  );
}

function Invites() {
  const [users, setUsers] = useState<{ id: number; name: string }[]>([]);
  const [link, setLink] = useState<{ url: string; text: string }>();
  const [error, setError] = useState('');
  useEffect(() => void listUsers().then(setUsers, (e) => setError(message(e))), []);

  const create = (id?: number, name?: string) =>
    createInvite(id).then(
      ({ token }) => setLink({ url: `${location.origin}/#einladung=${token}`, text: name ? `Neues Passwort für ${name}` : 'Einladung für ein neues Konto' }),
      (e) => setError(message(e)),
    );
  return (
    <section className="detail-section">
      <h2>Einladen</h2>
      <button className="primary full" type="button" onClick={() => create()}>Einladungslink erstellen</button>
      {link && (
        <div className="field link-box">
          <label htmlFor="link">{link.text}</label>
          <input id="link" readOnly value={link.url} onFocus={(e) => e.target.select()} />
          <p className="hint">Gilt einmal und 7 Tage. Schick ihn nur der richtigen Person.</p>
          <button className="secondary" type="button" onClick={() => navigator.clipboard.writeText(link.url).catch(() => setError('Kopieren ging nicht, bitte von Hand markieren.'))}>Link kopieren</button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <h2 style={{ marginTop: 24 }}>Passwort vergessen</h2>
      <ul className="account-list">
        {users.map((u) => <li key={u.id}><span>{u.name}</span><button className="text-btn" type="button" aria-label={`Neuer Link für ${u.name}`} onClick={() => create(u.id, u.name)}>Neuer Link</button></li>)}
      </ul>
    </section>
  );
}
