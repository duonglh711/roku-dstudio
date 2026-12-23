export { api, holdKey } from "./bridge.js";

/** Look up a workspace element by its HTML ID. */
export const $ = id => document.getElementById(id);

/** Create an element with optional plain text and a CSS class. */
export function node(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}

/** Reference a decorative icon from the bundled SVG sprite. */
export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS(svg.namespaceURI, "use");
  use.setAttribute("href", "./icons.svg#" + name);
  svg.append(use);
  for (const [key, value] of Object.entries({
    class: name, "aria-hidden": true, fill: "none", stroke: "currentColor",
    "stroke-width": 1.9, "stroke-linecap": "round", "stroke-linejoin": "round"
  })) svg.setAttribute(key, value);
  return svg;
}

/** Create a labeled icon button that cannot submit a surrounding form. */
export function iconButton(name, title, click) {
  const button = node("button", null, "icon");
  button.type = "button";
  button.title = title;
  button.setAttribute("aria-label", title);
  button.append(icon(name));
  button.onclick = click;
  return button;
}

/** Read a workspace preference and fall back when storage is unavailable or invalid. */
export function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem("studio." + key)) ?? fallback; }
  catch { return fallback; }
}

/** Save a JSON preference in the current desktop profile. */
export function save(key, value) {
  try { localStorage.setItem("studio." + key, JSON.stringify(value)); }
  catch { notify("Could not save preferences in this profile."); }
}

let noticeTimer;

/** Show a temporary message above the active dialog or fullscreen monitor. */
export function notify(message) {
  const toast = $("toast");
  (document.querySelector("dialog[open]") || document.fullscreenElement || document.body).append(toast);
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { toast.hidden = true; }, 3800);
}

/** Close competing overlays before opening a modal dialog. */
export function open(id) {
  document.querySelector("dialog[open]")?.close();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $(id).showModal();
}

/** Download a blob and release its temporary URL after the download starts. */
export function download(blob, name) {
  const link = node("a");
  link.download = name;
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

/** Generate a UTC timestamp suitable for Windows and macOS filenames. */
export const timestamp = () => new Date().toISOString().replace(/[:.]/g, "-");

/** Initialize shared icons, dialog controls and local preferences. */
export function initUI() {
  document.querySelectorAll("[data-icon]").forEach(i => i.replaceWith(icon(i.dataset.icon)));
  document.querySelectorAll("button[title]").forEach(b => b.setAttribute("aria-label", b.title));
  document.querySelectorAll("dialog").forEach(dialog => {
    dialog.setAttribute("aria-label", dialog.querySelector("h2").textContent);
    const close = iconButton("X", "Close", () => dialog.close());
    close.classList.add("close");
    dialog.append(close);
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
    });
  });
  document.querySelectorAll("[data-open]").forEach(b => b.onclick = () => open(b.dataset.open));
  document.querySelectorAll("#settings input[data-local], #scroll").forEach(el => {
    el.checked = read(el.id, el.checked);
    el.addEventListener("change", () => save(el.id, el.checked));
  });
}
