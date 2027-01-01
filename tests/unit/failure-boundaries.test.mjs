import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../../src/api/types/common.ts';
import { describeApiError, messageOf } from '../../src/api/describe-error.ts';
import { friendlyMessage, friendlyFieldMessage } from '../../src/api/error-text.ts';
import { normalizePage } from '../../src/api/pagination.ts';
import { billingErrorText } from '../../src/features/billing/errors.ts';
import { outcomeIsUnknown } from '../../src/features/playtest/errors.ts';
import { describeFailure } from '../../src/features/training-history/errors.ts';
import { tokenBalances, tokenUsage } from '../../src/features/billing/token-quota.ts';
import { splitUnits, tokenLimits, traineeTokenQuota } from '../../src/features/org-ai/quota-units.ts';

test('API and billing failures keep conflict, rate-limit and network meanings separate', () => {
  const conflict = new ApiError('English conflict', 412);
  assert.match(describeApiError(conflict, 'fallback'), /thay đổi/);
  assert.match(billingErrorText(conflict), /thay đổi/);
  assert.match(describeApiError(new ApiError('Busy', 429, {}, 7), 'fallback'), /7/);
  assert.equal(messageOf(new Error('English internal detail'), 'fallback'), 'fallback');
  assert.match(describeApiError(new TypeError('offline'), 'fallback'), /mạng/);
});

test('pagination accepts both backend envelopes and error text never echoes English', () => {
  assert.deepEqual(normalizePage({ items: [1, 2], totalCount: 1, page: 3 }, { pageSize: 10 }),
    { items: [1, 2], totalCount: 2, page: 3, pageSize: 10 });
  assert.equal(normalizePage({ items: ['x'], total: 7 }).totalCount, 7);
  assert.equal(normalizePage({ items: null }).totalCount, 0);
  assert.match(friendlyMessage(undefined, 429, 'Rate limited', 5), /5/);
  assert.ok(!friendlyMessage(undefined, 500, 'Internal server error').includes('Internal'));
  assert.match(friendlyFieldMessage('$.items[0].email', undefined, 'Invalid'), /Email/);
});

test('playtest retains retry identity only when execution outcome is uncertain', () => {
  assert.equal(outcomeIsUnknown(new TypeError('offline')), true);
  assert.equal(outcomeIsUnknown(new ApiError('server', 503)), true);
  assert.equal(outcomeIsUnknown(new ApiError('busy', 429)), true);
  assert.equal(outcomeIsUnknown(new ApiError('rejected', 400)), false);
  assert.equal(outcomeIsUnknown(new ApiError('conflict', 409)), false);
  assert.equal(describeFailure(new ApiError('forbidden', 403), 'detail').retryable, false);
  assert.equal(describeFailure(new ApiError('busy', 429, {}, 9), 'list').retryable, true);
});

test('only token balances count, even if the server advertises a retired policy', () => {
  const units = [{ quotaUnit: 'Tokens', available: 9 }, { quotaUnit: 'credit', available: 12 }, { quotaUnit: 'requests', available: 30 }];
  const limits = [
    { operation: 'Answer', quotaUnit: ' tokens ', policyActive: true },
    { operation: 'ScenarioDraft', quotaUnit: 'Requests', policyActive: true },
  ];
  assert.deepEqual(tokenBalances(units), [units[0]]);
  assert.deepEqual(splitUnits(units, limits), { inUse: [{ balance: units[0], operations: ['Answer'] }], unused: [] });
  assert.equal(splitUnits(units.slice(1), limits).inUse[0].balance.available, 0);
  assert.deepEqual(splitUnits(units, undefined), { inUse: [], unused: [units[0]] });
  assert.deepEqual(splitUnits(units, limits.slice(1)).inUse, []);
});

test('legacy, missing and unknown policies cannot submit or reserve in either audience', () => {
  for (const quotaUnit of ['requests', 'credit', 'luot-hoi', null, undefined, 'tokenized']) {
    const policy = { quotaUnit, policyActive: true, canSubmit: true, availableUnits: 30, estimatedReserve: 1, remainingUnits: 50 };
    const org = tokenLimits({ items: [policy] }).items[0];
    const trainee = traineeTokenQuota(policy);
    for (const result of [org, trainee]) {
      assert.equal(result.canSubmit, false);
      assert.equal(result.policyActive, false);
      assert.equal(result.estimatedReserve, null);
    }
    assert.equal(org.availableUnits, 0);
    assert.equal(trainee.remainingUnits, 0);
    assert.equal(policy.canSubmit, true);
  }
  const current = { quotaUnit: 'tokens', policyActive: true, canSubmit: false, availableUnits: 0, estimatedReserve: 8000 };
  assert.deepEqual(tokenLimits({ items: [current] }).items, [current]);
  assert.equal(traineeTokenQuota(current), current);
});

test('the usage meter excludes outstanding holds and a full release leaves it unchanged', () => {
  const before = { granted: 100000, consumed: 23000, reserved: 7000 };
  assert.deepEqual(tokenUsage(before), { used: 23000, percent: 23 });
  assert.deepEqual(tokenUsage({ ...before, reserved: 0 }), tokenUsage(before));
  assert.deepEqual(tokenUsage({ ...before, consumed: 25000, reserved: 0 }), { used: 25000, percent: 25 });
});
