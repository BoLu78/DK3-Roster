// "Altro": cronologia, export .ics, impostazioni, backup, informazioni.
import { h, fmtDayShort, fmtDayLong, fmtMonth, safeStorage } from './util.js';
import { state, actions, saveSettings, monthKeys, homeTravelMin } from './state.js';
import { checkTotals } from '../src/parser.js';
import { buildIcs } from '../src/ics.js';
import { buildFamilyIcs } from '../src/family.js';
import { deleteImport, clearImports, replaceImports, putImport, allImports, allCrewLegs, putCrewLegs, clearCrewLegs, replaceCrewLegs } from './db.js';
import { validateCrewImport, mergeCrewRecords, matchImportedCrew } from '../src/crew.js';
import { bookmarkletCode } from '../tools/netline-crew-bookmarklet.js';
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

// ---- export .ics: ricordo degli eventi già esportati (per aggiornarli e annullare quelli spariti)
const icsStore = safeStorage();
const icsKey = (format) => `dk3-ics-${format}`;
function loadExported(format) {
  try {
    return JSON.parse(icsStore.getItem(icsKey(format)) ?? '{}');
  } catch {
    return {};
  }
}
function saveExported(format, emitted) {
  try {
    icsStore.setItem(icsKey(format), JSON.stringify(emitted));
  } catch {
    // memoria piena o non disponibile: il prossimo export non potrà annullare i servizi spariti
  }
}
// versione del roster esportato: l'import più recente che copre il periodo
function rosterVersion(from, to) {
  const imps = state.imports.filter((i) => (!to || i.roster.meta.periodStart <= to) && (!from || i.roster.meta.periodEnd >= from));
  const p = imps.map((i) => i.roster.meta.printedAt).filter(Boolean).sort().at(-1);
  if (!p) return null;
  const [d, t] = p.split('T');
  return { text: tr(`Roster stampato il ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} alle ${t?.slice(0, 5) ?? ''}`, `Roster printed on ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} at ${t?.slice(0, 5) ?? ''}`), tag: `${d.slice(8, 10)}${d.slice(5, 7)}-${(t ?? '').slice(0, 5).replace(':', '')}` };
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
    h('p', { class: 'muted', style: 'font-size:13px;margin-top:8px' }, tr('Menu, pulsanti, note FTL ed export del calendario in inglese. I testi del PDF (hotel, note) restano come sono.', 'Menus, buttons, FTL notes and calendar export in English. Text from the PDF (hotels, remarks) stays as it is.'))));

  // ruolo e stand-by predefinito
  const roleSel = h('select', { 'aria-label': tr('Ruolo', 'Role') },
    h('option', { value: '', selected: !s.role }, tr('Non scelto', 'Not chosen')),
    h('option', { value: 'pilot', selected: s.role === 'pilot' }, tr('Pilota', 'Pilot')),
    h('option', { value: 'cabin', selected: s.role === 'cabin' }, tr('Assistente di volo', 'Cabin crew')));
  roleSel.addEventListener('change', () => { s.role = roleSel.value || null; saveSettings(); actions.ftlChanged(); });
  const sbySel = h('select', { 'aria-label': tr('Tipo di stand-by predefinito', 'Default standby type') },
    h('option', { value: 'other', selected: s.standbyDefault !== 'airport' }, tr('Non aeroportuale (25%, max 16 h)', 'Other (25%, max 16 h)')),
    h('option', { value: 'airport', selected: s.standbyDefault === 'airport' }, tr('Aeroportuale (100%, max 10 h)', 'Airport (100%, max 10 h)')));
  sbySel.addEventListener('change', () => { s.standbyDefault = sbySel.value; saveSettings(); actions.ftlChanged(); });
  parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Ruolo e regole', 'Role and rules')),
    h('label', { class: 'field' }, h('span', {}, tr('Ruolo', 'Role')), roleSel),
    h('label', { class: 'field' }, h('span', {}, tr('Stand-by senza tipo chiaro', 'Standby with unclear type')), sbySel),
    h('p', { class: 'muted', style: 'font-size:13px;margin-top:8px' }, tr('Percentuali e massimi sono il conteggio duty dello stand-by. Se il PDF distingue lo stand-by aeroportuale, l’app usa quel tipo; altrimenti vale questa scelta. Per gli assistenti la soglia è 50 ore come per i piloti, ma i dettagli del contratto cabina restano da confermare.', 'Percentages and maxima are how standby counts as duty. If the PDF marks airport standby, the app uses that type; otherwise this choice applies. Cabin crew also have the 50-hour threshold, but cabin contract details still need confirmation.'))));

  parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Guida rapida e novità', 'Quick guide and what’s new')),
    h('details', { class: 'howto' }, h('summary', {}, tr('Come si usa', 'How to use it')),
      h('ol', {},
        h('li', {}, tr('Installa l’app con “Aggiungi alla schermata Home”.', 'Install the app with “Add to Home Screen”.')),
        h('li', {}, tr('In NetLine/Crew esporta il PDF “Individual duty plan”.', 'In NetLine/Crew export the “Individual duty plan” PDF.')),
        h('li', {}, tr('Importalo qui con “＋ PDF”. A ogni cambio roster importa il PDF nuovo: l’app evidenzia le modifiche.', 'Import it here with “＋ PDF”. For every roster change import the new PDF: the app highlights changes.')),
        h('li', {}, tr('Fai ogni tanto un backup da qui sotto e conservalo dove tieni i documenti importanti.', 'Make a backup below from time to time and keep it with your important documents.')))),
    h('details', { class: 'howto' }, h('summary', {}, tr(`Novità versione ${VERSION}`, `What’s new in ${VERSION}`)),
      h('ul', {},
        h('li', {}, tr('Equipaggi da NetLine: segnalibro in Altro per scaricare gli equipaggi del mese e importarli nei voli, solo su questo telefono.', 'Crew from NetLine: a bookmark in More to download the month’s crews and import them into your flights, on this phone only.')),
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

  // export .ics (un'unica scheda: formato completo oppure semplice per la famiglia)
  const keys = monthKeys();
  if (keys.length) {
    const format = h('select', {}, h('option', { value: 'full', selected: s.icsFormat !== 'family' }, tr('Completo', 'Full')), h('option', { value: 'family', selected: s.icsFormat === 'family' }, tr('Famiglia', 'Family')));
    const scope = h('select', {}, h('option', { value: 'all', selected: s.icsScope === 'all' }, tr('Voli e servizi', 'Flights and duties')), h('option', { value: 'flights', selected: s.icsScope === 'flights' }, tr('Solo voli', 'Flights only')));
    const month = h('select', {}, h('option', { value: '' }, tr('Tutti i mesi', 'All months')), keys.map((k) => h('option', { value: k, selected: k === state.month }, fmtMonth(k))));
    const alarm = h('select', {}, [[0, tr('Nessuno', 'None')], [60, tr('1 ora prima', '1 hour before')], [120, tr('2 ore prima', '2 hours before')], [180, tr('3 ore prima', '3 hours before')], [720, tr('12 ore prima', '12 hours before')]].map(([v, l]) => h('option', { value: v, selected: s.icsAlarm === v }, l)));
    const fnum = h('input', { type: 'checkbox', checked: s.familyFlightNumbers });
    const rowScope = h('label', { class: 'field' }, h('span', {}, tr('Cosa', 'What')), scope);
    const rowAlarm = h('label', { class: 'field' }, h('span', {}, tr('Promemoria', 'Reminder')), alarm);
    const rowNum = h('label', { class: 'field' }, h('span', {}, tr('Mostra i numeri di volo', 'Show flight numbers')), fnum);
    const note = h('p', { class: 'muted', style: 'font-size:13px;margin-top:8px' });
    const sync = () => {
      const fam = format.value === 'family';
      rowScope.hidden = rowAlarm.hidden = fam;
      rowNum.hidden = !fam;
      note.textContent = fam
        ? tr('Per chi vive con te: “🏠 A casa” nei giorni liberi, “✈ MXP → FUE → MXP” con gli orari, “🛏 Notte a …” fuori casa. Include rotte, orari e, nelle notti fuori, nome e telefono dell’hotel: condividilo solo con chi vuoi.', 'For the people you live with: “🏠 Home” on days off, “✈ MXP → FUE → MXP” with times, “🛏 Night in …” away. It includes routes, times and, on nights away, the hotel name and phone: share it only with people you choose.')
        : tr('Gli eventi vanno dal check-in al check-out in orario UTC: il Calendario li mostra nell’ora locale del telefono. Nelle note ci sono orari UTC e locali, FT, DT e hotel.', 'Events run from check-in to check-out in UTC: Calendar shows them in the phone’s local time. Notes include UTC and local times, FT, DT and hotel.');
    };
    format.addEventListener('change', sync);
    sync();
    parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Esporta nel Calendario (.ics)', 'Export to Calendar (.ics)')),
      h('label', { class: 'field' }, h('span', {}, tr('Formato', 'Format')), format), rowScope, h('label', { class: 'field' }, h('span', {}, tr('Periodo', 'Period')), month), rowAlarm, rowNum,
      h('button', { class: 'btn', onclick: () => {
        s.icsFormat = format.value;
        s.icsScope = scope.value;
        s.icsAlarm = Number(alarm.value);
        s.familyFlightNumbers = fnum.checked;
        saveSettings();
        const m = month.value;
        const days = [...state.data.days.values()].sort((a, b) => a.date.localeCompare(b.date));
        const range = { from: m ? `${m}-01` : null, to: m ? `${m}-31` : null };
        const fam = format.value === 'family';
        const ver = rosterVersion(range.from, range.to);
        const common = { ...range, version: ver?.text ?? '', previous: loadExported(format.value) };
        const { text, count, emitted, cancelled } = fam
          ? buildFamilyIcs(days, state.data.airports, { base: state.data.pilot?.base ?? 'MXP', ...common, flightNumbers: fnum.checked })
          : buildIcs(days, state.data.airports, { scope: scope.value, ...common, alarmMinutes: Number(alarm.value) });
        if (!count && !cancelled) return actions.toast(tr('Niente da esportare', 'Nothing to export'));
        download(`${fam ? tr('Turni-famiglia', 'Roster-family') : 'DK3-Roster'}${m ? '-' + m : ''}${ver ? tr('-stampato-', '-printed-') + ver.tag : ''}.ics`, text, 'text/calendar');
        saveExported(format.value, emitted);
        actions.toast(tr(`${count} eventi pronti${cancelled ? ` · ${cancelled} annullat${cancelled === 1 ? 'o' : 'i'}` : ''}`, `${count} events ready${cancelled ? ` · ${cancelled} cancelled` : ''}`));
      } }, tr('Esporta .ics', 'Export .ics')),
      note,
      h('p', { class: 'muted', style: 'font-size:13px' }, tr('Per metterlo nel Calendario: scegli “Mail” e invia il file a te stesso, apri l’allegato e tocca “Aggiungi tutti” scegliendo il calendario.', 'To add it to Calendar: choose “Mail” and send the file to yourself, open the attachment and tap “Add All”, choosing the calendar.')),
      h('details', { class: 'howto' }, h('summary', {}, tr('Aggiornare il calendario senza doppioni', 'Updating the calendar without duplicates')),
        h('p', {}, tr('Un file .ics può aggiungere e aggiornare eventi, ma il Calendario non cancella mai da solo quelli vecchi. Il modo sicuro al 100% è un calendario dedicato ai turni, da rifare a ogni nuova versione:', 'An .ics file can add and update events, but Calendar never deletes old ones by itself. The 100% safe way is a calendar dedicated to the roster, recreated for every new version:')),
        h('ol', {},
          h('li', {}, h('b', {}, tr('La prima volta: ', 'The first time: ')), tr('crea un calendario nuovo solo per i turni (es. “Turni Luca”) e importa il file lì dentro.', 'create a new calendar just for the roster (e.g. “Luca roster”) and import the file into it.')),
          h('li', {}, h('b', {}, tr('A ogni nuova versione: ', 'For every new version: ')), tr('cancella quel calendario (sparisce tutto il vecchio in un colpo), creane uno con lo stesso nome e importa il file nuovo.', 'delete that calendar (everything old disappears at once), create one with the same name and import the new file.'))),
        h('p', {}, h('b', {}, 'iPhone: '), tr('Calendario → Calendari → “Aggiungi calendario”; per cancellarlo: tocca la “i” accanto al nome → “Elimina calendario”. Aprendo il file .ics scegli quel calendario prima di “Aggiungi tutti”.', 'Calendar → Calendars → “Add Calendar”; to delete it: tap the “i” next to its name → “Delete Calendar”. When opening the .ics file, choose that calendar before “Add All”.')),
        h('p', {}, h('b', {}, tr('Google Calendar (dal computer): ', 'Google Calendar (on a computer): ')), tr('Impostazioni → “Aggiungi calendario” → “Crea nuovo calendario”; poi “Importa ed esporta” → scegli il file e il calendario dei turni. Per cancellarlo: Impostazioni del calendario → “Elimina”.', 'Settings → “Add calendar” → “Create new calendar”; then “Import & export” → choose the file and the roster calendar. To delete it: calendar settings → “Delete”.')),
        h('p', {}, tr('Se non lo rifai, l’app aiuta comunque: ogni giorno ha il suo evento fisso (un giorno diventato libero diventa “OFF”), i servizi spariti arrivano come “Annullato” e in ogni evento c’è la data di stampa del roster. Apple Calendar di solito aggiorna gli eventi; Google spesso tiene la versione vecchia: lì serve il calendario dedicato.', 'If you don’t recreate it, the app still helps: every day has its own fixed event (a day that becomes free turns into “OFF”), removed duties arrive as “Cancelled” and every event shows the roster print date. Apple Calendar usually updates events; Google often keeps the old version: there the dedicated calendar is needed.')))));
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

  // soglia 50 ore in Statistiche (contratto piloti)
  const c50 = h('input', { type: 'checkbox', checked: s.contract50 !== false });
  c50.addEventListener('change', () => { s.contract50 = c50.checked; saveSettings(); });
  parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Soglia 50 ore', '50-hour threshold')),
    h('label', { class: 'field' }, h('span', {}, tr('Mostra in Statistiche', 'Show in Statistics')), c50),
    h('p', { class: 'muted', style: 'font-size:13px;margin-top:4px' }, tr(s.role === 'cabin' ? 'Soglia 50 ore anche per la cabina (dettagli contratto cabina da confermare): quanto manca' : 'Contratto: quanto manca alle 50 ore del mese (meno 1h40 per ogni giorno di ferie o malattia) e quante ore sono oltre.', 'Pilot contract: how far you are from the month’s 50 hours (minus 1h40 per day of leave or sickness) and how many hours are over.'))));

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


  // equipaggi da NetLine: segnalibro + import file JSON locale (niente password, niente server)
  {
    const code = bookmarkletCode();
    const matched = state.crewLegs.length ? matchImportedCrew([...state.data.days.values()], state.crewLegs) : null;
    const fileIn = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files?.[0];
      fileIn.value = '';
      if (!f) return;
      try {
        const check = validateCrewImport(JSON.parse(await f.text()));
        if (!check.ok) { alert(check.errors.join('\n') || tr('File equipaggi non valido.', 'Invalid crew file.')); return; }
        const merged = mergeCrewRecords(state.crewLegs, check.legs);
        await putCrewLegs(merged.list);
        await actions.refresh();
        const m = matchImportedCrew([...state.data.days.values()], state.crewLegs);
        const lines = [
          tr(`Equipaggi importati: ${check.legs.length} tratte (${merged.added} nuove, ${merged.updated} aggiornate).`, `Crew imported: ${check.legs.length} legs (${merged.added} new, ${merged.updated} updated).`),
          tr(`Agganciate ai tuoi voli: ${m.matched.length}. Non trovate nei turni importati: ${m.unmatched.length} (importa prima il PDF del mese, o riesporta dopo un cambio roster).`, `Matched to your flights: ${m.matched.length}. Not found in the imported roster: ${m.unmatched.length} (import the month’s PDF first, or export again after a roster change).`),
        ];
        if (check.errors.length) lines.push(tr('Avvisi:', 'Warnings:'), ...check.errors.slice(0, 8));
        alert(lines.join('\n'));
      } catch (e) {
        alert(tr(`Import equipaggi non riuscito: ${e?.message ?? e}`, `Crew import failed: ${e?.message ?? e}`));
      }
    });
    parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Equipaggi da NetLine', 'Crew from NetLine')),
      h('p', { class: 'muted', style: 'font-size:13.5px;margin-top:4px' }, tr('Il PDF riporta solo le sigle. Con un segnalibro nella pagina NetLine già aperta con il tuo login scarichi un file con gli equipaggi del mese, poi lo importi qui: i nomi compaiono nei voli. Niente password da dare all’app, niente server: il file resta sul tuo telefono. Non è automatico: sono due tocchi, uno in NetLine e uno qui, ogni volta che vuoi aggiornare.', 'The PDF only lists codes. With a bookmark on the NetLine page already open with your login you download a file with the month’s crews, then import it here: names appear in your flights. No password given to the app, no server: the file stays on your phone. It is not automatic: two taps, one in NetLine and one here, whenever you want to refresh.')),
      h('details', { class: 'howto' }, h('summary', {}, tr('1. Crea il segnalibro (una volta sola)', '1. Create the bookmark (once only)')),
        h('p', {}, h('b', {}, 'iPhone/iPad (Safari): '), tr('tocca “Copia il codice del segnalibro” qui sotto. Poi in Safari aggiungi un preferito qualsiasi (Condividi → Aggiungi a Preferiti), aprilo in modifica, cancella l’indirizzo e incolla il codice copiato; chiamalo “Equipaggi DK3”.', 'tap “Copy the bookmark code” below. Then in Safari add any bookmark (Share → Add Bookmark), edit it, delete its address and paste the copied code; name it “DK3 Crew”.')),
        h('p', {}, h('b', {}, tr('Computer: ', 'Computer: ')), tr('trascina il pulsante “Equipaggi DK3” qui sotto nella barra dei preferiti, oppure copia il codice e incollalo come indirizzo di un nuovo preferito.', 'drag the “DK3 Crew” button below to the bookmarks bar, or copy the code and paste it as the address of a new bookmark.'))),
      h('button', { class: 'btn secondary', onclick: async () => {
        try { await navigator.clipboard.writeText(code); actions.toast(tr('Codice segnalibro copiato', 'Bookmark code copied')); }
        catch { prompt(tr('Copia il codice del segnalibro:', 'Copy the bookmark code:'), code); }
      } }, tr('Copia il codice del segnalibro', 'Copy the bookmark code')),
      h('a', { class: 'btn secondary', href: code, onclick: (e) => { e.preventDefault(); actions.toast(tr('Su computer trascinalo nei preferiti; su iPhone usa “Copia il codice”', 'On a computer drag it to your bookmarks; on iPhone use “Copy the code”')); } }, tr('Equipaggi DK3 (trascina nei preferiti)', 'DK3 Crew (drag to bookmarks)')),
      h('details', { class: 'howto' }, h('summary', {}, tr('2. Scarica e importa gli equipaggi', '2. Download and import the crews')),
        h('ol', {},
          h('li', {}, tr('Apri NetLine/Crew nel browser, fai login e vai sul duty plan del mese.', 'Open NetLine/Crew in the browser, log in and go to the month’s duty plan.')),
          h('li', {}, tr('Tocca il preferito “Equipaggi DK3”, conferma il mese e aspetta che finisca: scarica il file dk3-equipaggi-AAAA-MM.json (su iPhone: salvalo in File).', 'Tap the “DK3 Crew” bookmark, confirm the month and wait for it to finish: it downloads dk3-equipaggi-YYYY-MM.json (on iPhone: save it to Files).')),
          h('li', {}, tr('Torna qui e tocca “Importa file equipaggi”. I nomi compaiono nella lista e nel dettaglio dei voli.', 'Come back here and tap “Import crew file”. Names appear in the list and in flight details.')))),
      h('button', { class: 'btn', onclick: () => fileIn.click() }, tr('Importa file equipaggi', 'Import crew file')),
      fileIn,
      state.crewLegs.length ? h('div', { class: 'crew-import-status muted' }, tr(`Equipaggi salvati su questo telefono: ${state.crewLegs.length} tratte, ${matched.matched.length} agganciate ai voli, ${matched.unmatched.length} non trovate nei turni.`, `Crews saved on this phone: ${state.crewLegs.length} legs, ${matched.matched.length} matched to flights, ${matched.unmatched.length} not found in the roster.`)) : null,
      state.crewLegs.length ? h('button', { class: 'btn danger', onclick: async () => { if (confirm(tr('Cancellare gli equipaggi importati da NetLine? I nomi scritti a mano restano.', 'Delete the crews imported from NetLine? Hand-written names stay.'))) { await clearCrewLegs(); await actions.refresh(); actions.toast(tr('Equipaggi importati cancellati', 'Imported crews deleted')); } } }, tr('Cancella equipaggi importati', 'Delete imported crews')) : null,
      h('p', { class: 'muted', style: 'font-size:13px;margin-top:8px' }, tr('Privacy: il file contiene nomi e sigle dei colleghi. Tienilo solo per te, non condividerlo e non caricarlo da nessuna parte. Prima di dare il segnalibro ai colleghi, verifica la policy aziendale su automazione e dati dei colleghi. Gli equipaggi non finiscono mai nel calendario famiglia; nel backup ci sono solo se lo salvi tu.', 'Privacy: the file contains colleagues’ names and codes. Keep it to yourself, do not share or upload it anywhere. Before giving the bookmark to colleagues, check company policy on automation and colleague data. Crews never go into the family calendar; they are in the backup only if you save one.'))));
  }

  // backup
  parts.push(h('div', { class: 'card' }, h('h2', {}, 'Backup'),
    h('button', { class: 'btn secondary', disabled: !imports.length, onclick: async () => {
      const list = await allImports();
      download(`DK3-Roster-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(makeBackup(list, state.settings, new Date().toISOString(), await allCrewLegs())), 'application/json');
    } }, tr('Salva backup dei dati', 'Save data backup')),
    h('button', { class: 'btn secondary', onclick: () => document.getElementById('restore').click() }, tr('Ripristina da backup', 'Restore from backup')),
    h('p', { class: 'muted', style: 'font-size:13px;margin-top:8px' }, tr('Salva un file con turni, impostazioni, nomi equipaggio locali ed equipaggi importati da NetLine, utile se cambi telefono. È in chiaro: chi lo apre vede i tuoi turni. iPhone: “Salva in File” (anche iCloud Drive). Android: finisce in Download (puoi spostarlo su Google Drive). Per ripristinare, scegli quel file. Contiene i tuoi turni: tienilo per te.', 'Saves a file with rosters, settings, local crew names and crews imported from NetLine, handy if you change phone. It is unencrypted: anyone opening it sees your roster. iPhone: “Save to Files” (iCloud Drive too). Android: it goes to Downloads (you can move it to Google Drive). To restore, pick that file. It contains your roster: keep it to yourself.'))));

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
    imports.length ? h('button', { class: 'btn danger', style: 'margin-top:10px', onclick: async () => { if (confirm(tr('Cancellare TUTTI i turni salvati su questo dispositivo?', 'Delete ALL rosters saved on this device?'))) { await clearImports(); await clearCrewLegs(); await actions.refresh(); actions.toast(tr('Dati cancellati', 'Data deleted')); } } }, tr('Cancella tutti i dati', 'Delete all data')) : null));
  view.replaceChildren(...parts);
}

export async function restoreBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error(tr('Questo file non è un backup di DK3 Roster.', 'This file is not a DK3 Roster backup.')); }
  const check = validateBackup(data);
  if (!check.ok) throw new Error(tr('Backup non valido o danneggiato: non ho toccato i dati attuali.', 'Invalid or damaged backup: current data was not touched.'));
  if (!confirm(tr(`Ripristinare il backup (${data.imports.length} import)? I dati attuali verranno sostituiti.`, `Restore the backup (${data.imports.length} imports)? Current data will be replaced.`))) return false;
  await replaceImports(data.imports.map(({ id, ...rest }) => rest));
  if (Array.isArray(data.crewLegs)) await replaceCrewLegs(data.crewLegs);
  if (data.settings && typeof data.settings === 'object') {
    state.settings = { ...state.settings, ...data.settings };
    saveSettings();
    setLang(state.settings.lang ?? 'it');
  }
  return true;
}
