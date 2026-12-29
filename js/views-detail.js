// Dettaglio di un giorno di servizio.
import { h, fmtDayShort, dowOf, kindOf } from './util.js';
import { dowName } from './util.js';
import { state, actions, saveSettings, homeTravelMin } from './state.js';
import { fmtHM, cabinRestOptions, cabinInflightMax, analyze } from '../src/ftl.js';
import { plannedRoster, compareDuty } from '../src/planned.js';
import { delayCard, delayOf, delayActive, delayedDuty } from './delay-card.js';
import { eventName } from '../src/labels.js';
import { wxChip } from './weather-ui.js';
import { times, timeEl, utcText, locText } from './timefmt.js';
import { buildDayTimeline, durationMin, fmtDuration, fmtUtc, utcOffsetHours } from '../src/timeline.js';
import { arrowRoute, tailLines } from './views-list.js';
import { collectRoutes } from '../src/geo.js';
import { createMap } from './map.js';
import { markDaySeen } from './seen.js';
import { icaoFor } from '../src/airports-icao.js';
import { airlineNote } from '../src/airlines.js';
import { tr } from '../src/i18n.js';
import { changeLine } from '../src/diff.js';
import { showHotel } from './hotel-sheet.js';
import { showCrew, crewCount } from './crew-sheet.js';
import { hotelInfo } from '../src/hotel.js';
import { transportLabel, airportDisplayName } from '../src/labels.js';

const sheet = () => document.getElementById('sheet');

const airportName = (code) => airportDisplayName(state.data.airports[code]?.name);

function legCard(item, day, legIndex) {
  const { leg, depMs, arrMs } = item;
  const ref = day.date;
  const dep = times(depMs, leg.dep, ref);
  const arr = times(arrMs, leg.arr, ref);
  const dur = durationMin(depMs, arrMs);
  const name = leg.kind === 'flight' ? `${leg.airline ?? ''} ${leg.number}`.trim() : leg.kind === 'transport' ? (transportLabel(leg).own ? `${transportLabel(leg).icon} ${transportLabel(leg).name}` : `${tr('Trasferimento', 'Positioning', 'Posicionamento')} ${leg.code}`) : `${tr('Attività', 'Activity', 'Atividade')} ${leg.code}${leg.desc ? ` · ${leg.desc}` : ''}`;
  const pt = (code, t, right) => h('div', { class: `pt${right ? ' r' : ''}` },
    h('div', { class: 'apt' }, code ?? '—'),
    icaoFor(code) ? h('div', { class: 'icao' }, icaoFor(code)) : null,
    h('div', { class: 'city' }, airportName(code) || ' '),
    h('div', { class: 'tu' }, t ? utcText(t) : '—'),
    h('div', { class: 'tl' }, t ? (t.loc ? locText(t) : tr('ora locale n.d.', 'local time n/a', 'hora local n/d')) : ''),
    h('div', { class: 'wxline' }, wxChip(code, right ? arrMs : depMs, { detail: true })));
  const off = utcOffsetHours(depMs, leg.dep, state.data.airports);
  const other = airlineNote(leg);
  return h('div', { class: 'leg' },
    h('div', { class: 'head' }, h('b', {}, name), h('span', {}, leg.ac ?? '')),
    other ? h('div', { class: 'airline-note' }, other) : null,
    h('div', { class: 'route' }, pt(leg.dep, dep, false),
      h('div', { class: 'mid' },
        dur != null && leg.kind !== 'ground' ? h('div', { class: 'dur' }, fmtDuration(dur)) : null,
        h('div', {}, leg.kind === 'flight' ? '✈︎' : leg.kind === 'transport' ? '→' : '•')),
      leg.arr ? pt(leg.arr, arr, true) : h('div')),
    off != null ? h('div', { class: 'info' }, `${tr('Fuso di', 'Time zone of', 'Fuso horário de')} ${leg.dep}: UTC${off >= 0 ? '+' : ''}${off}`) : null,
    leg.takeoff || leg.landing ? h('div', {}, h('span', { class: 'pf' }, [leg.takeoff ? tr('Decollo', 'Take-off', 'Descolagem') : null, leg.landing ? tr('Atterraggio', 'Landing', 'Aterragem') : null].filter(Boolean).join(' + '))) : null,
    leg.note ? h('div', { class: 'info' }, leg.note) : null);
}

const STATE_TXT = () => ({
  local: tr('acclimatato all’ora locale di partenza', 'acclimatised to local departure time', 'aclimatado à hora local de partida'),
  B: tr('acclimatato all’ora di base (B)', 'acclimatised to home base time (B)', 'aclimatado à hora da base (B)'),
  D: tr('acclimatato all’ora locale di destinazione (D)', 'acclimatised to local destination time (D)', 'aclimatado à hora local de destino (D)'),
  X: tr('acclimatazione sconosciuta (X): tabella ridotta', 'unknown acclimatisation state (X): reduced table', 'estado de aclimatação desconhecido (X): tabela reduzida'),
});

function utcRange(startMs, min) {
  return `${fmtUtc(startMs)} – ${fmtUtc(startMs + min * 60000)} UTC`;
}

// Riquadro FDP: effettivo, massimo, Cpt Discretion e margini, con l'ultimo decollo possibile
function fdpCard(d, day) {
  const f = d.fdp;
  const L = d.limits;
  const stat = d.status;
  // piloti: di partenza quelli del PDF; la scelta manuale vale solo se diversa dal PDF
  const setCrew = (n) => {
    if (n === (d.crewPdf ?? 2)) delete state.settings.ftlCrew[d.key];
    else state.settings.ftlCrew[d.key] = n;
    saveSettings();
    actions.ftlChanged(day.date);
  };
  // riposo in volo della cabina (OMA 7.1.7.3): di partenza quello che serve per l'FDP pianificato
  state.settings.ftlCabinRest ??= {};
  const setCabin = (min) => {
    if (min === L.cabinRestDefault) delete state.settings.ftlCabinRest[d.key];
    else state.settings.ftlCabinRest[d.key] = min;
    saveSettings();
    actions.ftlChanged(day.date);
  };
  const cabinSel = L.inflightPilots
    ? (() => {
        const sel = h('select', { 'aria-label': tr('Riposo in volo della cabina', 'Cabin crew in-flight rest', 'Repouso em voo da cabine') },
          cabinRestOptions(L.restClass).map((r) => h('option', { value: String(r), selected: r === L.cabinRest }, `${fmtHM(r)} → ${tr('max', 'max', 'máx')} ${fmtHM(cabinInflightMax(r, L.restClass))}`)));
        sel.addEventListener('change', () => setCabin(Number(sel.value)));
        return h('div', { class: 'crewseg' }, h('span', { class: 'muted' }, tr('Riposo cabina', 'Cabin rest', 'Repouso cabine')), sel);
      })()
    : null;
  const limitedTxt = d.limitedBy === 'cabin'
    ? tr(`Limita la cabina: ${fmtHM(L.inflightCabin ?? L.basic)} (piloti ${fmtHM(L.inflightPilots)})`, `Cabin crew is limiting: ${fmtHM(L.inflightCabin ?? L.basic)} (pilots ${fmtHM(L.inflightPilots)})`, `A cabine é limitativa: ${fmtHM(L.inflightCabin ?? L.basic)} (pilotos ${fmtHM(L.inflightPilots)})`)
    : d.limitedBy === 'pilots' ? tr(`Limitano i piloti: ${fmtHM(L.inflightPilots)} (cabina ${fmtHM(L.inflightCabin)})`, `Pilots are limiting: ${fmtHM(L.inflightPilots)} (cabin ${fmtHM(L.inflightCabin)})`, `Os pilotos são limitativos: ${fmtHM(L.inflightPilots)} (cabine ${fmtHM(L.inflightCabin)})`) : null;
  const isCabin = state.settings.role === 'cabin';
  const seg = isCabin ? h('div', { class: 'muted', style: 'font-size:13px;margin:6px 0' }, tr('Controlli equipaggio cockpit nascosti per il ruolo assistente.', 'Cockpit crew controls hidden for the cabin role.', 'Controlos da tripulação técnica ocultos para a função de cabine.')) : d.crewLocked
    ? h('div', { class: 'muted', style: 'font-size:13px;margin:6px 0' }, tr('Piloti: 2 (standard) · riposo in volo non ammesso con Extension', 'Pilots: 2 (standard) · in-flight rest not allowed with Extension', 'Pilotos: 2 (padrão) · repouso em voo não permitido com Extension'))
    : h('div', {},
        h('div', { class: 'crewseg' }, h('span', { class: 'muted' }, tr('Piloti', 'Pilots', 'Pilotos')), h('div', { class: 'seg' }, [2, 3, 4].map((n) => h('button', { 'aria-pressed': String(d.crew === n), onclick: () => setCrew(n) }, n === 2 ? '2 (standard)' : String(n))))),
        d.crewFromPdf && d.crew > 2 ? h('div', { class: 'muted', style: 'font-size:12.5px;margin:-6px 0 8px' }, tr(`${d.crew} piloti secondo il PDF`, `${d.crew} pilots according to the PDF`, `${d.crew} pilotos segundo o PDF`)) : null,
        cabinSel,
        limitedTxt ? h('div', { class: `limitedby ${d.limitedBy}` }, limitedTxt) : null);
  const kindTxt = { basic: tr('tabella base', 'basic table', 'tabela base'), ext: tr('con Extension', 'with Extension', 'com Extension'), inflight: tr('con riposo in volo', 'with in-flight rest', 'com repouso em voo') }[d.limitKind] ?? tr('tabella base', 'basic table', 'tabela base');
  const refTime = `${String(Math.floor(d.refMinute / 60)).padStart(2, '0')}:${String(d.refMinute % 60).padStart(2, '0')}`;
  const sub = tr(`${f.sectors} ${f.sectors === 1 ? 'settore' : 'settori'}, inizio ${refTime} ora di riferimento`, `${f.sectors} ${f.sectors === 1 ? 'sector' : 'sectors'}, start ${refTime} reference time`, `${f.sectors} ${f.sectors === 1 ? 'sector' : 'sectors'}, início ${refTime} hora de referência`);
  const limitMin = stat === 'ext' ? L.ext : L.used;
  const disc = !isCabin && L.discretion != null ? L.discretion : null;
  // orario in una cella: UTC grande, sotto ora locale e giorno se diverso da quello del dettaglio
  const cell = (ms, apt) => {
    if (ms == null) return h('td', {}, '—');
    const t = times(ms, apt, day.date);
    const dayIso = new Date(ms).toISOString().slice(0, 10);
    const dayTag = dayIso !== day.date ? `${dowName(dayIso).toLowerCase()} ${Number(dayIso.slice(8))}` : '';
    return h('td', {}, h('b', {}, dayTag ? h('span', { class: 'dtag' }, dayTag) : null, `${t.utc}Z`), h('small', {}, t.loc ? `${t.loc}${t.locDelta ? (t.locDelta > 0 ? `+${t.locDelta}` : t.locDelta) : ''} LT` : ''));
  };
  const cols = [limitMin != null ? { cls: 'max', label: tr('Massimo', 'Maximum', 'Máximo'), limit: limitMin, note: kindTxt } : null, disc != null ? { cls: 'disc', label: 'Cpt Discretion', limit: disc, note: null } : null].filter(Boolean);
  const offMs = (limit) => (f.firstDepMs == null || f.schedSpanMin == null ? null : f.startMs + (limit - f.schedSpanMin) * 60000);
  const row = (label, fn, cls = '') => h('tr', { class: cls }, h('th', {}, label), cols.map((c) => fn(c)));
  const margin = (c) => {
    const m = c.limit - f.min;
    return h('td', { class: m < 0 ? 'over' : m < 30 ? 'warn' : 'ok' }, h('b', {}, `${m < 0 ? '−' : ''}${fmtHM(Math.abs(m))}`));
  };
  const table = cols.length
    ? h('table', { class: 'fdp-table' },
        h('thead', {}, h('tr', {}, h('th', {}), cols.map((c) => h('th', { class: c.cls }, c.label, h('small', {}, `${fmtHM(c.limit)} h`))))),
        h('tbody', {},
          f.firstDepMs != null ? row(`Off-block ${f.firstDepApt}`, (c) => cell(offMs(c.limit), f.firstDepApt)) : null,
          // ultimo off-block dell'ultimo settore (stesso termine del primo, cambia solo l'aeroporto)
          f.sectors > 1 ? row(`Off-block ${f.lastDepApt}`, (c) => cell(f.startMs + (c.limit - f.lastBlockMin) * 60000, f.lastDepApt)) : null,
          // block-in: è il limite vero e proprio, evidenziato
          row(`Block-in ${f.lastArrApt ?? ''}`.trim(), (c) => cell(f.startMs + c.limit * 60000, f.lastArrApt ?? f.lastDepApt), 'limit'),
          row(tr('Ritardo possibile', 'Possible delay', 'Atraso possível'), margin)))
    : h('p', { class: 'muted' }, tr('Massimo FDP non disponibile', 'Maximum FDP not available', 'FDP máximo não disponível'));
  // barra: quanto FDP è usato rispetto al massimo (tacca) e alla Cpt Discretion (fondo della barra)
  const scale = Math.max(disc ?? 0, limitMin ?? 0, f.min) || 1;
  const pct = (m) => `${Math.min(100, (m / scale) * 100)}%`;
  const over = limitMin != null && f.min > limitMin;
  const bar = h('div', { class: 'fdp-bar' },
    h('i', { class: over ? 'over' : '', style: `width:${pct(f.min)}` }),
    limitMin != null && disc != null ? h('span', { class: 'tick', style: `left:${pct(limitMin)}` }) : null);
  const planned = d.planned;
  const summary = h('div', { class: 'fdp-sum' },
    h('div', { class: 'row spread' },
      h('div', {}, h('div', { class: 'fdp-big' }, `${fmtHM(f.min)} h`), h('small', { class: 'muted' }, `${d.delay ? tr('previsto', 'expected', 'previsto') + ' · ' : planned ? tr('effettivo', 'actual', 'efetivo') + ' · ' : ''}${fmtUtc(f.startMs)} → ${fmtUtc(f.endMs ?? f.startMs + f.min * 60000)}Z`)),
      limitMin != null ? h('div', { style: 'text-align:right' }, h('div', { class: 'fdp-big muted' }, `${tr('su', 'of', 'de')} ${fmtHM(limitMin)}`), h('small', { class: 'muted' }, kindTxt)) : null),
    bar,
    planned ? h('div', { class: 'fdp-plan' }, h('span', {}, tr('Programmato', 'Scheduled', 'Programado')), h('span', {}, `${fmtHM(planned.min)} h · ${fmtUtc(planned.startMs)} → ${fmtUtc(planned.endMs)}Z`, h('b', { class: planned.min < f.min ? 'warn' : 'ok' }, ` (${f.min >= planned.min ? '+' : '−'}${fmtHM(Math.abs(f.min - planned.min))})`))) : null);
  const hubNote = disc != null && f.firstDepAtHub ? h('small', { class: 'fdp-note' }, tr(`Cpt Discretion da evitare a ${f.firstDepApt}: base/hub con riserve e stand-by (OMA 7.2.1).`, `Cpt Discretion to be avoided at ${f.firstDepApt}: base/hub with reserve and standby crew (OM-A 7.2.1).`, `Cpt Discretion a evitar em ${f.firstDepApt}: base/hub com tripulações de reserva e stand-by (OM-A 7.2.1).`)) : null;
  const tags = d.tags.map((t) => h('span', { class: 'chip warn' }, { presto: tr('Inizio presto', 'Early start', 'Early start'), tardi: tr('Fine tardi', 'Late finish', 'Late finish'), notte: tr('Servizio notturno', 'Night duty', 'Serviço noturno') }[t] ?? t));
  if (day.flags.includes('E_FDP')) tags.unshift(h('span', { class: 'chip ext' }, 'EXTENSION'));
  const rules = [`${sub} · ${STATE_TXT()[d.acclimatisation.state]}.`, ...d.notes];
  return h('div', { class: `card${d.delay ? ' fdp-delayed' : ''}` }, h('h2', {}, `FDP${isCabin ? '' : ' cockpit'}${d.dates[0] !== day.date ? ` · ${tr('servizio iniziato il', 'duty started on', 'serviço iniciado em')} ${d.dates[0].slice(8)}/${d.dates[0].slice(5, 7)}` : ''}`,
      d.delay ? h('span', { class: 'chip warn', style: 'margin-left:8px' }, d.delay.kind === 'unchanged' ? tr('check-in invariato, voli in ritardo', 'check-in unchanged, flights delayed', 'check-in inalterado, voos atrasados') : tr('con delayed reporting', 'with delayed reporting', 'com delayed reporting')) : null),
    d.delay ? null : seg, summary, table, hubNote,
    h('small', { class: 'fdp-note' }, d.delay
      ? tr(`Calcolato con il delayed reporting: FDP dalle ${fmtUtc(f.startMs)}Z, voli spostati dello stesso ritardo del check-in. Il ritardo possibile vale per imprevisti dopo il nuovo check-in.`, `Calculated with delayed reporting: FDP from ${fmtUtc(f.startMs)}Z, flights moved by the same delay as the check-in. The possible delay applies to events after the new check-in.`, `Calculado com delayed reporting: FDP a partir das ${fmtUtc(f.startMs)}Z, voos deslocados do mesmo atraso do check-in. O atraso possível aplica-se a eventos depois do novo check-in.`)
      : tr('Orari validi se il ritardo nasce dopo il check-in; se ti avvisano prima, metti la spunta Delayed reporting (OMA 7.2.2).', 'Valid if the delay arises after check-in; if you are told before reporting, tick Delayed reporting (OM-A 7.2.2).', 'Válido se o atraso surgir depois do check-in; se fores avisado antes da apresentação, marca Delayed reporting (OM-A 7.2.2).')),
    tags.length ? h('div', { class: 'tagrow' }, tags) : null,
    h('details', { class: 'fdp-rules' }, h('summary', {}, tr(`Regole applicate (${rules.length})`, `Rules applied (${rules.length})`, `Regras aplicadas (${rules.length})`)),
      h('ul', { class: 'ftl-notes' }, rules.map((n) => h('li', {}, n))),
      h('p', { class: 'muted', style: 'font-size:12px;margin-top:6px' }, tr('Indicazione dai PDF importati: non sostituisce manuale operativo e contratto.', 'Indication from the imported PDFs: it does not replace the operations manual and contract.', 'Indicação a partir dos PDF importados: não substitui o manual de operações nem o contrato.'))),
  );
}

// Programmato: il turno com'era prima che il servizio iniziasse (import stampati prima del check-in).
// Dopo il volo NetLine riporta gli orari effettivi: qui si confrontano i due.
function plannedFor(d) {
  const pr = plannedRoster(state.imports ?? [], d.fdp?.startMs);
  if (!pr) return null;
  let res = null;
  try {
    res = analyze([...pr.days.values()], { base: state.data.pilot?.base ?? 'MXP', airports: state.data.airports, crewByDuty: state.settings.ftlCrew ?? {}, cabinRestByDuty: state.settings.ftlCabinRest ?? {}, hubs: state.settings.hubs ?? ['MXP', 'VRN', 'FCO'], role: state.settings.role });
  } catch {
    return null;
  }
  const pd = res?.byDate.get(d.dates[0])?.duties.find((x) => x.fdp && x.dates[0] === d.dates[0]);
  const cmp = compareDuty(d.dates.map((x) => pr.days.get(x)).filter(Boolean), d.dates.map((x) => state.data.days.get(x)).filter(Boolean));
  if (!pd || !cmp.changed) return null;
  const last = d.dates.map((x) => ({ plan: pr.days.get(x), act: state.data.days.get(x) })).reverse().find((x) => x.act?.ft || x.act?.dt);
  return { fdp: pd.fdp, cmp, ft: last ? [last.plan?.ft, last.act.ft] : null, dt: last ? [last.plan?.dt, last.act.dt] : null };
}

function plannedCard(p, day) {
  const ms = (date, hhmm) => (date && /^\d{4}$/.test(hhmm ?? '') ? Date.parse(`${date}T${hhmm.slice(0, 2)}:${hhmm.slice(2)}:00Z`) : null);
  const z = (hhmm) => (hhmm ? `${hhmm.slice(0, 2)}:${hhmm.slice(2)}` : '—');
  const delta = (a, b) => {
    if (a == null || b == null) return '';
    let m = Math.round((b - a) / 60000);
    if (m > 720) m -= 1440;
    if (m < -720) m += 1440;
    return m === 0 ? '=' : `${m > 0 ? '+' : '−'}${fmtHM(Math.abs(m))}`;
  };
  const rows = p.cmp.legs.filter((x) => x.leg.kind === 'flight' || x.planned).map(({ leg, planned }) => {
    const name = leg.kind === 'flight' ? `${leg.airline ?? ''} ${leg.number}`.trim() : transportLabel(leg).name;
    const d0 = delta(ms(planned?.date, planned?.depTime), ms(leg.date, leg.depTime));
    return h('tr', {},
      h('th', {}, name, h('small', {}, `${leg.dep}→${leg.arr ?? ''}`)),
      h('td', { class: 'muted' }, planned ? [h('div', {}, `${z(planned.depTime)} →`), h('div', {}, z(planned.arrTime))] : tr('non previsto', 'not scheduled', 'não programado')),
      h('td', {}, h('b', {}, h('div', {}, `${z(leg.depTime)} →`), h('div', {}, z(leg.arrTime)))),
      h('td', { class: d0.startsWith('+') ? 'warn' : '' }, d0));
  });
  const pair = (label, v) => (v && v[0] && v[1] && v[0] !== v[1] ? h('tr', {}, h('th', {}, label), h('td', { class: 'muted' }, v[0]), h('td', {}, h('b', {}, v[1])), h('td', {})) : null);
  return h('div', { class: 'card' }, h('h2', {}, tr('Programmato ed effettivo', 'Scheduled and actual', 'Programado e efetivo')),
    h('table', { class: 'plan-table' },
      h('thead', {}, h('tr', {}, h('th', {}), h('th', {}, tr('Programmato', 'Scheduled', 'Programado')), h('th', {}, tr('Effettivo', 'Actual', 'Efetivo')), h('th', {}, tr('Ritardo', 'Delay', 'Atraso')))),
      h('tbody', {}, rows, pair('FT', p.ft), pair('DT', p.dt))),
    h('small', { class: 'fdp-note' }, tr('Orari UTC. Il programmato viene dall’ultimo PDF stampato prima del check-in; l’effettivo da quello stampato dopo il volo.', 'UTC times. Scheduled comes from the last PDF printed before check-in; actual from the one printed after the flight.', 'Horas UTC. O programado vem do último PDF impresso antes do check-in; o efetivo do impresso depois do voo.')));
}

// Verifica dello stand-by (OMA 7.1.11): stesse regole per piloti e cabina, tipo letto dal PDF.
function standbyCard(sb, day) {
  const apt = sb.type === 'airport';
  const ref = day.date;
  const typeTxt = apt ? tr('Aeroportuale', 'Airport', 'Aeroporto') : tr('Non aeroportuale', 'Other (home/hotel)', 'Outro (casa/hotel)');
  const over = !sb.ok;
  const rows = [
    h('div', { class: 'fdp-row' }, h('span', {}, tr('Tipo', 'Type', 'Tipo'), h('small', {}, sb.fromPdf ? tr('dal PDF', 'from the PDF', 'do PDF') : tr('il PDF non indica aeroportuale', 'the PDF does not say airport', 'o PDF não indica aeroporto'))), h('b', {}, typeTxt)),
    h('div', { class: `fdp-row gap ${over ? 'over' : 'ok'}` }, h('span', {}, tr('Durata', 'Duration', 'Duração'), h('small', {}, tr(`massimo ${fmtHM(sb.maxMin)} h`, `maximum ${fmtHM(sb.maxMin)} h`, `máximo ${fmtHM(sb.maxMin)} h`))), h('b', {}, `${fmtHM(sb.durMin)} h ${over ? '✗' : '✓'}`)),
    h('div', { class: 'fdp-row' }, h('span', {}, tr('Conta come servizio', 'Counts as duty', 'Conta como serviço'), h('small', {}, tr(`${Math.round(sb.dutyFactor * 100)}% della durata`, `${Math.round(sb.dutyFactor * 100)}% of the duration`, `${Math.round(sb.dutyFactor * 100)}% da duração`))), h('b', {}, `${fmtHM(sb.countedMin)} h`)),
  ];
  if (sb.freeUntilMs != null) rows.push(h('div', { class: 'fdp-row' }, h('span', {}, tr('Chiamata senza riduzione FDP', 'Call-out without FDP reduction', 'Chamada sem redução de FDP'), h('small', {}, apt ? tr('4 h di stand-by', '4 h of standby', '4 h de stand-by') : tr('6 h di stand-by, senza contare le 23–07 locali se inizia in quella fascia', '6 h of standby, not counting 23–07 local if it starts in that band', '6 h de stand-by, sem contar as 23–07 locais se começar nessa faixa'))), h('b', {}, tr('entro ', 'until ', 'até às '), timeEl(times(sb.freeUntilMs, sb.airport, ref)))));
  else rows.push(h('div', { class: 'fdp-row' }, h('span', {}, tr('Chiamata senza riduzione FDP', 'Call-out without FDP reduction', 'Chamada sem redução de FDP')), h('b', {}, tr('per tutto lo stand-by', 'for the whole standby', 'durante todo o stand-by'))));
  let calledTxt;
  if (sb.called) {
    const c = sb.called;
    calledTxt = h('div', { class: `fdp-row gap ${c.reductionMin > 0 || c.capExceeded ? 'warn' : 'ok'}` },
      h('span', {}, tr('Servizio da questo stand-by', 'Duty from this standby', 'Serviço a partir deste stand-by'), h('small', {}, tr(`check-in dopo ${fmtHM(c.elapsedMin)} h di stand-by`, `report after ${fmtHM(c.elapsedMin)} h of standby`, `apresentação após ${fmtHM(c.elapsedMin)} h de stand-by`))),
      h('b', {}, c.reductionMin > 0 ? tr(`FDP −${fmtHM(c.reductionMin)}`, `FDP −${fmtHM(c.reductionMin)}`, `FDP −${fmtHM(c.reductionMin)}`) : tr('nessuna riduzione', 'no reduction', 'sem redução')));
  }
  const note = apt
    ? tr('Se ti chiamano: il massimo FDP scende del tempo di stand-by oltre le 4 h, e stand-by + FDP non superano 16 h. Il calcolo del servizio è nella sua scheda FDP.', 'If called out: the maximum FDP drops by the standby time beyond 4 h, and standby + FDP may not exceed 16 h. The duty calculation is in its FDP card.', 'Se fores chamado: o FDP máximo desce o tempo de stand-by além das 4 h, e stand-by + FDP não podem exceder 16 h. O cálculo do serviço está no respetivo cartão FDP.')
    : tr('Se ti chiamano: il massimo FDP scende del tempo di stand-by oltre le 6 h (8 h con riposo in volo). Il calcolo del servizio è nella sua scheda FDP.', 'If called out: the maximum FDP drops by the standby time beyond 6 h (8 h with in-flight rest). The duty calculation is in its FDP card.', 'Se fores chamado: o FDP máximo desce o tempo de stand-by além das 6 h (8 h com repouso em voo). O cálculo do serviço está no respetivo cartão FDP.');
  return h('div', { class: 'card' }, h('h2', {}, tr('Verifica stand-by', 'Standby check', 'Verificação do stand-by')), rows, calledTxt ?? null,
    h('small', { class: 'fdp-note' }, note, ' ', tr('Fonte: OMA 7.1.11.', 'Source: OM-A 7.1.11.', 'Fonte: OM-A 7.1.11.')));
}

function restCard(r) {
  const cls = r.status === 'over' ? 'over' : r.status === 'warn' ? 'warn' : 'ok';
  return h('div', { class: 'card' }, h('h2', {}, tr('Riposo prima di questo servizio', 'Rest before this duty', 'Repouso antes deste serviço')),
    h('div', { class: 'fdp-row' }, h('span', {}, tr('Effettivo', 'Actual', 'Efetivo'), h('small', {}, r.atBase ? tr('a base', 'at home base', 'na base') : tr('fuori base', 'away from base', 'fora da base'))), h('b', {}, `${fmtHM(r.restMin)} h`)),
    h('div', { class: 'fdp-row' }, h('span', {}, tr('Minimo richiesto', 'Minimum required', 'Mínimo exigido'), h('small', {}, r.why.join(' · '))), h('b', {}, `${fmtHM(r.needMin)} h`)),
    h('div', { class: `fdp-row gap ${cls}` }, h('span', {}, tr('Margine', 'Margin', 'Margem')), h('b', {}, `${r.restMin < r.needMin ? '−' : ''}${fmtHM(Math.abs(r.restMin - r.needMin))} h`)));
}

function body(day) {
  const k = kindOf(day);
  const tl = buildDayTimeline(day);
  const ref = day.date;
  const parts = [];
  const isExt = day.flags.includes('E_FDP');
  const hero = h('div', { class: `hero ${k.cls}${isExt ? ' ext' : ''}` }, h('span', { class: 'pill' }, k.label), isExt ? h('span', { class: 'pill extpill' }, 'EXTENSION') : null,
    h('div', { class: 'big' }, day.kind === 'flight' || day.kind === 'transport' ? arrowRoute(day) : day.kind === 'sim' ? tr('Simulatore', 'Simulator', 'Simulador') : day.kind === 'ground' ? tr('Attività a terra', 'Ground duty', 'Serviço em terra') : day.kind === 'off' ? 'OFF' : day.kind === 'vacation' ? tr('Ferie', 'Leave', 'Férias') : day.kind === 'rest' ? tr('Giorno X', 'Day X', 'Dia X') : day.kind === 'standby' || day.kind === 'medical' ? k.label : tr('Nessun servizio', 'No duty', 'Sem serviço')),
    (day.kind === 'standby' || day.kind === 'medical') && tl.window ? h('div', {}, timeEl(times(tl.window.startMs, day.airport, ref)), ' → ', timeEl(times(tl.window.endMs, day.airport, ref))) : null);
  parts.push(hero);

  for (const t of tailLines(day.date)) parts.push(h('div', { class: 'card', style: 'padding:10px 14px' }, t));
  const pend = state.pending.get(day.date);
  if (pend) parts.push(h('div', { class: 'card changes' }, h('h2', {}, `${tr('Modificato dall’ultimo import', 'Changed since the last import', 'Alterado desde a última importação')} (${{ added: tr('aggiunto', 'added', 'adicionado'), removed: tr('tolto', 'removed', 'removido'), changed: tr('cambiato', 'changed', 'alterado') }[pend.kind]})`), h('ul', {}, pend.lines.map((l) => h('li', {}, changeLine(l)))),
    h('button', { class: 'btn secondary', style: 'margin-top:10px', onclick: async () => { await markDaySeen(day.date); await actions.refresh(); showDetail(day.date); } }, tr('Visto: togli il pallino di questo giorno', 'Seen: clear this day’s marker', 'Visto: limpar o marcador deste dia'))));

  const cells = [];
  if (day.ft != null || day.dt != null) {
    cells.push(h('div', {}, h('small', { class: 'muted' }, 'FT'), h('b', {}, day.ft ?? '—'), h('div', { class: 'sub' }, tr('tempo di volo', 'flight time', 'tempo de voo'))));
    cells.push(h('div', {}, h('small', { class: 'muted' }, 'DT'), h('b', {}, day.dt ?? '—'), h('div', { class: 'sub' }, 'duty time')));
  }
  if (day.simFt && day.simFt !== '0:00') cells.push(h('div', {}, h('small', { class: 'muted' }, 'SIM FT'), h('b', {}, day.simFt)));
  if (cells.length) parts.push(h('div', { class: 'grid4' }, cells));
  const first = day.seq?.[0];
  // corsi in aula / attività a terra senza C/I e C/O (es. GRT_B78 + DG_INTER): servizio a sé, non un pezzo di turno a cavallo
  const groundOnly = day.legs.length > 0 && day.legs.every((l) => l.kind === 'ground') && !day.seq?.some((e) => e.t === 'ci' || e.t === 'co');
  if (first && !groundOnly && !['pickup', 'ci'].includes(first.t)) parts.push(h('p', { class: 'muted', style: 'margin:6px 4px 0;font-size:13px' }, tr('↤ Giorno X: contiene la parte finale del servizio iniziato il giorno prima.', '↤ Day X: contains the end of the duty that started the day before.', '↤ Dia X: contém o fim do serviço iniciado no dia anterior.')));

  // eventi nell'ordine del PDF: pick up, check-in, tratte, check-out
  const evRow = (label, apt, ms) => {
    const t = times(ms, apt, ref);
    return h('div', { class: 'ev' }, h('span', { class: 'lb' }, label, apt ? h('small', { class: 'muted' }, apt) : null),
      h('span', { class: 'tm' }, h('b', {}, t ? utcText(t) : '—'), h('div', { class: 'loc', style: 'font-size:13px' }, t ? (t.loc ? locText(t) : tr('ora locale n.d.', 'local time n/a', 'hora local n/d')) : '')));
  };
  const geo = collectRoutes([day]);
  if (geo.routes.length) {
    const mini = h('div', { class: 'mapbox mini' });
    parts.push(mini);
    requestAnimationFrame(() => createMap(mini, { routes: geo.routes, airports: geo.airports, height: 170, interactive: false }));
  }
  const homeRow = (ciMs, apt, refDate) => {
    const t = times(ciMs - homeTravelMin() * 60000, apt, refDate);
    return h('div', { class: 'ev home' }, h('span', { class: 'lb' }, tr('🏠 Partenza da casa', '🏠 Leave home', '🏠 Sair de casa'), h('small', { class: 'muted' }, tr(`${homeTravelMin()} min prima`, `${homeTravelMin()} min before`, `${homeTravelMin()} min antes`))),
      h('span', { class: 'tm' }, h('b', {}, t ? utcText(t) : '—'), h('div', { class: 'loc', style: 'font-size:13px' }, t?.loc ? locText(t) : '')));
  };
  let prevLeg = null;
  for (const e of tl.events) {
    if (e.t === 'leg') {
      // attesa tra una tratta e la successiva nello stesso aeroporto (es. tra
      // trasferimento a terra e DH): nel dettaglio si vede quanto si aspetta e dove
      const gap = prevLeg ? durationMin(prevLeg.arrMs, e.depMs) : null;
      if (gap > 9 && (prevLeg.leg.arr ?? prevLeg.leg.dep) === e.leg.dep) {
        parts.push(h('div', { class: 'db-ground muted', style: 'margin:2px 0' }, tr(`attesa a ${e.leg.dep} ${fmtDuration(gap)}`, `wait at ${e.leg.dep} ${fmtDuration(gap)}`, `espera em ${e.leg.dep} ${fmtDuration(gap)}`)));
      }
      parts.push(legCard(e, day, day.legs.indexOf(e.leg)));
      prevLeg = e;
    }
    else if (e.t === 'pickup') parts.push(evRow('Pick up', day.checkIn?.airport ?? day.airport, e.ms));
    else {
      if (e.t === 'ci' && e.airport === (state.data.pilot?.base ?? 'MXP')) parts.push(homeRow(e.ms, e.airport, ref));
      parts.push(evRow(eventName(e.label, e.t === 'ci' ? 'C/I' : 'C/O'), e.airport, e.ms));
    }
  }
  if (day.kind !== 'off' && day.kind !== 'blank' && !groundOnly && tl.events.length && !tl.events.some((e) => e.t === 'co')) parts.push(h('p', { class: 'muted', style: 'margin:6px 4px 0;font-size:13px' }, tr('Il servizio continua il giorno dopo ↦', 'The duty continues the next day ↦', 'O serviço continua no dia seguinte ↦')));

  if (day.hotel) {
    const hot = day.hotel;
    const info = hotelInfo(hot, state.data.airports);
    parts.push(h('button', { class: 'card hotel hotel-card', onclick: () => showHotel(hot, day.date) },
      h('span', { class: 'hc-ico' }, '🛏'),
      h('span', { class: 'hc-txt' }, h('b', {}, info?.tbd ? tr('Hotel da definire', 'Hotel to be confirmed', 'Hotel a confirmar') : info?.name ?? hot.code), h('small', { class: 'muted' }, [`${hot.code}${hot.airport ? ` · ${hot.airport}` : ''}`, info?.city].filter(Boolean).join(' · '))),
      h('span', { class: 'chev' }, '›')));
  }
  if (crewCount(day)) {
    parts.push(h('button', { class: 'card hotel hotel-card', onclick: () => showCrew(day) },
      h('span', { class: 'hc-ico' }, '👥'),
      h('span', { class: 'hc-txt' }, h('b', {}, tr('Equipaggio', 'Crew', 'Tripulação')), h('small', { class: 'muted' }, tr(`${crewCount(day)} persone in servizio`, `${crewCount(day)} people on duty`, `${crewCount(day)} pessoas de serviço`))),
      h('span', { class: 'chev' }, '›')));
  }
  if (day.kind === 'medical') parts.push(h('p', { class: 'muted', style: 'margin:6px 4px 0;font-size:13px' }, tr('Visita medica: non conta come riposo né come servizio e non entra in FT, DT o minimo garantito. Il giorno prima deve essere un giorno locale libero.', 'Medical check: it counts as neither rest nor duty and does not enter FT, DT or the guaranteed minimum. The day before must be a local day off.', 'Exame médico: não conta como repouso nem como serviço e não entra em FT, DT nem no mínimo garantido. O dia anterior tem de ser um dia de folga local.')));
  if (day.notes.length) parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Note', 'Notes', 'Notas')), day.notes.map((n) => h('div', {}, n))));
  // giorno senza voli ma con hotel (pernottamento): meteo del luogo
  const stay = day.hotel?.airport;
  if (stay && !tl.legs.length) {
    const chip = wxChip(stay, Date.parse(day.date + 'T12:00:00Z'), { detail: true });
    if (chip) parts.push(h('div', { class: 'ev' }, h('span', { class: 'lb' }, tr('Meteo', 'Weather', 'Meteorologia'), h('small', { class: 'muted' }, stay)), h('span', { class: 'tm' }, chip)));
  }
  const ftl = state.ftl?.byDate.get(day.date);
  for (const d of ftl?.duties ?? []) {
    if (!d.fdp) continue;
    const p = plannedFor(d);
    d.planned = p?.fdp ?? null;
    if (p) parts.push(plannedCard(p, day));
    // con un ritardo inserito vale il riquadro del delayed reporting: quello del turno resta richiuso, per non mostrare due orari limite
    parts.push(delayCard(d, day));
    const dd = delayActive(d, delayOf(d)) ? delayedDuty(d, delayOf(d)) : null;
    if (dd) {
      // una sola scheda FDP, ricalcolata con il ritardo; quella del turno si apre a richiesta
      parts.push(fdpCard(dd, day));
      parts.push(h('details', { class: 'fdp-rules delay-orig' }, h('summary', {}, tr('Calcolo del turno senza questo ritardo', 'Roster calculation without this delay', 'Cálculo do serviço sem este atraso')), fdpCard(d, day)));
    } else parts.push(fdpCard(d, day));
  }
  for (const sb of (state.ftl?.standbys ?? []).filter((x) => x.date === day.date && x.type !== 'reserve')) parts.push(standbyCard(sb, day));
  for (const r of ftl?.rests ?? []) parts.push(restCard(r));
  if (day.kind === 'off' && !tl.events.length) parts.push(h('p', { class: 'muted', style: 'text-align:center;margin-top:30px' }, tr('Giorno OFF', 'Day OFF', 'Dia OFF'), day.codeDesc ? h('br') : null, day.codeDesc ? h('small', {}, `${day.rawCode} · ${day.codeDesc}`) : null));
  if (day.kind === 'blank') parts.push(h('p', { class: 'muted', style: 'text-align:center;margin-top:30px' }, tr('Nessun servizio indicato nel PDF', 'No duty shown in the PDF', 'Nenhum serviço indicado no PDF')));
  return parts;
}

export function showDetail(date) {
  const all = [...state.data.days.keys()].sort();
  const i = all.indexOf(date);
  const day = state.data.days.get(date);
  if (!day) return;
  const el = sheet();
  el.hidden = false;
  el.replaceChildren(
    h('header', {},
      h('button', { onclick: () => actions.closeSheet(), 'aria-label': tr('Indietro', 'Back', 'Voltar') }, tr('‹ Indietro', '‹ Back', '‹ Voltar')),
      h('h1', {}, `${dowName(date)} ${fmtDayShort(date)} ${date.slice(0, 4)}`),
      h('button', { disabled: i <= 0, onclick: () => showDetail(all[i - 1]), 'aria-label': tr('Giorno precedente', 'Previous day', 'Dia anterior') }, '‹'),
      h('button', { disabled: i >= all.length - 1, onclick: () => showDetail(all[i + 1]), 'aria-label': tr('Giorno successivo', 'Next day', 'Dia seguinte') }, '›')),
    h('div', { class: 'body' }, body(day)));
  el.style.animation = 'none';
  requestAnimationFrame(() => (el.style.animation = ''));
  showDetail.current = date;
}
