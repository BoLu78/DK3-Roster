// "Altro": cronologia, impostazioni, backup, informazioni.
import { h, fmtDayShort, fmtDayLong, fmtMonth, mmToHm } from './util.js';
import { state, actions, saveSettings, homeTravelMin, guaranteedMin } from './state.js';
import { checkTotals } from '../src/parser.js';
import { deleteImport, clearImports, replaceImports, putImport, allImports } from './db.js';
import { VERSION } from './version.js';
import { refreshWeather, clearWeather } from './weather-ui.js';
import { markAllSeen } from './seen.js';
import { forceReload, checkForUpdate } from './update.js';
import { importDiagnostic } from '../src/merge.js';
import { validateBackup, makeBackup } from '../src/backup.js';
import { fleetsFlown, fleetsInExpiries, countsFleet } from './views-recurrent.js';
import { tr, setLang, locale } from '../src/i18n.js';
import { changeLine } from '../src/diff.js';

const sheet = () => document.getElementById('sheet');

function download(filename, text, type) {
  const blob = new Blob([text], { type });
  const file = new File([blob], filename, { type });
  if (navigator.canShare?.({ files: [file] })) {
    return navigator.share({ files: [file], title: filename }).catch((e) => {
      if (e?.name !== 'AbortError') throw e;
    });
  }
  const a = h('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 2000);
}

// ---- schermata "risultato import" / dettaglio di un import
export function showImportSheet(imp, { fresh = false } = {}) {
  const r = imp.roster;
  const c = checkTotals(r);
  const el = sheet();
  el.hidden = false;
  const mark = (ok) => (ok == null ? '' : ok ? h('span', { class: 'ok' }, ' ✓') : h('span', { class: 'bad' }, tr(' ≠ diverso dal PDF', ' ≠ differs from PDF')));
  const ch = imp.changes;
  const group = (title, list) => list?.length
    ? h('div', { class: 'card' }, h('h2', {}, `${title} (${list.length})`), list.map((x) => h('button', { class: 'row', style: 'display:block;width:100%;text-align:left;padding:8px 0;border-top:1px solid var(--sep)', onclick: () => actions.openDay(x.date) }, h('b', {}, fmtDayLong(x.date)), h('ul', { style: 'margin:2px 0 0 18px;padding:0' }, x.lines.map((l) => h('li', { class: 'muted' }, changeLine(l)))))))
    : null;
  el.replaceChildren(
    h('header', {}, h('button', { onclick: () => { actions.closeSheet(); }, 'aria-label': tr('Chiudi', 'Close') }, tr('‹ Indietro', '‹ Back')), h('h1', {}, fresh ? tr('Import completato', 'Import complete') : 'Import'), h('span', { style: 'min-width:44px' })),
    h('div', { class: 'body' },
      h('div', { class: 'card' }, h('h2', {}, 'PDF'),
        h('div', {}, h('b', {}, `${fmtDayShort(r.meta.periodStart)} – ${fmtDayShort(r.meta.periodEnd)} ${r.meta.periodEnd.slice(0, 4)}`)),
        h('div', { class: 'muted' }, `${tr('Stampato', 'Printed')} ${r.meta.printedAt?.replace('T', ' ') ?? '—'} · ${tr('importato', 'imported')} ${imp.importedAt.slice(0, 16).replace('T', ' ')}`),
        h('div', { style: 'margin-top:8px' },
          h('div', { class: 'cmp' }, h('span', {}, 'FT'), h('span', {}, `${c.computed.ft} (PDF ${c.printed.ft ?? '—'})`, mark(c.ftOk))),
          h('div', { class: 'cmp' }, h('span', {}, 'DT'), h('span', {}, `${c.computed.dt} (PDF ${c.printed.dt ?? '—'})`, mark(c.dtOk))),
          h('div', { class: 'cmp' }, h('span', {}, tr('Giorni Off', 'Days off')), h('span', {}, `${c.computed.offDays} (PDF ${c.printed.offDays ?? '—'})`, mark(c.offOk)))),
        [c.ftOk, c.dtOk, c.offOk].includes(false) ? h('div', { class: 'bad', role: 'alert', style: 'margin-top:8px;font-weight:700' }, tr('Attenzione: i totali calcolati non coincidono con quelli stampati nel PDF. Controlla i giorni prima di fidarti dei calcoli.', 'Warning: computed totals do not match the totals printed in the PDF. Check the days before trusting the calculations.')) : null,
        r.warnings?.length ? h('div', { class: 'bad', role: 'alert', style: 'margin-top:8px' }, r.warnings.join(' · ')) : null,
        h('button', { class: 'btn secondary small', style: 'margin-top:10px', onclick: async () => {
          const text = importDiagnostic({ version: VERSION, roster: r, check: c });
          try { await navigator.clipboard.writeText(text); actions.toast(tr('Diagnostica copiata (senza dati dei turni)', 'Diagnostic copied (no roster data)')); }
          catch { prompt(tr('Copia la diagnostica:', 'Copy the diagnostic:'), text); }
        } }, tr('Copia diagnostica senza dati turni', 'Copy diagnostic without roster data'))),
      ch ? [h('div', { class: 'card changes' }, h('h2', {}, tr('Cosa è cambiato rispetto alla versione precedente', 'What changed since the previous version')), h('div', {}, tr(`${ch.count} giorn${ch.count === 1 ? 'o' : 'i'}: ${ch.added.length} aggiunt${ch.added.length === 1 ? 'o' : 'i'}, ${ch.removed.length} tolt${ch.removed.length === 1 ? 'o' : 'i'}, ${ch.changed.length} modificat${ch.changed.length === 1 ? 'o' : 'i'}`, `${ch.count} day${ch.count === 1 ? '' : 's'}: ${ch.added.length} added, ${ch.removed.length} removed, ${ch.changed.length} changed`))), group(tr('Aggiunti', 'Added'), ch.added), group(tr('Tolti', 'Removed'), ch.removed), group(tr('Modificati', 'Changed'), ch.changed),
        imp.seen && !state.pending.size ? null : h('button', { class: 'btn secondary', onclick: async () => { await markAllSeen(); await actions.refresh(); actions.toast(tr('Pallini tolti', 'Markers cleared')); showImportSheet(state.imports.find((i) => i.id === imp.id) ?? imp); } }, tr('Segna tutte come viste (toglie i pallini)', 'Mark all as seen (clears markers)'))]
        : h('div', { class: 'card' }, h('h2', {}, tr('Modifiche', 'Changes')), h('div', { class: 'muted' }, state.imports.length > 1 ? tr('Nessuna modifica rispetto alla versione precedente.', 'No changes since the previous version.') : tr('Primo import di questo periodo: niente da confrontare.', 'First import for this period: nothing to compare.'))),
      h('button', { class: 'btn', onclick: () => actions.closeSheet() }, fresh ? tr('Fine', 'Done') : tr('Chiudi', 'Close')),
      fresh ? null : h('button', { class: 'btn danger', onclick: async () => { if (confirm(tr('Eliminare questo import? I giorni tornano alla versione precedente.', 'Delete this import? The days go back to the previous version.'))) { await deleteImport(imp.id); actions.closeSheet(); await actions.refresh(); actions.toast(tr('Import eliminato', 'Import deleted')); } } }, tr('Elimina questo import', 'Delete this import'))));
}

// Hub della compagnia: partendo da qui la Cpt Discretion è da evitare (OMA 7.2.1)
const HUB_DEFAULT = ['MXP', 'VRN', 'FCO'];
function hubsCard(s) {
  const hubs = new Set(s.hubs ?? HUB_DEFAULT);
  const extra = [...hubs].filter((x) => !HUB_DEFAULT.includes(x));
  const save = (list) => {
    s.hubs = [...new Set(list)];
    saveSettings();
    actions.ftlChanged();
  };
  const boxes = HUB_DEFAULT.map((code) => {
    const cb = h('input', { type: 'checkbox', checked: hubs.has(code) });
    cb.addEventListener('change', () => save([...HUB_DEFAULT.filter((c) => c === code ? cb.checked : hubs.has(c)), ...extra]));
    return h('label', { class: 'field' }, h('span', {}, { MXP: 'MXP Malpensa', VRN: 'VRN Verona', FCO: 'FCO Fiumicino' }[code]), cb);
  });
  const other = h('input', { type: 'text', value: extra.join(', '), placeholder: tr('es. NAP', 'e.g. NAP'), autocapitalize: 'characters', style: 'width:8em' });
  other.addEventListener('change', () => {
    const list = other.value.toUpperCase().split(/[^A-Z]+/).filter((x) => /^[A-Z]{3}$/.test(x));
    save([...HUB_DEFAULT.filter((c) => hubs.has(c)), ...list]);
  });
  return h('div', { class: 'card' }, h('h2', {}, 'Hub (Cpt Discretion)'), boxes,
    h('label', { class: 'field' }, h('span', {}, tr('Altri hub', 'Other hubs')), other),
    h('p', { class: 'muted', style: 'font-size:13px;margin-top:8px' }, tr('Se il primo volo parte da un hub, nel riquadro FDP la Cpt Discretion compare con l’avviso “da evitare”: lì ci sono riserve e stand-by (OMA 7.2.1).', 'If the first flight departs from a hub, the FDP box shows Cpt Discretion with a “to be avoided” warning: reserve and standby crew are available there (OM-A 7.2.1).')));
}

// ---- schermata Altro
export function renderMore(view) {
  const imports = [...state.imports].sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  const s = state.settings;
  const parts = [];

  // lingua dell'app
  const en = h('input', { type: 'checkbox', checked: s.lang === 'en' });
  en.addEventListener('change', () => {
    s.lang = en.checked ? 'en' : 'it';
    saveSettings();
    setLang(s.lang);
    actions.ftlChanged(); // le note FTL si riscrivono nella nuova lingua, poi si ridisegna tutto
  });
  parts.push(h('div', { class: 'card' }, h('h2', {}, 'Lingua / Language'),
    h('label', { class: 'field' }, h('span', {}, 'App in inglese / English'), en),
    h('p', { class: 'muted', style: 'font-size:13px;margin-top:8px' }, tr('Menu, pulsanti e note FTL in inglese. I testi del PDF (hotel, note) restano come sono.', 'Menus, buttons and FTL notes in English. Text from the PDF (hotels, remarks) stays as it is.'))));

  parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Guida rapida e novità', 'Quick guide and what’s new')),
    h('details', { class: 'howto' }, h('summary', {}, tr('Come si usa', 'How to use it')),
      h('ol', {},
        h('li', {}, tr('Installa l’app con “Aggiungi alla schermata Home”.', 'Install the app with “Add to Home Screen”.')),
        h('li', {}, tr('In NetLine/Crew esporta il PDF “Individual duty plan”.', 'In NetLine/Crew export the “Individual duty plan” PDF.')),
        h('li', {}, tr('Importalo qui con “＋ PDF”. A ogni cambio roster importa il PDF nuovo: l’app evidenzia le modifiche.', 'Import it here with “＋ PDF”. For every roster change import the new PDF: the app highlights changes.')),
        h('li', {}, tr('Fai ogni tanto un backup da qui sotto e conservalo dove tieni i documenti importanti.', 'Make a backup below from time to time and keep it with your important documents.')))),
    h('details', { class: 'howto' }, h('summary', {}, tr(`Novità versione ${VERSION}`, `What’s new in ${VERSION}`)),
      h('ul', {},
        h('li', {}, tr('Ore minime garantite a scelta in Altro → Contratto e ruolo (standard 50 h).', 'Guaranteed hours can be chosen in More → Contract and role (standard 50 h).')),
        h('li', {}, tr('Stand-by: nel dettaglio del giorno c’è la verifica (durata, quanto conta come servizio, fino a che ora una chiamata non riduce l’FDP).', 'Standby: the day details show a check (duration, how much counts as duty, until when a call-out does not reduce the FDP).')),
        h('li', {}, tr('Tolto l’export nel Calendario (.ics), che creava doppioni.', 'Calendar export (.ics) removed: it created duplicates.')),
        h('li', {}, tr('Delayed reporting (OMA 7.2.2): nel dettaglio del giorno metti la spunta, scrivi l’ora dell’avviso e il nuovo check-in e vedi inizio FDP, massimo e ora entro cui finire.', 'Delayed reporting (OM-A 7.2.2): in the day details tick the box, enter the time you were told and the new check-in to see FDP start, maximum and the time to finish by.')),
        h('li', {}, tr('Visita medica (RAD) riconosciuta dal PDF con orari e luogo: non è riposo né servizio e non entra in FT, DT o soglia 50 ore; avviso se il giorno prima non è libero locale.', 'Medical checks (RAD) recognised from the PDF with time and place: neither rest nor duty, outside FT, DT and the 50-hour threshold; warning if the day before is not a local day off.')),
        h('li', {}, tr('Soglia 50 ore più chiara in Statistiche: formula esplicita (50:00 − giorni ferie/malattia × 1:40) e DH al 50% con i mezzi minuti esatti.', 'Clearer 50-hour threshold in Statistics: explicit formula (50:00 − leave/sick days × 1:40) and DH at 50% with exact half minutes.')),
        h('li', {}, tr('Rimossa la funzione equipaggi da NetLine: app tornata come prima, con sigle del PDF e nomi scritti a mano.', 'NetLine crew feature removed: the app is back to PDF codes and hand-written names.')),
        h('li', {}, tr('Trasferimenti in una sola card: terra e DH insieme, con i mezzi e l’attesa in piccolo; toccala per i dettagli di ogni tratta.', 'Positioning in a single card: ground and DH together, with each leg and the wait in small print; tap it for full leg details.')),
        h('li', {}, tr('Card hotel e nomi aeroporto più puliti: niente nomi spezzati o troncati a metà.', 'Tidier hotel cards and airport names: no split or half-truncated names.')),
        h('li', {}, tr('Aggiornamento dell’app corretto: se resta una versione vecchia, chiudi del tutto l’app e riaprila, poi Altro → Aggiorna l’app.', 'App updating fixed: if an old version sticks, fully close and reopen the app, then More → Update the app.')),
        h('li', {}, tr('Statistiche riordinate: limiti annuali in righe chiare, senza conteggio ferie.', 'Tidier statistics: annual limits in clear rows, leave balance removed.')),
        h('li', {}, tr('Avvisi se importi un PDF di un’altra persona o più vecchio di quello presente.', 'Warnings if you import someone else’s PDF or an older one.')),
        h('li', {}, tr('Stand-by aeroportuale e non aeroportuale con regole diverse; riduzioni FDP e tetto 16 h.', 'Airport and other standby with different rules; FDP reductions and the 16 h cap.')),
        h('li', {}, tr('Ruolo pilota/assistente, limiti annuali e riposi contrattuali.', 'Pilot/cabin role, annual limits and contractual days off.')),
        h('li', {}, tr('Backup completo con impostazioni e nomi equipaggio locali, verificato prima del ripristino.', 'Full backup with settings and local crew names, checked before restoring.'))))));

  // stile dell'elenco turni
  const style = h('div', { class: 'seg' }, [['cards', tr('Card', 'Cards')], ['compact', tr('Compatto', 'Compact')]].map(([v, label]) =>
    h('button', { 'aria-pressed': String((s.listStyle ?? 'cards') === v), onclick: () => { s.listStyle = v; saveSettings(); actions.refresh(); } }, label)));
  parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Stile elenco turni', 'Roster list style')), style,
    h('p', { class: 'muted', style: 'font-size:13px;margin-top:4px' }, tr('Card: una scheda per ogni tratta con i codici aeroporto grandi. Compatto: una riga per giorno.', 'Cards: one card per leg with large airport codes. Compact: one row per day.'))));

  if (state.pending.size) {
    parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Modifiche da vedere', 'Changes to review')),
      h('div', {}, tr(`${state.pending.size} giorn${state.pending.size === 1 ? 'o ha' : 'i hanno'} il pallino delle modifiche.`, `${state.pending.size} day${state.pending.size === 1 ? ' has' : 's have'} a change marker.`)),
      h('button', { class: 'btn secondary', style: 'margin-top:8px', onclick: async () => { await markAllSeen(); await actions.refresh(); actions.toast(tr('Pallini tolti', 'Markers cleared')); } }, tr('Togli tutti i pallini', 'Clear all markers'))));
  }
  if (imports.length) {
    // si vedono gli ultimi 2 import; gli altri restano salvati (contengono i mesi precedenti)
    const shown = view.allImports ? imports : imports.slice(0, 2);
    parts.push(h('div', { class: 'card list' }, h('h2', {}, tr('Cronologia import', 'Import history')), shown.map((imp) => {
      const r = imp.roster;
      return h('button', { onclick: () => showImportSheet(imp) },
        h('span', {}, h('b', {}, `${fmtDayShort(r.meta.periodStart)} – ${fmtDayShort(r.meta.periodEnd)}`), h('div', { class: 'muted', style: 'font-size:13px' }, `${tr('Stampato', 'Printed')} ${r.meta.printedAt?.replace('T', ' ') ?? '—'}${imp.changes ? ` · ${imp.changes.count} ${tr('modifiche', 'changes')}${imp.seen ? '' : ' 🔄'}` : ''}`)),
        h('span', { class: 'chev' }, '›'));
    }), imports.length > 2 ? h('button', { class: 'more-link', onclick: () => { view.allImports = !view.allImports; actions.refresh(); } }, view.allImports ? tr('Mostra solo gli ultimi 2', 'Show only the last 2') : tr(`Mostra tutti (${imports.length})`, `Show all (${imports.length})`)) : null));
  }

  // partenza da casa
  const travel = h('input', { type: 'number', min: 0, max: 600, step: 5, value: homeTravelMin(), inputmode: 'numeric' });
  travel.addEventListener('change', () => {
    s.homeTravelMin = Math.min(600, Math.max(0, Math.round(Number(travel.value) || 0)));
    saveSettings();
    actions.refresh();
  });
  parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Partenza da casa', 'Leaving home')),
    h('label', { class: 'field' }, h('span', {}, tr('Minuti prima della presentazione', 'Minutes before reporting')), travel),
    h('p', { class: 'muted', style: 'font-size:13px' }, tr('Quando ti presenti alla base, l’app mostra a che ora partire da casa (presentazione meno questi minuti). Cambia il valore se cambi casa.', 'When you report at base, the app shows when to leave home (reporting time minus these minutes). Change the value if you move house.'))));

  // meteo (opzionale)
  const wx = h('input', { type: 'checkbox', checked: s.weatherOn });
  wx.addEventListener('change', async () => {
    s.weatherOn = wx.checked;
    saveSettings();
    if (wx.checked) {
      actions.toast(tr('Scarico il meteo…', 'Downloading weather…'));
      await refreshWeather({ force: true });
    } else clearWeather();
    actions.refresh();
  });
  const wAt = state.weather?.at;
  parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Meteo', 'Weather')),
    h('label', { class: 'field' }, h('span', {}, tr('Mostra il meteo (usa internet)', 'Show weather (uses internet)')), wx),
    s.weatherOn ? h('div', { class: 'muted', style: 'font-size:13px' }, wAt ? `${tr('Ultimo aggiornamento', 'Last update')}: ${new Date(wAt).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : tr('Ancora nessun aggiornamento.', 'No update yet.')) : null,
    state.weather?.error ? h('div', { class: 'bad', style: 'font-size:13px' }, state.weather.error) : null,
    s.weatherOn ? h('button', { class: 'btn secondary', style: 'margin-top:8px', onclick: async () => { actions.toast(tr('Aggiorno il meteo…', 'Updating weather…')); await refreshWeather({ force: true }); actions.refresh(); } }, tr('Aggiorna ora', 'Update now')) : null,
    h('p', { class: 'muted', style: 'font-size:13px;margin-top:8px' }, tr('Spento di default. Se acceso, l’app chiede a Open-Meteo (gratuito, senza account) la previsione per i luoghi dei tuoi servizi dei prossimi 15 giorni. Nella richiesta ci sono coordinate degli aeroporti e date; Open-Meteo vede anche il tuo indirizzo IP e può ricavare luoghi e date dei servizi. Nessun nome, volo o hotel viene inviato. Non sostituisce METAR e TAF.', 'Off by default. When on, the app asks Open-Meteo (free, no account) for the forecast at your duty locations for the next 15 days. The request contains airport coordinates and dates; Open-Meteo also sees your IP address and can infer duty places and dates. No names, flights or hotels are sent. It does not replace METAR and TAF.'))));

  // contratto e ruolo: ruolo, minimo garantito del mese, scheda in Statistiche
  const roleSel = h('select', { 'aria-label': tr('Ruolo', 'Role') },
    h('option', { value: '', selected: !s.role }, tr('Non scelto', 'Not chosen')),
    h('option', { value: 'pilot', selected: s.role === 'pilot' }, tr('Pilota', 'Pilot')),
    h('option', { value: 'cabin', selected: s.role === 'cabin' }, tr('Assistente di volo', 'Cabin crew')));
  roleSel.addEventListener('change', () => { s.role = roleSel.value || null; saveSettings(); actions.ftlChanged(); });
  const gh = h('input', { type: 'number', min: 1, max: 150, step: 1, value: guaranteedMin() / 60, inputmode: 'numeric', style: 'width:5em;text-align:right' });
  for (const ev of ['focus', 'click']) gh.addEventListener(ev, () => setTimeout(() => gh.select(), 0));
  gh.addEventListener('change', () => {
    const n = Math.round(Number(gh.value));
    s.guaranteedHours = Number.isFinite(n) && n >= 1 && n <= 150 ? n : 50;
    gh.value = s.guaranteedHours;
    saveSettings();
    actions.refresh();
  });
  const c50 = h('input', { type: 'checkbox', checked: s.contract50 !== false });
  c50.addEventListener('change', () => { s.contract50 = c50.checked; saveSettings(); });
  const perDay = mmToHm(Math.round(guaranteedMin() / 30));
  parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Contratto e ruolo', 'Contract and role')),
    h('label', { class: 'field' }, h('span', {}, tr('Ruolo', 'Role')), roleSel),
    h('label', { class: 'field' }, h('span', {}, tr('Ore minime garantite al mese', 'Guaranteed hours per month')), h('span', {}, gh, ' h')),
    h('label', { class: 'field' }, h('span', {}, tr('Mostra in Statistiche', 'Show in Statistics')), c50),
    h('p', { class: 'muted', style: 'font-size:13px;margin-top:4px' }, tr(`Standard 50 h. Statistiche mostra quanto manca al minimo del mese e quante ore sono oltre. Il minimo scende di 1/30 (${perDay}) per ogni giorno di ferie o malattia.`, `Standard 50 h. Statistics shows how far you are from the month’s minimum and how many hours are over. The minimum drops by 1/30 (${perDay}) for each day of leave or sickness.`))));

  // soglie scadenze
  const warn = h('input', { type: 'number', min: 1, max: 365, value: s.warn, inputmode: 'numeric' });
  const crit = h('input', { type: 'number', min: 1, max: 365, value: s.critical, inputmode: 'numeric' });
  const apply = () => {
    s.warn = Math.max(1, Number(warn.value) || 90);
    s.critical = Math.min(s.warn, Math.max(1, Number(crit.value) || 30));
    saveSettings();
    actions.refresh();
  };
  [warn, crit].forEach((e) => e.addEventListener('change', apply));
  // una spunta per ogni flotta che compare nelle scadenze: di default contano le flotte che voli
  const flown = fleetsFlown();
  const fleetBoxes = fleetsInExpiries().map((fleet) => {
    const box = h('input', { type: 'checkbox', checked: countsFleet(fleet, flown) });
    box.addEventListener('change', () => {
      s.alertFleets = { ...(s.alertFleets ?? {}) };
      if (box.checked === (flown.size === 0 || flown.has(fleet))) delete s.alertFleets[fleet]; // torna automatico
      else s.alertFleets[fleet] = box.checked;
      saveSettings();
      actions.refresh();
    });
    return h('label', { class: 'field' }, h('span', {}, tr(`Scadenze ${fleet}`, `${fleet} expiries`), flown.has(fleet) ? h('small', { class: 'muted' }, tr(' · voli nei turni', ' · flights in roster')) : null), box);
  });
  parts.push(hubsCard(s));
  parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Avvisi scadenze', 'Expiry alerts')),
    h('label', { class: 'field' }, h('span', {}, tr('Avviso (giorni prima)', 'Warning (days before)')), warn), h('label', { class: 'field' }, h('span', {}, tr('Urgente (giorni prima)', 'Urgent (days before)')), crit),
    fleetBoxes.length ? [h('div', { class: 'muted', style: 'font-size:13px;margin:10px 0 2px' }, tr('Flotte contate negli avvisi (quelle generali, come visita medica e CRM, contano sempre). Di default: le flotte che hai nei turni; per i mix fleet, tutte e due.', 'Fleets counted in alerts (general ones, like medical and CRM, always count). Default: the fleets in your roster; for mixed fleet, both.')), ...fleetBoxes] : null));


  // backup
  parts.push(h('div', { class: 'card' }, h('h2', {}, 'Backup'),
    h('button', { class: 'btn secondary', disabled: !imports.length, onclick: async () => {
      const list = await allImports();
      download(`DK3-Roster-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(makeBackup(list, state.settings, new Date().toISOString())), 'application/json');
    } }, tr('Salva backup dei dati', 'Save data backup')),
    h('button', { class: 'btn secondary', onclick: () => document.getElementById('restore').click() }, tr('Ripristina da backup', 'Restore from backup')),
    h('p', { class: 'muted', style: 'font-size:13px;margin-top:8px' }, tr('Salva un file con turni, impostazioni, nomi equipaggio locali, utile se cambi telefono. È in chiaro: chi lo apre vede i tuoi turni. iPhone: “Salva in File” (anche iCloud Drive). Android: finisce in Download (puoi spostarlo su Google Drive). Per ripristinare, scegli quel file. Contiene i tuoi turni: tienilo per te.', 'Saves a file with rosters, settings, local crew names, handy if you change phone. It is unencrypted: anyone opening it sees your roster. iPhone: “Save to Files” (iCloud Drive too). Android: it goes to Downloads (you can move it to Google Drive). To restore, pick that file. It contains your roster: keep it to yourself.'))));

  parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Informazioni', 'About')),
    h('div', { class: 'cmp' }, h('span', {}, tr('Versione', 'Version')), h('b', {}, VERSION)),
    h('button', { class: 'btn secondary', style: 'margin-top:10px', onclick: async () => {
      // un solo pulsante: scarica di nuovo tutta l'app dal sito (turni e impostazioni restano)
      try {
        actions.toast(tr('Controllo aggiornamenti…', 'Checking for updates…'));
        const result = await checkForUpdate();
        if (result === 'current') actions.toast(tr(`Hai già l’ultima versione (${VERSION})`, `You already have the latest version (${VERSION})`));
        else if (result === 'updating') actions.toast(tr('Aggiornamento in corso…', 'Updating…'));
        else if (result === 'dev' || result === 'unsupported') await forceReload();
      } catch (e) {
        alert(e.message ?? String(e));
      }
    } }, tr('Aggiorna l’app', 'Update the app')),
    h('p', { class: 'muted', style: 'font-size:13px;margin-top:6px' }, tr('Scarica l’ultima versione. Turni e impostazioni restano. Serve internet.', 'Downloads the latest version. Roster and settings are kept. Internet is needed.')),
    imports.length ? h('button', { class: 'btn danger', style: 'margin-top:10px', onclick: async () => { if (confirm(tr('Cancellare TUTTI i turni salvati su questo dispositivo?', 'Delete ALL rosters saved on this device?'))) { await clearImports(); await actions.refresh(); actions.toast(tr('Dati cancellati', 'Data deleted')); } } }, tr('Cancella tutti i dati', 'Delete all data')) : null));
  view.replaceChildren(...parts);
}

export async function restoreBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error(tr('Questo file non è un backup di DK3 Roster.', 'This file is not a DK3 Roster backup.')); }
  const check = validateBackup(data);
  if (!check.ok) throw new Error(tr('Backup non valido o danneggiato: non ho toccato i dati attuali.', 'Invalid or damaged backup: current data was not touched.'));
  if (!confirm(tr(`Ripristinare il backup (${data.imports.length} import)? I dati attuali verranno sostituiti.`, `Restore the backup (${data.imports.length} imports)? Current data will be replaced.`))) return false;
  await replaceImports(data.imports.map(({ id, ...rest }) => rest));
  // Backup 1.22.0: data.crewLegs viene ignorato (funzione rimossa).
  if (data.settings && typeof data.settings === 'object') {
    state.settings = { ...state.settings, ...data.settings };
    saveSettings();
    setLang(state.settings.lang ?? 'it');
  }
  return true;
}
