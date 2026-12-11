const {test} = require('node:test');
const assert = require('node:assert/strict');
const {describeDiscoveryFrame, discoverTelemetry} = require('../dist');

function frame(payload) {
  return Buffer.concat([
    Buffer.alloc(10),
    Buffer.from(payload),
    Buffer.alloc(2),
  ]);
}

test('captures C1 and notification payloads without assigning unknown meanings', () => {
  assert.deepEqual(describeDiscoveryFrame(frame([0xc1, 0, 0, 0x46, 123])), {
    family: 'c1',
    group: 6,
    length: 5,
    payloadHex: 'c10000467b',
  });
  assert.deepEqual(describeDiscoveryFrame(frame([0xa5, 7])), {
    family: 'a5',
    length: 2,
    payloadHex: 'a507',
  });
  assert.throws(() => describeDiscoveryFrame(Buffer.alloc(12)), /Truncated/);
});
test('rejects invalid groups before issuing a request', async () => {
  await assert.rejects(discoverTelemetry({}, [16]), /between 0 and 15/);
  await assert.rejects(discoverTelemetry({}, [1.5]), /between 0 and 15/);
});
test('reports matching and unrelated responses and stops on transport failure', async () => {
  let calls = 0;
  const device = {
    deviceContext: {id: 123},
    lanConnection: {
      executeCommand: async () => {
        calls++;
        if (calls === 1) return [frame([0xc1, 0, 0, 0x46]), frame([0xa6, 1])];
        if (calls === 2) return [frame([0xc1, 0, 0, 0x41])];
        throw new Error('timeout');
      },
    },
  };
  const result = await discoverTelemetry(device, [6, 6, 8, 9, 10]);
  assert.deepEqual(
    result.map(r => [r.group, r.status]),
    [
      [6, 'returned'],
      [8, 'not-returned'],
      [9, 'error'],
    ],
  );
  assert.equal(result[0].frames[1].family, 'a6');
  assert.equal(calls, 3);
});

test('validation decodes the captured response itself and retains raw bytes', () => {
  const {describeValidationFrame} = require('../dist');
  const f = frame([0xc1, 0x21, 1, 0x47, 0, 0, 0, 0, 0, 0, 0xfc, 0]);
  const v = describeValidationFrame(f);
  assert.equal(v.decoded.legacy.outdoorUnitPower, 252);
  assert.equal(v.payloadHex, 'c1210147000000000000fc00');
  assert.equal(
    describeValidationFrame(frame([0xc1, 0x21, 1, 0x46])).decoded,
    undefined,
  );
});
