import { $, icon, notify, read, save } from "../ui.js";
import { paint } from "../landscape.js";
import { log } from "../console.js";
import { config } from "./quality.js";

export const video = $("video");
const sky = $("sky");
const volume = $("preview-volume");
let boost;

/** Show input errors in the open picker or in the workspace notification. */
export function mediaError(error) {
  const message = ({
    NotAllowedError: "Allow camera or audio access in your system settings.",
    NotReadableError: "Cannot open the capture card. Close other apps using it and retry.",
    NotFoundError: "No matching capture input. Check the cable and refresh inputs.",
    OverconstrainedError: "This source or quality setting is unavailable."
  })[error.name] || error.message;
  log("Error", message);
  if ($("source").open) {
    $("source-error").textContent = message;
    $("source-error").hidden = false;
  } else notify(message);
}

/** Adjust speaker output independently of the original tracks used for recording. */
export function applyPreviewVolume() {
  const stream = video.srcObject;
  const level = volume.valueAsNumber / 100;
  const amplify = level > 1 && !video.muted && stream?.getAudioTracks().length;
  if (boost && (!amplify || boost.stream !== stream)) {
    boost.context.onstatechange = null;
    boost.context.close();
    boost = null;
  }
  if (amplify && !boost) {
    let context;
    try {
      context = new AudioContext();
      const gain = context.createGain();
      const peaks = new DynamicsCompressorNode(context, {
        threshold: -3, knee: 4, ratio: 20, attack: .002, release: .15
      });
      context.createMediaStreamSource(stream).connect(gain).connect(peaks).connect(context.destination);
      boost = { context, gain, stream };
      // Play through exactly one output, even if Electron suspends Web Audio.
      context.onstatechange = () => { video.volume = context.state === "running" ? 0 : 1; };
    } catch {
      context?.close();
      volume.value = "100";
      notify("Audio boost unavailable. Playing at 100%.");
    }
  }
  if (boost) {
    const { context, gain } = boost;
    gain.gain.setTargetAtTime(level, context.currentTime, .015);
    if (context.state === "suspended") context.resume().catch(mediaError);
  }
  video.volume = boost?.context.state === "running" ? 0 : Math.min(level, 1);
  const percent = volume.value + "%";
  $("volume-value").value = percent;
  volume.setAttribute("aria-valuetext", percent);
  $("sound").title = (video.muted ? "Unmute" : "Mute") + " preview (" + percent + ")";
  $("sound").setAttribute("aria-pressed", String(!video.muted));
  $("volume-control").hidden = !stream?.getAudioTracks().length;
}

/** Update signal details and release the idle canvas while the preview is live. */
export function updateSignal() {
  const stream = video.srcObject;
  const info = stream?.getVideoTracks()[0]?.getSettings();
  const height = video.videoHeight || info?.height;
  const width = video.videoWidth || info?.width;
  $("resolution").textContent = (stream && height || config.height) + "p";
  $("signal").classList.toggle("online", !!stream);
  $("signal-label").textContent = stream ? ["Live", width && width + " × " + height,
    info?.frameRate && Math.round(info.frameRate) + " fps"].filter(Boolean).join(" · ") : "No signal";
  $("change-source").hidden = !stream;
  $("welcome").hidden = sky.hidden = !!stream;
  // Release the 2400 × 1200 canvas backing store while live video covers it.
  if (stream && sky.width) sky.width = 0;
  if (!stream && !sky.width) paint(sky);
  video.hidden = !stream;
  $("sound").replaceChildren(icon(video.muted ? "VolumeX" : "Volume2"));
  alignGuides();
}

/** Fit safe-area guides to the displayed video bounds, excluding letterboxing. */
function alignGuides() {
  const stage = $("stage");
  const guides = $("guides").style;
  const { videoWidth, videoHeight } = video;
  guides.margin = "auto";
  if (!video.srcObject || !videoWidth || !videoHeight) {
    guides.width = guides.height = "100%";
    return;
  }
  const scale = Math.min(stage.clientWidth / videoWidth, stage.clientHeight / videoHeight);
  guides.width = videoWidth * scale + "px";
  guides.height = videoHeight * scale + "px";
}

/** Reject interrupted tracks and paused previews before capturing a frame. */
export function checkVideo(stream) {
  const track = stream?.getVideoTracks()[0];
  if (!track || track.readyState !== "live" || track.muted || video.readyState < 2 || video.paused) {
    throw new Error("A live capture source is required.");
  }
}

/** Start playback and retry muted if Electron blocks audible autoplay. */
export async function playPreview(source, monitor) {
  video.muted = !monitor;
  video.srcObject = source;
  try {
    await video.play();
  } catch (error) {
    if (video.muted || error.name !== "NotAllowedError") throw error;
    video.muted = true;
    await video.play();
    notify("Preview started muted. Click the speaker to hear audio.");
  }
}

/** Bind playback, volume, guide and fullscreen controls to the monitor. */
export function initPreview({ choose, onMonitorChange }) {
  sky.width = 0;
  volume.value = read("preview-volume", 100);
  // Unmute an available audio track when the volume slider moves.
  volume.oninput = () => {
    if (video.muted && video.srcObject?.getAudioTracks().length) $("sound").click();
    else applyPreviewVolume();
  };
  volume.onchange = () => save("preview-volume", volume.valueAsNumber);
  applyPreviewVolume();
  updateSignal();
  new ResizeObserver(alignGuides).observe($("stage"));
  video.onresize = updateSignal;
  // Keep the safe-area overlay and its toggle in sync.
  $("safe").onclick = () => {
    $("guides").hidden = !$("guides").hidden;
    $("safe").setAttribute("aria-pressed", !$("guides").hidden);
  };

  // Toggle monitoring or prompt for a missing audio input.
  $("sound").onclick = () => {
    if (!video.srcObject?.getAudioTracks().length) {
      choose();
      return notify("Choose an audio input for monitoring and recording.");
    }
    video.muted = !video.muted;
    applyPreviewVolume();
    onMonitorChange(!video.muted);
    updateSignal();
  };

  // Enter or exit fullscreen on the preview monitor.
  $("fullscreen").onclick = () => {
    if (!document.fullscreenEnabled) return notify("Fullscreen is unavailable on this display.");
    (document.fullscreenElement ? document.exitFullscreen() : $("monitor").requestFullscreen()).catch(mediaError);
  };
  document.onfullscreenchange = () => $("fullscreen").replaceChildren(icon(document.fullscreenElement ? "Minimize" : "Maximize"));
}
