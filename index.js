"use strict";

let Service;
let Characteristic;

module.exports = function (homebridge) {
  Service = homebridge.hap.Service;
  Characteristic = homebridge.hap.Characteristic;

  // The shared alias keeps the HomeKit identity when moving an existing radio.
  homebridge.registerPlatform("frontier-silicon", FrontierSiliconPlatform);
  homebridge.registerAccessory("frontier-silicon", FrontierSiliconAccessory);
};

// One configured radio per static platform instance. The UI allows multiple entries.
class FrontierSiliconPlatform {
  constructor(log, config = {}, api) {
    this.radios = [];
    if (!config?.ip || typeof config.ip !== "string" || !config.ip.trim()) {
      log.warn("Set the radio IP address in Homebridge to enable this platform.");
      return;
    }
    const radio = new FrontierSiliconAccessory(log, config, api);
    if (config.uuid_base) radio.uuid_base = config.uuid_base;
    this.radios.push(radio);
  }

  accessories(callback) {
    callback(this.radios);
  }
}

function FrontierSiliconAccessory(log, config = {}, api) {
  this.log = log;

  this.name = String(config.name || "").trim() || "Frontier Silicon Radio";

  // Names of the power switch and the volume slider as shown in the Home app
  this.powerSwitchName = String(config.powerSwitchName ?? "").trim() || this.name;
  this.volumeName = String(config.volumeName ?? "").trim() || this.name + " Volume";

  this.ip = typeof config.ip === "string" ? config.ip.trim() : "";
  this.pin = String(config.pin ?? "1234");
  this.pollIntervalSeconds = clampInt(Number(config.pollIntervalSeconds ?? 5), 2, 120);

  this.enableVolume = config.enableVolume !== false;

  this.exposeSpeakerService = config.exposeSpeakerService !== false;
  this.exposeVolumeSlider = config.exposeVolumeSlider !== false;

  this.autoPowerOnOnPreset = config.autoPowerOnOnPreset !== false;

  // stations: [{ name: "Radio 2", preset: 2 }, ...]
  // preset is 1 based like the radio UI, internally we convert to 0 based presetKey for FSAPI
  this.stations = Array.isArray(config.stations) ? config.stations : [];

  this.autoPowerOnOnInput = config.autoPowerOnOnInput !== false;

  // inputs: [{ name: "AUX", mode: "AUXIN" }, { name: "Internet Radio", mode: "0" }, ...]
  // mode is either the numeric FSAPI mode key or the mode label / id reported by the radio
  this.inputs = Array.isArray(config.inputs) ? config.inputs : [];

  // Cached netRemote.sys.caps.validModes, fetched on first use
  this.validModes = null;

  this.lastKnownPower = null;
  this.lastKnownRadioVolume = null;

  // 0 based FSAPI preset key that we last selected via HomeKit
  this.lastKnownPresetKey = null;

  // FSAPI mode key (netRemote.sys.mode) as last read from or written to the radio
  this.lastKnownModeKey = null;

  this.isUpdatingStationSwitches = false;
  this.isUpdatingInputSwitches = false;

  if (!this.ip) {
    this.log.warn("No ip configured, accessory will not work.");
  }

  this.client = new FsApiClient({
    ip: this.ip,
    pin: this.pin,
    log: this.log
  });

  this.informationService = new Service.AccessoryInformation()
    .setCharacteristic(Characteristic.Manufacturer, "Frontier Silicon")
    .setCharacteristic(Characteristic.Model, "FSAPI Radio")
    .setCharacteristic(Characteristic.SerialNumber, this.ip || "unknown");

  this.switchService = new Service.Switch(this.powerSwitchName);
  setServiceName(this.switchService, this.powerSwitchName);
  this.switchService
    .getCharacteristic(Characteristic.On)
    .on("get", this.handleGetPower.bind(this))
    .on("set", this.handleSetPower.bind(this));

  if (this.enableVolume) {
    if (this.exposeSpeakerService) {
      this.speakerService = new Service.Speaker(this.name + " Speaker");
      setServiceName(this.speakerService, this.name + " Speaker");

      this.speakerService
        .getCharacteristic(Characteristic.Volume)
        .on("get", this.handleGetVolume.bind(this))
        .on("set", this.handleSetVolume.bind(this));

      if (Characteristic.Mute) {
        this.speakerService
          .getCharacteristic(Characteristic.Mute)
          .on("get", (cb) => cb(null, false))
          .on("set", (_val, cb) => cb(null));
      }
    }

    if (this.exposeVolumeSlider) {
      this.volumeSliderService = new Service.Lightbulb(this.volumeName);
      setServiceName(this.volumeSliderService, this.volumeName);

      this.volumeSliderService
        .getCharacteristic(Characteristic.On)
        .on("get", (cb) => cb(null, true))
        .on("set", (_val, cb) => cb(null));

      this.volumeSliderService
        .getCharacteristic(Characteristic.Brightness)
        .on("get", this.handleGetVolume.bind(this))
        .on("set", this.handleSetVolume.bind(this));
    }
  }

  this.stationServices = [];
  this.buildStationServices();

  this.inputServices = [];
  this.buildInputServices();

  if (this.inputServices.length > 0 && this.ip) {
    this.logAvailableModes();
  }

  this.startPolling();
  api?.once("shutdown", () => {
    clearInterval(this.pollTimer);
    this.client.shutdown.abort();
  });
}

FrontierSiliconAccessory.prototype.buildInputServices = function () {
  if (!Array.isArray(this.inputs) || this.inputs.length === 0) return;

  const seenModes = new Set();

  this.inputs.forEach((input, index) => {
    if (!input || typeof input !== "object") return;

    const inputName = String(input.name ?? "").trim();
    const mode = String(input.mode ?? "").trim();

    if (!inputName || !mode) return;
    if (seenModes.has(mode.toLowerCase())) return;
    seenModes.add(mode.toLowerCase());

    const entry = {
      name: inputName,
      mode,
      modeKey: null,
      service: new Service.Switch(inputName, "input_" + String(index))
    };

    setServiceName(entry.service, inputName);

    entry.service
      .getCharacteristic(Characteristic.On)
      .on("get", (cb) => {
        cb(null, entry.modeKey !== null && this.lastKnownModeKey === entry.modeKey);
      })
      .on("set", (value, cb) => {
        this.handleSetInput(entry, !!value, cb);
      });

    this.inputServices.push(entry);
  });
};

// Resolves the configured mode (number or label) of every input to an FSAPI mode key
FrontierSiliconAccessory.prototype.resolveInputModeKeys = async function () {
  // Resolve numeric keys even when a standby radio cannot return its mode list.
  for (const entry of this.inputServices) {
    if (/^\d+$/.test(entry.mode)) entry.modeKey = Number(entry.mode);
  }
  const unresolved = this.inputServices.filter((i) => i.modeKey === null && !i.notFound);
  if (unresolved.length === 0) return;

  for (const entry of unresolved) {
    // The mode list is fetched once, labels that do not match stay unresolved
    if (!this.validModes) this.validModes = await this.client.getValidModes();
    const modes = this.validModes;

    const wanted = entry.mode.toLowerCase();
    const match = modes.find(
      (m) => String(m.label).toLowerCase() === wanted || String(m.id).toLowerCase() === wanted
    );

    if (match) {
      entry.modeKey = match.key;
    } else {
      entry.notFound = true;
      this.log.warn(
        'Input "' + entry.name + '": mode "' + entry.mode + '" not found on the radio. Available modes: ' +
          formatModes(modes)
      );
    }
  }
};

FrontierSiliconAccessory.prototype.logAvailableModes = async function () {
  try {
    this.validModes = await this.client.getValidModes();
    this.log.info("Available modes on the radio: " + formatModes(this.validModes));
    await this.resolveInputModeKeys();
    this.syncInputSwitchesFromModeKey(this.lastKnownModeKey);
  } catch (err) {
    this.log.warn("Could not read available modes from the radio.", toMsg(err));
  }
};

FrontierSiliconAccessory.prototype.handleSetInput = async function (entry, turnOn, callback) {
  if (this.isUpdatingInputSwitches) {
    callback(null);
    return;
  }

  // Exclusive selector behaviour, same as the station switches
  if (!turnOn) {
    callback(null);
    this.syncInputSwitchesFromModeKey(this.lastKnownModeKey);
    return;
  }

  try {
    await this.resolveInputModeKeys();
  } catch (err) {
    this.log.warn("Could not read available modes from the radio.", toMsg(err));
  }

  if (entry.modeKey === null) {
    callback(new Error("Input mode unavailable"));
    this.syncInputSwitchesFromModeKey(this.lastKnownModeKey);
    return;
  }

  const previousModeKey = this.lastKnownModeKey;

  // Optimistic UI update so the previous input immediately turns off
  this.lastKnownModeKey = entry.modeKey;
  this.syncInputSwitchesFromModeKey(entry.modeKey);

  try {
    if (this.autoPowerOnOnInput) {
      try {
        await this.client.setPower(true);
        this.lastKnownPower = true;
        this.switchService.getCharacteristic(Characteristic.On).updateValue(true);
      } catch (_e) {
        // ignore
      }
    }

    await this.client.setMode(entry.modeKey);

    // Presets belong to a mode, a station selected before is no longer playing
    if (previousModeKey !== entry.modeKey) {
      this.lastKnownPresetKey = null;
      this.syncStationSwitchesFromPresetKey(null);
    }

    callback(null);
  } catch (err) {
    this.log.warn("Input set failed.", toMsg(err));
    this.lastKnownModeKey = previousModeKey;
    this.syncInputSwitchesFromModeKey(previousModeKey);
    callback(err);
  }
};

FrontierSiliconAccessory.prototype.syncInputSwitchesFromModeKey = function (modeKey) {
  if (!this.inputServices || this.inputServices.length === 0) return;

  this.isUpdatingInputSwitches = true;

  try {
    for (const i of this.inputServices) {
      const shouldBeOn = i.modeKey !== null && modeKey === i.modeKey;
      i.service.getCharacteristic(Characteristic.On).updateValue(shouldBeOn);
    }
  } finally {
    this.isUpdatingInputSwitches = false;
  }
};

FrontierSiliconAccessory.prototype.buildStationServices = function () {
  if (!Array.isArray(this.stations) || this.stations.length === 0) return;

  const seenSubtypes = new Set();

  for (const s of this.stations) {
    if (!s || typeof s !== "object") continue;

    const stationName = String(s.name ?? "").trim();
    const presetUi = Number(s.preset);

    if (!stationName) continue;
    if (!Number.isFinite(presetUi)) continue;

    // Convert 1 based UI preset number to 0 based FSAPI key
    const presetKey = Math.trunc(presetUi) - 1;
    if (presetKey < 0) continue;

    const subtype = "preset_" + String(presetKey);
    if (seenSubtypes.has(subtype)) continue;
    seenSubtypes.add(subtype);

    const sw = new Service.Switch(stationName, subtype);
    setServiceName(sw, stationName);

    sw.getCharacteristic(Characteristic.On)
      .on("get", (cb) => {
        cb(null, this.lastKnownPresetKey === presetKey);
      })
      .on("set", (value, cb) => {
        this.handleSetStationPreset(presetKey, !!value, cb);
      });

    this.stationServices.push({
      presetKey,
      presetUi: Math.trunc(presetUi),
      name: stationName,
      service: sw
    });
  }
};

FrontierSiliconAccessory.prototype.getServices = function () {
  const services = [this.informationService, this.switchService];

  if (this.enableVolume && this.speakerService) services.push(this.speakerService);
  if (this.enableVolume && this.volumeSliderService) services.push(this.volumeSliderService);

  for (const s of this.stationServices) services.push(s.service);
  for (const i of this.inputServices) services.push(i.service);

  return services;
};

FrontierSiliconAccessory.prototype.handleGetPower = async function (callback) {
  try {
    const power = await this.client.getPower();
    this.lastKnownPower = power;
    callback(null, power);
  } catch (err) {
    this.log.warn("Power get failed, returning last known state.", toMsg(err));
    callback(null, this.lastKnownPower ?? false);
  }
};

FrontierSiliconAccessory.prototype.handleSetPower = async function (value, callback) {
  const target = !!value;

  try {
    await this.client.setPower(target);
    this.lastKnownPower = target;
    callback(null);
  } catch (err) {
    this.log.warn("Power set failed, keeping last known state.", toMsg(err));
    callback(null);
  }
};

FrontierSiliconAccessory.prototype.handleGetVolume = async function (callback) {
  try {
    const radioVol = await this.client.getVolume();
    this.lastKnownRadioVolume = radioVol;
    callback(null, radioToHomekitVolume(radioVol));
  } catch (err) {
    this.log.warn("Volume get failed, returning last known level.", toMsg(err));
    const fallbackRadio = this.lastKnownRadioVolume ?? 0;
    callback(null, radioToHomekitVolume(fallbackRadio));
  }
};

FrontierSiliconAccessory.prototype.handleSetVolume = async function (value, callback) {
  const radioVol = homekitToRadioVolume(value);

  try {
    await this.client.setVolume(radioVol);
    this.lastKnownRadioVolume = radioVol;
    callback(null);
  } catch (err) {
    this.log.warn("Volume set failed, keeping last known level.", toMsg(err));
    callback(null);
  }
};

FrontierSiliconAccessory.prototype.handleSetStationPreset = async function (presetKey, turnOn, callback) {
  if (this.isUpdatingStationSwitches) {
    callback(null);
    return;
  }

  // Exclusive selector behaviour
  // Turning OFF does not change the radio, we snap back to the current selection
  if (!turnOn) {
    callback(null);
    this.syncStationSwitchesFromPresetKey(this.lastKnownPresetKey);
    return;
  }

  // Optimistic UI update so previous station immediately turns off
  this.lastKnownPresetKey = presetKey;
  this.syncStationSwitchesFromPresetKey(presetKey);

  try {
    if (this.autoPowerOnOnPreset) {
      try {
        await this.client.setPower(true);
        this.lastKnownPower = true;
        this.switchService.getCharacteristic(Characteristic.On).updateValue(true);
      } catch (_e) {
        // ignore
      }
    }

    await this.client.setPresetKey(presetKey);

    callback(null);
  } catch (err) {
    this.log.warn("Preset set failed.", toMsg(err));
    callback(null);

    // Keep UI consistent with the last selection we know about
    this.syncStationSwitchesFromPresetKey(this.lastKnownPresetKey);
  }
};

FrontierSiliconAccessory.prototype.syncStationSwitchesFromPresetKey = function (presetKey) {
  if (!this.stationServices || this.stationServices.length === 0) return;

  this.isUpdatingStationSwitches = true;

  try {
    for (const s of this.stationServices) {
      const shouldBeOn = presetKey === s.presetKey;
      s.service.getCharacteristic(Characteristic.On).updateValue(shouldBeOn);
    }
  } finally {
    this.isUpdatingStationSwitches = false;
  }
};

FrontierSiliconAccessory.prototype.startPolling = function () {
  if (!this.ip) return;

  const intervalMs = Math.max(2, this.pollIntervalSeconds) * 1000;

  const tick = async () => {
    try {
      const power = await this.client.getPower();
      if (this.lastKnownPower !== power) {
        this.lastKnownPower = power;
        this.switchService.getCharacteristic(Characteristic.On).updateValue(power);
      }
    } catch (err) {
      if (this.log.debug) this.log.debug("Polling power failed.", toMsg(err));
    }

    if (this.enableVolume) {
      try {
        const radioVol = await this.client.getVolume();
        if (this.lastKnownRadioVolume !== radioVol) {
          this.lastKnownRadioVolume = radioVol;
          const homekitVol = radioToHomekitVolume(radioVol);

          if (this.speakerService) {
            this.speakerService.getCharacteristic(Characteristic.Volume).updateValue(homekitVol);
          }

          if (this.volumeSliderService) {
            this.volumeSliderService.getCharacteristic(Characteristic.Brightness).updateValue(homekitVol);
          }
        }
      } catch (err) {
        if (this.log.debug) this.log.debug("Polling volume failed.", toMsg(err));
      }
    }

    if (this.inputServices.length > 0) {
      try {
        // Radio may have been offline at startup
        if (!this.validModes && this.inputServices.some((i) => i.modeKey === null && !i.notFound)) {
          await this.resolveInputModeKeys();
          this.syncInputSwitchesFromModeKey(this.lastKnownModeKey);
        }
      } catch (err) {
        if (this.log.debug) this.log.debug("Resolving input modes failed.", toMsg(err));
      }

      try {
        const modeKey = await this.client.getMode();
        if (this.lastKnownModeKey !== modeKey) {
          const previousModeKey = this.lastKnownModeKey;
          this.lastKnownModeKey = modeKey;
          this.syncInputSwitchesFromModeKey(modeKey);

          // Mode was changed on the radio itself, a selected station is no longer playing
          if (previousModeKey !== null) {
            this.lastKnownPresetKey = null;
            this.syncStationSwitchesFromPresetKey(null);
          }
        }
      } catch (err) {
        if (this.log.debug) this.log.debug("Polling mode failed.", toMsg(err));
      }
    }

    // Preset readback is not implemented for this firmware
    // We keep station switch states based on the last selected presetKey via HomeKit
  };

  let polling = false;
  const poll = async () => {
    if (polling || this.client.shutdown.signal.aborted) return;
    polling = true;
    try {
      await tick();
    } finally {
      polling = false;
    }
  };
  poll();
  this.pollTimer = setInterval(poll, intervalMs);
};

function FsApiClient({ ip, pin, log }) {
  this.ip = ip;
  this.pin = pin;
  this.log = log;

  this.baseUrl = "http://" + ip;
  this.timeoutMs = 2500;
  this.shutdown = new AbortController();
}

FsApiClient.prototype.getPower = async function () {
  const text = await this.fetchText("/fsapi/GET/netRemote.sys.power");
  const value = parseFsapiValue(text);
  return value === 1;
};

FsApiClient.prototype.setPower = async function (on) {
  const v = on ? 1 : 0;
  await this.fetchText("/fsapi/SET/netRemote.sys.power?value=" + v);
};

FsApiClient.prototype.getVolume = async function () {
  const text = await this.fetchText("/fsapi/GET/netRemote.sys.audio.volume");
  const value = parseFsapiValue(text);
  return clampInt(Number(value), 0, 100);
};

FsApiClient.prototype.setVolume = async function (volume) {
  const v = clampInt(Number(volume), 0, 100);
  await this.fetchText("/fsapi/SET/netRemote.sys.audio.volume?value=" + v);
};

FsApiClient.prototype.getMode = async function () {
  const text = await this.fetchText("/fsapi/GET/netRemote.sys.mode");
  const value = parseFsapiValue(text);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid mode response");
  return value;
};

FsApiClient.prototype.setMode = async function (modeKey) {
  const m = Math.trunc(Number(modeKey));
  if (!Number.isFinite(m) || m < 0) throw new Error("Invalid mode key");

  const reply = await this.fetchText("/fsapi/SET/netRemote.sys.mode?value=" + encodeURIComponent(String(m)));
  const status = reply.match(/<status>([^<]+)<\/status>/i);
  if (status && status[1].trim() !== "FS_OK") throw new Error("Radio rejected input mode");
};

// Returns [{ key, id, label }] as reported by netRemote.sys.caps.validModes
FsApiClient.prototype.getValidModes = async function () {
  const text = await this.fetchText("/fsapi/LIST_GET_NEXT/netRemote.sys.caps.validModes/-1?maxItems=100");
  return parseFsapiModeList(text);
};

// DIR3010 style preset selection using nav.state and selectPreset
FsApiClient.prototype.setPresetKey = async function (presetKey) {
  const p = Math.trunc(Number(presetKey));
  if (!Number.isFinite(p)) throw new Error("Invalid preset key");

  await this.fetchText("/fsapi/SET/netRemote.nav.state?value=1");
  await this.fetchText("/fsapi/SET/netRemote.nav.action.selectPreset?value=" + encodeURIComponent(String(p)));
  await this.fetchText("/fsapi/SET/netRemote.nav.state?value=0");
};

FsApiClient.prototype.fetchText = async function (pathAndQuery) {
  const joiner = pathAndQuery.includes("?") ? "&" : "?";
  const url = this.baseUrl + pathAndQuery + joiner + "pin=" + encodeURIComponent(this.pin);

  if (this.shutdown.signal.aborted) throw new Error("Radio stopped");
  const controller = new AbortController();
  const cancel = () => controller.abort();
  this.shutdown.signal.addEventListener("abort", cancel, { once: true });
  const t = setTimeout(() => controller.abort(), this.timeoutMs);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.text();
  } finally {
    clearTimeout(t);
    this.shutdown.signal.removeEventListener("abort", cancel);
  }
};

function parseFsapiValue(body) {
  if (!body) return null;

  const trimmed = String(body).trim();

  const xmlMatch =
    trimmed.match(/<value>\s*<u8>(\d+)<\/u8>\s*<\/value>/i) ||
    trimmed.match(/<value>\s*<u16>(\d+)<\/u16>\s*<\/value>/i) ||
    trimmed.match(/<value>\s*<u32>(\d+)<\/u32>\s*<\/value>/i) ||
    trimmed.match(/<value>\s*<s16>(-?\d+)<\/s16>\s*<\/value>/i) ||
    trimmed.match(/<value>\s*<c8_array>(.*?)<\/c8_array>\s*<\/value>/i);

  if (xmlMatch) {
    const raw = xmlMatch[1];
    const num = Number(raw);
    return Number.isFinite(num) ? num : raw;
  }

  const okMatch = trimmed.match(/FS_OK\s+(.+)$/i);
  if (okMatch) {
    const raw = okMatch[1].trim();
    const num = Number(raw);
    return Number.isFinite(num) ? num : raw;
  }

  const tailNum = trimmed.match(/(-?\d+)\s*$/);
  if (tailNum) return Number(tailNum[1]);

  return trimmed;
}

function parseFsapiModeList(body) {
  const text = String(body ?? "");

  if (!/<status>\s*FS_OK\s*<\/status>/i.test(text)) {
    throw new Error("Mode list not available");
  }

  const modes = [];
  const itemRe = /<item\s+key="(\d+)"\s*>([\s\S]*?)<\/item>/gi;
  let item;

  while ((item = itemRe.exec(text)) !== null) {
    const fields = {};
    const fieldRe = /<field\s+name="([^"]+)"\s*>\s*<[^>]+>([\s\S]*?)<\/[^>]+>\s*<\/field>/gi;
    let field;

    while ((field = fieldRe.exec(item[2])) !== null) {
      fields[field[1].toLowerCase()] = field[2].trim();
    }

    if (fields.selectable === "0") continue;

    modes.push({
      key: Number(item[1]),
      id: fields.id ?? "",
      label: fields.label ?? fields.id ?? ""
    });
  }

  return modes;
}

function formatModes(modes) {
  if (!Array.isArray(modes) || modes.length === 0) return "(none)";
  return modes
    .map((m) => m.key + '="' + m.label + '"' + (m.id ? " (" + m.id + ")" : ""))
    .join(", ");
}

// The Home app (iOS 16+) shows the accessory name for every service of a multi service
// accessory unless the service has a ConfiguredName, so set it next to Name
function setServiceName(service, name) {
  service.setCharacteristic(Characteristic.Name, name);

  if (!Characteristic.ConfiguredName) return;
  if (!service.testCharacteristic(Characteristic.ConfiguredName)) {
    service.addOptionalCharacteristic(Characteristic.ConfiguredName);
  }
  service.setCharacteristic(Characteristic.ConfiguredName, name);
}

function clampInt(n, min, max) {
  const v = Number.isFinite(n) ? Math.round(n) : min;
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

function toMsg(err) {
  if (!err) return "";
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(/([?&]pin=)[^&\s]*/gi, "$1[redacted]");
}

function homekitToRadioVolume(homekitValue) {
  const x = clampInt(Number(homekitValue), 0, 100) / 100;
  return clampInt(Math.round(Math.pow(x, 2) * 100), 0, 100);
}

function radioToHomekitVolume(radioValue) {
  const x = clampInt(Number(radioValue), 0, 100) / 100;
  return clampInt(Math.round(Math.sqrt(x) * 100), 0, 100);
}
