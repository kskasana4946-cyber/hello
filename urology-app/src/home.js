import { INTERACTIONS, PROCEDURES, DRUGS } from './data.js';
import { strip, drugName, anatomy } from './art.js';
import { bi, esc } from './i18n.js';
import { sheet } from './sheet.js';

// Only pairs that really clash are offered, so the page never tells anyone a pair is safe.
export const PAIRS = [['tadalafil', 'isosorbide mononitrate'], ['ciprofloxacin', 'warfarin'], ['diclofenac', 'warfarin'], ['potassium citrate', 'spironolactone']];
const RISK_HI = ['ब्लड प्रेशर बहुत ज़्यादा गिर सकता है, जान का खतरा हो सकता है', 'खून पतला होने का असर बढ़ सकता है, खून बहने का खतरा', 'पेट में गंभीर खून बहने का खतरा', 'शरीर में पोटैशियम खतरनाक स्तर तक बढ़ सकता है'];

export function pair(i) {
  const [a, b] = PAIRS[i];
  const hit = INTERACTIONS.find((x) => [x.a, x.b].sort().join() === [a, b].sort().join());
  return `<div class="strips">${strip(a)}${strip(b)}</div>
   <div class="verdict"><p class="verdict-head">${hit.sev === 'contraindicated' ? 'Never give these together' : 'Stopped until the doctor gives a reason'}</p>
   <p>${esc(hit.risk)}</p><p lang="hi">${RISK_HI[i]}</p></div>`;
}

const FLAGS = [
  { en: 'Fever or shivering', hi: 'बुखार या कंपकंपी' }, { en: 'No urine coming', hi: 'पेशाब न आना' },
  { en: 'Pain of 8 or more out of 10', hi: '10 में से 8 या ज़्यादा दर्द' }, { en: 'Thick clots or heavy bleeding', hi: 'गाढ़े थक्के या ज़्यादा खून' }];

export function home(patients) {
  const p = patients[0], turp = PROCEDURES.TURP;
  const sample = { v: 1, at: null, by: 'Dr. Demo (Urology)', items: [{ drug: 'tamsulosin', dose: DRUGS.tamsulosin.dose, freq: DRUGS.tamsulosin.freq.en }] };
  return `<header class="home-top"><a class="brand" href="#" aria-label="UroCare home">UroCare <span lang="hi">यूरोकेयर</span></a><p>Demo with made-up patients</p></header>
  <main id="main">
  <section class="hero"><div class="hero-text">
    <h1><span>Prescriptions checked, surgery explained</span><span lang="hi">दवा की जाँच, ऑपरेशन की समझ</span></h1>
    <p class="lead">For urologists and their patients, in English and Hindi</p>
    <div class="actions"><a class="btn primary" href="#clinic">Review prescriptions</a><a class="btn" href="#me">I am a patient <span lang="hi">मैं मरीज़ हूँ</span></a></div>
   </div>
   <div class="stage"><div class="pair" id="pair" aria-live="polite">${pair(0)}</div>
    <div class="picker" role="group" aria-label="See another dangerous pair"><p>See another dangerous pair</p>
     ${PAIRS.map(([a, b], i) => `<button type="button" data-pair="${i}" aria-pressed="${i === 0}">${drugName(a)} and ${b === 'isosorbide mononitrate' ? 'a nitrate' : b}</button>`).join('')}</div></div>
  </section>

  <section class="band also"><h2>Every new medicine is also checked against</h2>
   <dl><div><dt>Kidney function</dt><dd>Diclofenac is stopped when eGFR is below 30</dd></div>
   <div><dt>Age</dt><dd>Solifenacin can confuse people over 75</dd></div>
   <div><dt>Allergies</dt><dd>An allergy to fluoroquinolones stops ciprofloxacin</dd></div></dl></section>

  <section class="band paper"><div><h2>The doctor signs it, the patient can read it</h2>
    <p>Approving a prescription prints this sheet. Doses, side effects and warning signs appear in both languages.</p></div>
   <div class="paper-crop" role="img" aria-label="A printed prescription for tamsulosin in English and Hindi"><div class="sheet" aria-hidden="true">${sheet(p, sample, false)}</div></div></section>

  <section class="band field surgery"><div class="pic">${anatomy('TURP', { lang: 'both' })}</div>
   <div><h2>Patients see where the surgery happens and what each week brings</h2>
    <ol class="days">${turp.timeline.map((s) => day(s, 'both')).join('')}</ol></div></section>

  <section class="band after"><h2>After surgery, any of these answers moves a patient to the top of the doctor’s list</h2>
   <ul>${FLAGS.map((f) => `<li>${bi(f, 'both')}</li>`).join('')}</ul></section></main>`;
}

/** One row of a recovery timeline: "Day 0: what happens" becomes when + what. */
export function day(s, mode) {
  const cut = (t) => { const i = t.indexOf(':'); return [t.slice(0, i), t.slice(i + 1).trim()]; };
  const [we, te] = cut(s.en), [wh, th] = cut(s.hi);
  return `<li><div class="when">${bi({ en: we, hi: wh }, mode)}</div><div class="what">${bi({ en: te, hi: th }, mode)}</div></li>`;
}
