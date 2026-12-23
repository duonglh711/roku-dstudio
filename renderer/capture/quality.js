import { $, notify, read, save } from "../ui.js";
import { log } from "../console.js";

const fields = ["height", "fps", "bitrate", "image-height", "format", "percent"];
export let config;

/** Translate the requested resolution and frame rate into preferred camera constraints. */
export function constraints(settings) {
  return {
    width: { ideal: Math.round(settings.height * 16/9) },
    height: { ideal: +settings.height },
    frameRate: { ideal: +settings.fps }
  };
}

/** Restore the last applied settings and disable compression quality for PNG. */
function restoreQuality() {
  fields.forEach(id => { if (config[id]) $(id).value = config[id]; });
  $("percent").disabled = $("format").value === "PNG";
}

/** Read the current quality form as a settings object. */
function values() {
  return Object.fromEntries(fields.map(id => [id, $(id).value]));
}

/** Load saved defaults and bind the quality dialog to the active track. */
export function initQuality({ getStream, isRecording, updateSignal, mediaError }) {
  config = read("quality", {});
  restoreQuality();
  config = values();
  $("format").onchange = () => { $("percent").disabled = $("format").value === "PNG"; };
  $("quality").onclose = restoreQuality;
  // Persist changes only after the camera accepts them.
  $("quality-form").onsubmit = async event => {
    event.preventDefault();
    if (isRecording()) return notify("Stop recording before changing quality.");
    const next = values();
    try {
      const track = getStream()?.getVideoTracks()[0];
      if (track) await track.applyConstraints(constraints(next));
      config = next;
      save("quality", config);
      updateSignal();
      $("quality").close();
      log("Capture", "Requested " + config.height + "p at " + config.fps + " fps · " + config.format + " · " + config.bitrate + " Mbps.");
    } catch (error) { mediaError(error); }
  };
}
