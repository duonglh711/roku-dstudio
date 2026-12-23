import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { entry, launch } from "./electron.js";

const dir = "artifacts/check";
await mkdir(dir, { recursive: true });
const desktop = await launch("layout");
try {
  const { page } = desktop;
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(entry);
  await page.evaluate(() => window.roku.connect("192.168.1.12"));
  await page.waitForSelector("#stream.online");
  await page.click("#choose");
  await page.click("#start-video");
  await page.waitForSelector("#video");
  await page.evaluate(() => window.roku.screenshot());

  // Toggle the selected workspace panel.
  const toggle = panel => page.click("#toggle-" + panel);
  // Save the current layout for visual inspection.
  const snapshot = name => page.screenshot({ path: dir + "/" + name + ".png", animations: "disabled" });
  // Check panel visibility and bounds at the requested window size.
  async function verify(width, remote, logs, expanded = false) {
    const result = await page.evaluate(() => {
      // Read the layout bounds of a workspace element.
      const rect = selector => {
        const el = document.querySelector(selector);
        const { left, top, width, height, right, bottom } = el.getBoundingClientRect();
        return { left, top, width, height, right, bottom, overflow: el.scrollWidth - el.clientWidth };
      };
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        main: rect("main"), monitor: rect("#monitor"), stage: rect("#stage"), video: rect("#video"), side: rect("#side"),
        fit: getComputedStyle(document.getElementById("video")).objectFit,
        logs: rect("#console"), tools: rect(".log-tools"), toolbar: rect(".toolbar"), top: rect(".top"),
        remote: rect("#remote"), header: rect("header"), height: innerHeight,
        switches: [...document.querySelectorAll(".panel-switches button")].map(el => el.getAttribute("aria-pressed"))
      };
    });
    const info = [width, remote, logs, expanded, JSON.stringify(result)].join(" ");
    assert.deepEqual(result.switches, [String(remote), String(logs)]);
    assert.equal(result.side.width > 0, remote, info);
    assert.equal(result.logs.width > 0, logs, info);
    assert.ok(result.video.width > 0 && result.video.height > 0 && result.monitor.top >= result.header.bottom, info);
    assert.equal(result.fit, "contain");
    assert.ok(Math.abs(result.stage.width * 9 / 16 - result.stage.height) < .1, info);
    assert.deepEqual(result.video, result.stage, info);
    assert.ok(Math.abs(result.stage.bottom - result.toolbar.top) < .1, info);
    assert.ok(Math.abs(result.monitor.height - result.toolbar.height - result.stage.height - 2) < .1, info);
    for (const key of ["top", "tools", "toolbar", "remote"]) assert.ok(result[key].overflow <= 1, key + " " + info);
    assert.ok(result.overflow <= 1, info);
    const desktop = width > 780;
    if (desktop && remote) {
      assert.ok(result.side.left > result.monitor.right, info);
      if (!expanded) assert.ok(Math.abs(result.side.top + result.side.bottom - result.monitor.top - result.monitor.bottom) < 1, info);
    } else {
      assert.ok(Math.abs(result.main.right - result.monitor.right - (result.monitor.left - result.main.left)) < 2, info);
    }
    if (logs) assert.ok(result.logs.top > result.monitor.bottom, info);
    if (desktop) {
      const edge = Math.max(result.logs.bottom, result.side.bottom, result.monitor.bottom);
      assert.ok(edge <= result.height, info);
    }
    if (!remote && !logs) {
      assert.ok(Math.abs(result.height - result.monitor.bottom - (result.monitor.top - result.header.bottom)) < 2, info);
    }
    return result;
  }

  for (const [width, height] of [[320,650], [390,844], [600,800], [680,860], [780,940], [820,900], [990,780], [991,800], [1024,1366],
    [1024,768], [1151,865], [1280,720], [1351,880], [1512,880], [1920,1080], [3000,1800], [3840,2160]]) {
    await page.setViewportSize({ width, height });
    const all = await verify(width, true, true);
    await toggle("remote");
    const wide = await verify(width, false, true);
    if (width > 780) assert.ok(wide.monitor.width > all.monitor.width, "Preview should grow when Remote closes at " + width);
    if (width === 1512) await snapshot("no-remote");
    await toggle("logs");
    const only = await verify(width, false, false);
    assert.ok(only.monitor.height >= wide.monitor.height);
    if (width === 390 || width === 1512) await snapshot("video-only-" + width);
    await toggle("remote");
    const tall = await verify(width, true, false);
    if (width > 780) assert.ok(tall.side.height > all.side.height && tall.monitor.height >= all.monitor.height);
    if (width === 1512) await snapshot("no-logs");
    await toggle("logs");
    await page.click("#expand");
    const expanded = await verify(width, true, true, true);
    assert.ok(expanded.logs.height > all.logs.height);
    if (width === 1512) await snapshot("expanded-logs");
    await toggle("remote");
    await verify(width, false, true, true);
    await toggle("remote");
    await page.keyboard.press("Escape");
    console.log("Layout passed", width, height);
  }

  // The toolbar is outside the picture in fullscreen and on landscape phones.
  await toggle("logs");
  await toggle("remote");
  for (const [width, height] of [[667,375], [844,390], [390,844], [1512,880], [2560,1080]]) {
    await page.setViewportSize({ width, height });
    await verify(width, false, false);
    await page.click("#fullscreen");
    await page.waitForFunction(() => document.fullscreenElement === document.getElementById("monitor"));
    const fits = await page.evaluate(() => {
      const picture = document.getElementById("video").getBoundingClientRect();
      const controls = document.querySelector(".toolbar").getBoundingClientRect();
      return Math.abs(picture.width * 9 / 16 - picture.height) < .1 &&
        picture.top >= -1 && picture.left >= -1 && picture.right <= innerWidth + 1 &&
        picture.bottom <= controls.top + 1 && controls.bottom <= innerHeight + 1;
    });
    assert.ok(fits, "Fullscreen video must fit at " + width);
    await page.click("#fullscreen");
    await page.waitForFunction(() => !document.fullscreenElement);
  }
  await toggle("remote");
  await toggle("logs");
  await page.setViewportSize({ width: 1512, height: 880 });
  // Wait for native fullscreen transitions to return focus to the workspace.
  await page.bringToFront();
  await page.waitForFunction(() => document.hasFocus() && !document.fullscreenElement);
  await page.click("#apps-tab");
  await page.waitForSelector("#app-list .app-launch");
  await page.fill("#search", "hidden sample");
  await page.click("#record");
  await page.waitForSelector("#record.recording");
  await toggle("remote");
  await toggle("logs");
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(() => window.roku.getLogs({ source: "Remote", includes: "Right" }).length);
  await desktop.emit(["hidden sample"]);
  await page.waitForFunction(() => window.roku.getLogs({ includes: "hidden sample" }).length);
  assert.ok(await page.locator("#record.recording").isVisible());
  await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  await page.waitForSelector("#lines .entry");
  assert.equal(await page.locator("#search").evaluate(el => el === document.activeElement), true);
  assert.equal(await page.locator("#search").inputValue(), "hidden sample");
  assert.match(await page.innerText("#lines"), /hidden sample/);
  await toggle("remote");
  assert.ok(await page.locator("#apps").isVisible());
  await page.click("#record");
  await page.waitForFunction(() => document.getElementById("media-count").textContent === "2");
  await page.click("#expand");
  await toggle("logs");
  await toggle("remote");
  await page.reload();
  await page.waitForSelector("#video");
  assert.ok((await page.evaluate(() => window.roku.ready)).device);
  assert.ok(await page.locator("#console").isHidden());
  assert.ok(await page.locator("#side").isHidden());
  await toggle("logs");
  await toggle("remote");
  await page.waitForSelector("#lines .entry");
  assert.equal(await page.locator("#console.expanded").count(), 0);
  assert.deepEqual(errors, []);
  console.log("Panel persistence, recording, Apps, search and live logs passed.");
} finally {
  await desktop.close();
}
