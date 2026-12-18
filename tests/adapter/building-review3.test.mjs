import test from 'node:test';
import assert from 'node:assert/strict';
import { buildingsApi } from '../../src/features/buildings/api.ts';
import { emptyForm, buildingFormToInput, formFromBuilding } from '../../src/features/buildings/building-form-model.ts';
import { mockFetch } from '../support/fixtures.mjs';

test('catalogs and auditable confirmation preserve codes, source pins, concurrency and retry identity', async t => {
  const calls = mockFetch(t);
  await buildingsApi.categories('token');
  await buildingsApi.categories('token', true);
  await buildingsApi.updateCategory('token', 'School', { label: 'School label', isActive: true, ruleKey: 'School' }, '"3"');
  await buildingsApi.provinces('token');
  await buildingsApi.wards('token', '01');
  await buildingsApi.facilityConfirmations('token', 'building', 'revision');
  const input = { sourceRevisionId: 'revision', sourceAttemptId: 'attempt', reason: 'Checked manually' };
  await buildingsApi.confirmFacility('token', 'building', input, '"source-v3"', 'confirm-intent');
  assert.equal(calls[0].url.pathname, '/api/building-categories');
  assert.equal(calls[1].url.pathname, '/api/admin/building-categories');
  assert.equal(calls[2].headers.get('if-match'), '"3"');
  assert.equal(calls[4].url.searchParams.get('provinceCode'), '01');
  assert.equal(calls[5].url.searchParams.get('revisionId'), 'revision');
  assert.equal(calls[6].headers.get('if-match'), '"source-v3"');
  assert.equal(calls[6].headers.get('idempotency-key'), 'confirm-intent');
  assert.deepEqual(JSON.parse(calls[6].body), input);
  assert.ok(calls.every(call => call.headers.get('authorization') === 'Bearer token'));
});

test('replacement save preserves legacy location, coordinates and all declaration data, missing area stays null', () => {
  const building = { id: 'b', name: 'School', buildingType: 'School', totalFloors: 3, location: { id: 'loc', address: 'Street', city: 'Legacy city', district: 'Legacy district', latitude: 10, longitude: 20, geojson: '{}', provinceCode: '01', wardCode: '00001' }, contact: { id: 'c', contactName: 'Owner', contactRole: null, phone: '114', email: null, isPrimary: true }, floorAreaSquareMeters: null, emergencyContacts: [] };
  const form = formFromBuilding(building);
  const input = buildingFormToInput({ ...form, provinceCode: '02', wardCode: '' }, building);
  assert.equal(input.location.provinceCode, '02');
  assert.equal(input.location.wardCode, null);
  assert.equal(input.location.district, 'Legacy district');
  assert.equal(input.location.latitude, 10);
  assert.equal(input.contact.contactName, 'Owner');
  assert.equal(input.floorAreaSquareMeters, null);
  assert.equal(buildingFormToInput({ ...emptyForm, name: 'draft', buildingType: 'School' }).floorAreaSquareMeters, null);
});
