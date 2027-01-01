// An SVG chosen as the site icon is drawn to PNG: a file served from a person's own site must hold no code.
import { svgSize } from "@layouthero/core";
import { dataUrl } from "./fields.tsx";

/** The side of the drawn icon: what the largest icon of a browser or a phone asks for. */
const SIDE = 512;

/** The drawing in a square, whole and in its proportions; null where the browser cannot draw it. */
export async function drawSvg(svg: string): Promise<Uint8Array | null> {
  try {
    const { width, height } = svgSize(svg);
    const scale = SIDE / Math.max(width, height);
    const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
    const root = parsed.documentElement;
    // Firefox draws nothing of an SVG that says no size of its own.
    if (!root.hasAttribute("viewBox")) root.setAttribute("viewBox", `0 0 ${width} ${height}`);
    root.setAttribute("width", String(width * scale));
    root.setAttribute("height", String(height * scale));
    const image = new Image();
    image.src = dataUrl("image/svg+xml", new TextEncoder().encode(new XMLSerializer().serializeToString(parsed)));
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = SIDE;
    canvas.height = SIDE;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(image, (SIDE - width * scale) / 2, (SIDE - height * scale) / 2, width * scale, height * scale);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch {
    return null;
  }
}
