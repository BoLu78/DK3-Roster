// DK3 Roster - avvio, navigazione e import.
import { h, fmtMonth, todayIso } from './util.js';
import { state, actions, hasData, monthKeys, saveSettings } from './state.js';
import { VERSION } from './version.js';
import { checkForUpdate } from './update.js';
import { allImports, addImport, putImport, allCrewLegs } from './db.js';
import { matchImportedCrew } from '../src/crew.js';
import { mergeImports, pendingChangeDates } from '../src/merge.js';
import { analyze } from '../src/ftl.js';
import { dutyTails } from '../src/tails.js';
import { readRoster, ImportError } from './importer.js';
import { renderList, monthStep } from './views-list.js';
import { renderCalendar } from './views-calendar.js';
import { renderStats } from './views-stats.js';
import { renderRecurrent, alertCount } from './views-recurrent.js';
import { renderMore, showImportSheet, restoreBackup } from './views-more.js';
import { renderMap } from './views-map.js';
import { loadWeather, refreshWeather } from './weather-ui.js';
import { showDetail } from './views-detail.js';
import { tr } from '../src/i18n.js';

const $ = (id) => document.getElementById(id);
const view = $('view');

const ICONS = {
  list: '<path d="M4 6h16M4 12h16M4 18h10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  map: '<path d="M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z M9 4v13.5 M15 6.5V20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>',
  stats: '<path d="M5 20V11M12 20V4M19 20v-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  exp: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7v5l3.2 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  more: '<circle cx="5" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="19" cy="12" r="1.8" fill="currentColor"/>',
};
const TABS = () => [['list', tr('Turni', 'Roster')], ['cal', tr('Calendario', 'Calendar')], ['map', tr('Mappa', 'Map')], ['stats', tr('Statistiche', 'Stats')], ['exp', tr('Scadenze', 'Expiry')], ['more', tr('Altro', 'More')]];

// ---------------------------------------------------------------- dati
function computeFtl() {
  try {
    state.tails = dutyTails([...state.data.days.values()].sort((a, b) => a.date.localeCompare(b.date)), state.data.airports, state.data.pilot?.base ?? 'MXP');
  } catch (e) {
    console.error(e);
    state.tails = new Map();
  }
  try {
    state.ftl = analyze([...state.data.days.values()], { base: state.data.pilot?.base ?? 'MXP', airports: state.data.airports, crewByDuty: state.settings.ftlCrew ?? {}, cabinRestByDuty: state.settings.ftlCabinRest ?? {}, hubs: state.settings.hubs ?? ['MXP', 'VRN', 'FCO'], role: state.settings.role, standbyDefault: state.settings.standbyDefault ?? 'other' });
  } catch (e) {
    console.error('Controllo FTL non riuscito', e);
    state.ftl = null;
  }
}
actions.ftlChanged = (date) => {
  computeFtl();
  if (date) showDetail(date);
  render();
};

async function load() {
  state.imports = await allImports();
  state.data = mergeImports(state.imports);
  try { state.crewLegs = await allCrewLegs(); } catch { state.crewLegs = []; }
  state.crewByLeg = matchImportedCrew([...state.data.days.values()], state.crewLegs).byLeg;
  state.pending = pendingChangeDates(state.imports);
  computeFtl();
  const keys = monthKeys();
  if (!keys.includes(state.month)) {
    const t = todayIso().slice(0, 7);
    state.month = keys.includes(t) ? t : keys.at(-1) ?? null;
  }
}

// ---------------------------------------------------------------- interfaccia
function renderTabs() {
  const n = alertCount();
  $('tabs').setAttribute('aria-label', tr('Sezioni', 'Sections'));
  $('tabs').replaceChildren(...TABS().map(([id, label]) => h('button', { 'aria-current': state.tab === id ? 'page' : null, 'aria-label': label, onclick: () => actions.go(id) },
    h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', html: ICONS[id] }), label, id === 'exp' && n ? h('span', { class: 'badge' }, n) : null)));
}

function renderTop() {
  const top = $('topbar');
  const monthly = ['list', 'cal', 'map', 'stats'].includes(state.tab) && hasData();
  if (monthly) {
    const keys = monthKeys();
    const i = keys.indexOf(state.month);
    top.replaceChildren(
      h('button', { class: 'nav', disabled: i <= 0, onclick: () => { monthStep(-1); render(); }, 'aria-label': tr('Mese precedente', 'Previous month') }, '‹'),
      h('h1', {}, fmtMonth(state.month)),
      h('button', { class: 'nav', disabled: i >= keys.length - 1, onclick: () => { monthStep(1); render(); }, 'aria-label': tr('Mese successivo', 'Next month') }, '›'),
      keys.includes(todayIso().slice(0, 7)) && state.month !== todayIso().slice(0, 7) ? h('button', { class: 'action', onclick: () => { state.month = todayIso().slice(0, 7); render(); } }, tr('Oggi', 'Today')) : h('button', { class: 'action', onclick: () => actions.pickPdf(), 'aria-label': tr('Importa PDF', 'Import PDF') }, '＋ PDF'));
  } else {
    top.replaceChildren(h('h1', {}, { exp: tr('Scadenze', 'Expiry'), more: tr('Altro', 'More') }[state.tab] ?? 'DK3 Roster'));
  }
}

function emptyState() {
  const roleBtn = (role, label) => h('button', { class: state.settings.role === role ? 'btn' : 'btn secondary', 'aria-pressed': String(state.settings.role === role), onclick: () => { state.settings.role = role; saveSettings(); render(); } }, label);
  return h('div', { class: 'empty-state' }, h('div', { class: 'ico', 'aria-hidden': 'true' }, '✈️'), h('h2', {}, 'DK3 Roster'),
    h('p', {}, tr('I tuoi turni Neos sul telefono, senza account e senza inviare dati da nessuna parte.', 'Your Neos roster on your phone, with no account and no data sent anywhere.')),
    h('ol', { class: 'onboarding' },
      h('li', {}, h('b', {}, tr('Installa l’app: ', 'Install the app: ')), tr('da Safari/Chrome usa “Aggiungi alla schermata Home”.', 'in Safari/Chrome use “Add to Home Screen”.')),
      h('li', {}, h('b', {}, tr('Esporta il PDF: ', 'Export the PDF: ')), tr('in NetLine/Crew apri “Individual duty plan” e salva/condividi il PDF.', 'in NetLine/Crew open “Individual duty plan” and save/share the PDF.')),
      h('li', {}, h('b', {}, tr('Importa qui: ', 'Import it here: ')), tr('tocca “Importa PDF” e scegli il file. A ogni nuovo roster, importa il PDF nuovo.', 'tap “Import PDF” and pick the file. For every new roster, import the new PDF.')),
      h('li', {}, h('b', {}, tr('Fai un backup: ', 'Make a backup: ')), tr('da Altro → Backup, così non perdi i turni se cambi telefono.', 'in More → Backup, so you do not lose your roster if you change phone.'))),
    h('p', {}, tr('Sei pilota o assistente di volo? Serve per mostrare solo i controlli giusti.', 'Are you a pilot or cabin crew? This shows only the right checks.')),
    h('div', { class: 'row', style: 'gap:8px;justify-content:center' }, roleBtn('pilot', tr('Pilota', 'Pilot')), roleBtn('cabin', tr('Assistente di volo', 'Cabin crew'))),
    h('button', { class: 'btn', onclick: () => actions.pickPdf() }, tr('Importa PDF', 'Import PDF')));
}

function versionBanner() {
  if (!state.imports.length || state.settings.lastSeenVersion === VERSION) return null;
  return h('div', { class: 'card update-banner', role: 'status' },
    h('b', {}, tr(`Novità nella versione ${VERSION}`, `What’s new in version ${VERSION}`)),
    h('p', { class: 'muted' }, tr('Equipaggi da NetLine: con il segnalibro in Altro scarichi gli equipaggi del mese e li importi qui, solo su questo telefono. Dettagli in Altro → Equipaggi da NetLine.', 'Crew from NetLine: with the bookmark in More you download the month’s crews and import them here, on this phone only. Details in More → Crew from NetLine.')),
    h('button', { class: 'btn secondary small', onclick: () => { state.settings.lastSeenVersion = VERSION; saveSettings(); render(); } }, tr('Ho capito', 'Got it')));
}

function render() {
  renderTabs();
  renderTop();
  const needsData = ['list', 'cal', 'map', 'stats'].includes(state.tab);
  const banner = versionBanner();
  if (needsData && !hasData()) view.replaceChildren(emptyState());
  else if (state.tab === 'list') renderList(view);
  else if (state.tab === 'cal') renderCalendar(view);
  else if (state.tab === 'map') renderMap(view);
  else if (state.tab === 'stats') renderStats(view);
  else if (state.tab === 'exp') renderRecurrent(view);
  else renderMore(view);
  if (banner && hasData()) view.prepend(banner);
}

let toastTimer;
actions.toast = (msg) => {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3200);
};
actions.go = (tab) => {
  actions.closeSheet();
  state.tab = tab;
  render();
  view.scrollTop = 0;
};
actions.openDay = (date) => {
  showDetail(date);
};
actions.closeSheet = () => {
  $('sheet').hidden = true;
  $('sheet').replaceChildren();
};
actions.refresh = async () => {
  await load();
  render();
};
actions.pickPdf = () => $('file').click();

// ---------------------------------------------------------------- import
function busy(msg) {
  const t = $('toast');
  t.replaceChildren(h('span', { class: 'spinner' }), msg);
  t.hidden = false;
}

export async function importBuffer(buffer, fileName) {
  busy(tr('Leggo il PDF…', 'Reading the PDF…'));
  try {
    const { record, reread, guard = [] } = await readRoster(buffer, state.imports, fileName);
    if (guard.length) {
      const lines = guard.map((g) => g.kind === 'different-person'
        ? tr('Attenzione: questo PDF sembra di un’altra persona (codice diverso da quello già importato).', 'Warning: this PDF looks like it belongs to someone else (different code from the one already imported).')
        : g.kind === 'older-print'
          ? tr('Attenzione: questo PDF è stato stampato prima di quello già presente per lo stesso periodo. I turni più recenti non verranno sovrascritti.', 'Warning: this PDF was printed before the one already present for the same period. Newer duties will not be overwritten.')
          : tr('Attenzione: nel PDF manca la data di stampa, quindi non posso verificare se è la versione più recente.', 'Warning: the PDF has no print date, so I cannot check whether it is the newest version.'));
      if (!confirm(`${lines.join('\n')}\n\n${tr('Importarlo comunque?', 'Import it anyway?')}`)) {
        $('toast').hidden = true;
        return;
      }
    }
    if (reread) await putImport(record);
    else record.id = await addImport(record);
    await load();
    state.month = record.roster.meta.periodStart.slice(0, 7);
    $('toast').hidden = true;
    render();
    if (reread) actions.toast(tr('PDF già importato: riletto con la versione attuale dell’app', 'PDF already imported: re-read with the current app version'));
    else showImportSheet(state.imports.find((i) => i.id === record.id), { fresh: true });
  } catch (e) {
    $('toast').hidden = true;
    const msg = e instanceof ImportError ? e.message : tr(`Errore durante l'import: ${e?.message ?? e}`, `Import error: ${e?.message ?? e}`);
    if (!(e instanceof ImportError)) console.error(e);
    alert(msg);
  }
}

$('file').addEventListener('change', async (ev) => {
  const f = ev.target.files?.[0];
  ev.target.value = '';
  if (f) await importBuffer(await f.arrayBuffer(), f.name);
});
$('restore').addEventListener('change', async (ev) => {
  const f = ev.target.files?.[0];
  ev.target.value = '';
  if (!f) return;
  try {
    if (await restoreBackup(f)) {
      await actions.refresh();
      actions.toast(tr('Backup ripristinato', 'Backup restored'));
    }
  } catch (e) {
    alert(e.message ?? String(e));
  }
});
window.addEventListener('popstate', () => actions.closeSheet());
async function updateWeather(force = false) {
  if (await refreshWeather({ force })) {
    const open = !$('sheet').hidden;
    const body = $('sheet').querySelector('.body');
    const top = body?.scrollTop ?? 0;
    render();
    if (open && showDetail.current) {
      showDetail(showDetail.current);
      const b = $('sheet').querySelector('.body');
      if (b) b.scrollTop = top;
    }
  }
}
let lastUpdateCheck = 0;
async function maybeCheckUpdate() {
  if (Date.now() - lastUpdateCheck < 30 * 60000) return;
  lastUpdateCheck = Date.now();
  try { await checkForUpdate(); } catch { lastUpdateCheck = 0; /* offline o sito irraggiungibile: riprova al prossimo ritorno in primo piano */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    maybeCheckUpdate();
    if (hasData()) {
      render(); // aggiorna "oggi" e le scadenze
      updateWeather(); // il meteo si riscarica se ha più di 3 ore
    }
  }
});

// ---------------------------------------------------------------- avvio
// Il Briefing è stato tolto (6 ott 2026): cancella dal telefono i suoi dati e le regole importate
try {
  ['dk3-briefing', 'dk3-rules'].forEach((k) => localStorage.removeItem(k));
} catch {
  /* archivio non disponibile */
}
loadWeather();
try {
  await load();
} catch (e) {
  console.error(e);
  actions.toast(tr('Archivio non disponibile: i dati non verranno salvati', 'Storage not available: data will not be saved'));
}
render();
updateWeather();
maybeCheckUpdate();
navigator.storage?.persist?.().then((ok) => {
  if (!ok && hasData()) actions.toast(tr('Archivio non persistente: fai un backup da Altro, il telefono potrebbe cancellare i dati', 'Storage is not persistent: make a backup in More, the phone may delete the data'));
}).catch(() => {});

// in sviluppo (localhost) il service worker è spento, per vedere subito le modifiche; si prova con ?sw
const dev = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && !location.search.includes('sw');
if ('serviceWorker' in navigator && !dev) {
  const hadController = !!navigator.serviceWorker.controller;
  // updateViaCache:'none': sw.js si riscarica sempre dal sito, mai dalla cache HTTP
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch((e) => console.warn('Service worker non attivo', e));
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloading) { reloading = true; location.reload(); } // nuova versione dell'app, una volta sola
  });
}
