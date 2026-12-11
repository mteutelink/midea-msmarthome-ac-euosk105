import {StateProtocolProfile} from './DeviceState';
import {EnergyDecodeMode} from './command/GetPowerUsageResponse';

export interface ModelProfile {
  family: 'c0' | 'bb';
  stateProfile: StateProtocolProfile;
  protocolVersion: number;
  energyFormat?: EnergyDecodeMode;
  model?: string;
  subtype?: number;
  source: 'default' | 'explicit' | 'observed';
  /** Explicit confirmation is required for experimental BB writes. */
  allowExperimentalWrites?: boolean;
  use7eTemperatures?: boolean;
}

export function resolveModelProfile(
  input: Partial<ModelProfile> = {},
): ModelProfile {
  const family = input.family ?? 'c0';
  if (!['c0', 'bb'].includes(family))
    throw new Error('Unknown protocol family');
  const protocolVersion = input.protocolVersion ?? 0;
  if (
    !Number.isInteger(protocolVersion) ||
    protocolVersion < 0 ||
    protocolVersion > 255
  )
    throw new Error('Invalid protocol version');
  const stateProfile = input.stateProfile ?? 'standard';
  if (!['standard', 'msmartAuxHeat'].includes(stateProfile))
    throw new Error('Unknown state profile');
  if (input.use7eTemperatures && input.model !== '22013279')
    throw new Error(
      '7E temperature override requires confirmed model 22013279',
    );
  if (input.allowExperimentalWrites && input.source !== 'explicit')
    throw new Error('Experimental writes require explicit model confirmation');
  return {
    ...input,
    family,
    stateProfile,
    protocolVersion,
    source: input.source ?? 'default',
  };
}

export function requireBBWrite(profile: ModelProfile): void {
  if (
    profile.family !== 'bb' ||
    profile.source !== 'explicit' ||
    profile.allowExperimentalWrites !== true
  )
    throw new Error(
      'BB writes require an explicitly confirmed experimental model profile',
    );
}
