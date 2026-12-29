import { tr } from './i18n.js';
// Nomi mostrati per presentazione e fine servizio. Nel PDF sono "C/I" e "C/O".
export const CHECK_IN = 'Check-in';
export const CHECK_OUT = 'Check-out';

// label dal PDF: C/I, C/O, Briefing, Debriefing (gli ultimi due restano com'è)
export function eventName(label, fallback) {
  const l = label ?? fallback;
  return l === 'C/I' ? CHECK_IN : l === 'C/O' ? CHECK_OUT : l;
}

// Trasferimento: icona e nome. "MEZZO PRO" nel PDF = mezzo proprio (la propria auto),
// "DH/..." = positioning in volo, il resto (BLQ-MXP, navetta) = trasferimento a terra.
// airports (facoltativo): se partenza o arrivo è una stazione ("Milano Centrale rail station") è un treno.
export function transportLabel(leg, airports = null) {
  const code = leg?.code ?? '';
  if (/^MEZZO PRO/i.test(code)) return { icon: '🚗', name: tr('Mezzo proprio', 'Own car', 'Carro próprio'), own: true };
  if (/^DH/.test(code)) return { icon: '✈', name: tr('Trasferimento', 'Positioning', 'Posicionamento'), detail: code };
  const station = (a) => /\b(rail|railway|station|stazione)\b/i.test(airports?.[a]?.name ?? '');
  if (airports && station(leg?.dep)) return { icon: '🚆', name: tr('Treno', 'Train', 'Comboio'), train: true };
  return { icon: '🚌', name: tr('Trasferimento', 'Positioning', 'Posicionamento') };
}

// Nome aeroporto da mostrare nelle card: via il suffisso "APT" del PDF
// ("MILAN MALPENSA APT" -> "Milan Malpensa"), così i nomi lunghi stanno
// nella card senza essere troncati a metà.
export function airportDisplayName(name) {
  let n = (name ?? '').trim().replace(/[\s.…]+$/u, '').replace(/\s+(APT|AIRPORT)$/i, '').trim();
  if (n && n === n.toUpperCase()) n = n.toLowerCase().replace(/(^|[\s(/'-])\p{L}/gu, (m) => m.toUpperCase());
  return n;
}
