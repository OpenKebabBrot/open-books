import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dnbTitle, fetchCover, parseDnb, rank, toIsbn13 } from '../server/lookup.ts';
import { boards, DECOR, GAP, spine, splitTitle } from '../src/shelf.ts';
import { shiftPeriod, stats } from '../src/stats.ts';
import { contrastToCream, spineColor } from '../src/color.ts';
import type { Book } from '../server/db.ts';

test('ISBN: Prüfziffer, Umrechnung von ISBN-10, Unsinn', () => {
  assert.equal(toIsbn13('978-3-551-55167-2'), '9783551551672');
  assert.equal(toIsbn13('3-551-55167-7'), '9783551551672');
  assert.equal(toIsbn13('9783551551673'), null);
  assert.equal(toIsbn13('4006381333931'), null);
  assert.equal(toIsbn13('Momo'), null);
});

test('DNB-Titel werden lesbar', () => {
  assert.equal(dnbTitle('[The midnight library] ; Die Mitternachtsbibliothek : Roman / Matt Haig ; aus dem Englischen'), 'Die Mitternachtsbibliothek');
  assert.equal(dnbTitle('Der Herr der Ringe : Die Gefährten / Tolkien'), 'Der Herr der Ringe: Die Gefährten');
  assert.equal(dnbTitle('\u0098Die\u009c Verwandlung'), 'Die Verwandlung');
});

test('DNB-Antwort: Autor, Seiten, ISBN', () => {
  const xml = `<record><recordData><dc><dc:title>Harry &amp; Potter / J. K. Rowling</dc:title><dc:creator>Fritz, Klaus [Übersetzer]</dc:creator>
    <dc:creator>Rowling, J. K. [Verfasser]</dc:creator><dc:identifier xsi:type="tel:ISBN">978-3-551-55167-2 Pp. : DM 26.00</dc:identifier><dc:format>335 S.</dc:format></dc></recordData></record>`;
  assert.deepEqual(parseDnb(xml), [{ isbn: '9783551551672', title: 'Harry & Potter', author: 'J. K. Rowling', pages: 335, cover: 'isbn-9783551551672' }]);
  assert.deepEqual(parseDnb('kaputt'), []);
});

test('Suche: passender Titel zuerst, Doppelte weg', () => {
  const hit = (title: string, author: string) => ({ title, author, isbn: null, pages: 300, cover: null });
  const result = rank('momo ende', [hit('Das Ende der Momo und andere lange Titel', 'X'), hit('Momo', 'Michael Ende'), hit('Momo', 'Michael Ende')]);
  assert.deepEqual(result.map((h) => h.author), ['Michael Ende', 'X']);
});

test('Regal: jedes Buch genau einmal, kein Brett zu breit', () => {
  const books = Array.from({ length: 60 }, (_, i) => ({ id: i, pages: i * 37, title: i % 3 ? 'Momo' : 'Das Schicksal ist ein mieser Verräter' }));
  const widths = books.map((b) => spine(b).width);
  for (const available of [260, 318, 460]) {
    const rows = boards(widths, available);
    assert.deepEqual(rows.flat(), books.map((_, i) => i));
    rows.forEach((row, r) => assert.ok(row.reduce((n, i) => n + widths[i] + GAP, 0) + DECOR[r % DECOR.length].width <= available));
  }
  assert.deepEqual(boards([], 300), []);
});

test('Lange Titel werden geteilt, ohne Wörter zu verlieren', () => {
  assert.deepEqual(splitTitle('Momo'), ['Momo']);
  assert.deepEqual(splitTitle('Donaudampfschifffahrtsgesellschaft'), ['Donaudampfschifffahrtsgesellschaft']);
  const title = 'Harry Potter und der Stein der Weisen';
  assert.equal(splitTitle(title).join(' '), title);
});

const book = (b: Partial<Book>): Book => ({ id: 1, isbn: null, title: 'x', author: '', pages: 300, shelf: 'read', page: 0, started: null, finished: null, rating: 0, notes: '', color: '#455c57', cover: null, ...b });

test('Statistik: Seitenstand zählt am Lesetag, der Rest beim Beenden', () => {
  const books = [book({ id: 1, finished: '2026-12-30', rating: 4 }), book({ id: 2, finished: null }), book({ id: 3, shelf: 'reading' })];
  const log = [{ book: 1, day: '2026-11-30', pages: 100 }, { book: 1, day: '', pages: 50 }, { book: 3, day: '2026-12-02', pages: 40 }];
  const december = stats(books, log, '2026-12');
  assert.equal(december.count, 1);
  assert.equal(december.pages, 190); // 300 - 100 - 50 am 30., dazu 40
  assert.deepEqual(december.bars.map((b) => b.value), [40, 0, 0, 0, 150]);
  assert.equal(december.bars[4].label, '29–31');
  assert.equal(stats(books, log, '2026').pages, 290);
  assert.equal(stats(books, log, '2026').bars[11].value, 1);
  assert.equal(stats([], [], '2027-02').bars.length, 4);
  assert.equal(shiftPeriod('2026-01', -1), '2025-12');
  assert.equal(shiftPeriod('2026', 1), '2027');
});

test('Buchrücken bleiben lesbar, auch bei weißem Cover', () => {
  for (const rgb of [[255, 255, 255], [250, 220, 30], [0, 0, 0], [120, 200, 255]]) {
    const hex = spineColor([...rgb, 255]);
    assert.ok(contrastToCream([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))) >= 4.5, hex);
  }
});

test('Cover: erst DNB, dann Open Library, Ausfall gilt nicht als fehlend', async (t) => {
  const jpeg = () => new Response(new Uint8Array([0xff, 0xd8, 1]));
  const none = () => new Response('', { status: 404 });
  let dnb: () => Response = jpeg;
  let library: () => Response = none;
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const { hostname } = new URL(url);
    asked.push(hostname);
    return hostname === 'portal.dnb.de' ? dnb() : library();
  });
  const isbn = 'isbn-9783551551672';
  assert.equal((await fetchCover(isbn, () => assert.fail('nicht nötig')))?.length, 3);
  dnb = none;
  assert.equal(await fetchCover(isbn, () => {}), null);
  await assert.rejects(fetchCover(isbn, () => { throw new Error('Grenze'); }), /Grenze/);
  dnb = () => new Response('', { status: 500 });
  await assert.rejects(fetchCover(isbn, () => {}), /500/);
  library = jpeg;
  assert.equal((await fetchCover(isbn, () => {}))?.length, 3);
  asked.length = 0;
  await fetchCover('id-1', () => {});
  assert.deepEqual(asked, ['covers.openlibrary.org']);
});
