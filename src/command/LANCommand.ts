'use strict';

import {MIDEA_APPLIANCE_TYPE, FRAME_TYPE} from '../MideaConstants';
import {Device} from '../Device';
import {Security} from '../Security';
import {_LOGGER} from '../Logger';
import {Command} from './Command';
import dateFormat from 'dateformat';

export abstract class LANCommand implements Command {
  protected _device: Device;
  private readonly _request: Buffer;
  static _messageId: number = 0;
  private static readonly queues = new WeakMap<Device, Promise<unknown>>();

  private readonly CRC8_854_TABLE = [
    0x00, 0x5e, 0xbc, 0xe2, 0x61, 0x3f, 0xdd, 0x83, 0xc2, 0x9c, 0x7e, 0x20,
    0xa3, 0xfd, 0x1f, 0x41, 0x9d, 0xc3, 0x21, 0x7f, 0xfc, 0xa2, 0x40, 0x1e,
    0x5f, 0x01, 0xe3, 0xbd, 0x3e, 0x60, 0x82, 0xdc, 0x23, 0x7d, 0x9f, 0xc1,
    0x42, 0x1c, 0xfe, 0xa0, 0xe1, 0xbf, 0x5d, 0x03, 0x80, 0xde, 0x3c, 0x62,
    0xbe, 0xe0, 0x02, 0x5c, 0xdf, 0x81, 0x63, 0x3d, 0x7c, 0x22, 0xc0, 0x9e,
    0x1d, 0x43, 0xa1, 0xff, 0x46, 0x18, 0xfa, 0xa4, 0x27, 0x79, 0x9b, 0xc5,
    0x84, 0xda, 0x38, 0x66, 0xe5, 0xbb, 0x59, 0x07, 0xdb, 0x85, 0x67, 0x39,
    0xba, 0xe4, 0x06, 0x58, 0x19, 0x47, 0xa5, 0xfb, 0x78, 0x26, 0xc4, 0x9a,
    0x65, 0x3b, 0xd9, 0x87, 0x04, 0x5a, 0xb8, 0xe6, 0xa7, 0xf9, 0x1b, 0x45,
    0xc6, 0x98, 0x7a, 0x24, 0xf8, 0xa6, 0x44, 0x1a, 0x99, 0xc7, 0x25, 0x7b,
    0x3a, 0x64, 0x86, 0xd8, 0x5b, 0x05, 0xe7, 0xb9, 0x8c, 0xd2, 0x30, 0x6e,
    0xed, 0xb3, 0x51, 0x0f, 0x4e, 0x10, 0xf2, 0xac, 0x2f, 0x71, 0x93, 0xcd,
    0x11, 0x4f, 0xad, 0xf3, 0x70, 0x2e, 0xcc, 0x92, 0xd3, 0x8d, 0x6f, 0x31,
    0xb2, 0xec, 0x0e, 0x50, 0xaf, 0xf1, 0x13, 0x4d, 0xce, 0x90, 0x72, 0x2c,
    0x6d, 0x33, 0xd1, 0x8f, 0x0c, 0x52, 0xb0, 0xee, 0x32, 0x6c, 0x8e, 0xd0,
    0x53, 0x0d, 0xef, 0xb1, 0xf0, 0xae, 0x4c, 0x12, 0x91, 0xcf, 0x2d, 0x73,
    0xca, 0x94, 0x76, 0x28, 0xab, 0xf5, 0x17, 0x49, 0x08, 0x56, 0xb4, 0xea,
    0x69, 0x37, 0xd5, 0x8b, 0x57, 0x09, 0xeb, 0xb5, 0x36, 0x68, 0x8a, 0xd4,
    0x95, 0xcb, 0x29, 0x77, 0xf4, 0xaa, 0x48, 0x16, 0xe9, 0xb7, 0x55, 0x0b,
    0x88, 0xd6, 0x34, 0x6a, 0x2b, 0x75, 0x97, 0xc9, 0x4a, 0x14, 0xf6, 0xa8,
    0x74, 0x2a, 0xc8, 0x96, 0x15, 0x4b, 0xa9, 0xf7, 0xb6, 0xe8, 0x0a, 0x54,
    0xd7, 0x89, 0x6b, 0x35,
  ];

  constructor(
    device: Device,
    command: Buffer,
    frameType: FRAME_TYPE = FRAME_TYPE.REQUEST,
    framing: 'standard' | 'subprotocol' = 'standard',
    protocolVersion = 0,
  ) {
    this._device = device;
    this._request = this._createRequest(
      this._createCommand(command, frameType, framing, protocolVersion),
    );
  }

  private _calculateCRC(data: Buffer): number {
    _LOGGER.debug('Command::_calculateCheckSum()');
    let crcValue = 0;
    for (let m of data) {
      let k = crcValue ^ m;
      if (k > 256) k -= 256;
      if (k < 0) k += 256;
      crcValue = this.CRC8_854_TABLE[k];
    }
    _LOGGER.debug('Command::_calculateCheckSum() = ' + crcValue);
    return crcValue;
  }

  private _calculateCheckSum(data: Buffer): number {
    _LOGGER.debug('Command::_calculateCheckSum()');
    const sum = data.slice(1).reduce((acc, byte) => acc + byte, 0);
    const checksum = (~sum + 1) & 0xff;
    _LOGGER.debug('Command::_calculateCheckSum() = ' + checksum);
    return checksum;
  }

  private _calculatePacketTime(): Buffer {
    _LOGGER.debug('Command::_calculatePacketTime()');
    const t = dateFormat(new Date(), 'yyyymmddHHMMss').padEnd(16);
    const buffer = Buffer.alloc(8);
    for (let i = 0; i < t.length; i += 2) {
      buffer.writeUInt8(parseInt(t.substr(i, 2), 10), 7 - i / 2);
    }
    _LOGGER.debug(
      'Command::_calculatePacketTime() = ' + buffer.toString('hex'),
    );
    return buffer;
  }

  static _calculcateMessageId(): number {
    _LOGGER.debug('Command::_calculcateMessageId()');
    LANCommand._messageId += 1;
    const messageId = LANCommand._messageId & 0xff;
    _LOGGER.debug('Command::_calculcateMessageId() = ' + messageId);
    return messageId;
  }

  private _createCommand(
    data: Buffer,
    frameType: FRAME_TYPE = FRAME_TYPE.REQUEST,
    framing: 'standard' | 'subprotocol' = 'standard',
    protocolVersion = 0,
  ): Buffer {
    _LOGGER.debug('Command::_createCommand(' + data.toString('hex') + ')');
    if (data.length > 242)
      throw new Error('Command exceeds the Midea frame limit');
    // Create payload with message ID
    const payload =
      framing === 'subprotocol'
        ? data
        : Buffer.concat([
            data,
            Buffer.from([LANCommand._calculcateMessageId()]),
          ]);

    // Append CRC to payload
    const crc = Buffer.concat([
      payload,
      Buffer.from([this._calculateCRC(payload)]),
    ]);
    const payloadCRC =
      framing === 'subprotocol'
        ? Buffer.concat([
            crc,
            Buffer.from([-crc.reduce((sum, byte) => sum + byte, 0) & 255]),
          ])
        : crc;

    // Calculate total length including header, payload, and CRC
    const length = 10 + payloadCRC.length;

    // Build frame header
    const header = Buffer.from([
      0xaa, // Start byte
      length, // Length of payload and header
      MIDEA_APPLIANCE_TYPE.AIRCONDITIONER, // Device/appliance type
      MIDEA_APPLIANCE_TYPE.AIRCONDITIONER ^ length, // Frame checksum (sync?)
      0x00,
      0x00, // Reserved
      0x00, // Frame ID
      0x00, // Frame protocol version
      protocolVersion, // Device protocol version
      frameType, // Frame type
    ]);

    // Combine header and payload with CRC
    const frame = Buffer.concat([header, payloadCRC]);

    // Append total frame checksum
    const checksum = Buffer.from([this._calculateCheckSum(frame)]);
    const frameWithChecksum = Buffer.concat([frame, checksum]);

    _LOGGER.debug(
      'Command::_createCommand() = ' + frameWithChecksum.toString('hex'),
    );
    return frameWithChecksum;
  }

  private _createRequest(command: Buffer): Buffer {
    _LOGGER.debug('Command::_createRequest()');
    // INITIALIZE PACKET
    let packet: Buffer = Buffer.from([
      // 2 bytes - StaticHeader
      0x5a, 0x5a,
      // 2 bytes - mMessageType
      0x01, 0x11,
      // 2 bytes - PacketLength
      0x00, 0x00,
      // 2 bytes
      0x20, 0x00,
      // 4 bytes - MessageId
      0x00, 0x00, 0x00, 0x00,
      // 8 bytes - Date & Time
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      // 8 bytes - mDeviceID
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      // 12 bytes
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);
    packet.set(this._calculatePacketTime(), 12); // Set the packet time

    const buffer = Buffer.alloc(8); // Allocate 8 bytes
    buffer.writeBigUInt64LE(BigInt(this._device.deviceContext.id), 0); // Write the integer in little-endian format
    packet.set(buffer, 20);

    // ENCRYPT COMMAND
    const encryptedCommand = Security.aesEncrypt(command);
    packet = Buffer.concat([packet, encryptedCommand]);

    const length = Buffer.alloc(2);
    length.writeUInt16LE(packet.length + 16, 0);
    packet.set(length, 4);

    const checksum = Security.encode32(packet);
    packet = Buffer.concat([packet, checksum]);

    _LOGGER.debug('Command::_createRequest() = ' + packet.toString('hex'));
    return packet;
  }

  public async execute(): Promise<any> {
    _LOGGER.debug('Command::execute()');
    const previous = LANCommand.queues.get(this._device) ?? Promise.resolve();
    const run = previous
      .catch((): undefined => undefined)
      .then(() => this._device.lanConnection.executeCommand(this._request));
    const tail = run.then(
      (): undefined => undefined,
      (): undefined => undefined,
    );
    LANCommand.queues.set(this._device, tail);
    return run.finally(() => {
      if (LANCommand.queues.get(this._device) === tail)
        LANCommand.queues.delete(this._device);
    });
  }
}
