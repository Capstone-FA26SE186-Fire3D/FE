import test from 'node:test';
import assert from 'node:assert/strict';
import { organizationGuide } from '../../src/features/org-ai/floating/organization-guide.ts';

const guide = (path, tab = '', sub = '') => organizationGuide('/workspace/' + path, tab, sub);

test('only the scenario area offers draft requests', () => {
  for (const path of ['buildings/a/scenarios', 'buildings/a/scenarios/b', 'buildings/a/scenarios/b/versions']) {
    assert.equal(guide(path).kind, 'draft', path);
  }
  assert.equal(guide('buildings/a', 'scenarios').kind, 'draft');
  for (const path of ['ai', 'buildings', 'buildings/a', 'buildings/a/infrastructure/i', 'ifc', 'library', 'profile', 'support', 'other']) {
    assert.equal(guide(path).kind, 'answer', path);
  }
  assert.equal(guide('buildings/a', 'ifc', 'infrastructure').title, guide('buildings/a/infrastructure/i').title);
  assert.notEqual(guide('buildings/a', 'ifc').title, guide('buildings/a', 'access').title);
  assert.equal(guide('buildings/a/scenarios', 'ifc').kind, 'answer');
});

test('payments and reports provide local help even with misleading query parameters', () => {
  for (const path of ['billing', 'billing/return', 'analytics']) {
    assert.equal(guide(path, 'scenarios').kind, 'help');
  }
  assert.equal(guide('buildings/a', 'services').kind, 'help');
  assert.equal(guide('buildings/a/scenarios', 'services').kind, 'help');
});
