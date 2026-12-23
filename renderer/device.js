import { $, api, iconButton, node, open } from "./ui.js";
import { preferencesReady, remember } from "./preferences.js";
import { log, startLogs, stopLogs } from "./console.js";
import { initApps, updateApps } from "./device/apps.js";
import { bindSession, current, getDevice, handleFailure, setTarget } from "./device/commands.js";
import { bindRemoteKeys, releaseInput, resetInput } from "./remote.js";

export { getDevice, handleFailure, press, hold, type, launch, active, apps } from "./device/commands.js";

let connecting = false, scanning = false, found = [], scanned = false;
let recent = [], lastIP = "";
const historyReady = preferencesReady.then(({ roku }) => {
  if (roku) ({ recent, lastIP } = roku);
  if ($("picker").open) renderDevices();
});
let restoring;

/** Apply a history change and refresh the picker from the saved result. */
async function changeHistory(change) {
  const data = await remember({ roku: change });
  if (!data) return;
  ({ recent, lastIP } = data.roku);
  if ($("picker").open) renderDevices();
}

/** Build a connection button for a discovered or remembered Roku. */
function deviceButton({ name, ip, number }) {
  const button = node("button", name + (number ? " · " + number : ""), "item");
  button.append(node("small", ip));
  button.onclick = () => connect(ip).catch(handleFailure);
  return button;
}

/** Show device details, recent connections and the latest search results. */
function renderDevices() {
  $("details").hidden = !current;
  $("details").replaceChildren();
  if (current) {
    const { name, ip, model, number, region, os, build, serial, developer, network, power } = current;
    const disconnectButton = node("button", "Disconnect", "control");
    disconnectButton.onclick = disconnect;
    $("details").append(node("b", name + " · " + ip),
      node("p", [model, number, region, network, power].filter(Boolean).join(" · ")),
      node("p", ["Roku OS " + (os || "—"), build, serial && "SN " + serial].filter(Boolean).join(" · ")),
      node("p", "Developer Mode " + (developer ? "on" : "off")), disconnectButton);
  }
  $("history").replaceChildren();
  if (recent.length) $("history").append(node("b", "Recent devices"));
  recent.forEach(device => {
    const line = node("div", null, "line");
    const forget = iconButton("X", "Forget " + device.ip, () => {
      if (device.ip === lastIP) {
        cancelRestore();
        lastIP = "";
      }
      changeHistory({ forget: device.ip });
    });
    line.append(deviceButton(device), forget);
    $("history").append(line);
  });
  $("rescan").disabled = scanning;
  $("found").replaceChildren();
  $("found").hidden = scanning && !found.length;
  if (found.length) $("found").append(...found.map(deviceButton));
  else if (!scanning) $("found").textContent = scanned ? "No Roku responded. Check your network or enter an IP below." : "Scan for Roku devices or enter an IP below.";
}

/** Stream progress and verified Roku devices into the picker during a manual search. */
export async function discover() {
  if (scanning) throw new Error("Discovery is already running.");
  scanning = true;
  scanned = false;
  found = [];
  const status = $("scan-status");
  status.hidden = false;
  status.textContent = "Searching the local network…";
  renderDevices();
  log("Device", "Discovering Roku devices on the local network…");
  let ranges = "";
  const unsubscribe = window.studio.onDiscovery(update => {
    if (update.total) {
      ranges = update.networks.join(" · ");
      status.textContent = ranges + " · " + update.checked + "/" + update.total;
    }
    if (update.devices.length !== found.length) {
      found = update.devices;
      renderDevices();
    }
  });
  try {
    found = await api("discover", { ip: current?.ip, subnets: true });
    scanned = true;
    status.textContent = ranges;
    log("Device", "Found " + found.length + " Roku device(s).");
    return found;
  } finally {
    unsubscribe();
    scanning = false;
    status.hidden = !scanned || !status.textContent;
    renderDevices();
  }
}

/** Switch the command target and reset input, channel and shortcut state. */
function updateDevice(device) {
  releaseInput();
  setTarget(device);
  $("device").classList.toggle("online", !!current);
  $("device-name").textContent = current?.name || "No device";
  $("device").title = current ? current.name + " · " + current.ip : "Connect device";
  resetInput();
  renderDevices();
  updateApps();
}

/** Cancel a pending reconnect when a manual action takes priority. */
function cancelRestore() {
  restoring?.abort();
  restoring = null;
  if (!current) $("device-name").textContent = "No device";
}

/** Activate a verified device and update its saved identity only when necessary. */
async function useDevice(device, saved) {
  stopLogs();
  const { name, ip, number, serial } = device;
  if (scanned) found = [device, ...found.filter(item => item.ip !== ip)];
  updateDevice(device);
  log("Device", "Connected to " + name + " · " + ip);
  if ($("automatic").checked) startLogs(ip);
  if (!saved || saved.ip !== ip || saved.serial !== serial || saved.name !== name || saved.number !== number) {
    await changeHistory({ connect: { name, ip, number, serial } });
  }
  return getDevice();
}

/** Verify the last Roku's identity before reconnecting after a possible IP change. */
export async function restoreDevice() {
  await historyReady;
  const saved = recent.find(d => d.ip === lastIP);
  if (!saved || current || connecting || restoring || !$("restore-device").checked) return;
  const attempt = restoring = new AbortController();
  const { signal } = attempt;
  $("device-name").textContent = "Reconnecting…";
  log("Device", "Reconnecting to " + saved.name + " · " + saved.ip);
  try {
    let match = await api("device", { ip: saved.ip }, signal).catch(() => null);
    if (signal.aborted) return;
    if (saved.serial) {
      // DHCP may have assigned the old IP to another Roku.
      if (match?.serial !== saved.serial) {
        const devices = await api("discover", {}, signal);
        match = devices.find(d => d.serial === saved.serial);
      }
    } else if (match && (match.name !== saved.name || (saved.number && saved.number !== match.number))) {
      match = null;
    }
    if (signal.aborted) return;
    if (!match) throw new Error("Last Roku unavailable. Select a device to reconnect.");
    return useDevice(match, saved);
  } catch (error) {
    if (!signal.aborted) log("Warning", error.message);
  } finally {
    if (restoring === attempt) {
      restoring = null;
      if (!current) $("device-name").textContent = "No device";
    }
  }
}

/** Connect to a selected or typed address and close the picker on success. */
export async function connect(ip) {
  if (connecting) throw new Error("Already connecting.");
  cancelRestore();
  connecting = true;
  $("manual").querySelector("button").disabled = true;
  try {
    await historyReady;
    const device = await api("device", { ip: ip.trim() });
    const result = await useDevice(device);
    $("picker").close();
    return result;
  } finally {
    connecting = false;
    $("manual").querySelector("button").disabled = false;
  }
}

/** End the active session and suppress automatic reconnect until the next selection. */
export function disconnect() {
  cancelRestore();
  lastIP = "";
  stopLogs();
  updateDevice(null);
  log("Device", "Roku disconnected.");
  return changeHistory({ disconnect: true });
}

/** Wire up device selection, reconnection and remote input. */
export function initDevice() {
  bindSession();
  bindRemoteKeys();
  initApps();
  $("restore-device").onchange = () => $("restore-device").checked ? restoreDevice() : cancelRestore();
  window.addEventListener("online", restoreDevice);
  $("device").onclick = () => { renderDevices(); open("picker"); };
  $("scan").onclick = () => { $("device").click(); if (!scanning) discover().catch(handleFailure); };
  $("rescan").onclick = () => discover().catch(handleFailure);
  $("manual").onsubmit = event => { event.preventDefault(); connect($("ip").value).catch(handleFailure); };
}
