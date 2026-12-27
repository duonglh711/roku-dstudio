import { $ } from "../ui.js";
import { constraints, config } from "./quality.js";

export const devices = navigator.mediaDevices;

/** Release every track owned by a temporary or retired stream. */
export function stopTracks(input) {
  input?.getTracks().forEach(track => track.stop());
}

/** Match an exact device ID or a unique label, excluding system audio aliases. */
export function savedInput(inputs, kind, id, label) {
  const candidates = inputs.filter(input => input.kind === kind && input.deviceId &&
    !["default", "communications"].includes(input.deviceId));
  const exact = candidates.find(input => input.deviceId === id);
  if (exact) return exact.deviceId;
  const named = candidates.filter(input => label && input.label === label);
  return named.length === 1 ? named[0].deviceId : "";
}

/** Rebuild the selectors while preserving manual choices and explicit video-only mode. */
export async function listInputs(lastSource, reset = false) {
  if (!devices?.getUserMedia) throw new Error("Camera capture is unavailable. Check your system permissions.");
  const inputs = await devices.enumerateDevices();
  for (const [field, kind] of [["camera","videoinput"], ["microphone","audioinput"]]) {
    const select = $(field);
    const keepOff = field === "microphone" && !select.value && select.options.length > 1;
    const selected = !reset && (keepOff || select.value && select.value !== "default") ? select.value :
      savedInput(inputs, kind, lastSource?.[field], lastSource?.[field + "Label"]);
    const sources = inputs.filter(input => input.kind === kind && (field === "camera" || input.label));
    const choices = sources.map((input, i) => new Option(input.label || "Video input " + (i+1), input.deviceId || "default"));
    if (field === "microphone") choices.unshift(new Option("Off · video only", ""));
    if (!choices.length) choices.push(new Option("No video inputs found", ""));
    else if (field === "camera" && lastSource && !choices.some(option => option.value === selected)) {
      choices.unshift(new Option("Select a video input…", ""));
    }
    select.replaceChildren(...choices);
    if (selected && choices.some(option => option.value === selected)) select.value = selected;
  }
  $("start-video").disabled = !$("camera").value;
  $("access").hidden = inputs.some(input => input.kind === "videoinput" && input.label);
  $("audio-access").hidden = inputs.some(input => input.kind === "audioinput" && input.label);
}

/** Constrain capture to a specific device when its ID is available. */
function exactInput(id) {
  return id && id !== "default" ? { deviceId: { exact: id } } : {};
}

/** Open the selected inputs, allowing a driver retry and video-only fallback during recovery. */
export async function requestStream(camera, microphone, restoring, cancelled) {
  // Request the chosen tracks with microphone processing disabled.
  const request = audio => devices.getUserMedia({
    video: { ...constraints(config), ...exactInput(camera) },
    audio: audio ? {
      ...exactInput(microphone),
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false
    } : false
  });
  try {
    return await request(microphone).catch(async error => {
      // Some drivers take a moment to release the previous session's stream on reload.
      if (!restoring || error.name !== "NotReadableError") throw error;
      await new Promise(resolve => setTimeout(resolve, 600));
      if (cancelled()) throw error;
      return request(microphone);
    });
  } catch (error) {
    if (!restoring || !microphone || error.name === "NotAllowedError" || cancelled()) throw error;
    return request(false);
  }
}
