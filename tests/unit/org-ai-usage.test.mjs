import test from 'node:test';
import assert from 'node:assert/strict';
import { modelTokenCounts, requestUsage } from '../../src/features/org-ai/request-usage.ts';

const request = { status: 'Succeeded', quotaUnit: 'tokens', reservedUnits: 5000, consumedUnits: 3400 };

test('only the final charge affects the displayed balance, including tool and history tokens once', () => {
  const usage = requestUsage({ ...request, technicalUsage: { inputTokens: 3000, outputTokens: 400, toolTokens: 500, historyTokens: 1000 } });
  assert.equal(usage.summary, 'Đã tính 3.400 token · Trả lại 1.600 token');
  assert.equal(requestUsage({ ...request, consumedUnits: 5000 }).unused, null);
});

test('confirmed technical failures release the hold even with a legacy null consumption', () => {
  const failed = requestUsage({ ...request, status: 'Failed', consumedUnits: null });
  assert.equal(failed.charged, '0 token');
  assert.equal(failed.summary, 'Không trừ hạn mức · Trả lại 5.000 token');
  assert.equal(requestUsage({ ...request, status: 'Failed', consumedUnits: 1 }).charged, '1 token');
});

test('before settlement and during reconciliation a hold is neither a charge nor a refund', () => {
  for (const status of ['Accepted', 'Processing', 'NeedsReconcile']) {
    const usage = requestUsage({ ...request, status, consumedUnits: null });
    assert.equal(usage.charged, 'Chưa chốt');
    assert.equal(usage.label, 'Tạm giữ 5.000 token');
    assert.equal(usage.unused, null);
  }
});

test('missing evidence and safety rejections use the actual settlement, including historical charges', () => {
  for (const resultType of ['InsufficientEvidence', 'RejectedBySafetyGate']) {
    const row = { ...request, resultType, technicalUsage: { inputTokens: 20, outputTokens: 10 } };
    assert.equal(requestUsage({ ...row, consumedUnits: 0 }).label, 'Không trừ hạn mức');
    assert.equal(requestUsage(row).charged, '3.400 token');
    assert.equal(requestUsage({ ...row, consumedUnits: null }).unused, null);
  }
});

test('legacy units and incomplete responses cannot be mistaken for free tokens', () => {
  assert.equal(requestUsage({ ...request, quotaUnit: 'requests', reservedUnits: 1, consumedUnits: 1 }).summary, 'Hạn mức cũ');
  assert.equal(requestUsage({ ...request, quotaUnit: 'credit', status: 'NeedsReconcile' }).summary, 'Hạn mức cũ · Chờ đối soát');
  for (const consumedUnits of [NaN, -1, undefined, '0', 0.5]) {
    assert.equal(requestUsage({ ...request, consumedUnits }).charged, 'Chưa có số liệu');
  }
  assert.equal(requestUsage({ ...request, reservedUnits: undefined }).unused, null);
});

test('technical counts require an explicit nonnegative pair, independent of customer billing', () => {
  const pair = { inputTokens: 37, outputTokens: 0 };
  assert.deepEqual(modelTokenCounts({ ...pair, extra: 'private' }), pair);
  for (const bad of [null, {}, [], { inputTokens: 0 }, { ...pair, inputTokens: '3' }, { ...pair, outputTokens: -1 }]) {
    assert.equal(modelTokenCounts(bad), null);
  }
});
