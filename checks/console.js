import assert from "node:assert/strict";
import { entry, launch } from "./electron.js";

const desktop = await launch("layout");
try {
  const { page } = desktop;
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(entry);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => window.roku.connect("192.168.1.12"));
  await page.waitForSelector("#stream.online");
  await desktop.emit(Array.from({ length: 500 }, (_, i) => "Sample " + i));
  await page.waitForFunction(() => document.getElementById("lines").textContent.includes("Sample 499"));

  const handle = page.locator("#log-resize");
  const divider = page.locator("#remote-resize");
  const width = () => page.locator("#side").evaluate(el => el.offsetWidth);
  const initialWidth = await width();
  const height = () => page.locator("#console").evaluate(el => el.offsetHeight);
  const initial = await height();
  const drag = async (target, dx, dy) => {
    const box = await target.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await page.mouse.up();
  };
  await drag(handle, 0, -140);
  assert.equal(await height(), initial + 140);
  await drag(handle, 0, 40);
  assert.equal(await height(), initial + 100);
  const startX = (await divider.boundingBox()).x;
  await drag(divider, 140, 0);
  assert.equal(await width(), initialWidth - 140);
  assert.ok(Math.abs((await divider.boundingBox()).x - startX - 140) < 1);
  await drag(divider, -40, 0);
  assert.equal(await width(), initialWidth - 100);
  assert.equal(await height(), initial + 100);
  await page.click("#toggle-remote");
  assert.ok(await divider.isHidden());
  await page.click("#toggle-remote");
  assert.equal(await width(), initialWidth - 100);
  await page.setViewportSize({ width: 800, height: 560 });
  await page.waitForFunction(() => document.getElementById("console").getBoundingClientRect().bottom <= innerHeight);
  assert.ok(await height() < initial + 100);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForFunction(expected => document.getElementById("console").offsetHeight === expected, initial + 100);
  await page.click("#expand");
  assert.ok(await handle.isHidden());
  assert.equal(await width(), initialWidth - 100);
  await page.keyboard.press("Escape");
  await page.click("#toggle-logs");
  await page.click("#toggle-logs");
  assert.equal(await height(), initial + 100);

  const visible = () => page.locator("#lines").evaluate(lines => {
    const { top, bottom } = lines.getBoundingClientRect();
    return [...lines.querySelectorAll(".entry")].filter(row => {
      const box = row.getBoundingClientRect();
      return box.top >= top && box.bottom <= bottom;
    }).map(row => row.dataset.id);
  });
  const normal = await visible();
  await page.selectOption("#log-font", "10");
  const small = await visible();
  assert.ok(small.length > normal.length);
  assert.equal(small.at(-1), normal.at(-1));
  assert.equal(small.at(-1), await page.innerText("#count"));
  await page.click('[data-open="settings"]');
  await page.check("#always-on-top");
  await page.waitForSelector("#always-on-top:enabled");
  assert.equal(await desktop.isAlwaysOnTop(), true);
  await page.reload();
  await page.waitForSelector("#lines .entry");
  assert.equal(await height(), initial + 100);
  assert.equal(await width(), initialWidth - 100);
  await divider.press("ArrowRight");
  assert.equal(await width(), initialWidth - 116);
  await divider.press("Home");
  for (const selector of [".tabs", "#remote", "#quick-launch", "#type"]) {
    assert.ok(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth), selector);
  }
  await page.click("#apps-tab");
  assert.ok(await page.locator("#apps").evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.click("#remote-tab");
  await divider.dblclick();
  assert.equal(await width(), initialWidth);
  assert.equal(await page.inputValue("#log-font"), "10");
  assert.equal(await page.locator("#lines").evaluate(el => getComputedStyle(el).fontSize), "10px");
  await page.click('[data-open="settings"]');
  assert.ok(await page.isChecked("#always-on-top"));
  assert.equal(await desktop.isAlwaysOnTop(), true);
  await page.uncheck("#always-on-top");
  await page.waitForSelector("#always-on-top:enabled");
  assert.equal(await desktop.isAlwaysOnTop(), false);
  await page.keyboard.press("Escape");
  await handle.press("ArrowUp");
  assert.equal(await height(), initial + 116);
  await handle.dblclick();
  assert.equal(await height(), initial);
  assert.deepEqual(errors, []);
  console.log("Remote and console resizing, log density, window pinning and persistence passed.");
} finally {
  await desktop.close();
}
