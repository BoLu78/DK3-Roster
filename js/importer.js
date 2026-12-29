// Import del PDF: pdf.js (copiato in vendor/, niente CDN) + parser.
import './polyfills.js';
import { parsePdf, checkTotals } from '../src/parser.js';
import { changesFor, importGuard } from '../src/merge.js';
import { tr } from '../src/i18n.js';

let pdfjsPromise;
function loadPdfjs() {
  pdfjsPromise ??= import('../vendor/pdfjs/pdf.min.mjs').then((m) => {
    m.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
    return m;
  });
  return pdfjsPromise;
}

export class ImportError extends Error {}

const describe = (e) => `${e?.name ?? tr('Errore', 'Error', 'Erro')}: ${String(e?.message ?? e).slice(0, 160)}`;

// Legge il PDF e prepara il record da salvare. Non scrive nulla.
export async function readRoster(arrayBuffer, existingImports, fileName = '') {
  let pdfjs;
  try {
    pdfjs = await loadPdfjs();
  } catch (e) {
    pdfjsPromise = undefined;
    throw new ImportError(tr(`Non riesco ad avviare il lettore PDF (${describe(e)}).`, `Cannot start the PDF reader (${describe(e)}).`, `Não é possível iniciar o leitor de PDF (${describe(e)}).`));
  }
  let roster;
  try {
    roster = await parsePdf(pdfjs, arrayBuffer);
  } catch (e) {
    console.error(e);
    const bad = /Invalid PDF|InvalidPDF|header/i.test(`${e?.name} ${e?.message}`);
    throw new ImportError(bad ? tr('Questo file non sembra un PDF valido.', 'This file does not look like a valid PDF.', 'Este ficheiro não parece ser um PDF válido.') : tr(`Non riesco a leggere il PDF (${describe(e)}).`, `Cannot read the PDF (${describe(e)}).`, `Não é possível ler o PDF (${describe(e)}).`));
  }
  if (!roster.meta.periodStart || !roster.meta.periodEnd || !roster.days.length || !roster.days.some((d) => d.kind !== 'blank')) {
    throw new ImportError(tr('PDF non riconosciuto: non trovo il periodo e i turni di un "Individual duty plan" NetLine/Crew. Il formato potrebbe essere cambiato.', 'PDF not recognised: no period or duties of a NetLine/Crew "Individual duty plan" found. The format may have changed.', 'PDF não reconhecido: não foi encontrado o período nem os serviços de um "Individual duty plan" do NetLine/Crew. O formato pode ter mudado.'));
  }
  const dup = existingImports.find((i) => i.roster.meta.printedAt && i.roster.meta.printedAt === roster.meta.printedAt && i.roster.meta.periodStart === roster.meta.periodStart && i.roster.meta.periodEnd === roster.meta.periodEnd);
  if (dup) {
    // stesso PDF già importato: lo si rilegge con la versione attuale dell'app e si aggiornano i dati
    // salvati (servono le correzioni del parser). Restano data di import e modifiche già viste.
    return { record: { ...dup, fileName: fileName || dup.fileName, roster }, check: checkTotals(roster), changes: dup.changes, reread: true, guard: [] };
  }
  const changes = changesFor(existingImports, roster);
  return {
    record: { importedAt: new Date().toISOString(), fileName, roster, changes: changes.count ? changes : null, seen: !changes.count },
    check: checkTotals(roster),
    changes,
    guard: importGuard(existingImports, roster),
  };
}
