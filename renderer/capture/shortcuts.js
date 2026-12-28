import { $, notify, read, save } from "../ui.js";

const defaults = { shot: "Ctrl+S", record: "Ctrl+R" };
const labels = { shot: "Screenshot", record: "Record / stop" };
let shortcuts = defaults;

/** Use the same modifier order when assigning and matching a shortcut. */
function shortcut(event) {
  return [event.ctrlKey && "Ctrl", event.metaKey && "⌘", event.altKey && "Alt",
    event.shiftKey && "Shift", event.key.toUpperCase()].filter(Boolean).join("+");
}

/** Keep the existing fullscreen and log search shortcuts available. */
function valid(keys) {
  return typeof keys === "string" &&
    /^(Ctrl\+)?(⌘\+)?(Alt\+)?(Shift\+)?([A-Z0-9]|F[1-9]|F1[0-2])$/.test(keys) &&
    keys !== "F" && keys !== "Shift+F" && !(/^(Ctrl|⌘)\+/.test(keys) && keys.endsWith("+K"));
}

/** Return the toolbar control for an exact match, including all modifiers. */
export function captureControl(event) {
  const keys = shortcut(event);
  if (keys === shortcuts.shot) return "shot";
  if (keys === shortcuts.record) return "record";
}

/** Keep toolbar hints and shortcut controls in sync. */
function render() {
  for (const id of Object.keys(defaults)) {
    const button = $(id + "-shortcut");
    button.onkeydown = button.onblur = null;
    button.textContent = shortcuts[id];
    button.setAttribute("aria-label", "Change " + labels[id] + " shortcut (" + shortcuts[id] + ")");
    $(id).title = labels[id] + " (" + shortcuts[id] + ")";
  }
  $("reset-shortcuts").disabled = shortcuts.shot === defaults.shot && shortcuts.record === defaults.record;
}

/** Save changes immediately in the current desktop profile. */
function apply(next) {
  shortcuts = next;
  save("capture-shortcuts", shortcuts);
  render();
}

/** Listen only while editing the selected button. Blurring it cancels the edit. */
function edit(id, button) {
  button.focus();
  button.textContent = "Press keys…";
  button.setAttribute("aria-label", "Press new keys for " + labels[id]);
  button.onblur = render;
  button.onkeydown = event => {
    if (event.key === "Tab" || event.isComposing) return;
    event.preventDefault();
    if (event.key === "Escape") return render();
    if (event.repeat || ["Control", "Shift", "Alt", "Meta"].includes(event.key)) return;
    const keys = shortcut(event);
    if (!valid(keys)) return notify("Choose a letter, number or F1–F12. Fullscreen and search shortcuts are reserved.");
    if (keys === shortcuts[id === "shot" ? "record" : "shot"]) return notify("That shortcut is already in use.");
    apply({ ...shortcuts, [id]: keys });
  };
}

/** Restore both bindings together so invalid saved data cannot shadow either action. */
export function initCaptureShortcuts() {
  const saved = read("capture-shortcuts", defaults);
  if (valid(saved.shot) && valid(saved.record) && saved.shot !== saved.record) shortcuts = saved;
  for (const id of Object.keys(defaults)) {
    const button = $(id + "-shortcut");
    button.onclick = () => edit(id, button);
  }
  $("reset-shortcuts").onclick = () => apply(defaults);
  render();
}
