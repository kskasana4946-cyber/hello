import { INTERACTIONS, RENAL, AGE, ALLERGY_CLASS } from './data.js';

export const SEV_RANK = { contraindicated: 4, major: 3, moderate: 2, minor: 1 };
// Contraindicated and major alerts block approval until the doctor records a reason.
export const needsReason = (a) => SEV_RANK[a.sev] >= 3;

const key = (x, y) => [x, y].sort().join('|');

/** All safety alerts for a proposed list of new drugs, given the patient. Pure function. */
export function checkAll(patient, rxDrugs) {
  const alerts = [];
  const all = [...new Set([...patient.meds, ...rxDrugs])];
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      // only flag pairs that involve at least one new drug
      if (!rxDrugs.includes(all[i]) && !rxDrugs.includes(all[j])) continue;
      const hit = INTERACTIONS.find((x) => key(x.a, x.b) === key(all[i], all[j]));
      if (hit) alerts.push({ type: 'Interaction', id: 'int:' + key(hit.a, hit.b), title: `${hit.a} + ${hit.b}`, sev: hit.sev, risk: hit.risk });
    }
  for (const d of rxDrugs) {
    // renal: only the most severe matching threshold per drug
    const r = RENAL.filter((x) => x.drug === d && patient.egfr < x.below).sort((a, b) => SEV_RANK[b.sev] - SEV_RANK[a.sev])[0];
    if (r) alerts.push({ type: 'Kidney', id: 'renal:' + d, title: `${d} (eGFR ${patient.egfr})`, sev: r.sev, risk: r.risk });
    const ag = AGE.find((x) => x.drug === d && patient.age >= x.min);
    if (ag) alerts.push({ type: 'Age', id: 'age:' + d, title: `${d} (age ${patient.age})`, sev: ag.sev, risk: ag.risk });
    for (const al of patient.allergies) {
      const drugs = ALLERGY_CLASS[al.toLowerCase()] || [al.toLowerCase()];
      if (drugs.includes(d)) alerts.push({ type: 'Allergy', id: 'allergy:' + d, title: `${d}, allergy to ${al}`, sev: 'contraindicated', risk: 'Documented allergy.' });
    }
  }
  return alerts.sort((a, b) => SEV_RANK[b.sev] - SEV_RANK[a.sev]);
}

/** Can approve only if every blocking alert has a non-trivial override reason. */
export function canApprove(alerts, reasons) {
  return alerts.filter(needsReason).every((a) => (reasons[a.id] || '').trim().length >= 10);
}

/** What changed since the last visit. */
export function diff(p) {
  const out = [];
  const added = p.meds.filter((m) => !p.last.meds.includes(m));
  const stopped = p.last.meds.filter((m) => !p.meds.includes(m));
  if (added.length) out.push({ kind: 'new', text: 'New medicine: ' + added.join(', ') });
  if (stopped.length) out.push({ kind: 'stop', text: 'Stopped: ' + stopped.join(', ') });
  if (p.egfr !== p.last.egfr) out.push({ kind: p.egfr < p.last.egfr ? 'worse' : 'better', text: `eGFR ${p.egfr}, was ${p.last.egfr}` });
  const newSym = p.symptoms.filter((s) => !p.last.symptoms.includes(s));
  if (newSym.length) out.push({ kind: 'new', text: 'New symptom: ' + newSym.join(', ') });
  return out;
}

/** Recovery check-in red flags. */
export function redFlags(c) {
  const f = [];
  if (c.fever) f.push('Fever');
  if (!c.urine) f.push('Not passing urine');
  if (c.pain >= 8) f.push(`Pain ${c.pain} out of 10`);
  if (c.clots) f.push('Clots or heavy bleeding');
  return f;
}
