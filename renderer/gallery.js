import { encodeImage } from "./capture/image.js";
import { $, api, download, iconButton, node, notify, open, timestamp } from "./ui.js";
import { log } from "./console.js";

const files = [];
const list = $("files");

// Wait until a clip is near the viewport before loading a video decoder.
const visibleClips = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting || !target.isConnected) continue;
    visibleClips.unobserve(target);
    target.src = target.dataset.src;
  }
}, { root: list, rootMargin: "150px" });

/** Convert a screenshot to the PNG format used by the clipboard. */
async function clipboardPng(blob) {
  if (blob.type === "image/png") return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    // The bitmap can be closed as soon as its pixels have been drawn.
    return encodeImage(bitmap, { width: bitmap.width, height: bitmap.height });
  } finally {
    bitmap.close();
  }
}

/** Start a clipboard write immediately while the image may still be encoding. */
export async function copyImage(source) {
  if (!navigator.clipboard?.write || !window.ClipboardItem) {
    await Promise.resolve(source).catch(() => {});
    return false;
  }
  // Start the write during the user gesture, even when the next frame is still pending.
  const png = Promise.resolve(source).then(clipboardPng);
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    return true;
  } catch {
    // Permission can be denied before the clipboard consumes the image promise.
    await png.catch(() => {});
    return false;
  }
}

/** Read a capture from memory or retrieve its saved preview on demand. */
async function loadCapture(file) {
  if (file.blob) return file.blob;
  const response = await fetch(file.url);
  if (!response.ok) throw new Error("Capture unavailable. Check the saved file.");
  return response.blob();
}

/** Encode a capture as a data URL for desktop automation. */
export function dataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Look up a capture by name and return its contents to the caller. */
export async function readCapture(name) {
  const file = files.find(item => item.name === name);
  if (!file) throw new Error("Capture unavailable.");
  return dataURL(await loadCapture(file));
}

/** Refresh the capture count shown in the workspace. */
function updateCount() {
  $("media-count").textContent = files.length;
  $("media-count").hidden = !files.length;
  if (!files.length && $("gallery").open) {
    list.replaceChildren(node("p", "No captures yet. Start a preview, then take a screenshot or record a clip."));
  }
}

/** Build a gallery item with preview and file actions. */
function card(file, index = 0) {
  const item = node("figure");
  const media = node(file.video ? "video" : "img");
  if (file.video) {
    media.controls = true;
    media.playsInline = true;
    if (index === 0) {
      // A just-recorded clip is normally played as soon as the gallery opens.
      media.preload = "auto";
      media.src = file.url;
    } else {
      media.preload = "metadata";
      media.dataset.src = file.url;
      visibleClips.observe(media);
    }
  } else {
    media.alt = file.name;
    // Let the first clip start while Electron decodes the surrounding thumbnails.
    media.loading = "lazy";
    media.decoding = "async";
    media.fetchPriority = "low";
    media.src = file.url;
  }
  media.onerror = () => {
    if (item.isConnected) media.replaceWith(node("p", "Preview unavailable. Check the saved file."));
  };
  const caption = node("figcaption");
  const name = node("span", file.name);
  name.title = file.name;
  caption.append(name);
  if (!file.video) {
    caption.append(iconButton("Copy", "Copy image " + file.name, async () => {
      const copied = await copyImage(loadCapture(file));
      notify(copied ? "Image copied to clipboard." : "Cannot copy image. Check the file and clipboard access.");
    }));
  }
  caption.append(iconButton("Download", (file.blob ? "Download " : "Save a copy of ") + file.name, async () => {
    if (file.blob) return download(file.blob, file.name);
    try {
      if (await api("preview/save", { url: file.url })) notify("Copy saved · " + file.name);
    } catch (error) { notify(error.message); }
  }), iconButton("Trash2", "Delete " + file.name, () => {
    files.splice(files.indexOf(file), 1);
    visibleClips.unobserve(media);
    item.remove();
    if (file.blob) URL.revokeObjectURL(file.url);
    else api("preview/forget", { url: file.url }).catch(() => {});
    updateCount();
  }));
  item.append(media, caption);
  return item;
}

/** Register a saved capture or retain a local download when the disk write fails. */
export function storeCapture(blob, prefix, saved = {}) {
  const name = saved.name || prefix + "-" + timestamp() + "." + blob.type.split(";")[0].split("/")[1];
  // A successful save needs only a preview URL. Keep the blob on disk errors
  // so the user can still recover the capture via Download.
  const url = saved.preview || URL.createObjectURL(blob);
  const file = { name, video: prefix === "clip", url, blob: saved.preview ? null : blob };
  files.unshift(file);
  if ($("gallery").open) {
    if (files.length === 1) list.replaceChildren();
    list.prepend(card(file));
  }
  updateCount();
  log("Capture", name + " added to Captures.");
  return { name, blob };
}

/** Release media resources when the gallery is closed. */
function releasePreviews() {
  visibleClips.disconnect();
  for (const clip of list.querySelectorAll("video")) {
    clip.removeAttribute("src");
    clip.load();
  }
  list.replaceChildren();
}

/** Bind gallery visibility to the lifetime of its previews. */
export function initGallery() {
  // Build the gallery from the current session when it opens.
  $("captures").onclick = () => {
    // Electron can dispatch a previous close event after a quick reopen.
    if (list.childElementCount) releasePreviews();
    open("gallery");
    list.replaceChildren(...files.map(card));
    updateCount();
  };
  $("gallery").onclose = () => {
    if (!$("gallery").open) releasePreviews();
  };
}
