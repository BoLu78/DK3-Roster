// Equipaggio del giorno (come "persone in duty" di goDuty). Il PDF NetLine riporta solo le sigle
// dei colleghi (es. CRG) e il ruolo tra parentesi quadre (es. [TRE]): niente nomi.
// I nomi si possono scrivere a mano e restano SOLO su questo telefono (impostazioni locali).
import { h } from './util.js';
import { state, saveSettings } from './state.js';
import { tr } from '../src/i18n.js';

const people = (c) => [...(c?.cockpit ?? []), ...(c?.cabin ?? []), ...(c?.other ?? [])];
const codesOf = (c) => people(c).map((x) => x.code).join(',');

// tratte del giorno con il loro equipaggio; tratte consecutive con le stesse persone vanno insieme.
// Il ruolo tra parentesi (es. TKO,LND = chi decolla e atterra) può cambiare da tratta a tratta:
// se non è uguale su tutte le tratte del gruppo si indica su quali vale (es. "TKO,LND · 1ª").
export function crewGroups(day) {
  const out = [];
  for (const l of day.legs ?? []) {
    if (!l.crew) continue;
    const name = l.kind === 'flight' ? `${l.airline ?? ''}${l.number ?? ''} ${l.dep ?? ''}-${l.arr ?? ''}` : `${l.code ?? ''} ${l.dep ?? ''}-${l.arr ?? ''}`.trim();
    const g = out[out.length - 1];
    if (g && codesOf(g.crews[0]) === codesOf(l.crew)) { g.legs.push(name); g.crews.push(l.crew); }
    else out.push({ legs: [name], crews: [l.crew] });
  }
  for (const g of out) {
    const n = g.crews.length;
    const merge = (key) => (g.crews[0][key] ?? []).map((p) => {
      const tags = g.crews.map((c) => (c[key] ?? []).find((x) => x.code === p.code)?.tag ?? null);
      const uniq = [...new Set(tags.filter(Boolean))];
      let tag = null;
      if (uniq.length && tags.every((t) => t === tags[0])) tag = uniq[0];
      else if (uniq.length) tag = uniq.map((u) => `${u} · ${tags.map((t, i) => (t === u ? `${i + 1}ª` : null)).filter(Boolean).join(' ')}`).join(' / ');
      return { code: p.code, tag };
    });
    g.crew = { cockpit: merge('cockpit'), cabin: merge('cabin'), other: merge('other') };
    if (n > 1) g.legs = g.legs.map((x, i) => `${i + 1}ª ${x}`);
  }
  return out;
}

export const crewCount = (day) => new Set(crewGroups(day).flatMap((g) => [...g.crew.cockpit ?? [], ...g.crew.cabin ?? [], ...g.crew.other ?? []].map((x) => x.code))).size;

export function showCrew(day) {
  document.querySelector('.hs-back')?.remove();
  const close = () => back.remove();
  const me = state.data.pilot?.code ?? null;
  const names = () => state.settings.crewNames ?? {};
  const person = (p) => {
    const nameEl = h('span', { class: 'cr-name' }, p.code === me ? tr('Tu', 'You') : names()[p.code] ?? '');
    const edit = () => {
      const inp = h('input', { class: 'cr-input', value: names()[p.code] ?? '', placeholder: tr('Nome (facoltativo)', 'Name (optional)'), maxlength: 40 });
      const save = () => {
        const v = inp.value.trim();
        state.settings.crewNames = { ...names() };
        if (v) state.settings.crewNames[p.code] = v;
        else delete state.settings.crewNames[p.code];
        saveSettings();
        inp.replaceWith(h('span', { class: 'cr-name' }, v));
      };
      inp.addEventListener('blur', save);
      inp.addEventListener('keydown', (e) => e.key === 'Enter' && inp.blur());
      nameEl.replaceWith(inp);
      inp.focus();
    };
    return h('div', { class: `cr-row${p.code === me ? ' me' : ''}` },
      h('b', { class: 'cr-code' }, p.code),
      p.tag ? h('span', { class: 'cr-tag' }, p.tag) : null,
      nameEl,
      p.code === me ? null : h('button', { class: 'cr-edit', 'aria-label': tr('Scrivi il nome', 'Write the name'), onclick: edit }, '✎'));
  };
  const section = (title, list) => (list?.length ? [h('div', { class: 'cr-sec muted' }, `${title} (${list.length})`), list.map(person)] : null);
  const groups = crewGroups(day);
  const sheet = h('div', { class: 'hs', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('Equipaggio', 'Crew') },
    h('div', { class: 'hs-grip' }),
    h('h2', { class: 'hs-name' }, `👥 ${tr('Equipaggio', 'Crew')}`),
    groups.length ? groups.map((g) => h('div', { class: 'cr-group' },
      h('div', { class: 'cr-legs' }, g.legs.join(' · ')),
      section('Cockpit', g.crew.cockpit), section(tr('Cabina', 'Cabin'), g.crew.cabin), section(tr('Altri', 'Others'), g.crew.other)))
      : h('p', { class: 'muted' }, tr('Il PDF non riporta l’equipaggio per questo giorno.', 'The PDF has no crew for this day.')),
    h('p', { class: 'muted hs-note' }, tr('Il PDF riporta solo le sigle. Con ✎ puoi scrivere il nome: resta solo su questo telefono.', 'The PDF only lists crew codes. Tap ✎ to write a name: it stays on this phone only.')),
    h('button', { class: 'btn secondary', onclick: close }, tr('Chiudi', 'Close')));
  const back = h('div', { class: 'hs-back', onclick: (e) => e.target === back && close() }, sheet);
  document.body.append(back);
}
