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
export function transportLabel(leg) {
  const code = leg?.code ?? '';
  if (/^MEZZO PRO/i.test(code)) return { icon: '🚗', name: tr('Mezzo proprio', 'Own car'), own: true };
  if (/^DH/.test(code)) return { icon: '✈', name: tr('Trasferimento', 'Positioning'), detail: code };
  return { icon: '🚌', name: tr('Trasferimento', 'Positioning') };
}
