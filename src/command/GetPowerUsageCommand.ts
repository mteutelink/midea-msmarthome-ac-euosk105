'use strict';

import {FRAME_TYPE} from '../MideaConstants';
import {Device} from '../Device';
import {_LOGGER} from '../Logger';
import {GetPowerUsageResponse, EnergyDecodeMode} from './GetPowerUsageResponse';
import {LANCommand} from './LANCommand';

export class GetPowerUsageCommand extends LANCommand {
  constructor(
    device: Device,
    private readonly decodeMode: EnergyDecodeMode = 'bcd',
  ) {
    super(
      device,
      Buffer.from([0x41, 0x21, 0x01, 0x44, 0x00, 0x01]),
      FRAME_TYPE.REQUEST,
    );
  }

  public async execute(): Promise<GetPowerUsageResponse> {
    _LOGGER.debug('GetPowerUsageCommand::execute()');
    const frames: Buffer[] = await super.execute();
    const frame = GetPowerUsageResponse.selectFrame(frames);
    // Log only energy fields (no device identifiers or authentication data).
    const data = frame.subarray(10, -2);
    _LOGGER.debug('C1 energy fields', {
      decodeMode: this.decodeMode,
      totalEnergyBytes: data.subarray(4, 8).toString('hex'),
      currentEnergyBytes: data.subarray(12, 16).toString('hex'),
      realTimePowerBytes: data.subarray(16, 19).toString('hex'),
    });
    const result = new GetPowerUsageResponse(frame, this.decodeMode);
    _LOGGER.debug('C1 decoded energy', {
      decodeMode: this.decodeMode,
      totalEnergyKwh: result.totalEnergy,
      currentEnergyKwh: result.currentEnergy,
      realTimePowerW: result.realTimePower,
    });
    return result;
  }
}
