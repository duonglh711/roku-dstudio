import { app, BrowserWindow, dialog, Menu, systemPreferences } from "electron";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createStorage } from "./storage.js";
import { configureWindow } from "./window.js";
import { createMediaAccess } from "./media.js";
import { bindStudio, registerCaptureProtocol } from "./ipc.js";
import { readScenario, writeReport } from "./cli.js";

const mac = process.platform === "darwin";
const commandLine = process.argv.includes("--scenario");
const storage = createStorage();
let window, closeStudio, exitCode = 0;

registerCaptureProtocol();

/** Resolve a resource inside the application bundle. */
const resource = path => fileURLToPath(new URL(path, import.meta.url));

/** Restore and focus the existing window when the app is activated again. */
function focusWindow() {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

/** Open the bundled workspace directly and connect its native desktop services. */
async function start() {
  const job = await readScenario(process.argv);
  if (job) exitCode = 130;
  const icon = resource("./mark.png");
  const page = resource("../renderer/index.html");
  const entry = pathToFileURL(page).href;
  if (mac && !app.isPackaged) app.dock.setIcon(icon);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: "appMenu" }] : []),
    { role: "fileMenu" }, { role: "editMenu" }, { role: "windowMenu" }
  ]));
  window = new BrowserWindow({
    icon, title: "Roku DStudio", width: 1440, height: 900, minWidth: 800, minHeight: 600,
    backgroundColor: "#0c0d12", show: false, autoHideMenuBar: true,
    webPreferences: {
      preload: resource("./preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false
    }
  });
  const media = mac ? createMediaAccess(systemPreferences) : null;
  configureWindow(window, entry, storage, media);
  closeStudio = bindStudio(window, entry, {
    storage, job, media,
    /** Publish the report before terminating a command-line run. */
    async finish(report) {
      try { exitCode = await writeReport(job.dir, report); }
      catch (error) { console.error(error.message); exitCode = 2; }
      app.quit();
    }
  });
  window.once("ready-to-show", focusWindow);
  await window.loadFile(page);
}

if (!app.requestSingleInstanceLock()) {
  if (commandLine) console.error("Close Roku DStudio before starting a command-line run.");
  app.exit(commandLine ? 2 : 0);
} else {
  app.on("second-instance", focusWindow);
  app.on("activate", focusWindow);
  app.on("window-all-closed", () => app.quit());
  // Wait for pending writes and key releases after any recording confirmation.
  app.once("will-quit", event => {
    event.preventDefault();
    const timeout = setTimeout(() => app.exit(exitCode), 2500);
    Promise.resolve(closeStudio?.()).finally(() => {
      clearTimeout(timeout);
      app.exit(exitCode);
    });
  });
  app.whenReady().then(start).catch(error => {
    exitCode = 2;
    if (commandLine) console.error(error.message);
    else dialog.showErrorBox("Cannot open Roku DStudio", error.message);
    window?.destroy();
    app.quit();
  });
}
