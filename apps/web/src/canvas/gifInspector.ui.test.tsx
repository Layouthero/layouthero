// A moving picture in the inspector: one line, one switch, one undo step.
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { DocumentStore, type Node } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "./connectCanvas.ts";
import { resetLocaleCacheForTests } from "../i18n/index.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";
import type { Asset } from "../components/AssetPanel.tsx";

const SHA = "a".repeat(64);
const bytes = (...parts: (string | number[])[]) => new Uint8Array(parts.flatMap((part) => (typeof part === "string" ? [...part].map((sign) => sign.charCodeAt(0)) : part)));
const gif = (frames: number) => bytes("GIF89a", [1, 0, 1, 0, 0, 0, 0], ...Array.from({ length: frames }, () => [0x21, 0xf9, 0x04, 0, 13, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0]), [0x3b]);
const GIF = gif(24);

const ASSET: Asset = { id: "asset-gif", sha256: SHA, mime_type: "image/gif", byte_size: GIF.byteLength, width: 1, height: 1, url: "data:image/gif;base64,R0lGODlh" };

function setup(nodes: Node[], animated: boolean) {
  const store = new DocumentStore({ document: { ...makeSurfaceDocument(nodes), ...(animated ? { animated_pictures: [SHA] } : {}) } });
  const Harness = () => {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    return (
      <InspectorPanel
        document={doc}
        pageId="page-1"
        selection={nodes.map((node) => node.id.value).slice(0, 1)}
        assets={[ASSET]}
        assetBytes={{ [SHA]: GIF }}
        onSelectionChange={() => {}}
        onPreview={(batch) => previewCanvasCommand(store, batch)}
        onCommand={(batch) => {
          const result = applyCanvasCommand(store, batch);
          if (result.ok) setDoc(store.getDocument());
          return result;
        }}
      />
    );
  };
  render(<Harness />);
  return store;
}

const image = (id: string, extra: Partial<Node> = {}) => makeSurfaceNode(id, { kind: "image", asset_ref: SHA, ...extra });

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

describe("a moving picture in the inspector", () => {
  it("shows its frames and time, and the switch takes it out of the list and back", () => {
    const store = setup([image("pic")], true);
    expect(screen.getByText(/Ruchomy obraz · 24 klatki · 3,12 s/)).toBeTruthy();
    const toggle = screen.getByRole("switch", { name: "Odtwarzaj w podglądzie i na stronie" });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(store.getDocument().animated_pictures).toBeUndefined();
    fireEvent.click(screen.getByRole("switch", { name: "Odtwarzaj w podglądzie i na stronie" }));
    expect(store.getDocument().animated_pictures).toEqual([SHA]);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().animated_pictures).toBeUndefined();
  });

  it("says when the same picture is used on more layers", () => {
    setup([image("one"), image("two"), image("three")], true);
    expect(screen.getByText(/Używany na 3 warstwach: zmiana dotyczy wszystkich\./)).toBeTruthy();
  });

  it("disables the switch on a locked layer, as other fields", () => {
    setup([image("pic", { locked: true })], true);
    expect(screen.getByRole("switch", { name: "Odtwarzaj w podglądzie i na stronie" })).toBeDisabled();
  });
});
