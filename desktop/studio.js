import { createController, probe } from "../roku/ecp.js";
import { discover } from "../roku/discovery.js";
import { streamConsole } from "../roku/console.js";
import { createStorage } from "./storage.js";
import { createCaptures } from "./captures.js";

const remoteActions = new Set(["keypress", "keydown", "keyup", "text", "launch", "apps", "active", "icon"]);

/** Keep device, log and media lifetimes scoped to one Electron window. */
export function createStudio({
  storage = createStorage(), control = createController(), info = probe,
  scan = discover, logs = streamConsole, chooseDestination, media, emit = () => {}
} = {}) {
  const captures = createCaptures(storage);
  let stopLogs, closing, scanning;

  /** Seed discovery with remembered addresses and report progress only for explicit scans. */
  async function findDevices({ ip, subnets }) {
    const { roku } = await storage.preferences().catch(() => ({}));
    const knownIPs = [ip, ...(roku?.recent.map(device => device.ip) || [])];
    return scan({ info, knownIPs, subnets: subnets === true,
      onProgress: subnets === true ? update => emit("discovery", update) : undefined });
  }

  /** Accept only known operations and keep filesystem and socket objects in the main process. */
  async function invoke(action, body = {}) {
    if (closing) throw new Error("Roku DStudio is closing.");
    if (remoteActions.has(action)) return control(action, body);
    switch (action) {
      case "preferences": return storage.preferences();
      case "preferences/update": return storage.preferences(body);
      case "media/access": return media ? media.access(body) : null;
      case "device": return info(body.ip);
      case "discover":
        if (!body.subnets) return findDevices(body);
        scanning ??= findDevices(body).finally(() => { scanning = null; });
        return scanning;
      case "logs":
        stopLogs?.();
        stopLogs = logs(body.ip, event => emit("logs", { ...event, id: body.id }));
        return;
      case "logs/stop":
        stopLogs?.();
        stopLogs = null;
        return;
      case "screenshot": return captures.screenshot(body);
      case "recording": return captures.record(body);
      case "recording/cancel": return captures.cancel();
      case "preview/save": return captures.saveAs(body.url, chooseDestination);
      case "preview/forget": return captures.forget(body.url);
      default: throw new Error("Unknown studio operation.");
    }
  }

  /** Shut down all resources once, including a key release still waiting on the device. */
  function close() {
    if (!closing) {
      stopLogs?.();
      closing = Promise.allSettled([captures.close(), control.shutdown?.()]);
    }
    return closing;
  }

  return { invoke, serve: captures.serve, close };
}
