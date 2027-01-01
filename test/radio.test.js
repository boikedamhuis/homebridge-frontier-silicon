"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const hap = require("hap-nodejs");
const { On, ConfiguredName } = hap.Characteristic;
let Radio;
require("../index")({
  hap,
  registerAccessory(plugin, name, constructor) {
    Radio = constructor;
  }
});

const modes = ["IR", "DAB", "FM", "Bluetooth", "AUXIN"];
const inputs = modes.map((name, i) => ({
  name,
  mode: ["ir", "Digital Radio", "2", "Bluetooth", "AUXIN"][i]
}));
const ok = "<status>FS_OK</status>";
const list = ok + modes.map((id, i) =>
  '<item key="' + i + '"><field name="id"><c8_array>' + id +
  '</c8_array></field><field name="label"><c8_array>' +
  (i === 1 ? "Digital Radio" : id) + '</c8_array></field></item>'
).join("");

function radio(config = {}) {
  const r = new Radio({ warn() {}, info() {} }, { name: "Kitchen", ...config });
  r.requests = [];
  r.client.fetchText = async path => {
    r.requests.push(path);
    return path.includes("LIST_GET_NEXT") ? list : ok;
  };
  return r;
}

function select(r, i) {
  return new Promise((resolve, reject) => {
    r.handleSetInput(r.inputServices[i], true, err => err ? reject(err) : resolve());
  });
}

test("existing configurations retain their names and have no input switches", () => {
  const r = radio();
  assert.equal(r.switchService.getCharacteristic(ConfiguredName).value, "Kitchen");
  assert.equal(r.volumeSliderService.getCharacteristic(ConfiguredName).value, "Kitchen Volume");
  assert.equal(r.inputServices.length, 0);
});

test("power, volume, presets and input names coexist on one HomeKit accessory", () => {
  const r = radio({ inputs, powerSwitchName: "Power", volumeName: "Sound",
    stations: [{ name: "News", preset: 1 }] });
  const a = new hap.Accessory("Kitchen", hap.uuid.generate("radio"));
  for (const service of r.getServices()) {
    if (service !== r.informationService) a.addService(service);
  }
  const services = [r.switchService, r.volumeSliderService, r.stationServices[0].service,
    ...r.inputServices.map(i => i.service)];
  assert.deepEqual(services.map(s => s.getCharacteristic(ConfiguredName).value),
    ["Power", "Sound", "News", ...modes]);
});

test("all five modes select exclusively by ID, label or number and clear the preset", async () => {
  const r = radio({ inputs, stations: [{ name: "News", preset: 1 }] });
  r.lastKnownPresetKey = 0;
  r.syncStationSwitchesFromPresetKey(0);
  for (let i = 0; i < modes.length; i++) {
    await select(r, i);
    assert.deepEqual(r.requests.slice(-2), ["/fsapi/SET/netRemote.sys.power?value=1",
      "/fsapi/SET/netRemote.sys.mode?value=" + i]);
    assert.deepEqual(r.inputServices.map(s => s.service.getCharacteristic(On).value),
      modes.map((_, j) => i === j));
  }
  assert.equal(r.stationServices[0].service.getCharacteristic(On).value, false);
});

test("a rejected mode restores the old selection and reports failure", async () => {
  const r = radio({ inputs, autoPowerOnOnInput: false });
  await select(r, 0);
  assert.equal(r.requests.some(p => p.includes("power")), false);
  r.client.fetchText = async () => "<status>FS_FAIL</status>";
  await assert.rejects(select(r, 1), /rejected/);
  assert.equal(r.lastKnownModeKey, 0);
  assert.equal(r.inputServices[0].service.getCharacteristic(On).value, true);
});

test("numeric fallback works without discovery and empty responses are not mode zero", async () => {
  const r = radio({ inputs });
  r.client.getValidModes = async () => { throw new Error("offline"); };
  await select(r, 2);
  assert.equal(r.lastKnownModeKey, 2);
  await assert.rejects(select(r, 1), /unavailable/);
  r.client.fetchText = async () => "";
  await assert.rejects(r.client.getMode(), /Invalid mode/);
});

test("a change on the radio is read back and clears the previous station", async () => {
  const r = radio({ inputs, enableVolume: false, stations: [{ name: "News", preset: 1 }] });
  await select(r, 1);
  r.lastKnownPresetKey = 0;
  r.syncStationSwitchesFromPresetKey(0);
  r.ip = "mock";
  r.client.fetchText = async path => path.includes("sys.mode")
    ? "<fsapiResponse><status>FS_OK</status><value><u32>4</u32></value></fsapiResponse>"
    : "<value><u8>1</u8></value>";
  r.startPolling();
  clearInterval(r.pollTimer);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(r.lastKnownModeKey, 4);
  assert.equal(r.inputServices[4].service.getCharacteristic(On).value, true);
  assert.equal(r.inputServices[1].service.getCharacteristic(On).value, false);
  assert.equal(r.stationServices[0].service.getCharacteristic(On).value, false);
});
