import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createStudio } from "../desktop/studio.js";
import { createMediaAccess } from "../desktop/media.js";
import { readScenario, writeReport } from "../desktop/cli.js";
import { createController } from "../roku/ecp.js";
import { paths, storage } from "../checks/storage.js";
import { createStorage } from "../desktop/storage.js";

const ip = "192.168.1.17";

test("macOS checks saved inputs silently and prompts only once for a selected track", async () => {
  const prompts = [];
  const states = { camera: "not-determined", microphone: "not-determined" };
  const media = createMediaAccess({
    getMediaAccessStatus: device => states[device],
    async askForMediaAccess(device) {
      prompts.push(device);
      await Promise.resolve();
      states[device] = "granted";
      return true;
    }
  });
  const cameraOnly = { video: true, audio: false, prompt: true };
  assert.deepEqual(await media.access({ video: true, audio: true }), { camera: false, microphone: false });
  assert.equal(media.granted("unknown"), false);
  assert.deepEqual(prompts, []);
  await Promise.all([media.access(cameraOnly), media.access(cameraOnly)]);
  assert.equal(media.granted("video"), true);
  assert.equal(media.granted("audio"), false);
  assert.deepEqual(await media.access({ video: true, audio: true }), { camera: true, microphone: false });
  await media.access(cameraOnly);
  assert.deepEqual(prompts, ["camera"]);
  await media.access({ audio: true, prompt: true });
  assert.deepEqual(prompts, ["camera", "microphone"]);
});

test("macOS must confirm the grant even when Allow was clicked", async () => {
  const prompts = [];
  const media = createMediaAccess({
    getMediaAccessStatus: () => "not-determined",
    async askForMediaAccess(device) { prompts.push(device); return true; }
  });
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await media.access({ video: true, audio: true, prompt: true }),
      { camera: false, microphone: false });
  }
  assert.deepEqual(prompts, ["camera"]);
});

test("macOS does not re-prompt after denial or ask for audio when camera access fails", async () => {
  const prompts = [];
  const media = createMediaAccess({
    getMediaAccessStatus: device => device === "camera" ? "denied" : "not-determined",
    async askForMediaAccess(device) { prompts.push(device); return false; }
  });
  assert.deepEqual(await media.access({ video: true, audio: true, prompt: true }),
    { camera: false, microphone: false });
  assert.deepEqual(prompts, []);
});

test("desktop rejects unknown operations and arbitrary preview paths", async t => {
  const studio = createStudio({ storage });
  t.after(() => studio.close());
  await assert.rejects(studio.invoke("readFile", { path: "settings.json" }), /Unknown/);
  await assert.rejects(studio.invoke("screenshot", { mime: "image/png", data: "text" }), /binary/);
  const result = await studio.serve(new Request("capture://local/desktop/main.js"));
  assert.equal(result.status, 404);
});

test("closing the window releases held keys and stops log subscriptions once", async () => {
  const calls = [], received = [];
  let stopped = 0;
  const studio = createStudio({
    storage, control: createController(async (_, path) => calls.push(path)),
    emit: (channel, event) => received.push({ channel, event }),
    logs: (_, emit) => {
      emit({ connected: true });
      return () => { stopped++; };
    }
  });
  await studio.invoke("logs", { ip, id: 1 });
  assert.deepEqual(received, [{ channel: "logs", event: { id: 1, connected: true } }]);
  await studio.invoke("keydown", { ip, key: "Left" });
  await Promise.all([studio.close(), studio.close()]);
  assert.equal(stopped, 1);
  assert.deepEqual(calls, ["keydown/Left", "keyup/Left"]);
  await assert.rejects(studio.invoke("keypress", { ip, key: "Up" }), /closing/);
});

test("desktop shutdown removes an unfinished recording", async () => {
  const directory = join(paths.directory, "closing");
  const downloads = join(paths.downloads, "closing");
  const studio = createStudio({ storage: createStorage({ directory, downloads }) });
  const data = Uint8Array.from(Buffer.from("1a45dfa300000000000000000000", "hex")).buffer;
  await studio.invoke("recording", { mime: "video/webm", offset: 0, data });
  const folder = join(downloads, "Captures");
  assert.equal((await readdir(folder)).length, 1);
  await studio.close();
  assert.deepEqual(await readdir(folder), []);
});

test("CLI validates the target and writes a report in its own directory", async () => {
  const file = join(paths.directory, "..", "scenario.json");
  const scenario = { steps: [{ action: "wait", ms: 1 }] };
  await writeFile(file, JSON.stringify(scenario));
  assert.equal(await readScenario([]), null);
  await assert.rejects(readScenario(["--scenario", file, "8.8.8.8"]), /Usage/);
  const job = await readScenario(["--scenario", file, ip], paths.downloads);
  assert.deepEqual(job.scenario, scenario);
  const report = { status: "COMPLETED", steps: [] };
  assert.equal(await writeReport(job.dir, report), 0);
  assert.deepEqual(JSON.parse(await readFile(join(job.dir, "report.json"), "utf8")), report);
});

test("shutdown releases an in-flight keydown and skips queued input", async () => {
  const calls = [];
  let resolveKey;
  const control = createController(async (_, path) => {
    calls.push(path);
    if (path === "keydown/Down") await new Promise(resolve => { resolveKey = resolve; });
  });
  const down = control("keydown", { ip, key: "Down" });
  await new Promise(resolve => setImmediate(resolve));
  const queued = control("keypress", { ip, key: "Select" });
  const shutdown = control.shutdown();
  resolveKey();
  await down;
  await assert.rejects(queued, /shutting down/);
  await shutdown;
  assert.deepEqual(calls, ["keydown/Down", "keyup/Down"]);
});
