// One press of a key held is one step of undo and one row of the history.
import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { DocumentStore } from "@layouthero/core";
import { instantiateStarterKit } from "../kits/starterKits.ts";
import { useEditorSession } from "./useEditorSession.ts";

const session = { getState: () => null, getNamedPoints: () => [], subscribe: () => () => undefined, markDirty: () => undefined, save: async () => undefined } as never;

describe("the rest of a held key", () => {
  it("joins the row and the undo step of its press, and undo goes back to before it", () => {
    const store = new DocumentStore({ document: instantiateStarterKit("kit-saas", "held") });
    const node = () => store.getDocument().manifest.pages[0]!.nodes[0]!;
    const move = (x: number, more: { join_step?: number } = {}) => ({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateNode" as const, id: node().id, patch: { geometry: { ...node().geometry, x } } }],
      ...more,
    });
    const { result } = renderHook(() => useEditorSession(store, session, () => undefined));
    const start = store.getRevision();
    const was = node().geometry.x;
    const rows = result.current.history.length;

    act(() => void result.current.apply(move(was + 1)));
    act(() => void result.current.apply(move(was + 5, { join_step: start })));
    expect(result.current.history).toHaveLength(rows + 1);
    expect(result.current.history.at(-1)!.revision).toBe(store.getRevision());
    expect(result.current.restorable).toEqual([start]);

    act(() => result.current.undo());
    expect(node().geometry.x).toBe(was);
    expect(result.current.canUndo).toBe(false);
  });
});
