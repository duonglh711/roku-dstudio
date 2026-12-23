import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { entry, launch } from "./electron.js";

const ip = "192.168.1.12";
const other = "192.168.1.13";

await mkdir("artifacts/check", { recursive: true });
const desktop = await launch("channels");
try {
  const { page } = desktop;
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(4000);
  await page.goto(entry);
  const image = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#5839bd";
    ctx.fillRect(0, 0, 160, 90);
    ctx.fillStyle = "white";
    ctx.font = "bold 44px sans-serif";
    ctx.fillText("QA", 46, 60);
    return canvas.toDataURL().split(",")[1];
  }), "base64");
  await desktop.set({ image: [...image] });
  // Select a simulated Roku through the desktop API.
  const connect = ip => page.evaluate(ip => window.roku.connect(ip), ip);
  const tiles = page.locator("#channel-tiles button");
  const modal = page.locator("#channel-shortcuts");
  // Activate a shortcut control using its accessible name.
  const click = name => page.getByRole("button", { name, exact: true }).click();
  // Dismiss the shortcut editor using its close button.
  const close = () => modal.locator(".close").click();
  // Open the shortcut editor and wait for it to become usable.
  const manage = async () => {
    await page.click("#manage-shortcuts");
    await page.waitForSelector("#shortcut-channel:enabled");
  };
  assert.equal(await page.locator('[data-key^="Volume"], [data-key="Power"]').count(), 0);
  assert.ok(await page.locator("#sound").isVisible());
  await connect(ip);
  await page.click("#apps-tab");
  await click("Pin Development");
  await click("Pin News");
  await page.click("#remote-tab");
  await page.waitForSelector("#channel-tiles img");
  assert.equal(await tiles.nth(1).innerText(), "News");
  assert.deepEqual((await desktop.get("launches")), []);
  await click("Launch Development");
  await page.waitForFunction(() => window.roku.getLogs({ includes: "Launched channel dev" }).length);
  assert.deepEqual((await desktop.get("launches")), [{ ip, channelId: "dev" }]);
  await manage();
  await click("Edit Development");
  await page.selectOption("#shortcut-channel", "2");
  await page.fill("#shortcut-name", "My movies");
  await click("Save changes");
  await click("Remove News");
  await close();
  assert.equal(await tiles.innerText(), "My movies");
  await page.reload();
  await connect(other);
  assert.equal(await tiles.count(), 0);
  await connect("192.168.1.14");
  assert.equal(await tiles.innerText(), "My movies");
  await click("Launch My movies");
  await page.waitForFunction(() => window.roku.getLogs({ includes: "Launched channel 2" }).length);
  assert.deepEqual((await desktop.get("launches")).at(-1), { ip: "192.168.1.14", channelId: "2" });
  await manage();
  await page.selectOption("#shortcut-channel", "");
  await page.fill("#shortcut-id", "2");
  await click("Add shortcut");
  assert.equal(await page.locator("#toast").innerText(), "This channel is already pinned.");
  for (const id of ["dev", "1", "3", "4"]) {
    await page.selectOption("#shortcut-channel", id);
    await click("Add shortcut");
  }
  assert.equal(await page.locator("#pinned-list .line").count(), 5);
  await close();
  assert.equal(await tiles.innerText(), "Music");
  await click("Next shortcuts");
  assert.equal(await tiles.count(), 4);
  await page.waitForFunction(() => document.querySelectorAll("#channel-tiles img").length === 3);
  for (const [width, height] of [[320, 650], [820, 900], [1280, 720], [1512, 880], [1920, 1080], [3000, 1800], [3840, 2160]]) {
    await page.setViewportSize({ width, height });
    const fits = await page.evaluate(() => {
      const remote = document.getElementById("remote");
      const tiles = document.getElementById("channel-tiles");
      return remote.scrollWidth <= remote.clientWidth && remote.scrollHeight <= remote.clientHeight + 1 &&
        tiles.scrollWidth <= tiles.clientWidth && tiles.clientHeight > 25 &&
        tiles.getBoundingClientRect().bottom <= document.getElementById("type").getBoundingClientRect().top;
    });
    assert.ok(fits, "Remote overflow at " + width);
    if (width === 1512) await page.locator("#side").screenshot({ path: "artifacts/check/shortcuts.png" });
  }
  await page.setViewportSize({ width: 320, height: 650 });
  await manage();
  await click("Edit My movies");
  await page.selectOption("#shortcut-channel", "");
  assert.ok(await modal.evaluate(el => el.scrollWidth <= el.clientWidth));
  await click("Cancel");
  await close();
  await page.click("#apps-tab");
  await click("Unpin Movies");
  await page.click("#remote-tab");
  assert.equal(await tiles.count(), 4);
  assert.ok(await page.locator("#next-shortcuts").isHidden());
  await connect(other);
  await desktop.set({ unavailable: true });
  await manage();
  await page.fill("#shortcut-id", "dev");
  await click("Add shortcut");
  await close();
  assert.equal(await tiles.innerText(), "dev");
  assert.equal((await desktop.get("launches")).length, 2);
  assert.deepEqual(errors, []);
  console.log("Channel shortcuts passed with two devices and seven viewport sizes.");
} finally {
  await desktop.close();
}
