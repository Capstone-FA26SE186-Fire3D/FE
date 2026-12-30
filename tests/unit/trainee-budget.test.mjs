import test from 'node:test';
import assert from 'node:assert/strict';
import { TRAINEE_TOKEN_SUGGESTION, traineeBudget, traineeDemand } from '../../src/features/org-ai/trainee-budget.ts';
import { validatePolicy } from '../../src/features/org-ai/policy-form.ts';
import { traineeBlock } from '../../src/features/org-ai/trainee.ts';

const scenario = { activeLearners: 1000, activeDays: 30, tokensPerLearnerDay: 8000 };

test('only personal token settings enter the new policy payload', () => {
  const amount = String(TRAINEE_TOKEN_SUGGESTION);
  const { input } = validatePolicy({ operation: 'TraineeAnswer', dailyUnits: amount, reserveUnits: amount,
    maxInputChars: '2000', maxSources: '5', effectiveFrom: '', effectiveUntil: '' });
  assert.deepEqual(input, { operation: 'TraineeAnswer', dailyUnits: 8000, reserveUnits: 8000,
    maxInputChars: 2000, maxSources: 5, quotaUnit: 'tokens' });
});

test('the preview takes the lower of 5% monthly revenue and available platform funds', () => {
  assert.equal(traineeBudget('service', '10000019', ''), 500000);
  assert.equal(traineeBudget('service', '10000000', '275000'), 275000);
  assert.equal(traineeBudget('service', '10000000', '0'), 0);
  assert.equal(traineeBudget('service', '0', '1000'), 0);
  assert.equal(traineeBudget('test', '700000', '0'), 700000);
  assert.equal(traineeBudget('test', '', '50000'), null);
  assert.equal(traineeBudget('service', '0.5', ''), null);
  assert.equal(traineeBudget('service', '10000000', '-1'), null);
});

test('shared budget exhaustion does not claim the trainee has no tokens or promise a daily reset', () => {
  const quota = { policyActive: true, canSubmit: false, remainingUnits: 8000, quotaUnit: 'tokens',
    estimatedReserve: 8000, blockedByBudget: true, resetsAt: '2026-12-30T17:00:00Z' };
  const block = traineeBlock(quota);
  assert.equal(block.reason, 'budget');
  assert.doesNotMatch(block.text, /làm mới/);
  assert.match(traineeBlock({ ...quota, blockedByAssessment: true }).title, /bài đánh giá/);
  assert.equal(traineeBlock({ ...quota, blockedByBudget: false, canSubmit: true }), null);
  const short = traineeBlock({ ...quota, blockedByBudget: false, remainingUnits: 5500 });
  assert.match(short.text, /5\.500 tokens.*8\.000 tokens/);
});

test('a thousand daily users can consume substantially more than a single training day', () => {
  const estimate = traineeDemand(scenario);
  assert.deepEqual(estimate.daily, { typical: 779840, heavy: 1330880 });
  assert.deepEqual(estimate.monthly, { typical: 23395200, heavy: 39926400 });
  assert.deepEqual(traineeDemand({ ...scenario, activeDays: 1 }).monthly, estimate.daily);
});

test('estimate pools token usage before rounding to whole VND', () => {
  assert.equal(traineeDemand({ ...scenario, activeLearners: 10000, tokensPerLearnerDay: 1 }).daily.heavy, 1664);
});

test('a missing, fractional or unsafe input never produces an apparent zero bill', () => {
  for (const invalid of [{ activeDays: 32 }, { activeDays: 0 }, { activeLearners: -1 }, { activeLearners: 2.5 },
    { tokensPerLearnerDay: NaN }, { tokensPerLearnerDay: 100000001 }, { activeLearners: Number.MAX_SAFE_INTEGER }]) {
    assert.equal(traineeDemand({ ...scenario, ...invalid }), null);
  }
});
