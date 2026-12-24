// M3-05.03: edit the header by hand before approving. The old write stays blocked, the conflict is
// shown per value, and comparing again yields a new proposal that still needs approval.
import * as React from "react";
import { pl } from "../i18n/pl.ts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, snapshotView, type Document, type Node } from "@layouthero/core";
import { staleOverlaps } from "@layouthero/proposal";
import { AiAssistDock } from "./AiAssistDock.tsx";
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
    expect(overlap.textContent).toContain('"Header"');
    expect(overlap.textContent).toContain('"Manual"');
    expect(overlap.textContent).toContain('"From AI"');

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
