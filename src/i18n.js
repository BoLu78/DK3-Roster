// Lingua dell'app: italiano (predefinita), inglese o portoghese (europeo).
// Ogni testo è scritto nelle tre lingue nello stesso punto del codice: tr('Volo', 'Flight', 'Voo').
// Così chi modifica un testo vede subito anche le altre. Senza portoghese si usa l'inglese.

let lang = 'it';

export function setLang(l) {
  lang = l === 'en' || l === 'pt' ? l : 'it';
  if (typeof document !== 'undefined') document.documentElement.lang = lang === 'pt' ? 'pt-PT' : lang;
}

export const getLang = () => lang;
export const isEn = () => lang === 'en';

// testo nella lingua scelta
export const tr = (it, en, pt) => (lang === 'it' ? it : lang === 'pt' ? pt ?? en : en);

// singolare / plurale: plural(3, 'giorno', 'giorni', 'day', 'days') -> "3 giorni"
export const plural = (n, itOne, itMany, enOne, enMany, ptOne = enOne, ptMany = enMany) => `${n} ${lang === 'en' ? (n === 1 ? enOne : enMany) : lang === 'pt' ? (n === 1 ? ptOne : ptMany) : n === 1 ? itOne : itMany}`;

// nomi di giorni e mesi
const DOW_SHORT = { it: ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'], en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], pt: ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] };
const DOW_LONG = { it: ['Domenica', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato'], en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], pt: ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'] };
const MONTHS = {
  it: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  pt: ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'],
};
const MONTHS_SHORT = { it: ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'], en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], pt: ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'] };

export const dowShort = (i) => DOW_SHORT[lang][i];
export const dowLong = (i) => DOW_LONG[lang][i];
export const monthName = (i) => MONTHS[lang][i];
export const monthShort = (i) => MONTHS_SHORT[lang][i];
export const locale = () => (lang === 'en' ? 'en-GB' : lang === 'pt' ? 'pt-PT' : 'it-IT');
