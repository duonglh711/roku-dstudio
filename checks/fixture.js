import { app, BrowserWindow, dialog } from "electron";
import { join } from "node:path";
import { readScenario, writeReport } from "../desktop/cli.js";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { bindStudio, registerCaptureProtocol } from "../desktop/ipc.js";
import { createMediaAccess } from "../desktop/media.js";
import { configureWindow } from "../desktop/window.js";
import { createStorage } from "../desktop/storage.js";
import { createController } from "../roku/ecp.js";
import { discover } from "../roku/discovery.js";

const mode = process.env.STUDIO_CHECK;
const state = globalThis.fixture = {
  calls: [], requests: [], launches: [], parts: [], devices: [], scans: 0, multicast: true,
  prompts: [], grants: [], unavailable: false, fail: ""
};
const paths = JSON.parse(process.env.STUDIO_PATHS);
const storage = createStorage(paths);
const apps = ["Development", "News", "Movies", "Sports", "Music", "Weather"].map((name, i) => ({
  id: i ? String(i) : "dev", name
}));

/** Simulate only the device transport, leaving real ECP ordering and hold handling in place. */
async function send(address, path) {
  state.calls.push({ address, path, at: Date.now() });
  if (mode === "hold" && path === "keydown/Down") await sleep(200);
  if (mode === "responsiveness") await sleep(path.startsWith("query/") ? 180 : 15);
  return '<apps><app id="dev">Test channel</app></apps>';
}

/** Simulate channel data and record launches without contacting a physical Roku. */
async function control(action, body) {
  state.calls.push([action, body]);
  if (action === "apps") {
    if (state.unavailable) throw new Error("Offline");
    return mode === "channels" ? apps : [{ id: "dev", name: "Development channel" }];
  }
  if (action === "active") return { id: "dev" };
  if (action === "icon") {
    if (!state.image || body.channelId === "1") throw new Error("No artwork");
    return { mime: "image/png", data: Buffer.from(state.image) };
  }
  if (action === "launch") state.launches.push(body);
  return { ok: true };
}

/** Resolve an address from the synthetic network, including delayed reconnects. */
async function info(ip) {
  state.requests.push(ip);
  if (mode === "restore" || mode === "denied") {
    if (ip === state.delayed) await sleep(350);
    const device = state.devices.find(item => item.ip === ip);
    if (!device) throw new Error("Unavailable");
    return device;
  }
  return { ip, name: mode === "layout" ? "Roku Ultra in the living room" : "Test Roku",
    serial: ip === "192.168.1.13" ? "two" : "one" };
}

/** Run discovery against two deterministic adapters instead of the host LAN. */
async function scan(options) {
  state.scans++;
  if (mode !== "restore") return [await info("192.168.1.12")];
  return discover({ ...options, interfaces: {
    Ethernet: [{ address: "192.168.1.2", cidr: "192.168.1.2/24" }],
    "Wi-Fi": [{ address: "192.168.4.206", cidr: "192.168.4.206/24" }]
  }, search: async found => {
    if (state.multicast) state.devices.forEach(device => found(device.ip));
  } });
}

/** Fail a requested disk operation once, keeping subsequent captures usable. */
function checkDisk(action) {
  if (state.fail !== action) return;
  state.fail = "";
  throw new Error("Disk full");
}

registerCaptureProtocol();

app.whenReady().then(async () => {
  const win = globalThis.fixtureWindow = new BrowserWindow({
    width: 1512, height: 880, useContentSize: true, autoHideMenuBar: true,
    webPreferences: {
      preload: fileURLToPath(new URL("../desktop/preload.cjs", import.meta.url)),
      contextIsolation: true, sandbox: true, backgroundThrottling: false
    }
  });
  const entry = new URL("../renderer/index.html", import.meta.url).href;
  // Exercise the macOS permission flow without opening any native dialogs.
  const media = mode === "denied" ? createMediaAccess({
    getMediaAccessStatus: device => state.grants.includes(device) ? "granted" : "not-determined",
    async askForMediaAccess(device) {
      state.prompts.push(device);
      state.grants.push(device);
      return true;
    }
  }) : null;
  if (media) configureWindow(win, entry, storage, media);
  else {
    win.webContents.session.setPermissionCheckHandler(() => true);
    win.webContents.session.setPermissionRequestHandler((_, permission, reply) => reply(true));
  }
  // Keep native exports inside the temporary test folder.
  dialog.showSaveDialog = async (_, options) => ({
    canceled: false, filePath: join(paths.downloads, options.defaultPath)
  });
  const job = await readScenario(process.argv, paths.downloads);
  const close = bindStudio(win, entry, {
    job, media,
    /** Save the CLI output for inspection before the test process exits. */
    async finish(report) {
      const code = await writeReport(job.dir, report);
      state.job = { code, dir: job.dir };
    },
    storage: {
      ...storage,
      /** Use the test folder and support deterministic disk failures. */
      saveScreenshot(image, folder) {
        checkDisk("screenshot");
        return storage.saveScreenshot(image, folder);
      },
      /** Measure each recording write without retaining the clip in the test process. */
      async openRecording(type) {
        checkDisk("recording");
        const writer = await storage.openRecording(type);
        return { ...writer,
          /** Observe the size of every chunk passed to the real writer. */
          append(data) {
            state.parts.push({ bytes: data.byteLength });
            return writer.append(data);
          },
          /** Mark the final chunk only after a successful save. */
          async finish() {
            const result = await writer.finish();
            state.parts.at(-1).final = true;
            return result;
          }
        };
      }
    },
    info, scan,
    // Recreate the controller after reload so a delayed keyup cannot reach the new session.
    createControl: () => ["hold", "responsiveness"].includes(mode) ? createController(send) : control,
    /** Expose the log source to the isolated workload driver. */
    logs(_, emit) {
      state.emit = emit;
      emit({ connected: true, lines: mode === "workspace" ? ["Developer message"] : [] });
      return () => { if (state.emit === emit) state.emit = null; };
    }
  });
  void win.loadURL("about:blank");
  app.on("window-all-closed", () => close().finally(() => app.quit()));
}).catch(error => {
  console.error(error);
  app.exit(1);
});
