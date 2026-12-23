import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { paths } from "./storage.js";

// Use a temporary Electron profile and workspace settings, never a saved Roku or HDMI source.
const require = createRequire(import.meta.url);
const { _electron } = require("playwright");
const home = paths.directory;
await mkdir(home, { recursive: true });
const env = { ...process.env, LOCALAPPDATA: home, HOME: home };
// An Electron-based editor may export this to run its own Node helpers.
delete env.ELECTRON_RUN_AS_NODE;
const desktop = await _electron.launch({
  executablePath: require("electron"),
  args: ["--user-data-dir=" + join(home, "profile"), "--use-fake-device-for-media-stream=fps=30", "--mute-audio", "."],
  env,
  timeout: 15000
});
try {
  const page = await desktop.firstWindow({ timeout: 10000 });
  page.setDefaultTimeout(6000);
  await page.waitForFunction(() => window.roku?.ready);
  assert.equal(new URL(page.url()).protocol, "file:");
  assert.equal(await page.evaluate(() => typeof window.studio.call), "function");
  assert.equal(await page.evaluate(() => typeof window.require), "undefined");
  assert.deepEqual(await page.evaluate(() => window.roku.ready), { device: null, preview: false });
  // Test the native bridge without opening a file manager or blocking on a system dialog.
  const folder = join(home, "Video thử");
  await desktop.evaluate(({ dialog, shell }, path) => {
    // Return the isolated test directory in place of the native folder picker.
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    globalThis.openedFolder = new Promise(resolve => {
      // Report the requested folder without starting Finder or File Explorer.
      shell.openPath = async selected => { resolve(selected); return ""; };
    });
  }, folder);
  await page.click("#captures");
  await page.click("#choose-folder");
  await page.waitForFunction(path => document.getElementById("capture-folder").value === path, folder);
  await page.click("#open-folder");
  assert.equal(await desktop.evaluate(() => Promise.race([
    globalThis.openedFolder, new Promise(resolve => setTimeout(() => resolve(null), 2500))
  ])), folder);
  await page.click("#gallery .close");
  await page.click("#choose");
  await page.waitForSelector("#start-video:enabled");
  await page.selectOption("#microphone", { index: 1 });
  await page.click("#start-video");
  await page.waitForFunction(() => document.querySelector("#video").videoWidth > 0);
  await page.click("#sound");
  await page.locator("#preview-volume").fill("150");
  assert.equal(await page.textContent("#volume-value"), "150%");
  await page.click("#record");
  await page.waitForSelector("#record.recording");
  const stats = await page.evaluate(async () => {
    const video = document.getElementById("video");
    // Wait for the simulated monitor to display another frame.
    const frame = () => new Promise(resolve => video.requestVideoFrameCallback((_, meta) => resolve(meta)));
    const first = await frame();
    await new Promise(resolve => setTimeout(resolve, 1600));
    const last = await frame();
    const fps = 1000 * (last.presentedFrames - first.presentedFrames) / (last.presentationTime - first.presentationTime);
    return { width: video.videoWidth, height: video.videoHeight,
      sourceFps: video.srcObject.getVideoTracks()[0].getSettings().frameRate, fps: +fps.toFixed(1) };
  });
  console.log("Simulated preview while recording", stats);
  assert.ok(stats.fps > 0);
  await page.click("#record");
  await page.waitForFunction(() => document.getElementById("media-count").textContent === "1");
  const [name] = await readdir(folder);
  assert.match(name, /^clip-.*\.(mp4|webm)$/);
  assert.ok((await stat(join(folder, name))).size > 1000);
  await page.click("#captures");
  await page.waitForFunction(() => document.querySelector("#files video")?.readyState >= 2);
  await mkdir("artifacts/check", { recursive: true });
  await page.screenshot({ path: "artifacts/check/desktop-captures.png" });
  await page.click("#gallery .close");
  await page.click("#shot");
  await page.waitForFunction(() => document.getElementById("media-count").textContent === "2");
  const image = await page.evaluate(async () => {
    const screenshot = await window.roku.screenshot();
    return screenshot.startsWith("data:image/png");
  });
  assert.ok(image);
  await page.click("#captures");
  await page.waitForFunction(() => document.querySelector("#files img")?.naturalWidth > 0);
  const saved = await page.locator("#files img").first().getAttribute("alt");
  assert.match(await page.evaluate(name => window.roku.readCapture(name), saved), /^data:image\/png/);
  await page.click("#gallery .close");
  await page.screenshot({ path: "artifacts/check/desktop-preview.png" });

  const closed = desktop.waitForEvent("close", { timeout: 6000 });
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await closed;
  console.log("Desktop startup, native IPC, simulated capture, recording and shutdown passed.");
} finally {
  await desktop.close().catch(() => {});
}
