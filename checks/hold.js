import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { entry, launch } from "./electron.js";

const ip = "192.168.1.15";

const desktop = await launch("hold");
try {
  const { page } = desktop;
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(3500);
  await page.goto(entry);
  // Switch the remote to the requested simulated device.
  const connect = address => page.evaluate(ip => window.roku.connect(ip), address);
  await connect(ip);
  // Wait until the simulated Roku receives the expected number of requests.
  async function received(count) {
    let calls = await desktop.get("calls");
    for (let i = 0; i < 100 && calls.length < count; i++) {
      await sleep(20);
      calls = await desktop.get("calls");
    }
    assert.equal(calls.length, count, JSON.stringify(calls));
  }
  // Check the exact sequence of remote commands for a gesture.
  async function verify(...paths) {
    await received(paths.length);
    await sleep(70);
    const calls = await desktop.get("calls");
    assert.deepEqual(calls.map(c => c.path), paths);
    assert.ok(calls.every(c => c.address === ip));
    assert.equal(await page.locator(".held").count(), 0);
    await desktop.set({ calls: [] });
    return calls;
  }

  await page.click('[data-key="Left"]');
  await page.keyboard.press("ArrowRight");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const up = await page.locator('[data-key="Up"]').boundingBox();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: up.x + up.width / 2, y: up.y + up.height / 2 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await verify("keypress/Left", "keypress/Right", "keypress/Up");

  await page.keyboard.press("Escape");
  await page.keyboard.press("Backspace");
  await verify("keypress/Back", "keypress/Back");

  await page.click("#expand");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#console.expanded").count(), 0);
  await page.click('#side [data-open="shortcuts"]');
  await page.keyboard.press("Escape");
  await page.waitForSelector("#shortcuts", { state: "hidden" });
  await verify();

  await page.locator('[data-key="Select"]').hover();
  await page.mouse.down();
  await received(1);
  assert.equal(await page.locator(".held").getAttribute("data-key"), "Select");
  await page.mouse.move(1, 1);
  await sleep(350);
  await page.mouse.up();
  const mouse = await verify("keydown/Select", "keyup/Select");
  assert.ok(mouse[1].at - mouse[0].at >= 340);

  await page.keyboard.down("ArrowRight");
  await received(1);
  for (let i = 0; i < 6; i++) await page.keyboard.down("ArrowRight");
  await page.keyboard.up("ArrowRight");
  await verify("keydown/Right", "keyup/Right");

  await page.keyboard.down("ArrowDown");
  await received(1);
  await page.keyboard.up("ArrowDown");
  await page.keyboard.press("ArrowLeft");
  await verify("keydown/Down", "keyup/Down", "keypress/Left");

  await page.keyboard.down("ArrowLeft");
  await received(1);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.keyboard.up("ArrowLeft");
  await verify("keydown/Left", "keyup/Left");

  await page.keyboard.down("ArrowLeft");
  await received(1);
  await page.keyboard.down("ArrowRight");
  await received(3);
  await page.keyboard.up("ArrowLeft");
  await page.keyboard.up("ArrowRight");
  await verify("keydown/Left", "keyup/Left", "keydown/Right", "keyup/Right");

  await page.keyboard.down("ArrowUp");
  await received(1);
  await connect("192.168.1.16");
  await page.keyboard.up("ArrowUp");
  await verify("keydown/Up", "keyup/Up");
  await connect(ip);

  await page.setViewportSize({ width: 390, height: 844 });
  const touch = page.locator('[data-key="Fwd"]');
  await touch.scrollIntoViewIfNeeded();
  const box = await touch.boundingBox();

  for (const end of ["touchEnd", "touchCancel"]) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }]
    });
    await received(1);
    await cdp.send("Input.dispatchTouchEvent", { type: end, touchPoints: [] });
    await verify("keydown/Fwd", "keyup/Fwd");
  }
  await page.fill("#text", "hello");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ArrowLeft", { delay: 200 });
  await page.click('[data-key="Backspace"]');
  assert.equal(await page.inputValue("#text"), "hell");
  await verify();

  await page.evaluate(() => window.roku.hold("Select", 200));
  const held = await verify("keydown/Select", "keyup/Select");
  assert.ok(held[1].at - held[0].at >= 190);
  const running = page.evaluate(() => window.roku.run({ steps: [{ action: "hold", key: "Rev", ms: 8000 }] }));
  await received(1);
  await page.evaluate(() => window.roku.cancel());
  assert.equal((await running).status, "CANCELLED");
  await verify("keydown/Rev", "keyup/Rev");
  const report = await page.evaluate(() => window.roku.run({ steps: [{ action: "hold", key: "Right", ms: 80 }] }));
  assert.equal(report.status, "COMPLETED");
  await verify("keydown/Right", "keyup/Right");
  // Reload both after a completed keydown and before a delayed keydown response.
  for (const key of ["Right", "Down"]) {
    await page.locator("#text").blur();
    await page.keyboard.down("Arrow" + key);
    await received(1);
    if (key === "Right") await sleep(80);
    await page.reload();
    await page.keyboard.up("Arrow" + key);
    await verify("keydown/" + key, "keyup/" + key);
    await connect(ip);
  }
  assert.deepEqual(errors, []);
  console.log("Tap, mouse capture, keyboard, touch, release, device change, cancellation and scenario holds passed.");
} finally {
  await desktop.close();
}
