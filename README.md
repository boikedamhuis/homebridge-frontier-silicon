
[![npm version](https://img.shields.io/npm/v/homebridge-frontier-silicon-plugin)](https://www.npmjs.com/package/homebridge-frontier-silicon-plugin)
[![npm downloads](https://img.shields.io/npm/dm/homebridge-frontier-silicon-plugin)](https://www.npmjs.com/package/homebridge-frontier-silicon-plugin)
[![npm total downloads](https://img.shields.io/npm/dt/homebridge-frontier-silicon-plugin)](https://www.npmjs.com/package/homebridge-frontier-silicon-plugin)
![node](https://img.shields.io/node/v/homebridge-frontier-silicon-plugin)
[![GitHub stars](https://img.shields.io/github/stars/boikedamhuis/homebridge-frontier-silicon)](https://github.com/boikedamhuis/homebridge-frontier-silicon/stargazers)
[![GitHub issues](https://img.shields.io/github/issues/boikedamhuis/homebridge-frontier-silicon)](https://github.com/boikedamhuis/homebridge-frontier-silicon/issues)
[![license](https://img.shields.io/npm/l/homebridge-frontier-silicon-plugin)](LICENSE)

## ❤️ Support this project

If this plugin is useful to you and saves you time, consider supporting its development.

👉 **Donate via PayPal:**  
https://www.paypal.com/paypalme/boikedamhuis

Your support helps keep this plugin maintained and improved.

# Homebridge Frontier Silicon Plugin

This Homebridge plugin adds basic but reliable HomeKit support for Frontier Silicon based internet radios using the native FSAPI interface.

It focuses on stability, simplicity and long term maintainability.  
Power control and volume control are supported, with safe polling and graceful error handling when a device is temporarily unreachable.

This plugin is designed as a modern replacement for older Frontier Silicon Homebridge integrations.

## Features

- Power on and off control through HomeKit  
- Volume control exposed as a HomeKit slider  
- Direct FSAPI communication over HTTP  
- No external or native dependencies  
- Crash safe behaviour when the radio is offline  
- Configurable polling interval  
- Compatible with Raspberry Pi and other low power systems  

## Requirements

- Node.js version 18 or higher  
- Homebridge version 1.6 or higher  
- A Frontier Silicon based radio with FSAPI enabled  

Most internet radios from brands such as Roberts, Ruark, Revo, Hama and similar use Frontier Silicon firmware and are compatible.

## Tested and Compatible Radios

This plugin is designed for radios based on the **Frontier Silicon FSAPI (NetRemote API)**.
It has been tested or is known to work on a wide range of internet and DAB+ radios using this platform.

### Known compatible brands and models (non-exhaustive)

**Hama**
- IR100
- IR110
- DIR3100 / DIR3110 series

**Medion**
- MD87180  
- MD86988  
- MD86955  
- MD87528  

**Roberts**
- Stream 83i  
- Stream 93i  

**Ruark**
- R2  
- R5  

**Revo**
- SuperConnect  

**Auna**
- Connect 150  
- Connect CD  
- KR200  

**TechniSat**
- DIGITRADIO 350 IR  
- DIGITRADIO 850  
- VIOLA series  

**Silvercrest (Lidl)**
- SMRS18A1  
- SMRS30A1  
- SMRS35A1  
- SIRD series  

**Dual / Teufel**
- Dual IR 3a  
- Teufel 3sixty  

### Important note

This list is **not complete**.  
Many internet and DAB+ radios use the same Frontier Silicon platform under different brand names.

If your radio responds to the following URL:

    http://<radio-ip>/fsapi/GET/netRemote.sys.info.friendlyName

then it is very likely compatible with this plugin.

If you successfully use this plugin with a radio that is not listed above, please consider opening an issue or pull request to help extend this list.


## Installation

### Recommended: Install via Homebridge UI

This plugin can be installed and configured entirely through the **Homebridge Config UI X**.
No manual JSON editing is required.

1. Open the Homebridge UI in your browser
2. Go to **Plugins**
3. Search for **homebridge-frontier-silicon-plugin**
4. Click **Install**
5. Open **Plugin Settings** for Frontier Silicon Radio
6. Add one platform entry per radio, with a unique name
7. Fill in the required fields:
   - Name
   - IP address of the radio
   - FSAPI PIN (default is usually `1234`)
8. (Optional) Configure switch names, volume options, station presets and inputs via the UI
9. Save the configuration and **restart Homebridge**

After the restart, the radio and its controls will appear in the Apple Home app.

---

## Upgrading from 2.1 or earlier

Existing entries in `accessories` continue to work. To use the new platform settings, back up your config first. Move each radio entry from `accessories` to `platforms` and replace the key `accessory` with `platform`. Keep the same name, bridge, optional `uuid_base` and other settings. Do not configure the same radio in both places.

Example entry in `platforms`:

```json
{
  "platform": "frontier-silicon",
  "name": "Kitchen Radio",
  "ip": "192.168.1.50",
  "pin": "1234"
}
```

Replace the example IP and PIN with the values for your radio. An entry without an IP waits for configuration and adds no device.

## HomeKit behaviour

- The radio power state appears as a Switch accessory  
- Volume control is exposed as a separate slider using a Lightbulb Brightness characteristic  
- Each configured station appears as a Switch, turning one on selects that preset
- Each configured input appears as a Switch, turning one on switches the radio to that mode

### Inputs

Inputs switch the radio between its modes, for example Internet radio, DAB, FM, Bluetooth or AUX.
The modes and their numbering differ between radios, so the plugin writes the modes your radio reports to the Homebridge log on startup, as number, label and id:

    Available modes on the radio: 0="Internet Radio" (IR), 1="Spotify" (Spotify), 3="Musikabspieler" (MP), 4="DAB" (DAB), 5="FM" (FM), 6="Bluetooth" (Bluetooth), 7="Auxiliary Input" (AUXIN)

Use the id, the label or the number as the mode of an input (matching is case-insensitive):

```json
"inputs": [
  { "name": "Internet Radio", "mode": "IR" },
  { "name": "DAB", "mode": "DAB" },
  { "name": "AUX", "mode": "AUXIN" }
]
```

The id is the most reliable choice: labels depend on the radio model and its menu language (the example above is from a Roberts Stream 94i set to German), and the numbers differ between models.

The input switches behave as an exclusive selector, like the station switches.
The current mode is read back from the radio on every poll, so changes made on the radio itself are reflected in HomeKit.
When the mode changes, a previously selected station switch is turned off, because presets belong to a mode.

If the radio becomes unreachable, HomeKit will continue to show the last known state.  
Homebridge will not crash or hang.

When the radio becomes reachable again, the state is updated automatically.

### Switch names

Every switch is shown in the Home app with its own name: each station with its configured name, the power switch with the accessory name and the volume slider with the accessory name followed by "Volume".
To give the power switch and the volume slider other names, set `powerSwitchName` and `volumeName`:

```json
"name": "Kitchen Radio",
"powerSwitchName": "Radio",
"volumeName": "Radio volume"
```

## How it works

This plugin communicates directly with the Frontier Silicon FSAPI using HTTP requests.

Power state  
netRemote.sys.power

Volume  
netRemote.sys.audio.volume

Input (mode)
netRemote.sys.mode, netRemote.sys.caps.validModes

All requests are executed with timeouts and error handling to ensure Homebridge stability.

## Troubleshooting

The radio does not respond

- Check the IP address  
- Verify the FSAPI PIN  
- Make sure the radio is connected to the same network as Homebridge  

HomeKit does not update immediately

- Increase the polling interval  
- Wait for the next poll cycle  

Enable debug logging in Homebridge for more insight.

## Compatibility notes

Some radios require FSAPI to be enabled in their settings menu.  
Some models expose volume in a different range, but most work correctly with values from 0 to 100.

If your radio behaves differently, feel free to open an issue.

## Development

This plugin is intentionally kept simple and dependency free.

Run `npm ci` and `npm test` to check the platform, legacy accessories and FSAPI behaviour with simulated radios. HAP-NodeJS is only needed for development.

Contributions and pull requests are welcome.

## License

MIT
