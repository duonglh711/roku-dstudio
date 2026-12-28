const { contextBridge, ipcRenderer } = require("electron");

/** Forward data only, keeping Electron event objects and channel names private. */
function subscribe(channel, callback) {
  // Strip the privileged event before invoking a renderer callback.
  const listener = (_, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("studio", {
  /** Invoke a validated studio operation and return its result. */
  async call(action, body) {
    const { result, error } = await ipcRenderer.invoke("studio:call", action, body);
    if (error) throw new Error(error);
    return result;
  },
  // Receive batches from the active Roku log stream.
  onLogs: callback => subscribe("studio:logs", callback),
  // Receive incremental results during a manual scan.
  onDiscovery: callback => subscribe("studio:discovery", callback),
  setAlwaysOnTop: enabled => ipcRenderer.invoke("studio:always-on-top", enabled),
  // Choose a capture directory using the native dialog.
  chooseFolder: () => ipcRenderer.invoke("captures:folder", "choose"),
  // Reveal only the configured capture folder.
  openFolder: () => ipcRenderer.invoke("captures:folder", "open"),
  // Read the optional command-line scenario once at startup.
  startup: () => ipcRenderer.invoke("studio:startup"),
  // Complete a command-line run with a structured report.
  finish: report => ipcRenderer.invoke("studio:finish", report)
});
