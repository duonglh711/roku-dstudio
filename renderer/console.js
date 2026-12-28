import { $, api, download, icon, notify, read, save, timestamp } from "./ui.js";
import { bindViewport, filterEntries, format, renderRows } from "./console/viewport.js";

const LOG_LIMIT = 5000;
const entries = [];
let frozen, scheduled, serial = 0;
let stream, subscriptionId = 0;
let lastSecond, clock;

/** Append a timestamped entry and schedule at most one display update per frame. */
export function log(source, message) {
  const now = new Date();
  const second = Math.floor(now.getTime() / 1000);
  if (second !== lastSecond) {
    lastSecond = second;
    clock = now.toTimeString().slice(0, 8) + ".";
  }
  const time = clock + String(now.getMilliseconds()).padStart(3, "0");
  const level = source === "Roku" && /(?:\berror\b|fatal|exception|crash)/i.test(message) ? "Error" :
    source === "Roku" && /\bwarn(ing)?\b/i.test(message) ? "Warning" : source;
  entries.push({ id: ++serial, time, source, level, message });
  if (entries.length > LOG_LIMIT) entries.shift();
  if (!frozen && !scheduled && !$("console").hidden) {
    scheduled = requestAnimationFrame(() => {
      scheduled = null;
      render({ append: true });
    });
  }
}

/** Return matching copies of log entries after a caller's last observed ID. */
export function getLogs({ since = 0, source, includes = "" } = {}) {
  const query = includes.toLowerCase();
  return entries.filter(e => e.id > since && (!source || e.source === source) &&
    (!query || e.message.toLowerCase().includes(query))).map(e => ({ ...e }));
}

/** Select every filtered row for copy or export, including rows outside the viewport. */
const matches = () => filterEntries(frozen || entries);

/** Render the live buffer or the snapshot taken when display was paused. */
function render({ reset = false, append = false } = {}) {
  renderRows(frozen || entries, { paused: Boolean(frozen), reset, append });
}

/** Cancel the current subscription and mark the Roku console offline. */
export function stopLogs() {
  if (stream) {
    stream.unsubscribe();
    stream.ready(false);
    stream = null;
    api("logs/stop").catch(() => {});
  }
  $("log-status").textContent = "Roku logs offline";
  $("stream").classList.remove("online");
}

/** Subscribe to log batches and discard late messages from the previous device. */
export function startLogs(ip) {
  stopLogs();
  const id = ++subscriptionId;
  $("log-status").textContent = "Connecting to Roku logs…";
  return new Promise(ready => {
    let connected = false;

    /** Resolve the connection attempt and publish only events for the active subscription. */
    function receive(event) {
      if (event.id !== id || stream?.id !== id) return;
      if (event.connected) {
        connected = true;
        $("log-status").textContent = "BrightScript · 8085";
        $("stream").classList.add("online");
        log("Device", "BrightScript console connected.");
        ready(true);
      }
      for (const line of event.lines || []) log("Roku", line);
      if (event.closed) {
        stopLogs();
        log("Warning", connected ? "BrightScript stream closed. Click Roku logs to reconnect." :
          "Cannot open port 8085. Check Developer Mode, then click Roku logs to retry.");
      }
    }

    stream = { id, ready, unsubscribe: window.studio.onLogs(receive) };
    api("logs", { ip, id }).catch(() => receive({ id, closed: true }));
  });
}

/** Recalculate wrapped rows immediately, even when the viewport itself stays the same size. */
function bindLogFont() {
  const font = $("log-font");
  const lines = $("lines");
  function applyFont() {
    lines.style.fontSize = font.value ? font.value + "px" : "";
    lines.style.lineHeight = font.value ? "1.45" : "";
    render();
  }
  font.value = read(font.id, "");
  if (font.selectedIndex < 0) font.value = "";
  applyFont();
  font.onchange = () => {
    applyFont();
    save(font.id, font.value);
  };
}

/** Bind the console toolbar and connect the scrolling viewport to the log buffer. */
export function initConsole(getDevice) {
  bindLogFont();
  bindViewport(render);
  // Connect or disconnect the stream, prompting for a device if necessary.
  $("stream").onclick = () => {
    if (stream) return stopLogs();
    const device = getDevice();
    if (device) startLogs(device.ip);
    else $("device").click();
  };

  // Freeze the displayed rows while live collection continues.
  $("pause").onclick = () => {
    frozen = frozen ? null : entries.slice();
    const button = $("pause");
    button.setAttribute("aria-pressed", !!frozen);
    button.title = frozen ? "Resume display" : "Pause display";
    button.setAttribute("aria-label", button.title);
    button.replaceChildren(icon(frozen ? "Play" : "Pause"));
    render();
  };

  // Clear both the live buffer and any paused snapshot.
  $("clear").onclick = () => {
    entries.length = 0;
    if (frozen) frozen = [];
    render({ reset: true });
  };

  // Copy all matching log lines as plain text.
  $("copy").onclick = async () => {
    const rows = matches();
    if (!rows.length) return notify("No matching logs.");
    try {
      await navigator.clipboard.writeText(rows.map(format).join("\n"));
      notify("Copied " + rows.length + " lines.");
    } catch { notify("Clipboard unavailable. Select the log lines or download them."); }
  };
  $("download").onclick = () => download(new Blob([matches().map(format).join("\n")], { type: "text/plain" }), "roku-" + timestamp() + ".log");
  // Resize the console and update its accessible controls.
  $("expand").onclick = () => {
    const expanded = $("console").classList.toggle("expanded");
    $("expand").replaceChildren(icon(expanded ? "Minimize2" : "Maximize2"));
    $("expand").title = expanded ? "Restore console" : "Expand console";
    $("expand").setAttribute("aria-label", $("expand").title);
    $("console").scrollIntoView({ block: "nearest" });
    render();
  };
}
