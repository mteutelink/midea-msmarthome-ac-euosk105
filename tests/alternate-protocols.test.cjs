const {test} = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../dist');
test('BB read query and bounds', () => {
  assert.equal(lib.bbRequest(0x10).toString('hex'), 'aa0800ffff10');
  assert.throws(() => lib.bbRequest(0xff), /Invalid/);
  const b = Buffer.alloc(6 + 48);
  b[0] = 0xbb;
  b[5] = 0x11;
  b[6] = 1;
  b[11] = 0;
  b[12] = 74;
  b[13] = 60;
  b[31] = 64;
  b[51] = 1;
  b[52] = 50;
  const s = lib.decodeBBResponse(b, 0x11);
  assert.equal(s.powerOn, true);
  assert.equal(s.operationalMode, 2);
  assert.equal(s.targetTemperature, 22);
  assert.equal(s.freshAirSpeed, 50);
  assert.equal(s.ecoMode, true);
  assert.throws(() => lib.decodeBBResponse(b, 0x10), /Unexpected/);
});
test('BB temperatures and missing fields', () => {
  const b = Buffer.alloc(15);
  b[0] = 0xbb;
  b[5] = 0x10;
  b.writeInt16LE(2150, 13);
  assert.deepEqual(lib.decodeBBResponse(b, 0x10), {indoorTemperature: 21.5});
  const o = Buffer.alloc(18);
  o[0] = 0xbb;
  o[5] = 0x30;
  o.writeInt16LE(-550, 11);
  o[16] = 42;
  o[17] = 40;
  assert.equal(lib.decodeBBResponse(o, 0x30).outdoorTemperature, -5.5);
});
test('alternate notification and model-specific 7E', () => {
  const a = Buffer.alloc(19);
  a[0] = 0xa1;
  a[13] = 94;
  a[14] = 255;
  a[17] = 55;
  a[18] = 3;
  const s = lib.decodeAlternateState(a);
  assert.equal(s.indoorTemperature, 22.3);
  assert.equal(s.indoorHumidity, 55);
  assert.equal(s.outdoorTemperature, undefined);
  const b = Buffer.alloc(42);
  b[1] = 21;
  b[40] = 94;
  b[41] = 3;
  assert.deepEqual(lib.decode7eTemperatures(b, '22013279'), {
    targetTemperature: 22,
    indoorTemperature: 22.3,
  });
  assert.throws(() => lib.decode7eTemperatures(b, 'other'), /confirmed/);
});
test('experimental BB writes fail closed without explicit profile', () => {
  assert.throws(
    () =>
      lib.requireBBWrite(
        lib.resolveModelProfile({family: 'bb', source: 'observed'}),
      ),
    /explicitly/,
  );
  assert.throws(
    () =>
      lib.resolveModelProfile({family: 'bb', allowExperimentalWrites: true}),
    /explicit/,
  );
  assert.doesNotThrow(() =>
    lib.requireBBWrite(
      lib.resolveModelProfile({
        family: 'bb',
        source: 'explicit',
        allowExperimentalWrites: true,
      }),
    ),
  );
  assert.throws(() => lib.encodeBBSet({powerOn: true}), /Incomplete/);
  const state = {
    powerOn: true,
    dryFunction: false,
    turboMode: false,
    auxHeat: false,
    sleepMode: false,
    followMe: false,
    ecoMode: true,
    timer: false,
    sn8Flag: false,
    operationalMode: 2,
    targetTemperature: 22,
    fanSpeed: 60,
  };
  const b = lib.encodeBBSet(state);
  assert.equal(b.length, 37);
  assert.equal(b[5], 0);
  assert.equal(b[6], 74);
  assert.equal(b[25], 64);
});
test('BB fresh air has bounded speed and inner control checksum', () => {
  const b = lib.encodeBBFreshAir(true, 50);
  assert.equal(b.length, 96);
  assert.equal(b[21], 4);
  assert.equal(b[22], 4);
  assert.equal(b[70], 178);
  assert.equal(b.subarray(12).reduce((s, v) => s + v, 0) & 255, 0);
  assert.throws(() => lib.encodeBBFreshAir(true, 101), /Invalid/);
});
