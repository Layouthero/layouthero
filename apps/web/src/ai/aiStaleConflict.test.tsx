// M3-05.03: edit the header by hand before approving. The old write stays blocked, the conflict is
// shown per value, and comparing again yields a new proposal that still needs approval.
import * as React from "react";
import { pl } from "../i18n/pl.ts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, snapshotView, type Document, type Node, type Operation } from "@layouthero/core";
import { staleOverlaps } from "@layouthero/proposal";
import { AiAssistDock } from "./AiAssistDock.tsx";
import { AiStaleConflict } from "./AiStaleConflict.tsx";
import { installFakeAi, resetFakeAi } from "./aiTest.fixture.ts";

const header: Node = {
  id: parseId("header"), kind: "frame", name: "Header", parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
};
const doc = (): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{ id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("header")], nodes: [header] }],
  },
  tokens: [],
  components: [],
});

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  resetFakeAi();
});

function Harness({ store }: { store: DocumentStore }) {
  const [current, setCurrent] = React.useState(() => snapshotView(store.getSnapshot()));
  const refresh = () => setCurrent(snapshotView(store.getSnapshot()));
  return (
    <MemoryRouter>
      <button
        type="button"
        onClick={() => {
          store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateNode", id: parseId("header"), patch: { name: "Manual" } }] });
          refresh();
        }}
      >
        manual edit
      </button>
      <AiAssistDock
        document={current}
        selection={["header"]}
        canEdit
        onCommand={(batch) => {
          const result = store.applyBatch(batch);
          refresh();
          return result;
        }}
        onClose={() => {}}
      />
    </MemoryRouter>
  );
}

describe("stale proposal", () => {
  it("blocks the old write, shows the conflict and compares again without applying", async () => {
    installFakeAi(() => ({ proposal_id: "p", summary: "s", operations: [{ kind: "UpdateNode", id: parseId("header"), patch: { name: "From AI" } }] }));
    const store = new DocumentStore({ document: doc(), defaultActor: createOwnerActor("owner-1") });
    render(<Harness store={store} />);
    const name = () => store.getDocument().manifest.pages[0]!.nodes[0]!.name;
    fireEvent.change(screen.getByRole("textbox", { name: pl["ai.dock.brief"] }), { target: { value: "Zmień nagłówek" } });
    fireEvent.click(screen.getByRole("button", { name: /Zaproponuj|Propose|Uruchom|Run/ }));
    await screen.findByTestId("ai-dock-proposal");
    fireEvent.click(screen.getByRole("button", { name: "manual edit" }));

    const apply = () => screen.getByRole("button", { name: /^(Zastosuj|Apply)/ }) as HTMLButtonElement;
    expect(apply().disabled).toBe(true);
    const overlap = screen.getByTestId("ai-stale-overlap");
    expect(overlap.getAttribute("data-field")).toBe("name");
    expect(overlap.textContent).toContain("Header");
    expect(overlap.textContent).toContain("Manual");
    expect(overlap.textContent).toContain("From AI");

    fireEvent.click(screen.getByRole("button", { name: /Porównaj z bieżącym|Compare with the current/ }));
    await waitFor(() => expect(screen.queryByTestId("ai-dock-stale")).toBeNull());
    expect(name()).toBe("Manual");
    expect(store.getRevision()).toBe(2);
    expect(apply().disabled).toBe(false);
    fireEvent.click(apply());
    expect(name()).toBe("From AI");
    expect(store.getRevision()).toBe(3);
  });

  it("reports no overlap when the edit touched another value", () => {
    const current = doc();
    current.manifest.pages[0]!.nodes[0]!.visible = false;
    expect(staleOverlaps(doc(), current, [{ kind: "UpdateNode", id: parseId("header"), patch: { name: "x" } }])).toEqual([]);
  });
});

describe("what a stale proposal and the later edits both touch, in words", () => {
  const color = (r: number, g: number, b: number) => ({ kind: "solid" as const, r, g, b, a: 255 });
  const range = parseId("range-1");
  const edited = (change: (node: Node) => void): Document => {
    const document = structuredClone(doc());
    document.manifest.breakpoints = [{ id: range, name: "Phone", min_width: 0, max_width: 599 }];
    change(document.manifest.pages[0]!.nodes[0]!);
    return document;
  };
  const lines = (base: Document, current: Document, operations: Operation[]) => {
    render(<AiStaleConflict base={base} current={current} operations={operations} onCompare={() => {}} />);
    return screen.getAllByTestId("ai-stale-overlap").map((line) => line.textContent);
  };
  const base = edited((node) => void (node.paint = color(240, 240, 240)));

  it("says a color by its code, with a sample", () => {
    expect(lines(base, edited((node) => void (node.paint = color(0, 0, 0))), [{ kind: "SetStyle", id: parseId("header"), paint: color(255, 0, 0) }])).toEqual([
      "Header, wypełnienie: przy propozycji #F0F0F0 · teraz #000000 · propozycja #FF0000",
    ]);
    expect(screen.getAllByTestId("change-swatch")).toHaveLength(3);
  });

  it("says once that a layer was deleted, however many of its values the proposal writes", () => {
    const current = edited(() => {});
    current.manifest.pages[0]!.nodes = [];
    current.manifest.pages[0]!.ordered_root_ids = [];
    expect(lines(base, current, [{ kind: "SetStyle", id: parseId("header"), paint: color(1, 2, 3) }, { kind: "UpdateNode", id: parseId("header"), patch: { name: "New", opacity: 0.5 } }])).toEqual(["Header: usunięto po powstaniu propozycji"]);
  });

  it("says that the proposal deletes what was changed", () => {
    expect(lines(base, edited((node) => void (node.name = "Mine")), [{ kind: "DeleteNode", id: parseId("header") }])).toEqual(["Header: zmienione przez Ciebie, usuwane przez propozycję"]);
  });

  it("names a value without a short form, and one of a width range, never as it is stored", () => {
    const current = edited((node) => {
      node.paint = color(240, 240, 240);
      node.asset_ref = "a".repeat(64);
      node.size_rel = { width: 50 };
      node.width_overrides = [{ range_ids: [range], set: { stack_order: 3 } }];
    });
    const said = lines(base, current, [
      { kind: "UpdateNode", id: parseId("header"), patch: { asset_ref: "b".repeat(64) } },
      { kind: "SetLayoutItem", id: parseId("header"), set: { size_rel: { width: 20 } } },
      { kind: "SetWidthOverride", id: parseId("header"), range_ids: [range], set: { stack_order: 1 } },
    ]);
    expect(said.slice(0, 2)).toEqual(["Header: obraz", "Header: rozmiar w procentach"]);
    expect(said[2]).toContain("kolejność nakładania");
    expect(said[2]).toContain("Phone");
    expect(said.join()).not.toMatch(/[{}_]|range-1|aaaa|bbbb/);
  });
});
