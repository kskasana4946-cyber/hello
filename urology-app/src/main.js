import './fonts.css';
import './style.css';
import { DRUGS, PROCEDURES, TEMPLATES } from './data.js';
import { checkAll, canApprove, needsReason, diff, redFlags } from './rules.js';
import { state, save, reset, audit, patient } from './store.js';
import { bi, label, esc } from './i18n.js';
import { icon, anatomy } from './art.js';
import { home, pair, day } from './home.js';
import { sheet, fmt } from './sheet.js';

const app = document.getElementById('app');
const printArea = document.getElementById('print');
let lang = localStorage.getItem('uro-lang') || 'both';
const L = (k) => label(k, lang);
const short = (p) => p.name.split('— ')[1] || p.name;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const ageSex = (p) => `${p.age}, ${p.sex === 'M' ? 'male' : 'female'}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ---------- routing ----------
const routes = { clinic: dashboard, me: myPage, patient: review, explain, intake, checkin, audit: auditView };
const PATIENT_VIEWS = ['explain', 'intake', 'checkin', 'me'];
function route() { const [v = '', i] = location.hash.slice(1).split('-'); return [routes[v] ? v : '', i]; }

function render() {
  const [view, id] = route();
  const forPatient = PATIENT_VIEWS.includes(view);
  document.body.classList.toggle('patient-mode', forPatient);
  app.innerHTML = view ? shell(routes[view](id), view, forPatient) : home(state.patients) + footer();
}
addEventListener('hashchange', () => { closePreview(); render(); window.scrollTo(0, 0); });

/** Re-render after an action without losing the reader's place or keyboard focus. */
function refresh(selector) {
  render();
  document.querySelector(selector)?.focus({ preventScroll: true });
}

const BRAND = '<a class="brand" href="#" aria-label="UroCare home">UroCare</a>';
function shell(body, view, forPatient) {
  if (forPatient) {
    const back = view === 'me' ? '' : `<a class="quiet" href="#me">${icon('back')}<span>My care</span></a>`;
    return `<header class="top">${BRAND}${back}${langToggle()}</header><main class="care">${body}</main>${footer()}`;
  }
  const nav = [['clinic', 'Patients'], ['audit', 'Audit log']].map(([h, t]) => `<a href="#${h}"${view === h || (h === 'clinic' && view === 'patient') ? ' aria-current="page"' : ''}>${t}</a>`).join('');
  return `<header class="top">${BRAND}<nav aria-label="Clinic">${nav}</nav><p class="who">${esc(state.doctor)}</p></header><main class="desk">${body}</main>${footer()}`;
}
const footer = () => `<footer><p>Demo with made-up patients and sample drug data. Not for clinical use. Drawings of tablets and the body are simplified. The Hindi text is a draft and still needs a professional check.</p><button type="button" class="link" data-act="reset">Reset demo</button></footer>`;
const langToggle = () => `<div class="seg" role="group" aria-label="Language">${[['en', 'English'], ['hi', 'हिंदी'], ['both', 'Both']].map(([k, t]) => `<button type="button" data-act="lang" data-v="${k}" aria-pressed="${lang === k}"${k === 'hi' ? ' lang="hi"' : ''}>${t}</button>`).join('')}</div>`;
const missing = '<h1>Patient not found</h1><p><a href="#clinic">Go to the patient list</a></p>';

// ---------- patient: choose your name ----------
function myPage() {
  const links = [['explain', { en: 'My surgery', hi: 'मेरा ऑपरेशन' }], ['intake', { en: 'Before my visit', hi: 'मुलाक़ात से पहले' }], ['checkin', { en: 'Daily check-in', hi: 'रोज़ाना जाँच' }]];
  return `<h1 class="duo">${bi({ en: 'Choose your name', hi: 'अपना नाम चुनें' }, lang)}</h1>
  <div class="people">${state.patients.map((p) => `<section class="person"><h2>${esc(short(p))}</h2><p>${esc(p.procedure)}</p>
   <div class="ways">${links.map(([h, t]) => `<a class="btn" href="#${h}-${p.id}">${bi(t, lang)}</a>`).join('')}</div></section>`).join('')}</div>`;
}

// ---------- clinician: patient list ----------
const rxItem = (d) => ({ drug: d, dose: DRUGS[d].dose, freq: DRUGS[d].freq.en });
const lastFlags = (p) => { const c = (state.checkins[p.id] || []).at(-1); return c ? redFlags(c) : []; };
const serious = (p) => checkAll(p, (state.rx[p.id]?.items || (TEMPLATES[p.condition] || []).map(rxItem)).map((i) => i.drug)).filter(needsReason);
const changes = (p) => diff(p).map((c) => `<li class="${c.kind}">${esc(c.text)}</li>`).join('') || '<li class="none">No changes</li>';

function dashboard() {
  const rows = state.patients.map((p) => ({ p, flags: lastFlags(p), alerts: serious(p), rx: state.rx[p.id], missed: state.teach[p.id]?.missed || [] }))
    .sort((a, b) => (b.flags.length > 0) - (a.flags.length > 0));
  const waiting = rows.filter((r) => !r.rx?.approved?.length).length;
  const alerts = rows.reduce((n, r) => n + r.alerts.length, 0);
  const urgent = rows.filter((r) => r.flags.length).length;
  const figures = [['Patients', rows.length], ['Waiting for approval', waiting], ['Serious safety alerts', alerts, alerts], ['Urgent after surgery', urgent, urgent]];
  return `<h1>Today’s patients</h1>
  <dl class="figures">${figures.map(([t, n, stop]) => `<div${stop ? ' class="stop"' : ''}><dt>${t}</dt><dd>${n}</dd></div>`).join('')}</dl>
  <table class="list"><thead><tr><th>Patient</th><th>Planned</th><th>Since last visit</th><th>Needs attention</th><th>Prescription</th></tr></thead><tbody>
  ${rows.map(({ p, flags, alerts: al, rx, missed }) => {
    const notes = [
      ...(flags.length ? [`<li class="stop">${icon('alert')}<span>Call now: ${esc(flags.join(', '))}</span></li>`] : []),
      ...al.map((a) => `<li class="stop">${icon('alert')}<span>${esc(cap(a.title))}</span></li>`),
      ...(state.intake[p.id] ? ['<li>Sent a pre-visit form, please verify</li>'] : []),
      ...(missed.length ? [`<li>Explain again: ${esc(missed.join(', '))}</li>`] : [])];
    const status = rx?.approved?.length ? `<span class="ok">Approved, version ${rx.approved.length}</span>` : rx?.items ? 'Draft' : 'Not reviewed';
    return `<tr${flags.length ? ' class="urgent"' : ''}><td><a href="#patient-${p.id}">${esc(short(p))}</a><p>${ageSex(p)}, eGFR ${p.egfr}</p></td><td>${esc(p.procedure)}<p>${esc(p.condition)}</p></td>
     <td><ul class="changes">${changes(p)}</ul></td><td><ul class="notes">${notes.join('') || '<li class="none">Nothing</li>'}</ul></td><td>${status}</td></tr>`;
  }).join('')}</tbody></table>`;
}

// ---------- clinician: review and approve ----------
function draftFor(p) {
  const r = (state.rx[p.id] ||= { approved: [] });
  if (!r.items) { r.items = (TEMPLATES[p.condition] || []).map(rxItem); r.reasons = {}; save(); audit('Draft created from template', p.id, r.items.map((i) => i.drug).join(', ')); }
  return r;
}
const ready = (alerts, r) => r.items.length > 0 && canApprove(alerts, r.reasons);
function whyNot(alerts, r) {
  if (!r.items.length) return 'Add a medicine first';
  const open = alerts.filter((a) => !canApprove([a], r.reasons)).length;
  return open ? `Write a reason for ${plural(open, 'alert', 'alerts')} first` : 'Prints in English and Hindi';
}
const customFreq = (it) => it.freq !== DRUGS[it.drug].freq.en;

function review(id) {
  const p = patient(id); if (!p) return missing;
  const r = draftFor(p), alerts = checkAll(p, r.items.map((i) => i.drug));
  const intakeForm = state.intake[p.id], released = state.released[p.id], teach = state.teach[p.id];
  const cis = state.checkins[p.id] || [];
  const facts = [['Condition', p.condition], ['Planned surgery', p.procedure], ['Kidney function', `eGFR ${p.egfr}`], ['Allergies', p.allergies.join(', ') || 'None known']];
  const opts = Object.keys(DRUGS).filter((d) => !r.items.some((i) => i.drug === d)).map((d) => `<option value="${d}">${DRUGS[d].name}, ${DRUGS[d].cls}</option>`).join('');
  return `<a class="quiet back" href="#clinic">${icon('back')}<span>Patients</span></a>
  <div class="who-head"><h1>${esc(short(p))} <span>${ageSex(p)}</span></h1>
   <dl class="facts">${facts.map(([t, d]) => `<div><dt>${t}</dt><dd>${esc(d)}</dd></div>`).join('')}</dl></div>
  <div class="cols"><div>
   <section class="panel now"><div><h2>Taking now</h2><ul class="plain">${p.meds.map((m) => `<li>${esc(cap(m))}</li>`).join('') || '<li class="none">No medicines</li>'}</ul></div>
    <div><h2>Since last visit</h2><ul class="changes">${changes(p)}</ul></div>
    ${intakeForm ? `<div class="wide"><h2>Patient’s own answers, please verify</h2><dl class="answers"><dt>Medicines</dt><dd>${esc(intakeForm.meds || 'Left blank')}</dd><dt>Symptoms</dt><dd>${esc(intakeForm.sym || 'Left blank')}</dd><dt>Allergies</dt><dd>${esc(intakeForm.allergy || 'Left blank')}</dd></dl></div>` : ''}</section>

   <section class="panel"><h2>Prescription</h2>
    <ul class="rx">${r.items.map((it, i) => { const n = DRUGS[it.drug].name; return `<li><h3>${n}</h3>
      <label>Dose<input data-edit="dose" data-i="${i}" value="${esc(it.dose)}"></label>
      <label>Directions<input data-edit="freq" data-i="${i}" value="${esc(it.freq)}"></label>
      <button type="button" class="bare" data-act="rm" data-i="${i}" aria-label="Remove ${n}">${icon('x')}</button>
      <label class="hindi" ${customFreq(it) ? '' : 'hidden'}>Directions in Hindi, printed for the patient<input lang="hi" data-edit="freqHi" data-i="${i}" value="${esc(it.freqHi || '')}" placeholder="डॉक्टर के निर्देश अनुसार"></label></li>`; }).join('') || '<li class="none">No medicines yet</li>'}</ul>
    <div class="add"><label for="add">Add a medicine</label><select id="add">${opts}</select><button type="button" data-act="add">Add</button></div></section>

   <section class="panel"><h2>Safety checks</h2>
    ${alerts.length ? `<ul class="alerts">${alerts.map((a) => { const stop = needsReason(a); return `<li class="${stop ? 'stop' : ''}"><h3>${stop ? icon('alert') : ''}<span>${esc(cap(a.title))}</span></h3><p class="sev">${cap(a.sev)}, ${a.type.toLowerCase()}</p><p>${esc(a.risk)}</p>
      ${stop ? `<label>Your reason for prescribing it anyway<textarea rows="2" data-reason="${esc(a.id)}" aria-describedby="why">${esc(r.reasons[a.id] || '')}</textarea></label>` : ''}</li>`; }).join('')}</ul>`
      : '<p class="none">No interaction, kidney, age or allergy alerts in the sample data</p>'}
    <div class="approve"><button type="button" class="primary" id="approve" data-act="approve" ${ready(alerts, r) ? '' : 'disabled'}>Approve and print</button><p id="why" aria-live="polite">${whyNot(alerts, r)}</p></div></section>
  </div><div>
   <section class="panel"><h2>What the patient sees</h2>
    <p>${released ? `${esc(short(p))} can read about ${esc(p.procedure)}` : `The ${esc(p.procedure)} explanation stays hidden until you release it`}</p>
    <button type="button" data-act="release">${released ? 'Withdraw the explanation' : 'Release to patient'}</button>
    ${teach ? `<p>Quiz: ${teach.score} of ${teach.total} correct${teach.missed.length ? `<br>Explain again: ${esc(teach.missed.join(', '))}` : ''}</p>` : ''}
    <ul class="plain links"><li><a href="#explain-${p.id}">Surgery explanation</a></li><li><a href="#intake-${p.id}">Pre-visit form</a></li><li><a href="#checkin-${p.id}">Recovery check-in</a></li></ul></section>
   <section class="panel"><h2>Check-ins after surgery</h2><ul class="log">${cis.slice().reverse().map((c) => { const f = redFlags(c); return `<li${f.length ? ' class="stop"' : ''}><time>${fmt(c.t)}</time>${f.length ? `<b>${esc(f.join(', '))}</b>` : `Pain ${c.pain} out of 10, nothing urgent`}</li>`; }).join('') || '<li class="none">None yet</li>'}</ul></section>
   <section class="panel"><h2>Approved versions</h2><ul class="log">${r.approved.slice().reverse().map((v) => `<li><time>${fmt(v.at)}</time><b>Version ${v.v}</b>${v.items.map((i) => `<span>${DRUGS[i.drug].name} ${esc(i.dose)}</span>`).join('')}<button type="button" class="link" data-act="reprint" data-v="${v.v}">Print again</button></li>`).join('') || '<li class="none">None yet</li>'}</ul></section>
  </div></div>`;
}

// ---------- patient views ----------
function explain(id) {
  const p = patient(id); if (!p) return missing;
  if (!state.released[p.id]) return `<h1 class="duo">${L('notReleased')}</h1>`;
  const pr = PROCEDURES[p.procedure], t = state.teach[p.id];
  const side = /right/i.test(p.symptoms.join(' ')) ? 'right' : 'left';
  const list = (v) => `<ul class="lines">${v.en.map((_, i) => `<li>${bi({ en: v.en[i], hi: v.hi[i] }, lang)}</li>`).join('')}</ul>`;
  return `<h1 class="duo">${bi(pr.title, lang)}</h1>
  <figure class="field pic">${anatomy(p.procedure, { sex: p.sex, side, lang })}<figcaption><h2>${L('where')}</h2>${L('facing')}</figcaption></figure>
  <section class="duo"><h2>${L('why')}</h2><p>${bi(pr.why, lang)}</p></section>
  <section class="duo"><h2>${L('what')}</h2><p>${bi(pr.what, lang)}</p></section>
  <section class="duo"><h2>${L('timeline')}</h2><ol class="days">${pr.timeline.map((s) => day(s, lang)).join('')}</ol></section>
  <section class="duo"><h2>${L('risks')}</h2>${list(pr.risks)}</section>
  <section class="duo call"><h2>${L('call')}</h2>${list(pr.call)}</section>
  <section class="duo"><h2>${L('glossary')}</h2>${Object.entries(pr.glossary).map(([w, d]) => `<details><summary>${esc(cap(w))}</summary><p>${bi(d, lang)}</p></details>`).join('')}</section>
  <section id="quiz" tabindex="-1"><h2 class="duo">${L('check')}</h2>${t ? `<div class="score"><b>${t.score} / ${t.total}</b>${L('correct')}</div>` : ''}
   <form id="teach">${pr.teach.map((q, i) => `<fieldset><legend>${bi(q.q, lang)}</legend><div class="opts">${q.opts.map((o, j) => `<label class="opt"><input type="radio" name="q${i}" value="${j}" required${t?.answers[i] === j ? ' checked' : ''}><span>${bi(o, lang)}</span></label>`).join('')}</div>
     ${t ? `<div class="mark ${t.answers[i] === q.ans ? 'ok' : 'stop'}">${icon(t.answers[i] === q.ans ? 'check' : 'alert')}${L(t.answers[i] === q.ans ? 'correct' : 'wrong')}</div>` : ''}</fieldset>`).join('')}
   <button class="primary big">${L('submit')}</button></form></section>`;
}

function intake(id) {
  const p = patient(id); if (!p) return missing;
  const v = state.intake[p.id] || {};
  return `<h1 class="duo">${L('intake')}</h1>${v.t ? `<div class="answer ok" id="done" tabindex="-1">${icon('check')}${L('sent')}</div>` : ''}
  <form id="intake" class="form">
   <label>${L('curMeds')}<textarea name="meds" rows="4">${esc(v.meds)}</textarea></label>
   <label>${L('sym')}<textarea name="sym" rows="3">${esc(v.sym)}</textarea></label>
   <label>${L('allergy')}<input name="allergy" value="${esc(v.allergy)}"></label>
   <button class="primary big">${L('send')}</button></form>`;
}

function checkin(id) {
  const p = patient(id); if (!p) return missing;
  const last = (state.checkins[p.id] || []).at(-1), bad = last && redFlags(last).length > 0;
  const pick = (name, opts, cls) => `<div class="opts ${cls}">${opts.map(([v, t]) => `<label class="opt"><input type="radio" name="${name}" value="${v}" required><span>${t}</span></label>`).join('')}</div>`;
  const yn = (k) => `<fieldset><legend>${L(k)}</legend>${pick(k, [[1, L('yes')], [0, L('no')]], '')}</fieldset>`;
  return `<h1 class="duo">${L('checkin')}</h1>
  ${last ? `<div class="answer ${bad ? 'stop' : 'ok'}" id="done" tabindex="-1">${icon(bad ? 'alert' : 'check')}${L(bad ? 'flagged' : 'ok')}</div>` : ''}
  <form id="checkin" class="form">
   <fieldset><legend>${L('pain')}</legend>${pick('pain', Array.from({ length: 11 }, (_, i) => [i, i]), 'scale')}<div class="ends">${L('painLow')}${L('painHigh')}</div></fieldset>
   ${yn('fever')}${yn('urine')}${yn('clots')}
   <button class="primary big">${L('send')}</button></form>`;
}

function auditView() {
  return `<h1>Audit log</h1><p>Every draft, override, approval, print and release in this demo, newest first</p>
  <div class="scroll" tabindex="0" role="region" aria-label="Audit log"><table class="audit"><thead><tr><th>Time</th><th>User</th><th>Patient</th><th>Action</th><th>Detail</th></tr></thead><tbody>
  ${state.audit.slice().reverse().map((a) => `<tr><td>${fmt(a.t)}</td><td>${esc(a.who)}</td><td>${esc(patient(a.patientId) ? short(patient(a.patientId)) : a.patientId)}</td><td>${esc(a.action)}</td><td>${esc(a.detail)}</td></tr>`).join('') || '<tr><td colspan="5" class="none">Nothing recorded yet</td></tr>'}</tbody></table></div>`;
}

// ---------- printing (always both languages) ----------
function printRx(p, ver) {
  printArea.innerHTML = `<div class="sheet">${sheet(p, ver, state.released[p.id])}</div>`;
  audit('Print opened', p.id, `Version ${ver.v}`);
  document.body.classList.add('preview');
  window.scrollTo(0, 0);
  document.querySelector('#pbar [data-p=close]').focus();
  openPrint();
}
function openPrint() { try { window.print(); } catch { /* the hosted viewer blocks printing; the preview stays open */ } }
function closePreview() {
  if (!document.body.classList.contains('preview')) return;
  document.body.classList.remove('preview');
  document.getElementById('approve')?.focus();
}
document.getElementById('pbar').addEventListener('click', (e) => {
  const a = e.target.closest('[data-p]')?.dataset.p;
  if (a === 'print') openPrint();
  if (a === 'close') closePreview();
});
addEventListener('keydown', (e) => { if (e.key === 'Escape') closePreview(); });

// ---------- events ----------
app.addEventListener('click', (e) => {
  const strip = e.target.closest('[data-pair]');
  if (strip) {
    document.getElementById('pair').innerHTML = pair(+strip.dataset.pair);
    app.querySelectorAll('[data-pair]').forEach((b) => b.setAttribute('aria-pressed', b === strip));
    return;
  }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const [, id] = route(), p = patient(id), r = p && state.rx[p.id];
  let focus = `[data-act="${b.dataset.act}"]`;
  switch (b.dataset.act) {
    case 'lang': lang = b.dataset.v; try { localStorage.setItem('uro-lang', lang); } catch { /* private mode */ } focus += `[data-v="${lang}"]`; break;
    case 'reset':
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Click again to erase all demo data'; return; }
      reset(); if (location.hash) { location.hash = ''; return; } break;
    case 'add': { const d = document.getElementById('add').value; if (!d) return; r.items.push(rxItem(d)); audit('Drug added to draft', p.id, d); focus = '#add'; break; }
    case 'rm': audit('Drug removed from draft', p.id, r.items[b.dataset.i].drug); r.items.splice(b.dataset.i, 1); focus = '#add'; break;
    case 'approve': {
      const alerts = checkAll(p, r.items.map((i) => i.drug));
      if (!ready(alerts, r)) return;
      alerts.filter(needsReason).forEach((a) => audit('Override', p.id, `${a.sev} ${a.title}: ${r.reasons[a.id]}`));
      const ver = { v: r.approved.length + 1, items: structuredClone(r.items), at: new Date().toISOString(), by: state.doctor, overrides: { ...r.reasons } };
      r.approved.push(ver); audit('Approved', p.id, `Version ${ver.v}: ${ver.items.map((i) => `${i.drug} ${i.dose}`).join(', ')}`);
      save(); render(); printRx(p, ver); return;
    }
    case 'reprint': printRx(p, r.approved.find((v) => v.v === +b.dataset.v)); return;
    case 'release': state.released[p.id] = !state.released[p.id]; audit(state.released[p.id] ? 'Explanation released' : 'Explanation withdrawn', p.id, p.procedure); break;
    default: return;
  }
  save(); refresh(focus);
});

app.addEventListener('input', (e) => {
  const [, id] = route(), p = patient(id), r = p && state.rx[p.id], el = e.target; if (!r) return;
  if (el.dataset.edit) {
    const it = r.items[el.dataset.i];
    it[el.dataset.edit] = el.value; save();
    if (el.dataset.edit === 'freq') el.closest('li').querySelector('.hindi').hidden = !customFreq(it);
  }
  if (el.dataset.reason) {
    r.reasons[el.dataset.reason] = el.value; save();
    const alerts = checkAll(p, r.items.map((i) => i.drug));
    document.getElementById('approve').disabled = !ready(alerts, r);
    document.getElementById('why').textContent = whyNot(alerts, r);
  }
});
app.addEventListener('change', (e) => {
  const [, id] = route(), el = e.target;
  const what = { dose: 'Dose', freq: 'Directions', freqHi: 'Hindi directions' }[el.dataset.edit];
  if (what) audit('Draft edited', id, `${DRUGS[state.rx[id].items[el.dataset.i].drug].name}, ${what.toLowerCase()}: ${el.value}`);
});

app.addEventListener('submit', (e) => {
  e.preventDefault();
  const [, id] = route(), p = patient(id), f = new FormData(e.target);
  let target = 'done';
  if (e.target.id === 'teach') {
    const qs = PROCEDURES[p.procedure].teach, answers = qs.map((_, i) => +f.get('q' + i));
    const missed = qs.filter((q, i) => answers[i] !== q.ans).map((q) => q.topic);
    state.teach[p.id] = { answers, score: qs.length - missed.length, total: qs.length, missed, t: new Date().toISOString() };
    audit('Quiz completed', p.id, `${qs.length - missed.length} of ${qs.length} correct`);
    target = 'quiz';
  } else if (e.target.id === 'intake') {
    state.intake[p.id] = { meds: f.get('meds'), sym: f.get('sym'), allergy: f.get('allergy'), t: new Date().toISOString() };
    audit('Pre-visit form received', p.id);
  } else if (e.target.id === 'checkin') {
    const c = { pain: +f.get('pain'), fever: f.get('fever') === '1', urine: f.get('urine') === '1', clots: f.get('clots') === '1', t: new Date().toISOString() };
    (state.checkins[p.id] ||= []).push(c);
    audit('Recovery check-in', p.id, redFlags(c).join(', ') || 'Nothing urgent');
  }
  save(); render();
  const el = document.getElementById(target);
  el?.focus({ preventScroll: true }); el?.scrollIntoView({ block: 'center' });
});

render();
