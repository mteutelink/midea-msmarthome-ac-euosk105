// Protocol field descriptions: midea-local AC message.py, frozen audit ref 6fcfdaa.
export type AlternateSnapshot = Record<string, number | boolean>;

function bit(value: number, mask: number): boolean {
  return (value & mask) !== 0;
}

function temp(raw: number, decimal: number): number | undefined {
  if (raw === 255 || decimal > 9) return undefined;
  const base = (raw - 50) / 2;
  return decimal === 0
    ? base
    : Math.trunc(base) + ((base < 0 ? -1 : 1) * decimal) / 10;
}

/** Decodes notifications separately; never substitutes them for an expected C0 reply. */
export function decodeAlternateState(body: Buffer): AlternateSnapshot {
  if (!Buffer.isBuffer(body) || body.length < 1)
    throw new Error('Empty alternate state');
  const out: AlternateSnapshot = {};
  if (body[0] === 0xa0) {
    if (body.length < 15) throw new Error('Truncated A0');
    Object.assign(out, {
      powerOn: bit(body[1], 1),
      targetTemperature:
        12 + ((body[1] & 62) >> 1) + (bit(body[1], 64) ? 0.5 : 0),
      operationalMode: body[2] >> 5,
      fanSpeed: body[3] & 127,
      swingMode: body[7] & 15,
      powerSaving: bit(body[8], 8),
      comfortSleep: body[8] & 3,
      smartEye: bit(body[9], 1),
      dryFunction: bit(body[9], 4),
      auxHeat: bit(body[9], 8),
      anionMode: bit(body[9], 32),
      ecoMode: bit(body[9], 16),
      sleepMode: bit(body[10], 1),
      naturalWind: bit(body[10], 64),
      pmv: (body[11] >> 4) * 0.5 - 3.5,
      comfortMode: bit(body[14], 1),
      displayOn: (body[14] & 112) !== 112,
      turboMode: bit(body[8], 32) || bit(body[10], 2),
    });
    if (body.length >= 17) out.freshFilterUsed = body.readUInt16LE(15);
    if (body.length >= 22) out.freezeProtectionMode = bit(body[21], 128);
    if (body.length >= 26) out.freshFilterTotal = body.readUInt16LE(24);
    return out;
  }
  if (body[0] === 0xa1) {
    if (body.length < 18) throw new Error('Truncated A1');
    out.currentWorkMinutes =
      body.readUInt16BE(9) * 1440 + body[11] * 60 + body[12];
    const d = body.length >= 19 ? body[18] : 0;
    const i = temp(body[13], d & 15),
      o = temp(body[14], d >> 4);
    if (i !== undefined) out.indoorTemperature = i;
    if (o !== undefined) out.outdoorTemperature = o;
    if (body[17] > 0 && body[17] <= 100) out.indoorHumidity = body[17];
    return out;
  }
  throw new Error('Unknown alternate state family');
}

export function decode7eTemperatures(
  data: Buffer,
  model: string,
): AlternateSnapshot {
  if (model !== '22013279')
    throw new Error('7E temperatures require confirmed model 22013279');
  if (data.length < 42) throw new Error('Truncated 7E temperature property');
  let target = 11.5 + (data[1] & 63) / 2 + (bit(data[1], 64) ? 0.5 : 0);
  if (target < 10 || target > 40) target = (data[3] - 50) / 2;
  const indoor = (data[40] - 50) / 2 + data[41] / 10;
  if (target < 10 || target > 40 || indoor < 10 || indoor > 40 || data[41] > 9)
    throw new Error('Invalid 7E temperatures');
  return {
    targetTemperature: target,
    indoorTemperature: Math.round(indoor * 10) / 10,
  };
}
