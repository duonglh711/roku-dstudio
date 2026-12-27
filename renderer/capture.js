import { $, api, notify, open } from "./ui.js";
import { initGallery } from "./gallery.js";
import { log } from "./console.js";
import { preferencesReady, remember } from "./preferences.js";
import { devices, listInputs, requestStream, savedInput, stopTracks } from "./capture/inputs.js";
import { video, applyPreviewVolume, checkVideo, initPreview, mediaError, playPreview, updateSignal } from "./capture/preview.js";
import { initQuality } from "./capture/quality.js";
import { isRecording, recordStream, stopRecording } from "./capture/recording.js";
import { captureFrame } from "./capture/screenshots.js";

export { stopRecording };

let stream, opening = false;
let lastSource;
const sourceReady = preferencesReady.then(({ source }) => { lastSource = source; });
let restoring, retryTimer, restoreBlocked = false;

/** Require an active preview that is stable enough to capture. */
function requireStream() {
  checkVideo(opening ? null : stream);
  return stream;
}

/** Save a fresh frame from the current preview. */
export async function screenshot(signal, options) {
  return captureFrame(requireStream(), signal, options);
}

/** Start a clip using the original capture tracks. */
export function startRecording() {
  recordStream(requireStream());
}

/** Refresh the input selectors without enabling a second open request. */
async function refreshInputs(reset = false) {
  await listInputs(lastSource, reset);
  if (opening) $("start-video").disabled = true;
}

/** Open the input picker and stop automatic recovery while the user chooses. */
async function choose() {
  if (isRecording()) return notify("Stop recording before changing inputs.");
  cancelRestore();
  $("source-error").hidden = true;
  $("start-video").disabled = true;
  $("stop-video").hidden = !stream;
  open("source");
  try { await sourceReady; await refreshInputs(true); } catch (error) { mediaError(error); }
}

/** Invalidate the current restore attempt and its scheduled retry. */
function cancelRestore() {
  clearTimeout(retryTimer);
  restoring = null;
}

/** Keep the selected inputs in sync with the saved configuration. */
function rememberSource(source) {
  lastSource = source;
  return remember({ source });
}

/** Release media resources and remember an explicit disconnect across restarts. */
export function stopVideo(manual = true) {
  cancelRestore();
  if (manual && lastSource) rememberSource({ ...lastSource, disconnected: true });
  if (isRecording()) stopRecording().catch(mediaError);
  stopTracks(stream);
  video.srcObject = stream = null;
  video.muted = true;
  applyPreviewVolume();
  updateSignal();
  log("Capture", "Preview disconnected.");
}

/** Reconnect the saved input pair when permissions and device identity allow it. */
export async function restoreSource() {
  await sourceReady;
  const saved = lastSource;
  if (!saved?.camera || saved.disconnected || stream || opening || restoring || restoreBlocked || $("source").open ||
      !$("restore-source").checked || !devices?.getUserMedia) return;
  const attempt = restoring = {};
  try {
    const access = await api("media/access", { video: true, audio: !!saved.microphone });
    if (attempt !== restoring) return;
    restoreBlocked = access?.camera === false;
    const inputs = restoreBlocked ? [] : await devices.enumerateDevices();
    if (attempt !== restoring) return;
    const camera = savedInput(inputs, "videoinput", saved.camera, saved.cameraLabel);
    if (!camera) {
      const message = inputs.some(input => input.kind === "videoinput" && input.label)
        ? "Could not identify the last capture card. Select the video input again."
        : "Use Select source to allow camera access for Roku DStudio.";
      log("Warning", message);
      notify(message);
      return;
    }
    const microphone = access?.microphone !== false && saved.microphone &&
      savedInput(inputs, "audioinput", saved.microphone, saved.microphoneLabel);
    await begin(camera, microphone, attempt);
  } catch (error) {
    if (attempt === restoring) {
      if (error.name === "NotAllowedError") restoreBlocked = true;
      mediaError(error);
    }
  } finally {
    if (attempt === restoring) restoring = null;
  }
}

/** Coalesce device changes while the capture driver settles. */
function retrySource() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(restoreSource, 500);
}

/** Track signal loss and recovery only for the active video source. */
function watchTrack(track, source) {
  // Retry after a physical disconnect while keeping the saved selection.
  track.onended = () => {
    if (stream !== source) return;
    stopVideo(false);
    log("Warning", "Video input disconnected.");
    retrySource();
  };

  // Mark a temporary interruption without discarding the live track.
  track.onmute = () => {
    if (stream === source) {
      $("signal-label").textContent = "Input interrupted";
      $("signal").classList.remove("online");
      log("Warning", "Video input interrupted.");
    }
  };
  track.onunmute = () => { if (stream === source) updateSignal(); };
}

/** Keep the picker disabled until the pending permission request or stream open finishes. */
function setOpening(busy) {
  opening = busy;
  $("access").disabled = $("audio-access").disabled = busy;
  $("start-video").disabled = busy || !$("camera").value;
}

/** Ask only for the tracks explicitly selected in the picker. */
async function allowInputs(video, audio) {
  const access = await api("media/access", { video, audio, prompt: true });
  if (access && ((video && !access.camera) || (audio && !access.microphone))) {
    throw new DOMException("Capture access denied.", "NotAllowedError");
  }
  return access;
}

/** Switch inputs after playback succeeds and roll back a cancelled selection. */
async function begin(camera, microphone, attempt) {
  if (isRecording() || opening) throw new Error("Capture is busy.");
  setOpening(true);
  $("source-error").hidden = true;
  const previous = stream;
  const muted = video.muted;
  // Check whether a newer selection superseded this asynchronous request.
  const cancelled = () => attempt ? restoring !== attempt : !$("source").open;
  let next;
  try {
    if (!attempt) {
      await allowInputs(true, !!microphone);
      if (cancelled()) return;
    }
    next = await requestStream(camera, microphone, !!attempt, cancelled);
    if (cancelled()) { stopTracks(next); return; }
    const audio = next.getAudioTracks()[0];
    const track = next.getVideoTracks()[0];
    const monitor = !!(audio && lastSource?.monitor && lastSource.cameraLabel === track.label &&
      lastSource.microphoneLabel === audio.label);
    await playPreview(next, monitor);
    if (cancelled()) {
      stopTracks(next);
      video.srcObject = previous;
      video.muted = muted;
      return;
    }
    stream = next;
    restoreBlocked = false;
    applyPreviewVolume();
    stopTracks(previous);
    watchTrack(track, next);
    const missingAudio = attempt && lastSource.microphone && !audio;
    if (!attempt) {
      await rememberSource({
        camera: track.getSettings().deviceId || camera,
        cameraLabel: track.label,
        microphone: audio?.getSettings().deviceId || "",
        microphoneLabel: audio?.label || "",
        monitor
      });
    }
    updateSignal();
    if (!attempt) $("source").close();
    log("Capture", track.label + " · " + $("signal-label").textContent);
    if (missingAudio) {
      const message = "Last audio input unavailable. Preview started with video only.";
      log("Warning", message);
      notify(message);
    }
  } catch (error) {
    stopTracks(next);
    video.srcObject = previous;
    video.muted = muted;
    throw error;
  } finally {
    setOpening(false);
  }
}

/** Bind the input form, permission prompts and device change notifications. */
function bindSourcePicker() {
  $("choose").onclick = $("change-source").onclick = choose;
  $("camera").onchange = () => { $("start-video").disabled = !$("camera").value || opening; };

  // Native grants expose the input list without opening the system's default device.
  $("access").onclick = $("audio-access").onclick = async event => {
    if (opening) return;
    setOpening(true);
    $("source-error").hidden = true;
    try {
      const audio = event.currentTarget === $("audio-access");
      const access = await allowInputs(!audio, audio);
      if (!$("source").open) return;
      if (!access) stopTracks(await devices.getUserMedia({ video: !audio, audio }));
      await refreshInputs();
    } catch (error) { mediaError(error); }
    finally { setOpening(false); }
  };
  $("restore-source").onchange = () => {
    restoreBlocked = false;
    if ($("restore-source").checked) restoreSource();
    else cancelRestore();
  };
  devices?.addEventListener("devicechange", () => {
    if ($("source").open) refreshInputs().catch(mediaError);
    else if (!stream) retrySource();
  });
  // Start the selected camera with the optional audio input.
  $("source-form").onsubmit = event => {
    event.preventDefault();
    begin($("camera").value, $("microphone").value).catch(mediaError);
  };
  $("stop-video").onclick = () => { stopVideo(); $("source").close(); };
}

/** Initialize the preview, gallery and capture controls and guard against losing a recording. */
export function initCapture() {
  initQuality({
    // Resolve the current stream each time a quality change is applied.
    getStream: () => stream,
    isRecording, updateSignal, mediaError
  });
  initPreview({
    choose,
    // Remember the monitoring preference for this input pair.
    onMonitorChange: monitor => rememberSource({ ...lastSource, monitor })
  });
  initGallery();
  bindSourcePicker();
  $("shot").onclick = () => stream ? screenshot(undefined, { copy: true }).catch(mediaError) : choose();
  // Open the picker if needed or toggle recording for the active stream.
  $("record").onclick = () => {
    if (!stream) return choose();
    try {
      if (isRecording()) stopRecording().catch(() => {});
      else startRecording();
    } catch (error) { mediaError(error); }
  };
  window.addEventListener("beforeunload", event => {
    if (isRecording()) { event.preventDefault(); event.returnValue = true; }
  });
}
