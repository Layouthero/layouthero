// PF22: reads an asset url (data/blob/http) and decodes it with createImageBitmap inside a worker,
// so the URL parse, the base64 decode and the pixel decode never run on the main thread. The
// bitmap goes back as a transferable, with its pixels: the engine draws from RGBA, and reading a
// large bitmap back would hold up the main thread.
interface DecodeMessage {
  type: "decode";
  id: number;
  /** Small id of the image. Its url comes with the first request only. */
  image: number;
  url?: string;
  resize: { width: number; height: number } | null;
}
/** The pixels of a small image at its own size. Nothing is kept: the engine holds them from here on. */
interface PixelsMessage {
  type: "pixels";
  id: number;
  url: string;
}
interface DropMessage {
  type: "drop";
  images: number[];
}

function pixelsOf(bitmap: ImageBitmap): ArrayBuffer | null {
  if (typeof OffscreenCanvas !== "function") return null;
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, bitmap.width, bitmap.height).data.buffer as ArrayBuffer;
}

const blobs = new Map<number, Promise<Blob>>();
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<DecodeMessage | PixelsMessage | DropMessage>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

function blobFor(image: number, url: string | undefined): Promise<Blob> {
  let pending = blobs.get(image);
  if (!pending) {
    if (url === undefined) return Promise.reject(new Error("the image was released"));
    pending = fetch(url).then((response) => response.blob());
    blobs.set(image, pending);
    pending.catch(() => {
      if (blobs.get(image) === pending) blobs.delete(image);
    });
  }
  return pending;
}

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "drop") {
    for (const image of message.images) blobs.delete(image);
    return;
  }
  if (message.type === "pixels") {
    void (async () => {
      try {
        const bitmap = await createImageBitmap(await (await fetch(message.url)).blob());
        const { width, height } = bitmap;
        const pixels = pixelsOf(bitmap);
        bitmap.close();
        if (!pixels) throw new Error("no 2D canvas in the worker");
        scope.postMessage({ id: message.id, pixels, width, height }, [pixels]);
      } catch (error) {
        scope.postMessage({ id: message.id, error: error instanceof Error ? error.message : String(error) });
      }
    })();
    return;
  }
  void (async () => {
    try {
      const blob = await blobFor(message.image, message.url);
      const options: ImageBitmapOptions = message.resize
        ? { resizeWidth: message.resize.width, resizeHeight: message.resize.height, resizeQuality: "medium" }
        : {};
      const bitmap = await createImageBitmap(blob, options);
      const pixels = pixelsOf(bitmap);
      scope.postMessage(
        { id: message.id, bitmap, ...(pixels ? { pixels } : {}), width: bitmap.width, height: bitmap.height },
        pixels ? [bitmap, pixels] : [bitmap],
      );
    } catch (error) {
      scope.postMessage({ id: message.id, error: error instanceof Error ? error.message : String(error) });
    }
  })();
};
