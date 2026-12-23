import { randomUUID } from "node:crypto";
import { open, stat, rename, unlink } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { basename, dirname, join } from "node:path";
import { Readable } from "node:stream";
import { rasterMime } from "../roku/protocol.js";

const MAX_IMAGE_BYTES = 48 * 1024 * 1024;

/** Convert IPC bytes to a Buffer without duplicating the underlying allocation. */
function bytes(data) {
  if (!(data instanceof ArrayBuffer)) throw new Error("Expected binary capture data.");
  return Buffer.from(data);
}

/** Stream a saved file or the byte range requested when the player seeks. */
async function streamFile(file, range) {
  const handle = await open(file.path, "r");
  try {
    const current = await handle.stat({ bigint: true });
    if (!current.isFile() || ["dev", "ino", "size", "mtimeNs"].some(k => current[k] !== file.info[k])) {
      await handle.close();
      return new Response(null, { status: 404 });
    }
    const size = Number(current.size);
    const match = range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = Number(match?.[1] || 0);
    const end = Math.min(Number(match?.[2] || size - 1), size - 1);
    if (range && (!match || start > end)) {
      await handle.close();
      return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + size } });
    }
    const headers = {
      "Content-Type": file.mime, "Content-Length": String(end - start + 1), "Accept-Ranges": "bytes",
      "Access-Control-Allow-Origin": "null", "Cache-Control": "no-store"
    };
    if (range) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
    // The stream owns the handle until EOF or cancellation, including a seek during playback.
    const stream = handle.createReadStream({ start, end });
    return new Response(Readable.toWeb(stream), { status: range ? 206 : 200, headers });
  } catch (error) {
    await handle.close();
    throw error;
  }
}

/** Own the active recorder and opaque preview URLs for a single desktop window. */
export function createCaptures(storage) {
  const files = new Map();
  let recording, pending, closed = false;

  /** Issue a private preview URL for a file that this instance just saved. */
  async function preview(saved, mime) {
    const path = join(saved.folder, saved.name);
    const info = await stat(path, { bigint: true });
    const url = "capture://local/" + randomUUID();
    if (!closed) files.set(url, { path, info, mime });
    return { ...saved, preview: url };
  }

  /** Validate both the size and the actual image format before writing a screenshot. */
  async function screenshot({ data, mime }) {
    const image = bytes(data);
    if (!mime || image.length > MAX_IMAGE_BYTES || rasterMime(image) !== mime) {
      throw new Error("Invalid screenshot data.");
    }
    return preview(await storage.saveScreenshot({ mime, data: image }), mime);
  }

  /** Discard the partial clip when a recording fails or the window disappears. */
  async function cancel() {
    const previous = recording;
    recording = null;
    await previous?.writer.cancel();
  }

  /** Append a checked chunk and atomically publish the file after the last one. */
  async function append({ data, mime, offset, final, id }) {
    const chunk = bytes(data);
    if (offset !== (recording?.size ?? 0) || id !== recording?.id || (recording && recording.mime !== mime)) {
      throw new Error("Invalid recording or chunk order.");
    }
    try {
      recording ??= { id: randomUUID(), mime, writer: await storage.openRecording(mime) };
      const size = recording.size = await recording.writer.append(chunk);
      if (!final) return { id: recording.id, size };
      const saved = await recording.writer.finish();
      recording = null;
      return await preview(saved, mime);
    } catch (error) {
      await cancel();
      throw error;
    }
  }

  /** Apply backpressure so only one write can advance the current recording. */
  async function record(part) {
    if (closed || pending) throw new Error("Recording is busy or closed.");
    pending = append(part);
    try { return await pending; }
    finally { pending = null; }
  }

  /** Resolve only issued URLs, never a file path supplied by the renderer. */
  async function serve(request) {
    const file = files.get(request.url);
    if (!file || request.method !== "GET") return new Response(null, { status: 404 });
    try { return await streamFile(file, request.headers.get("range")); }
    catch { return new Response(null, { status: 404 }); }
  }

  /** Copy a verified preview to a destination selected by the native Save As dialog. */
  async function saveAs(url, chooseDestination) {
    const file = files.get(url);
    if (!file) throw new Error("Capture unavailable.");
    const target = await chooseDestination(basename(file.path));
    if (!target || target === file.path) return false;
    const response = await serve(new Request(url));
    if (!response.ok) throw new Error("The original capture has changed or moved.");
    const temp = join(dirname(target), "." + randomUUID() + ".part");
    try {
      await pipeline(response.body, createWriteStream(temp, { flags: "wx", mode: 0o600 }));
      await rename(temp, target);
      return true;
    } finally {
      await unlink(temp).catch(() => {});
    }
  }

  /** Revoke a gallery preview while keeping the original file. */
  function forget(url) {
    return files.delete(url);
  }

  /** Wait for an in-flight write before removing the partial recording. */
  async function close() {
    closed = true;
    files.clear();
    await pending?.catch(() => {});
    await cancel();
  }

  return { screenshot, record, cancel, serve, saveAs, forget, close };
}
