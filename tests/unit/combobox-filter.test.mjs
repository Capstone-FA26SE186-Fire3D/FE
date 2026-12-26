import test from 'node:test';
import assert from 'node:assert/strict';
import { limitedGroups } from '../../src/components/ui/combobox-filter.ts';

test('searches all 356 IFC parts before limiting the visible rows, with or without Vietnamese accents', () => {
  const items = Array.from({ length: 356 }, (_, i) => ({
    value: String(i + 1), label: `Cửa ${i + 1}`, keywords: ['IfcDoor', `door_${i + 1}`],
  }));
  const groups = [{ name: 'Cùng tầng', items }];
  assert.equal(limitedGroups(groups, '', 200)[0].items.length, 200);
  for (const query of ['cua 356', 'CỬA 356', 'door_356']) {
    assert.deepEqual(limitedGroups(groups, query, 200)[0].items, [items[355]]);
  }
  assert.deepEqual(limitedGroups(groups, 'Tường', 200), []);
  assert.equal(limitedGroups(groups, 'Tường'), groups);
});
