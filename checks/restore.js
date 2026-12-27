import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { join } from "node:path";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { entry, launch } from "./electron.js";
import { storage, paths } from "./storage.js";

const first = { ip: "192.168.1.12", number: "123", name: "Test Roku", serial: "one" };
const moved = { ...first, ip: "192.168.1.14" };
const second = { ...first, ip: "192.168.1.13", serial: "two" };
let profileApp, deniedApp;

const desktop = await launch("restore");
try {
  const { page } = desktop;
  await desktop.set({ devices: [first, second] });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    const media = navigator.mediaDevices;
    const enumerate = media.enumerateDevices.bind(media);
    const getUserMedia = media.getUserMedia.bind(media);
    const createGain = AudioContext.prototype.createGain;
    // Expose the preview gain node so the test can inspect audio boost.
    AudioContext.prototype.createGain = function () {
      window.previewGain = createGain.call(this);
      return window.previewGain;
    };
    window.opens = [];
    // Filter simulated inputs to reproduce a missing capture device.
    media.enumerateDevices = async () => (await enumerate()).filter(d => d.kind !== sessionStorage.omit);
    // Intercept media requests to exercise the recovery paths.
    media.getUserMedia = options => {
      window.opens.push(options);
      if (sessionStorage.denied) {
        return Promise.reject(new DOMException("Access denied", "NotAllowedError"));
      }
      if (sessionStorage.busy && window.opens.length === 1) {
        return Promise.reject(new DOMException("Device busy", "NotReadableError"));
      }
      return getUserMedia(options);
    };
    const play = HTMLMediaElement.prototype.play;
    // Simulate a desktop playback restriction during preview restoration.
    HTMLMediaElement.prototype.play = function () {
      if (sessionStorage.mutedOnly && !this.muted) {
        return Promise.reject(new DOMException("Autoplay blocked", "NotAllowedError"));
      }
      return play.call(this);
    };
  });
  // Wait for the device and preview restoration attempts to settle.
  const ready = () => page.evaluate(() => window.roku.ready);
  // Reload the workspace and return its restored state.
  const reload = async () => { await page.reload(); return ready(); };
  // Select a simulated device through the public automation API.
  const connect = device => page.evaluate(ip => window.roku.connect(ip), device.ip);
  // Read the active capture track IDs from the preview.
  const tracks = () => page.evaluate(() => document.getElementById("video").srcObject.getTracks()
    .map(t => t.getSettings().deviceId).sort());
  // Hide one class of input on the next device enumeration.
  const omit = kind => page.evaluate(k => { sessionStorage.omit = k; }, kind);
  // Open the workspace settings dialog.
  const settings = () => page.click('[data-open="settings"]');
  await page.goto(entry);
  assert.deepEqual(await ready(), { device: null, preview: false });
  assert.deepEqual(await desktop.get("requests"), []);
  assert.equal(await page.evaluate(() => window.opens.length), 0);

  // A stale profile must never seed the desktop session or override its settings.
  await page.evaluate(({ ip, name, number }) =>
    localStorage.setItem("studio.devices", JSON.stringify([{ ip, name, number }])), second);
  assert.deepEqual(await reload(), { device: null, preview: false });
  assert.deepEqual(await desktop.get("requests"), []);
  await connect(first);
  assert.deepEqual((await reload()).device, first);
  await page.click("#choose");
  await page.waitForSelector("#start-video:enabled");
  // Inspect the current source selector in the picker.
  const input = id => page.locator("#" + id).evaluate(select => [...select.options]
    .filter(o => o.value && !["default", "communications"].includes(o.value)).at(-1)?.value);
  const camera = await input("camera"), audio = await input("microphone");
  assert.ok(camera && audio);
  await page.selectOption("#camera", camera);
  await page.selectOption("#microphone", audio);
  await page.click("#start-video");
  await page.waitForSelector("#video");
  assert.ok(await page.locator("#signal").isHidden());
  // Dispatch a simulated interruption or recovery on the live video track.
  const videoTrackEvent = name => page.locator("#video").evaluate((video, type) =>
    video.srcObject.getVideoTracks()[0].dispatchEvent(new Event(type)), name);
  await videoTrackEvent("mute");
  assert.ok(await page.locator("#signal-label").isVisible());
  await videoTrackEvent("unmute");
  assert.ok(await page.locator("#signal").isHidden());
  await page.click("#sound");
  const ids = await tracks();
  assert.deepEqual(ids, [camera, audio].sort());
  await page.hover("#sound");
  const volume = page.locator("#preview-volume");
  // Wait until boosted audio replaces the monitor's native output.
  const boosted = () => page.waitForFunction(() =>
    window.previewGain?.context.state === "running" && window.previewGain.gain.value > 1.99 &&
    document.getElementById("video").volume === 0);
  assert.equal(await volume.inputValue(), "100");
  await volume.fill("200");
  await boosted();
  assert.equal(await page.textContent("#volume-value"), "200%");
  assert.ok(await page.locator("#signal").isHidden());
  assert.deepEqual(await reload(), { device: first, preview: true });
  assert.deepEqual(await tracks(), ids);
  assert.equal(await page.locator("#video").evaluate(v => v.muted || v.paused), false);
  assert.equal(await volume.inputValue(), "200");
  await boosted();
  await page.click("#sound");
  assert.equal(await page.evaluate(() => window.previewGain.context.state), "closed");
  await volume.fill("210");
  await boosted();
  assert.equal(await page.getAttribute("#sound", "aria-pressed"), "true");
  await volume.fill("80");
  assert.equal(await page.evaluate(() => window.previewGain.context.state), "closed");
  assert.equal(await page.locator("#video").evaluate(v => v.volume), .8);
  await volume.fill("100");
  for (const width of [320, 1024, 1280, 1512, 1920]) {
    await page.setViewportSize({ width, height: 880 });
    await page.hover("#sound");
    assert.ok(await volume.isVisible());
    assert.ok(await page.locator(".toolbar").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForSelector("#stream.online");
  assert.equal(await desktop.get("scans"), 0);
  profileApp = await launch("restore");
  await profileApp.set({ devices: [first, second] });
  const profile = profileApp.page;
  profile.setDefaultTimeout(5000);
  await profile.goto(page.url());
  assert.deepEqual(await profile.evaluate(() => window.roku.ready), { device: first, preview: true });
  assert.equal(await profile.evaluate(() => localStorage.getItem("studio.devices")), null);
  // Read the capture selected in another desktop profile.
  const selected = p => p.locator("#video").evaluate(v => v.srcObject.getTracks().map(t => t.label).sort());
  assert.deepEqual(await selected(profile), await selected(page));
  await profile.click('[data-open="settings"]');
  assert.equal(await profile.title(), "Roku DStudio");
  assert.equal(await profile.textContent(".brand"), "Roku DStudio");
  assert.equal(await profile.textContent("#settings .credit span"), "duonglh711 - Duong Le");
  const defaultFolder = join(paths.downloads, "Captures");
  await mkdir("artifacts/check", { recursive: true });
  for (const width of [1512, 320]) {
    await profile.setViewportSize({ width, height: width === 320 ? 650 : 880 });
    assert.equal(await profile.locator("#settings").evaluate(el =>
      Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight)), 0);
    await profile.locator("#settings").screenshot({ path: "artifacts/check/settings-" + width + ".png" });
  }
  await profile.click("#settings .close");
  await profile.click("#captures");
  assert.equal(await profile.inputValue("#capture-folder"), defaultFolder);
  assert.ok(await profile.locator("#gallery").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  const folder = join(paths.downloads, "Ảnh chụp Roku");
  await profile.fill("#capture-folder", folder);
  await profile.click("#save-folder");
  await profile.waitForSelector("#reset-folder:enabled");
  await profile.click("#gallery .close");
  const url = await profile.evaluate(() => window.roku.screenshot());
  const [name] = await readdir(folder);
  assert.equal(url, "data:image/png;base64," + (await readFile(join(folder, name))).toString("base64"));
  await profileApp.close();
  profileApp = null;
  deniedApp = await launch("denied");
  await deniedApp.set({ devices: [first, second] });
  const denied = deniedApp.page;
  denied.setDefaultTimeout(5000);
  await denied.goto(page.url());
  assert.deepEqual(await denied.evaluate(() => window.roku.ready), { device: first, preview: false });
  await denied.click("#captures");
  assert.equal(await denied.inputValue("#capture-folder"), folder);
  await denied.click("#reset-folder");
  await denied.waitForFunction(path => document.getElementById("capture-folder").value === path, defaultFolder);
  await denied.click("#gallery .close");
  await denied.click("#choose");
  await denied.waitForSelector("#access:visible");
  assert.deepEqual(await deniedApp.get("prompts"), []);
  await denied.click("#access");
  await denied.waitForSelector("#access", { state: "hidden" });
  assert.deepEqual(await deniedApp.get("prompts"), ["camera"]);
  await denied.click("#audio-access");
  await denied.waitForFunction(() => document.getElementById("microphone").value);
  await denied.click("#start-video");
  await denied.waitForSelector("#video");
  assert.deepEqual(await selected(denied), await selected(page));
  assert.equal((await storage.preferences()).source.monitor, true);
  assert.deepEqual(await deniedApp.get("prompts"), ["camera", "microphone"]);
  // An input refresh must preserve a deliberate switch to video only.
  await denied.click("#change-source");
  await denied.waitForFunction(() => document.getElementById("microphone").value);
  await denied.selectOption("#microphone", "");
  const off = await denied.locator("#microphone option").first().elementHandle();
  await denied.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event("devicechange")));
  await denied.waitForFunction(option => !option.isConnected, off);
  assert.equal(await denied.inputValue("#microphone"), "");
  await deniedApp.set({ grants: ["camera"] });
  await denied.reload();
  assert.equal((await denied.evaluate(() => window.roku.ready)).preview, true);
  assert.equal(await denied.locator("#video").evaluate(v => v.srcObject.getAudioTracks().length), 0);
  await deniedApp.set({ grants: [] });
  await denied.reload();
  assert.equal((await denied.evaluate(() => window.roku.ready)).preview, false);
  await denied.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event("devicechange")));
  await sleep(650);
  assert.deepEqual(await deniedApp.get("prompts"), ["camera", "microphone"]);
  await deniedApp.close();
  deniedApp = null;
  await page.bringToFront();
  // A permission failure must not trigger a second attempt without audio.
  await page.evaluate(() => { sessionStorage.denied = "true"; });
  assert.equal((await reload()).preview, false);
  await page.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event("devicechange")));
  await sleep(650);
  assert.equal(await page.evaluate(() => window.opens.length), 1);
  await page.evaluate(() => {
    delete sessionStorage.denied;
    sessionStorage.busy = "true";
    sessionStorage.mutedOnly = "true";
  });
  assert.deepEqual(await reload(), { device: first, preview: true });
  assert.equal(await page.evaluate(() => window.opens.length), 2);
  assert.deepEqual(await tracks(), ids);
  assert.equal(await page.locator("#video").evaluate(v => v.muted && !v.paused), true);
  await page.evaluate(() => sessionStorage.clear());

  // Old IP now belongs to a same-model device. Match only by serial.
  await desktop.set({ devices: [{ ...second, ip: first.ip }, moved, second] });
  assert.deepEqual((await reload()).device, moved);
  assert.equal(await page.locator("#video").evaluate(v => v.muted), false);
  assert.equal(await desktop.get("scans"), 1);
  await desktop.set({ devices: [second] });
  assert.deepEqual(await reload(), { device: null, preview: true });
  await desktop.set({ devices: [moved, second] });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForFunction(() => window.roku.getDevice()?.serial === "one");

  // A manual selection takes priority over an in-flight restore.
  await desktop.set({ delayed: moved.ip });
  await page.reload();
  await connect(second);
  await sleep(400);
  assert.deepEqual(await page.evaluate(() => window.roku.getDevice()), second);
  await desktop.set({ delayed: null });

  await omit("audioinput");
  assert.deepEqual(await reload(), { device: second, preview: true });
  assert.deepEqual(await tracks(), [camera]);
  await omit("videoinput");
  assert.deepEqual(await reload(), { device: second, preview: false });
  assert.equal(await page.evaluate(() => window.opens.length), 0);
  await omit("");
  await page.evaluate(() => navigator.mediaDevices.dispatchEvent(new Event("devicechange")));
  await page.waitForSelector("#video");
  assert.deepEqual(await tracks(), ids);

  await settings();
  await page.uncheck("#restore-device");
  await page.uncheck("#restore-source");
  const count = (await desktop.get("requests")).length;
  assert.deepEqual(await reload(), { device: null, preview: false });
  assert.equal((await desktop.get("requests")).length, count);
  assert.equal(await page.evaluate(() => window.opens.length), 0);
  await settings();
  await page.check("#restore-device");
  await page.check("#restore-source");
  await page.click("#settings .close");
  await page.waitForSelector("#video");
  await page.waitForSelector("#device.online");
  await page.click("#change-source");
  await page.click("#stop-video");
  await page.evaluate(() => window.roku.disconnect());
  assert.deepEqual(await reload(), { device: null, preview: false });
  await connect(second);
  await page.click("#device");
  await page.click('#history [title="Forget ' + second.ip + '"]');
  // A connected Roku can still answer ECP after being forgotten, even with silent SSDP.
  await desktop.set({ multicast: false });
  const newRoku = { ...first, ip: "192.168.4.241" };
  await desktop.set({ devices: [second, newRoku] });
  await page.click("#rescan");
  await page.waitForSelector("#rescan:enabled");
  assert.deepEqual(await page.locator("#found small").allTextContents(), [second.ip, newRoku.ip]);
  assert.equal(await page.textContent("#scan-status"), "192.168.1.0/24 · 192.168.4.0/24");
  await desktop.set({ devices: [] });
  await page.click("#rescan");
  await page.waitForFunction(() => document.getElementById("found").textContent.includes("No Roku responded"));
  assert.equal(await page.locator("#found button").count(), 0);
  assert.deepEqual(await reload(), { device: null, preview: false });
  assert.deepEqual(errors, []);
  console.log("Startup, device identity, manual override, input recovery, settings and disconnection passed.");
} finally {
  await deniedApp?.close();
  await profileApp?.close();
  await desktop.close();
}
