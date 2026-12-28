// A moving picture whose first frame cannot be drawn: the packages ask for no file they do not hold, and say what is lost.
import { expect, it, vi } from "vitest";
import { sha256Hex } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { exportDiagnosticText } from "../i18n/exportMessages.ts";
import { buildExportBundle } from "./exportBundle.ts";
import { readZip } from "./zip.ts";

vi.mock("./gifStill.ts", () => ({ gifStillPng: async () => null }));

const frame = [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 2, 0, 1, 0, 0, 2, 2, 0x44, 0x0a, 0];
const GIF = new Uint8Array([..."GIF89a"].map((char) => char.charCodeAt(0)).concat([2, 0, 1, 0, 0xf1, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, ...frame, ...frame, 0x3b]));

async function build(plays: boolean) {
  const sha256 = await sha256Hex(GIF);
  const asset = { sha256, mimeType: "image/gif", byteSize: GIF.byteLength, width: 2, height: 1, license: null, source: null, bytes: GIF };
  const document = documentOf("Moving", [[layer("image", "Loader", [0, 0, 20, 10], { asset_ref: sha256 })]]);
  if (plays) document.animated_pictures = [sha256];
  const result = await buildExportBundle(document, { listAssets: async () => ({ ok: true, value: { assets: [asset] } }) } as never);
  if (!result.ok) throw new Error(result.error);
  return { sha256, bundle: result.value };
}

for (const [plays, en, pl] of [
  [true, /^The first frame of the moving picture of the layer “Loader” cannot be drawn, so it keeps playing/, /^Pierwszej klatki ruchomego obrazu warstwy „Loader” nie da się narysować, więc odtwarza się on/],
  [false, /^The first frame of the moving picture of the layer “Loader” cannot be drawn, so the packages have the moving picture/, /^Pierwszej klatki ruchomego obrazu warstwy „Loader” nie da się narysować, więc pakiety mają/],
] as const) {
  it(`${plays ? "a picture chosen to play" : "a picture that stands still"}: every picture the zips ask for is in them, and the loss is said`, async () => {
    const { sha256, bundle } = await build(plays);
    let pages = 0;
    for (const file of bundle.files.filter((entry) => entry.kind === "zip")) {
      const entries = readZip(file.bytes!);
      const paths = entries.map((entry) => entry.path);
      for (const entry of entries.filter((item) => /\.(html|css|tsx)$/.test(item.path))) {
        for (const [asked] of new TextDecoder().decode(entry.bytes).matchAll(/assets\/[0-9a-f]{64}[\w.-]*/g)) {
          pages += 1;
          expect(paths.some((path) => path.endsWith(asked)), `${file.path} ${entry.path} asks for ${asked}`).toBe(true);
        }
      }
    }
    expect(pages).toBeGreaterThan(0);
    expect(bundle.files.some((file) => file.text?.includes(`assets/${sha256}-still.png`))).toBe(false);
    const said = bundle.diagnostics.filter((entry) => entry.ruleId === "ASSET_STILL_MISSING");
    expect(said).toMatchObject([{ severity: "warning", nodeId: "Loader" }]);
    const names = { layer: (id: string) => id, readable: (text: string) => text };
    expect(exportDiagnosticText(said[0]!, "en", names)).toMatch(en);
    expect(exportDiagnosticText(said[0]!, "pl", names)).toMatch(pl);
  });
}
