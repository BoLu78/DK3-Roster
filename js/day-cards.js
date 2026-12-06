// Elenco turni, stile "card": una card per tratta con i codici aeroporto grandi,
// sopra pick up / report / FT-DT, sotto check-out e hotel. Barra colorata a sinistra per il tipo di giornata.
import { h, dowName, kindOf, mmToHm } from './util.js';
import { state, actions, homeTravelMin } from './state.js';
import { times, locText } from './timefmt.js';
import { buildDayTimeline, durationMin } from '../src/timeline.js';
import { hhmmToMinutes } from '../src/stats.js';
import { airlineNote } from '../src/airlines.js';
import { tr, monthShort } from '../src/i18n.js';
import { hotelInfo } from '../src/hotel.js';
import { showHotel } from './hotel-sheet.js';
import { wxChip } from './weather-ui.js';
import { ftlChip, tailLines } from './views-list.js';
import { transportLabel } from '../src/labels.js';

const dur = (min) => (min == null ? '' : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`);
const cityOf = (apt) => {
  const n = state.data.airports[apt]?.name;
  if (!n) return '';
  return n === n.toUpperCase() ? n.toLowerCase().replace(/(^|[\s(/-])\p{L}/gu, (m) => m.toUpperCase()) : n;
};

// orario "06:30z" con sotto l'ora locale
function timeCell(ms, apt, date, align = 'left') {
  const t = times(ms, apt, date);
  if (!t) return h('div', { class: `dc-time ${align}` }, '—');
  const plus = t.utcDelta ? (t.utcDelta > 0 ? `+${t.utcDelta}` : String(t.utcDelta)) : '';
  return h('div', { class: `dc-time ${align}` }, h('b', {}, `${t.utc}z`, plus ? h('sup', {}, plus) : null), t.loc ? h('small', {}, locText(t)) : null);
}

function legCard(e, date) {
  const l = e.leg;
  const flight = l.kind === 'flight';
  const crew = l.crew ? l.crew.cockpit.length + l.crew.cabin.length : 0;
  const head = flight
    ? h('div', { class: 'dc-head' }, h('b', {}, `${l.airline ?? ''}${l.number ?? ''}`), h('span', { class: 'muted' }, l.ac ?? ''))
    : h('div', { class: 'dc-head' }, h('b', {}, l.kind === 'transport' ? `${transportLabel(l).icon} ${transportLabel(l).name}` : `🎓 ${l.code ?? tr('Attività', 'Activity')}`), h('span', { class: 'muted' }, l.kind === 'transport' ? transportLabel(l).detail ?? '' : ''));
  const note = airlineNote(l);
  return h('div', { class: `dc-card ${l.kind}` },
    head,
    note ? h('div', { class: 'airline-note' }, note) : null,
    h('div', { class: 'dc-route' },
      h('span', { class: 'dc-iata' }, l.dep ?? '—'),
      h('div', { class: 'dc-line' }, h('span', { class: 'dc-dur' }, dur(durationMin(e.depMs, e.arrMs))), h('i', {})),
      h('span', { class: 'dc-iata right' }, l.arr ?? '')),
    h('div', { class: 'dc-cities' }, h('small', {}, cityOf(l.dep)), h('small', { class: 'right' }, cityOf(l.arr))),
    h('div', { class: 'dc-times' },
      timeCell(e.depMs, l.dep, date),
      crew ? h('span', { class: 'dc-crew muted', title: tr('Equipaggio', 'Crew') }, '👥 ', crew) : h('span', {}),
      e.arrMs != null ? timeCell(e.arrMs, l.arr ?? l.dep, date, 'right') : h('span', {})),
    l.kind === 'ground' && l.note ? h('div', { class: 'muted dc-note' }, l.note) : null);
}

function freeCard(day) {
  const title = { off: 'OFF', vacation: tr('Ferie', 'Leave'), rest: tr('Giorno X', 'Day X'), blank: '—' }[day.kind] ?? kindOf(day).label;
  const sub = day.kind === 'rest' ? tr('Nessun nuovo servizio', 'No new duty') : day.code && day.code !== title ? day.code : '';
  return h('div', { class: `dc-card free ${day.kind}` }, h('b', {}, title), sub ? h('small', { class: 'muted' }, sub) : null);
}

function hotelPill(day) {
  if (!day.hotel) return null;
  const info = hotelInfo(day.hotel, state.data.airports);
  return h('button', {
    class: 'dc-hotel',
    onclick: (ev) => {
      ev.stopPropagation();
      showHotel(day.hotel, day.date);
    },
  }, h('span', {}, '🛏'), h('span', { class: 'dc-hotel-name' }, info?.tbd ? `${tr('Hotel da definire', 'Hotel to be confirmed')} · ${day.hotel.airport ?? ''}` : info?.name ?? day.hotel.code), h('span', { class: 'chev' }, '›'));
}

export function dayBlock(day, today) {
  const k = kindOf(day);
  const tl = buildDayTimeline(day);
  const changed = state.pending.has(day.date);
  const isExt = day.flags.includes('E_FDP');
  const d = new Date(day.date + 'T00:00:00Z');
  const dateCol = h('div', { class: 'db-date' },
    h('div', { class: 'db-dow' }, dowName(day.date)),
    h('div', { class: 'db-n' }, d.getUTCDate()),
    h('div', { class: 'db-m' }, monthShort(d.getUTCMonth())),
    changed ? h('div', { class: 'db-dot', title: tr('Modificato dall’ultimo import', 'Changed since the last import') }) : null);

  const body = [];
  const base = state.data.pilot?.base ?? 'MXP';
  const ci = tl.events.find((e) => e.t === 'ci');
  const co = [...tl.events].reverse().find((e) => e.t === 'co');

  if (tl.legs.length || day.kind === 'standby') {
    // righe sopra le card: pick up, partenza da casa, report e FT/DT
    const tops = [];
    const pu = tl.events.find((e) => e.t === 'pickup');
    if (pu) {
      const t = times(pu.ms, ci?.airport ?? day.checkIn?.airport, day.date);
      if (t) tops.push(h('div', { class: 'db-top pickup' }, `Pick up ${t.loc ?? `${t.utc}z`}${t.loc ? ' LT' : ''}`));
    }
    if (ci && ci.airport === base) {
      const t = times(ci.ms - homeTravelMin() * 60000, ci.airport, day.date);
      if (t?.loc) tops.push(h('div', { class: 'db-top pickup' }, `🏠 ${tr('Partenza da casa', 'Leave home')} ${t.loc} LT`));
    }
    const ftdt = [day.ft && hhmmToMinutes(day.ft) ? `FT ${mmToHm(hhmmToMinutes(day.ft))}` : null, day.dt && hhmmToMinutes(day.dt) ? `DT ${mmToHm(hhmmToMinutes(day.dt))}` : null].filter(Boolean).join(' · ');
    if (ci) {
      const t = times(ci.ms, ci.airport, day.date);
      tops.push(h('div', { class: 'db-top' }, h('span', {}, `Report ${ci.airport ?? ''} `, h('b', {}, `${t?.utc ?? '—'}z`), t?.loc ? h('small', { class: 'muted' }, ` ${t.loc} LT`) : null), ftdt ? h('span', { class: 'muted' }, ftdt) : null));
    } else if (ftdt) tops.push(h('div', { class: 'db-top' }, h('span', { class: 'muted' }, tr('↤ dal giorno prima', '↤ from the day before')), h('span', { class: 'muted' }, ftdt)));
    body.push(...tops);

    if (day.kind === 'standby') {
      const w = tl.window;
      body.push(h('div', { class: 'dc-card standby' },
        h('div', { class: 'dc-head' }, h('b', {}, day.code === 'RESERVE' ? 'Reserve' : 'Stand-by'), h('span', { class: 'muted' }, day.airport ?? '')),
        w ? h('div', { class: 'dc-times' }, timeCell(w.startMs, day.airport, day.date), h('span', {}), timeCell(w.endMs, day.airport, day.date, 'right')) : null));
    }
    tl.legs.forEach((e, i) => {
      if (i > 0) {
        const prev = tl.legs[i - 1];
        const gap = durationMin(prev.arrMs, e.depMs);
        if (gap != null && gap > 0 && prev.leg.arr === e.leg.dep) body.push(h('div', { class: 'db-ground muted' }, tr(`${dur(gap)} a terra`, `${dur(gap)} on ground`)));
      }
      body.push(legCard(e, day.date));
    });
    if (co) {
      const t = times(co.ms, co.airport, day.date);
      body.push(h('div', { class: 'db-bottom muted' }, `Check-out ${co.airport ?? ''} ${t?.utc ?? '—'}z${t?.loc ? ` · ${t.loc} LT` : ''}`));
    } else if (ci) body.push(h('div', { class: 'db-bottom muted' }, tr('continua il giorno dopo ↦', 'continues next day ↦')));
  } else {
    for (const line of tailLines(day.date)) body.push(h('div', { class: 'db-top muted' }, line));
    body.push(freeCard(day));
  }

  // chip: FDP, extension, meteo a destinazione
  const chips = [ftlChip(day), isExt ? h('span', { class: 'ext-badge' }, 'EXTENSION') : null];
  if (state.settings.weatherOn) {
    const last = tl.legs.filter((e) => e.leg.kind === 'flight' && e.leg.arr && e.leg.arr !== base).slice(0, 2);
    for (const e of last) {
      const c = wxChip(e.leg.arr, e.arrMs);
      if (c) chips.push(h('span', {}, c, ` ${e.leg.arr}`));
    }
  }
  if (chips.some(Boolean)) body.push(h('div', { class: 'db-chips' }, chips));
  body.push(hotelPill(day));

  const cls = ['db', 'day', k.cls, day.kind, day.date === today ? 'today' : '', changed ? 'changed' : '', isExt ? 'ext' : ''].filter(Boolean).join(' ');
  return h('div', { class: cls, role: 'button', tabindex: '0', onclick: () => actions.openDay(day.date), onkeydown: (ev) => ev.key === 'Enter' && actions.openDay(day.date), 'aria-label': day.date },
    dateCol, h('div', { class: 'db-bar' }), h('div', { class: 'db-body' }, body));
}
