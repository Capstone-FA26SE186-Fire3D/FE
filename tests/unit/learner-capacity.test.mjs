import assert from 'node:assert/strict';
import test from 'node:test';
import { conflictingPackageTerm, learnerLimitText } from '../../src/features/billing/learner-capacity.ts';

test('the limit covers the whole selected term, including the 18-learner demo package', () => {
  assert.equal(learnerLimitText(18, 12), 'Tối đa 18 học viên trong cả 12 tháng');
  assert.equal(learnerLimitText(100000, 6), 'Tối đa 100.000 học viên trong cả 6 tháng');
  assert.equal(learnerLimitText(null, 12), 'Chưa xác định giới hạn học viên');
});

test('an upgrade proposes a total rather than a new term or additional learners', () => {
  assert.equal(learnerLimitText(25, 12, true), 'Giới hạn đề xuất sau nâng cấp: 25 học viên');
});

test('only explicit conflicting durations are flagged', () => {
  for (const name of ['Building một tháng', 'Gói 1 tháng', 'Gói SÁU THÁNG']) {
    assert.equal(conflictingPackageTerm(name, 12), true);
  }
  for (const name of ['Gói 12 tháng', 'Gói mười hai tháng', 'TEST_MONTH_01', 'Gói 18 học viên']) {
    assert.equal(conflictingPackageTerm(name, 12), false);
  }
});
