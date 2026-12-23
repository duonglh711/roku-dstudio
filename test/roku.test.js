import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createStudio } from "../desktop/studio.js";
import { paths, storage } from "../checks/storage.js";
import { createStorage } from "../desktop/storage.js";
import { holdKey } from "../renderer/bridge.js";
import { createController } from "../roku/ecp.js";
import { localIP, deviceInfo, appList } from "../roku/protocol.js";
import { discover, isRokuReply } from "../roku/discovery.js";
import { lineReader, redact } from "../roku/logs.js";
import { runScenario } from "../roku/scenario.js";

const ip = "192.168.1.23";

test("device preferences and capture folder survive app restarts", async t => {
  const studio = createStudio({ storage });
  t.after(() => studio.close());
  const { invoke: api } = studio;
  // Apply a settings change through the same handler as the preload bridge.
  const update = patch => api("preferences/update", patch);
  const { downloads } = paths;
  const defaultFolder = join(downloads, "Captures");
  assert.deepEqual(await api("preferences"), { folder: defaultFolder, downloads, defaultFolder });
  const folder = join(downloads, "Ảnh Roku", "tests");
  const roku = { recent: [{ ip, name: "Test", number: "1", serial: "abc" }], lastIP: ip };
  const source = { camera: "opaque", cameraLabel: "HDMI", microphone: "mic",
    microphoneLabel: "USB", monitor: true, disconnected: false };
  await Promise.all([update({ roku: { connect: roku.recent[0] } }), update({ source, "restore-source": false }), update({ folder })]);
  const saved = { roku, source, folder, downloads, defaultFolder, "restore-source": false };
  assert.deepEqual(await createStorage(paths).preferences(), saved);
  await assert.rejects(update({ folder: "../not-an-absolute-path" }), /full path/);
  await assert.rejects(update({ folder: join(paths.directory, "settings.json") }), /Cannot write/);
  await assert.rejects(update({ roku: { connect: { ip: "8.8.8.8" } } }), /Invalid/);
  await assert.rejects(update({ "share-frames": true }), /Unknown/);
  assert.deepEqual(await api("preferences"), saved);
  const other = { ip: "192.168.1.24", name: "Second", number: "2", serial: "xyz" };
  const combined = await update({ roku: { connect: other } });
  assert.deepEqual(combined.roku.recent, [other, roku.recent[0]]);
  assert.deepEqual((await update({ roku: { forget: other.ip } })).roku, { recent: roku.recent, lastIP: "" });

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
  // Submit standalone ArrayBuffers like the Electron bridge.
  const send = (body = png, mime = "image/png") => api("screenshot", { mime, data: Uint8Array.from(body).buffer });
  await assert.rejects(send(png, "image/jpeg"), /Invalid screenshot/);
  await assert.rejects(send(Buffer.from("<svg/>"), "image/svg+xml"), /Invalid screenshot/);
  await assert.rejects(send(Buffer.from("not an image")), /Invalid screenshot/);
  const files = await Promise.all(Array.from({ length: 5 }, () => send()));
  assert.equal((await readdir(folder)).length, files.length);
  for (const file of files) {
    assert.equal(file.folder, folder);
    assert.match(file.name, /^screen-[\w-]+\.png$/);
    assert.deepEqual(await readFile(join(folder, file.name)), png);
  }
  // Finalize a short clip in a single write.
  const record = (body, mime = "video/webm") => api("recording", {
    mime, offset: 0, final: true, data: Uint8Array.from(body).buffer
  });
  const webm = Buffer.from("1a45dfa300000000000000000000", "hex");
  const mp4 = Buffer.from("000000186674797069736f6d0000", "hex");
  await assert.rejects(record(png, "image/png"));
  await assert.rejects(record(webm, "video/mp4"));
  await assert.rejects(record(webm.subarray(0, 4)));
  assert.equal((await readdir(folder)).length, files.length);
  for (const [body, type] of [[webm, "video/webm"], [mp4, "video/mp4"]]) {
    const clip = await record(body, type);
    assert.equal(clip.folder, folder);
    assert.match(clip.name, /^clip-[\w-]+\.(webm|mp4)$/);
    assert.deepEqual(await readFile(join(folder, clip.name)), body);
  }
  assert.equal((await update({ folder: "" })).folder, defaultFolder);
  assert.equal((await createStorage(paths).preferences()).folder, defaultFolder);
  assert.equal((await send()).folder, defaultFolder);
});

test("recording chunks save in order and previews stream only the original file", async t => {
  const directory = join(paths.directory, "streamed");
  const downloads = join(paths.downloads, "streamed");
  const folder = join(downloads, "Captures");
  const studio = createStudio({ storage: createStorage({ directory, downloads }) });
  t.after(() => studio.close());
  // Append a clip fragment at the byte offset acknowledged by the writer.
  const send = (body, id, offset, final = false) => studio.invoke("recording", {
    mime: "video/webm", id, offset, final, data: Uint8Array.from(body).buffer
  });
  const clip = Buffer.alloc(190000, 5);
  clip.writeUInt32BE(0x1a45dfa3);
  await assert.rejects(send(Buffer.alloc(32), undefined, 0));
  assert.deepEqual(await readdir(folder), []);
  const first = await send(clip.subarray(0, 6), undefined, 0);
  assert.equal(first.size, 6);
  const [part] = await readdir(folder);
  assert.match(part, /\.part$/);
  assert.deepEqual(await readFile(join(folder, part)), clip.subarray(0, 6));
  await assert.rejects(send(clip, first.id, 0));
  const next = await send(clip.subarray(6, -12), first.id, first.size);
  assert.equal(next.size, clip.length - 12);
  const saved = await send(clip.subarray(-12), next.id, next.size, true);
  await assert.rejects(send(clip, first.id, 0));
  assert.deepEqual(await readdir(folder), [saved.name]);
  assert.deepEqual(await readFile(join(folder, saved.name)), clip);
  assert.match(saved.preview, /^capture:\/\/local\/[\da-f-]+$/);
  // Read the private capture protocol with optional range headers.
  const read = headers => studio.serve(new Request(saved.preview, { headers }));
  assert.equal((await studio.serve(new Request("capture://local/settings.json"))).status, 404);
  const response = await read({ Range: "bytes=4-31" });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("content-range"), "bytes 4-31/" + clip.length);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), clip.subarray(4,32));
  assert.equal((await read({ Range: "bytes=999999-" })).status, 416);
  await writeFile(join(folder, saved.name), "replaced");
  assert.equal((await read()).status, 404);

  const png = Buffer.from("89504e470d0a1a0a00000000", "hex");
  const image = await studio.invoke("screenshot", { data: Uint8Array.from(png).buffer, mime: "image/png" });
  const preview = new Request(image.preview);
  assert.deepEqual(Buffer.from(await (await studio.serve(preview)).arrayBuffer()), png);
  assert.ok(await studio.invoke("preview/forget", { url: image.preview }));
  assert.equal((await studio.serve(preview)).status, 404);
  assert.deepEqual(await readFile(join(folder, image.name)), png);
});

/** Build a simulated scenario driver with per-test overrides. */
function driver(overrides = {}) {
  return {
    getDevice: () => ({ ip }),
    getLogs: () => [],
    active: async () => ({ id: "dev" }),
    screenshot: async () => ({ name: "screen.png" }),
    logsOnline: () => true,
    ...overrides
  };
}

test("validates all test steps before issuing device commands", async () => {
  let presses = 0;
  const first = { action: "keypress", key: "Home" };
  const frame = { action: "checkpoint", id: "a" };
  for (const steps of [[first, frame, frame], [first, { action: "wait", ms: -1 }], [first, { action: "keypress", key: "bad" }]]) {
    await assert.rejects(runScenario({ steps }, driver({ press: () => presses++ })), /Invalid/);
  }
  assert.equal(presses, 0);
});

test("requires review of captured frames and keeps typed text and parameters out of reports", async () => {
  const report = await runScenario({ steps: [
    { action: "launch", channelId: "dev", params: { token: "PRIVATE" } },
    { action: "text", text: "PRIVATE" },
    { action: "assertApp", channelId: "dev" },
    { action: "checkpoint", id: "home" }
  ] }, driver({ launch: async () => {}, type: async () => {} }));
  assert.equal(report.status, "REVIEW");
  assert.equal(report.steps[3].screenshot, "screen.png");
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/);
});

test("distinguishes product assertions from missing evidence and cancelled tests", async () => {
  // Run one step with controlled device behavior and cancellation settings.
  const run = async (step, overrides, options) => (await runScenario({ steps: [step] }, driver(overrides), options)).status;
  assert.equal(await run({ action: "assertApp", channelId: "other" }), "FAIL");
  assert.equal(await run({ action: "assertApp", channelId: "dev" }, { active: async () => null }), "BLOCKED");
  assert.equal(await run({ action: "checkpoint", id: "test", network: [{}] }), "BLOCKED");
  assert.equal(await run({ action: "checkpoint", id: "test" }, { screenshot: async () => { throw new Error("offline"); } }), "BLOCKED");
  assert.equal(await run({ action: "wait", ms: 3000 }, {}, { signal: AbortSignal.abort() }), "CANCELLED");
});

test("log assertions ignore previous runs and cannot reuse the same line", async () => {
  const rows = [{ id: 1, message: "ready" }];
  const mock = driver({
    press: async () => rows.push({ id: 2, message: "ready" }),
    getLogs: ({ since = 0 } = {}) => rows.filter(e => e.id > since)
  });
  const wait = { action: "waitLog", includes: "ready", timeout: 0 };
  assert.equal((await runScenario({ steps: [wait] }, mock)).status, "FAIL");
  const report = await runScenario({ steps: [{action:"keypress",key:"Home"}, wait, wait] }, mock);
  assert.deepEqual(report.steps.map(s => s.status), ["COMPLETED", "COMPLETED", "FAIL"]);
  assert.equal((await runScenario({ steps: [wait] }, driver({ logsOnline: () => false }))).status, "BLOCKED");
});

test("device operations accept only private or link-local IPv4 addresses", () => {
  for (const value of [ip, "10.0.0.2", "172.16.4.1", "172.31.0.1", "169.254.1.1"]) {
    assert.equal(localIP(value), true);
  }
  for (const value of ["localhost", "127.0.0.1", "10.0.0.256", "172.32.0.1", "8.8.8.8",
    "192.168.1.1:8080", "10.0.0.1/path", "10.0.0.4@example.com", "0.0.0.0", undefined]) {
    assert.equal(localIP(value), false);
  }
});

test("recognizes Roku SSDP messages only", () => {
  assert.ok(isRokuReply("HTTP/1.1 200 OK\r\nSt: roku:ecp\r\nUSN: uuid:roku:ecp:test\r\n\r\n"));
  assert.ok(!isRokuReply("HTTP/1.1 200 OK\r\nST: ssdp:all\r\n\r\n"));
  assert.ok(!isRokuReply("HTTP/1.1 404 Not Found\r\nST: roku:ecp\r\n\r\n"));
});

test("discovery verifies saved and connected addresses even without SSDP replies", async t => {
  const active = "192.168.4.241", offline = "192.168.4.242";
  const calls = [];
  const studio = createStudio({
    storage: { preferences: async () => ({ roku: { recent: [{ ip, name: "Old name" }, { ip: offline }] } }) },
    scan: options => discover({ ...options, search: async () => {} }),
    info: async address => {
      calls.push(address);
      if (address === offline) throw new Error("Unavailable");
      return { ip: address, name: "Live Roku" };
    }
  });
  t.after(() => studio.close());
  const { invoke: api } = studio;
  assert.deepEqual(await api("discover", { ip: active }), [
    { ip: active, name: "Live Roku" }, { ip, name: "Live Roku" }
  ]);
  assert.deepEqual(calls, [active, ip, offline]);
});

test("discovery merges live replies once per local IP and tolerates unavailable multicast", async () => {
  const calls = [];
  // Record each attempted lookup and return a simulated identity.
  const info = async address => { calls.push(address); return { ip: address }; };
  const other = "192.168.4.242";
  const devices = await discover({ knownIPs: [ip, ip], info, search: async found => {
    [ip, other, other, "8.8.8.8"].forEach(found);
  } });
  assert.deepEqual(devices, [{ ip }, { ip: other }]);
  assert.deepEqual(calls, [ip, other]);
  // Simulate a LAN adapter where multicast is unavailable.
  const search = async () => { throw new Error("Multicast unavailable"); };
  assert.deepEqual(await discover({ knownIPs: [ip], info, search }), [{ ip }]);
  await assert.rejects(discover({ search }), /Multicast unavailable/);
});

test("explicit Roku discovery covers both LANs without history or multicast", async () => {
  const interfaces = {
    Ethernet: [{ address: "192.168.1.2", cidr: "192.168.1.2/24" }],
    "Wi-Fi": [{ address: "192.168.4.206", cidr: "192.168.4.206/24" }],
    "vEthernet (WSL)": [{ address: "172.23.208.1", cidr: "172.23.208.1/20" }],
    Loopback: [{ address: "127.0.0.1", cidr: "127.0.0.1/8", internal: true }]
  };
  const calls = [], progress = [];
  const rokus = ["192.168.1.5", "192.168.4.241"];
  const options = { interfaces, search: async () => {}, info: async ip => {
    calls.push(ip);
    if (!rokus.includes(ip)) throw new Error("No Roku");
    return { ip };
  } };
  assert.deepEqual(await discover(options), []);
  assert.equal(calls.length, 0);
  const results = await discover({ ...options, subnets: true, onProgress: p => progress.push(p) });
  assert.deepEqual(results.map(device => device.ip), rokus);
  assert.equal(calls.length, 506);
  assert.equal(new Set(calls).size, 506);
  assert.deepEqual(calls.slice(0, 2), ["192.168.1.1", "192.168.4.1"]);
  assert.ok(!calls.includes("192.168.1.2") && !calls.includes("192.168.4.206"));
  assert.ok(calls.every(ip => /^192\.168\.[14]\./.test(ip) && !/\.(0|255)$/.test(ip)));
  assert.deepEqual(progress[0].networks, ["192.168.1.0/24", "192.168.4.0/24"]);
  assert.ok(progress.some(p => p.devices.length === 1 && p.checked < p.total));
  assert.equal(progress.at(-1).checked, 506);
});

test("Roku discovery respects narrower masks and avoids repeated checks", async () => {
  const entries = [{ address: "192.168.4.205", cidr: "192.168.4.205/30" }];
  const calls = [];
  await discover({
    interfaces: { en0: entries, en1: entries }, subnets: true,
    knownIPs: ["192.168.4.206"], search: async found => found("192.168.4.206"),
    info: async ip => { calls.push(ip); return { ip }; }
  });
  assert.deepEqual(calls, ["192.168.4.206"]);
});

test("reads Roku identities without exposing unrelated XML fields", () => {
  const device = deviceInfo('<?xml version="1.0"?><device-info><model-name>Roku</model-name>' +
    "<user-device-name>QA &amp; Dev &#x26; Test</user-device-name><model-number>1234</model-number>" +
    "<serial-number>serial</serial-number><developer-enabled>true</developer-enabled>" +
    "<wifi-mac>unused</wifi-mac></device-info>", ip);
  assert.equal(device.ip, ip);
  assert.equal(device.name, "QA & Dev & Test");
  assert.equal(device.developer, true);
  assert.equal(device.number, "1234");
  assert.doesNotMatch(JSON.stringify(device), /unused/);
  assert.throws(() => deviceInfo("<html>unexpected</html>", ip));
});

test("parses installed and active apps", () => {
  assert.deepEqual(appList('<apps><app id="dev" version="2.1">QA &amp; Dev</app><app id="11">Other</app></apps>'), [
    { id: "dev", name: "QA & Dev", version: "2.1" }, { id: "11", name: "Other", version: "" }
  ]);
  assert.equal(appList("<active-app><app id='dev'>Example</app></active-app>")[0].id, "dev");
  assert.throws(() => appList("<html></html>"));
});

test("preserves text order, URL encoding, and command order after errors", async () => {
  const paths = [];
  const control = createController(async (address, path, method) => {
    assert.equal(address, ip);
    assert.equal(method, "POST");
    paths.push(path);
    if (path === "keypress/Home") throw new Error("timeout");
  });
  await Promise.all([
    assert.rejects(control("keypress", { ip, key: "Home" }), /timeout/),
    control("text", { ip, text: "ă /" }),
    control("keypress", { ip, key: "Down" }),
    control("launch", { ip, channelId: "dev", params: { contentId: "A+B&?", mediaType: "movie" } })
  ]);
  assert.deepEqual(paths, [
    "keypress/Home", "keypress/Lit_%C4%83", "keypress/Lit_%20", "keypress/Lit_%2F",
    "keypress/Down", "launch/dev?contentId=A%2BB%26%3F&mediaType=movie"
  ]);
});

test("only raster channel artwork is returned through the desktop bridge", async t => {
  const images = new Map([
    ["dev", ["image/png", Buffer.from("89504e470d0a1a0a", "hex")]],
    ["1", ["image/webp", Buffer.from("RIFF0000WEBP")]],
    ["2", ["image/jpeg", Buffer.from("ffd8ffe0", "hex")]]
  ]);
  const control = createController(async (address, path) => {
    assert.equal(address, ip);
    assert.match(path, /^query\/icon\/\w+$/);
    return images.get(path.split("/").pop())?.[1] ?? Buffer.from("<svg></svg>");
  });
  const studio = createStudio({ control });
  t.after(() => studio.close());
  const { invoke: api } = studio;
  for (const [channelId, [mime, data]] of images) {
    const result = await api("icon", { ip, channelId });
    assert.equal(result.mime, mime);
    assert.deepEqual(result.data, data);
  }
  await assert.rejects(api("icon", { ip, channelId: "3" }), /artwork/);
});

test("slow app and artwork lookups cannot block subsequent remote input", async () => {
  const paths = [];
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const control = createController(async (_, path) => {
    if (path.startsWith("query/")) await pending;
    paths.push(path);
    if (path.startsWith("query/icon/")) return Buffer.from("RIFF0000WEBP");
    return '<apps><app id="dev">Example</app></apps>';
  });
  const all = control("apps", { ip });
  const active = control("active", { ip });
  const artwork = control("icon", { ip, channelId: "dev" });
  const key = control("keypress", { ip, key: "Right" });
  await new Promise(resolve => setImmediate(resolve));
  release();
  await Promise.all([all, active, artwork, key]);
  assert.equal(paths[0], "keypress/Right");
});

test("invalid commands and invalid addresses never reach transport", async () => {
  let calls = 0;
  const control = createController(async () => calls++);
  assert.throws(() => control("apps", { ip: "bad" }));
  await assert.rejects(control("keypress", { ip, key: "../foo" }));
  await assert.rejects(control("keydown", { ip, key: "../foo" }));
  await assert.rejects(control("keyup", { ip, key: "unknown" }));
  await assert.rejects(control("launch", { ip, channelId: ".." }));
  await assert.rejects(control("icon", { ip, channelId: "../apps" }));
  await assert.rejects(control("icon", { ip }));
  assert.throws(() => control("icon", { ip: "8.8.8.8", channelId: "dev" }));
  await assert.rejects(control("text", { ip, text: "x".repeat(257) }));
  await assert.rejects(control("invalid", { ip }));
  assert.equal(calls, 0);
});

test("holds are paired, time out, and ignore a stale keyup on the same device", async () => {
  const calls = [];
  const control = createController(async (_, path, method) => {
    assert.equal(method, "POST");
    calls.push(path);
  }, 35);
  const key = "Right";
  const first = await control("keydown", { ip, key });
  const second = await control("keydown", { ip, key });
  await control("keyup", { ip, key, holdId: first.holdId });
  assert.deepEqual(calls, ["keydown/Right", "keyup/Right", "keydown/Right"]);
  await sleep(65);
  await control("keyup", { ip, key, holdId: second.holdId });
  assert.deepEqual(calls, ["keydown/Right", "keyup/Right", "keydown/Right", "keyup/Right"]);
});

test("release is attempted after a lost keydown response and retried on transport error", async () => {
  const calls = [];
  const control = createController(async (_, path) => {
    calls.push(path);
    if (calls.length < 3) throw new Error("network error");
  });
  await assert.rejects(control("keydown", { ip, key: "Select" }), /network error/);
  await control("keypress", { ip, key: "Up" });
  assert.deepEqual(calls, ["keydown/Select", "keyup/Select", "keyup/Select", "keypress/Up"]);
});

test("hold steps validate duration before sending commands and release even on cancellation", async t => {
  const calls = [];
  const stop = new AbortController();
  const studio = createStudio({ control: createController(async (_, path) => {
    calls.push(path);
    if (path === "keydown/Left") stop.abort();
  }) });
  t.after(() => studio.close());
  globalThis.window = { studio: { call: studio.invoke } };
  t.after(() => { delete globalThis.window; });
  const target = driver({ hold: (key, ms, signal) => holdKey(ip, key, ms, signal) });
  for (const ms of [0, -1, 1.5, "300", 30001, undefined]) {
    await assert.rejects(runScenario({ steps: [{ action: "hold", key: "Right", ms }] }, target), /Invalid/);
  }
  assert.deepEqual(calls, []);
  const report = await runScenario({ steps: [
    { action: "hold", key: "Right", ms: 30 },
    { action: "hold", key: "Left", ms: 10000 }
  ] }, target, { signal: stop.signal });
  assert.equal(report.status, "CANCELLED");
  assert.deepEqual(calls, ["keydown/Right", "keyup/Right", "keydown/Left", "keyup/Left"]);
});

test("redacts sensitive fields and query strings before streaming", () => {
  for (const entry of ["Authorization: Bearer PRIVATE", "Cookie: sess=PRIVATE", '{"password":"PRIVATE"}',
    "api_key=PRIVATE", "accessToken=PRIVATE", "GET /path?term=PRIVATE&lang=PRIVATE", "Bearer PRIVATE"]) {
    assert.doesNotMatch(redact(entry), /PRIVATE/);
  }
  const lines = [];
  const read = lineReader(line => lines.push(line));
  read("ready\r\npass");
  read("word=PRIVATE\n" + "a".repeat(20000));
  read("sensitive tail\ncomplete\n");
  assert.deepEqual(lines, ["ready", "[redacted]", "[Long log line omitted]", "complete"]);
});
