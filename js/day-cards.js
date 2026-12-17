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
import { transportLabel, airportDisplayName } from '../src/labels.js';
import { showCrew } from './crew-sheet.js';

const dur = (min) => (min == null ? '' : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`);
const cityOf = (apt) => airportDisplayName(state.data.airports[apt]?.name);

// orario "06:30z" con sotto l'ora locale
function timeCell(ms, apt, date, align = 'left') {
  const t = times(ms, apt, date);
  if (!t) return h('div', { class: `dc-time ${align}` }, '—');
  const plus = t.utcDelta ? (t.utcDelta > 0 ? `+${t.utcDelta}` : String(t.utcDelta)) : '';
  return h('div', { class: `dc-time ${align}` }, h('b', {}, `${t.utc}z`, plus ? h('sup', {}, plus) : null), t.loc ? h('small', {}, locText(t)) : null);
}

function legCard(e, date, day) {
  const l = e.leg;
  const flight = l.kind === 'flight';
  const crew = l.crew ? l.crew.cockpit.length + l.crew.cabin.length : 0;
  const head = flight
    ? h('div', { class: 'dc-head' }, h('b', {}, `${l.airline ?? ''}${l.number ?? ''}`), h('span', { class: 'muted' }, l.ac ?? ''))
    : h('div', { class: 'dc-head' }, h('b', {}, l.kind === 'transport' ? `${transportLabel(l, state.data.airports).icon} ${transportLabel(l, state.data.airports).name}` : `🎓 ${l.code ?? tr('Attività', 'Activity')}`), h('span', { class: 'muted' }, l.kind === 'transport' ? transportLabel(l).detail ?? '' : ''));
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
      crew ? h('button', { class: 'dc-crew muted', title: tr('Equipaggio', 'Crew'), onclick: (ev) => { ev.stopPropagation(); showCrew(day); } }, '👥 ', crew) : h('span', {}),
      e.arrMs != null ? timeCell(e.arrMs, l.arr ?? l.dep, date, 'right') : h('span', {})),
    l.kind === 'ground' && l.note ? h('div', { class: 'muted dc-note' }, l.note) : null);
}

// Più trasferimenti a terra di fila (bus, treno, navetta, mezzo proprio) = un solo trasferimento:
// una card da dove si parte a dove si arriva, con i singoli mezzi nei dettagli.
const isGround = (l) => l.kind === 'transport' && !/^DH\b/.test(l.code ?? '');
function groupLegs(legs) {
  const out = [];
  for (const e of legs) {
    const g = out[out.length - 1];
    if (g?.group && isGround(e.leg) && g.items[g.items.length - 1].leg.arr === e.leg.dep) g.items.push(e);
    else out.push(isGround(e.leg) ? { group: true, items: [e] } : e);
  }
  return out.map((x) => (x.group && x.items.length === 1 ? x.items[0] : x));
}

function transferCard(g, date) {
  const first = g.items[0];
  const last = g.items[g.items.length - 1];
  const from = first.leg.dep;
  // l'ultimo tratto può essere la navetta in città (PSR-PSR): l'arrivo è comunque quello
  const to = last.leg.arr ?? last.leg.dep;
  const icons = [...new Set(g.items.map((e) => transportLabel(e.leg, state.data.airports).icon))].join(' ');
  const rows = [];
  g.items.forEach((e, i) => {
    if (i > 0) {
      const wait = durationMin(g.items[i - 1].arrMs, e.depMs);
      if (wait > 0) rows.push(h('div', { class: 'tr-wait muted' }, tr(`attesa ${dur(wait)}`, `wait ${dur(wait)}`)));
    }
    const lb = transportLabel(e.leg, state.data.airports);
    const a = times(e.depMs, e.leg.dep, date);
    const b = e.arrMs != null ? times(e.arrMs, e.leg.arr ?? e.leg.dep, date) : null;
    rows.push(h('div', { class: 'tr-seg' },
      h('div', { class: 'tr-seg-head' }, h('span', {}, `${lb.icon} ${lb.name}`), h('span', { class: 'muted' }, dur(durationMin(e.depMs, e.arrMs)))),
      h('div', { class: 'tr-seg-route' },
        h('div', {}, h('b', {}, e.leg.dep ?? '—'), h('small', {}, cityOf(e.leg.dep)), h('small', { class: 'muted' }, a ? `${a.utc}z${a.loc ? ` · ${a.loc} LT` : ''}` : '—')),
        h('span', { class: 'tr-arrow muted' }, '→'),
        h('div', { class: 'right' }, h('b', {}, e.leg.arr ?? ''), h('small', {}, cityOf(e.leg.arr)), h('small', { class: 'muted' }, b ? `${b.utc}z${b.loc ? ` · ${b.loc} LT` : ''}` : '')))));
  });
  const stop = (ev) => ev.stopPropagation();
  return h('div', { class: 'dc-card transport group' },
    h('div', { class: 'dc-head' }, h('b', {}, `${icons} ${tr('Trasferimento', 'Positioning')}`), h('span', { class: 'muted' }, tr(`${g.items.length} mezzi`, `${g.items.length} legs`))),
    h('div', { class: 'dc-route' },
      h('span', { class: 'dc-iata' }, from ?? '—'),
      h('div', { class: 'dc-line' }, h('span', { class: 'dc-dur' }, dur(durationMin(first.depMs, last.arrMs))), h('i', {})),
      h('span', { class: 'dc-iata right' }, to ?? '')),
    h('div', { class: 'dc-cities' }, h('small', {}, cityOf(from)), h('small', { class: 'right' }, cityOf(to))),
    h('div', { class: 'dc-times' }, timeCell(first.depMs, from, date), h('span', {}), last.arrMs != null ? timeCell(last.arrMs, to, date, 'right') : h('span', {})),
    h('details', { class: 'tr-details', onclick: stop }, h('summary', {}, tr('Dettagli del trasferimento', 'Transfer details')), rows));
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
  }, h('span', { class: 'dc-hotel-ico' }, '🛏'),
  h('span', { class: 'dc-hotel-txt' },
    h('span', { class: 'dc-hotel-name' }, info?.tbd ? tr('Hotel da definire', 'Hotel to be confirmed') : info?.name ?? day.hotel.code),
    h('small', { class: 'dc-hotel-sub' }, [info?.city, day.hotel.airport].filter(Boolean).join(' · '))),
  h('span', { class: 'chev' }, '›'));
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
    const parts = groupLegs(tl.legs);
    const firstOf = (x) => (x.group ? x.items[0] : x);
    const lastOf = (x) => (x.group ? x.items[x.items.length - 1] : x);
    parts.forEach((x, i) => {
      if (i > 0) {
        const prev = lastOf(parts[i - 1]);
        const e = firstOf(x);
        const gap = durationMin(prev.arrMs, e.depMs);
        if (gap != null && gap > 0 && prev.leg.arr === e.leg.dep) body.push(h('div', { class: 'db-ground muted' }, tr(`${dur(gap)} a terra`, `${dur(gap)} on ground`)));
      }
      body.push(x.group ? transferCard(x, day.date) : legCard(x, day.date, day));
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
  return h('div', { class: cls, role: 'button', tabindex: '0', onclick: () => actions.openDay(day.date), onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); actions.openDay(day.date); } }, 'aria-label': `${day.date} ${day.kind}` },
    dateCol, h('div', { class: 'db-bar' }), h('div', { class: 'db-body' }, body));
}
