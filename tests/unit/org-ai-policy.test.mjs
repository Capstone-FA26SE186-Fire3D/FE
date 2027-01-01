import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePolicy } from '../../src/features/org-ai/policy-form.ts';
import { traineeBlock } from '../../src/features/org-ai/trainee.ts';
import { formatQuota, packageQuotaLabel } from '../../src/features/billing/format.ts';

const form = {
  reserveUnits: '500', maxInputChars: '4000', maxSources: '10', dailyUnits: '1500',
  effectiveFrom: '', effectiveUntil: '',
};

test('organization policies always use tokens and omit a stale trainee budget', () => {
  for (const operation of ['Answer', 'ScenarioDraft']) {
    const { input } = validatePolicy({ ...form, operation, quotaUnit: 'requests' });
    assert.deepEqual(input, {
      operation, quotaUnit: 'tokens', reserveUnits: 500, maxInputChars: 4000, maxSources: 10,
    });
  }
});

test('a trainee daily budget must cover at least one token reservation', () => {
  const trainee = { ...form, operation: 'TraineeAnswer' };
  const low = validatePolicy({ ...trainee, dailyUnits: '499' });
  assert.ok(low.errors.dailyUnits);
  assert.equal(low.input, undefined);
  const { input } = validatePolicy({ ...trainee, dailyUnits: '500' });
  assert.equal(input.quotaUnit, 'tokens');
  assert.equal(input.dailyUnits, input.reserveUnits);
});

test('an invalid period blocks creation and a valid period preserves the instants', () => {
  const draft = { ...form, operation: 'ScenarioDraft', effectiveFrom: '2027-01-01T07:00:00+07:00' };
  assert.ok(validatePolicy({ ...draft, effectiveUntil: draft.effectiveFrom }).errors.effectiveUntil);
  const { input } = validatePolicy({ ...draft, effectiveUntil: '2027-01-02T07:00:00+07:00' });
  assert.equal(input.effectiveFrom, '2027-01-01T00:00:00.000Z');
  assert.equal(input.effectiveUntil, '2027-01-02T00:00:00.000Z');
});

test('old or unknown quotas never expose raw codes, amounts or invented tokens', () => {
  for (const code of ['requests', 'luot-hoi', 'credit', 'OldUnit']) {
    assert.equal(formatQuota(100000000, code), 'Hạn mức cũ');
    assert.equal(packageQuotaLabel(100000000, code), 'Chưa cấu hình token');
  }
  assert.equal(formatQuota(20, 'tokens'), '20 token');
  assert.equal(formatQuota(20, null), 'Chưa xác định');
});

test('package cards use the catalog amount only when its token policy is confirmed', () => {
  assert.equal(packageQuotaLabel(100000000, undefined), 'Chưa xác nhận hạn mức token');
  assert.equal(packageQuotaLabel(0, 'tokens'), 'Không kèm token');
  assert.equal(packageQuotaLabel(100000, 'tokens'), '100.000 token cho toàn bộ thời hạn gói');
  assert.equal(packageQuotaLabel(250000, ' TOKENS '), '250.000 token cho toàn bộ thời hạn gói');
  assert.equal(packageQuotaLabel(500, 'tokens'), '500 token cho toàn bộ thời hạn gói');
});

test('a positive remaining balance can still be too small for a trainee question', () => {
  const quota = {
    policyActive: true, canSubmit: false, blockedByAssessment: false, quotaUnit: 'tokens',
    remainingUnits: 499, estimatedReserve: 500, resetsAt: '2026-12-30T17:00:00Z',
  };
  assert.match(traineeBlock(quota).title, /không đủ/);
  assert.match(traineeBlock({ ...quota, blockedByAssessment: true }).title, /bài đánh giá/);
  assert.equal(traineeBlock({ ...quota, remainingUnits: 500, canSubmit: true }), null);
});
