import { $, initUI, node, notify, read, save } from "./ui.js";
import { initConsole, getLogs, log, startLogs, stopLogs } from "./console.js";
import { initDevice, restoreDevice, connect, disconnect, getDevice, discover, press, hold, type, launch, active, apps } from "./device.js";
import { keyboardInput, releaseInput } from "./remote.js";
import { initCapture, restoreSource, screenshot, startRecording, stopRecording } from "./capture.js";
import { captureControl, initCaptureShortcuts } from "./capture/shortcuts.js";
import { dataURL, readCapture } from "./gallery.js";
import { initRunner, run, cancel } from "./automation.js";
import { bindResize } from "./resize.js";

/** Keep the setting in sync with the native window, including after a reload. */
function bindAlwaysOnTop() {
  const input = $("always-on-top");
  async function apply(enabled) {
    input.disabled = true;
    try {
      await window.studio.setAlwaysOnTop(enabled);
      input.checked = enabled;
      save(input.id, enabled);
    } catch {
      input.checked = !enabled;
      notify("Could not change Always on top.");
    } finally {
      input.disabled = false;
    }
  }
  input.onchange = () => apply(input.checked);
  if (read(input.id, false) === true) apply(true);
}

/** Restore the panel layout and persist visibility changes. */
function bindPanels() {
  for (const id of ["toggle-remote", "toggle-logs"]) {
    const toggle = $(id);
    const panel = $(toggle.getAttribute("aria-controls"));
    // Keep panel visibility and its toggle's accessible state in sync.
    const setVisible = visible => {
      if (!visible && panel.classList.contains("expanded")) $("expand").click();
      panel.hidden = !visible;
      toggle.setAttribute("aria-pressed", visible);
      toggle.title = (visible ? "Hide " : "Show ") + toggle.textContent;
    };
    setVisible(read(id, true));
    // Release remote input before hiding the controls.
    toggle.onclick = () => {
      if (panel === $("side")) releaseInput();
      setVisible(panel.hidden);
      save(id, !panel.hidden);
    };
  }
  bindResize($("remote-resize"), "remote-width");
  bindResize($("log-resize"), "console-height");
}

/** Populate the keyboard shortcut reference in the workspace. */
function renderBindings() {
  for (const [action, keys] of [
    ["Navigate", "← ↑ ↓ →"], ["Select", "Enter"], ["Go back", "Esc / Backspace"], ["Home", "Home"],
    ["Play / pause", "Space"], ["Rewind / forward", "[  ]"], ["Options", "*"],
    ["Fullscreen", "F"], ["Search logs", "Ctrl / ⌘ + K"]
  ]) {
    const line = node("div", action, "line");
    line.append(node("kbd", keys));
    $("bindings").append(line);
  }
}

/** Route global shortcuts without interrupting dialogs, text entry or keyboard composition. */
function handleShortcut(event) {
  if (document.querySelector("dialog[open]") || event.isComposing) return;
  if (event.key === "Escape") {
    if (document.fullscreenElement) return;
    if ($("console").classList.contains("expanded")) return $("expand").click();
  }
  if (!$("hotkeys").checked) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if ($("console").hidden) $("toggle-logs").click();
    return $("search").focus();
  }
  if (event.target.closest("input,textarea,select,[contenteditable]")) return;
  const modified = event.metaKey || event.ctrlKey || event.altKey;
  const fullscreen = !modified && event.key.toLowerCase() === "f";
  const control = fullscreen ? "fullscreen" : captureControl(event);
  if (control) {
    event.preventDefault();
    if (!event.repeat) $(control).click();
  } else if (!modified) keyboardInput(event);
}

/** Return to the remote view and collapse an expanded console. */
function showWorkspace(event) {
  event.preventDefault();
  if ($("console").classList.contains("expanded")) $("expand").click();
  $("remote-tab").click();
  window.scrollTo(0, 0);
}

initUI();
bindAlwaysOnTop();
bindPanels();
initConsole(getDevice);
initDevice();
initCapture();
initCaptureShortcuts();
initRunner();
renderBindings();
document.addEventListener("keydown", handleShortcut);
document.querySelector(".brand").onclick = $("workspace").onclick = showWorkspace;

const startup = window.studio.startup();
const ready = startup.then(job => Promise.all([
  job ? connect(job.ip) : restoreDevice(),
  !job || job.scenario.steps.some(step => step.action === "checkpoint") ? restoreSource() : null
])).then(() => ({
  device: getDevice(), preview: !$("video").hidden
}));
window.roku = Object.freeze({
  ready,
  discover, connect, disconnect, getDevice, press, hold, type, launch, active, apps, getLogs,
  // Start a log subscription for the currently selected Roku.
  startLogs: () => {
    const device = getDevice();
    if (!device) throw new Error("Connect a Roku device first.");
    return startLogs(device.ip);
  },
  stopLogs, run, cancel, startRecording,
  // Return the saved filename to desktop automation after recording stops.
  stopRecording: async () => (await stopRecording()).name,
  // Expose a fresh screenshot as a data URL to desktop automation.
  screenshot: async () => dataURL((await screenshot()).blob), readCapture
});

/** Use the interactive runner for command-line jobs so holds and checkpoints behave identically. */
async function startWorkspace() {
  const job = await startup;
  if (!job) {
    const { device, preview } = await ready;
    log("System", "Roku DStudio ready.");
    if (!device) log("Device", "Waiting for a Roku connection.");
    if (!preview) log("Capture", "Waiting for a video source.");
    return;
  }
  let report;
  try {
    await ready;
    $("scenario").value = JSON.stringify(job.scenario, null, 2);
    if (job.scenario.steps.some(step => step.action === "waitLog")) await startLogs(job.ip);
    report = await run(job.scenario);
  } catch (error) {
    report = { status: "BLOCKED", reason: error.message, steps: [] };
  }
  await window.studio.finish(report);
}

startWorkspace().catch(error => log("Error", error.message));
