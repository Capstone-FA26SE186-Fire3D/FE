import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTemplates, newTemplateCode, templateCounts, categoryForTemplate, templateHours, templatePrefix } from '../../src/features/admin-library/template-catalog.ts';
import { libraryAdminApi, parseItem } from '../../src/features/library/api.ts';
import { describeLibraryError } from '../../src/features/library/errors.ts';
import { apiClient } from '../../src/api/client.ts';
import { ApiError } from '../../src/api/types/common.ts';

const signal = new AbortController().signal;
const published = (id, workingHours) => ({ id, kind: 'ScenarioTemplate', status: 'Published', payload: { state: { workingHours } } });

test('groups existing PC06 codes and keeps a generated family stable through rename', () => {
  assert.equal(templatePrefix('Apartment'), 'TPL-PC06-CC-');
  assert.equal(templatePrefix('School'), 'TPL-PC06-TH-');
  const code = 'C' + 'ab'.repeat(16);
  const generated = newTemplateCode(code);
  assert.ok(generated.startsWith(templatePrefix(code)));
  assert.match(generated, /^[A-Z0-9_-]{1,80}$/);
  assert.notEqual(generated, newTemplateCode(code));
});

test('time comes from the published payload, never from a name or an unknown value', () => {
  assert.equal(templateHours(null), null);
  assert.equal(templateHours({ name: 'Trong giờ', payload: {} }), null);
  assert.equal(templateHours(published('x', 'Day')), null);
  assert.equal(templateHours(published('x', 'OffHours')), 'OffHours');
});

const categories = { items: [{code:'Apartment'}, {code:'School'}] };
const entry = (id, hours, isActive = true) => ({
  id, code: 'TPL-PC06-CC-' + id, kind: 'ScenarioTemplate', isActive, latestPublished: published(id, hours),
});

test('legacy totals use distinct active items from all pages, not old releases, drafts or unknown hours', async t => {
  const first = entry('a', 'InHours');
  first.versions = [published('old','OffHours')];
  const items = [first, entry('b','OffHours'), entry('c','InHours',false),
    { ...entry('d','InHours'), latestPublished: null }, entry('e','Other'), first];
  t.mock.method(libraryAdminApi, 'listItems', async (_, q) => {
    assert.equal(q.isActive, true);
    assert.equal(q.kind, 'ScenarioTemplate');
    return { items: items.slice(2*q.page-2, 2*q.page), page: q.page, pageSize: 2, total: items.length };
  });
  const result = templateCounts(categories, await loadTemplates('admin', signal, true));
  assert.deepEqual(result.get('Apartment'), {inHours:1,offHours:1});
  assert.deepEqual(result.get('School'), {inHours:0,offHours:0});
  assert.equal(templateCounts(categories).size, 0);
});

test('category ID overrides the legacy code, explicit unassigned items stay unassigned', () => {
  const item = entry('x', 'InHours');
  assert.equal(categoryForTemplate(parseItem({...item, buildingCategoryCode:'School'}),categories),'School');
  assert.equal(categoryForTemplate(parseItem({...item, buildingCategoryCode:null}),categories),null);
  assert.equal(categoryForTemplate(item, {...categories,supportsTemplateCategories:true}),null);
  assert.equal(categoryForTemplate(item, categories),'Apartment');
});

test('server counts are authoritative, missing and corrupt counts remain unknown', () => {
  const counts = templateCounts({supportsTemplateCategories:true,items:[
    {code:'Apartment',templateCounts:{inHours:5,offHours:0}},
    {code:'School',templateCounts:{inHours:-1,offHours:1}}, {code:'Hotel'}
  ]},[entry('a','OffHours')]);
  assert.deepEqual([...counts],[['Apartment',{inHours:5,offHours:0}]]);
});

test('new contract posts the category on the item and keeps publishing separate', async t => {
  const item = {kind:'ScenarioTemplate', code:'TPL-PC06-CC-AB', buildingCategoryCode:'Apartment'};
  t.mock.method(apiClient,'requestWithMeta',async (url,opts) => {
    assert.equal(url,'/api/admin/library/items');
    assert.equal(opts.method,'POST');
    assert.deepEqual(opts.json,item);
    assert.equal(opts.idempotencyKey,'attempt');
    return {headers:new Headers(), data:{...item,id:'sample'}};
  });
  assert.equal((await libraryAdminApi.createItem('token',item,'attempt')).data.buildingCategoryCode, 'Apartment');
  assert.match(describeLibraryError(new ApiError('Conflict',409,undefined,undefined,'TEMPLATE_IN_USE')).message,/cùng khung giờ/);
});
