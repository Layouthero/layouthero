/**
 * M3-05.01: the dock draws the proposal before and after at one scale, lists the layer differences,
 * and rejecting leaves the document hash and history unchanged. The renderer here is a stand-in that
 * reports sizes; real pixels are covered by aiRenderDiff.wasm.test.ts.
 */
import * as React from "react";
import { pl } from "../i18n/pl.ts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentStore, FORMAT_VERSION, canonicalJson, createOwnerActor, parseId, snapshotView, type Document, type Node } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { AiAssistDock } from "./AiAssistDock.tsx";
import { AiLayerDiff, AiRenderDiff } from "./AiRenderDiff.tsx";
import { installFakeAi, resetFakeAi } from "./aiTest.fixture.ts";

const frame = (id: string, width: number): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
});
const doc = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{ id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("frame-1")], nodes: [frame("frame-1", 400)] }],
  },
  tokens: [],
  components: [],
});

const renderer = {
  projectShapes: (_document: unknown, width: number, height: number) => ({ width, height, png: new Uint8Array([1]), nodes: [] }),
  dispose: () => {},
} as unknown as RustRenderer;
const loadRenderer = async () => renderer;

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  resetFakeAi();
});

describe("proposal before/after", () => {
  it("says that a changed layer has no name", () => {
    const [before, after] = [doc(), doc()];
    for (const document of [before, after]) document.manifest.pages[0]!.nodes[0]!.name = "";
    after.manifest.pages[0]!.nodes[0]!.geometry.width = 500;
    render(<AiLayerDiff before={before} after={after} />);
    expect(screen.getByTestId("ai-layer-diff")).toHaveTextContent("warstwa bez nazwy");
  });

  it("draws only the frames that differ, and the whole page when nothing does", async () => {
    const drawn: string[][] = [];
    const recording = { ...renderer, projectShapes: (document: Document, width: number, height: number) => (drawn.push(document.manifest.pages[0]!.nodes.map((node) => node.id.value)), { width, height, png: new Uint8Array([1]), nodes: [] }) } as unknown as RustRenderer;
    const loadRecording = async () => recording;
    const before = doc();
    const page = before.manifest.pages[0]!;
    page.nodes.push(frame("frame-2", 300), { ...frame("inside", 20), parent_id: parseId("frame-2") });
    page.nodes[1]!.children = [parseId("inside")];
    page.ordered_root_ids.push(parseId("frame-2"));
    const after = structuredClone(before);
    after.manifest.pages[0]!.nodes[2]!.paint = { kind: "solid", r: 1, g: 2, b: 3, a: 255 };
    const view = render(<AiRenderDiff before={before} after={after} pageIds={["page-1"]} maxWidth={388} loadRenderer={loadRecording} />);
    await waitFor(() => expect(screen.getAllByTestId("explore-preview-image")).toHaveLength(2));
    expect(drawn).toEqual([["frame-2", "inside"], ["frame-2", "inside"]]);
    expect(view.container.textContent).toContain("tylko zmienione ramki");

    drawn.length = 0;
    view.rerender(<AiRenderDiff before={before} after={structuredClone(before)} pageIds={["page-1"]} maxWidth={388} loadRenderer={loadRecording} />);
    // The same design once more: that is said, and nothing is drawn.
    expect(screen.getByTestId("ai-render-same").textContent).toBe(pl["ai.diffView.same"]);
    expect(screen.queryAllByTestId("explore-preview-image")).toHaveLength(0);
    expect(drawn).toEqual([]);

    // A change that belongs to no frame is drawn with the whole page.
    const named = structuredClone(before);
    named.manifest.pages[0]!.name = "Other";
    view.rerender(<AiRenderDiff before={before} after={named} pageIds={["page-1"]} maxWidth={388} loadRenderer={loadRecording} />);
    await waitFor(() => expect(drawn).toHaveLength(2));
    expect(drawn[0]).toEqual(["frame-1", "frame-2", "inside"]);

    // A new frame has no picture of its own before the change: the page around it is the "before".
    drawn.length = 0;
    const added = structuredClone(before);
    added.manifest.pages[0]!.nodes.push(frame("frame-3", 100));
    added.manifest.pages[0]!.ordered_root_ids.push(parseId("frame-3"));
    view.rerender(<AiRenderDiff before={before} after={added} pageIds={["page-1"]} maxWidth={388} loadRenderer={loadRecording} />);
    await waitFor(() => expect(drawn).toHaveLength(2));
    expect(drawn.map((ids) => ids.length)).toEqual([3, 4]);
    expect(view.container.textContent).not.toContain("tylko zmienione");
  });

  it("names the page of the pictures where there are more, and offers no larger one where there is none", async () => {
    const before = doc();
    const after = structuredClone(before);
    after.manifest.pages[0]!.nodes[0]!.paint = { kind: "solid", r: 1, g: 2, b: 3, a: 255 };
    const view = render(<AiRenderDiff before={before} after={after} pageIds={["page-1"]} maxWidth={388} loadRenderer={async () => { throw new Error("none"); }} />);
    await waitFor(() => expect(view.container.textContent).toContain(pl["explore.preview.renderer-unavailable"]));
    expect(screen.queryByRole("button", { name: pl["ai.diffView.enlarge"] })).toBeNull();
    expect(screen.queryByTestId("ai-render-page")).toBeNull();
    for (const document of [before, after]) document.manifest.pages.push({ id: parseId("page-2"), name: "Cennik", ordered_root_ids: [], nodes: [] });
    view.rerender(<AiRenderDiff before={before} after={{ ...after }} pageIds={["page-1"]} maxWidth={388} loadRenderer={loadRenderer} />);
    await waitFor(() => expect(screen.getByRole("button", { name: pl["ai.diffView.enlarge"] })).toBeInTheDocument());
    expect(screen.getByTestId("ai-render-page").textContent).toContain("P");
  });

  it("shows both at one scale with the layer differences, and reject changes nothing", async () => {
    installFakeAi(() => ({
      proposal_id: "p", summary: "s",
      // The proposal widens the page, so the two pictures have different native widths.
      operations: [{ kind: "UpdateNode", id: parseId("frame-1"), patch: { geometry: { x: 0, y: 0, width: 800, height: 100, rotation: 0 } } }],
    }));
    const store = new DocumentStore({ document: doc(), defaultActor: createOwnerActor("owner-1") });
    const hash = () => canonicalJson(snapshotView(store.getSnapshot()));
    const before = hash();
    const history = JSON.stringify(store.exportHistory());
    render(
      <MemoryRouter>
        <AiAssistDock
          document={snapshotView(store.getSnapshot())}
          selection={["frame-1"]}
          canEdit
          onCommand={(batch) => store.applyBatch(batch)}
          onClose={() => {}}
          loadRenderer={loadRenderer}
        />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByRole("textbox", { name: pl["ai.dock.brief"] }), { target: { value: "Poszerz" } });
    fireEvent.click(screen.getByRole("button", { name: /Zaproponuj|Propose|Uruchom|Run/ }));
    const pair = await screen.findByTestId("ai-render-pair");
    await waitFor(() => expect(screen.getAllByTestId("explore-preview-image")).toHaveLength(2));
    // Two wide pictures take turns in one place with the whole 388px; the scale is shared, so 400px shows as 194px.
    expect(Number(pair.getAttribute("data-scale"))).toBeCloseTo(0.485);
    const widths = [...pair.querySelectorAll("figure > div")].map((box) => (box as HTMLElement).style.width);
    expect(widths).toEqual(["194px", "388px"]);
    expect(screen.getByRole("button", { name: "Powiększ" })).toHaveAttribute("aria-haspopup", "dialog");
    // The proposal comes first, and the switch puts the other one in its place.
    const sides = () => [...pair.querySelectorAll<HTMLElement>("figure")].filter((figure) => !figure.hidden).map((figure) => figure.dataset.side);
    expect(sides()).toEqual(["after"]);
    fireEvent.click(within(pair).getByRole("button", { name: "Przed" }));
    expect(sides()).toEqual(["before"]);
    expect(within(pair).getByRole("button", { name: "Przed" })).toHaveAttribute("aria-pressed", "true");
    expect(within(pair).getByRole("button", { name: "Po" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("ai-layer-diff").textContent).toBe("Zmieniono: frame-1 (położenie i rozmiar)");

    fireEvent.click(screen.getByRole("button", { name: /Odrzuć|Reject/ }));
    await screen.findByTestId("ai-dock-info");
    expect(hash()).toBe(before);
    expect(JSON.stringify(store.exportHistory())).toBe(history);
  });
});
