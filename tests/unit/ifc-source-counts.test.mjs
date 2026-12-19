import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSceneScan, buildScenarioSuggestion, classifyIfcType } from '../../src/features/ifc-scan/scan-suggestions.ts';
test('browser inventory separates stair classes and ramps while preserving scenario anchors', () => {
  const names = ['IFCSPACE', 'IFCDOOR', 'IFCSTAIR', 'IFCSTAIRFLIGHT', 'IFCSTAIRFLIGHT', 'IFCRAMP', 'IFCRAMPFLIGHT'];
  const elements = names.map((typeName, expressID) => ({ expressID, typeName, kind: classifyIfcType(typeName), bounds: null }));
  const scan = buildSceneScan('synthetic.ifc', 'IFC4', elements);
  assert.deepEqual(scan.sourceCounts, { stairs: 1, stairFlights: 2, ramps: 1, rampFlights: 1 });
  assert.deepEqual(scan.suggestion, buildScenarioSuggestion(elements));
  assert.equal(scan.suggestion.anchors.find(item => item.kind === 'exit').typeName, 'IFCDOOR');
});
