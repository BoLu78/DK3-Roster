// Statistiche FT / DT e confronto con i totali stampati nel PDF.
import { h, fmtMonth, mmToHm, todayIso, fmtDayShort, daysInMonth } from './util.js';
import { state, saveSettings, monthDays, monthKeys, guaranteedMin } from './state.js';
import { monthSummary, rolling, LIMITS, annualSummary, contractualRest } from '../src/stats.js';
import { isSickDay, isInjuryDay, isVacationDay } from '../src/contract.js';
import { checkTotals } from '../src/parser.js';
import { fmtHM as hmm } from '../src/ftl.js';
import { actions } from './state.js';
import { tr } from '../src/i18n.js';
import { contractMonth } from '../src/contract.js';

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
function contractChart(key, days, targetMin, today, perDate) {
  const n = daysInMonth(key);
  const perDay = new Array(n + 1).fill(0);
  for (const d of days) perDay[Number(d.date.slice(8, 10))] += perDate[d.date] ?? 0;
  const cum = [0];
  for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + perDay[i]);
  const W = 340, H = 180, L = 34, R = 8, T = 14, B = 22;
  const maxH = Math.max(10, Math.ceil((Math.max(cum[n], targetMin) * 1.12) / 600) * 10); // ore, a decine
  const x = (day) => L + ((W - L - R) * day) / n;
  const y = (min) => T + (H - T - B) * (1 - min / (maxH * 60));
  // gradini: le ore di un giorno si aggiungono durante quel giorno
  let path = `M${x(0)},${y(0)}`;
  for (let i = 1; i <= n; i++) path += ` L${x(i - 1)},${y(cum[i - 1])} L${x(i)},${y(cum[i])}`;
  const area = `${path} L${x(n)},${y(0)} Z`;
  const ty = y(targetMin);
  const cross = cum.findIndex((v, i) => i > 0 && v > targetMin && targetMin > 0);
  const todayDay = today.startsWith(key) ? Number(today.slice(8, 10)) : null;
  const grid = [];
  for (let hh = 0; hh <= maxH; hh += maxH > 60 ? 20 : 10) grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(hh * 60)}" y2="${y(hh * 60)}" stroke="var(--sep)" stroke-width="1"/><text x="${L - 5}" y="${y(hh * 60) + 4}" text-anchor="end" font-size="10" fill="var(--muted)">${hh}h</text>`);
  const xl = [1, 10, 20, n].map((d) => `<text x="${x(d - 0.5)}" y="${H - 6}" text-anchor="middle" font-size="10" fill="var(--muted)">${d}</text>`).join('');
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${tr('Ore accumulate nel mese rispetto alla soglia', 'Hours accumulated in the month against the threshold')}">
    <defs>
      <clipPath id="c50-below"><rect x="0" y="${ty}" width="${W}" height="${H}"/></clipPath>
      <clipPath id="c50-above"><rect x="0" y="0" width="${W}" height="${ty}"/></clipPath>
    </defs>
    ${grid.join('')}
    <path d="${area}" fill="var(--accent)" fill-opacity=".18" clip-path="url(#c50-below)"/>
    <path d="${area}" fill="var(--ok)" fill-opacity=".28" clip-path="url(#c50-above)"/>
    <path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2" clip-path="url(#c50-below)"/>
    <path d="${path}" fill="none" stroke="var(--ok)" stroke-width="2.5" clip-path="url(#c50-above)"/>
    <line x1="${L}" x2="${W - R}" y1="${ty}" y2="${ty}" stroke="var(--danger)" stroke-width="1.5" stroke-dasharray="5 4"/>
    <text x="${L + 4}" y="${ty - 5}" font-size="10" font-weight="600" fill="var(--danger)">${tr('soglia', 'threshold')} ${mmToHm(targetMin)}</text>
    ${todayDay ? `<line x1="${x(todayDay)}" x2="${x(todayDay)}" y1="${T}" y2="${H - B}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 3"/><text x="${x(todayDay)}" y="${T - 3}" text-anchor="middle" font-size="10" fill="var(--muted)">${tr('oggi', 'today')}</text>` : ''}
    ${cross > 0 ? `<circle cx="${x(cross)}" cy="${y(cum[cross])}" r="3.5" fill="var(--ok)"/>` : ''}
    <text x="${W - R}" y="${Math.max(T + 10, y(cum[n]) - 6)}" text-anchor="end" font-size="11" font-weight="700" fill="${cum[n] > targetMin ? 'var(--ok)' : 'var(--accent)'}">${mmToHm(cum[n])}</text>
    ${xl}
  </svg>`;
  const box = h('div', { style: 'margin:6px 0 2px' });
  box.innerHTML = svg;
  const note = cross > 0 ? tr(`Soglia superata il ${fmtDayShort(`${key}-${String(cross).padStart(2, '0')}`)}`, `Threshold passed on ${fmtDayShort(`${key}-${String(cross).padStart(2, '0')}`)}`) : null;
  return [box, note ? h('div', { class: 'muted', style: 'font-size:13px;text-align:center' }, note) : null];
}

// Minimo garantito (50 ore di default, scelto in Altro): quanto manca, o quante ore sono oltre la soglia
function contractCard(key, days, today, view) {
  const sick = state.settings.sickDays ?? {};
  const c = contractMonth(days, { extraSick: sick[key] ?? 0, todayIso: today.startsWith(key) ? today : null, base: state.data.pilot?.base ?? 'MXP', baseMin: guaranteedMin() });
  const H = c.baseMin / 60;
  const over = c.diffMin > 0;
  const setSick = (n) => {
    state.settings.sickDays = { ...sick, [key]: Math.max(0, n) };
    if (!state.settings.sickDays[key]) delete state.settings.sickDays[key];
    saveSettings();
    renderStats(view);
  };
  const absentTxt = [c.vacation ? tr(`${c.vacation} gg ferie`, `${c.vacation} d leave`) : null, c.sickPdf + c.extraSick ? tr(`${c.sickPdf + c.extraSick} gg malattia`, `${c.sickPdf + c.extraSick} d sick`) : null].filter(Boolean).join(' + ');
  return h('div', { class: 'card' }, h('h2', {}, tr(`Minimo garantito ${H} ore`, `Guaranteed minimum ${H} hours`)),
    state.settings.role === 'cabin' ? h('p', { class: 'muted', style: 'font-size:12px' }, tr('Dettagli del contratto cabina (ferie/malattia, DH, giro macchina) da confermare.', 'Cabin contract details (leave/sickness, DH, return ferries) still need confirmation.')) : null,
    h('div', { class: 'row spread' },
      h('div', {}, h('div', { class: 'big-num', style: over ? 'color:var(--ok)' : '' }, over ? `+${mmToHm(c.diffMin)}` : mmToHm(-c.diffMin)),
        h('small', {}, over ? tr('ore oltre la soglia (pagate a parte)', 'hours over the threshold (paid extra)') : c.diffMin === 0 ? tr('esattamente sulla soglia', 'exactly on the threshold') : tr('mancano per arrivare alla soglia', 'left to reach the threshold'))),
      h('div', { style: 'text-align:right' }, h('div', { class: 'big-num' }, mmToHm(c.targetMin)), h('small', {}, tr('soglia del mese', 'month threshold')))),
    contractChart(key, days, c.targetMin, today, c.perDay),
    h('div', { style: 'margin:10px 0' }, h('div', { class: 'row spread' }, h('span', {}, tr('Ore che contano nel mese', 'Hours that count this month'), h('small', { class: 'muted', style: 'display:block;font-size:12px' }, [`${tr('volo', 'flight')} ${mmToHm(c.flightMin)}`, c.simMin ? `${tr('simulatore', 'simulator')} ${mmToHm(c.simMin)}` : null, c.giroMin ? `${tr('giri macchina', 'return ferries')} ${mmToHm(c.giroMin)}` : null].filter(Boolean).join(' + '))), h('span', {}, h('b', {}, mmToHm(c.ftMin)), h('span', { class: 'muted' }, ` / ${mmToHm(c.targetMin)}`)))),
    c.doneMin != null ? h('div', { class: 'cmp' }, h('span', {}, tr('Già volate fino a oggi', 'Already flown up to today')), h('b', {}, mmToHm(c.doneMin))) : null,
    c.giro.length ? h('div', { class: 'cmp' }, h('span', {}, tr(`Giri macchina (${c.giro.length}) · contano come volate`, `Return ferries (${c.giro.length}) · count as flown`)), h('b', {}, mmToHm(c.giroMin))) : null,
    c.reinforced?.length ? h('div', { class: 'cmp' }, h('span', {}, tr(`DH reinforced (${c.reinforced.length}) · tariffa piena, fuori soglia`, `Reinforced DH (${c.reinforced.length}) · full rate, outside threshold`)), h('b', {}, mmToHm(c.reinforcedMin))) : null,
    c.injuryPdf ? h('div', { class: 'cmp' }, h('span', {}, tr('Giorni infortunio nel PDF (soglia non ridotta)', 'Injury days in the PDF (threshold not reduced)')), h('b', {}, String(c.injuryPdf))) : null,
    c.positioning.length ? h('div', { class: 'cmp' }, h('span', {}, tr(`Posizionamenti DH (${c.positioning.length}) · fuori soglia`, `DH positioning (${c.positioning.length}) · outside threshold`)), h('span', {}, h('b', {}, mmToHm(c.posMin)), h('span', { class: 'muted' }, tr(` → valgono ${mmExact(c.posPaidMin)}`, ` → worth ${mmExact(c.posPaidMin)}`)))) : null,
    h('div', { class: 'cmp' }, h('span', {}, tr('Ferie e malattia nel mese', 'Leave and sick days this month')), h('b', {}, absentTxt || '0')),
    h('div', { class: 'cmp' }, h('span', {}, tr('Soglia del mese', 'Month threshold')), h('b', {}, c.absent ? `${mmToHm(c.baseMin)} − ${c.absent} × ${mmToHm(c.perDayMin)} = ${mmToHm(c.targetMin)}` : mmToHm(c.baseMin))),
    c.medical ? h('div', { class: 'cmp' }, h('span', {}, tr(`Visite mediche (${c.medical}) · non riducono la soglia`, `Medical checks (${c.medical}) · do not reduce the threshold`)), h('b', {}, '0:00')) : null,
    h('div', { class: 'cmp' }, h('span', {}, tr('Malattia non presente nel PDF', 'Sick days not in the PDF')),
      h('span', { class: 'stepper' }, h('button', { class: 'btn secondary small', disabled: !c.extraSick, onclick: () => setSick(c.extraSick - 1) }, '−'), h('b', { style: 'margin:0 10px' }, String(c.extraSick)), h('button', { class: 'btn secondary small', onclick: () => setSick(c.extraSick + 1) }, '+'))),
    h('p', { class: 'muted', style: 'font-size:12px;margin-top:8px' }, tr(`Come da contratto: ore di volo schedulate, simulatore compreso. I giri macchina (DH Neos dall’aeroporto di arrivo alla base) contano come ore volate; gli altri DH valgono al 50%, sono pagati a parte e non contano per la soglia; i trasferimenti a terra non contano. La soglia di ${H} h scende di ${mmToHm(c.perDayMin)} (1/30) per ogni giorno di ferie o malattia del mese. I DH reinforced sono a tariffa piena; il contratto non chiarisce se contano per la soglia, quindi qui restano fuori. Il giro macchina è riconosciuto dai dati del PDF senza matricola aeromobile: verifica i casi dubbi.`, `As per contract: scheduled flight hours, simulator included. Return ferries (Neos DH from the arrival airport to base) count as flown hours; other DH count at 50%, are paid separately and do not count for the threshold; ground transfers do not count. The ${H} h threshold drops by ${mmToHm(c.perDayMin)} (1/30) for each day of leave or sickness in the month. Reinforced DH are at full rate; the contract does not say whether they count for the threshold, so they stay out here. Return ferries are recognised from PDF data without the aircraft registration: check doubtful cases.`)));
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
  if (bad.length) head.push(h('b', { class: 'bad' }, tr(`${bad.length} da correggere`, `${bad.length} to fix`)));
  if (warn.length) head.push(h('b', { style: 'color:var(--warn)' }, `${bad.length ? ' · ' : ''}${tr(`${warn.length} da osservare`, `${warn.length} to watch`)}`));
  if (!mine.length) head.push(h('b', { class: 'ok' }, tr('Nessun problema trovato', 'No issues found')));
  return [
    h('div', { class: 'row spread', style: 'margin-bottom:6px;align-items:baseline' },
      h('div', {}, ...head, h('span', { class: 'muted' }, tr(' in questo mese', ' this month'))),
      warn.length ? h('button', { class: 'linkbtn', onclick: toggle }, hidden ? tr('Mostra', 'Show') : tr('Nascondi', 'Hide')) : null),
    bad.map(row),
    hidden ? null : warn.map(row),
  ];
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
    parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Controllo FTL (OMA-A cap. 7)', 'FTL check (OM-A ch. 7)')),
      ftlSummary(mine, view),
      free ? h('div', { class: 'cmp' }, h('span', {}, tr('Giorni liberi (minimo 7 al mese)', 'Days off (minimum 7 per month)')), h('b', { class: free.free >= 7 ? 'ok' : 'bad' }, `${free.free}`)) : null,
      (() => {
        const absences = days.filter((d) => isVacationDay(d) || isSickDay(d) || isInjuryDay(d)).length;
        const rest = contractualRest(days, absences);
        const year = Number(key.slice(0, 4));
        const annual = annualSummary([...state.data.days.values()], year);
        const dutyYear = ftl.cumulative.annual?.[year]?.dutyMin;
        return [
          h('div', { class: 'cmp' },
            h('span', {}, tr(`Riposi contrattuali (spettanti ${rest.due}, minimo 7)`, `Contractual days off (${rest.due} due, minimum 7)`),
              rest.absorbed ? h('small', { class: 'muted', style: 'display:block;font-size:12px' }, tr(`10 meno ${rest.absorbed} assorbiti dalle assenze`, `10 minus ${rest.absorbed} absorbed by absences`)) : null),
            h('b', { class: rest.belowMin ? 'bad' : rest.short ? '' : 'ok' }, `${rest.free}`)),
          h('div', { class: 'stats-subhead' }, tr(`Limiti annuali ${annual.year}`, `Annual limits ${annual.year}`)),
          limitRow(tr('FT nell’anno', 'FT this year'), annual.ft, LIMITS.ftYear),
          limitRow(tr('FT in 12 mesi', 'FT in 12 months'), annual.ft12m, LIMITS.ft12m),
          dutyYear != null ? limitRow(tr('Duty nell’anno', 'Duty this year'), dutyYear, LIMITS.dutyYear) : null,
          countRow(tr('Giorni liberi nell’anno', 'Days off this year'), annual.freeDays, LIMITS.freeDaysYear),
          annual.complete ? null : h('p', { class: 'muted', style: 'font-size:12px;margin-top:4px' }, tr('Dati parziali: mancano mesi nei PDF importati, quindi i totali annuali sono incompleti.', 'Partial data: some months are missing from the imported PDFs, so the annual totals are incomplete.')),
        ];
      })(),
      h('div', { style: 'margin-top:10px' }, peak('duty7', tr('Duty 7 giorni (picco)', 'Duty 7 days (peak)')), peak('duty14', tr('Duty 14 giorni (picco)', 'Duty 14 days (peak)')), peak('duty28', tr('Duty 28 giorni (picco)', 'Duty 28 days (peak)'))),
      h('p', { class: 'muted', style: 'font-size:12px;margin-top:8px' }, tr('Il duty è dal check-in al check-out (stand-by non aeroportuale al 25%, aeroportuale al 100%, reserve esclusa). Il controllo copre i PDF importati e non sostituisce il manuale.', 'Duty runs from check-in to check-out (other standby at 25%, airport standby at 100%, reserve excluded). The check covers the imported PDFs and does not replace the manual.'))));
  }
  parts.push(h('div', { class: 'card' }, h('h2', {}, `${tr('Mese', 'Month')} · ${fmtMonth(key)}`),
    h('div', { class: 'row spread' },
      h('div', {}, h('div', { class: 'big-num' }, mmToHm(s.ft)), h('small', {}, 'Flight time (FT)')),
      h('div', { style: 'text-align:right' }, h('div', { class: 'big-num' }, mmToHm(s.dt)), h('small', {}, 'Duty time (DT)'))),
    h('div', { style: 'margin-top:12px' },
      [[tr('Giorni di volo', 'Flight days'), s.flightDays], [tr('Settori', 'Sectors'), s.sectors], [tr('Notti in hotel', 'Hotel nights'), s.nights], [tr('Trasferimenti', 'Positioning'), s.transportDays], ['Stand-by', s.standbyDays], ['Reserve', s.reserveDays], [tr('Simulatore', 'Simulator'), `${s.simDays}${s.simFt ? ` (${mmToHm(s.simFt)} SIM FT)` : ''}`], [tr('Attività a terra', 'Ground duty'), s.groundDays], [tr('Visite mediche', 'Medical checks'), s.medicalDays], [tr('Riposi', 'Days off'), s.offDays], [tr('Ferie', 'Leave'), s.vacDays], [tr('Giorni X', 'X days'), s.restDays]]
        .filter(([, v]) => v !== 0 && v !== '0')
        .map(([l, v]) => h('div', { class: 'cmp' }, h('span', {}, l), h('b', {}, v))))));

  if (state.settings.contract50 !== false) parts.push(contractCard(key, days, today, view));

  // confronto con i totali stampati nei PDF che coprono questo mese
  const imports = state.imports.filter((i) => i.roster.meta.periodStart?.startsWith(key) || i.roster.meta.periodEnd?.startsWith(key)).sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  if (imports.length) {
    const cards = imports.slice(0, 2).map((imp) => {
      const c = checkTotals(imp.roster);
      const line = (label, comp, printed, ok) => h('div', { class: 'cmp' }, h('span', {}, label), h('span', {}, `${tr('calcolato', 'computed')} ${comp} · PDF ${printed ?? '—'} `, ok == null ? '' : ok ? h('span', { class: 'ok' }, '✓') : h('span', { class: 'bad' }, '≠')));
      return h('div', { style: 'margin-top:6px' },
        h('small', { class: 'muted' }, `${tr('PDF stampato', 'PDF printed')} ${imp.roster.meta.printedAt?.replace('T', ' ') ?? ''} · ${fmtDayShort(imp.roster.meta.periodStart)}–${fmtDayShort(imp.roster.meta.periodEnd)}`),
        line('FT', c.computed.ft, c.printed.ft, c.ftOk), line('DT', c.computed.dt, c.printed.dt, c.dtOk), line(tr('Giorni Off', 'Days off'), c.computed.offDays, c.printed.offDays, c.offOk));
    });
    parts.push(h('div', { class: 'card' }, h('h2', {}, tr('Confronto con i totali del PDF', 'Comparison with PDF totals')), cards));
  }

  // finestre mobili
  const seg = h('div', { class: 'seg' },
    [['today', tr('Fino a oggi', 'Up to today')], ['end', tr('Fine mese', 'End of month')]].map(([v, l]) => h('button', { 'aria-pressed': String(mode === v), onclick: () => { state.settings.statsUntil = v; saveSettings(); renderStats(view); } }, l)));
  const r7 = rolling(state.data.days, refDate, 7);
  const r14 = rolling(state.data.days, refDate, 14);
  const r28 = rolling(state.data.days, refDate, 28);
  parts.push(h('div', { class: 'card' }, h('h2', {}, tr(`Periodi mobili al ${fmtDayShort(refDate)}`, `Rolling periods to ${fmtDayShort(refDate)}`)), seg,
    limitRow(tr('FT ultimi 28 giorni', 'FT last 28 days'), r28.ft, LIMITS.ft28), limitRow(tr('DT ultimi 7 giorni', 'DT last 7 days'), r7.dt, LIMITS.dt7), limitRow(tr('DT ultimi 14 giorni', 'DT last 14 days'), r14.dt, LIMITS.dt14), limitRow(tr('DT ultimi 28 giorni', 'DT last 28 days'), r28.dt, LIMITS.dt28),
    h('p', { class: 'muted', style: 'font-size:12px;margin-top:8px' }, tr('Limiti indicativi EASA ORO.FTL.210. Contano solo i giorni presenti nei PDF importati: se mancano mesi precedenti il valore è sottostimato.', 'Indicative EASA ORO.FTL.210 limits. Only days in the imported PDFs count: if earlier months are missing the value is underestimated.'))));

  // andamento mesi
  const keys = monthKeys();
  if (keys.length > 1) {
    const vals = keys.map((k) => ({ k, ft: monthSummary(monthDays(k)).ft }));
    const max = Math.max(...vals.map((v) => v.ft), 1);
    parts.push(h('div', { class: 'card' }, h('h2', {}, tr('FT per mese', 'FT per month')), h('div', { class: 'bars' }, vals.slice(-12).map((v) => h('div', {}, h('b', {}, mmToHm(v.ft)), h('i', { style: `height:${(v.ft / max) * 80}%` }), h('span', {}, fmtMonth(v.k).slice(0, 3)))))));
  }
  view.replaceChildren(...parts);
}
