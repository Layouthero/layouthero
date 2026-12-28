// V5-F14: the WebAssembly of the JPG, WebP and AVIF encoders, from the app's own address. It is fetched when a
// picture of its format is made and never before; the offline worker keeps it from then on.
import urls from "virtual:lh-encoders";
import type { EncoderName, LoadEncoder } from "@layouthero/export/src/encoders";

export class EncoderUnavailable extends Error {
  readonly format: EncoderName;
  constructor(format: EncoderName) {
    super(`The ${format} encoder could not be loaded.`);
    this.format = format;
  }
}

export const loadEncoder: LoadEncoder = async (name) => {
  const response = await fetch(urls[name]).catch(() => null);
  // A host without the file may answer with the app page instead.
  if (!response?.ok || response.headers.get("content-type")?.includes("text/html")) throw new EncoderUnavailable(name);
  return response.arrayBuffer();
};
