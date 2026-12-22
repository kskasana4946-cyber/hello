import '@fontsource/hind/400.css';
import '@fontsource/hind/500.css';
import '@fontsource/hind/600.css';
import '@fontsource/hind/700.css';
import './style.css';
import { DRUGS, PROCEDURES, TEMPLATES } from './data.js';
import { checkAll, canApprove, needsReason, diff, redFlags } from './rules.js';
import { state, save, reset, audit, patient } from './store.js';
import { T, bi, label, esc } from './i18n.js';

const app = document.getElementById('app');
const printArea = document.getElementById('print');
let lang = localStorage.getItem('uro-lang') || 'both';
const fmt = (iso) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const sevBadge = (s) => `<span class="badge ${s}">${s}</span>`;

// ---------- routing ----------
const routes = { '': home, clinic: dashboard, me: myPage, patient: review, explain, intake, checkin, audit: auditView };
function render() {
  const [view, id] = route();
  const isPatientView = ['explain', 'intake', 'checkin', 'me'].includes(view);
  document.body.classList.toggle('home-mode', !view);
  document.body.classList.toggle('patient-mode', isPatientView);
  app.innerHTML = view ? shell((routes[view] || home)(id), view, isPatientView) : home();
  window.scrollTo(0, 0);
}
addEventListener('hashchange', render);
function route() { const [v = '', i] = location.hash.slice(1).split('-'); return [v, i]; }

function shell(body, view, isPatientView) {
  if (isPatientView) return `<header class="top"><a class="brand" href="#">${LOGO}Uro<span>Care</span></a>${view !== 'me' ? '<a class="tnav" href="#me">← My care</a>' : ''}${langToggle()}</header><main class="narrow">${body}</main>${footer()}`;
  const nav = [['clinic', 'Patients'], ['audit', 'Audit log']].map(([h, t]) => `<a href="#${h}" class="${view === h ? 'on' : ''}">${t}</a>`).join('');
  return `<header class="top"><a class="brand" href="#">${LOGO}Uro<span>Care</span></a><nav>${nav}</nav><div class="who">${esc(state.doctor)}</div></header><main>${body}</main>${footer()}`;
}
const footer = () => `<footer>Prototype with fake patients and sample drug data. Not for clinical use. Hindi text is a draft pending professional review. <button class="link" data-act="reset">Reset demo</button></footer>`;
const langToggle = () => `<div class="seg">${[['en', 'English'], ['hi', 'हिंदी'], ['both', 'Both / दोनों']].map(([k, t]) => `<button data-act="lang" data-v="${k}" class="${lang === k ? 'on' : ''}">${t}</button>`).join('')}</div>`;

// ---------- home ----------
const LOGO = '<svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="currentColor"/><path d="M16 7c-4 5-6 8.5-6 11.5a6 6 0 0 0 12 0C22 15.5 20 12 16 7z" fill="#fff"/><path d="M13 19h6M16 16v6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const ART = `<svg class="art" viewBox="0 0 420 350" role="img" aria-label="A bilingual prescription with a drug interaction warning">
 <rect x="40" y="24" width="300" height="300" rx="18" fill="#fff"/>
 <rect x="40" y="24" width="300" height="56" rx="18" fill="#0b4f55"/><rect x="40" y="62" width="300" height="18" fill="#0b4f55"/>
 <text x="62" y="58" fill="#fff" font-size="20" font-weight="700">Rx</text><text x="98" y="58" fill="#bfe7e3" font-size="15">Prescription / पर्चा</text>
 <g font-size="14" fill="#17242f"><text x="62" y="112" font-weight="600">Tamsulosin 0.4 mg</text><text x="62" y="132" fill="#5b6b78">Once daily / दिन में एक बार</text>
 <text x="62" y="170" font-weight="600">Tadalafil 5 mg</text><text x="62" y="190" fill="#5b6b78">Once daily / दिन में एक बार</text></g>
 <rect x="62" y="214" width="256" height="58" rx="10" fill="#fdecea" stroke="#b42318"/>
 <circle cx="84" cy="243" r="11" fill="#b42318"/><text x="84" y="248" fill="#fff" font-size="14" font-weight="700" text-anchor="middle">!</text>
 <text x="104" y="238" fill="#b42318" font-size="13" font-weight="700">Contraindicated</text><text x="104" y="258" fill="#7a1a12" font-size="12">Tadalafil + nitrate: severe BP drop</text>
 <line x1="62" y1="300" x2="180" y2="300" stroke="#c9d3d9"/><text x="62" y="316" fill="#5b6b78" font-size="11">Doctor approval required</text>
 <g transform="translate(340 308)"><circle r="34" fill="#ffb547"/><path d="M-14 0l9 9 19-20" stroke="#0b4f55" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/></g>
 <g transform="translate(360 70) rotate(35)"><rect x="-30" y="-12" width="60" height="24" rx="12" fill="#ffb547"/><rect x="0" y="-12" width="30" height="24" rx="12" fill="#fff"/><rect x="0" y="-12" width="12" height="24" fill="#fff"/></g>
</svg>`;
function home() {
  const feats = [['Safety checks before approval', 'Drug interactions, kidney function, age and allergies, with hard stops that need a written reason.'],
    ['Printed in English and Hindi', 'Approving a prescription prints it in both languages, with side effects and warning signs.'],
    ['Patients understand their surgery', 'A step-by-step timeline, plain-word glossary and a short quiz the doctor can see.'],
    ['Problems caught after surgery', 'Daily check-ins flag fever, pain or blocked urine straight to the clinic.']];
  return `<section class="hero"><div class="wrap">
   <div class="hero-text"><a class="brand light" href="#">${LOGO}Uro<span>Care</span></a>
    <h1>Safer prescriptions.<br>Patients who understand.</h1>
    <p class="lead">Urology prescriptions checked for dangerous drug combinations, approved by the doctor, and explained to patients in English and Hindi.</p>
    <p class="lead hi">सुरक्षित दवा पर्चे, और मरीज़ों को अपने इलाज की पूरी समझ — हिंदी और अंग्रेज़ी में।</p>
    <div class="doors"><a class="door" href="#clinic"><b>I'm the doctor</b><span>Review and approve prescriptions</span></a>
    <a class="door alt" href="#me"><b>I'm a patient · मैं मरीज़ हूँ</b><span>My surgery, form and check-in</span></a></div></div>
   ${ART}</div></section>
  <section class="feats"><div class="wrap">${feats.map(([t, d]) => `<div><h3>${t}</h3><p>${d}</p></div>`).join('')}</div></section>${footer()}`;
}
function myPage() {
  return `<h1 class="ptitle">${bi({ en: 'Choose your name', hi: 'अपना नाम चुनें' }, lang)}</h1><p class="muted small">Demo patients</p>
  ${state.patients.map((p) => `<section class="card me"><div class="row"><span class="av">${esc(p.name.split('— ')[1]?.[0] || '?')}</span><b>${esc(p.name.split('— ')[1] || p.name)}</b><span class="muted">${esc(p.procedure)}</span></div>
   <div class="mlinks"><a href="#explain-${p.id}">${bi({ en: 'My surgery', hi: 'मेरा ऑपरेशन' }, lang)}</a><a href="#intake-${p.id}">${bi({ en: 'Before my visit', hi: 'मुलाक़ात से पहले' }, lang)}</a><a href="#checkin-${p.id}">${bi({ en: 'Daily check-in', hi: 'रोज़ाना जाँच' }, lang)}</a></div></section>`).join('')}`;
}

// ---------- clinician: dashboard ----------
function dashboard() {
  const cards = state.patients.map((p) => {
    const ch = diff(p), rx = state.rx[p.id], ci = (state.checkins[p.id] || []).at(-1), flags = ci ? redFlags(ci) : [];
    const gaps = (state.teach[p.id]?.missed || []);
    const status = rx?.approved?.length ? `<span class="pill ok">Rx v${rx.approved.length} approved</span>` : rx?.items ? '<span class="pill warn">Draft pending</span>' : '<span class="pill">Not reviewed</span>';
    return `<a class="card pcard ${flags.length ? 'alert' : ''}" href="#patient-${p.id}">
      <div class="row"><span class="av">${esc(p.name.split('— ')[1]?.[0] || '?')}</span><b>${esc(p.name)}</b>${status}</div>
      <div class="muted">${p.age}${p.sex} · ${esc(p.condition)} · planned ${esc(p.procedure)} · eGFR ${p.egfr}</div>
      ${flags.length ? `<div class="flag">⚠ Recovery red flag: ${esc(flags.join(', '))}</div>` : ''}
      ${state.intake[p.id] ? '<div class="note">Patient sent pre-visit form — verify</div>' : ''}
      ${gaps.length ? `<div class="note">Teach-back gaps: ${esc(gaps.join('; '))}</div>` : ''}
      <ul class="changes">${ch.map((c) => `<li class="${c.kind}">${esc(c.text)}</li>`).join('') || '<li class="muted">No changes since last visit</li>'}</ul></a>`;
  }).join('');
  const pending = state.patients.filter((p) => { const r = state.rx[p.id]; return !r?.approved?.length; }).length;
  const alerts = state.patients.reduce((n, p) => n + checkAll(p, (state.rx[p.id]?.items || (TEMPLATES[p.condition] || []).map(rxItem)).map((i) => i.drug)).filter(needsReason).length, 0);
  const flagged = state.patients.filter((p) => { const c = (state.checkins[p.id] || []).at(-1); return c && redFlags(c).length; }).length;
  const stats = [['Patients today', state.patients.length, ''], ['Awaiting approval', pending, pending ? 'amber' : ''], ['Serious safety alerts', alerts, alerts ? 'red' : ''], ['Recovery red flags', flagged, flagged ? 'red' : '']];
  return `<h1>Today's patients</h1>
  <div class="stats">${stats.map(([l, n, c]) => `<div class="stat ${c}"><b>${n}</b><span>${l}</span></div>`).join('')}</div>
  <div class="grid">${cards}</div>`;
}

// ---------- clinician: review & approve ----------
function draftFor(p) {
  const r = (state.rx[p.id] ||= { approved: [] });
  if (!r.items) { r.items = (TEMPLATES[p.condition] || []).map(rxItem); r.reasons = {}; save(); audit('Draft created from template', p.id, r.items.map((i) => i.drug).join(', ')); }
  return r;
}
const rxItem = (d) => ({ drug: d, dose: DRUGS[d].dose, freq: DRUGS[d].freq.en });

function review(id) {
  const p = patient(id); if (!p) return '<p>Patient not found.</p>';
  const r = draftFor(p), alerts = checkAll(p, r.items.map((i) => i.drug));
  const intake = state.intake[p.id], released = state.released[p.id], teach = state.teach[p.id];
  const cis = state.checkins[p.id] || [];
  const opts = Object.keys(DRUGS).filter((d) => !r.items.some((i) => i.drug === d)).map((d) => `<option value="${d}">${DRUGS[d].name} (${DRUGS[d].cls})</option>`).join('');
  return `<a href="#clinic" class="back">← Patients</a>
  <div class="head"><h1>${esc(p.name)}</h1><div class="muted">${p.age}${p.sex} · ${esc(p.condition)} · eGFR ${p.egfr} · Allergies: ${esc(p.allergies.join(', ') || 'none')}</div></div>
  <div class="cols">
   <div>
    <section class="card"><h2>Current medicines</h2><div class="chips">${p.meds.map((m) => `<span class="chip">${esc(m)}</span>`).join('') || '<span class="muted">None</span>'}</div>
     <h3>Changes since last visit</h3><ul class="changes">${diff(p).map((c) => `<li class="${c.kind}">${esc(c.text)}</li>`).join('') || '<li class="muted">None</li>'}</ul>
     ${intake ? `<h3>Patient-reported (verify)</h3><p class="small"><b>Meds:</b> ${esc(intake.meds || '—')}<br><b>Symptoms:</b> ${esc(intake.sym || '—')}<br><b>Allergies:</b> ${esc(intake.allergy || '—')}</p>` : ''}</section>

    <section class="card"><h2>Prescription draft</h2>
     <table class="rx"><thead><tr><th>Drug</th><th>Dose</th><th>Directions</th><th></th></tr></thead><tbody>
     ${r.items.map((it, i) => `<tr><td><b>${DRUGS[it.drug].name}</b></td><td><input data-edit="dose" data-i="${i}" value="${esc(it.dose)}"></td><td><input data-edit="freq" data-i="${i}" value="${esc(it.freq)}"></td><td><button class="icon" data-act="rm" data-i="${i}" title="Remove">✕</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">No drugs</td></tr>'}
     </tbody></table>
     <div class="row"><select id="add">${opts}</select><button data-act="add">Add drug</button></div></section>

    <section class="card"><h2>Safety checks <span class="muted small">(${alerts.length})</span></h2>
     ${alerts.map((a) => `<div class="alert-row ${a.sev}"><div class="row">${sevBadge(a.sev)}<b>${a.type}: ${esc(a.title)}</b></div><div>${esc(a.risk)}</div>
       ${needsReason(a) ? `<textarea data-reason="${a.id}" placeholder="Override reason required (min 10 characters)">${esc(r.reasons[a.id] || '')}</textarea>` : ''}</div>`).join('') || '<p class="ok-text">✓ No interactions, kidney, age or allergy alerts found in the sample database.</p>'}
     <div class="actions"><button class="primary" id="approve" data-act="approve" ${canApprove(alerts, r.reasons) && r.items.length ? '' : 'disabled'}>Approve &amp; print (English + Hindi)</button>
     <span class="muted small">Contraindicated and major alerts need a reason before approval.</span></div></section>
   </div>
   <div>
    <section class="card"><h2>Approved versions</h2>${r.approved.slice().reverse().map((v) => `<div class="ver"><b>v${v.v}</b> · ${fmt(v.at)} · ${esc(v.by)}<div class="small">${v.items.map((i) => `${DRUGS[i.drug].name} ${esc(i.dose)}`).join(', ')}</div><button class="link" data-act="reprint" data-v="${v.v}">Reprint</button></div>`).join('') || '<p class="muted">None yet</p>'}</section>
    <section class="card"><h2>Patient explainer — ${esc(p.procedure)}</h2>
     <p class="small">The patient sees the procedure explanation only after you release it.</p>
     <button data-act="release" class="${released ? '' : 'primary'}">${released ? 'Released ✓ — withdraw' : 'Release to patient'}</button>
     ${teach ? `<p class="small">Teach-back: ${teach.score}/${teach.total} correct${teach.missed.length ? ` · <b>Re-explain:</b> ${esc(teach.missed.join('; '))}` : ''}</p>` : ''}</section>
    <section class="card"><h2>Patient links</h2><p class="small">Open these as the patient would:</p>
     <a class="btn" href="#intake-${p.id}">Pre-visit form</a> <a class="btn" href="#explain-${p.id}">Explainer</a> <a class="btn" href="#checkin-${p.id}">Recovery check-in</a></section>
    <section class="card"><h2>Recovery check-ins</h2>${cis.slice().reverse().map((c) => { const f = redFlags(c); return `<div class="ver ${f.length ? 'bad' : ''}">${fmt(c.t)} · pain ${c.pain}/10 ${f.length ? `· <b>⚠ ${esc(f.join(', '))}</b>` : '· no red flags'}</div>`; }).join('') || '<p class="muted">None</p>'}</section>
   </div>
  </div>`;
}

// ---------- patient views ----------
function explain(id) {
  const p = patient(id); if (!p) return '<p>Not found.</p>';
  if (!state.released[p.id]) return `<section class="card"><p>${label('notReleased', lang)}</p></section>`;
  const pr = PROCEDURES[p.procedure], L = (k) => label(k, lang);
  const list = (v) => `<ul>${v.en.map((_, i) => `<li>${bi({ en: v.en[i], hi: v.hi[i] }, lang)}</li>`).join('')}</ul>`;
  const t = state.teach[p.id];
  return `<h1 class="ptitle">${bi(pr.title, lang)}</h1>
  <section class="card"><h2>${L('why')}</h2><p>${bi(pr.why, lang)}</p><h2>${L('what')}</h2><p>${bi(pr.what, lang)}</p></section>
  <section class="card"><h2>${L('timeline')}</h2><ol class="timeline">${pr.timeline.map((s) => `<li>${bi(s, lang)}</li>`).join('')}</ol></section>
  <section class="card"><h2>${L('risks')}</h2>${list(pr.risks)}</section>
  <section class="card danger"><h2>${L('call')}</h2>${list(pr.call)}</section>
  <section class="card"><h2>${L('glossary')}</h2>${Object.entries(pr.glossary).map(([w, d]) => `<details><summary>${esc(w)}</summary>${bi(d, lang)}</details>`).join('')}</section>
  <section class="card"><h2>${L('check')}</h2>${t ? `<p>${t.score}/${t.total} ${L('correct')}</p>` : ''}
   <form id="teach">${pr.teach.map((q, i) => `<fieldset><legend>${bi(q.q, lang)}</legend>${q.opts.map((o, j) => `<label class="opt"><input type="radio" name="q${i}" value="${j}" required> ${bi(o, lang)}</label>`).join('')}
     ${t ? `<div class="${t.answers[i] === q.ans ? 'ok-text' : 'flag'}">${L(t.answers[i] === q.ans ? 'correct' : 'wrong')}</div>` : ''}</fieldset>`).join('')}
   <button class="primary big">${L('submit')}</button></form></section>`;
}

function intake(id) {
  const p = patient(id); if (!p) return '<p>Not found.</p>';
  const v = state.intake[p.id] || {}, L = (k) => label(k, lang);
  return `<h1 class="ptitle">${L('intake')}</h1><form id="intake" class="card">
   <label>${L('curMeds')}<textarea name="meds" rows="4">${esc(v.meds)}</textarea></label>
   <label>${L('sym')}<textarea name="sym" rows="3">${esc(v.sym)}</textarea></label>
   <label>${L('allergy')}<input name="allergy" value="${esc(v.allergy)}"></label>
   <button class="primary big">${L('send')}</button>${v.t ? `<p class="ok-text">${L('sent')}</p>` : ''}</form>`;
}

function checkin(id) {
  const p = patient(id); if (!p) return '<p>Not found.</p>';
  const L = (k) => label(k, lang), last = (state.checkins[p.id] || []).at(-1);
  const yn = (n) => `<div class="yn"><label><input type="radio" name="${n}" value="1" required> ${L('yes')}</label><label><input type="radio" name="${n}" value="0"> ${L('no')}</label></div>`;
  return `<h1 class="ptitle">${L('checkin')}</h1><form id="checkin" class="card">
   <label>${L('pain')} <output id="pv">0</output><input type="range" name="pain" min="0" max="10" value="0" oninput="pv.value=this.value"></label>
   <fieldset><legend>${L('fever')}</legend>${yn('fever')}</fieldset>
   <fieldset><legend>${L('urine')}</legend>${yn('urine')}</fieldset>
   <fieldset><legend>${L('clots')}</legend>${yn('clots')}</fieldset>
   <button class="primary big">${L('send')}</button>
   ${last ? `<p class="${redFlags(last).length ? 'flag big-msg' : 'ok-text'}">${L(redFlags(last).length ? 'flagged' : 'ok')}</p>` : ''}</form>`;
}

function auditView() {
  return `<h1>Audit log</h1><p class="muted">Append-only record of every draft, override, approval, print and release.</p>
  <table class="audit"><thead><tr><th>Time</th><th>User</th><th>Patient</th><th>Action</th><th>Detail</th></tr></thead><tbody>
  ${state.audit.slice().reverse().map((a) => `<tr><td>${fmt(a.t)}</td><td>${esc(a.who)}</td><td>${esc(a.patientId)}</td><td>${esc(a.action)}</td><td>${esc(a.detail)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Empty</td></tr>'}</tbody></table>`;
}

// ---------- printing (always bilingual) ----------
function printRx(p, ver) {
  const both = (v) => bi(v, 'both');
  const pr = PROCEDURES[p.procedure];
  printArea.innerHTML = `<div class="ph"><div><b class="pbrand">UroCare Clinic</b><div>Department of Urology</div></div><div class="right">Rx v${ver.v}<br>${fmt(ver.at)}</div></div>
  <div class="pinfo"><b>${esc(p.name)}</b> · ${p.age}${p.sex} · ID ${p.id} · Allergies: ${esc(p.allergies.join(', ') || 'none')}</div>
  <h2>${both(T_('meds'))}</h2>
  <table class="prx"><thead><tr><th>#</th><th>Medicine</th><th>Dose</th><th>How to take / कैसे लें</th></tr></thead><tbody>
  ${ver.items.map((it, i) => { const d = DRUGS[it.drug]; const custom = it.freq !== d.freq.en; return `<tr><td>${i + 1}</td><td><b>${d.name}</b></td><td>${esc(it.dose)}</td><td>${custom ? esc(it.freq) + '<span class="hi">(डॉक्टर के निर्देश अनुसार)</span>' : both(d.freq)}</td></tr>`; }).join('')}</tbody></table>
  ${ver.items.map((it) => { const d = DRUGS[it.drug]; return `<div class="pdrug"><b>${d.name}</b> — ${both(T_('watch'))}: ${d.common.en.map((_, i) => both({ en: d.common.en[i], hi: d.common.hi[i] })).join(' · ')}<br>
    <b class="red">${both(T_('callMed'))}:</b> ${d.call.en.map((_, i) => both({ en: d.call.en[i], hi: d.call.hi[i] })).join(' · ')}${d.note ? `<br><i>${both(d.note)}</i>` : ''}</div>`; }).join('')}
  ${state.released[p.id] ? `<h2>${both(pr.title)}</h2><ol>${pr.timeline.map((s) => `<li>${both(s)}</li>`).join('')}</ol>
   <div class="pbox"><b>${both(T_('call'))}:</b><ul>${pr.call.en.map((_, i) => `<li>${both({ en: pr.call.en[i], hi: pr.call.hi[i] })}</li>`).join('')}</ul></div>` : ''}
  <div class="sig"><div>Approved electronically by <b>${esc(ver.by)}</b></div><div class="line">Signature / हस्ताक्षर</div></div>`;
  audit('Printed', p.id, `Rx v${ver.v}`);
  document.body.classList.add('preview');
  try { window.print(); } catch {}
}
document.getElementById('pbar').addEventListener('click', (e) => {
  const a = e.target.dataset.p;
  if (a === 'print') try { window.print(); } catch {}
  if (a === 'close') document.body.classList.remove('preview');
});
const T_ = (k) => ({ en: T.en[k], hi: T.hi[k] });

// ---------- events ----------
app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const [, id] = route(), p = patient(id), r = p && state.rx[p.id];
  switch (b.dataset.act) {
    case 'lang': lang = b.dataset.v; localStorage.setItem('uro-lang', lang); break;
    case 'reset': if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Click again to erase all demo data'; return; } reset(); location.hash = ''; break;
    case 'add': { const d = document.getElementById('add').value; if (!d) return; r.items.push(rxItem(d)); audit('Drug added to draft', p.id, d); break; }
    case 'rm': audit('Drug removed from draft', p.id, r.items[b.dataset.i].drug); r.items.splice(b.dataset.i, 1); break;
    case 'approve': {
      const alerts = checkAll(p, r.items.map((i) => i.drug));
      if (!canApprove(alerts, r.reasons)) return;
      alerts.filter(needsReason).forEach((a) => audit('Override', p.id, `${a.sev} ${a.title}: ${r.reasons[a.id]}`));
      const ver = { v: r.approved.length + 1, items: structuredClone(r.items), at: new Date().toISOString(), by: state.doctor, overrides: { ...r.reasons } };
      r.approved.push(ver); audit('Approved', p.id, `Rx v${ver.v}: ${ver.items.map((i) => `${i.drug} ${i.dose}`).join(', ')}`);
      save(); render(); printRx(p, ver); return;
    }
    case 'reprint': printRx(p, r.approved.find((v) => v.v === +b.dataset.v)); return;
    case 'release': state.released[p.id] = !state.released[p.id]; audit(state.released[p.id] ? 'Explainer released' : 'Explainer withdrawn', p.id, p.procedure); break;
    default: return;
  }
  save(); render();
});

app.addEventListener('input', (e) => {
  const [, id] = route(), p = patient(id); if (!p) return;
  const r = state.rx[p.id], el = e.target;
  if (el.dataset.edit) { r.items[el.dataset.i][el.dataset.edit] = el.value; save(); }
  if (el.dataset.reason) {
    r.reasons[el.dataset.reason] = el.value; save();
    document.getElementById('approve').disabled = !(canApprove(checkAll(p, r.items.map((i) => i.drug)), r.reasons) && r.items.length);
  }
});
app.addEventListener('change', (e) => {
  const [, id] = route();
  if (e.target.dataset.edit) audit('Draft edited', id, `${e.target.dataset.edit} → ${e.target.value}`);
});

app.addEventListener('submit', (e) => {
  e.preventDefault();
  const [, id] = route(), p = patient(id), f = new FormData(e.target);
  if (e.target.id === 'teach') {
    const qs = PROCEDURES[p.procedure].teach, answers = qs.map((_, i) => +f.get('q' + i));
    const missed = qs.filter((q, i) => answers[i] !== q.ans).map((q) => q.topic);
    state.teach[p.id] = { answers, score: qs.length - missed.length, total: qs.length, missed, t: new Date().toISOString() };
    audit('Teach-back completed', p.id, `${qs.length - missed.length}/${qs.length}`);
  } else if (e.target.id === 'intake') {
    state.intake[p.id] = { meds: f.get('meds'), sym: f.get('sym'), allergy: f.get('allergy'), t: new Date().toISOString() };
    audit('Pre-visit form received', p.id);
  } else if (e.target.id === 'checkin') {
    const c = { pain: +f.get('pain'), fever: f.get('fever') === '1', urine: f.get('urine') === '1', clots: f.get('clots') === '1', t: new Date().toISOString() };
    (state.checkins[p.id] ||= []).push(c);
    audit('Recovery check-in', p.id, redFlags(c).join(', ') || 'no red flags');
  }
  save(); render();
});

render();
