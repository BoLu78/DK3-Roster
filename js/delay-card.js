// Riquadro "Delayed reporting": l'utente scrive quando l'hanno avvisato e il nuovo check-in,
// l'app dice da quando parte l'FDP ed entro che ora bisogna finire (OMA 7.2.2, regole in src/delayed.js).
import { h, dowName } from './util.js';
import { state, actions, saveSettings } from './state.js';
import { fmtHM } from '../src/ftl.js';
import { evaluateDelay, findDelay, guessDay, NOTICE_MIN } from '../src/delayed.js';
import { fmtUtc, localTime, utcOffsetHours } from '../src/timeline.js';
import { timezoneFor } from '../src/tz.js';
import { tr } from '../src/i18n.js';

const DAY = 86400000;
const HOUR = 3600000;
const drafts = new Map(); // orari ancora incompleti, per servizio

// "1500", "930", "15:00", "15.00" -> "15:00"; vuoto -> null; non valido -> undefined
export function parseHhmm(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  const m = /^(\d{1,2})[:.,h ]?(\d{2})$/.exec(t);
  if (!m) return undefined;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh > 23 || mm > 59) return undefined;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const dayLabel = (iso) => `${dowName(iso)} ${Number(iso.slice(8))}`;

export const delayOf = (d) => {
  const e = findDelay(state.settings.ftlDelay, d.startMs)?.entry;
  return e && !e.off ? e : null;
};

// Il ritardo cambia il calcolo del turno? (avviso dopo il check-in o roster change: no, resta il riquadro FDP normale)
export function delayActive(d, entry) {
  const r = entry && evaluateDelay(d, entry);
  return !!r && !r.error && r.kind !== 'after' && r.kind !== 'roster';
}

// Il servizio come diventa con il ritardo: stessa forma di quello del turno, così la scheda FDP
// mostra gli stessi limiti (off-block, decollo, block-in, Cpt Discretion) già ricalcolati.
export function delayedDuty(d, entry) {
  const r = evaluateDelay(d, entry);
  if (!r || r.error || r.kind === 'after' || r.kind === 'roster' || r.maxMin == null) return null;
  const L = d.limits ?? {};
  const discExtra = L.discretion != null && L.used != null ? L.discretion - L.used : null;
  const discretion = r.limits?.discretion ?? (discExtra != null ? r.maxMin + discExtra : null);
  return {
    ...d,
    status: 'delayed',
    limits: { ...L, used: r.maxMin, discretion },
    // quale tabella dà il massimo con il ritardo (base, Extension, riposo in volo)
    limitKind: r.limits && r.maxMin === r.limits.ext && r.limits.ext !== r.limits.basic ? 'ext'
      : r.limits && r.maxMin === r.limits.inflight && r.limits.inflight !== r.limits.basic ? 'inflight' : 'basic',
    fdp: { ...d.fdp, startMs: r.fdpStartMs, endMs: r.blockInMs, min: r.fdpMin, firstDepMs: d.fdp.firstDepMs == null ? null : d.fdp.firstDepMs + (r.shiftMs ?? 0) },
    delay: r,
    planned: null,
  };
}

export function delayCard(d, day) {
  const airports = state.data.airports;
  const apt = timezoneFor(d.ciApt, airports) ? d.ciApt : state.data.pilot?.base ?? 'MXP';
  const found = findDelay(state.settings.ftlDelay, d.startMs);
  const key = found?.key ?? d.key;
  const entry = { ...(found?.entry ?? drafts.get(key) ?? { origMs: d.fdp.startMs }) };

  const local = (ms, where = apt) => localTime(ms, where, airports, null) ?? { time: fmtUtc(ms), localDate: new Date(ms).toISOString().slice(0, 10) };
  const localToMs = (iso, hhmm) => {
    const utc = Date.parse(`${iso}T${hhmm}:00Z`);
    const first = utc - (utcOffsetHours(utc, apt, airports) ?? 0) * HOUR;
    return utc - (utcOffsetHours(first, apt, airports) ?? 0) * HOUR; // secondo giro: giusto anche nei giorni del cambio d'ora
  };
  const store = (e) => {
    state.settings.ftlDelay ??= {};
    delete state.settings.ftlDelay[key];
    drafts.delete(key);
    if (e) {
      if (e.noticeMs != null && e.newMs != null) state.settings.ftlDelay[key] = { ...e, depMs: e.depMs ?? d.fdp.firstDepMs };
      else drafts.set(key, e);
    }
    saveSettings();
    const body = document.querySelector('#sheet .body');
    const top = body?.scrollTop ?? 0;
    actions.ftlChanged(day.date);
    const next = document.querySelector('#sheet .body');
    if (next) next.scrollTop = top; // si resta sul riquadro, senza tornare in cima
  };

  // una riga: etichetta, giorno, ora (locale del check-in)
  const field = (label, name, refMs, mode) => {
    const ms = entry[name];
    const cur = ms != null ? local(ms) : null;
    const refIso = local(refMs).localDate;
    const days = [-2, -1, 0, 1, 2].map((n) => addDays(refIso, n));
    if (cur && !days.includes(cur.localDate)) days.push(cur.localDate);
    // campo di testo e non <input type="time">: quello segue l'impostazione del telefono e può mostrare AM/PM;
    // qui l'ora è sempre a 24 ore (si scrive 1500, 15:00 o 15.00)
    const time = h('input', { type: 'text', inputmode: 'numeric', maxlength: 5, placeholder: 'hh:mm', autocomplete: 'off', value: cur?.time ?? '', 'aria-label': label, class: 'delay-time' });
    const sel = h('select', { 'aria-label': `${label}: ${tr('giorno', 'day', 'dia')}` }, days.sort().map((iso) => h('option', { value: iso, selected: iso === (cur?.localDate ?? refIso) }, dayLabel(iso))));
    // un tocco sull'ora la seleziona tutta: si scrive subito quella nuova
    const selectAll = () => setTimeout(() => time.select(), 0);
    time.addEventListener('focus', selectAll);
    time.addEventListener('click', selectAll);
    time.addEventListener('change', () => {
      const v = parseHhmm(time.value);
      if (v === undefined) {
        time.classList.add('bad');
        return;
      }
      time.value = v ?? '';
      const iso = !v ? null : mode === 'orig' ? sel.value : guessDay(days, v, refMs, mode, localToMs);
      store({ ...entry, [name]: v ? localToMs(iso, v) : null });
    });
    sel.addEventListener('change', () => parseHhmm(time.value) && store({ ...entry, [name]: localToMs(sel.value, parseHhmm(time.value)) }));
    return h('div', { class: 'delay-field' }, h('span', {}, label), sel, time);
  };

  const fixedRow = (label, ms) => {
    const t = local(ms);
    return h('div', { class: 'delay-field fixed' }, h('span', {}, label), h('b', {}, `${dayLabel(t.localDate)} · ${t.time}`), h('span', { class: 'lock', 'aria-label': tr('dal turno', 'from roster', 'da escala') }, '🔒'));
  };
  const r = evaluateDelay(d, entry);
  const showSecond = entry.second || entry.notice2Ms != null || entry.new2Ms != null;
  const form = h('div', { class: 'delay-form' },
    // check-in originale: quello del turno, non si modifica
    fixedRow(tr('Check-in originale', 'Original check-in', 'Check-in original'), entry.origMs ?? d.fdp.startMs),
    field(tr('Avvisato alle', 'Told at', 'Avisado às'), 'noticeMs', entry.origMs, 'notice'),
    field(tr('Nuovo check-in', 'New check-in', 'Novo check-in'), 'newMs', entry.origMs, 'new'),
    showSecond ? [
      field(tr('Secondo avviso alle', 'Told again at', 'Avisado de novo às'), 'notice2Ms', entry.newMs, 'notice'),
      field(tr('Check-in definitivo', 'Final check-in', 'Check-in final'), 'new2Ms', entry.newMs, 'new')] : null,
    showSecond && (entry.notice2Ms == null || entry.new2Ms == null) ? h('p', { class: 'delay-err' }, tr('Scrivi tutti e due gli orari della seconda modifica: finché mancano, il risultato vale solo per la prima.', 'Enter both times of the second change: until then the result covers only the first one.', 'Indica as duas horas da segunda alteração: até lá o resultado considera só a primeira.')) : null,
    h('small', { class: 'fdp-note' }, tr(`Ora locale ${apt}. Conta il check-in, non il pick-up.`, `${apt} local time. Check-in counts, not pick-up.`, `Hora local de ${apt}. Conta o check-in, não o pick-up.`)));

  const out = [];
  if (r?.error) {
    out.push(h('p', { class: 'delay-err' }, r.error === 'notice2'
      ? tr('Il secondo avviso deve venire dopo il primo.', 'The second notice must come after the first.', 'O segundo aviso tem de ser posterior ao primeiro.')
      : tr('Il nuovo check-in deve essere dopo quello originale.', 'The new check-in must be later than the original.', 'O novo check-in tem de ser posterior ao original.')));
  } else if (r) out.push(...result(r, entry, d, apt, local));

  if (r?.kind === 'delayed' && !showSecond) form.append(h('button', { class: 'btn secondary', onclick: () => store({ ...entry, second: true }) }, tr('L’hanno cambiato ancora', 'It was changed again', 'Foi alterado outra vez')));

  // spunta spenta di base: togliendola gli orari già scritti restano, ma non contano più
  const on = found ? !entry.off : drafts.has(key);
  const box = h('input', { type: 'checkbox', checked: on, 'aria-label': 'Delayed reporting' });
  box.addEventListener('change', () => store(box.checked ? { ...entry, off: false } : found ? { ...entry, off: true } : null));
  return h('div', { class: `card delay-card${on ? '' : ' off'}` },
    h('label', { class: 'field' }, h('span', {}, 'Delayed reporting', h('small', {}, tr('Spunta se ti hanno spostato il check-in', 'Tick if your check-in was moved', 'Marca se o teu check-in foi adiado'))), box),
    on ? [out, form] : null);
}

function result(r, entry, d, apt, local) {
  const at = (ms) => local(ms).time;
  const lead = fmtHM(Math.abs(r.leadMin));
  const delay = fmtHM(r.delayMin);
  if (r.kind === 'after') {
    return [h('div', { class: 'delay-res warn' }, h('span', { class: 'chip warn' }, tr('Non è delayed reporting', 'Not delayed reporting', 'Não é delayed reporting')),
      h('p', {}, tr(`L’avviso è arrivato a check-in già fatto: l’FDP conta dalle ${at(entry.origMs)}. Vale il riquadro FDP qui sotto.`, `You were told after check-in: FDP counts from ${at(entry.origMs)}. Use the FDP card below.`, `Foste avisado depois do check-in: o FDP conta a partir de ${at(entry.origMs)}. Usa o cartão FDP abaixo.`)))];
  }
  if (r.kind === 'roster') {
    return [h('div', { class: 'delay-res roster' }, h('span', { class: 'chip' }, 'Roster change'),
      h('p', {}, tr('Avviso più di 10 ore prima: non è delayed reporting. Importa il PDF aggiornato e vale il turno nuovo.', 'Told more than 10 hours before: this is not delayed reporting. Import the updated PDF and the new duty applies.', 'Avisado mais de 10 horas antes: não é delayed reporting. Importa o PDF atualizado e aplica-se o novo serviço.')))];
  }
  const endApt = d.fdp.lastArrApt ?? apt;
  const chip = { unchanged: tr('Check-in invariato', 'Check-in unchanged', 'Check-in inalterado'), delayed: 'Delayed reporting' }[r.kind];
  const why = [];
  if (r.kind === 'unchanged') {
    why.push(tr(`Avviso ${lead} prima, meno di ${fmtHM(NOTICE_MIN)}: il check-in resta alle ${at(entry.origMs)} e l’attesa consuma FDP.`, `Told ${lead} before, less than ${fmtHM(NOTICE_MIN)}: check-in stays at ${at(entry.origMs)} and waiting uses up FDP.`, `Avisado ${lead} antes, menos de ${fmtHM(NOTICE_MIN)}: o check-in fica às ${at(entry.origMs)} e a espera consome FDP.`));
  } else {
    why.push(r.maxRule === 'original'
      ? tr(`Ritardo ${delay}, meno di 4 ore: il massimo resta quello del check-in originale.`, `Delay ${delay}, less than 4 hours: the maximum stays that of the original check-in.`, `Atraso de ${delay}, menos de 4 horas: mantém-se o máximo do check-in original.`)
      : tr(`Ritardo ${delay}, 4 ore o più: vale il massimo più basso tra i due check-in (${hm(r.maxOriginal)} e ${hm(r.maxNew)}).`, `Delay ${delay}, 4 hours or more: the lower maximum of the two check-ins applies (${hm(r.maxOriginal)} and ${hm(r.maxNew)}).`, `Atraso de ${delay}, 4 horas ou mais: aplica-se o máximo mais baixo dos dois check-ins (${hm(r.maxOriginal)} e ${hm(r.maxNew)}).`));
    if (r.second) {
      why.push(tr('Seconda modifica: l’FDP parte 1 ora dopo il secondo avviso, o al primo check-in ritardato se viene prima.', 'Second change: FDP starts 1 hour after the second notice, or at the first delayed check-in if earlier.', 'Segunda alteração: o FDP começa 1 hora depois do segundo aviso, ou no primeiro check-in adiado se for antes.'));
      why.push(tr('L’OMA non dice quale massimo usare dopo la seconda modifica: qui conto il ritardo totale.', 'The OM-A does not say which maximum applies after the second change: the total delay is used here.', 'O OM-A não diz que máximo se aplica depois da segunda alteração: aqui usa-se o atraso total.'));
    }
    if (r.restIfUndisturbed) why.push(tr('Ritardo di 10 ore o più: se non ti disturbano ancora, conta come riposo.', 'Delay of 10 hours or more: if you are not disturbed again, it counts as rest.', 'Atraso de 10 horas ou mais: se não fores incomodado de novo, conta como repouso.'));
  }
  const over = r.marginMin != null && r.marginMin < 0;
  if (over) why.push(tr('Sei oltre il massimo per un ritardo noto prima del check-in. La Cpt Discretion (OMA 7.2.1) vale per imprevisti dal check-in in poi: da chiarire con OCC.', 'You are beyond the maximum because of a delay known before check-in. Cpt Discretion (OM-A 7.2.1) is for events from reporting time onwards: clarify with OCC.', 'Estás além do máximo por causa de um atraso conhecido antes do check-in. A Cpt Discretion (OM-A 7.2.1) é para eventos a partir da hora de apresentação: esclarece com o OCC.'));
  const row = (label, value, cls = '') => h('div', { class: `fdp-row${cls}` }, h('span', {}, label), h('b', {}, value));
  const end = r.latestMs != null ? local(r.latestMs, endApt) : null;
  const expected = local(r.blockInMs, endApt);
  return [h('div', { class: `delay-res compact ${over ? 'over' : r.kind}` },
    h('div', {}, h('span', { class: 'chip' }, chip),
      h('b', {}, tr(` FDP dalle ${at(r.fdpStartMs)} LT · massimo ${hm(r.maxMin)}`, ` FDP from ${at(r.fdpStartMs)} LT · maximum ${hm(r.maxMin)}`, ` FDP a partir das ${at(r.fdpStartMs)} LT · máximo ${hm(r.maxMin)}`))),
    h('ul', { class: 'ftl-notes delay-why' }, why.map((x) => h('li', {}, x))),
    h('small', { class: 'fdp-note' }, tr('Limiti nella scheda FDP qui sotto, già calcolati con questo ritardo (voli spostati dello stesso ritardo del check-in). Fonte: OMA 7.2.2.', 'Limits in the FDP card below, already calculated with this delay (flights moved by the same delay as the check-in). Source: OM-A 7.2.2.', 'Limites no cartão FDP abaixo, já calculados com este atraso (voos deslocados do mesmo atraso do check-in). Fonte: OM-A 7.2.2.')))];
}

const hm = (min) => (min == null ? '—' : `${fmtHM(min)} h`);
