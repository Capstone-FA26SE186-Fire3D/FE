import test from 'node:test';
import assert from 'node:assert/strict';
import { apiClient } from '../../src/api/client.ts';
import { describeApiError } from '../../src/api/describe-error.ts';
import { billingApi } from '../../src/features/billing/api.ts';
import { describeLearnError } from '../../src/features/admin-learn/errors.ts';
import { describeLibraryError } from '../../src/features/library/errors.ts';
import { json, mockFetch, replace } from '../support/fixtures.mjs';

test('HTTP failure exposes one trace and only redacted routing metadata', async (t) => {
  const events = [];
  replace(t, globalThis, 'window', { dispatchEvent: (event) => events.push(event.detail) });
  mockFetch(t, () => json({ traceId: 'TEST-UX-1230', email: 'private@example.test', message: 'private text' }, 503));
  await assert.rejects(apiClient.request('/api/buildings/private-id/revisions?token=secret', {
    headers: { Authorization: 'Bearer abc' }, json: { text: 'private chat' }
  }), error => {
    assert.match(describeApiError(error, ''), /TEST-UX-1230/);
    for (const describe of [describeLearnError, describeLibraryError]) {
      assert.doesNotMatch(describe(error, 'list').message, /trùng|mã thao tác/);
      assert.match(describe(error, 'list').message, /TEST-UX-1230/);
    }
    return true;
  });
  assert.deepEqual(events, [{ operation: 'POST /api/buildings/:id/revisions', route: '/api/buildings/:id/revisions', status: 503, traceId: 'TEST-UX-1230' }]);
});

test('service history includes paid buildings on later pages', async (t) => {
  const calls = mockFetch(t, ({url}) => {
    const page = Number(url.searchParams.get('page'));
    return json({ page, pageSize: 1, total: 2, items: [{ id: 'e'+page, buildingId: 'b'+page }] });
  });
  const result = await billingApi.listServiceHistory('mock');
  assert.deepEqual(result.items.map(row => row.buildingId), ['b1','b2']);
  assert.equal(calls.length, 2);
});

test('a failed second page cannot become a partial service history', async (t) => {
  mockFetch(t, ({url}) => url.searchParams.get('page') === '1'
    ? json({ page: 1, pageSize: 1, total: 2, items: [{ id: 'e1' }] }) : json({}, 503));
  await assert.rejects(billingApi.listServiceHistory('mock'), { status: 503 });
});
