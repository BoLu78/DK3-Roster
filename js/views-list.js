// Lista dei giorni del mese, stile RosterBuster.
import { h, dowOf, dowName, fmtMonth, fmtDayShort, isoWeek, kindOf, mmToHm, todayIso } from './util.js';
import { state, actions, monthDays, monthKeys, homeTravelMin } from './state.js';
import { times, utcText, locText } from './timefmt.js';
import { buildDayTimeline } from '../src/timeline.js';
import { routeOf, flightNumbers } from '../src/ics.js';
import { monthSummary, hhmmToMinutes } from '../src/stats.js';
import { evaluateRecurrent } from '../src/recurrent.js';
import { countsFleet } from './views-recurrent.js';
import { showImportSheet } from './views-more.js';
import { fmtHM } from '../src/ftl.js';
import { eventName } from '../src/labels.js';
import { airlineNote } from '../src/airlines.js';
import { wxChip } from './weather-ui.js';

export const arrowRoute = (day) => routeOf(day).split('-').join(' → ');

// aeroporto in cui si trova l'evento con quell'istante (per l'ora locale)
function airportAt(tl, ms, fallback) {
  for (const e of tl.events) {
    if (e.t === 'leg') {
      if (e.depMs === ms) return e.leg.dep;
      if (e.arrMs === ms) return e.leg.arr;
    } else if (e.ms === ms) return e.airport ?? fallback;
  }
  return fallback;
}

// righe sintetiche di un giorno (usate da lista e prossimo servizio)
export function daySummary(day) {
  const tl = buildDayTimeline(day);
  const out = { title: '', timeline: null, extra: [] };
  const rng = (aMs, aApt, bMs, bApt) => {
    const a = times(aMs, aApt, day.date);
    const b = times(bMs, bApt, day.date);
    if (!a || !b) return null;
    const loc = a.loc && b.loc ? `${a.loc}–${b.loc}${b.locDelta !== a.locDelta ? '+1' : ''} LT` : '';
    return { utc: `${a.utc}–${b.utc}Z${b.utcDelta > a.utcDelta ? '+1' : ''}`, loc };
  };
  const base = day.checkIn?.airport ?? day.airport;
  if (day.kind === 'flight' || day.kind === 'transport' || day.kind === 'sim' || day.kind === 'ground') {
    const first = day.seq?.[0];
    const hasCo = tl.events.some((e) => e.t === 'co');
    const hasCi = tl.events.some((e) => e.t === 'ci');
    out.title = day.kind === 'sim' ? tr('Simulatore', 'Simulator', 'Simulador') : day.kind === 'ground' ? tr('Attività a terra', 'Ground duty', 'Serviço em terra') : arrowRoute(day) || (hasCi ? `Check-in ${day.checkIn.airport}` : tr('Servizio', 'Duty', 'Serviço'));
    if (tl.startMs != null && tl.endMs != null) {
      if (tl.endMs > tl.startMs) out.timeline = rng(tl.startMs, airportAt(tl, tl.startMs, base), tl.endMs, airportAt(tl, tl.endMs, base));
      else {
        const t = times(tl.startMs, airportAt(tl, tl.startMs, base), day.date);
        out.timeline = { utc: tr(`dalle ${t.utc}Z →`, `from ${t.utc}Z →`, `a partir das ${t.utc}Z →`), loc: t.loc ? `${t.loc} LT` : '' };
      }
    }
    if (day.kind === 'flight') out.extra.push(flightNumbers(day));
    // voli o positioning su altre compagnie: "per Arkia", "DH Wizz Air Malta"
    for (const note of new Set(day.legs.map(airlineNote).filter(Boolean))) out.extra.push(note);
    if ((day.kind === 'sim' || day.kind === 'ground') && day.legs[0]) out.extra.push([day.legs[0].code, day.legs[0].note].filter(Boolean).join(' · '));
    if (first && !['pickup', 'ci'].includes(first.t)) out.extra.push(tr('↤ dal giorno prima', '↤ from the day before', '↤ do dia anterior'));
    if (hasCi && !hasCo) out.extra.push(tr('continua il giorno dopo ↦', 'continues next day ↦', 'continua no dia seguinte ↦'));
  } else if (day.kind === 'standby') {
    out.title = day.code === 'RESERVE' ? 'Reserve' : 'Stand-by';
    if (tl.window) out.timeline = rng(tl.window.startMs, day.airport, tl.window.endMs, day.airport);
    if (day.airport) out.extra.push(day.airport);
  } else if (day.kind === 'medical') {
    out.title = tr('Visita medica', 'Medical check', 'Exame médico');
    if (tl.window) out.timeline = rng(tl.window.startMs, day.airport, tl.window.endMs, day.airport);
    out.extra.push([day.code, day.airport, ...day.notes].filter(Boolean).join(' · '));
  } else if (day.kind === 'vacation') out.title = tr('Ferie', 'Leave', 'Férias');
  return out;
}

// meteo previsto alle destinazioni del giorno (massimo 2) o nel luogo del pernottamento
function wxChips(day) {
  if (!state.settings.weatherOn) return [];
  const base = state.data.pilot?.base ?? 'MXP';
  const tl = buildDayTimeline(day);
  const out = [];
  const seen = new Set();
  // dove finisce il servizio: arrivo dell'ultimo volo (MXP per un andata e ritorno)
  const end = tl.legs.filter((e) => e.leg.kind === 'flight' && e.leg.arr).at(-1);
  if (end && !seen.has(end.leg.arr)) {
    const chip = wxChip(end.leg.arr, end.arrMs);
    if (chip) out.push(h('span', {}, chip, ` ${end.leg.arr}`));
  }
  if (!out.length && !tl.legs.length && day.hotel?.airport) {
    const chip = wxChip(day.hotel.airport, Date.parse(day.date + 'T12:00:00Z'));
    if (chip) out.push(h('span', {}, chip, ` ${day.hotel.airport}`));
  }
  return out;
}

// fine (a ora locale) di un servizio iniziato il giorno prima: "↤ Fine del servizio del 5 ott · check-out 00:55 LT"
export function tailLines(date) {
  return (state.tails.get(date) ?? []).map((t) => {
    const x = times(t.endMs, t.endApt, date);
    return `${tr('↤ Fine del servizio del', '↤ End of duty of', '↤ Fim do serviço de')} ${fmtDayShort(t.fromDate)} · ${eventName(t.label, 'C/O').toLowerCase()} ${x?.loc ? `${x.loc} LT (${x.utc}Z)` : `${x?.utc}Z`}`;
  });
}

// partenza da casa (solo se la presentazione è alla base)
function homeChip(day) {
  const ci = buildDayTimeline(day).events.find((e) => e.t === 'ci');
  if (!ci || ci.airport !== (state.data.pilot?.base ?? 'MXP')) return null;
  const t = times(ci.ms - homeTravelMin() * 60000, ci.airport, day.date);
  return t?.loc ? h('span', {}, `🏠 ${t.loc} LT`) : null;
}

// FDP effettivo / massimo del servizio che inizia in questo giorno
export function ftlChip(day) {
  const d = state.ftl?.byDate.get(day.date)?.duties.find((x) => x.fdp && x.dates[0] === day.date);
  if (!d || d.status == null) return null;
  return h('span', { class: `ftl ftl-${d.status}` }, `FDP ${fmtHM(d.fdp.min)} / ${fmtHM(d.limits.used)}${d.limitKind === 'ext' ? ' EXT' : ''}`);
}

function dayRow(day, today) {
  const k = kindOf(day);
  const changed = state.pending.has(day.date);
  const isExt = day.flags.includes('E_FDP');
  const cls = ['day', k.cls, day.kind, day.date === today ? 'today' : '', changed ? 'changed' : '', isExt ? 'ext' : ''].filter(Boolean).join(' ');
  const dt = h('div', { class: 'dt' }, h('div', { class: 'n' }, Number(day.date.slice(8))), h('div', { class: 'w' }, dowName(day.date)));
  let main;
  if (['off', 'blank', 'rest'].includes(day.kind) && !day.seq?.length) {
    const tail = tailLines(day.date);
    main = h('div', { class: 'main', style: tail.length ? 'flex-direction:column;align-items:flex-start;justify-content:center' : null }, tail.length ? h('div', { class: 'muted' }, tail.map((t) => h('div', {}, t))) : null, h('span', {}, { off: 'OFF', rest: tr('Giorno X · nessun nuovo servizio', 'Day X · no new duty', 'Dia X · sem novo serviço'), blank: tail.length ? '' : '—' }[day.kind]), hotelChip(day, 'muted'));
  } else {
    const s = daySummary(day);
    main = h('div', { class: 'main' },
      h('div', { class: 'l1' }, h('span', { class: 'route' }, s.title), day.ft && day.kind === 'flight' ? h('span', { class: 'ft' }, `FT ${day.ft.replace(/^0/, '')}`) : null),
      s.timeline ? h('div', { class: 'l2' }, s.timeline.utc, s.timeline.loc ? h('span', { class: 'loc' }, `  ·  ${s.timeline.loc}`) : null) : null,
      h('div', { class: 'l3' }, s.extra.filter(Boolean).map((x) => h('span', {}, x)), homeChip(day), ftlChip(day), ...wxChips(day), hotelChip(day), isExt ? h('span', { class: 'ext-badge' }, 'EXTENSION') : null));
  }
  return h('button', { class: cls, onclick: () => actions.openDay(day.date), 'aria-label': day.date }, dt, h('div', { class: 'bar' }), main);
}

import { markAllSeen } from './seen.js';
import { tr, monthShort } from '../src/i18n.js';
import { changeLine, daySnap } from '../src/diff.js';
import { hotelChip, showHotel } from './hotel-sheet.js';
import { dayBlock } from './day-cards.js';
const lastChanged = () => [...state.imports].filter((i) => i.changes && !i.seen).sort((a, b) => b.importedAt.localeCompare(a.importedAt))[0];

export function nextDuty() {
  const today = todayIso();
  return [...state.data.days.values()].filter((d) => d.date >= today && ['flight', 'transport', 'sim', 'ground', 'standby', 'medical'].includes(d.kind)).sort((a, b) => a.date.localeCompare(b.date))[0];
}

// "Turno cambiato" come in goDuty: per ogni giorno modificato, com'era PRIMA e com'è ORA.
// "Ok, visto" toglie l'avviso (e i pallini); toccando un giorno si apre il dettaglio.
function changeCard() {
  const list = [...state.pending].sort(([a], [b]) => a.localeCompare(b));
  const rows = list.map(([date, c]) => {
    const before = c.before ?? null;
    const after = c.after ?? (state.data.days.get(date) ? daySnap(state.data.days.get(date)) : null);
    const same = before && after && before.label === after.label && before.time === after.time;
    const line = (cls, lbl, snap) => h('div', { class: `chg-line ${cls}` }, h('div', { class: 'chg-lbl' }, lbl),
      h('div', { class: 'row spread' }, h('span', { class: 'chg-route' }, changeLine(snap.label)), h('span', { class: 'chg-time' }, snap.time)));
    return h('button', { class: 'chg-row', onclick: () => actions.openDay(date) },
      h('div', { class: 'chg-date' }, h('div', { class: 'chg-dow' }, dowName(date).toUpperCase()), h('div', { class: 'chg-num' }, String(Number(date.slice(8)))), h('div', { class: 'chg-mon' }, monthShort(Number(date.slice(5, 7)) - 1))),
      h('div', { class: 'chg-body' },
        before ? line('was', tr('Prima', 'Before', 'Antes'), before) : null,
        after ? line('now', tr('Ora', 'Now', 'Agora'), after) : null,
        // stessi percorso e orario (es. cambia solo l'equipaggio) o import vecchio senza riassunto: si mostra cosa è cambiato
        same || !before ? h('ul', { class: 'chg-detail' }, c.lines.map((l) => h('li', {}, changeLine(l)))) : null));
  });
  // molti giorni cambiati: si vedono i primi 3, gli altri con un tocco
  const MAX = 3;
  const extra = rows.length - MAX;
  let shown = rows;
  let more = null;
  if (extra > 0 && !changeCard.open) {
    shown = rows.slice(0, MAX);
    more = h('button', { class: 'chg-more', onclick: (e) => { changeCard.open = true; const card = e.target.closest('.chg-card'); card.replaceWith(changeCard()); } }, tr(`Mostra altri ${extra} giorni`, `Show ${extra} more days`, `Mostrar mais ${extra} dias`));
  }
  return h('div', { class: 'chg-card' },
    h('div', { class: 'chg-head' }, h('span', { class: 'chg-dot' }), h('b', {}, tr('Turno cambiato', 'Roster changed', 'Escala alterada')),
      h('span', { class: 'muted' }, tr(`${list.length} giorn${list.length === 1 ? 'o' : 'i'}`, `${list.length} day${list.length === 1 ? '' : 's'}`, `${list.length} dia${list.length === 1 ? '' : 's'}`)),
      h('button', { class: 'chg-ok', onclick: async () => { changeCard.open = false; await markAllSeen(); await actions.refresh(); } }, tr('Ok, visto', 'Got it', 'Entendido'))),
    shown, more);
}

export function renderList(view) {
  const today = todayIso();
  const key = state.month;
  const days = monthDays(key);
  const frag = [];

  const next = nextDuty();
  if (next) {
    const s = daySummary(next);
    const n = Math.round((Date.parse(next.date + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
    const when = n === 0 ? tr('Oggi', 'Today', 'Hoje') : n === 1 ? tr('Domani', 'Tomorrow', 'Amanhã') : tr(`Tra ${n} giorni`, `In ${n} days`, `Daqui a ${n} dias`);
    const k = kindOf(next);
    const ci = next.checkIn ? times(buildDayTimeline(next).checkIn?.ms, next.checkIn.airport, next.date) : null;
    frag.push(h('button', { class: `next ${k.cls}`, onclick: () => actions.openDay(next.date) },
      h('div', { class: 'lbl' }, `${tr('Prossimo servizio', 'Next duty', 'Próximo serviço')} · ${when} · ${fmtDayShort(next.date)}`),
      h('div', { class: 'big' }, s.title),
      s.timeline ? h('div', {}, s.timeline.utc, s.timeline.loc ? h('span', { class: 'loc' }, `  ·  ${s.timeline.loc}`) : null) : null,
      ci ? h('div', { class: 'loc' }, `${eventName(next.checkIn.label, 'C/I')} ${utcText(ci)}${ci.loc ? ` (${locText(ci)})` : ''}`) : null));
  }

  const rec = evaluateRecurrent(state.data.recurrent, today, { warn: state.settings.warn, critical: state.settings.critical })
    .filter((r) => countsFleet(r.aircraft) && r.status !== 'ok');
  if (rec.length) {
    const exp = rec.filter((r) => r.status === 'expired').length;
    frag.push(h('button', { class: 'banner alert', onclick: () => actions.go('exp') }, h('span', {}, '⚠️'), h('span', {}, h('b', {}, exp ? tr(`${exp} scadut${exp === 1 ? 'a' : 'e'}`, `${exp} expired`, `${exp} expirado`) : tr(`${rec.length} in scadenza`, `${rec.length} due soon`, `${rec.length} a expirar`)), exp && rec.length > exp ? tr(` · ${rec.length - exp} in scadenza`, ` · ${rec.length - exp} due soon`, ` · ${rec.length - exp} a expirar`) : ''), h('span', { class: 'go' }, tr('Vedi ›', 'View ›', 'Ver ›'))));
  }
  if (state.pending.size) frag.push(changeCard());

  const s = monthSummary(days);
  frag.push(h('div', { class: 'summary' },
    h('div', {}, h('b', {}, mmToHm(s.ft)), h('small', {}, 'FT')),
    h('div', {}, h('b', {}, mmToHm(s.dt)), h('small', {}, 'DT')),
    h('div', {}, h('b', {}, s.sectors), h('small', {}, tr('Settori', 'Sectors', 'Setores'))),
    h('div', {}, h('b', {}, s.offDays), h('small', {}, 'Off'))));

  // settimane (lunedì-domenica)
  let curWeek = null;
  let weekBox = null;
  const weeks = [];
  for (const d of days) {
    const w = isoWeek(d.date);
    if (w !== curWeek) {
      curWeek = w;
      weekBox = { w, days: [] };
      weeks.push(weekBox);
    }
    weekBox.days.push(d);
  }
  for (const wk of weeks) {
    const ft = wk.days.reduce((a, d) => a + hhmmToMinutes(d.ft), 0);
    frag.push(h('div', { class: 'week' }, h('span', {}, `${tr('Sett.', 'Wk', 'Sem')} ${wk.w} · ${fmtDayShort(wk.days[0].date)}–${fmtDayShort(wk.days.at(-1).date)}`), ft ? h('span', {}, `FT ${mmToHm(ft)}`) : null));
    for (const d of wk.days) frag.push(state.settings.listStyle === 'compact' ? dayRow(d, today) : dayBlock(d, today));
  }
  view.replaceChildren(...frag);
  const t = view.querySelector('.day.today');
  if (t && key === today.slice(0, 7)) requestAnimationFrame(() => t.scrollIntoView({ block: 'center' }));
}

export const monthTitle = () => fmtMonth(state.month);
export const monthStep = (n) => {
  const keys = monthKeys();
  const i = keys.indexOf(state.month) + n;
  if (i >= 0 && i < keys.length) state.month = keys[i];
};
