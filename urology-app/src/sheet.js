// The printed prescription. Used for printing, for the on-screen preview and as the sample on the home page.
import { DRUGS, PROCEDURES } from './data.js';
import { T, bi, esc } from './i18n.js';

const both = (v) => bi(v, 'both');
const t = (k) => both({ en: T.en[k], hi: T.hi[k] });
export const fmt = (iso) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const list = (v) => `<ul>${v.en.map((_, i) => `<li>${both({ en: v.en[i], hi: v.hi[i] })}</li>`).join('')}</ul>`;

/** Directions in both languages. Edited directions use the doctor's own Hindi, or say to ask the doctor. */
function directions(it) {
  const d = DRUGS[it.drug];
  if (it.freq === d.freq.en) return both(d.freq);
  return both({ en: it.freq, hi: it.freqHi?.trim() || 'डॉक्टर के निर्देश अनुसार' });
}

export function sheet(p, ver, withSurgery) {
  const pr = PROCEDURES[p.procedure];
  return `<div class="s-head"><div><b>UroCare Clinic</b><span>Department of Urology</span></div><div>Prescription ${ver.v}${ver.at ? `<span>${fmt(ver.at)}</span>` : ''}</div></div>
  <dl class="s-who"><div><dt>Name</dt><dd>${esc(p.name)}</dd></div><div><dt>Age, sex</dt><dd>${p.age}, ${p.sex}</dd></div><div><dt>ID</dt><dd>${p.id}</dd></div><div><dt>Allergies</dt><dd>${esc(p.allergies.join(', ') || 'None known')}</dd></div></dl>
  <h2>${t('meds')}</h2>
  <table class="s-meds"><thead><tr><th>Medicine</th><th>Dose</th><th>How to take <span lang="hi">कैसे लें</span></th></tr></thead><tbody>
  ${ver.items.map((it) => `<tr><td><b>${DRUGS[it.drug].name}</b></td><td>${esc(it.dose)}</td><td>${directions(it)}</td></tr>`).join('')}</tbody></table>
  ${ver.items.map((it) => { const d = DRUGS[it.drug]; return `<section class="s-drug"><h3>${d.name}</h3><div class="s-two"><div><h4>${t('watch')}</h4>${list(d.common)}</div><div class="s-help"><h4>${t('callMed')}</h4>${list(d.call)}</div></div>${d.note ? `<p>${both(d.note)}</p>` : ''}</section>`; }).join('')}
  ${withSurgery ? `<section class="s-surgery"><h2>${both(pr.title)}</h2><ol>${pr.timeline.map((s) => `<li>${both(s)}</li>`).join('')}</ol><div class="s-help"><h4>${t('call')}</h4>${list(pr.call)}</div></section>` : ''}
  <div class="s-sign"><div>Approved electronically by ${esc(ver.by)}</div><div>Signature <span lang="hi">हस्ताक्षर</span></div></div>`;
}
