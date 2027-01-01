# Frontier Silicon Radio for Homebridge

[![npm version](https://img.shields.io/npm/v/homebridge-frontier-silicon-plugin)](https://www.npmjs.com/package/homebridge-frontier-silicon-plugin)
[![Homebridge certification status](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/homebridge-frontier-silicon-plugin.json&style=flat)](https://github.com/homebridge/plugins/issues/914)
[![Homebridge Checks](https://github.com/boikedamhuis/homebridge-frontier-silicon/actions/workflows/homebridge-checks.yml/badge.svg?branch=master)](https://github.com/boikedamhuis/homebridge-frontier-silicon/actions/workflows/homebridge-checks.yml)
[![npm downloads](https://img.shields.io/npm/dm/homebridge-frontier-silicon-plugin)](https://www.npmjs.com/package/homebridge-frontier-silicon-plugin)

Control a Frontier Silicon internet or DAB+ radio from Apple Home. Switch it on, adjust the volume, choose a source or recall a saved station. Homebridge talks directly to the radio over your local network using FSAPI (NetRemote).

[Quick start](#quick-start) · [Upgrade](#upgrading-from-21-or-earlier) · [Settings](#settings) · [Troubleshooting](#troubleshooting) · [Release notes](CHANGELOG.md)

## Quick start

You need a radio with FSAPI enabled and reachable from Homebridge. Check the [radio compatibility list](docs/radios.md) if you are unsure. The plugin requires Homebridge 1.6 or later and Node.js 18 or later. Use a Node.js release supported by your installed Homebridge version.

1. In **Homebridge UI → Plugins**, search for `homebridge-frontier-silicon-plugin` and install it.
2. Open **Plugin Settings**. In version 2.2 or later, add one platform entry per radio.
3. Give each radio a unique name. Enter its IP address and FSAPI PIN. Many models use `1234` by default.
4. Save, restart Homebridge and try the power switch in Apple Home. Add sources and presets once power control works.

For manual setup, add this object to the existing `platforms` array in `config.json`. Replace the address and PIN with your own.

```json
{
  "platform": "frontier-silicon",
  "name": "Kitchen Radio",
  "ip": "192.168.1.50",
  "pin": "1234"
}
```

## Upgrading from 2.1 or earlier

**Existing entries in `accessories` still work.** You can leave them there. To switch to the new platform settings, back up your configuration and follow these steps for each radio.

1. Move the entire radio object from `accessories` to `platforms`.
2. Replace `"accessory": "frontier-silicon"` with `"platform": "frontier-silicon"`.
3. Keep the same name, bridge, optional `uuid_base` and other settings. Check that the radio appears only once in the configuration.
4. Restart Homebridge and check the radio in Apple Home before migrating another one.

## Sources and presets

A **source** selects a mode such as DAB or Bluetooth. A **preset** recalls a station saved on the radio in the current mode. For example, select DAB first, then turn on the switch for your favourite DAB station.

The following example replaces the minimal entry above. Use only modes your radio supports and change the preset numbers to match the radio.

```json
{
  "platform": "frontier-silicon",
  "name": "Kitchen Radio",
  "ip": "192.168.1.50",
  "pin": "1234",
  "powerSwitchName": "Kitchen Power",
  "volumeName": "Kitchen Volume",
  "inputs": [
    { "name": "Internet Radio", "mode": "IR" },
    { "name": "Digital Radio", "mode": "DAB" },
    { "name": "FM", "mode": "FM" },
    { "name": "Bluetooth", "mode": "Bluetooth" },
    { "name": "Auxiliary", "mode": "AUXIN" }
  ],
  "stations": [
    { "name": "Morning News", "preset": 1 },
    { "name": "Jazz", "preset": 2 }
  ]
}
```

### Find the right mode

Add at least one input, restart Homebridge and look for **Available modes on the radio** in the log. A radio might report `7="Auxiliary Input" (AUXIN)`. Use the ID `"AUXIN"`, the label `"Auxiliary Input"` or the key `"7"`. IDs and labels are case-insensitive. Prefer the ID because labels can change with language and numbers vary between models.

Homebridge checks the current mode on each poll when inputs are configured. Changing the mode clears the selected preset. The station switches remember the last preset selected through HomeKit. Changing stations on the radio itself may leave a different preset highlighted in Apple Home.

## Settings

| Field | Default | What it does |
| --- | --- | --- |
| `name` | Required | Unique radio name in Apple Home. |
| `ip` | Required | Radio IPv4 address. A platform without an address adds no device. |
| `pin` | `"1234"` | FSAPI PIN. Keep it as a string to preserve leading zeroes. |
| `pollIntervalSeconds` | `5` | Time between checks, from 2 to 120 seconds. |
| `powerSwitchName` | Radio name | Custom label for the power switch. |
| `volumeName` | Radio name + Volume | Custom label for the volume slider. |
| `enableVolume` | `true` | Enable volume controls. |
| `exposeSpeakerService` | `true` | Expose the HomeKit speaker service when volume is enabled. |
| `exposeVolumeSlider` | `true` | Use a lightbulb brightness slider for volume in Apple Home. |
| `inputs` | `[]` | One switch per source, with a `name` and `mode`. |
| `stations` | `[]` | One switch per saved station, with a `name` and `preset` starting at 1. |
| `autoPowerOnOnInput` | `true` | Power on before selecting a source. |
| `autoPowerOnOnPreset` | `true` | Power on before selecting a station. |

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Radio is missing | Check the IP, PIN and network connection from the Homebridge host. Enable network control on the radio. |
| Radio works only when already on | Look for a network standby or keep-network-connected option on the radio. |
| Source switch returns to its previous state | Check the mode ID in the startup log and confirm that the radio accepts that source. |
| Preset selects the wrong station | Select the correct source first. Use the preset number shown on the radio, starting at 1. |
| Volume appears as a lamp | The slider uses a HomeKit lightbulb service. Set `exposeVolumeSlider` to `false` to hide it. |
| State changes slowly | Wait one polling cycle. Lower `pollIntervalSeconds` for faster updates. Slow requests can cause a poll to be skipped. |

FSAPI uses local HTTP and includes the radio PIN in requests. Keep the radio on a trusted network and remove PINs and private addresses from logs before sharing them.

## Development and support

Run `npm ci` and `npm test` to test with simulated radios. The plugin has no runtime npm dependencies. See [Contributing](CONTRIBUTING.md) for device reports and pull requests.

[Report a bug](https://github.com/boikedamhuis/homebridge-frontier-silicon/issues/new) · [Report a security issue privately](https://github.com/boikedamhuis/homebridge-frontier-silicon/security/advisories/new) · [Support development via PayPal](https://www.paypal.com/paypalme/boikedamhuis)

The plugin uses the MIT license declared in [package.json](package.json).
