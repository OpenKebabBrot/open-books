import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import './style.css';

// Fängt auch Nachladefehler ab, wenn seit dem Öffnen eine neue Version erschienen ist.
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="app start">
        <h1>Kurz neu laden</h1>
        <p className="sub">Es gibt eine neue Version, oder die Verbindung war weg.</p>
        <button className="primary full" type="button" onClick={() => location.reload()}>Neu laden</button>
      </main>
    );
  }
}

createRoot(document.getElementById('root')!).render(<StrictMode><Boundary><App /></Boundary></StrictMode>);
navigator.serviceWorker?.register('/sw.js').catch(console.error);
