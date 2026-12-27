import test from 'node:test';
import assert from 'node:assert/strict';
import { blockerTexts, categoryFormOf, categoryRulesOf, groupText, parseVietnameseNumber, ruleRows, safeSourceUrl, validateCategoryForm } from '../../src/features/buildings/category-form-model.ts';
import { isBuildingTypeCode } from '../../src/features/buildings/data/building-types.ts';

const form = (patch = {}) => ({
  label: 'Khách sạn', calculation: 'FloorsOrArea', group1Floors: '7', group1Area: '3.000', group2Floors: '3', group2Area: '500',
  document: 'Nghị định 105/2025/NĐ-CP', section: 'Phụ lục II, mục 19', effectiveDate: '2025-07-01', sourceUrl: 'https://example.test/105.pdf', scopeNote: 'Khách sạn, nhà nghỉ.', ...patch,
});

test('areas are read the Vietnamese way and ambiguous text is refused, not guessed', () => {
  assert.deepEqual(['3000', '3.000', '10.000.000', '3.000,5'].map(parseVietnameseNumber), [3000, 3000, 10_000_000, 3000.5]);
  assert.deepEqual(['3.5', '3,000', '3.00', '-1', '1e3', ''].map(parseVietnameseNumber), [null, null, null, null, null, null]);
});
test('a complete form is valid and becomes the request body', () => {
  assert.deepEqual(validateCategoryForm(form()), {});
  const rules = categoryRulesOf(form());
  assert.deepEqual([rules.group1, rules.group2], [{ floors: 7, areaSquareMeters: 3000 }, { floors: 3, areaSquareMeters: 500 }]);
  assert.deepEqual(categoryFormOf('Khách sạn', rules), form());
});
test('every group 2 threshold must be lower than group 1', () => {
  assert.ok(validateCategoryForm(form({ group2Floors: '7' })).group2Floors);
  assert.ok(validateCategoryForm(form({ group2Area: '3000' })).group2Area);
});
test('area-only categories ignore storeys and send null', () => {
  const area = form({ calculation: 'AreaOnly', group1Floors: '', group2Floors: '' });
  assert.deepEqual(validateCategoryForm(area), {});
  const rules = categoryRulesOf(area);
  assert.equal(rules.group1.floors, null);
  assert.equal(groupText(rules, 'group1'), 'Từ 3.000 m²');
});
test('an empty form reports every required field and only https sources pass', () => {
  assert.equal(Object.keys(validateCategoryForm(categoryFormOf())).length, 10);
  assert.ok(validateCategoryForm(form({ sourceUrl: 'http://example.test/a.pdf' })).sourceUrl);
  assert.equal(safeSourceUrl('javascript:alert(1)'), null);
});
test('rows and blockers read as plain Vietnamese, unknown codes included', () => {
  assert.equal(ruleRows(categoryRulesOf(form())).find((row) => row.key === 'effectiveDate').value, '01/07/2025');
  assert.deepEqual(blockerTexts({ activationBlockers: ['NotApproved', 'X', 'Y'] }), ['Chuyên viên PCCC chưa duyệt.', 'Còn điều kiện khác chưa đạt.']);
  assert.deepEqual([isBuildingTypeCode('Hotel'), isBuildingTypeCode('Chung cư')], [true, false]);
});
