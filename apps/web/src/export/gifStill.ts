// The first frame of a moving picture as a PNG, drawn on the logical screen by the browser's
// own decoder. A GIF decodes to its first frame, so a canvas of the bitmap is the still.
export async function gifStillPng(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof createImageBitmap !== "function") return null;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: "image/gif" }));
  } catch {
    return null;
  }
  try {
    const canvas =
      typeof OffscreenCanvas === "function" ? new OffscreenCanvas(bitmap.width, bitmap.height) : document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => {
      if (typeof OffscreenCanvas !== "function" || canvas instanceof HTMLCanvasElement) {
        (canvas as HTMLCanvasElement).toBlob(resolve, "image/png");
      } else {
        (canvas as OffscreenCanvas).convertToBlob({ type: "image/png" }).then(resolve, () => resolve(null));
      }
    });
    if (!blob) return null;
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}
