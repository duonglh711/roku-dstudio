import { keys, maxHoldMs } from "../roku/scenario.js";

/** Send one operation through the isolated preload bridge and ignore cancelled results. */
export async function api(action, body, signal) {
  signal?.throwIfAborted();
  const result = await window.studio.call(action, body);
  signal?.throwIfAborted();
  if (action === "icon") return new Blob([result.data], { type: result.mime });
  return result;
}

/** Match every acknowledged keydown with a keyup, even if the user releases it early. */
export async function holdKey(ip, key, ms, signal) {
  if (!keys.has(key) || !Number.isInteger(ms) || ms < 1 || ms > maxHoldMs) {
    throw new Error("Invalid key or hold duration.");
  }
  if (signal?.aborted) return;
  const { holdId } = await api("keydown", { ip, key });
  try {
    if (!signal?.aborted) await new Promise(resolve => {
      const timer = setTimeout(done, ms);
      /** Resolve the wait once and detach its cancellation listener. */
      function done() {
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
        resolve();
      }
      signal?.addEventListener("abort", done, { once: true });
    });
  } finally {
    await api("keyup", { ip, key, holdId });
  }
}
