import { api, notify } from "../ui.js";
import { log } from "../console.js";
import { copyImage, storeCapture } from "../gallery.js";
import { video, checkVideo } from "./preview.js";
import { encodeImage } from "./image.js";
import { config } from "./quality.js";

/** Encode the next displayed frame so a stalled input cannot satisfy a checkpoint. */
async function freshFrame(source, signal) {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      video.cancelVideoFrameCallback(id);
      reject(new Error("No fresh frame within 3 seconds. Keep the preview window visible."));
    }, 3000);
    const id = video.requestVideoFrameCallback(() => { clearTimeout(timer); resolve(); });
  });
  signal?.throwIfAborted();
  if (source !== video.srcObject) throw new Error("Capture input changed.");
  checkVideo(source);
  const height = Math.min(video.videoHeight, Number(config["image-height"]) || video.videoHeight);
  const blob = await encodeImage(video, {
    width: Math.round(video.videoWidth * height / video.videoHeight),
    height,
    type: "image/" + config.format.toLowerCase(),
    quality: Number.parseInt(config.percent, 10) / 100
  });
  signal?.throwIfAborted();
  return blob;
}

/** Save a frame and optionally copy it while the user gesture is still active. */
export async function captureFrame(source, signal, { copy = false } = {}) {
  const frame = freshFrame(source, signal);
  const writing = copy && copyImage(frame);
  const blob = await frame;
  let saved;
  try {
    saved = await api("screenshot", { mime: blob.type, data: await blob.arrayBuffer() }, signal);
  } catch (error) {
    signal?.throwIfAborted();
    const file = storeCapture(blob, "screen");
    log("Error", "Screenshot not saved to disk. " + error.message);
    const message = "Disk save failed. Download the image from Captures.";
    notify(await writing ? "Copied to clipboard. " + message : message);
    if (!copy) throw new Error(message);
    return file;
  }
  const file = storeCapture(blob, "screen", saved);
  if (copy) {
    notify(await writing ? "Screenshot saved and copied to clipboard." :
      "Screenshot saved. Clipboard unavailable. Use Copy image to retry.");
  }
  return file;
}
