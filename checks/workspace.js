import { mkdir, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { entry, launch } from "./electron.js";
import { paths } from "./storage.js";

const dir = "artifacts/check";
await mkdir(dir, { recursive: true });

/** Verify that a capture appears once in the gallery with the expected media type. */
async function verifySingleCapture(page, type) {
  const media = page.locator("#files " + type);
  await page.waitForFunction(tag => {
    const item = document.querySelector("#files " + tag);
    return tag === "img" ? item?.naturalWidth > 0 : item?.readyState >= 2;
  }, type);
  assert.equal(await page.locator("#files figure").count(), 1);
  for (const [width, height] of [[1512,880], [320,650], [1280,720]]) {
    await page.setViewportSize({ width, height });
    const box = await media.boundingBox();
    assert.ok(Math.abs(box.width / box.height - 16 / 9) < 0.01);
    const layout = await page.locator("#files").evaluate(files => {
      const buttons = [...files.querySelectorAll("button")].map(b => b.getBoundingClientRect());
      return {
        overflow: files.scrollWidth - files.clientWidth,
        gap: buttons.at(-1).left - buttons.at(-2).right,
        right: files.getBoundingClientRect().right - buttons.at(-1).right
      };
    });
    assert.equal(layout.overflow, 0);
    assert.ok(layout.gap >= 0 && layout.gap < 10 && layout.right < 2);
    if (width !== 1280) await page.locator("#gallery").screenshot({ path: dir + "/single-" + type + "-" + width + ".png" });
  }
  await page.setViewportSize({ width: 1512, height: 880 });
}

/** Confirm that the clipboard contains a readable screenshot and the expected notification. */
async function verifyClipboardImage(page, message = "Screenshot saved and copied to clipboard.") {
  await page.waitForFunction(expected => document.getElementById("toast").textContent === expected, message);
  const dimensions = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    if (!item?.types.includes("image/png")) return false;
    const bitmap = await createImageBitmap(await item.getType("image/png"));
    const result = [bitmap.width, bitmap.height];
    bitmap.close();
    return result;
  });
  assert.deepEqual(dimensions, [1280, 720]);
}

/** Check editing, persistence and reset before a video source is connected. */
async function verifyCaptureShortcuts(page) {
  await page.keyboard.press("s");
  await page.keyboard.press("r");
  assert.ok(await page.locator("#source").isHidden());
  await page.focus("#search");
  await page.keyboard.press("Control+s");
  assert.ok(await page.locator("#source").isHidden());
  await page.click("[data-open=settings]");
  await page.uncheck("#hotkeys");
  await page.click("#settings .close");
  await page.keyboard.press("Control+s");
  assert.ok(await page.locator("#source").isHidden());
  await page.click("[data-open=settings]");
  await page.check("#hotkeys");
  await page.click("#settings [data-open=shortcuts]");
  await page.click("#record-shortcut");
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#shortcuts").isVisible());
  assert.equal(await page.textContent("#record-shortcut"), "Ctrl+R");
  await page.click("#shot-shortcut");
  await page.keyboard.press("Control+r");
  assert.match(await page.textContent("#toast"), /already in use/);
  await page.keyboard.press("Control+Shift+p");
  await page.click("#record-shortcut");
  await page.keyboard.press("F8");
  await page.reload();
  await page.waitForSelector("#lines .entry");
  assert.equal(await page.getAttribute("#shot", "title"), "Screenshot (Ctrl+Shift+P)");
  assert.equal(await page.getAttribute("#record", "title"), "Record / stop (F8)");
  await page.keyboard.press("Control+s");
  assert.ok(await page.locator("#source").isHidden());
  for (const keys of ["Control+Shift+p", "F8"]) {
    await page.keyboard.press(keys);
    await page.click("#source .close");
  }
  await page.click("[data-open=settings]");
  await page.click("#settings [data-open=shortcuts]");
  await page.click("#reset-shortcuts");
  assert.equal(await page.textContent("#shot-shortcut"), "Ctrl+S");
  assert.equal(await page.textContent("#record-shortcut"), "Ctrl+R");
  await page.click("#shortcuts .close");
}

const desktop = await launch("workspace");
try {
  const { page } = desktop;
  const errors = [];
  page.setDefaultTimeout(4000);
  page.on("pageerror", error => { console.error(error); errors.push(error.message); });
  page.on("console", msg => { if (msg.type() === "error") { console.error(msg.text()); errors.push(msg.text()); } });
  await page.goto(entry);
  await page.waitForSelector("#lines .entry");
  await verifyCaptureShortcuts(page);
  for (const [width,height] of [[390,844],[320,650],[820,900],[1024,768],[1280,720],[1920,1080],[3000,1800],[3840,2160],[1512,880]]) {
    await page.setViewportSize({width, height});
    const layout = await page.evaluate(() => {
      const result = { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      for (const id of ["stage","dial","remote","type","console","lines"]) {
        const el = document.getElementById(id);
        const r = el.getBoundingClientRect();
        result[id] = [r.width,r.height,r.bottom,el.scrollWidth-el.clientWidth,el.scrollHeight-el.clientHeight].map(Math.round);
      }
      return result;
    });
    console.log(width, layout.stage.slice(0, 2), "Overflow", layout.overflow);
    assert.ok(Math.abs(layout.stage[0] * 9 / 16 - layout.stage[1]) < 1, "Idle preview ratio at " + width);
    assert.ok(await page.locator("#choose").evaluate(button => {
      const stage = document.getElementById("stage").getBoundingClientRect();
      const bounds = button.getBoundingClientRect();
      return bounds.top >= stage.top && bounds.bottom <= stage.bottom;
    }), "Select source should fit the preview at " + width);
    if ([390,1280,1512,1920].includes(width)) await page.screenshot({ path: dir + "/" + width + ".png", fullPage: true });
    assert.equal(layout.overflow, 0);
    assert.ok(layout.remote[2] >= layout.type[2]);
    if (width >= 780) assert.ok(layout.console[2] <= height);
  }
  await page.click("#scan");
  await page.click("#found button");
  await page.waitForSelector("#stream.online");
  await page.click("[data-key=Up]");
  await page.fill("#text", "Hello Roku");
  await page.click("#send");
  await page.waitForFunction(() => !document.getElementById("text").value);
  assert.deepEqual((await desktop.get("calls")).slice(0,2).map(call => call[0]), ["keypress","text"]);
  await page.click("#apps-tab");
  await page.click("#app-list button");
  await page.click("#remote-tab");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.roku.getLogs({ source: "Remote", includes: "Select" }).length);
  assert.deepEqual((await desktop.get("calls")).slice(-2).map(call => call[1].key), ["Right", "Select"]);
  await page.fill("#search", "developer message");
  assert.equal(await page.locator(".entry").count(), 1);
  await page.click("#copy");
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /Developer message/);
  await page.fill("#search", "");
  await page.click("#clear");
  assert.equal(await page.locator(".entry").count(), 0);
  await page.click("#choose");
  await page.waitForSelector("#start-video:enabled");
  await page.screenshot({ path: dir + "/source.png" });
  await page.click("#start-video");
  await page.waitForSelector("#video");
  assert.equal(await page.locator("#sky").evaluate(canvas => canvas.width), 0);
  await page.click("[data-open=quality]");
  await page.selectOption("#height","720");
  await page.selectOption("#format","JPEG");
  await page.screenshot({ path: dir + "/quality.png" });
  await page.click("#quality-form button");
  const folder = join(paths.downloads, "Captures");
  await page.waitForSelector("#video:visible");
  await page.click("#shot");
  await page.waitForSelector("#media-count");
  await verifyClipboardImage(page);
  await page.click("#captures");
  await verifySingleCapture(page, "img");
  assert.match(await page.locator("#files img").getAttribute("src"), /^capture:\/\/local\//);
  const screenshotName = await page.locator("#files img").getAttribute("alt");
  assert.ok((await readFile(join(folder, screenshotName))).length > 1000);
  assert.equal((await readdir(folder)).length, 1);
  await page.evaluate(() => navigator.clipboard.writeText("test"));
  await page.click('#files button[title^="Copy image"]');
  await verifyClipboardImage(page, "Image copied to clipboard.");
  await page.click("#gallery .close");
  await page.evaluate(() => navigator.clipboard.writeText("unchanged"));
  await page.keyboard.press("Control+r");
  await page.waitForSelector("#record.recording");
  await page.waitForTimeout(800);
  await page.keyboard.press("Control+r");
  await page.waitForFunction(() => document.getElementById("media-count").textContent === "2");
  await page.screenshot({ path: dir + "/video.png" });
  await page.click("#automation");
  await page.screenshot({ path: dir + "/runner.png" });
  await page.click("#run");
  await page.waitForFunction(() => document.getElementById("progress").textContent.startsWith("REVIEW"));
  await page.click("#runner .close");
  const run = await page.evaluate(async () => {
    const report = await window.roku.run({ steps: [{action:"assertApp",channelId:"dev"},{action:"checkpoint",id:"test"}] });
    const url = await window.roku.readCapture(report.steps[1].screenshot);
    return [report.status,url.slice(0,15)];
  });
  assert.deepEqual(run, ["REVIEW", "data:image/jpeg"]);
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "unchanged");
  await page.click("#captures");
  await page.waitForFunction(() => [...document.querySelectorAll("#files img")].every(img => img.complete && img.naturalWidth === 1280) &&
    document.querySelector("#files video").readyState > 0);
  await page.screenshot({ path: dir + "/captures.png" });
  const copyName = await page.locator("#files img").first().getAttribute("alt");
  await page.click('#files figure:first-child button[title^="Save a copy"]');
  await page.waitForFunction(name => document.getElementById("toast").textContent.includes("Copy saved · " + name), copyName);
  assert.deepEqual(await readFile(join(paths.downloads, copyName)), await readFile(join(folder, copyName)));
  assert.equal(await page.locator("#gallery figure").count(),4);
  for (let i = 0; i < 3; i++) await page.locator('#files figure:has(img) button[title^="Delete"]').first().click();
  await verifySingleCapture(page, "video");
  const savedVideo = await page.locator("#files video").getAttribute("src");
  assert.match(savedVideo, /^capture:\/\/local\//);
  const recordings = (await readdir(folder)).filter(name => name.startsWith("clip-"));
  assert.equal(recordings.length, 1);
  assert.ok((await readFile(join(folder, recordings[0]))).length > 1000);
  await page.locator('#files button[title^="Save a copy"]').click();
  await page.waitForFunction(name => document.getElementById("toast").textContent.includes("Copy saved · " + name), recordings[0]);
  assert.deepEqual(await readFile(join(paths.downloads, recordings[0])), await readFile(join(folder, recordings[0])));
  assert.equal((await readdir(folder)).length, 4);
  assert.equal(await page.locator('#files button[title^="Copy image"]').count(), 0);
  await page.click("#gallery .close");
  for (const format of ["PNG", "WebP"]) {
    await page.click("[data-open=quality]");
    await page.selectOption("#format", format);
    await page.click("#quality-form button");
    await page.evaluate(() => {
      document.getElementById("toast").textContent = "";
      return navigator.clipboard.writeText("test");
    });
    await page.keyboard.press("Control+s");
    await verifyClipboardImage(page);
    await page.click("#captures");
    assert.ok((await page.locator("#files img").first().getAttribute("alt")).endsWith("." + format.toLowerCase()));
    await page.click("#gallery .close");
  }
  await page.evaluate(() => {
    // Simulate a desktop that refuses image writes to the clipboard.
    navigator.clipboard.write = async () => { throw new DOMException("Denied", "NotAllowedError"); };
  });
  await page.click("#shot");
  await page.waitForFunction(() => document.getElementById("toast").textContent.includes("Clipboard unavailable"));
  assert.equal(await page.textContent("#media-count"), "4");
  const images = (await readdir(folder)).filter(name => name.startsWith("screen-"));
  assert.equal(images.length, 6);
  assert.ok(images.some(file => file.endsWith(".png")) && images.some(file => file.endsWith(".webp")));
  await page.evaluate(() => { delete navigator.clipboard.write; });
  // Simulate a full disk while keeping the real renderer and IPC path.
  await desktop.set({ fail: "screenshot" });
  await page.click("#shot");
  await verifyClipboardImage(page, "Copied to clipboard. Disk save failed. Download the image from Captures.");
  assert.equal(await page.textContent("#media-count"), "5");
  assert.equal((await readdir(folder)).length, 7);
  // A video write failure must keep a playable local copy and re-enable recording.
  await desktop.set({ fail: "recording" });
  await page.click("#record");
  await page.waitForSelector("#record.recording");
  await page.waitForTimeout(600);
  await page.click("#record");
  await page.waitForFunction(() => document.getElementById("toast").textContent.includes("Download the video"));
  assert.ok(await page.locator("#record").isEnabled());
  await page.click("#captures");
  await page.waitForFunction(() => document.querySelector("#files figure:first-child video")?.readyState >= 2);
  assert.match(await page.locator("#files video").first().getAttribute("src"), /^blob:/);
  await page.click("#gallery .close");
  assert.equal((await readdir(folder)).length, 7);
  const cases = await page.evaluate(async () => {
    // Run the supplied scenario steps through the desktop automation API.
    const run = (...steps) => window.roku.run({ steps });
    const wrongApp = await run({ action:"assertApp", channelId:"other" });
    const network = await run({ action:"checkpoint", id:"requires-HAR", network:[{}] });
    const waiting = run({ action:"wait", ms:5000 });
    window.roku.cancel();
    const stopped = await waiting;
    return [wrongApp.status, network.status, stopped.status];
  });
  assert.deepEqual(cases, ["FAIL","BLOCKED","CANCELLED"]);
  await page.click("#change-source");
  await page.click("#stop-video");
  assert.ok(await page.locator("#sky").evaluate(canvas => canvas.width > 0));
  const blocked = await page.evaluate(() => window.roku.run({ steps: [{action:"checkpoint",id:"no-video"}] }));
  assert.equal(blocked.status, "BLOCKED");
  assert.deepEqual(errors, []);
  console.log("Electron workspace passed.");
} finally {
  await desktop.close();
}
