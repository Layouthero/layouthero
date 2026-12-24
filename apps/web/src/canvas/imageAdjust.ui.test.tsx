// ED32 UI: image adjustments panel on the real DocumentStore.
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import { DocumentStore, type Node } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { resetLocaleCacheForTests } from "../i18n/index.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";
import type { Asset } from "../components/AssetPanel.tsx";
import type { AssetPixelDecoder } from "./assetPixels.ts";
import { decodePngForTest, encodePng, pngDataUrl } from "../test/pngFixture.ts";

// D06: the preview is built from the real pixels of the stored asset. This 2x2 PNG is
// (100,50,20) on the top row and (20,50,100) on the bottom row; its mean colour is #3c323c.
const SOURCE_PNG = encodePng(
  2,
  2,
  [100, 50, 20, 255, 100, 50, 20, 255, 20, 50, 100, 255, 20, 50, 100, 255],
);
const SOURCE_ASSET: Asset = {
  id: "asset-source",
  sha256: "sha256:source",
  mime_type: "image/png",
  byte_size: SOURCE_PNG.byteLength,
  width: 2,
  height: 2,
  url: pngDataUrl(SOURCE_PNG),
};
/** Decodes the real bytes behind a data URL, like the browser decoder does. */
const decodeFromBytes: AssetPixelDecoder = async (url) => {
  const base64 = url.slice(url.indexOf(",") + 1);
  return decodePngForTest(new Uint8Array(Buffer.from(base64, "base64")));
};

function Harness({
  store,
  selection,
  assets,
  decode,
}: {
  store: DocumentStore;
  selection: string[];
  assets: readonly Asset[];
  decode: AssetPixelDecoder;
}) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  return (
    <InspectorPanel
      document={doc}
      pageId="page-1"
      selection={selection}
      assets={assets}
      decodeAssetPixels={decode}
      onSelectionChange={() => {}}
      onPreview={(batch) => previewCanvasCommand(store, batch)}
      onCommand={(batch) => {
        const result = applyCanvasCommand(store, batch);
        if (result.ok) setDoc(store.getDocument());
        return result;
      }}
    />
  );
}

const image = (id: string, extra: Partial<Node> = {}) =>
  makeSurfaceNode(id, { kind: "image", asset_ref: "sha256:source", ...extra });

function setup(
  nodes: Node[],
  selection: string[],
  options: { assets?: readonly Asset[]; decode?: AssetPixelDecoder } = {},
) {
  const store = new DocumentStore({ document: makeSurfaceDocument(nodes) });
  render(
    <Harness
      store={store}
      selection={selection}
      assets={options.assets ?? [SOURCE_ASSET]}
      decode={options.decode ?? decodeFromBytes}
    />,
  );
  return store;
}

const nodeOf = (store: DocumentStore, id: string) =>
  store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!;

function commit(label: string, value: string) {
  const input = screen.getByRole("spinbutton", { name: label });
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

describe("ED32 image adjustments UI", () => {
  it("adjusts one copy, leaves the shared source and the other copy alone, resets and undoes", async () => {
    const store = setup([image("left"), image("right")], ["left"]);
    const sampleBefore = (await screen.findByTestId("image-adjust-sample")).textContent;
    const revision = store.getRevision();
    commit("Ekspozycja", "1");
    commit("Kontrast", "0,5");
    expect(nodeOf(store, "left").surface?.image_adjust).toMatchObject({ exposure: 1, contrast: 0.5, decode: "ok" });
    expect(nodeOf(store, "right").surface).toBeUndefined();
    expect(store.getRevision()).toBe(revision + 2);
    await waitFor(() => expect(screen.getByTestId("image-adjust-sample").textContent).not.toBe(sampleBefore));

    fireEvent.click(screen.getByRole("button", { name: "Resetuj korekty" }));
    expect(nodeOf(store, "left").surface).toBeUndefined();
    expect(nodeOf(store, "left").asset_ref).toBe("sha256:source");
    expect(nodeOf(store, "right").asset_ref).toBe("sha256:source");

    expect(store.undo().ok).toBe(true);
    expect(nodeOf(store, "left").surface?.image_adjust?.exposure).toBe(1);
  });

  it("rejects a non-numeric or non-finite value and leaves the document unchanged", () => {
    const store = setup([image("left")], ["left"]);
    const before = JSON.stringify(store.getDocument());
    commit("Nasycenie", "abc");
    expect(screen.getByRole("alert")).toHaveTextContent("Podaj poprawną liczbę.");
    commit("Nasycenie", "1e999");
    expect(screen.getByRole("alert")).toHaveTextContent("Podaj poprawną liczbę.");
    expect(JSON.stringify(store.getDocument())).toBe(before);
    expect(screen.getByRole("button", { name: "Resetuj korekty" })).toBeDisabled();
  });

  it("shows an interrupted decode, keeps the parameters and discloses that the canvas does not apply them", async () => {
    const store = setup(
      [
        image("left", {
          surface: {
            image_adjust: {
              exposure: 1,
              saturation: 0,
              contrast: 0,
              decode: "interrupted",
              last_good: { r: 8, g: 8, b: 8, a: 255 },
            },
          },
        }),
      ],
      ["left"],
    );
    await screen.findByTestId("image-adjust-sample");
    expect(screen.getByRole("status")).toHaveTextContent("#080808");
    expect(screen.getByTestId("image-adjust-sample")).toHaveTextContent("#080808");
    expect(screen.getByRole("spinbutton", { name: "Ekspozycja" })).toHaveValue("1");
    expect(screen.queryByText(/Płótno jeszcze nie stosuje korekt obrazu/)).toBeNull();
    expect(nodeOf(store, "left").surface?.image_adjust?.decode).toBe("interrupted");
  });

  it("D06: previews the real pixels of the asset, not a colour derived from its id", async () => {
    const store = setup([image("left")], ["left"]);
    const sample = await screen.findByTestId("image-adjust-sample");
    expect(sample).toHaveTextContent("Średni kolor po korekcie: #3c323c");
    expect(screen.getByTestId("image-adjust-preview")).toHaveAttribute("data-preview-size", "2x2");
    // A different image behind the same id-independent code path gives a different swatch.
    commit("Ekspozycja", "1");
    await waitFor(() => expect(screen.getByTestId("image-adjust-sample")).toHaveTextContent("#786478"));
    expect(nodeOf(store, "left").asset_ref).toBe("sha256:source");
  });

  it("D06: the swatch follows the bytes, so another asset under another hash looks different", async () => {
    const other = encodePng(1, 1, [0, 200, 0, 255]);
    setup([image("left", { asset_ref: "sha256:other" })], ["left"], {
      assets: [{ ...SOURCE_ASSET, id: "asset-other", sha256: "sha256:other", url: pngDataUrl(other) }],
    });
    expect(await screen.findByTestId("image-adjust-sample")).toHaveTextContent("#00c800");
  });

  it("D06: states clearly that the asset is missing and shows no stand-in colour", async () => {
    setup([image("left")], ["left"], { assets: [] });
    const state = await screen.findByTestId("image-adjust-preview-state");
    expect(state).toHaveTextContent("Brak pliku obrazu — podgląd korekt jest niedostępny.");
    expect(state).toHaveAttribute("data-state", "missing");
    expect(screen.queryByTestId("image-adjust-sample")).toBeNull();
    expect(screen.queryByTestId("image-adjust-preview")).toBeNull();
  });

  it("D06: states clearly that the asset cannot be decoded", async () => {
    setup([image("left")], ["left"], { decode: async () => null });
    const state = await screen.findByTestId("image-adjust-preview-state");
    expect(state).toHaveTextContent("Nie udało się odczytać obrazu — podgląd korekt jest niedostępny.");
    expect(state).toHaveAttribute("data-state", "undecodable");
    expect(screen.queryByTestId("image-adjust-sample")).toBeNull();
  });

  it("is not offered for non-image layers", () => {
    setup([makeSurfaceNode("r1")], ["r1"]);
    expect(screen.queryByRole("region", { name: "Obraz" })).not.toBeInTheDocument();
  });
});
