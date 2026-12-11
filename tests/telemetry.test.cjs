const {test} = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../dist');

function frame(group, n) {
  const p = Buffer.alloc(n);
  p[0] = 0xc1;
  p[3] = 0x40 | group;
  return Buffer.concat([Buffer.alloc(10), p, Buffer.alloc(2)]);
}

test('diagnostic groups decode distinct fields and validate response identity/length', () => {
  let f = frame(1, 15);
  f[14] = 60;
  f[20] = 80;
  f[22] = 90;
  f[24] = 100;
  let v = new lib.GetTelemetryResponse(f, 1).values;
  assert.equal(v.compressorFrequency, 60);
  assert.equal(v.indoorTemperature, 25);
  assert.equal(v.outdoorCoilTemperature, 20);
  assert.equal(v.dischargePipeTemperature, 100);
  f = frame(2, 9);
  f[14] = 10;
  f[15] = 9;
  f[18] = 0x10;
  v = new lib.GetTelemetryResponse(f, 2).values;
  assert.equal(v.indoorFanSpeed, 72);
  assert.equal(v.waterPumpRunning, true);
  f = frame(7, 12);
  f.writeUInt16LE(1250, 20);
  assert.equal(
    new lib.GetTelemetryResponse(f, 7).values.outdoorUnitPower,
    1250,
  );
  f = frame(0, 19);
  f.writeUInt16BE(2, 14);
  f[16] = 3;
  assert.equal(new lib.GetTelemetryResponse(f, 0).values.poweredHours, 51);
  f = frame(11, 13);
  f[19] = 40;
  f[22] = 60;
  v = new lib.GetTelemetryResponse(f, 11).values;
  assert.equal(v.horizontalSwingAngle, 40);
  assert.equal(v.verticalSwingAngle, 60);
  assert.throws(() => new lib.GetTelemetryResponse(f, 1), /Truncated|group/);
  assert.throws(
    () => new lib.GetTelemetryResponse(frame(3, 4), 3),
    /Truncated/,
  );
});
test('energy formats are explicit and do not silently infer ambiguous encodings', () => {
  const f = frame(4, 19);
  f.writeUInt32BE(12345, 14);
  f.writeUIntBE(2345, 26, 3);
  assert.equal(
    new lib.GetPowerUsageResponse(f, 'binary100').totalEnergy,
    123.45,
  );
  assert.equal(new lib.GetPowerUsageResponse(f, 'binary').totalEnergy, 1234.5);
  f.set([0, 1, 23, 45], 14);
  assert.equal(new lib.GetPowerUsageResponse(f, 'mixed').totalEnergy, 123.45);
  f.set([0, 1, 0x23, 0x45], 14);
  assert.equal(
    new lib.GetPowerUsageResponse(f, 'bcdEnergyBinaryPower').totalEnergy,
    123.45,
  );
  assert.equal(
    new lib.GetPowerUsageResponse(f, 'bcdEnergyBinaryPower').realTimePower,
    234.5,
  );
  f[14] = 100;
  assert.throws(() => new lib.GetPowerUsageResponse(f, 'mixed'), /mixed/);
});

test('energy frame selection keeps voltage, outdoor power and realtime power separate', () => {
  const voltage = frame(1, 25);
  voltage[18] = 227;
  const outdoor = frame(7, 25);
  outdoor.writeUInt16LE(902, 20);
  const energy = frame(4, 19);
  energy.writeUIntBE(9500, 26, 3);
  assert.equal(
    new lib.GetTelemetryResponse(voltage, 1).values.compressorVoltage,
    227,
  );
  assert.equal(
    new lib.GetTelemetryResponse(outdoor, 7).values.outdoorUnitPower,
    902,
  );
  const selected = lib.GetPowerUsageResponse.selectFrame([
    voltage,
    outdoor,
    frame(4, 8),
    energy,
  ]);
  assert.equal(
    new lib.GetPowerUsageResponse(selected, 'binary100').realTimePower,
    950,
  );
  assert.throws(
    () => lib.GetPowerUsageResponse.selectFrame([voltage, outdoor]),
    /not returned/,
  );
});

// Captured AA70 payloads exclude CRC and outer checksum; reconstruct the
// envelope for parser tests. This is not a capture of the original wire CRC.
function capturedGroup5(hex) {
  const p = Buffer.from(hex, 'hex');
  let crc = 0;
  for (const byte of p) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0x8c : 0);
  }
  const header = Buffer.alloc(10);
  header[0] = 0xaa;
  header[1] = p.length + 11;
  header[2] = 0xac;
  const f = Buffer.concat([header, p, Buffer.from([crc, 0])]);
  f[f.length - 1] =
    -f.subarray(1, -1).reduce((sum, byte) => sum + byte, 0) & 255;
  return f;
}

test('experimental Q11 group 5 layout decodes captured AA70 payloads without confusing target and actual fan speeds', () => {
  const samples = [
    ['c1210145005af51e000000000000db0900bf9a0063', 0, 0],
    ['c1210145005af51e5f0000000001db0900bf9a008e', 760, 64],
    ['c1210145005af51e5f0000000000db0900bf9a000b', 760, 0],
  ];
  for (const [hex, target, seconds] of samples) {
    const f = capturedGroup5(hex);
    const v = new lib.GetTelemetryResponse(f, 5, {experimentalGroup5: true})
      .values;
    assert.equal(v.targetOutdoorFanSpeed, target);
    assert.equal(v.compressorCurrentRuntime, seconds);
    assert.equal(v.compressorCumulativeHours, 2523);
    assert.equal(v.defrostPhase, 0);
    assert.equal(v.outdoorFanSpeed, undefined);
    const legacy = new lib.GetTelemetryResponse(f, 5).values;
    assert.equal(legacy.outdoorFanSpeed, target);
    assert.equal(legacy.compressorCurrentRuntime, undefined);
  }
});
test('experimental group 5 rejects corrupt or short envelopes and unknown sentinel values', () => {
  const f = capturedGroup5('c1210145005af51e5f0000000001db0900bf9a008e');
  f[f.length - 2] ^= 1;
  f[f.length - 1] =
    -f.subarray(1, -1).reduce((sum, byte) => sum + byte, 0) & 255;
  const opts = {experimentalGroup5: true};
  assert.equal(
    new lib.GetTelemetryResponse(f, 5, opts).values.compressorCumulativeHours,
    undefined,
  );
  assert.equal(
    new lib.GetTelemetryResponse(frame(5, 11), 5, opts).values
      .targetOutdoorFanSpeed,
    undefined,
  );
  const p = Buffer.from('c1210145005af51e5f0000000001db0900bf9a008e', 'hex');
  p[10] = 4;
  p.writeUInt16LE(65535, 14);
  const v = new lib.GetTelemetryResponse(
    capturedGroup5(p.toString('hex')),
    5,
    opts,
  ).values;
  assert.equal(v.defrostPhase, null);
  assert.equal(v.compressorCumulativeHours, null);
});
