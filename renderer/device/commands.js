import { api, holdKey, notify } from "../ui.js";
import { log } from "../console.js";

export let current = null;
let queue = Promise.resolve();
let session = new AbortController();

/** Return a copy of the selected device so callers cannot mutate the session. */
export const getDevice = () => current && { ...current };

/** Report a failed device operation in the console and the active workspace. */
export function handleFailure(error) {
  log("Error", error.message);
  notify(error.message);
}

/** Cancel pending holds and start a fresh command queue for the selected Roku. */
export function setTarget(device) {
  session.abort();
  session = new AbortController();
  queue = Promise.resolve();
  current = device;
}

/** Release held keys on page exit and renew the session when the page is restored. */
export function bindSession() {
  window.addEventListener("pagehide", () => session.abort());
  window.addEventListener("pageshow", () => {
    if (session.signal.aborted) session = new AbortController();
  });
}

/** Serialize input for one target and reject queued work after a device switch. */
function command(action, params = {}, signal) {
  const target = current;
  const next = queue.then(async () => {
    if (!target) throw new Error("Connect a Roku device first.");
    if (target !== current) throw new Error("Device changed. Command cancelled.");
    if (action === "hold") {
      if (signal?.aborted) return;
      const stop = signal ? AbortSignal.any([session.signal, signal]) : session.signal;
      await holdKey(target.ip, params.key, params.ms, stop);
      log("Remote", "Released " + params.key);
      return;
    }
    const result = await api(action, { ...params, ip: target.ip });
    if (action === "keypress") log("Remote", params.key);
    if (action === "launch") log("Remote", "Launched channel " + params.channelId + ".");
    if (action === "text") log("Remote", "Text sent.");
    return result;
  });
  queue = next.catch(() => {});
  return next;
}

/** Queue a single Roku keypress. */
export const press = key => command("keypress", { key });

/** Hold a key until its duration expires or the caller cancels it. */
export const hold = (key, ms, signal) => command("hold", { key, ms }, signal);

/** Send a block of text in order with other remote input. */
export const type = text => command("text", { text });

/** Launch a channel with optional deep-link parameters. */
export const launch = (channelId = "dev", params) => command("launch", params ? { channelId, params } : { channelId });

/** Query the active channel after preceding commands complete. */
export const active = () => command("active");

/** List installed channels in the current command sequence. */
export const apps = () => command("apps");
