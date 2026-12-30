// Statistiche FT / DT e confronto con i totali stampati nel PDF.
import { h, fmtMonth, mmToHm, todayIso, fmtDayShort, daysInMonth } from './util.js';
import { monthShort } from '../src/i18n.js';
import { state, saveSettings, monthDays, monthKeys, guaranteedMin } from './state.js';
import { monthSummary, rolling, LIMITS, annualSummary, contractualRest, offBalance } from '../src/stats.js';
import { isSickDay, isInjuryDay, isVacationDay } from '../src/contract.js';
import { checkTotals } from '../src/parser.js';
import { fmtHM as hmm } from '../src/ftl.js';
import { actions } from './state.js';
import { tr } from '../src/i18n.js';
import { contractMonth } from '../src/contract.js';
import { scheduledFlights } from '../src/scheduled.js';

function meter(value, limit) {
  const pct = Math.min(100, (value / limit) * 100);
  return h('div', { class: 'meter' }, h('i', { class: value > limit ? 'over' : pct > 85 ? 'warn' : '', style: `width:${pct}%` }));
}

// minuti esatti, anche mezzi minuti (DH al 50%): 52.5 -> "0:52:30"
const mmExact = (min) => (Number.isInteger(min) ? mmToHm(min) : `${mmToHm(Math.floor(min))}:30`);

function limitRow(label, value, limit) {
  return h('div', { class: 'limit-row' }, h('div', { class: 'row spread' }, h('span', { class: 'limit-label' }, label), h('span', { class: 'limit-value' }, h('b', { class: value > limit ? 'bad' : '' }, mmToHm(value)), h('span', { class: 'muted' }, ` / ${mmToHm(limit)}`))), meter(value, limit));
}

// Riga conteggio (es. giorni liberi nell'anno): come limitRow ma con numeri
// interi e barra verde, perché avvicinarsi al totale è un bene, non un rischio.
function countRow(label, value, total) {
  const pct = Math.min(100, (value / total) * 100);
  return h('div', { class: 'limit-row' }, h('div', { class: 'row spread' }, h('span', { class: 'limit-label' }, label), h('span', { class: 'limit-value' }, h('b', { class: value >= total ? 'ok' : '' }, String(value)), h('span', { class: 'muted' }, ` / ${total}`))),
    h('div', { class: 'meter' }, h('i', { class: 'good', style: `width:${pct}%` })));
}

// Grafico della soglia: ore accumulate giorno per giorno (blu sotto la soglia, verde sopra),
// linea tratteggiata della soglia e linea di oggi. SVG fatto a mano: contiene solo numeri.
function contractChart(key, days, targetMin, today, perDate, perDateActual = null) {
  const n = daysInMonth(key);
  const cumOf = (src) => {
    const pd = new Array(n + 1).fill(0);
    for (const d of days) pd[Number(d.date.slice(8, 10))] += src[d.date] ?? 0;
    const c = [0];
    for (let i = 1; i <= n; i++) c.push(c[i - 1] + pd[i]);
    return c;
  };
  const cum = cumOf(perDate);
  // ore effettive: linea leggera di riferimento, solo se diverse dalle schedulate
  const cumAct = perDateActual ? cumOf(perDateActual) : null;
  const showAct = cumAct && cumAct.some((v, i) => v !== cum[i]);
  const W = 340, H = 180, L = 34, R = 8, T = 14, B = 22;
  const maxH = Math.max(10, Math.ceil((Math.max(cum[n], targetMin) * 1.12) / 600) * 10); // ore, a decine
  const x = (day) => L + ((W - L - R) * day) / n;
  const y = (min) => T + (H - T - B) * (1 - min / (maxH * 60));
  // gradini: le ore di un giorno si aggiungono durante quel giorno
  let path = `M${x(0)},${y(0)}`;
  for (let i = 1; i <= n; i++) path += ` L${x(i - 1)},${y(cum[i - 1])} L${x(i)},${y(cum[i])}`;
  const area = `${path} L${x(n)},${y(0)} Z`;
  let pathAct = '';
  if (showAct) { pathAct = `M${x(0)},${y(0)}`; for (let i = 1; i <= n; i++) pathAct += ` L${x(i - 1)},${y(cumAct[i - 1])} L${x(i)},${y(cumAct[i])}`; }
  const ty = y(targetMin);
  const cross = cum.findIndex((v, i) => i > 0 && v > targetMin && targetMin > 0);
  const todayDay = today.startsWith(key) ? Number(today.slice(8, 10)) : null;
  const grid = [];
  for (let hh = 0; hh <= maxH; hh += maxH > 60 ? 20 : 10) grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(hh * 60)}" y2="${y(hh * 60)}" stroke="var(--sep)" stroke-width="1"/><text x="${L - 5}" y="${y(hh * 60) + 4}" text-anchor="end" font-size="10" fill="var(--muted)">${hh}h</text>`);
  const xl = [1, 10, 20, n].map((d) => `<text x="${x(d - 0.5)}" y="${H - 6}" text-anchor="middle" font-size="10" fill="var(--muted)">${d}</text>`).join('');
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${tr('Ore accumulate nel mese rispetto alla soglia', 'Hours accumulated in the month against the threshold', 'Horas acumuladas no mês face ao limiar')}">
    <defs>
      <clipPath id="c50-below"><rect x="0" y="${ty}" width="${W}" height="${H}"/></clipPath>
      <clipPath id="c50-above"><rect x="0" y="0" width="${W}" height="${ty}"/></clipPath>
    </defs>
    ${grid.join('')}
    <path d="${area}" fill="var(--accent)" fill-opacity=".18" clip-path="url(#c50-below)"/>
    <path d="${area}" fill="var(--ok)" fill-opacity=".28" clip-path="url(#c50-above)"/>
    <path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2" clip-path="url(#c50-below)"/>
    <path d="${path}" fill="none" stroke="var(--ok)" stroke-width="2.5" clip-path="url(#c50-above)"/>
    ${showAct ? `<path d="${pathAct}" fill="none" stroke="var(--muted)" stroke-opacity=".55" stroke-width="1.5" stroke-dasharray="3 3"/>` : ''}
    <line x1="${L}" x2="${W - R}" y1="${ty}" y2="${ty}" stroke="var(--danger)" stroke-width="1.5" stroke-dasharray="5 4"/>
    <text x="${L + 4}" y="${ty - 5}" font-size="10" font-weight="600" fill="var(--danger)">${tr('soglia', 'threshold', 'limiar')} ${mmToHm(targetMin)}</text>
    ${todayDay ? `<line x1="${x(todayDay)}" x2="${x(todayDay)}" y1="${T}" y2="${H - B}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 3"/><text x="${x(todayDay)}" y="${T - 3}" text-anchor="middle" font-size="10" fill="var(--muted)">${tr('oggi', 'today', 'hoje')}</text>` : ''}
    ${cross > 0 ? `<circle cx="${x(cross)}" cy="${y(cum[cross])}" r="3.5" fill="var(--ok)"/>` : ''}
    <text x="${W - R}" y="${Math.max(T + 10, y(cum[n]) - 6)}" text-anchor="end" font-size="11" font-weight="700" fill="${cum[n] > targetMin ? 'var(--ok)' : 'var(--accent)'}">${mmToHm(cum[n])}</text>
    ${xl}
  </svg>`;
  const box = h('div', { style: 'margin:6px 0 2px' });
  box.innerHTML = svg;
  const note = cross > 0 ? tr(`Soglia superata il ${fmtDayShort(`${key}-${String(cross).padStart(2, '0')}`)}`, `Threshold passed on ${fmtDayShort(`${key}-${String(cross).padStart(2, '0')}`)}`, `Limiar ultrapassado a ${fmtDayShort(`${key}-${String(cross).padStart(2, '0')}`)}`) : null;
  const legend = showAct ? h('div', { class: 'chart-legend' }, h('span', { class: 'lg-sched' }, tr('— schedulate (paga)', '— scheduled (pay)', '— programadas (pagamento)')), h('span', { class: 'lg-act' }, tr('┄ effettive (riferimento)', '┄ actual (reference)', '┄ efetivas (referência)'))) : null;
  return [box, legend, note ? h('div', { class: 'muted', style: 'font-size:13px;text-align:center' }, note) : null];
}

// Minimo garantito (50 ore di default, scelto in Altro): quanto manca, o quante ore sono oltre la soglia
function contractCard(key, days, today, view) {
  const sick = state.settings.sickDays ?? {};
  const sf = scheduledFlights(days, state.imports);
  const c = contractMonth(days, { extraSick: sick[key] ?? 0, todayIso: today.startsWith(key) ? today : null, base: state.data.pilot?.base ?? 'MXP', baseMin: guaranteedMin(), schedDeltaByDate: sf.deltaByDate });
  const H = c.baseMin / 60;
  const over = c.diffMin > 0;
  const setSick = (n) => {
    state.settings.sickDays = { ...sick, [key]: Math.max(0, n) };
    if (!state.settings.sickDays[key]) delete state.settings.sickDays[key];
    saveSettings();
    renderStats(view);
  };
  const absentTxt = [c.vacation ? tr(`${c.vacation} gg ferie`, `${c.vacation} d leave`, `${c.vacation} d férias`) : null, c.sickPdf + c.extraSick ? tr(`${c.sickPdf + c.extraSick} gg malattia`, `${c.sickPdf + c.extraSick} d sick`, `${c.sickPdf + c.extraSick} d doença`) : null].filter(Boolean).join(' + ');
  return h('div', { class: 'card' }, h('h2', {}, tr(`Minimo garantito ${H} ore`, `Guaranteed minimum ${H} hours`, `Mínimo garantido ${H} horas`)),
    state.settings.role === 'cabin' ? h('p', { class: 'muted', style: 'font-size:12px' }, tr('Dettagli del contratto cabina (ferie/malattia, DH, giro macchina) da confermare.', 'Cabin contract details (leave/sickness, DH, return ferries) still need confirmation.', 'Detalhes do contrato de cabine (férias/doença, DH, voos de regresso) ainda por confirmar.')) : null,
    h('div', { class: 'row spread' },
      h('div', {}, h('div', { class: 'big-num', style: over ? 'color:var(--ok)' : '' }, over ? `+${mmToHm(c.diffMin)}` : mmToHm(-c.diffMin)),
        h('small', {}, over ? tr('ore oltre la soglia (pagate a parte)', 'hours over the threshold (paid extra)', 'horas acima do limiar (pagas à parte)') : c.diffMin === 0 ? tr('esattamente sulla soglia', 'exactly on the threshold', 'exatamente no limiar') : tr('mancano per arrivare alla soglia', 'left to reach the threshold', 'em falta para chegar ao limiar'))),
      h('div', { style: 'text-align:right' }, h('div', { class: 'big-num' }, mmToHm(c.targetMin)), h('small', {}, tr('soglia del mese', 'month threshold', 'limiar do mês')))),
    contractChart(key, days, c.targetMin, today, c.perDay, c.perDayActual),
    h('div', { class: 'cmp' }, h('span', {}, tr('Volo: schedulate · effettive', 'Flight: scheduled · actual', 'Voo: programadas · efetivas'),
      h('small', { class: 'muted', style: 'display:block;font-size:12px' }, c.schedDeltaMin ? tr(`${sf.changed} voli con orario diverso dallo schedulato`, `${sf.changed} flights differ from schedule`, `${sf.changed} voos com horário diferente do programado`) : tr('nessuna differenza', 'no difference', 'sem diferença'))),
      h('span', { style: 'white-space:nowrap' }, h('b', {}, mmToHm(c.flightMin)), h('span', { class: 'muted' }, ` · ${mmToHm(c.flightActMin)}`))),
    sf.missing.length ? h('p', { class: 'warn-note', style: 'font-size:12px;margin:4px 0' }, tr(`${sf.missing.length} vol${sf.missing.length === 1 ? 'o contato' : 'i contati'} con l’orario effettivo: manca un PDF stampato prima della partenza (${[...new Set(sf.missing.map((f) => `${f.name} ${fmtDayShort(f.date)}`))].join(', ')}).`, `${sf.missing.length} flight${sf.missing.length === 1 ? '' : 's'} counted with actual times: no PDF printed before departure (${[...new Set(sf.missing.map((f) => `${f.name} ${fmtDayShort(f.date)}`))].join(', ')}).`, `${sf.missing.length} voo${sf.missing.length === 1 ? ' contado' : 's contados'} com o horário efetivo: falta um PDF impresso antes da partida (${[...new Set(sf.missing.map((f) => `${f.name} ${fmtDayShort(f.date)}`))].join(', ')}).`)) : null,
    h('div', { style: 'margin:10px 0' }, h('div', { class: 'row spread' }, h('span', {}, tr('Ore che contano nel mese', 'Hours that count this month', 'Horas que contam este mês'), h('small', { class: 'muted', style: 'display:block;font-size:12px' }, [`${tr('volo', 'flight', 'voo')} ${mmToHm(c.flightMin)}`, c.simMin ? `${tr('simulatore', 'simulator', 'simulador')} ${mmToHm(c.simMin)}` : null, c.giroMin ? `${tr('giri macchina', 'return ferries', 'voos de regresso')} ${mmToHm(c.giroMin)}` : null].filter(Boolean).join(' + '))), h('span', {}, h('b', {}, mmToHm(c.ftMin)), h('span', { class: 'muted' }, ` / ${mmToHm(c.targetMin)}`)))),
    c.doneMin != null ? h('div', { class: 'cmp' }, h('span', {}, tr('Già volate fino a oggi', 'Already flown up to today', 'Já voadas até hoje')), h('b', {}, mmToHm(c.doneMin))) : null,
    c.giro.length ? h('div', { class: 'cmp' }, h('span', {}, tr(`Giri macchina (${c.giro.length})`, `Return ferries (${c.giro.length})`, `Voos de regresso (${c.giro.length})`),
      h('small', { class: 'muted', style: 'display:block;font-size:12px' }, tr('contano come ore volate, anche per la soglia', 'count as flown hours, threshold included', 'contam como horas voadas, também para o limiar'))),
      h('b', { style: 'white-space:nowrap' }, mmToHm(c.giroMin))) : null,
    c.reinforced?.length ? h('div', { class: 'cmp' }, h('span', {}, tr(`DH reinforced (${c.reinforced.length})`, `Reinforced DH (${c.reinforced.length})`, `DH reinforced (${c.reinforced.length})`),
      h('small', { class: 'muted', style: 'display:block;font-size:12px' }, tr('pagati a tariffa piena, a parte: non contano per la soglia', 'paid at full rate, separately: not counted for the threshold', 'pagos a tarifa completa, à parte: não contam para o limiar'))),
      h('b', { style: 'white-space:nowrap' }, mmToHm(c.reinforcedMin))) : null,
    c.injuryPdf ? h('div', { class: 'cmp' }, h('span', {}, tr('Giorni infortunio nel PDF (soglia non ridotta)', 'Injury days in the PDF (threshold not reduced)', 'Dias de acidente no PDF (limiar não reduzido)')), h('b', {}, String(c.injuryPdf))) : null,
    c.positioning.length ? h('div', { class: 'cmp' }, h('span', {}, tr(`Posizionamenti DH (${c.positioning.length})`, `DH positioning (${c.positioning.length})`, `Posicionamentos DH (${c.positioning.length})`),
      h('small', { class: 'muted', style: 'display:block;font-size:12px' }, tr(`${mmToHm(c.posMin)} di DH pagati al 50%, a parte: non contano per la soglia`, `${mmToHm(c.posMin)} of DH paid at 50%, separately: not counted for the threshold`, `${mmToHm(c.posMin)} de DH pagos a 50%, à parte: não contam para o limiar`))),
      h('b', { style: 'white-space:nowrap' }, mmExact(c.posPaidMin))) : null,
    h('div', { class: 'cmp' }, h('span', {}, tr('Ferie e malattia nel mese', 'Leave and sick days this month', 'Dias de férias e doença este mês')), h('b', {}, absentTxt || '0')),
    h('div', { class: 'cmp' }, h('span', {}, tr('Soglia del mese', 'Month threshold', 'Limiar do mês')), h('b', {}, c.absent ? `${mmToHm(c.baseMin)} − ${c.absent} × ${mmToHm(c.perDayMin)} = ${mmToHm(c.targetMin)}` : mmToHm(c.baseMin))),
    c.medical ? h('div', { class: 'cmp' }, h('span', {}, tr(`Visite mediche (${c.medical}) · non riducono la soglia`, `Medical checks (${c.medical}) · do not reduce the threshold`, `Exames médicos (${c.medical}) · não reduzem o limiar`)), h('b', {}, '0:00')) : null,
    h('div', { class: 'cmp' }, h('span', {}, tr('Malattia non presente nel PDF', 'Sick days not in the PDF', 'Dias de doença fora do PDF')),
      h('span', { class: 'stepper' }, h('button', { class: 'btn secondary small', disabled: !c.extraSick, onclick: () => setSick(c.extraSick - 1) }, '−'), h('b', { style: 'margin:0 10px' }, String(c.extraSick)), h('button', { class: 'btn secondary small', onclick: () => setSick(c.extraSick + 1) }, '+'))),
    h('p', { class: 'muted', style: 'font-size:12px;margin-top:8px' }, tr(`Come da contratto: ore di volo schedulate, simulatore compreso. Per ogni volo vale l’ultimo orario schedulato prima della partenza, preso dai PDF importati prima del volo (dopo il volo NetLine stampa gli orari effettivi). I giri macchina (DH Neos dall’aeroporto di arrivo alla base) contano come ore volate; gli altri DH valgono al 50%, sono pagati a parte e non contano per la soglia; i trasferimenti a terra non contano. La soglia di ${H} h scende di ${mmToHm(c.perDayMin)} (1/30) per ogni giorno di ferie o malattia del mese. I DH reinforced sono a tariffa piena; il contratto non chiarisce se contano per la soglia, quindi qui restano fuori. Il giro macchina è riconosciuto dai dati del PDF senza matricola aeromobile: verifica i casi dubbi.`, `As per contract: scheduled flight hours, simulator included. For each flight the last scheduled time before departure counts, taken from PDFs imported before the flight (after the flight NetLine prints actual times). Return ferries (Neos DH from the arrival airport to base) count as flown hours; other DH count at 50%, are paid separately and do not count for the threshold; ground transfers do not count. The ${H} h threshold drops by ${mmToHm(c.perDayMin)} (1/30) for each day of leave or sickness in the month. Reinforced DH are at full rate; the contract does not say whether they count for the threshold, so they stay out here. Return ferries are recognised from PDF data without the aircraft registration: check doubtful cases.`, `Segundo o contrato: horas de voo programadas, simulador incluído. Para cada voo conta o último horário programado antes da partida, tirado dos PDF importados antes do voo (depois do voo o NetLine imprime os horários efetivos). Os voos de regresso (DH Neos do aeroporto de chegada para a base) contam como horas voadas; os outros DH valem 50%, são pagos à parte e não contam para o limiar; os transferes terrestres não contam. O limiar de ${H} h desce ${mmToHm(c.perDayMin)} (1/30) por cada dia de férias ou doença no mês. Os DH reinforced são a tarifa completa; o contrato não diz se contam para o limiar, por isso aqui ficam fora. Os voos de regresso são reconhecidos a partir dos dados do PDF sem a matrícula do avião: verifica os casos duvidosos.`)));
}

// Riepilogo FTL: i problemi "da correggere" si vedono sempre; quelli "da osservare" si possono
// nascondere con un tocco (scelta ricordata) e richiamare quando servono.
function ftlSummary(mine, view) {
  const bad = mine.filter((i) => i.severity === 'bad');
  const warn = mine.filter((i) => i.severity !== 'bad');
  const hidden = !!state.settings.ftlHideWarn;
  const toggle = () => { state.settings.ftlHideWarn = !hidden; saveSettings(); renderStats(view); };
  const row = (i) => h('button', { class: `issue ${i.severity}`, onclick: () => actions.openDay(i.date) }, h('span', { class: 'dot' }), h('span', {}, i.text, h('small', {}, i.date.split('-').reverse().join('/'))));
  const head = [];
  if (bad.length) head.push(h('b', { class: 'bad' }, tr(`${bad.length} da correggere`, `${bad.length} to fix`, `${bad.length} a corrigir`)));
  if (warn.length) head.push(h('b', { style: 'color:var(--warn)' }, `${bad.length ? ' · ' : ''}${tr(`${warn.length} da osservare`, `${warn.length} to watch`, `${warn.length} a vigiar`)}`));
  if (!mine.length) head.push(h('b', { class: 'ok' }, tr('Nessun problema trovato', 'No issues found', 'Nenhum problema encontrado')));
  return [
    h('div', { class: 'row spread', style: 'margin-bottom:6px;align-items:baseline' },
      h('div', {}, ...head, h('span', { class: 'muted' }, tr(' in questo mese', ' this month', ' este mês'))),
      warn.length ? h('button', { class: 'linkbtn', onclick: toggle }, hidden ? tr('Mostra', 'Show', 'Mostrar') : tr('Nascondi', 'Hide', 'Ocultar')) : null),
    bad.map(row),
    hidden ? null : warn.map(row),
  ];
}

// giorni di assenza che assorbono riposi: ferie, malattia, infortunio (+ malattia aggiunta a mano)
function absenceCount(key, days) {
  const extra = Number((state.settings.sickDays ?? {})[key] ?? 0) || 0;
  return days.filter((d) => isVacationDay(d) || isSickDay(d) || isInjuryDay(d)).length + extra;
}

// numeri stampati da NetLine (Off days / Off claim) se un PDF copre il mese intero
function printedOff(key) {
  const end = `${key}-${String(daysInMonth(key)).padStart(2, '0')}`;
  const imp = state.imports
    .filter((i) => i.roster.meta.periodStart === `${key}-01` && i.roster.meta.periodEnd === end && i.roster.totals?.offDays != null && i.roster.totals?.offClaim != null)
    .sort((a, b) => (b.roster.meta.printedAt ?? b.importedAt).localeCompare(a.roster.meta.printedAt ?? a.importedAt))[0];
  return imp ? { offDays: imp.roster.totals.offDays, offClaim: imp.roster.totals.offClaim } : null;
}

const monLabel = (k) => `${monthShort(Number(k.slice(5, 7)) - 1)} ${k.slice(2, 4)}`;
const balCls = (n) => (n > 0 ? 'bal-pos' : n < 0 ? 'bal-neg' : 'bal-zero');
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

// Saldo riposi: credito = spettanti − goduti, mese per mese e progressivo
function restBalanceCard(key) {
  const months = monthKeys().map((k) => {
    const days = monthDays(k);
    const r = contractualRest(days, absenceCount(k, days));
    const vac = days.filter((d) => isVacationDay(d)).length;
    const sick = days.filter((d) => isSickDay(d) || isInjuryDay(d)).length + (Number((state.settings.sickDays ?? {})[k] ?? 0) || 0);
    return { key: k, free: r.free, due: r.due, vac, sick, printed: printedOff(k), days: days.length, complete: days.length >= daysInMonth(k) };
  });
  const start = state.settings.offStart?.month ? state.settings.offStart : null;
  const b = offBalance(months, start);
  const byKey = new Map(months.map((m) => [m.key, m]));
  const tot = b.total;
  const head = h('div', { class: 'fdp-sum' },
    h('div', { class: `big-num ${balCls(tot)}` }, signed(tot)),
    h('small', {}, tot > 0 ? tr(`a credito: te ne devono ${tot}`, `in credit: ${tot} owed to you`, `a crédito: devem-te ${tot}`)
      : tot < 0 ? tr(`a debito: ne hai avuti ${-tot} in più`, `in debit: you had ${-tot} extra`, `a débito: tiveste ${-tot} a mais`)
      : tr('in pari', 'even', 'equilibrado')),
    h('div', { class: 'bal-legend' }, h('span', { class: 'bal-pos' }, tr('● credito', '● credit', '● crédito')), h('span', { class: 'bal-neg' }, tr('● debito', '● debit', '● débito')), h('span', { class: 'bal-zero' }, tr('● pari', '● even', '● equilibrado'))));
  // finestra: ultimi 12 mesi fino al mese più recente importato (o tutti, a richiesta)
  const addMonth = (k, n) => { const d = new Date(Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  const keys = months.map((m) => m.key);
  const last = keys.length ? (keys[keys.length - 1] > key ? keys[keys.length - 1] : key) : key;
  const showAll = !!state.settings.restBalanceAll;
  const from = showAll ? keys[0] : (() => { const f = addMonth(last, -11); return keys.find((k) => k >= f) ?? last; })();
  const hidden = keys.filter((k) => k < from).length;
  const byAll = new Map(b.all.map((r) => [r.key, r]));
  const vacCell = (m) => h('td', {}, String(m.vac), m.sick ? h('small', { class: 'muted' }, tr(`+${m.sick} mal.`, `+${m.sick} sick`, `+${m.sick} doença`)) : null);
  const rows = [];
  const startRow = () => start ? h('tr', {}, h('td', { colspan: 5 }, tr(`Saldo iniziale (prima di ${monLabel(start.month)})`, `Starting balance (before ${monLabel(start.month)})`, `Saldo inicial (antes de ${monLabel(start.month)})`)), h('td', { class: balCls(b.startCredit) }, h('b', {}, signed(b.startCredit)))) : null;
  if (start && start.month < from) rows.push(startRow());
  for (let k = from; k && k <= last; k = addMonth(k, 1)) {
    const m = byKey.get(k), r = byAll.get(k);
    if (start && k === start.month) rows.push(startRow());
    const cls = k === key ? 'cur' : '';
    if (!m) { rows.push(h('tr', { class: `${cls} off-row` }, h('td', {}, monLabel(k)), h('td', { colspan: 5, class: 'reason' }, tr('non importato', 'not imported', 'não importado')))); continue; }
    if (r.status !== 'ok') {
      const why = r.status === 'beforeStart'
        ? tr('prima del saldo iniziale', 'before the starting balance', 'antes do saldo inicial')
        : tr(`incompleto: ${m.days} giorni su ${daysInMonth(k)}`, `incomplete: ${m.days} of ${daysInMonth(k)} days`, `incompleto: ${m.days} de ${daysInMonth(k)} dias`);
      rows.push(h('tr', { class: `${cls} off-row` }, h('td', {}, monLabel(k)), vacCell(m), h('td', {}, String(m.free)), h('td', { colspan: 3, class: 'reason' }, why)));
      continue;
    }
    rows.push(h('tr', { class: cls },
      h('td', {}, monLabel(k), r.source === 'pdf' ? h('small', { class: 'muted' }, ' PDF') : null),
      vacCell(m),
      h('td', {}, String(r.free)), h('td', {}, String(r.due)),
      h('td', { class: balCls(r.credit) }, signed(r.credit)),
      h('td', { class: balCls(r.running) }, h('b', {}, signed(r.running)))));
  }
  const toggle = keys.length && (hidden || showAll) && keys.filter((k) => k < addMonth(last, -11)).length
    ? h('button', { class: 'btn secondary', style: 'margin-top:8px;width:100%', onclick: () => { state.settings.restBalanceAll = !showAll; saveSettings(); actions.refresh(); } },
      showAll ? tr('Mostra solo gli ultimi 12 mesi', 'Show only the last 12 months', 'Mostrar só os últimos 12 meses') : tr(`Mostra tutti i mesi (${hidden} più vecchi)`, `Show all months (${hidden} older)`, `Mostrar todos os meses (${hidden} mais antigos)`))
    : null;
  const table = rows.length ? h('table', { class: 'plan-table rest-table' },
    h('thead', {}, h('tr', {}, h('th', {}, tr('Mese', 'Month', 'Mês')), h('th', {}, tr('Ferie', 'Leave', 'Férias')), h('th', {}, tr('Goduti', 'Taken', 'Gozadas')), h('th', {}, tr('Spettanti', 'Due', 'Devidas')), h('th', {}, tr('Credito', 'Owed', 'Crédito')), h('th', {}, tr('Totale', 'Total', 'Total')))),
    h('tbody', {}, rows))
    : h('p', { class: 'muted' }, tr('Nessun mese importato.', 'No month imported.', 'Nenhum mês importado.'));
  const owed = b.rows.filter((r) => r.credit > 0).map((r) => h('li', {}, tr(`${monLabel(r.key)}: ${r.credit} da restituire entro fine ${monLabel(r.returnBy)}`, `${monLabel(r.key)}: ${r.credit} to be returned by end of ${monLabel(r.returnBy)}`, `${monLabel(r.key)}: ${r.credit} a devolver até ao fim de ${monLabel(r.returnBy)}`)));
  return h('div', { class: 'card' }, h('h2', {}, tr('Saldo riposi (contratto)', 'Days-off balance (contract)', 'Saldo de folgas (contrato)')),
    head, table,
    owed.length ? h('ul', { class: 'fdp-note', style: 'margin:6px 0 0 18px;padding:0' }, owed) : null,
    toggle,
    h('small', { class: 'fdp-note' }, tr(
      'Ferie: giorni di ferie del mese (“mal.” = malattia o infortunio). Spettanti: 10 al mese meno 1 ogni 3 giorni di ferie, malattia o infortunio (CQPN art. 7). “PDF” = numeri Off days / Off claim stampati da NetLine, altrimenti calcolo dell’app. I mesi in grigio non entrano nel totale. I riposi non goduti vanno restituiti entro il quadrimestre successivo o pagati (1/26 × 1,5). Il contratto non dice in modo esplicito se un mese programmato con 7–9 riposi crea credito: verifica con l’ufficio turni. Il saldo iniziale si imposta in Altro.',
      'Leave: days of leave in the month (“sick” = sickness or injury). Due: 10 per month minus 1 every 3 days of leave, sickness or injury (CQPN art. 7). “PDF” = Off days / Off claim printed by NetLine, otherwise the app’s calculation. Grey months are not counted in the total. Days off not taken must be returned within the following four-month period or paid (1/26 × 1.5). The contract does not say explicitly whether a month planned with 7–9 days off creates a credit: check with crew planning. The starting balance is set in More.',
      'Férias: dias de férias do mês (“doença” = doença ou acidente). Devidas: 10 por mês menos 1 por cada 3 dias de férias, doença ou acidente (CQPN art. 7). “PDF” = Off days / Off claim impressos pelo NetLine, caso contrário o cálculo da app. Os meses a cinzento não entram no total. As folgas não gozadas devem ser devolvidas no quadrimestre seguinte ou pagas (1/26 × 1,5). O contrato não diz explicitamente se um mês programado com 7–9 folgas cria crédito: confirma com o planeamento. O saldo inicial define-se em Mais.')));
}

export function renderStats(view) {
  const key = state.month;
  const days = monthDays(key);
  const s = monthSummary(days);
  const today = todayIso();
  const monthEnd = `${key}-${String(daysInMonth(key)).padStart(2, '0')}`;
  const inMonth = today.startsWith(key);
  const mode = state.settings.statsUntil === 'auto' ? (inMonth ? 'today' : 'end') : state.settings.statsUntil;
  const refDate = mode === 'today' && inMonth ? today : monthEnd;
  const parts = [];

  const ftl = state.ftl;
  if (ftl) {
    const mine = ftl.issues.filter((i) => i.date.startsWith(key) && i.severity !== 'info');
    const bad = mine.filter((i) => i.severity === 'bad').length;
    const free = ftl.freeByMonth[key];
    const peak = (k, label) => {
      const c = ftl.cumulative[k];
      return h('div', { class: 'limit-row' }, h('div', { class: 'row spread' }, h('span', { class: 'limit-label' }, label), h('span', { class: 'limit-value' }, h('b', { class: c.min > c.limit ? 'bad' : '' }, hmm(c.min)), h('span', { class: 'muted' }, ` / ${hmm(c.limit)}`))), meter(c.min, c.limit));
    };
    parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Controllo FTL (OMA-A cap. 7)', 'FTL check (OM-A ch. 7)', 'Verificação FTL (OM-A cap. 7)')),
      ftlSummary(mine, view),
      free ? h('div', { class: 'cmp' }, h('span', {}, tr('Giorni liberi (minimo 7 al mese)', 'Days off (minimum 7 per month)', 'Dias de folga (mínimo 7 por mês)')), h('b', { class: free.free >= 7 ? 'ok' : 'bad' }, `${free.free}`)) : null,
      (() => {
        const rest = contractualRest(days, absenceCount(key, days));
        const year = Number(key.slice(0, 4));
        const annual = annualSummary([...state.data.days.values()], year);
        const dutyYear = ftl.cumulative.annual?.[year]?.dutyMin;
        return [
          h('div', { class: 'cmp' },
            h('span', {}, tr(`Riposi contrattuali (spettanti ${rest.due}, minimo ${rest.min})`, `Contractual days off (${rest.due} due, minimum ${rest.min})`, `Folgas contratuais (${rest.due} devidas, mínimo ${rest.min})`),
              rest.absorbed ? h('small', { class: 'muted', style: 'display:block;font-size:12px' }, tr(`10 meno ${rest.absorbed} assorbiti dalle assenze`, `10 minus ${rest.absorbed} absorbed by absences`, `10 menos ${rest.absorbed} absorvidas por ausências`)) : null),
            h('b', { class: rest.belowMin ? 'bad' : rest.short ? '' : 'ok' }, `${rest.free}`)),
          h('div', { class: 'stats-subhead' }, tr(`Limiti annuali ${annual.year}`, `Annual limits ${annual.year}`, `Limites anuais ${annual.year}`)),
          limitRow(tr('FT nell’anno', 'FT this year', 'FT este ano'), annual.ft, LIMITS.ftYear),
          limitRow(tr('FT in 12 mesi', 'FT in 12 months', 'FT em 12 meses'), annual.ft12m, LIMITS.ft12m),
          dutyYear != null ? limitRow(tr('Duty nell’anno', 'Duty this year', 'Serviço este ano'), dutyYear, LIMITS.dutyYear) : null,
          countRow(tr('Giorni liberi nell’anno', 'Days off this year', 'Dias de folga este ano'), annual.freeDays, LIMITS.freeDaysYear),
          annual.complete ? null : h('p', { class: 'muted', style: 'font-size:12px;margin-top:4px' }, tr('Dati parziali: mancano mesi nei PDF importati, quindi i totali annuali sono incompleti.', 'Partial data: some months are missing from the imported PDFs, so the annual totals are incomplete.', 'Dados parciais: faltam alguns meses nos PDF importados, por isso os totais anuais estão incompletos.')),
        ];
      })(),
      h('div', { style: 'margin-top:10px' }, peak('duty7', tr('Duty 7 giorni (picco)', 'Duty 7 days (peak)', 'Serviço 7 dias (pico)')), peak('duty14', tr('Duty 14 giorni (picco)', 'Duty 14 days (peak)', 'Serviço 14 dias (pico)')), peak('duty28', tr('Duty 28 giorni (picco)', 'Duty 28 days (peak)', 'Serviço 28 dias (pico)'))),
      h('p', { class: 'muted', style: 'font-size:12px;margin-top:8px' }, tr('Il duty è dal check-in al check-out (stand-by non aeroportuale al 25%, aeroportuale al 100%, reserve esclusa). Il controllo copre i PDF importati e non sostituisce il manuale.', 'Duty runs from check-in to check-out (other standby at 25%, airport standby at 100%, reserve excluded). The check covers the imported PDFs and does not replace the manual.', 'O serviço vai do check-in ao check-out (outro stand-by a 25%, stand-by de aeroporto a 100%, reserve excluída). A verificação cobre os PDF importados e não substitui o manual.'))));
  }
  parts.push(h('div', { class: 'card' }, h('h2', {}, `${tr('Mese', 'Month', 'Mês')} · ${fmtMonth(key)}`),
    h('div', { class: 'row spread' },
      h('div', {}, h('div', { class: 'big-num' }, mmToHm(s.ft)), h('small', {}, 'Flight time (FT)')),
      h('div', { style: 'text-align:right' }, h('div', { class: 'big-num' }, mmToHm(s.dt)), h('small', {}, 'Duty time (DT)'))),
    h('div', { style: 'margin-top:12px' },
      [[tr('Giorni di volo', 'Flight days', 'Dias de voo'), s.flightDays], [tr('Settori', 'Sectors', 'Setores'), s.sectors], [tr('Notti in hotel', 'Hotel nights', 'Noites de hotel'), s.nights], [tr('Trasferimenti', 'Positioning', 'Posicionamento'), s.transportDays], ['Stand-by', s.standbyDays], ['Reserve', s.reserveDays], [tr('Simulatore', 'Simulator', 'Simulador'), `${s.simDays}${s.simFt ? ` (${mmToHm(s.simFt)} SIM FT)` : ''}`], [tr('Attività a terra', 'Ground duty', 'Serviço em terra'), s.groundDays], [tr('Visite mediche', 'Medical checks', 'Exames médicos'), s.medicalDays], [tr('Riposi', 'Days off', 'Dias de folga'), s.offDays], [tr('Ferie', 'Leave', 'Férias'), s.vacDays], [tr('Giorni X', 'X days', 'Dias X'), s.restDays]]
        .filter(([, v]) => v !== 0 && v !== '0')
        .map(([l, v]) => h('div', { class: 'cmp' }, h('span', {}, l), h('b', {}, v))))));

  if (state.settings.contract50 !== false) parts.push(contractCard(key, days, today, view));

  parts.push(restBalanceCard(key));

  // confronto con i totali stampati nei PDF che coprono questo mese
  const imports = state.imports.filter((i) => i.roster.meta.periodStart?.startsWith(key) || i.roster.meta.periodEnd?.startsWith(key)).sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  if (imports.length) {
    const cards = imports.slice(0, 2).map((imp) => {
      const c = checkTotals(imp.roster);
      const line = (label, comp, printed, ok) => h('div', { class: 'cmp' }, h('span', {}, label), h('span', {}, `${tr('calcolato', 'computed', 'calculado')} ${comp} · PDF ${printed ?? '—'} `, ok == null ? '' : ok ? h('span', { class: 'ok' }, '✓') : h('span', { class: 'bad' }, '≠')));
      return h('div', { style: 'margin-top:6px' },
        h('small', { class: 'muted' }, `${tr('PDF stampato', 'PDF printed', 'PDF impresso')} ${imp.roster.meta.printedAt?.replace('T', ' ') ?? ''} · ${fmtDayShort(imp.roster.meta.periodStart)}–${fmtDayShort(imp.roster.meta.periodEnd)}`),
        line('FT', c.computed.ft, c.printed.ft, c.ftOk), line('DT', c.computed.dt, c.printed.dt, c.dtOk), line(tr('Giorni Off', 'Days off', 'Dias de folga'), c.computed.offDays, c.printed.offDays, c.offOk));
    });
    parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Confronto con i totali del PDF', 'Comparison with PDF totals', 'Comparação com os totais do PDF')), cards));
  }

  // finestre mobili
  const seg = h('div', { class: 'seg' },
    [['today', tr('Fino a oggi', 'Up to today', 'Até hoje')], ['end', tr('Fine mese', 'End of month', 'Fim do mês')]].map(([v, l]) => h('button', { 'aria-pressed': String(mode === v), onclick: () => { state.settings.statsUntil = v; saveSettings(); renderStats(view); } }, l)));
  const r7 = rolling(state.data.days, refDate, 7);
  const r14 = rolling(state.data.days, refDate, 14);
  const r28 = rolling(state.data.days, refDate, 28);
  parts.push(h('div', { class: 'card' }, h('h2', {}, tr(`Periodi mobili al ${fmtDayShort(refDate)}`, `Rolling periods to ${fmtDayShort(refDate)}`, `Períodos móveis até ${fmtDayShort(refDate)}`)), seg,
    limitRow(tr('FT ultimi 28 giorni', 'FT last 28 days', 'FT últimos 28 dias'), r28.ft, LIMITS.ft28), limitRow(tr('DT ultimi 7 giorni', 'DT last 7 days', 'DT últimos 7 dias'), r7.dt, LIMITS.dt7), limitRow(tr('DT ultimi 14 giorni', 'DT last 14 days', 'DT últimos 14 dias'), r14.dt, LIMITS.dt14), limitRow(tr('DT ultimi 28 giorni', 'DT last 28 days', 'DT últimos 28 dias'), r28.dt, LIMITS.dt28),
    h('p', { class: 'muted', style: 'font-size:12px;margin-top:8px' }, tr('Limiti indicativi EASA ORO.FTL.210. Contano solo i giorni presenti nei PDF importati: se mancano mesi precedenti il valore è sottostimato.', 'Indicative EASA ORO.FTL.210 limits. Only days in the imported PDFs count: if earlier months are missing the value is underestimated.', 'Limites indicativos EASA ORO.FTL.210. Só contam os dias dos PDF importados: se faltarem meses anteriores o valor fica subestimado.'))));

  // andamento mesi
  const keys = monthKeys();
  if (keys.length > 1) {
    const vals = keys.map((k) => ({ k, ft: monthSummary(monthDays(k)).ft }));
    const max = Math.max(...vals.map((v) => v.ft), 1);
    parts.push(h('div', { class: 'card' }, h('h2', {}, tr('FT per mese', 'FT per month', 'FT por mês')), h('div', { class: 'bars' }, vals.slice(-12).map((v) => h('div', {}, h('b', {}, mmToHm(v.ft)), h('i', { style: `height:${(v.ft / max) * 80}%` }), h('span', {}, fmtMonth(v.k).slice(0, 3)))))));
  }
  view.replaceChildren(...parts);
}
