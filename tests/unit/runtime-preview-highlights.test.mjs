import test from 'node:test';
import assert from 'node:assert/strict';
import { nodeNamesFor } from '../../src/features/buildings/runtime-preview-highlights.ts';
test('raw GLB GlobalIds absent from the current semantic mapping never highlight', () => {
  assert.deepEqual([...nodeNamesFor(['raw-global-id'], [])], []);
  assert.deepEqual([...nodeNamesFor(['raw-global-id'], null)], []);
  assert.deepEqual([...nodeNamesFor(['mapped-id', 'raw-global-id'], [{ ifcGlobalId: 'mapped-id', nodeId: 'current-node' }, { ifcGlobalId: 'other', nodeId: 'other-node' }])], ['current-node']);
});
