# MIDEA-MSMARTHOME-AC-EUOSK105
This package contains NodeJS based services to control Midea devices via the Local Area Network (V3 protocol) using the EU-OSK105 wifi dongle. The package has been used as the underlying library for airconditioners control via the Homey Pro 2023 and has been tested against various split unit airconditioning devices from Carrier.

The library support both MSmartHome as NetHome Plus.

The knowledge to create this library is based on reverse engineering (LUA scripts, documents on the web etc.). Special thanks to Mac ZHou, NeoAcheron, Nenad Bogojevic and Rene Klootwijk.

## How to use

The Driver is the entrypoint of the service library and can be used to discover devices and retrieve one specific device based on its ID.
```js
	Driver.listDevices().then(devices: Device[] => {
		console.log(util.inspect(devices)); /* circular */
	})
```


Various actions have been implemented using the Command design pattern (`Get/SetState`, `GetCapabilities``, ListAppliances` and `ListHomeGroups`). In this example we retrieve the state from a device (`GetStateCommand`) and re-use that state object to adjust the device (`SetStateCommand`). The `GetStateResponse` and the `SetStateCommand` are subclasses of the `DeviceState` class.

Authentication is done by `device.authenticate(...)`. It accepts a `LANSecurityContext` object with the TOKEN and the KEY from the device. This can be retrieved by `driver.retrieveTokenAndKeyFromCloud`. It returns a LANSecurityContext with the TOKEN and KEY of the airconditioning appliance (necessary for the v3 communication protocol). Each device needs to be authenticated individually. 

NOTE: Midea has shut down the MSmartHome token API service; therefore when retrieving a token the library always uses NetHome Plus. It uses the defaulkt account and password if using MSmartHome for other commands.

Under the hood a user will be logged in into the MSmartHome Cloud and then locally to the device. Re-authentication into the cloud is not necessary for each device, which is handled in the authenticate method (uses the expired date of the cloud accesstoken to check whether a re-authenticate is necessary). The connection to the local device is using sockets and the timeout after 30 seconds, which then requires a re-authenticate locally (not cloud) which is handled under the hood.

```js
	let cloudSecurityContext: CloudSecurityContext = new CloudSecurityContext('<account>', '<password>');
	Driver.getDevice(/*id*/123456789012345, cloudSecurityContext).then(async device => {

		const getState: GetStateCommand = new GetStateCommand(device);
		let state: GetStateResponse = await getState.execute();
		console.log(JSON.stringify(state));

		state.powerOn = true;
		const setState: SetStateCommand = new SetStateCommand(device, state);
		state = await setState.execute();
		console.log(JSON.stringify(state));
	})
```

## Experimental telemetry discovery

With an authenticated device, explicitly call `discoverTelemetry(device, [6])` to probe one C1 group. The default groups are the existing decoded diagnostic groups. Unknown groups 6, 8, 9, 10, 12–15 may be tried individually; their support and semantics are not established. Group 4 can also be requested for raw energy analysis. Results contain timestamp, requested group, status and raw appliance payloads (not credentials or LAN envelopes). `returned` means a matching frame was received, not that any particular sensor is supported. Requests use the existing serialized LAN command path, stop on transport errors and do not retry. No automatic scanning or device setting changes are introduced. A5/A6 notifications are captured only if returned with a query; passive listening between requests is not implemented. Run during a maintenance/test session, not as regular polling. Compare captures with independently observed device state before decoding unknown fields.

### Experimental Q11 group 5 interpretation

Pass `{experimentalGroup5: true}` as the third argument to `GetTelemetryCommand(device, 5, options)` or `GetTelemetryResponse(frame, 5, options)` to opt in to the layout documented in [Midea LAN AC decoder](https://github.com/wuwentao/midea-lan/blob/main/midealan/devices/ac/message.py). The extended fields require the exact 21-byte payload, header, CRC and outer checksum. Candidate fields: `targetOutdoorFanSpeed` (rpm), `defrostPhase` (0–3, otherwise null), `compressorCurrentRuntime` (seconds, modulo 256 steps of 64 seconds), and `compressorCumulativeHours` (hours; 0 and 65535 treated as unverified). Group 3 remains the source of actual outdoor fan speed in this profile. Legacy group 5 behavior is unchanged by default. AA70 captures match the layout structurally; field meanings remain experimental on that model. Do not treat the modulo runtime as a monotonic counter.
