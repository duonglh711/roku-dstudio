import { setTimeout as sleep } from "node:timers/promises";
import { appList, checkChannelId, deviceInfo, iconData, InputError, launchPath, localIP } from "./protocol.js";
import { keys, maxHoldMs } from "./scenario.js";

/** Send a bounded Roku control request and reject redirects or oversized replies. */
async function request(ip, path, method = "GET", timeout = 3500) {
  if (!localIP(ip)) throw new InputError("Enter a private IPv4 address on your LAN.");
  let response;
  try {
    response = await fetch("http://" + ip + ":8060/" + path, {
      method, redirect: "error", signal: AbortSignal.timeout(timeout)
    });
  } catch {
    throw new Error("Roku did not respond. Check the IP address and network.");
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Roku returned HTTP " + response.status + ". Check Control by mobile apps and Developer Mode.");
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Error("Roku response too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Read and validate the device identity at a local address. */
export async function probe(ip, timeout) {
  const xml = await request(ip, "query/device-info", "GET", timeout);
  return deviceInfo(xml.toString(), ip);
}

/** Create a controller with separate input queues and hold state for each Roku. */
export function createController(send = request, releaseTimeout = maxHoldMs + 2000) {
  const pending = new Map();
  const held = new Map();
  let sequence = 0;
  let stopping = false;

  /** Clear the hold timeout and retry a failed key release once. */
  async function release(ip, state) {
    clearTimeout(state.timer);
    held.delete(ip);
    // A lost response must not leave the Roku repeating a key.
    try { await send(ip, "keyup/" + state.key, "POST"); }
    catch { await send(ip, "keyup/" + state.key, "POST"); }
  }

  // Validate and translate a single action into Roku control requests.
  const execute = async (action, body) => {
    const { ip, key, text } = body;
    if (stopping && action !== "keyup") throw new Error("Roku controller is shutting down.");
    if (["keypress", "keydown", "keyup"].includes(action) && !keys.has(key)) {
      throw new InputError("Unsupported Roku key.");
    }
    const previous = held.get(ip);
    if (action === "keyup") {
      // Ignore a late release from a previous session or an expired hold.
      if (previous?.key === key && (body.holdId == null || body.holdId === previous.id)) await release(ip, previous);
      return { ok: true };
    }
    if (previous && ["keydown", "keypress", "launch", "text"].includes(action)) await release(ip, previous);
    switch (action) {
      case "keydown": {
        const state = { key, id: ++sequence };
        held.set(ip, state);
        try {
          await send(ip, "keydown/" + key, "POST");
        } catch (error) {
          await release(ip, state).catch(() => {});
          throw error;
        }
        // Also release if the renderer crashes or the client disappears.
        state.timer = setTimeout(() => {
          control("keyup", { ip, key, holdId: state.id }).catch(() => {});
        }, releaseTimeout);
        state.timer.unref();
        return { ok: true, holdId: state.id };
      }
      case "keypress":
        await send(ip, "keypress/" + key, "POST");
        break;
      case "launch":
        await send(ip, launchPath(body), "POST");
        break;
      case "text":
        if (typeof text !== "string" || !text || text.length > 256 || /[\u0000-\u001f]/.test(text)) {
          throw new InputError("Enter 1–256 printable characters.");
        }
        for (const char of text) {
          if (stopping) break;
          await send(ip, "keypress/Lit_" + encodeURIComponent(char), "POST");
          await sleep(55);
        }
        break;
      case "apps": return appList((await send(ip, "query/apps")).toString());
      case "active": return appList((await send(ip, "query/active-app")).toString())[0] ?? null;
      case "icon":
        checkChannelId(body.channelId);
        return iconData(await send(ip, "query/icon/" + body.channelId));
      default: throw new InputError("Unknown action.");
    }
    return { ok: true };
  };

  /** Serialize commands per Roku while allowing channel queries to run independently. */
  function control(action, body) {
    const { ip } = body;
    if (!localIP(ip)) throw new InputError("Enter a private IPv4 address on your LAN.");
    // Slow channel queries must not hold up input. Mutations still run in order per Roku.
    if (action === "apps" || action === "active" || action === "icon") return execute(action, body);
    const previous = pending.get(ip) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(() => execute(action, body));
    pending.set(ip, next);
    return next.finally(() => {
      if (pending.get(ip) === next) pending.delete(ip);
    });
  }

  /** Drain in-flight commands and release any key still held when the app exits. */
  control.shutdown = async () => {
    stopping = true;
    await Promise.allSettled([...pending.values()]);
    await Promise.allSettled([...held].map(([ip, state]) => release(ip, state)));
  };
  return control;
}
