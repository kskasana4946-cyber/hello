import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAll, canApprove, diff, redFlags } from './rules.js';
import { SEED_PATIENTS } from './data.js';

const [ramesh, sunil, priya, kamla] = SEED_PATIENTS;

test('tadalafil with nitrate is contraindicated and blocks approval', () => {
  const a = checkAll(ramesh, ['tadalafil']);
  assert.equal(a[0].sev, 'contraindicated');
  assert.equal(canApprove(a, {}), false);
  assert.equal(canApprove(a, { [a[0].id]: 'Nitrate stopped by cardiology on 1 Dec' }), true);
});

test('diclofenac flags renal (eGFR 38) and interactions, not ciprofloxacin', () => {
  const a = checkAll(sunil, ['diclofenac']);
  assert.ok(a.some((x) => x.type === 'Kidney' && x.sev === 'moderate'));
  assert.ok(a.some((x) => x.id === 'int:diclofenac|sertraline'));
  assert.ok(!a.some((x) => x.title.includes('ciprofloxacin')));
});

test('allergy class match', () => {
  const a = checkAll(sunil, ['ciprofloxacin']);
  assert.ok(a.some((x) => x.type === 'Allergy' && x.sev === 'contraindicated'));
});

test('nitrofurantoin fine at eGFR 95, flagged at 40', () => {
  assert.equal(checkAll(priya, ['nitrofurantoin']).length, 0);
  assert.ok(checkAll(kamla, ['nitrofurantoin']).some((x) => x.type === 'Kidney'));
});

test('existing med pairs are not re-flagged', () => {
  assert.ok(!checkAll(ramesh, ['finasteride']).some((x) => x.type === 'Interaction'));
});

test('diff and red flags', () => {
  assert.ok(diff(ramesh).some((x) => x.text.includes('isosorbide')));
  assert.deepEqual(redFlags({ fever: true, urine: false, pain: 9, clots: false }), ['Fever', 'Not passing urine', 'Pain 9 out of 10']);
});
