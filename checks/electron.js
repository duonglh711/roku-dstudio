import { createRequire } from "node:module";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { paths } from "./storage.js";

const require = createRequire(import.meta.url);
const { _electron } = require("playwright");
export const entry = new URL("../renderer/index.html", import.meta.url).href;

/** Start an isolated Electron renderer with native IPC, temporary files and a simulated Roku. */
export async function launch(mode, { real = false, args = [] } = {}) {
  const env = { ...process.env, STUDIO_CHECK: mode, STUDIO_PATHS: JSON.stringify(paths) };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({
    executablePath: require("electron"),
    args: ["--user-data-dir=" + join(paths.directory, randomUUID()), "--mute-audio",
      ...(real ? [] : ["--use-fake-device-for-media-stream"]), "checks", ...args],
    env, timeout: 15000
  });
  const page = await app.firstWindow({ timeout: 8000 });
  page.setDefaultTimeout(6000);
  return {
    page,
    isAlwaysOnTop: () => app.evaluate(() => globalThis.fixtureWindow.isAlwaysOnTop()),
    // Read only the requested field from the fake device.
    get: key => app.evaluate((_, key) => globalThis.fixture[key], key),
    // Change the simulated network or device state.
    set: patch => app.evaluate((_, patch) => { Object.assign(globalThis.fixture, patch); }, patch),
    // Push a batch through the real IPC log listener.
    emit: lines => app.evaluate((_, lines) => globalThis.fixture.emit({ lines }), lines),
    /** Finish any active test recording before Electron closes the temporary profile. */
    async close() {
      try {
        if (!page.isClosed()) {
          await page.evaluate(async () => {
            const record = document.getElementById("record");
            if (record?.classList.contains("recording") || record?.disabled && record.textContent.includes("Saving")) {
              await window.roku.stopRecording();
            }
          });
        }
      } finally {
        await app.close();
      }
    }
  };
}
