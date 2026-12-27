// 0.3.6 "change once": an edit that carries its component along is saved with everything it did. The journal
// of a project is played again at every save, so an entry with only the person's own part refuses the save.
import { act, renderHook } from "@testing-library/react";
import { createFollowingStore, parseId, type Document, type Node } from "@layouthero/core";
import { expect, it } from "vitest";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { createCheckpointRepository, createProjectSession } from "../storage/index.ts";
import { useEditorSession } from "./useEditorSession.ts";

const node = (id: string, kind: Node["kind"], parent: string | null, children: string[] = [], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map((child) => parseId(child)),
  visible: true, locked: false, geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 20, g: 40, b: 200, a: 255 },
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

/** A card component and its source, which stands by itself on the page or inside a frame. */
function cardDocument(inside: boolean): Document {
  const at = "2026-12-27T10:00:00.000Z";
  return {
    manifest: {
      format_version: 1, document_id: parseId("doc-s"), project_id: parseId("proj-s"), title: "S", created_at: at, updated_at: at, active_branch: null, revision: 1,
      pages: [{
        id: parseId("page-1"), name: "P", ordered_root_ids: [parseId(inside ? "stage" : "src-tpl-root")],
        nodes: [
          ...(inside ? [node("stage", "frame", null, ["src-tpl-root"])] : []),
          node("src-tpl-root", "frame", inside ? "stage" : null, ["src-tpl-dot"], { name: "tpl-root" }),
          node("src-tpl-dot", "rect", "src-tpl-root", [], { name: "tpl-dot" }),
        ],
      }],
    },
    tokens: [],
    components: [{ id: parseId("card"), name: "card", root_node_id: parseId("tpl-root"), nodes: [node("tpl-root", "frame", null, ["tpl-dot"]), node("tpl-dot", "rect", "tpl-root")], overrides_whitelist: [] }],
  };
}

it.each([["on the page", false], ["inside a frame", true]])("saves a change of a source %s together with the component that follows, and its undo", async (_, inside) => {
  const repo = createCheckpointRepository({ dbName: `following-${inside}`, tabId: "tab", indexedDB: new MockIndexedDbEnvironment().factory, broadcastChannelFactory: createMockBroadcastChannelBus() });
  const created = await repo.createProject({ projectId: "proj-s", documentId: "doc-s", title: "S" });
  if (!created.ok) throw new Error("create failed");
  const store = createFollowingStore({ document: cardDocument(inside) });
  const session = createProjectSession({ repository: repo, projectId: "proj-s", initialProject: created.value, autosaveDebounceMs: null, autosaveMaxWaitMs: null });
  session.markDirty(store.getDocument(), store.exportHistory());
  expect(await session.save()).toMatchObject({ ok: true });

  const { result } = renderHook(() => useEditorSession(store, session, () => {}));
  const width = (document: Document) => document.components[0]!.nodes.find((item) => item.id.value === "tpl-dot")!.geometry.width;
  act(() => {
    expect(result.current.apply({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateNode", id: parseId("src-tpl-dot"), patch: { geometry: { x: 0, y: 0, width: 24, height: 40, rotation: 0 } } }],
    }).ok).toBe(true);
  });
  expect(width(store.getDocument())).toBe(24);
  expect(await session.save()).toMatchObject({ ok: true });
  const stored = await repo.open("proj-s");
  expect(stored.ok && width(stored.value.document)).toBe(24);

  act(() => result.current.undo());
  expect(width(store.getDocument())).toBe(40);
  expect(await session.save()).toMatchObject({ ok: true });
});
