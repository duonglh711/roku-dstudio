import { $, api, icon, node } from "../ui.js";
import { initShortcuts, pinButton, refreshLogos, setShortcutDevice } from "../channels.js";
import { releaseInput } from "../remote.js";
import { current, handleFailure, launch } from "./commands.js";

let refreshing;

/** Discard stale app results and load shortcuts for the new device. */
export function updateApps() {
  refreshing = null;
  $("app-list").replaceChildren();
  setShortcutDevice(current);
  if (!$("apps").hidden) refreshApps();
}

/** Fetch installed and active channels together without delaying remote input. */
async function refreshApps(force = false) {
  const list = $("app-list");
  const target = current;
  if (!target) return list.replaceChildren(node("p", "Connect a Roku to see installed apps."));
  if (!force && refreshing?.target === target) return;
  const request = { target };
  refreshing = request;
  list.textContent = "Loading…";
  try {
    // Background app metadata is independent of the ordered remote/automation queue.
    const [all, playing] = await Promise.all([
      api("apps", { ip: target.ip }), api("active", { ip: target.ip }).catch(() => null)
    ]);
    if (request !== refreshing) return;
    list.replaceChildren();
    if (!all.length) list.append(node("p", "No installed apps returned."));
    for (const { id, name } of all) {
      const entry = node("div", null, "line");
      const button = node("button", null, "app-launch");
      button.append(icon(playing?.id === id ? "CircleCheck" : "CirclePlay"), node("div", name), node("span", id));
      button.title = "Launch " + name;
      // Launch the selected channel and refresh the active marker.
      button.onclick = () => {
        $("channel").value = id;
        launch(id).then(() => refreshApps(true)).catch(handleFailure);
      };
      entry.append(button, pinButton(id, name));
      list.append(entry);
    }
  } catch (error) {
    if (request === refreshing) list.replaceChildren(node("p", error.message));
  } finally {
    if (request === refreshing) refreshing = null;
  }
}

/** Bind the app list, channel shortcuts and deep-link controls. */
export function initApps() {
  initShortcuts(id => launch(id).catch(handleFailure));
  // Release held input before switching between the remote and installed apps.
  $("remote-tab").onclick = $("apps-tab").onclick = event => {
    releaseInput();
    const showApps = event.currentTarget === $("apps-tab");
    $("remote-tab").classList.toggle("current", !showApps);
    $("apps-tab").classList.toggle("current", showApps);
    $("apps").hidden = !showApps;
    $("remote").hidden = showApps;
    if (showApps) refreshApps();
  };
  $("refresh").onclick = () => { refreshLogos(); refreshApps(); };

  // Launch a channel with the parameters entered in the deep-link form.
  $("launch").onsubmit = event => {
    event.preventDefault();
    if (!current) return $("device").click();
    launch($("channel").value.trim(), Object.fromEntries(new URLSearchParams($("params").value)))
      .then(() => refreshApps(true)).catch(handleFailure);
  };
}
