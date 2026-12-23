import { homedir } from "node:os";
import { isAbsolute, join, normalize } from "node:path";
import { InputError, localIP } from "../roku/protocol.js";

const HISTORY_LIMIT = 8;

/** Resolve the per-user settings directory for the host operating system. */
export function settingsDirectory() {
  if (process.platform === "win32") {
    return join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "Roku DStudio");
  }
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "Roku DStudio");
  return join(homedir(), ".config", "roku-dstudio");
}

/** Validate text before storing device and capture labels. */
function label(value = "") {
  if (typeof value !== "string" || value.length > 512 || value.includes("\0")) throw new InputError("Invalid device label.");
  return value;
}

/** Keep only the identity fields needed for reconnecting to a Roku. */
function device(value) {
  const { ip, name, number, serial } = value || {};
  if (!localIP(ip)) throw new InputError("Invalid Roku address.");
  return { ip, name: label(name), number: label(number), serial: label(serial) };
}

/** Apply one connection change to the latest history and remove duplicate devices. */
export function updateHistory({ recent = [], lastIP = "" } = {}, change) {
  if (change?.connect) {
    const item = device(change.connect);
    const rest = recent.filter(d => d.ip !== item.ip && (!item.serial || d.serial !== item.serial));
    return { recent: [item, ...rest].slice(0, HISTORY_LIMIT), lastIP: item.ip };
  }
  if (localIP(change?.forget)) {
    recent = recent.filter(d => d.ip !== change.forget);
    if (lastIP === change.forget) lastIP = "";
  } else if (change?.disconnect === true) lastIP = "";
  else throw new InputError("Invalid Roku history change.");
  return { recent, lastIP };
}

/** Validate and normalize a user-supplied capture directory. */
export function folderPath(path) {
  if (typeof path !== "string" || !isAbsolute(path) || /[\0\r\n]/.test(path) ||
      (process.platform === "win32" && (!/^[a-z]:[\\/]/i.test(path) || /[:*?"<>|]/.test(path.slice(2))))) {
    throw new InputError("Enter the full path to a local folder.");
  }
  return normalize(path);
}

/** Validate saved preferences, including both media IDs and portable device labels. */
export function settings(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new InputError("Invalid preferences.");
  const result = {};
  for (const key of ["restore-device", "restore-source"]) {
    if (!(key in data)) continue;
    if (typeof data[key] !== "boolean") throw new InputError("Invalid startup preference.");
    result[key] = data[key];
  }
  if ("roku" in data) {
    const { recent, lastIP } = data.roku || {};
    if (!Array.isArray(recent) || recent.length > HISTORY_LIMIT ||
        (lastIP !== "" && !recent.some(d => d?.ip === lastIP))) throw new InputError("Invalid Roku history.");
    result.roku = { recent: recent.map(device), lastIP };
  }
  if ("source" in data) {
    const { camera, cameraLabel, microphone, microphoneLabel, monitor, disconnected } = data.source || {};
    if (!label(camera) || !label(cameraLabel)) throw new InputError("Missing capture source.");
    result.source = { camera, cameraLabel, microphone: label(microphone), microphoneLabel: label(microphoneLabel),
      monitor: monitor === true, disconnected: disconnected === true };
  }
  if (data.folder !== undefined) result.folder = folderPath(data.folder);
  return result;
}
