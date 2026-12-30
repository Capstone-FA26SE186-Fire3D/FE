import test from 'node:test';
import assert from 'node:assert/strict';
import { includedTokens, tokenCosts, TOKEN_TOP_UPS, topUpEstimate } from '../../src/features/billing/token-pricing.ts';

test('the two included amounts cover the entire service term, not each month', () => {
  assert.equal(includedTokens('6'), 100000);
  assert.equal(includedTokens('12'), 250000);
  assert.equal(includedTokens('1'), null);
  assert.equal(includedTokens(''), null);
  assert.deepEqual(tokenCosts(250000), { typical: 24370, heavy: 41590 });
});

test('MCP estimates include a model reserve and a separate external fee, once', () => {
  assert.deepEqual(tokenCosts(1000000), { typical: 72900 * 1.2 + 10000, heavy: 105300 * 1.2 + 40000 });
  assert.deepEqual(TOKEN_TOP_UPS.map(({ tokens, amount }) => [tokens, amount,
    topUpEstimate('tokens', String(tokens), String(amount))]), [
    [100000, 29000, { typical: 19252, heavy: 12364 }],
    [500000, 119000, { typical: 70260, heavy: 35820 }],
    [1000000, 219000, { typical: 121520, heavy: 52640 }],
  ]);
});

test('a manual pre-tax price can break even or fall below cost', () => {
  assert.deepEqual(topUpEstimate('tokens', '1000000', '97480'), { typical: 0, heavy: -68880 });
  assert.deepEqual(topUpEstimate('tokens', '100000', '10000'), { typical: 252, heavy: -6636 });
});

test('no estimates for old policies or incomplete and invalid numeric input', () => {
  for (const unit of ['requests', 'credit', undefined]) assert.equal(topUpEstimate(unit, '100000', '29000'), null);
  for (const value of ['', '0', '1.2', '-1', '1e3', '9007199254740992']) {
    assert.equal(topUpEstimate('tokens', value, '29000'), null);
    assert.equal(topUpEstimate('tokens', '100000', value), null);
  }
});
