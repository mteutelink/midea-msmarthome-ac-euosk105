import {Device} from '../Device';
import {FRAME_TYPE} from '../MideaConstants';
import {LANCommand} from './LANCommand';
import {ModelProfile, requireBBWrite} from '../ModelProfile';
export type BBGroup = 0x10 | 0x11 | 0x30;
export type BBState = Record<string, number | boolean>;
const modes = [0, 3, 1, 2, 4, 5];

const has = (byte: number, mask: number) => (byte & mask) !== 0;

/** The AA subprotocol body has its own length, CRC and checksum; no serial byte. */
export function bbRequest(
  group: number,
  data: Buffer = Buffer.alloc(0),
): Buffer {
  if (
    ![0x10, 0x11, 0x30, 0x20, 0xc0, 0xab].includes(group) ||
    data.length > 230
  )
    throw new Error('Invalid BB command');
  return Buffer.concat([
    Buffer.from([0xaa, 8 + data.length, 0, 255, 255, group]),
    data,
  ]);
}

export function decodeBBResponse(body: Buffer, expected: BBGroup): BBState {
  if (!Buffer.isBuffer(body) || body.length < 8 || body[0] !== 0xbb)
    throw new Error('Invalid BB response');
  const group = body[5];
  if (
    group !== expected &&
    !(expected === 0x11 && [0x20, 0xf1].includes(group))
  )
    throw new Error('Unexpected BB group');
  // Caller passes data excluding the two inner checksum bytes.
  const b = body.subarray(6),
    r: BBState = {};
  if (expected === 0x11) {
    if (b.length < 8) throw new Error('Truncated BB basic state');
    const mode = modes.indexOf(b[5] + 1),
      target = (b[6] - 30) / 2;
    if (mode < 0 || target < 12 || target > 43.5 || b[7] > 102)
      throw new Error('Invalid BB basic state');
    Object.assign(r, {
      powerOn: has(b[0], 1),
      dryFunction: has(b[0], 16),
      turboMode: has(b[0], 32),
      auxHeat: has(b[1], 64),
      sleepMode: has(b[2], 128),
      followMe: has(b[4], 64),
      operationalMode: mode,
      targetTemperature: target,
      fanSpeed: b[7],
    });
    if (b.length >= 26) {
      r.timer = has(b[25], 4);
      r.ecoMode = has(b[25], 64);
    }
    if (b.length >= 48) {
      r.freshAirOn = has(b[45], 1);
      r.freshAirExhaustOn = has(b[45], 2);
      if (b[46] <= 100) r.freshAirSpeed = b[46];
      if (b[47] <= 100) r.freshAirExhaustSpeed = b[47];
    }
  } else if (expected === 0x10) {
    if (b.length < 9) throw new Error('Truncated BB indoor state');
    const t = b.readInt16LE(7) / 100;
    if (t >= -50 && t <= 100) r.indoorTemperature = t;
    if (b.length >= 31 && b[30] > 0 && b[30] <= 100) r.indoorHumidity = b[30];
    if (b.length >= 81) r.sn8Flag = b[80] === 0x31;
  } else {
    if (b.length < 7) throw new Error('Truncated BB outdoor state');
    const t = b.readInt16LE(5) / 100;
    if (t >= -60 && t <= 100) r.outdoorTemperature = t;
    if (b.length >= 12) {
      r.targetCompressorFrequency = b[10];
      r.compressorFrequency = b[11];
    }
  }
  return r;
}

export class BBQueryCommand extends LANCommand {
  constructor(
    device: Device,
    private readonly group: BBGroup,
    version = 0,
  ) {
    super(device, bbRequest(group), FRAME_TYPE.REQUEST, 'subprotocol', version);
  }

  async execute(): Promise<BBState> {
    const frames: Buffer[] = await super.execute();
    const frame = frames.find(
      f => f.length >= 19 && f[10] === 0xbb && f[15] === this.group,
    );
    if (!frame) throw new Error('Matching BB response not returned');
    return decodeBBResponse(frame.subarray(10, -3), this.group);
  }
}

/** Experimental full-state SET; requires a fresh complete basic read. No defaults for unknown fields. */
export function encodeBBSet(state: BBState): Buffer {
  const required = [
    'powerOn',
    'dryFunction',
    'turboMode',
    'auxHeat',
    'sleepMode',
    'followMe',
    'ecoMode',
    'timer',
    'sn8Flag',
  ];
  if (required.some(k => typeof state[k] !== 'boolean'))
    throw new Error('Incomplete BB state');
  const mode = state.operationalMode,
    target = state.targetTemperature,
    fan = state.fanSpeed;
  if (
    typeof mode !== 'number' ||
    !Number.isInteger(mode) ||
    mode < 1 ||
    mode > 5 ||
    typeof target !== 'number' ||
    target < 16 ||
    target > 30 ||
    !Number.isInteger(target * 2) ||
    typeof fan !== 'number' ||
    !Number.isInteger(fan) ||
    fan < 0 ||
    fan > 102
  )
    throw new Error('Invalid BB settings');
  const b = Buffer.alloc(37);
  b[0] =
    2 |
    (state.powerOn ? 1 : 0) |
    (state.powerOn && state.dryFunction ? 16 : 0) |
    (state.turboMode ? 32 : 0);
  b[1] = state.auxHeat ? 64 : 128;
  b[2] = state.sleepMode ? 128 : 0;
  b[4] = state.followMe ? 64 : 0;
  b[5] = modes[mode] - 1;
  b[6] = target * 2 + 30;
  b[7] = fan;
  b[8] = 50;
  b[15] = 1;
  b[16] = 1;
  b[18] = 1;
  b[19] = (target - 1) * 2 + 50;
  b[21] = b[6];
  b[22] = 50;
  b[23] = 102;
  b[25] = (state.ecoMode ? 64 : 0) | (state.sn8Flag && state.timer ? 4 : 0);
  b[36] = 8;
  return b;
}

export function encodeBBFreshAir(
  on: boolean,
  speed: number,
  exhaust = false,
): Buffer {
  if (
    typeof on !== 'boolean' ||
    !Number.isInteger(speed) ||
    speed < 1 ||
    speed > 100
  )
    throw new Error('Invalid BB fresh-air value');
  const b = Buffer.alloc(96);
  b[1] = b[2] = b[11] = 1;
  b[12] = 192;
  b[13] = 2;
  b[14] = 84;
  const mask = exhaust ? 8 : 4;
  b[21] = mask;
  b[22] = on ? mask : 0;
  b[exhaust ? 71 : 70] = 128 | speed;
  b[95] = -b.subarray(12, 95).reduce((a, v) => a + v, 0) & 255;
  return b;
}

class BBWrite extends LANCommand {
  constructor(
    device: Device,
    group: number,
    body: Buffer,
    profile: ModelProfile,
  ) {
    requireBBWrite(profile);
    super(
      device,
      bbRequest(group, body),
      FRAME_TYPE.SET,
      'subprotocol',
      profile.protocolVersion,
    );
  }
}

export async function setBBState(
  device: Device,
  profile: ModelProfile,
  changes: Partial<BBState>,
): Promise<BBState> {
  requireBBWrite(profile);
  const allowed = [
    'powerOn',
    'operationalMode',
    'targetTemperature',
    'fanSpeed',
    'dryFunction',
    'turboMode',
    'auxHeat',
    'sleepMode',
    'followMe',
    'ecoMode',
  ];
  if (Object.keys(changes).some(k => !allowed.includes(k)))
    throw new Error('Unsupported BB change');
  const basic = await new BBQueryCommand(
    device,
    0x11,
    profile.protocolVersion,
  ).execute();
  const indoor = await new BBQueryCommand(
    device,
    0x10,
    profile.protocolVersion,
  ).execute();
  const target = {...basic, ...indoor, ...changes} as BBState;
  await new BBWrite(device, 0x20, encodeBBSet(target), profile).execute();
  const actual = await new BBQueryCommand(
    device,
    0x11,
    profile.protocolVersion,
  ).execute();
  if (Object.entries(changes).some(([k, v]) => actual[k] !== v))
    throw new Error('BB state readback did not confirm change');
  return actual;
}

export async function setBBFreshAir(
  device: Device,
  profile: ModelProfile,
  on: boolean,
  speed: number,
  exhaust = false,
): Promise<BBState> {
  requireBBWrite(profile);
  const onKey = exhaust ? 'freshAirExhaustOn' : 'freshAirOn',
    speedKey = exhaust ? 'freshAirExhaustSpeed' : 'freshAirSpeed';
  const before = await new BBQueryCommand(
    device,
    0x11,
    profile.protocolVersion,
  ).execute();
  if (
    typeof before[onKey] !== 'boolean' ||
    typeof before[speedKey] !== 'number'
  )
    throw new Error('BB fresh-air support not confirmed');
  await new BBWrite(
    device,
    0xc0,
    encodeBBFreshAir(on, speed, exhaust),
    profile,
  ).execute();
  const actual = await new BBQueryCommand(
    device,
    0x11,
    profile.protocolVersion,
  ).execute();
  if (actual[onKey] !== on || (on && actual[speedKey] !== speed))
    throw new Error('BB fresh-air readback failed');
  return actual;
}

/** Service request only: no reliable universal readback; acknowledgement does not prove reset. */
export async function requestBBFilterReset(
  device: Device,
  profile: ModelProfile,
  serviceConfirmed: boolean,
): Promise<{confirmed: false}> {
  requireBBWrite(profile);
  if (serviceConfirmed !== true)
    throw new Error('Filter service confirmation required');
  await new BBWrite(device, 0xab, Buffer.from([0xc0, 1]), profile).execute();
  return {confirmed: false};
}
