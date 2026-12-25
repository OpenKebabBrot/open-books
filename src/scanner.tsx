import { useEffect, useRef, useState } from 'react';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } });

const MESSAGES: Record<string, string> = {
  NotAllowedError: 'Die Kamera ist nicht erlaubt. Erlaube sie in den Einstellungen oder suche das Buch per Titel.',
  NotFoundError: 'Keine Kamera gefunden.',
  NotReadableError: 'Die Kamera wird gerade von einer anderen App benutzt.',
};

export default function Scanner({ onIsbn }: { onIsbn: (isbn: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const found = useRef(onIsbn);
  found.current = onIsbn;
  const [message, setMessage] = useState('Kamera startet …');

  // iOS hält die Kamera an, wenn die App im Hintergrund ist: danach neu starten.
  const [run, setRun] = useState(0);
  useEffect(() => {
    const onChange = () => void (document.visibilityState === 'visible' && setRun((n) => n + 1));
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | undefined;
    const stop = () => {
      stopped = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

    (async () => {
      if (!navigator.mediaDevices) throw new Error('Kamera braucht eine sichere Verbindung (https).');
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      if (stopped) return stop();
      const el = video.current!;
      el.srcObject = stream;
      await el.play();
      setMessage('');
      while (!stopped) {
        if (el.videoWidth) {
          canvas.width = el.videoWidth;
          canvas.height = el.videoHeight;
          ctx.drawImage(el, 0, 0);
          const codes = await readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), { formats: ['EAN13'], tryHarder: true, maxNumberOfSymbols: 4 });
          // Auf Büchern steht oft noch ein Preis-Code: nur 978/979 ist eine ISBN.
          const isbn = codes.map((c) => c.text).find((t) => /^97[89]\d{10}$/.test(t));
          if (isbn && !stopped) {
            stop();
            found.current(isbn);
            return;
          }
        }
        await new Promise((r) => setTimeout(r, 120));
      }
    })().catch((e) => {
      if (!stopped) setMessage(MESSAGES[e.name] ?? e.message ?? 'Die Kamera startet nicht.');
      stop();
    });
    return stop;
  }, [run]);

  return (
    <div className="camera">
      <video ref={video} muted playsInline aria-label="Kamerabild" />
      {message && <p role="status">{message}</p>}
    </div>
  );
}
