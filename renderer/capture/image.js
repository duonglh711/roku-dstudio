/** Draw a video frame or bitmap synchronously, then release the canvas after encoding. */
export async function encodeImage(source, { width, height, type = "image/png", quality }) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    canvas.getContext("2d").drawImage(source, 0, 0, width, height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, type, quality));
    if (!blob) throw new Error("Image encoding failed.");
    return blob;
  } finally {
    // A full-resolution surface can otherwise outlive a burst of screenshots.
    canvas.width = 0;
  }
}
