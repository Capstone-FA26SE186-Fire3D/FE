import test from 'node:test';
import assert from 'node:assert/strict';
import { buildingAddress } from '../../src/features/buildings/building-address.ts';
test('modern address resolves verified parents and never reuses historic city/district as current ward', () => {
  const location = { address: 'Street', city: 'Old city', district: 'Old district', provinceCode: '01', wardCode: '001' };
  const provinces = { items: [{ code: '01', name: 'Verified province' }] };
  const wards = { items: [{ code: '001', name: 'Verified ward', provinceCode: '01' }] };
  assert.equal(buildingAddress(location, provinces, wards), 'Street, Verified ward, Verified province');
  assert.equal(buildingAddress(location), 'Street, Mã phường / xã 001, Mã tỉnh 01');
  assert.equal(buildingAddress(location, provinces, { items: [{ code: '001', name: 'Wrong parent', provinceCode: '02' }] }).includes('Wrong parent'), false);
  assert.equal(buildingAddress({ address: 'Street', city: 'Old city', district: 'Old district' }), 'Street, Old district, Old city');
});
