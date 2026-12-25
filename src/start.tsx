import { useEffect, useState, type FormEvent } from 'react';
import { checkInvite, login, register } from './api.ts';
import * as saver from './saver.ts';
import { Field, go, message } from './ui.tsx';

export function Start({ invite, onSwitch, onDone }: { invite?: string; onSwitch: () => void; onDone: () => Promise<void> }) {
  // undefined = wird geprüft, null = neues Konto, Text = neues Passwort für dieses Konto
  const [reset, setReset] = useState<string | null>();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState('');

  useEffect(() => {
    if (invite) checkInvite(invite).then((r) => setReset(r.name), (e) => setError(message(e)));
  }, [invite]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const before = saver.stop();
    try {
      if (invite) {
        await register(invite, name, password);
        onSwitch();
        setCreated(reset ?? name.trim());
      } else {
        await login(name, password);
        onSwitch();
        await onDone();
      }
    } catch (e) {
      if (before) saver.start(before);
      setError(message(e));
    }
    setBusy(false);
  }

  if (created)
    return (
      <div className="start">
        <h1>Geschafft, {created}!</h1>
        <p className="sub">So liegt Cherry Shelf wie eine App auf deinem iPhone:</p>
        <ol className="steps">
          <li>Tippe in Safari auf „Teilen“.</li>
          <li>Wähle „Zum Home-Bildschirm“.</li>
          <li>Öffne Cherry Shelf dort und melde dich einmal mit deinem Namen und Passwort an.</li>
        </ol>
        <button className="primary full" onClick={async () => { await onDone(); go('regal'); }}>Weiter zum Regal</button>
      </div>
    );

  if (invite && reset === undefined)
    return (
      <div className="start">
        <h1>Deine Einladung</h1>
        {error ? <><p className="error" role="alert">{error}</p><button className="secondary" onClick={() => go('regal')}>Zur Anmeldung</button></> : <p className="sub" role="status">Wird geprüft …</p>}
      </div>
    );

  return (
    <div className="start">
      <h1>{!invite ? 'Schön, dass du da bist.' : reset ? `Neues Passwort für ${reset}` : 'Willkommen bei Cherry Shelf'}</h1>
      <p className="sub">{!invite ? 'Melde dich an, um dein Regal zu öffnen.' : reset ? 'Danach meldest du dich überall neu an.' : 'Such dir einen Namen und ein Passwort aus.'}</p>
      <form onSubmit={submit}>
        {!reset && <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" autoCapitalize="words" autoCorrect="off" maxLength={30} required /></Field>}
        {reset && <input type="hidden" name="username" value={reset} autoComplete="username" />}
        <Field label="Passwort" hint={invite && 'Mindestens 8 Zeichen.'}>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={invite ? 'new-password' : 'current-password'} minLength={invite ? 8 : undefined} maxLength={200} required />
        </Field>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary full" disabled={busy}>{busy ? 'Moment …' : !invite ? 'Anmelden' : reset ? 'Passwort speichern' : 'Konto anlegen'}</button>
      </form>
      {!invite && <p className="empty-hint">Passwort vergessen? Lass dir einen neuen Link schicken.</p>}
    </div>
  );
}
