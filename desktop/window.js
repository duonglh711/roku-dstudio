import { dialog, ipcMain, shell } from "electron";

/** Limit media, fullscreen and clipboard access to the local studio window. */
function bindPermissions(contents, entry, media) {
  const permissions = new Set(["media", "fullscreen", "clipboard-sanitized-write"]);

  /** File origins omit the path, so check the actual main document before granting access. */
  function allowed(sender, permission, _origin, details) {
    return sender === contents && details.isMainFrame && permissions.has(permission) &&
      contents.getURL() === entry;
  }
  contents.session.setPermissionCheckHandler((sender, permission, origin, details) =>
    allowed(sender, permission, origin, details) &&
    (!media || permission !== "media" || media.granted(details.mediaType)));
  contents.session.setPermissionRequestHandler((sender, permission, callback, details) => {
    if (!allowed(sender, permission, details.requestingUrl, details)) return callback(false);
    // A retry or device change must never open a native permission dialog.
    if (media && permission === "media") {
      return callback(!!details.mediaTypes?.length && details.mediaTypes.every(media.granted));
    }
    callback(true);
  });
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", event => event.preventDefault());
}

/** Expose the native folder picker and reveal only the folder saved by the app. */
function bindCaptureFolder(win, entry, storage) {
  const contents = win.webContents;
  // Neither command accepts a path from the renderer.
  ipcMain.handle("captures:folder", async (event, action) => {
    if (event.sender !== contents || event.senderFrame !== contents.mainFrame ||
        event.senderFrame.url !== entry) throw new Error("Invalid capture window.");
    if (action === "choose") {
      const { folder } = await storage.preferences();
      const result = await dialog.showOpenDialog(win, {
        title: "Choose captures folder", defaultPath: folder, properties: ["openDirectory", "createDirectory"]
      });
      if (result.canceled) return null;
      return storage.preferences({ folder: result.filePaths[0] });
    }
    if (action === "open") {
      const error = await shell.openPath(await storage.captureFolder());
      if (error) throw new Error(error);
    }
  });
}

/** Install window safeguards before loading the studio, including the recording close prompt. */
export function configureWindow(win, entry, storage, media) {
  const contents = win.webContents;
  bindPermissions(contents, entry, media);
  bindCaptureFolder(win, entry, storage);
  contents.on("will-prevent-unload", event => {
    const choice = dialog.showMessageBoxSync(win, {
      type: "warning", buttons: ["Keep recording", "Discard recording"],
      defaultId: 0, cancelId: 0, message: "A recording is still in progress.",
      detail: "Stop recording and wait for the clip to finish saving before leaving."
    });
    if (choice === 1) event.preventDefault();
  });
  contents.on("render-process-gone", (_, details) => {
    if (details.reason !== "clean-exit") {
      dialog.showErrorBox("Roku DStudio", "The preview process stopped. Please reopen Roku DStudio.");
      win.destroy();
    }
  });
}
