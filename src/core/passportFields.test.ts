import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyPassportFields, lacksMeasurementDate, passportFieldDisplay, passportFieldsFor } from './passportFields';

test('a measured pressure or flow needs its date', () => {
  assert.equal(lacksMeasurementDate('fire_hydrant', { flow_lps: '20' }), true);
  assert.equal(lacksMeasurementDate('fire_hydrant', { measured_pressure_kpa: '400', measurement_date: '2026-12-28' }), false);
  assert.equal(lacksMeasurementDate('fire_hydrant', { nominal_pressure_kpa: '400' }), false);
  assert.equal(lacksMeasurementDate('water_network', { flow_lps: '20' }), false);
});

test('a choice is stored as the server names it and shown in words', () => {
  const field = passportFieldsFor('fire_hydrant').find((f) => f.key === 'installation_type')!;
  const passport = applyPassportFields({}, 'fire_hydrant', { installation_type: 'underground' });
  assert.equal(passport.installation_type, 'underground');
  assert.equal(passportFieldDisplay('uz', field, passport.installation_type), 'Yer osti');
  assert.equal(passportFieldDisplay('uz', field, 'old text'), 'old text');
});
