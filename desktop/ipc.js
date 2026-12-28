import { dialog, ipcMain, protocol } from "electron";
import { createStudio } from "./studio.js";

/** Register the media scheme before Electron starts any renderer. */
export function registerCaptureProtocol() {
  protocol.registerSchemesAsPrivileged([{
    scheme: "capture", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
  }]);
}

/** Connect the trusted local document to the main process without exposing raw Electron IPC. */
export function bindStudio(win, entry, { storage, job, finish, createControl, ...services }) {
  const contents = win.webContents;
  const fileStorage = job ? {
    ...storage,
    // Keep command-line checkpoints alongside their report.
    saveScreenshot: image => storage.saveScreenshot(image, job.dir)
  } : storage;

  /** Accept messages only from the main frame of the bundled workspace. */
  function trusted(event) {
    return event.sender === contents && event.senderFrame === contents.mainFrame && event.senderFrame?.url === entry;
  }

  /** Start a new session and drop late events from previous page loads. */
  function startSession() {
    const session = createStudio({
      ...services, storage: fileStorage, control: createControl?.(),
      /** Obtain the destination from the operating system without accepting a path over IPC. */
      async chooseDestination(name) {
        const result = await dialog.showSaveDialog(win, { title: "Save a copy", defaultPath: name });
        return result.canceled ? null : result.filePath;
      },
      // Forward results only while this session owns the window.
      emit(channel, data) {
        if (studio === session && !contents.isDestroyed()) contents.send("studio:" + channel, data);
      }
    });
    return session;
  }

  let studio = startSession();
  protocol.handle("capture", request => studio.serve(request));
  contents.on("did-start-navigation", ({ url, isSameDocument, isMainFrame }) => {
    if (!isMainFrame || isSameDocument || url !== entry || !contents.getURL()) return;
    void studio.close();
    studio = startSession();
  });
  ipcMain.handle("studio:call", async (event, action, body) => {
    if (!trusted(event)) throw new Error("Invalid studio window.");
    try { return { result: await studio.invoke(action, body) }; }
    catch (error) { return { error: error.message }; }
  });
  ipcMain.handle("studio:always-on-top", (event, enabled) => {
    if (!trusted(event) || typeof enabled !== "boolean") throw new Error("Invalid window preference.");
    win.setAlwaysOnTop(enabled);
    if (win.isAlwaysOnTop() !== enabled) throw new Error("Window preference was not applied.");
  });
  let started = false;
  ipcMain.handle("studio:startup", event => {
    if (!trusted(event)) throw new Error("Invalid studio window.");
    if (started || !job) return null;
    started = true;
    return { scenario: job.scenario, ip: job.ip };
  });
  ipcMain.handle("studio:finish", async (event, report) => {
    if (!trusted(event) || !job) throw new Error("No command-line run.");
    await finish(report);
  });
  return () => studio.close();
}
