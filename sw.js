// Service worker: l'app funziona offline. Tutti i file sono messi in cache
// all'installazione; quando cambia VERSION si scarica tutto di nuovo.
const VERSION = '1.30.2';
const CACHE = `dk3-roster-${VERSION}`;
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/hotel-sheet.js', 'js/crew-sheet.js', 'js/day-cards.js', 'js/delay-card.js', 'js/db.js', 'js/importer.js', 'js/polyfills.js', 'js/state.js', 'js/timefmt.js', 'js/util.js', 'js/version.js', 'js/seen.js', 'js/update.js',
  'js/views-calendar.js', 'js/weather-ui.js', 'js/views-map.js', 'js/map.js', 'js/worldmap.js', 'js/views-detail.js', 'js/views-list.js', 'js/views-more.js', 'js/views-recurrent.js', 'js/views-stats.js',
  'src/parser.js', 'src/trips.js', 'src/family.js', 'src/tails.js', 'src/weather.js', 'src/labels.js', 'src/i18n.js', 'src/hotel.js', 'src/airlines.js', 'src/ftl.js', 'src/delayed.js', 'src/geo.js', 'src/airports-geo.js', 'src/airports-icao.js', 'src/tz.js', 'src/timeline.js', 'src/recurrent.js', 'src/diff.js', 'src/merge.js', 'src/planned.js', 'src/scheduled.js', 'src/stats.js', 'src/contract.js', 'src/transfer.js', 'src/ics.js', 'src/backup.js',
  'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  // cache:'reload': i file si scaricano dal sito, mai dalla cache HTTP del browser
  // (GitHub Pages la tiene ~10 minuti: senza questo, la nuova versione poteva
  // contenere i file vecchi e l'app restava alla versione precedente).
  const fresh = FILES.map((f) => new Request(f, { cache: 'reload' }));
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(fresh)).then(() => self.skipWaiting()));
});

// L'app può chiedere di attivare subito una versione in attesa.
self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; // es. meteo: passa diretto
  if (url.searchParams.has('dk3-update-check')) return; // controllo versione: sempre in rete, mai in cache
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).catch(() => (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
