// V5-F14: a PDF drawn by PDFKit, the viewer of a Mac (scripts/pdf/pdfkit-draw.swift). No other computer has it, so
// the tests that need it run on macOS only.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const hasPdfKit = process.platform === "darwin" && spawnSync("xcrun", ["-f", "swiftc"]).status === 0;

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../scripts/pdf/pdfkit-draw.swift");

export interface PdfKitDrawn {
  pages: number;
  /** The page, in points. */
  width: number;
  height: number;
  /** The text PDFKit finds in the file. */
  text: string;
  /** RGBA with the colors weighted by alpha. */
  rgba: Uint8Array;
  /** What CoreGraphics said while it opened and drew the file: it says nothing of a file it has no fault with. */
  warnings: string;
}

/** Where a page stands in the pixels: a pt as `perPt` pixels, `left` and `top` pixels from their top left. */
export interface PdfKitPlace {
  perPt: number;
  left: number;
  top: number;
}

/**
 * A drawer of PDFs built into `dir`: `draw(bytes, width, height)` gives the page at that many pixels. With a `place`
 * the page is not stretched to them.
 */
export function pdfKit(dir: string): (bytes: Uint8Array, width: number, height: number, place?: PdfKitPlace) => PdfKitDrawn {
  const tool = path.join(dir, "pdfkit-draw");
  execFileSync("xcrun", ["swiftc", "-O", source, "-o", tool], { stdio: "pipe" });
  return (bytes, width, height, place) => {
    const file = path.join(dir, "drawn.pdf");
    const raw = path.join(dir, "drawn.raw");
    fs.writeFileSync(file, bytes);
    const run = spawnSync(tool, [file, raw, String(width), String(height), ...(place ? [String(place.perPt), String(place.left), String(place.top)] : [])], { encoding: "utf8" });
    if (run.status !== 0) throw new Error(`PDFKit: ${run.stderr}`);
    const [pages, pageWidth, pageHeight, ...text] = run.stdout.trim().split(" ");
    return { pages: Number(pages), width: Number(pageWidth), height: Number(pageHeight), text: text.join(" "), rgba: new Uint8Array(fs.readFileSync(raw)), warnings: run.stderr };
  };
}
