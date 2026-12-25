# open-books

Bücherregal als Web-App: Bücher per Barcode, Suche oder von Hand erfassen, als Buchrücken im Holzregal sehen, Lesestand, Sterne, Notizen und Statistik führen. Ohne Abo, ohne Tracking.

## Starten

    npm ci
    npm run build
    npm start                          # http://localhost:8798, anders: HOST=… PORT=… DATA=…
    node server/invite.ts --admin      # erster Einladungslink, an die Adresse anhängen

Weitere Einladungen und neue Passwörter gibt es danach in der App unter „Konto“. Prüfen: `npm test && npm run build`.

## Betreiben

    mkdir -p data && docker compose up -d --build
    docker compose exec web node server/invite.ts --admin

Die Anmeldung und die Kamera brauchen HTTPS (außer auf localhost). In `.env`: `DATA_DIR` (Ordner für die Daten, gehört Benutzer 1000), `BIND` (Adresse, Standard nur 127.0.0.1) und `PROXY_IP` (Adresse des Reverse Proxy, der `X-Real-IP` setzt; sonst zählen alle Besucher als einer).

## Daten

Alles liegt in `DATA_DIR`: `books.db`, Cover und tägliche Backups der letzten 14 Tage. Die Backups liegen auf derselben Festplatte, eine Kopie woanders ist sinnvoll. Wiederherstellen: Container stoppen, `books.db-wal` und `books.db-shm` löschen, Backup nach `books.db` kopieren, starten. Danach gelten alte Sitzungen, Links und Passwörter aus dem Backup wieder; wer sicher gehen will, leert vorher die Tabellen `sessions` und `invites`.

Buchdaten: [Deutsche Nationalbibliothek](https://www.dnb.de) und [Open Library](https://openlibrary.org), von beiden auch die Cover. Die Cover der DNB stammen aus dem VLB (MVB); wer die App selbst betreibt, klärt deren Nutzung selbst. Suchanfragen gehen vom Server dorthin, ohne Namen oder Konto.

## Lizenz

[MIT](LICENSE)
