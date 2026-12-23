import { $, api, notify } from "../ui.js";
import { log } from "../console.js";
import { storeCapture } from "../gallery.js";
import { mediaError } from "./preview.js";
import { config } from "./quality.js";

const MAX_CLIP_BYTES = 512 * 1024 * 1024;
const CHUNK_INTERVAL_MS = 1000;
let recording;

/** Report whether a recording is active or still being saved. */
export function isRecording() {
  return Boolean(recording);
}

/** Queue clip chunks in order and keep a download fallback until the disk save completes. */
function clipWriter(recorder) {
  const chunks = [];
  let pending = Promise.resolve(), failure, id, offset = 0, sent = 0, total = 0;

  /** Write a chunk and verify the acknowledged byte offset before sending another. */
  async function send(blob, final) {
    const mime = (blob.type || recorder.mimeType).split(";")[0];
    const saved = await api("recording", { id, offset, final, mime, data: await blob.arrayBuffer() });
    if (final) return saved;
    offset += blob.size;
    if (!saved.id || saved.size !== offset) throw new Error("Recording was interrupted.");
    id = saved.id;
    sent++;
  }

  // Queue nonempty chunks and stop the recorder at the clip size limit.
  recorder.ondataavailable = ({ data }) => {
    if (!data.size) return;
    chunks.push(data);
    total += data.size;
    if (recorder.state === "recording") {
      pending = pending.then(() => {
        if (!failure) return send(data, false);
      }).catch(error => { failure = error; });
      if (total >= MAX_CLIP_BYTES) {
        log("Warning", "Recording reached 512 MiB. Saving the clip.");
        recorder.stop();
      }
    }
  };

  /** Flush the remaining data and keep a local copy if the disk write fails. */
  return async function finish(failed) {
    await pending;
    if (failed) {
      await api("recording/cancel").catch(() => {});
      throw failed;
    }
    if (!total) throw new Error("Recording is empty.");
    const type = recorder.mimeType || chunks[0].type;
    try {
      if (failure) throw failure;
      const saved = await send(new Blob(chunks.slice(sent), { type }), true);
      const file = storeCapture(null, "clip", saved);
      notify("Video saved · " + file.name);
      return file;
    } catch (error) {
      await api("recording/cancel").catch(() => {});
      storeCapture(new Blob(chunks, { type }), "clip");
      log("Error", "Recording not saved to disk. " + error.message);
      throw new Error("Disk save failed. Download the video from Captures before closing.");
    } finally {
      chunks.length = 0;
    }
  };
}

/** Record the original stream using the first supported video format. */
export function recordStream(stream) {
  if (!window.MediaRecorder) throw new Error("Recording is unavailable on this device.");
  if (recording) throw new Error("A recording is already running.");
  const mimeType = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"]
    .find(type => MediaRecorder.isTypeSupported(type));
  const recorder = new MediaRecorder(stream, {
    ...(mimeType && { mimeType }), videoBitsPerSecond: config.bitrate * 1000000
  });
  const finish = clipWriter(recorder);
  let failed;
  recorder.onerror = event => { failed = event.error || new Error("Recording failed."); };
  recorder.start(CHUNK_INTERVAL_MS);
  const start = performance.now();
  const clock = $("record-time").querySelector("time");
  // Update elapsed recording time from a monotonic clock.
  const tick = () => {
    const seconds = Math.floor((performance.now() - start) / 1000);
    clock.textContent = [Math.floor(seconds / 60), seconds % 60].map(v => String(v).padStart(2, "0")).join(":");
  };
  const timer = setInterval(tick, 500);
  tick();
  $("record-time").hidden = false;
  $("record-label").textContent = "Stop";
  $("record").classList.add("recording");
  const saved = new Promise((resolve, reject) => {
    // Wait for the last chunk to save before allowing the next recording.
    recorder.onstop = async () => {
      clearInterval(timer);
      $("record-time").hidden = true;
      $("record-label").textContent = "Saving…";
      $("record").disabled = true;
      $("record").classList.remove("recording");
      try {
        resolve(await finish(failed));
      } catch (error) {
        reject(error);
      } finally {
        recording = null;
        $("record-label").textContent = "Record";
        $("record").disabled = false;
      }
    };
  });
  saved.catch(mediaError);
  recording = { recorder, saved };
  log("Capture", "Recording started · " + config.bitrate + " Mbps target.");
}

/** Stop the recorder once and return its pending save result. */
export async function stopRecording() {
  if (!recording) throw new Error("No recording is in progress.");
  if (recording.recorder.state !== "inactive") recording.recorder.stop();
  return recording.saved;
}
