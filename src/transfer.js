// Raggruppamento dei trasferimenti (positioning) nella lista turni.
//
// Le tratte di solo trasferimento di fila — mezzo a terra (bus, treno, navetta,
// mezzo proprio) e/o DH in volo — sono UN solo trasferimento: nella lista si
// mostra una card compatta da dove si parte a dove si arriva, e i dettagli per
// tratta si vedono toccando la card (dettaglio del giorno).
// I voli operativi non si raggruppano mai: restano card singole, così in un
// servizio misto si distingue subito cosa si vola da cosa è positioning.

// Tratta di trasferimento: nel PDF è kind 'transport' (a terra o DH/... in volo).
export const isPositioningLeg = (leg) => leg?.kind === 'transport';

const endOf = (leg) => leg.arr ?? leg.dep;

// legs: eventi tratta della timeline ({ leg, depMs, arrMs }) in ordine.
// Ritorna una lista mista: eventi singoli (voli, attività) e gruppi
// { group: true, items: [...] } per le sequenze di trasferimento di fila
// che si incatenano (l'arrivo di una è la partenza della successiva).
// Anche un trasferimento singolo diventa un gruppo di un elemento, così la
// lista lo mostra sempre con la stessa card compatta.
// Un'attesa anche lunga tra due mezzi non spezza il gruppo: si mostra in card.
export function groupPositioningLegs(legs) {
  const out = [];
  for (const e of legs) {
    const g = out[out.length - 1];
    if (g?.group && isPositioningLeg(e.leg) && endOf(g.items[g.items.length - 1].leg) === e.leg.dep) g.items.push(e);
    else out.push(isPositioningLeg(e.leg) ? { group: true, items: [e] } : e);
  }
  return out;
}

// Attese tra un mezzo e il successivo, in minuti (null se non calcolabile):
// waits[i] è l'attesa prima di items[i], waits[0] è sempre null.
export function transferWaits(items) {
  return items.map((e, i) => {
    if (!i || e.depMs == null || items[i - 1].arrMs == null) return null;
    const wait = Math.round((e.depMs - items[i - 1].arrMs) / 60000);
    return wait > 0 ? wait : null;
  });
}
