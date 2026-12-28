// V5-F14 browser harness: the SVG of a design, made in this browser by the engine and the writer the app uses.
import { readPictureRequest, type Document, type SvgSettings } from "@layouthero/core";
import { pictureFile } from "@layouthero/export";
import { loadCanvasRenderer } from "../../canvas/wasmArtifact.ts";

async function write(json: string, images: Record<string, string>, svg: Partial<SvgSettings>): Promise<string> {
  const renderer = await loadCanvasRenderer();
  try {
    const originals: Record<string, Uint8Array> = {};
    for (const [ref, base64] of Object.entries(images)) {
      originals[ref] = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const registered = renderer.registerAsset!(ref, originals[ref]!);
      if (!registered.ok) throw new Error("the picture was not taken");
    }
    const document = JSON.parse(json) as Document;
    const read = readPictureRequest({ page_id: document.manifest.pages[0]!.id.value, source: { kind: "layers", layer_ids: ["root"] }, format: "svg", outside: false, svg });
    if (!read.ok) throw new Error(read.message);
    const file = await pictureFile({ document, renderer, imageProblem: () => null, originals, request: read.request });
    if (!file.ok) throw new Error(file.message);
    return new TextDecoder().decode(file.bytes);
  } finally {
    renderer.dispose();
  }
}

(window as unknown as { __svgBytes: typeof write }).__svgBytes = write;
