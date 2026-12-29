// Aggiornamento dell'app: cerca una versione nuova sul sito e la installa.
// Si scaricano solo i file dell'app dallo stesso indirizzo da cui è stata installata: nessun dato personale.
import { tr } from '../src/i18n.js';
import { VERSION } from './version.js';

const devMode = () => /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && !location.search.includes('sw');

// Confronto versioni "1.21.3": -1 se a<b, 0 se uguali, 1 se a>b, null se non leggibili.
export function compareVersions(a, b) {
  const pa = String(a ?? '').split('.').map(Number);
  const pb = String(b ?? '').split('.').map(Number);
  if (pa.length !== 3 || pb.length !== 3 || [...pa, ...pb].some((n) => !Number.isInteger(n) || n < 0)) return null;
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}

// Decide cosa fare sapendo la versione sul sito e quella installata.
export function decideUpdate(remote, current) {
  const cmp = compareVersions(remote, current);
  if (cmp === null) return 'unknown';
  return cmp > 0 ? 'newer' : 'current';
}

// Versione presente sul sito, letta bypassando ogni copia in memoria:
// - version.json non è nella cache dell'app (le versioni vecchie non lo conoscono,
//   quindi la richiesta va in rete anche con il vecchio service worker);
// - il parametro dk3-update-check fa passare la richiesta fuori dal service worker;
// - cache:'no-store' salta anche la cache HTTP del browser.
async function remoteVersion() {
  const res = await fetch(`version.json?dk3-update-check=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (compareVersions(data?.version, VERSION) === null) throw new Error('version.json non valido');
  return data.version;
}

function waitActivated(worker) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), 30000);
    const done = () => {
      if (worker.state === 'activated') {
        clearTimeout(timer);
        resolve();
      } else if (worker.state === 'redundant') {
        clearTimeout(timer);
        reject(new Error('redundant'));
      }
    };
    worker.addEventListener('statechange', done);
    done();
  });
}

// Ultimo ripiego: toglie service worker e copie in memoria e riscarica tutto dal sito.
// I turni (IndexedDB) e le impostazioni non si toccano. Guardia anti-loop: una volta
// ogni 5 minuti per la stessa versione, altrimenti errore con istruzioni.
async function forceReloadOnce(remote) {
  try {
    const prev = JSON.parse(sessionStorage.getItem('dk3-force-update') ?? 'null');
    if (prev?.remote === remote && Date.now() - prev.at < 5 * 60000) {
      throw new Error(tr('L’aggiornamento non è riuscito. Chiudi del tutto l’app (scorri su e trascina via la scheda) e riaprila con internet attivo, poi riprova da Altro → Aggiorna l’app.', 'The update did not go through. Fully close the app (swipe up and flick its card away) and reopen it with internet on, then try again in More → Update the app.', 'A atualização não foi concluída. Fecha a app por completo (desliza para cima e afasta o cartão) e volta a abri-la com internet, depois tenta de novo em Mais → Atualizar a app.'));
    }
    sessionStorage.setItem('dk3-force-update', JSON.stringify({ remote, at: Date.now() }));
  } catch (e) {
    if (e instanceof Error && e.message.length > 20) throw e; // è l'errore anti-loop qui sopra
    /* sessionStorage non disponibile: si procede comunque */
  }
  await forceReload();
}

// Restituisce 'updating' (nuova versione trovata: l'app si ricarica da sola) o 'current'.
// Lancia un errore se non riesce a controllare: mai dire "già aggiornata" senza aver verificato.
export async function checkForUpdate() {
  if (devMode()) return 'dev';
  if (!('serviceWorker' in navigator)) return 'unsupported';
  if (!navigator.onLine) throw new Error(tr('Nessuna connessione a internet.', 'No internet connection.', 'Sem ligação à internet.'));
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return 'unsupported';

  let remote = null;
  try {
    remote = await remoteVersion();
  } catch {
    /* sito non raggiungibile: si prova comunque con il service worker */
  }
  const decision = remote ? decideUpdate(remote, VERSION) : 'unknown';
  if (decision === 'current' && !reg.installing && !reg.waiting) return 'current';

  // Chiede al browser di riscaricare sw.js dal sito (updateViaCache:'none' alla
  // registrazione fa saltare la cache HTTP anche per i file importati).
  let found = null;
  const onFound = () => { found = reg.installing; };
  reg.addEventListener('updatefound', onFound);
  try {
    await reg.update();
  } catch {
    /* rete assente: gestito sotto in base alla versione remota */
  } finally {
    reg.removeEventListener('updatefound', onFound);
  }
  const worker = reg.installing ?? reg.waiting ?? found;
  if (worker) {
    // Se è in attesa, sveglialo: la nuova versione deve attivarsi subito.
    try { worker.postMessage({ type: 'SKIP_WAITING' }); } catch { /* worker già attivo */ }
    try {
      await waitActivated(worker);
      return 'updating'; // all'attivazione l'app si ricarica (controllerchange in app.js)
    } catch {
      if (decision !== 'newer') throw new Error(tr('Il nuovo aggiornamento non si è installato (rete interrotta?). Riprova.', 'The update did not install (connection lost?). Try again.', 'A atualização não foi instalada (ligação perdida?). Tenta de novo.'));
      // c'è davvero una versione nuova ma il worker non si attiva: riscarica da zero
    }
  }
  if (decision === 'newer') {
    // Sul sito c'è una versione nuova ma il service worker non l'ha presa
    // (cache vecchia su Safari): si riscarica tutto da zero, una volta sola.
    await forceReloadOnce(remote);
    return 'updating';
  }
  if (decision === 'unknown') {
    throw new Error(tr('Non riesco a controllare gli aggiornamenti: controlla la connessione e riprova.', 'I cannot check for updates: check your connection and try again.', 'Não consigo procurar atualizações: verifica a ligação e tenta de novo.'));
  }
  return 'current';
}

// Riscarica tutto da zero: toglie la copia dell'app salvata sul telefono e ricarica. I turni non si toccano.
export async function forceReload() {
  if (!navigator.onLine) throw new Error(tr('Serve la connessione a internet per riscaricare l’app.', 'An internet connection is needed to download the app again.', 'É preciso ligação à internet para descarregar a app de novo.'));
  const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
  await Promise.all(regs.map((r) => r.unregister()));
  if ('caches' in window) await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
  // indirizzo con parametro nuovo: salta anche la cache HTTP della pagina
  location.replace(`${location.pathname}?dk3-reloaded=${Date.now()}`);
}
