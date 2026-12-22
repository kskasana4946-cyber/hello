import { SEED_PATIENTS } from './data.js';

const KEY = 'uro-app-v1';
const fresh = () => ({ patients: structuredClone(SEED_PATIENTS), rx: {}, audit: [], checkins: {}, teach: {}, intake: {}, released: {}, doctor: 'Dr. Demo (Urology)' });

export let state = load();
function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || fresh(); } catch { return fresh(); }
}
export const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} };
export function reset() { state = fresh(); save(); }

/** Append-only audit trail. */
export function audit(action, patientId, detail = '') {
  state.audit.push({ t: new Date().toISOString(), who: state.doctor, action, patientId, detail });
  save();
}
export const patient = (id) => state.patients.find((p) => p.id === id);
