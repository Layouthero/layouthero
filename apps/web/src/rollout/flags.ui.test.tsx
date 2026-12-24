// GO17 enforcement in the app: rollout flags on the real DocumentStore. Synthetic data only.
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { DocumentStore, PINNED_FONT_ID, parseDocumentJson, toJson, type Document, type Node } from "@layouthero/core";
import { InspectorPanel } from "../canvas/InspectorPanel.tsx";
import { applyCanvasCommand, previewCanvasCommand } from "../canvas/connectCanvas.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "../canvas/surfaceFixture.ts";
import { resetLocaleCacheForTests } from "../i18n/index.ts";
import { isFlagOn, setStoredRollout } from "./flags.ts";

function Harness({ store, id }: { store: DocumentStore; id: string }) {
  const [doc, setDoc] = React.useState(() => store.getDocument());
  return (
    <InspectorPanel
      document={doc}
      pageId="page-1"
      selection={[id]}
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

const NETWORK = {
  vertices: [
    { id: "v", x: 1, y: 1 },
    { id: "a", x: 10, y: 0 },
    { id: "b", x: 0, y: 10 },
    { id: "c", x: 10, y: 10 },
  ],
  edges: [
    { id: "e1", a: "v", b: "a" },
    { id: "e2", a: "v", b: "b" },
    { id: "e3", a: "v", b: "c" },
    { id: "e4", a: "a", b: "b" },
  ],
  regions: [{ id: "r", edge_ids: ["e4", "e1", "e2"], open: false }],
};

const pathNode = (): Node => makeSurfaceNode("path", { kind: "rect", surface: { network: NETWORK } });
const textNode = (extra: Partial<Node> = {}): Node =>
  makeSurfaceNode("t1", { kind: "text", text: { characters: "abc", font_size: 16, font_id: PINNED_FONT_ID }, ...extra });

function setup(node: Node | Document) {
  const doc = "manifest" in node ? node : makeSurfaceDocument([node]);
  const store = new DocumentStore({ document: doc });
  const id = doc.manifest.pages[0]!.nodes[0]!.id.value;
  render(<Harness store={store} id={id} />);
  return store;
}

const surfaceOf = (store: DocumentStore) => store.getDocument().manifest.pages[0]!.nodes[0]!.surface;

beforeEach(() => {
  localStorage.clear();
  resetLocaleCacheForTests();
});

describe("GO17 flag source", () => {
  it("local default: both flagged features on", () => {
    expect(isFlagOn("paint.network")).toBe(true);
    expect(isFlagOn("text.composition")).toBe(true);
  });
  it("kill switch turns every flag off; garbage storage falls back to the default", () => {
    setStoredRollout({ killSwitch: true });
    expect(isFlagOn("paint.network")).toBe(false);
    expect(isFlagOn("text.composition")).toBe(false);
    localStorage.setItem("lh.rollout.v1", "{not json");
    expect(isFlagOn("paint.network")).toBe(true);
  });
});

describe("GO17 paint.network", () => {
  it("flag on: network edit works", () => {
    const store = setup(pathNode());
    const input = screen.getByLabelText("Wierzchołek v: X");
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.blur(input);
    expect(surfaceOf(store)?.network?.vertices[0]?.x).toBe(5);
    expect(screen.queryByTestId("flag-off-paint-network")).toBeNull();
  });

  it("kill switch: controls disabled with explanation, document unchanged, data still shown", () => {
    setStoredRollout({ killSwitch: true });
    const store = setup(pathNode());
    const before = toJson(store.getDocument());
    const revision = store.getRevision();
    expect(screen.getByTestId("flag-off-paint-network")).toHaveTextContent("paint.network");
    const input = screen.getByLabelText("Wierzchołek v: X");
    expect(input).toBeDisabled();
    expect(screen.getByLabelText("Usuń krawędź e1")).toBeDisabled();
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByLabelText("Usuń krawędź e1"));
    expect(store.getRevision()).toBe(revision);
    expect(toJson(store.getDocument())).toBe(before);
  });
});

describe("GO17 text.composition", () => {
  it("flag on: direction change works", () => {
    const store = setup(textNode());
    fireEvent.change(screen.getByLabelText("Kierunek akapitu"), { target: { value: "rtl" } });
    expect(surfaceOf(store)?.text_composition?.direction).toBe("rtl");
  });

  it("kill switch: control disabled with explanation, document unchanged", () => {
    setStoredRollout({ killSwitch: true });
    const store = setup(textNode());
    const before = toJson(store.getDocument());
    const revision = store.getRevision();
    expect(screen.getByTestId("flag-off-text-composition")).toHaveTextContent("text.composition");
    expect(screen.getByLabelText("Kierunek akapitu")).toBeDisabled();
    expect(screen.getByLabelText("Ligatury")).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Ligatury"));
    expect(store.getRevision()).toBe(revision);
    expect(toJson(store.getDocument())).toBe(before);
  });
});

describe("GO17 documents with flagged data", () => {
  it("a saved document with a network and text composition loads byte-identically and renders with flags off", () => {
    const doc = makeSurfaceDocument([
      pathNode(),
      textNode({ surface: { text_composition: { direction: "rtl", ligatures: false, fallback_font_id: null } } }),
    ]);
    const json = toJson(doc);
    setStoredRollout({ killSwitch: true });
    const parsed = parseDocumentJson(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(toJson(parsed.value)).toBe(json);
    const store = setup(parsed.value);
    expect(screen.getByLabelText("Wierzchołek v: X")).toHaveValue("1");
    expect(toJson(store.getDocument())).toBe(json);
  });

  it("text composition stored in a document is shown (not reset) with the flag off", () => {
    setStoredRollout({ killSwitch: true });
    const store = setup(textNode({ surface: { text_composition: { direction: "rtl", ligatures: false, fallback_font_id: null } } }));
    expect(screen.getByLabelText("Kierunek akapitu")).toHaveValue("rtl");
    expect(screen.getByLabelText("Ligatury")).not.toBeChecked();
    expect(surfaceOf(store)?.text_composition?.direction).toBe("rtl");
  });
});
