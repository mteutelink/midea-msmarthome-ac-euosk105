import {Device} from '../Device';
import {FRAME_TYPE} from '../MideaConstants';
import {LANCommand} from './LANCommand';
import {GetTelemetryResponse, TelemetryGroup} from './GetTelemetryCommand';
import {GetPowerUsageResponse, EnergyDecodeMode} from './GetPowerUsageResponse';

export interface DiscoveryFrame {
  family: string;
  group?: number;
  length: number;
  payloadHex: string;
  decoded?: Record<string, unknown>;
  decodeError?: string;
}

/** Appliance payloads only: no LAN envelope, credentials or device ID. */
export function describeDiscoveryFrame(frame: Buffer): DiscoveryFrame {
  if (!Buffer.isBuffer(frame) || frame.length < 13)
    throw new Error('Truncated discovery frame');
  const payload = frame.subarray(10, -2);
  return {
    family: payload[0].toString(16).padStart(2, '0'),
    ...(payload[0] === 0xc1 && payload.length >= 4
      ? {group: payload[3] & 15}
      : {}),
    length: payload.length,
    payloadHex: payload.toString('hex'),
  };
}

export function describeValidationFrame(frame: Buffer): DiscoveryFrame {
  const result = describeDiscoveryFrame(frame);
  if (result.family !== 'c1') return result;
  try {
    if (result.group === 4) {
      const modes: EnergyDecodeMode[] = [
        'bcd',
        'binary',
        'binary100',
        'mixed',
        'bcdEnergyBinaryPower',
      ];
      const candidates: Record<string, unknown> = {};
      for (const mode of modes) {
        try {
          const v = new GetPowerUsageResponse(frame, mode);
          candidates[mode] = {
            totalEnergy: v.totalEnergy,
            currentEnergy: v.currentEnergy,
            realTimePower: v.realTimePower,
          };
        } catch {
          candidates[mode] = null;
        }
      }
      result.decoded = {energyCandidates: candidates};
    } else if ([0, 1, 2, 3, 5, 7, 11].includes(result.group ?? -1)) {
      const group = result.group as TelemetryGroup;
      result.decoded = {legacy: new GetTelemetryResponse(frame, group).values};
      if (group === 5)
        result.decoded.experimentalGroup5 = new GetTelemetryResponse(
          frame,
          group,
          {experimentalGroup5: true},
        ).values;
    }
  } catch {
    result.decodeError = 'Unsupported or invalid decoder input';
  }
  return result;
}

class DiscoveryQuery extends LANCommand {
  constructor(
    device: Device,
    group: number,
    private readonly validation = false,
  ) {
    super(
      device,
      Buffer.from([0x41, 0x21, 1, 0x40 | group, 0, 1]),
      FRAME_TYPE.REQUEST,
    );
  }

  public async execute(): Promise<DiscoveryFrame[]> {
    const frames: Buffer[] = await super.execute();
    return frames.map(
      this.validation ? describeValidationFrame : describeDiscoveryFrame,
    );
  }
}

export interface DiscoveryResult {
  group: number;
  at: string;
  status: 'returned' | 'not-returned' | 'error';
  frames: DiscoveryFrame[];
}

/**
 * Explicit, experimental read-only C1 queries. No background polling.
 * Unknown groups are not interpreted. Stop on transport failure; never retry.
 * Notifications are recorded only if returned alongside a query.
 */
export async function discoverTelemetry(
  device: Device,
  groups: readonly number[] = [0, 1, 2, 3, 5, 7, 11],
  validation = false,
): Promise<DiscoveryResult[]> {
  if (
    !groups.length ||
    groups.some(g => !Number.isInteger(g) || g < 0 || g > 15)
  )
    throw new Error('Discovery groups must be integers between 0 and 15');
  const results: DiscoveryResult[] = [];
  for (const group of new Set(groups)) {
    const at = new Date().toISOString();
    try {
      const frames = await new DiscoveryQuery(
        device,
        group,
        validation,
      ).execute();
      results.push({
        group,
        at,
        status: frames.some(f => f.family === 'c1' && f.group === group)
          ? 'returned'
          : 'not-returned',
        frames,
      });
    } catch {
      results.push({group, at, status: 'error', frames: []});
      break;
    }
  }
  return results;
}
