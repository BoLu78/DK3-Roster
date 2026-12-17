// Validazione backup DK3 Roster (v1 e v2) prima di toccare i dati salvati.
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validateBackup(data) {
  const errors = [];
  if (!isObj(data)) return { ok: false, errors: ['not-an-object'] };
  if (data.app !== 'dk3-roster') errors.push('wrong-app');
  if (![1, 2].includes(data.version)) errors.push('wrong-version');
  if (!Array.isArray(data.imports)) errors.push('imports-not-array');
  else {
    data.imports.forEach((imp, i) => {
      if (!isObj(imp) || !isObj(imp.roster) || !isObj(imp.roster.meta) || !Array.isArray(imp.roster.days)) {
        errors.push(`import-${i}-shape`);
        return;
      }
      const m = imp.roster.meta;
      if (!ISO_DATE.test(m.periodStart ?? '') || !ISO_DATE.test(m.periodEnd ?? '') || m.periodStart > m.periodEnd) errors.push(`import-${i}-period`);
      if (!imp.roster.days.length || imp.roster.days.some((d) => !isObj(d) || !ISO_DATE.test(d.date ?? '') || typeof d.kind !== 'string' || !Array.isArray(d.legs))) errors.push(`import-${i}-days`);
    });
  }
  if (data.version === 2 && data.settings != null && !isObj(data.settings)) errors.push('settings-shape');
  // equipaggi NetLine importati (facoltativi nei backup v2): record per tratta
  if (data.crewLegs != null) {
    if (!Array.isArray(data.crewLegs)) errors.push('crew-shape');
    else if (data.crewLegs.some((r) => !isObj(r) || typeof r.key !== 'string' || !Array.isArray(r.crew))) errors.push('crew-record-shape');
  }
  return { ok: errors.length === 0, errors };
}

export function makeBackup(imports, settings, exportedAt = new Date().toISOString(), crewLegs = []) {
  return { app: 'dk3-roster', version: 2, exportedAt, imports, settings: settings ?? {}, crewLegs: crewLegs ?? [] };
}
