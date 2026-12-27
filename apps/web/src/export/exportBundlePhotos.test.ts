// The packages are made to be published: a photo leaves its place and camera behind. The project keeps the file as it is.
import { expect, it } from "vitest";
import { sha256Hex, unpackArchiveBytes } from "@layouthero/core";
import { photoMarks } from "@layouthero/export";
import { documentOf, layer } from "../test/realDoc.ts";
import { exportDiagnosticText } from "../i18n/exportMessages.ts";
import { buildExportBundle } from "./exportBundle.ts";
import { readZip } from "./zip.ts";

const ascii = (value: string): number[] => [...value].map((char) => char.charCodeAt(0));
const segment = (marker: number, body: number[]): number[] => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
const PLACE = segment(0xe1, [...ascii("Exif\0\0MM"), 0, 42, 0, 0, 0, 8, 0, 1, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0, ...ascii("PLACE-OF-HOME")]);
const PIXELS = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0x34, 0x56];
const PHOTO = new Uint8Array([0xff, 0xd8, ...PLACE, ...PIXELS, 0xff, 0xd9]);
/** The end of the file is missing, so nothing can say what is in it. */
const CUT = PHOTO.slice(0, -2);

async function build(bytes: Uint8Array) {
  const sha256 = await sha256Hex(bytes);
  const asset = { sha256, mimeType: "image/jpeg", byteSize: bytes.byteLength, width: 8, height: 6, license: null, source: null, bytes };
  const document = documentOf("Photo", [[layer("image", "Garden", [0, 0, 80, 60], { asset_ref: sha256 })]]);
  const result = await buildExportBundle(document, { listAssets: async () => ({ ok: true, value: { assets: [asset] } }) } as never);
  if (!result.ok) throw new Error(result.error);
  return { sha256, bundle: result.value };
}
const picturesOf = (files: Awaited<ReturnType<typeof build>>["bundle"]["files"]) =>
  files.filter((file) => file.kind === "zip").flatMap((file) => readZip(file.bytes!).filter((entry) => entry.path.endsWith(".jpg")).map((entry) => ({ zip: file.path, bytes: entry.bytes })));

it("every zip has the photo without its place, and the project file has it as it is", async () => {
  expect(photoMarks(PHOTO)!.place).toBe(true);
  const { sha256, bundle } = await build(PHOTO);
  const pictures = picturesOf(bundle.files);
  expect(new Set(pictures.map((entry) => entry.zip)).size).toBeGreaterThanOrEqual(3);
  for (const { zip, bytes } of pictures) {
    expect(photoMarks(bytes), zip).toEqual({ place: false, camera: false, extra: false });
    expect(Buffer.from(bytes).equals(Buffer.from([0xff, 0xd8, ...PIXELS, 0xff, 0xd9])), zip).toBe(true);
  }
  // The manifest names the bytes that are in the package.
  expect(bundle.manifest.files.find((file) => file.path.endsWith(".jpg"))!.sha256).toBe(await sha256Hex(pictures[0]!.bytes));
  expect(bundle.diagnostics.map((entry) => entry.ruleId)).not.toContain("ASSET_PHOTO_DATA");
  const project = await unpackArchiveBytes(bundle.files.find((file) => file.kind === "lhproj")!.bytes!);
  expect(Buffer.from(project.archive!.assets[sha256]!).equals(Buffer.from(PHOTO))).toBe(true);
});

it("a photo that cannot be read to its end is written as it is, and a finding says so", async () => {
  const { bundle } = await build(CUT);
  expect(Buffer.from(picturesOf(bundle.files)[0]!.bytes).equals(Buffer.from(CUT))).toBe(true);
  const said = bundle.diagnostics.filter((entry) => entry.ruleId === "ASSET_PHOTO_DATA");
  expect(said).toMatchObject([{ severity: "warning", nodeId: "Garden" }]);
  const names = { layer: (id: string) => id, readable: (text: string) => text };
  expect(exportDiagnosticText(said[0]!, "pl", names)).toMatch(/^Pliku obrazu warstwy „Garden” nie da się odczytać do końca/);
  expect(exportDiagnosticText(said[0]!, "en", names)).toMatch(/^The image file of the layer “Garden” cannot be read to its end/);
});
