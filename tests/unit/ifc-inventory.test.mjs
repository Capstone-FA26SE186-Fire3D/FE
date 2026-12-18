import test from 'node:test';
import assert from 'node:assert/strict';
import { workerInventory } from '../../src/features/buildings/ifc-inventory.ts';

const summary = (patch = {}) => ({ revisionId: 'rev', isCurrentAttempt: true, issueCode: 'IFC_INVENTORY_SUMMARY', processingAttemptId: 'attempt', evidence: { schemaVersion: 'fet3d.ifc-inventory/1', source: 'worker', counts: { storeys: 3, spaces: 20001, doors: 40, stairs: 1, stairFlights: 2, ramps: 1, rampFlights: 0 }, lists: { spaces: { sourceCount: 20001, emittedCount: 20000, limit: 20000, complete: false }, portals: { sourceCount: 44, emittedCount: 44, limit: 20000, complete: true } }, mapping: { missingGeometryCount: 2, missingSemanticCount: 1 } }, ...patch });
test('worker inventory uses full source counts, preserves separate classes and reports truncation', () => {
  const result = workerInventory([summary()], 'rev', 'attempt');
  assert.equal(result.counts.spaces, 20001);
  assert.equal(result.counts.stairs, 1);
  assert.equal(result.counts.stairFlights, 2);
  assert.equal(result.lists.spaces.complete, false);
});
test('legacy, wrong revision/attempt, obsolete or malformed evidence stays unknown', () => {
  for (const issue of [summary({ revisionId: 'other' }), summary({ isCurrentAttempt: false }), summary({ processingAttemptId: 'old' }), summary({ evidence: {} }), summary({ evidence: { ...summary().evidence, counts: { stairs: -1 } } })]) assert.equal(workerInventory([issue], 'rev', 'attempt'), null);
  assert.equal(workerInventory([], 'rev'), null);
});
test('unknown mapping quality never discards verified source totals or invents zeros', () => {
  const issue = summary(); issue.evidence.mapping = { missingGeometryCount: null, missingSemanticCount: null };
  const result = workerInventory([issue], 'rev', 'attempt');
  assert.equal(result.counts.spaces, 20001); assert.equal(result.mapping.missingGeometryCount, null);
});
