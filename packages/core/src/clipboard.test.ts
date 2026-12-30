import { describe, it, expect, vi } from "vitest";
import {
  DocumentStore,
  resolveInstance,
  FORMAT_VERSION,
  PINNED_FONT_ID,
  parseId,
  toJson,
  validateStrict,
  serializeClipboard,
  serializeClipboardPayload,
  parseClipboardPayload,
  remapClipboardPayload,
  planClipboardPaste,
  copyNodeStyle,
  applyNodeStyle,
  buildCopyStyleOperations,
  serializeClipboardStyle,
  parseClipboardStyle,
  importSystemClipboard,
  isSvgText,
  validateClipboardSvg,
  planSystemClipboardPaste,
  buildClipboardAssetManifest,
  type AssetEntry,
  type AssetManifest,
  type Component,
  type ComponentSet,
  type Document,
  type Node,
  type Page,
  type Token,
} from "./index";

function makeNode(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? `rect-${idValue}`,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [1000, 1000],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
    ...(overrides.token_bindings !== undefined ? { token_bindings: overrides.token_bindings } : {}),
    ...(overrides.stack_order !== undefined ? { stack_order: overrides.stack_order } : {}),
  };
}

function makePage(idValue: string, nodes: Node[], orderedRootIds: string[]): Page {
  return {
    id: parseId(idValue),
    name: `page-${idValue}`,
    nodes,
    ordered_root_ids: orderedRootIds.map((value) => parseId(value)),
  };
}

function makeDocument(
  pages: Page[],
  options: { docId?: string; projectId?: string; title?: string; tokens?: Token[]; components?: Component[] } = {},
): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId(options.docId ?? "doc-1"),
      project_id: parseId(options.projectId ?? "proj-1"),
      title: options.title ?? "Test",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages,
      active_branch: null,
      revision: 1,
    },
    tokens: options.tokens ?? [],
    components: options.components ?? [],
  };
}

function idFactory(prefix = "new"): () => { value: string } {
  let next = 0;
  return () => {
    next += 1;
    return { value: `${prefix}-${next}` };
  };
}

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function makePng(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array([
    0, 0, 0, 13,
    0x49, 0x48, 0x44, 0x52,
    width >>> 24, (width >>> 16) & 0xff, (width >>> 8) & 0xff, width & 0xff,
    height >>> 24, (height >>> 16) & 0xff, (height >>> 8) & 0xff, height & 0xff,
    8, 6, 0, 0, 0,
  ]);
  return new Uint8Array([...PNG_SIGNATURE, ...ihdr, 0, 0, 0, 0]);
}

function assetEntry(sha256: string, width: number, height: number, bytes: number): AssetEntry {
  return {
    sha256,
    mime_type: "image/png",
    byte_size: bytes,
    dimensions: { width, height },
  };
}

function groupWithThreeChildren(): {
  document: Document;
  pageId: string;
  groupId: string;
} {
  const child1 = makeNode("child-1", {
    parent_id: parseId("group-1"),
    name: "Child 1",
    geometry: { x: 12, y: 24, width: 40, height: 20, rotation: 0 },
  });
  const child2 = makeNode("child-2", {
    parent_id: parseId("group-1"),
    name: "Child 2",
    kind: "ellipse",
    geometry: { x: 60, y: 24, width: 30, height: 30, rotation: 0 },
    paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
  });
  const child3 = makeNode("child-3", {
    parent_id: parseId("group-1"),
    name: "Child 3",
    kind: "text",
    geometry: { x: 12, y: 60, width: 120, height: 24, rotation: 0 },
    text: { characters: "Hello", font_size: 18, font_id: PINNED_FONT_ID },
  });
  const group = makeNode("group-1", {
    kind: "group",
    name: "Group 1",
    children: [parseId("child-1"), parseId("child-2"), parseId("child-3")],
    geometry: { x: 10, y: 10, width: 160, height: 80, rotation: 0 },
  });
  const document = makeDocument([
    makePage("page-1", [group, child1, child2, child3], ["group-1"]),
  ]);
  return { document, pageId: "page-1", groupId: "group-1" };
}

describe("ED01 structural clipboard", () => {
  it("a pasted boolean shape and mask refer to the pasted layers", () => {
    const surface = (value: object) => value as unknown as Node["surface"];
    const shape = { ...makeNode("shape", { kind: "frame", children: [parseId("left"), parseId("right")] }), surface: surface({ boolean: { op: "union", argument_ids: ["left", "right"] } }) } as Node;
    const left = { ...makeNode("left", { parent_id: parseId("shape") }), surface: surface({ mask: { kind: "alpha", mask_id: "right" } }) } as Node;
    const lone = { ...makeNode("lone"), surface: surface({ mask: { kind: "alpha", mask_id: "cut" } }) } as Node;
    const right = makeNode("right", { parent_id: parseId("shape") });
    const document = makeDocument([makePage("page-1", [shape, left, right, lone, makeNode("cut")], ["shape", "lone", "cut"])]);
    const planned = planClipboardPaste({ document, pageId: "page-1", payload: serializeClipboard(document, "page-1", ["shape", "lone"]), idFactory: idFactory() });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document });
    expect(store.applyBatch({ expected_revision: 1, operations: planned.operations })).toMatchObject({ ok: true });
    const copyOf = (id: string) => store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === planned.id_map[id])!;
    expect(copyOf("shape").surface?.boolean?.argument_ids).toEqual([planned.id_map.left, planned.id_map.right]);
    expect(copyOf("left").surface?.mask?.mask_id).toBe(planned.id_map.right);
    // The layer that cuts it was not copied, so it stays the one that does.
    expect(copyOf("lone").surface?.mask?.mask_id).toBe("cut");
  });

  it("plans several copies at once, each with its own ids and its own references", () => {
    const surface = (value: object) => value as unknown as Node["surface"];
    const shape = { ...makeNode("shape", { kind: "frame", children: [parseId("left"), parseId("right")] }), surface: surface({ boolean: { op: "union", argument_ids: ["left", "right"] } }) } as Node;
    const left = { ...makeNode("left", { parent_id: parseId("shape") }), surface: surface({ mask: { kind: "alpha", mask_id: "right" } }) } as Node;
    const right = makeNode("right", { parent_id: parseId("shape") });
    const document = makeDocument([makePage("page-1", [shape, left, right, makeNode("lone")], ["shape", "lone"])]);
    const planned = planClipboardPaste({ document, pageId: "page-1", payload: serializeClipboard(document, "page-1", ["shape", "lone"]), idFactory: idFactory(), copies: 3 });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document });
    expect(store.applyBatch({ expected_revision: 1, operations: planned.operations })).toMatchObject({ ok: true });
    const nodes = store.getDocument().manifest.pages[0]!.nodes;
    expect(new Set(nodes.map((node) => node.id.value)).size).toBe(4 * 4);
    // Copy by copy, the roots in the order they were copied.
    const roots = planned.root_ids.map((id) => nodes.find((node) => node.id.value === id.value)!);
    expect(roots.map((node) => node.name)).toEqual(["rect-shape", "rect-lone", "rect-shape", "rect-lone", "rect-shape", "rect-lone"]);
    for (const root of roots.filter((node) => node.name === "rect-shape")) {
      const own = root.children.map((child) => child.value);
      expect(root.surface?.boolean?.argument_ids).toEqual(own);
      expect(nodes.find((node) => node.id.value === own[0])!.surface?.mask?.mask_id).toBe(own[1]);
    }
  });

  it("copies a group with three children and pastes it with new ids and identical layout", () => {
    const { document, pageId, groupId } = groupWithThreeChildren();
    const store = new DocumentStore({ document });
    const payload = serializeClipboard(document, pageId, [groupId]);

    expect(payload.kind).toBe("layouthero.clipboard");
    expect(payload.format_version).toBe(1);
    expect(payload.source).toMatchObject({
      format_version: FORMAT_VERSION,
      document_id: "doc-1",
      page_id: "page-1",
    });
    expect(payload.subtrees).toHaveLength(1);
    expect(payload.subtrees[0]!.nodes.map((node) => node.name)).toEqual([
      "Group 1",
      "Child 1",
      "Child 2",
      "Child 3",
    ]);
    expect(payload.subtrees[0]!.nodes[0]!.children.map((id) => id.value)).toEqual([
      "child-1",
      "child-2",
      "child-3",
    ]);
    expect(payload.subtrees[0]!.nodes[0]!.parent_id).toBeNull();

    const planned = planClipboardPaste({
      document,
      pageId,
      payload,
      idFactory: idFactory(),
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(planned.operations).toHaveLength(4);
    expect(planned.operations.every((op) => op.kind === "CreateNode")).toBe(true);
    const createdIds = planned.root_ids.map((id) => id.value);
    expect(createdIds).toHaveLength(1);
    for (const oldId of ["group-1", "child-1", "child-2", "child-3"]) {
      expect(Object.values(planned.id_map)).not.toContain(oldId);
    }
    expect(Object.values(planned.id_map)).toHaveLength(4);

    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: planned.operations,
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    expect(store.getRevision()).toBe(2);

    const after = store.getDocument();
    const page = after.manifest.pages[0]!;
    const original = page.nodes.find((node) => node.id.value === "group-1")!;
    const pastedId = planned.root_ids[0]!.value;
    const pasted = page.nodes.find((node) => node.id.value === pastedId)!;
    expect(pasted.id.value).not.toBe(original.id.value);
    expect(pasted.name).toBe("Group 1");
    expect(pasted.geometry).toEqual(original.geometry);
    expect(pasted.children.map((id) => id.value)).toEqual(
      original.children.map((id) => planned.id_map[id.value]!),
    );
    expect(pasted.children).toHaveLength(3);
    expect(pasted.children.every((id) => !original.children.some((c) => c.value === id.value))).toBe(true);

    const treeShape = (nodes: Node[], id: string): unknown => {
      const node = nodes.find((item) => item.id.value === id)!;
      return {
        kind: node.kind,
        name: node.name,
        geometry: node.geometry,
        paint: node.paint,
        text: node.text ?? null,
        children: node.children.map((child) => treeShape(nodes, child.value)),
      };
    };
    expect(treeShape(page.nodes, pastedId)).toEqual(treeShape(page.nodes, "group-1"));
    expect(validateStrict(after).ok).toBe(true);

    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes).toHaveLength(4);
    expect(store.redo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes).toHaveLength(8);
  });

  it("serializes only used assets and keeps the JSON payload round-trippable for in-session fallback", () => {
    const imageNode = makeNode("image-1", {
      kind: "image",
      name: "Photo",
      asset_ref: "a".repeat(64),
      geometry: { x: 5, y: 6, width: 64, height: 32, rotation: 0 },
    });
    const document = makeDocument([makePage("page-1", [imageNode], ["image-1"])]);
    const manifest: AssetManifest = {
      assets: {
        ["a".repeat(64)]: assetEntry("a".repeat(64), 64, 32, 100),
        ["b".repeat(64)]: assetEntry("b".repeat(64), 10, 10, 20),
      },
    };
    const payload = serializeClipboard(document, "page-1", ["image-1"], { assets: manifest });
    expect(Object.keys(payload.assets)).toEqual(["a".repeat(64)]);
    expect(payload.tokens).toEqual([]);
    expect(payload.components).toEqual([]);

    const text = serializeClipboardPayload(payload);
    const parsed = parseClipboardPayload(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payload).toEqual(payload);
    expect(buildClipboardAssetManifest(payload.assets).assets).toEqual(payload.assets);

    expect(() => serializeClipboard(document, "page-1", ["image-1"])).toThrow(
      /Missing asset manifest entry/,
    );

    // Future versions and unrelated text are refused instead of being guessed.
    const future = parseClipboardPayload(
      JSON.stringify({ ...payload, format_version: 2 }),
    );
    expect(future.ok).toBe(false);
    if (!future.ok) expect(future.reason).toBe("unsupported-version");
    const plain = parseClipboardPayload("just some text");
    expect(plain.ok).toBe(false);
    if (!plain.ok) expect(plain.reason).toBe("not-structural");
  });

  it("remaps ids without mutating the source payload or document", () => {
    const { document, pageId, groupId } = groupWithThreeChildren();
    const payload = serializeClipboard(document, pageId, [groupId]);
    const before = JSON.stringify(payload);
    const original = toJson(document);
    const remapped = remapClipboardPayload(payload, { newId: idFactory("r") });
    expect(remapped.payload.subtrees[0]!.nodes.map((node) => node.id.value)).toEqual([
      "r-1",
      "r-2",
      "r-3",
      "r-4",
    ]);
    expect(remapped.payload.subtrees[0]!.root.id.value).toBe("r-1");
    expect(remapped.payload.subtrees[0]!.nodes[0]!.geometry).toEqual(
      payload.subtrees[0]!.nodes[0]!.geometry,
    );
    expect(JSON.stringify(payload)).toBe(before);
    expect(toJson(document)).toBe(original);
  });

  it("a pasted frame keeps reverse, stacking and stack_order", () => {
    const frame = makeNode("order-frame", {
      kind: "frame",
      name: "Order",
      layout: {
        kind: "row", gap: 8, padding: { top: 2, right: 2, bottom: 2, left: 2 },
        align: "start", reverse: true, stacking: "first_on_top",
      },
      stack_order: 3,
    });
    const document = makeDocument([makePage("page-1", [frame], ["order-frame"])]);
    const store = new DocumentStore({ document });
    const payload = serializeClipboard(document, "page-1", [parseId("order-frame")]);
    const planned = planClipboardPaste({ document, pageId: "page-1", payload, idFactory: idFactory() });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations }).ok).toBe(true);
    const pasted = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === planned.root_ids[0]!.value)!;
    expect(pasted.layout).toEqual(frame.layout);
    expect(pasted.stack_order).toBe(3);
    expect(validateStrict(store.getDocument()).ok).toBe(true);
  });

  it("a pasted frame keeps distribute, align_content and a negative gap", () => {
    const frame = makeNode("space-frame", {
      kind: "frame",
      name: "Space",
      layout: {
        kind: "wrap", gap: -8, row_gap: -4,
        padding: { top: 4, right: 4, bottom: 4, left: 4 },
        align: "start", distribute: "around", align_content: "center",
      },
    });
    const document = makeDocument([makePage("page-1", [frame], ["space-frame"])]);
    const store = new DocumentStore({ document });
    const payload = serializeClipboard(document, "page-1", [parseId("space-frame")]);
    const planned = planClipboardPaste({ document, pageId: "page-1", payload, idFactory: idFactory() });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations }).ok).toBe(true);
    const pasted = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === planned.root_ids[0]!.value)!;
    expect(pasted.layout).toEqual(frame.layout);
    expect(validateStrict(store.getDocument()).ok).toBe(true);
  });

});

describe("ED05 paste in place", () => {
  function twoFrameDocument(lockedTarget = false): {
    document: Document;
    sourceNodeId: string;
    pointNodeId: string;
  } {
    const pointInFrame = makeNode("point-in-frame", {
      parent_id: parseId("frame-a"),
      geometry: { x: 12, y: 24, width: 20, height: 20, rotation: 0 },
    });
    const frameA = makeNode("frame-a", {
      kind: "frame",
      name: "Frame A",
      children: [parseId("point-in-frame")],
      geometry: { x: 100, y: 50, width: 200, height: 150, rotation: 0 },
    });
    const frameB = makeNode("frame-b", {
      kind: "frame",
      name: "Frame B",
      locked: lockedTarget,
      geometry: { x: 300, y: 200, width: 200, height: 150, rotation: 0 },
    });
    const pointRoot = makeNode("point-12-24", {
      geometry: { x: 12, y: 24, width: 20, height: 20, rotation: 0 },
    });
    const document = makeDocument([
      makePage(
        "page-1",
        [frameA, pointInFrame, frameB, pointRoot],
        ["frame-a", "frame-b", "point-12-24"],
      ),
    ]);
    return { document, sourceNodeId: "point-in-frame", pointNodeId: "point-12-24" };
  }

  it("carries where a layer was drawn on the page, and refuses a broken place", () => {
    const { document, sourceNodeId } = twoFrameDocument();
    const place = {
      box: { x: 112, y: 74, width: 10, height: 10, rotation: 30 },
      parent: { x: 100, y: 50, width: 200, height: 200, rotation: 0 },
    };
    const payload = serializeClipboard(document, "page-1", [sourceNodeId], { pagePlaces: new Map([[sourceNodeId, place]]) });
    const text = serializeClipboardPayload(payload);
    const parsed = parseClipboardPayload(text);
    if (!parsed.ok) throw new Error(parsed.message);
    expect(parsed.payload.subtrees[0]!.page_place).toEqual(place);

    // Without the place the payload is as it was before the field existed.
    const plain = serializeClipboard(document, "page-1", [sourceNodeId]);
    expect("page_place" in plain.subtrees[0]!).toBe(false);
    expect(parseClipboardPayload(serializeClipboardPayload(plain)).ok).toBe(true);

    const broken: unknown[] = [null, 5, {}, { box: place.box }, { ...place, box: { ...place.box, x: "1" } }, { ...place, parent: { ...place.parent, y: 1e12 } }];
    for (const value of broken) {
      const raw = JSON.parse(text) as { subtrees: Array<Record<string, unknown>> };
      raw.subtrees[0]!.page_place = value;
      expect(parseClipboardPayload(JSON.stringify(raw)), JSON.stringify(value)).toMatchObject({ ok: false, reason: "invalid" });
    }
  });

  it("keeps local position 12,24 when pasting between frames at 25% and 200% zoom", () => {
    const { document, sourceNodeId, pointNodeId } = twoFrameDocument();
    // A child's coordinates are relative to its frame: the point is at 12,24 in frame A.
    const payload = serializeClipboard(document, "page-1", [sourceNodeId]);
    expect(payload.subtrees[0]!.frame_origin).toEqual({ x: 100, y: 50 });

    const placements: Array<{ x: number; y: number }> = [];
    for (const zoom of [0.25, 2]) {
      const store = new DocumentStore({ document });
      const planned = planClipboardPaste({
        document,
        pageId: "page-1",
        payload,
        parentId: "frame-b",
        mode: "in-place",
        zoom,
        idFactory: idFactory(`z${zoom}`),
      });
      expect(planned.ok).toBe(true);
      if (!planned.ok) continue;
      const applied = store.applyBatch({
        expected_revision: store.getRevision(),
        operations: planned.operations,
      });
      expect(applied.ok).toBe(true);
      if (!applied.ok) continue;
      const after = store.getDocument();
      const page = after.manifest.pages[0]!;
      const frameB = page.nodes.find((node) => node.id.value === "frame-b")!;
      const pasted = page.nodes.find((node) => node.id.value === planned.root_ids[0]!.value)!;
      expect(pasted.parent_id?.value).toBe("frame-b");
      expect(frameB.children.map((child) => child.value)).toContain(pasted.id.value);
      expect(pasted.geometry).toMatchObject({ x: 12, y: 24 });
      placements.push({ x: pasted.geometry.x, y: pasted.geometry.y });
      // Source node stays where it was.
      const original = page.nodes.find((node) => node.id.value === sourceNodeId)!;
      expect(original.geometry).toMatchObject({ x: 12, y: 24 });
    }
    expect(placements[0]).toEqual({ x: 12, y: 24 });
    expect(placements[1]).toEqual(placements[0]);

    // A root point at 12,24 also lands at local 12,24 in the target frame.
    const rootPayload = serializeClipboard(document, "page-1", [pointNodeId]);
    const plannedRoot = planClipboardPaste({
      document,
      pageId: "page-1",
      payload: rootPayload,
      parentId: "frame-b",
      mode: "in-place",
      zoom: 0.25,
      idFactory: idFactory("root"),
    });
    expect(plannedRoot.ok).toBe(true);
    if (!plannedRoot.ok) return;
    const create = plannedRoot.operations[0]!;
    expect(create.kind).toBe("CreateNode");
    if (create.kind === "CreateNode") {
      expect(create.node.geometry.x).toBe(12);
      expect(create.node.geometry.y).toBe(24);
    }
  });

  it("moves only the root of a pasted frame: its children keep their place inside it", () => {
    const { document } = twoFrameDocument();
    const payload = serializeClipboard(document, "page-1", ["frame-a"]);
    const place = (options: { mode: "default" | "in-place"; offset?: { x: number; y: number } }) => {
      const planned = planClipboardPaste({ document, pageId: "page-1", payload, parentId: "frame-b", idFactory: idFactory(options.mode), ...options });
      if (!planned.ok) throw new Error(planned.message);
      return planned.operations.flatMap((operation) => (operation.kind === "CreateNode" ? [[operation.node.geometry.x, operation.node.geometry.y]] : []));
    };
    expect(place({ mode: "in-place" })).toEqual([[100, 50], [12, 24]]);
    expect(place({ mode: "default", offset: { x: 10, y: 20 } })).toEqual([[110, 70], [12, 24]]);
  });

  it("requests a parent choice when the target frame is locked", () => {
    const { document, sourceNodeId } = twoFrameDocument(true);
    const payload = serializeClipboard(document, "page-1", [sourceNodeId]);
    const planned = planClipboardPaste({
      document,
      pageId: "page-1",
      payload,
      parentId: "frame-b",
      mode: "in-place",
      idFactory: idFactory(),
    });
    expect(planned.ok).toBe(false);
    if (planned.ok) return;
    expect(planned.code).toBe("LOCKED_TARGET");
    expect(planned.message).toMatch(/locked/i);
    expect(planned.parent_choices?.some((choice) => choice.id === null && choice.name === "Page")).toBe(true);

    // Locked ancestor of a nested target: only an unlocked ancestor above it is offered.
    const inner = makeNode("frame-inner", {
      kind: "frame",
      parent_id: parseId("frame-locked"),
      geometry: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    });
    const locked = makeNode("frame-locked", {
      kind: "frame",
      parent_id: parseId("frame-outer"),
      locked: true,
      children: [parseId("frame-inner")],
      geometry: { x: 300, y: 200, width: 200, height: 150, rotation: 0 },
    });
    const outer = makeNode("frame-outer", {
      kind: "frame",
      name: "Outer",
      children: [parseId("frame-locked")],
      geometry: { x: 250, y: 150, width: 300, height: 250, rotation: 0 },
    });
    const point = makeNode("point-1", {
      geometry: { x: 12, y: 24, width: 10, height: 10, rotation: 0 },
    });
    const nestedDoc = makeDocument([makePage("page-1", [outer, locked, inner, point], ["frame-outer", "point-1"])]);
    const nestedPayload = serializeClipboard(nestedDoc, "page-1", ["point-1"]);
    const nestedPlan = planClipboardPaste({
      document: nestedDoc,
      pageId: "page-1",
      payload: nestedPayload,
      parentId: "frame-inner",
      mode: "in-place",
      idFactory: idFactory("nested"),
    });
    expect(nestedPlan.ok).toBe(false);
    if (nestedPlan.ok) return;
    expect(nestedPlan.code).toBe("LOCKED_TARGET");
    const offeredIds = (nestedPlan.parent_choices ?? []).map((choice) => choice.id?.value ?? null);
    expect(offeredIds).toContain("frame-outer");
    expect(offeredIds).not.toContain("frame-inner");
    expect(offeredIds).not.toContain("frame-locked");
    expect(offeredIds).toContain(null);
  });
});

describe("ED03 system clipboard import", () => {
  it("imports PNG and SVG in order with validated dimensions", async () => {
    const png = makePng(64, 32);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24" viewBox="0 0 48 24"><rect width="48" height="24" fill="#333"/></svg>';
    const imported = await importSystemClipboard([
      { kind: "file", mime: "image/png", bytes: png, name: "shot.png" },
      { kind: "text", mime: "text/plain", text: svg },
    ]);
    expect(imported.rejected).toEqual([]);
    expect(imported.accepted.map((entry) => entry.kind)).toEqual(["bitmap", "svg"]);
    expect(imported.accepted[0]).toMatchObject({
      mime_type: "image/png",
      width: 64,
      height: 32,
      name: "shot.png",
    });
    expect(imported.accepted[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(imported.accepted[1]).toMatchObject({
      mime_type: "image/svg+xml",
      width: 48,
      height: 24,
    });
    expect(imported.accepted[1]!.bytes).toBeInstanceOf(Uint8Array);
    expect(new TextDecoder().decode(imported.accepted[1]!.bytes)).toContain("<svg");

    const document = makeDocument([makePage("page-1", [], [])]);
    const store = new DocumentStore({ document });
    const planned = planSystemClipboardPaste({
      document,
      pageId: "page-1",
      entries: imported.accepted,
      idFactory: idFactory("sys"),
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(planned.order).toEqual(["bitmap", "svg"]);
    expect(planned.operations).toHaveLength(2);
    expect(Object.keys(planned.assets)).toHaveLength(2);
    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: planned.operations,
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const after = store.getDocument();
    const nodes = after.manifest.pages[0]!.nodes;
    expect(nodes).toHaveLength(2);
    expect(nodes.map((node) => node.kind)).toEqual(["image", "image"]);
    expect(nodes.map((node) => [node.geometry.width, node.geometry.height])).toEqual([
      [64, 32],
      [48, 24],
    ]);
    expect(nodes.map((node) => node.asset_ref)).toEqual([
      imported.accepted[0]!.sha256,
      imported.accepted[1]!.sha256,
    ]);
    expect(validateStrict(after).ok).toBe(true);
  });

  it("imports external text as a text node without touching other entries", async () => {
    const imported = await importSystemClipboard([
      { kind: "text", mime: "text/plain", text: "Zażółć gęślą jaźń\n第二行" },
    ]);
    expect(imported.rejected).toEqual([]);
    expect(imported.accepted).toHaveLength(1);
    expect(imported.accepted[0]!.kind).toBe("text");
    const document = makeDocument([makePage("page-1", [], [])]);
    const planned = planSystemClipboardPaste({
      document,
      pageId: "page-1",
      entries: imported.accepted,
      idFactory: idFactory("text"),
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const op = planned.operations[0]!;
    expect(op.kind).toBe("CreateNode");
    if (op.kind === "CreateNode") {
      expect(op.node.kind).toBe("text");
      expect(op.node.text?.characters).toBe("Zażółć gęślą jaźń\n第二行");
    }
  });

  it("knows an SVG text by its drawing, also behind a declaration, a comment and a document type", async () => {
    const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="4"><rect width="8" height="4"/></svg>';
    for (const before of ["", "\ufeff", "<!-- Drawn by a program -->\n", '<?xml version="1.0"?>\n<!-- a > b -->\n', "<!--a--><!--b--> ", "<!DOCTYPE svg [<!-- it's ours ] > --><!ENTITY a 'b'>]>\n"]) {
      const { accepted, rejected } = await importSystemClipboard([{ kind: "text", mime: "text/plain", text: before + drawing }]);
      expect(rejected, before).toEqual([]);
      expect(accepted.map(({ kind, width, height }) => [kind, width, height]), before).toEqual([["svg", 8, 4]]);
    }
    for (const text of [`<!-- a page --><div>${drawing}</div>`, `Look: ${drawing}`, "<!-- only a comment -->", `<svgs>${drawing}`]) {
      const { accepted } = await importSystemClipboard([{ kind: "text", mime: "text/plain", text }]);
      expect(accepted.map(({ kind }) => kind), text).toEqual(["text"]);
    }
    const start = performance.now();
    expect(isSvgText("<!-- a -->".repeat(100_000))).toBe(false);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("rejects disallowed SVG without creating nodes or making network requests", async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error("network must not be used")));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    try {
      const scriptSvg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>';
      const externalSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><image href="https://evil.example/tracker.png" width="10" height="10"/></svg>';
      const badMarkup = '<html><body>not svg</body></html>';
      const imported = await importSystemClipboard([
        { kind: "text", mime: "text/plain", text: scriptSvg },
        { kind: "text", mime: "image/svg+xml", text: externalSvg },
        { kind: "file", mime: "image/svg+xml", bytes: new TextEncoder().encode(badMarkup) },
      ]);
      expect(imported.accepted).toEqual([]);
      expect(imported.rejected).toHaveLength(3);
      expect(imported.rejected.every((entry) => entry.kind === "svg")).toBe(true);
      expect(imported.rejected[0]!.reason).toMatch(/not allowed|script/i);
      expect(imported.rejected[1]!.reason).toMatch(/network/i);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(validateClipboardSvg(scriptSvg).ok).toBe(false);
      expect(validateClipboardSvg(externalSvg).ok).toBe(false);
      expect(validateClipboardSvg('<svg viewBox="0 0 10 20"><rect width="10" height="20"/></svg>')).toEqual({
        ok: true,
        svg: '<svg viewBox="0 0 10 20"><rect width="10" height="20"/></svg>',
        width: 10,
        height: 20,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("pastes a moving GIF with its own bytes and names it in animated_pictures", async () => {
    const bytes = (from: (string | number[])[]) => new Uint8Array(from.flatMap((part) => (typeof part === "string" ? [...part].map((sign) => sign.charCodeAt(0)) : part)));
    const gif = bytes(["GIF89a", [1, 0, 1, 0, 0, 0, 0], ...Array.from({ length: 2 }, () => [0x21, 0xf9, 0x04, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0]), [0x3b]] as never);
    const imported = await importSystemClipboard([{ kind: "file", mime: "image/gif", bytes: gif, name: "anim.gif" }]);
    expect(imported.rejected).toEqual([]);
    expect(imported.accepted).toHaveLength(1);
    expect(imported.accepted[0]).toMatchObject({ kind: "bitmap", mime_type: "image/gif", width: 1, height: 1 });
    const document = makeDocument([makePage("page-1", [], [])]);
    const planned = planSystemClipboardPaste({ document, pageId: "page-1", entries: imported.accepted, idFactory: idFactory("gif") });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(planned.operations).toContainEqual({ kind: "SetAnimatedPictures", add: [imported.accepted[0]!.sha256] });
    const store = new DocumentStore({ document });
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations }).ok).toBe(true);
    expect(store.getDocument().animated_pictures).toEqual([imported.accepted[0]!.sha256]);
  });

  it("rejects malformed bitmaps and unsupported types", async () => {
    const imported = await importSystemClipboard([
      { kind: "file", mime: "image/png", bytes: new Uint8Array([1, 2, 3]), name: "broken.png" },
      { kind: "file", mime: "application/pdf", bytes: new Uint8Array([1]), name: "doc.pdf" },
    ]);
    expect(imported.accepted).toEqual([]);
    expect(imported.rejected.map((entry) => entry.kind)).toEqual(["bitmap", "unsupported"]);
  });
});

describe("ED04 copy style", () => {
  const colorToken: Token = {
    id: parseId("tok-color"),
    name: "Color/Primary",
    kind: { kind: "color" },
    value: { r: 10, g: 20, b: 30, a: 255 },
    alias: null,
  };
  const typographyToken: Token = {
    id: parseId("tok-type"),
    name: "Type/Body",
    kind: { kind: "typography" },
    value: {
      font_family: "Inter",
      font_size: 20,
      line_height: 28,
      font_weight: 400,
    },
    alias: null,
  };

  function styleDocument(): { document: Document; sourceId: string; targetA: string; targetB: string; rectId: string } {
    const source = makeNode("text-source", {
      kind: "text",
      name: "Source",
      geometry: { x: 10, y: 20, width: 100, height: 30, rotation: 0 },
      paint: { kind: "solid", r: 200, g: 10, b: 10, a: 255 },
      layout: {
        kind: "column",
        gap: 4,
        padding: { top: 1, right: 1, bottom: 1, left: 1 },
        align: "start",
      },
      size_mode: ["fixed", "fixed"],
      min: [10, 10],
      max: [300, 300],
      text: { characters: "Source words", font_size: 28, font_id: "inter-bold-4.0" },
      token_bindings: { fill: parseId("tok-color"), typography: parseId("tok-type") },
    });
    const targetA = makeNode("text-a", {
      kind: "text",
      name: "Target A",
      geometry: { x: 110, y: 220, width: 140, height: 40, rotation: 15 },
      paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
      text: { characters: "Pierwszy napis", font_size: 12, font_id: PINNED_FONT_ID },
    });
    const targetB = makeNode("text-b", {
      kind: "text",
      name: "Target B",
      geometry: { x: 400, y: 500, width: 160, height: 44, rotation: 0 },
      paint: { kind: "none" },
      text: { characters: "Drugi napis", font_size: 12, font_id: PINNED_FONT_ID },
    });
    const rect = makeNode("rect-target", {
      kind: "rect",
      name: "Rect target",
      geometry: { x: 20, y: 30, width: 50, height: 60, rotation: 0 },
      paint: { kind: "none" },
    });
    const document = makeDocument(
      [makePage("page-1", [source, targetA, targetB, rect], ["text-source", "text-a", "text-b", "rect-target"])],
      { tokens: [colorToken, typographyToken] },
    );
    return { document, sourceId: "text-source", targetA: "text-a", targetB: "text-b", rectId: "rect-target" };
  }

  it("moves text style to two other text nodes without changing words or positions", () => {
    const { document, sourceId, targetA, targetB } = styleDocument();
    const store = new DocumentStore({ document });
    const sourceBefore = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === sourceId)!;
    const style = copyNodeStyle(sourceBefore);
    expect(style.source_kind).toBe("text");
    expect(style.fields.typography).toMatchObject({ font_size: 28, font_id: "inter-bold-4.0" });
    expect(JSON.stringify(style)).not.toContain("Source words");
    expect(JSON.stringify(style)).not.toContain("text-source");

    const planned = buildCopyStyleOperations(document, sourceId, [targetA, targetB]);
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(planned.operations).toHaveLength(2);
    expect(planned.applications.every((app) => app.skipped.length === 0)).toBe(true);
    expect(planned.applications[0]!.applied).toEqual(
      expect.arrayContaining(["paint", "text.font_size", "text.font_id", "token_bindings.fill", "token_bindings.typography"]),
    );

    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: planned.operations,
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const after = store.getDocument();
    const page = after.manifest.pages[0]!;
    const sourceAfter = page.nodes.find((n) => n.id.value === sourceId)!;
    expect(sourceAfter).toEqual(sourceBefore);
    for (const [id, words, geometry] of [
      [targetA, "Pierwszy napis", { x: 110, y: 220, width: 140, height: 40, rotation: 15 }],
      [targetB, "Drugi napis", { x: 400, y: 500, width: 160, height: 44, rotation: 0 }],
    ] as const) {
      const target = page.nodes.find((n) => n.id.value === id)!;
      expect(target.text?.characters).toBe(words);
      expect(target.geometry).toEqual(geometry);
      expect(target.name).toBe(id === targetA ? "Target A" : "Target B");
      expect(target.paint).toEqual(sourceBefore.paint);
      // Layout and sizes are not a part of the look (0.4.10).
      expect(target.layout).toEqual({ kind: "none" });
      expect(target.text?.font_size).toBe(28);
      expect(target.text?.font_id).toBe("inter-bold-4.0");
      expect(target.token_bindings).toEqual({
        fill: parseId("tok-color"),
        typography: parseId("tok-type"),
      });
    }
    expect(validateStrict(after).ok).toBe(true);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === targetA)!.text?.characters).toBe(
      "Pierwszy napis",
    );
  });

  it("skips incompatible target type and lists skipped fields; drops incompatible token bindings", () => {
    const { document, sourceId, rectId } = styleDocument();
    const source = document.manifest.pages[0]!.nodes.find((n) => n.id.value === sourceId)!;
    const rect = document.manifest.pages[0]!.nodes.find((n) => n.id.value === rectId)!;
    const style = copyNodeStyle(source);
    const application = applyNodeStyle(document, style, rect);
    expect(application.skipped).toEqual(
      expect.arrayContaining(["text.font_size", "text.font_id"]),
    );
    expect(application.patch.text).toBeUndefined();
    expect(application.patch.paint).toEqual(source.paint);
    expect(application.patch).not.toHaveProperty("layout");

    // Target document without the typography token: preserve the compatible fill binding and skip the other.
    const withoutTokens = makeDocument([makePage("page-1", [rect], ["rect-target"])]);
    const applicationWithoutTokens = applyNodeStyle(withoutTokens, style, rect);
    expect(applicationWithoutTokens.skipped).toEqual(
      expect.arrayContaining(["text.font_size", "text.font_id", "token_bindings.fill", "token_bindings.typography"]),
    );
    expect(applicationWithoutTokens.patch.token_bindings).toBeNull();

    // Wrong token kind is skipped rather than written.
    const wrongKindStyle = copyNodeStyle({
      ...source,
      kind: "text",
      text: source.text!,
      token_bindings: { typography: parseId("tok-color") },
    });
    const wrongKind = applyNodeStyle(document, wrongKindStyle, source);
    expect(wrongKind.skipped).toContain("token_bindings.typography");
    expect(wrongKind.patch.token_bindings).toBeNull();
  });

  it("round-trips the style clipboard JSON and refuses unrelated text", () => {
    const { document, sourceId } = styleDocument();
    const source = document.manifest.pages[0]!.nodes.find((n) => n.id.value === sourceId)!;
    const style = copyNodeStyle(source);
    expect(parseClipboardStyle(serializeClipboardStyle(style))).toEqual(style);
    expect(parseClipboardStyle("plain text")).toBeNull();
  });
});

describe("the values of a pasted instance", () => {
  const rect = (id: string, name: string, parent: string): Node => makeNode(id, { kind: "rect", name, parent_id: parseId(parent) });
  const frame = (id: string, children: string[]): Node => makeNode(id, { kind: "frame", name: "Root", children: children.map((child) => parseId(child)) });
  const brand: Token = { id: parseId("tok-brand"), name: "Brand", kind: { kind: "color" }, value: "#aa0000", alias: null };
  const dot: Component = {
    id: parseId("dot"),
    name: "Dot",
    root_node_id: parseId("dot-root"),
    nodes: [frame("dot-root", ["dot-glow"]), rect("dot-glow", "Glow", "dot-root")],
    overrides_whitelist: ["dot-glow.visible"],
  };
  const inner = makeNode("btn-inner", { kind: "instance", name: "Inner", parent_id: parseId("btn-root"), component_ref: parseId("dot") });
  const button: Component = {
    id: parseId("btn"),
    name: "Button",
    root_node_id: parseId("btn-root"),
    nodes: [frame("btn-root", ["btn-icon", "btn-label", "btn-inner"]), rect("btn-icon", "Icon", "btn-root"), rect("btn-label", "Label", "btn-root"), inner],
    overrides_whitelist: ["btn-icon.visible", "btn-label.visible", "token_bindings.fill"],
  };
  const values = {
    "btn-icon.visible": false,
    "btn-label.visible": false,
    "btn-inner/dot-glow.visible": false,
    "token_bindings.fill": { token_id: "tok-brand" },
  };
  const source = (): Document =>
    makeDocument(
      [makePage("a-page", [makeNode("buy", { kind: "instance", name: "Buy", component_ref: parseId("btn"), overrides: values })], ["buy"])],
      { docId: "doc-a", projectId: "proj-a", tokens: [brand], components: [button, dot] },
    );
  const emptyTarget = (components: Component[] = []): Document =>
    makeDocument([makePage("b-page", [], [])], { docId: "doc-b", projectId: "proj-b", components });

  /** Pastes the instance of `source()` and answers each name clash with `choice`. */
  function paste(target: Document, prefix: string, choice: "use-existing" | "keep-both" = "use-existing"): { document: Document; pasted: Node } {
    const payload = serializeClipboard(source(), "a-page", ["buy"]);
    const planned = planClipboardPaste({
      document: target,
      pageId: "b-page",
      payload,
      idFactory: idFactory(prefix),
      componentChoices: Object.fromEntries(payload.components.map((component) => [component.id.value, choice])),
    });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document: target });
    const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations });
    expect(applied.ok ? "" : applied.error.message).toBe("");
    const document = store.getDocument();
    return { document, pasted: document.manifest.pages[0]!.nodes.find((node) => node.id.value === planned.root_ids[0]!.value)! };
  }

  /** The values with every layer and variable written as its name, so that two projects can be compared. */
  function byName(document: Document, instance: Node): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(instance.overrides).map(([key, value]) => {
        let component = document.components.find((item) => item.id.value === instance.component_ref!.value);
        const segments = key.split("/");
        const names = segments.map((segment, index) => {
          const layer = component?.nodes.find((node) => segment === node.id.value || segment.startsWith(`${node.id.value}.`));
          if (!layer) return segment;
          if (index < segments.length - 1) component = document.components.find((item) => item.id.value === layer.component_ref?.value);
          return layer.name + segment.slice(layer.id.value.length);
        });
        const token = (value as { token_id?: string } | null)?.token_id;
        return [names.join("/"), token ? document.tokens.find((item) => item.id.value === token)?.name : value];
      }),
    );
  }
  const expected = { "Icon.visible": false, "Label.visible": false, "Inner/Glow.visible": false, "token_bindings.fill": "Brand" };
  const complaints = (document: Document, instance: Node) => resolveInstance(document, instance).diagnostics.map((item) => item.message);

  it("follow the layers that get new ids on a first paste into another project", () => {
    const { document, pasted } = paste(emptyTarget(), "first");
    expect(byName(document, pasted)).toEqual(expected);
    expect(complaints(document, pasted)).toEqual([]);
  });

  for (const choice of ["use-existing", "keep-both"] as const) {
    it(`follow them again on a second paste, answered with ${choice}`, () => {
      const once = paste(emptyTarget(), "first").document;
      const { document, pasted } = paste(once, "again", choice);
      expect(document.components).toHaveLength(choice === "use-existing" ? 2 : 4);
      expect(byName(document, pasted)).toEqual(expected);
      expect(complaints(document, pasted)).toEqual([]);
    });
  }

  it("keep their key when the component that is there has no such layer", () => {
    const own: Component = {
      id: parseId("own"),
      name: "Button",
      root_node_id: parseId("own-root"),
      nodes: [frame("own-root", ["own-label"]), rect("own-label", "Label", "own-root")],
      overrides_whitelist: ["own-label.visible"],
    };
    const { document, pasted } = paste(emptyTarget([own]), "own");
    expect(pasted.component_ref!.value).toBe("own");
    expect(pasted.overrides).toMatchObject({ "own-label.visible": false, "btn-icon.visible": false, "btn-inner/dot-glow.visible": false });
    expect(Object.keys(pasted.overrides)).toHaveLength(4);
    expect(document.components.find((component) => component.id.value === "own")).toEqual(own);
  });
});

describe("a component pasted into another project", () => {
  const layer = (id: string, parent: string, extra: Partial<Node> = {}): Node => makeNode(id, { kind: "rect", name: id, parent_id: parseId(parent), ...extra });
  const root = (id: string, children: string[]): Node => makeNode(id, { kind: "frame", name: "Root", children: children.map((child) => parseId(child)) });
  const component = (id: string, nodes: Node[], extra: Partial<Component> = {}): Component => ({
    id: parseId(id),
    name: id,
    root_node_id: nodes[0]!.id,
    nodes,
    overrides_whitelist: [],
    ...extra,
  });
  const dot = component("dot", [root("dot-root", ["dot-glow"]), layer("dot-glow", "dot-root")]);

  /** Copies an instance of the first component and pastes it into an empty project. */
  function paste(components: Component[], tokens: Token[] = []): Document {
    const source = makeDocument(
      [makePage("a-page", [makeNode("inst", { kind: "instance", component_ref: components[0]!.id })], ["inst"])],
      { docId: "doc-a", projectId: "proj-a", components, tokens },
    );
    const payload = serializeClipboard(source, "a-page", ["inst"]);
    const target = makeDocument([makePage("b-page", [], [])], { docId: "doc-b", projectId: "proj-b" });
    const planned = planClipboardPaste({ document: target, pageId: "b-page", payload, idFactory: idFactory("n") });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document: target });
    const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations });
    expect(applied.ok ? "" : applied.error.message).toBe("");
    return store.getDocument();
  }
  const named = (document: Document, name: string) => document.components.find((item) => item.name === name)!;
  const layerNamed = (item: Component, name: string) => item.nodes.find((node) => node.name === name)!.id.value;

  it("keeps the layers its properties write to", () => {
    const card = component("card", [root("card-root", ["card-badge"]), layer("card-badge", "card-root")], {
      properties: [{ name: "Badge", type: "boolean", default: true, target: "card-badge.visible" }],
    });
    const pasted = named(paste([card]), "card");
    expect(pasted.properties![0]!.target).toBe(`${layerNamed(pasted, "card-badge")}.visible`);
  });

  it("keeps its slot and brings the components the slot allows", () => {
    const card = component("card", [root("card-root", ["card-host"]), layer("card-host", "card-root", { kind: "frame" })], {
      slots: [{ name: "content", node_id: parseId("card-host"), allowed_kinds: ["instance"], allowed_components: [parseId("dot")] }],
    });
    const document = paste([card, dot]);
    const slot = named(document, "card").slots![0]!;
    expect(slot.node_id.value).toBe(layerNamed(named(document, "card"), "card-host"));
    expect(slot.allowed_components).toEqual([named(document, "dot").id]);
  });

  it("brings the variables that its variants name", () => {
    const token: Token = { id: parseId("tok-brand"), name: "Brand", kind: { kind: "color" }, value: "#aa0000", alias: null };
    const card = component("card", [root("card-root", [])], {
      overrides_whitelist: ["token_bindings.fill"],
      variant_axes: [{ name: "tone", values: ["plain", "brand"], default_value: "plain" }],
      variants: [
        { combination: { tone: "plain" }, properties: {} },
        { combination: { tone: "brand" }, properties: { "token_bindings.fill": { token_id: "tok-brand" } } },
      ],
    });
    const document = paste([card], [token]);
    expect(document.tokens.map((item) => item.name)).toEqual(["Brand"]);
    expect(named(document, "card").variants![1]!.properties["token_bindings.fill"]).toEqual({ token_id: document.tokens[0]!.id.value });
  });
});

describe("ED02 paste between documents", () => {
  const sha = "c".repeat(64);

  function sourceWithTwoImageLayers(): Document {
    const layerA = makeNode("layer-a", {
      kind: "image",
      name: "Photo A",
      asset_ref: sha,
      geometry: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
    });
    const layerB = makeNode("layer-b", {
      kind: "image",
      name: "Photo B",
      asset_ref: sha,
      geometry: { x: 100, y: 0, width: 40, height: 30, rotation: 0 },
    });
    return makeDocument([makePage("page-src", [layerA, layerB], ["layer-a", "layer-b"])], {
      docId: "doc-source",
      projectId: "proj-source",
      title: "Source",
    });
  }

  it("takes along the pictures of fills, strokes and components, and pastes without one that is not there", () => {
    const [fill, stroke, inside, gone] = ["1", "2", "3", "4"].map((digit) => digit.repeat(64)) as [string, string, string, string];
    const picture = (asset_ref: string) => ({ kind: "image" as const, asset_ref, status: "ok" as const });
    const layer = (id: string, asset_ref: string) => ({ id, visible: true, opacity: 1, blend: "normal" as const, paint: picture(asset_ref) });
    const card = makeNode("card");
    card.surface = {
      fills: [layer("f", fill), layer("g", gone)],
      strokes: [{ id: "s", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 }, paint: picture(stroke) }],
    };
    const use = makeNode("use", { kind: "instance", component_ref: { value: "badge" } });
    const source = makeDocument([makePage("page-src", [card, use], ["card", "use"])], { docId: "doc-source", projectId: "proj-source", title: "Source" });
    const root = makeNode("badge-root");
    root.surface = { fills: [layer("f", inside)] };
    source.components = [{ id: { value: "badge" }, name: "Badge", root_node_id: root.id, nodes: [root], overrides_whitelist: [] }];
    const assets = { [fill]: assetEntry(fill, 8, 8, 10), [stroke]: assetEntry(stroke, 8, 8, 10), [inside]: assetEntry(inside, 8, 8, 10) };

    const payload = serializeClipboard(source, "page-src", ["card", "use"], { assets: { assets } });
    expect(Object.keys(payload.assets).sort()).toEqual([fill, stroke, inside]);

    const paste = (targetAssetHashes: string[]) =>
      planClipboardPaste({
        document: makeDocument([makePage("page-dst", [], [])], { docId: "doc-target", projectId: "proj-target", title: "Target" }),
        pageId: "page-dst",
        payload,
        idFactory: idFactory("dst"),
        targetAssetHashes,
      });
    const planned = paste([]);
    expect(planned.ok && Object.keys(planned.assets).sort()).toEqual([fill, stroke, inside]);
    const known = paste([stroke]);
    expect(known.ok && Object.keys(known.assets).sort()).toEqual([fill, inside]);
  });

  it.each(["gap", "their-gap"])("pasting a layer again uses the token the paste before it made (the target has '%s')", (taken) => {
    const gap = (id: string, value: number): Token => ({ id: { value: id }, name: "gap", kind: { kind: "number" }, value, alias: null });
    const wide = makeNode("wide", { token_bindings: { width: { value: "gap" } } });
    const source = makeDocument([makePage("page-src", [wide], ["wide"])], { docId: "doc-source", projectId: "proj-source", title: "Source" });
    source.tokens = [gap("gap", 40)];
    const payload = serializeClipboard(source, "page-src", ["wide"]);
    const target = makeDocument([makePage("page-dst", [], [])], { docId: "doc-target", projectId: "proj-target", title: "Target" });
    target.tokens = [gap(taken, 99)];
    const store = new DocumentStore({ document: target });
    for (const turn of ["one", "two", "three"]) {
      const planned = planClipboardPaste({ document: store.getDocument(), pageId: "page-dst", payload, idFactory: idFactory(turn), targetAssetHashes: [] });
      expect(planned.ok && store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations })).toMatchObject({ ok: true });
    }
    const { tokens, manifest } = store.getDocument();
    expect(tokens.map(({ name, value }) => [name, value])).toEqual([["gap", 99], ["gap (copy)", 40]]);
    expect(manifest.pages[0]!.nodes.map((node) => node.token_bindings!.width)).toEqual(Array(3).fill(tokens[1]!.id));
  });

  it("moves only used assets and leaves the source document unchanged", () => {
    const sourceDoc = sourceWithTwoImageLayers();
    const assetManifest: AssetManifest = {
      assets: {
        [sha]: assetEntry(sha, 80, 60, 123),
        ["d".repeat(64)]: assetEntry("d".repeat(64), 5, 5, 9),
      },
    };
    const sourceBefore = toJson(sourceDoc);
    const payload = serializeClipboard(sourceDoc, "page-src", ["layer-a", "layer-b"], {
      assets: assetManifest,
    });
    expect(Object.keys(payload.assets)).toEqual([sha]);

    const targetDoc = makeDocument([makePage("page-dst", [], [])], {
      docId: "doc-target",
      projectId: "proj-target",
      title: "Target",
    });
    const planned = planClipboardPaste({
      document: targetDoc,
      pageId: "page-dst",
      payload,
      idFactory: idFactory("dst"),
      targetAssetHashes: [],
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(Object.keys(planned.assets)).toEqual([sha]);
    expect(planned.used_asset_hashes).toEqual([sha]);
    expect(planned.operations).toHaveLength(2);
    const store = new DocumentStore({ document: targetDoc });
    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: planned.operations,
    });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const targetAfter = store.getDocument();
    const pastedNodes = targetAfter.manifest.pages[0]!.nodes;
    expect(pastedNodes).toHaveLength(2);
    expect(pastedNodes.map((node) => node.asset_ref)).toEqual([sha, sha]);
    expect(pastedNodes.every((node) => node.id.value !== "layer-a" && node.id.value !== "layer-b")).toBe(true);
    expect(toJson(sourceDoc)).toBe(sourceBefore);
    expect(sourceDoc.manifest.pages[0]!.nodes).toHaveLength(2);
    expect(validateStrict(targetAfter).ok).toBe(true);

    // Pasting again when the target already has the asset adds no new asset file.
    const again = planClipboardPaste({
      document: targetAfter,
      pageId: "page-dst",
      payload,
      idFactory: idFactory("again"),
      targetAssetHashes: [sha],
    });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.assets).toEqual({});
    expect(again.operations).toHaveLength(2);
  });

  function componentDocument(component: Component, docId: string, instanceId: string): Document {
    const instance = makeNode(instanceId, {
      kind: "instance",
      name: "Card instance",
      component_ref: component.id,
      geometry: { x: 40, y: 40, width: 120, height: 60, rotation: 0 },
    });
    return makeDocument([makePage(`${docId}-page`, [instance], [instanceId])], {
      docId,
      projectId: `${docId}-proj`,
      components: [component],
    });
  }

  function makeComponent(idValue: string, name: string, labelColor: number): Component {
    const root = makeNode(`${idValue}-root`, {
      kind: "rect",
      name: name,
      paint: { kind: "solid", r: labelColor, g: 0, b: 0, a: 255 },
      geometry: { x: 0, y: 0, width: 120, height: 60, rotation: 0 },
    });
    return {
      id: parseId(idValue),
      name,
      root_node_id: parseId(`${idValue}-root`),
      nodes: [root],
      overrides_whitelist: [],
    };
  }

  it("shows a choice on component name collision and never replaces the foreign component", () => {
    const sourceComponent = makeComponent("comp-src", "Card", 1);
    const targetForeign = makeComponent("comp-foreign", "Card", 200);
    const sourceDoc = componentDocument(sourceComponent, "doc-src", "inst-src");
    const targetDoc = componentDocument(targetForeign, "doc-dst", "inst-dst");
    const payload = serializeClipboard(sourceDoc, "doc-src-page", ["inst-src"]);
    expect(payload.components.map((component) => component.id.value)).toEqual(["comp-src"]);

    const conflict = planClipboardPaste({
      document: targetDoc,
      pageId: "doc-dst-page",
      payload,
      idFactory: idFactory("conflict"),
    });
    expect(conflict.ok).toBe(false);
    if (conflict.ok) return;
    expect(conflict.code).toBe("COMPONENT_CONFLICT");
    expect(conflict.conflicts).toEqual([
      {
        component_id: "comp-src",
        name: "Card",
        reason: "name-collision",
        existing_id: "comp-foreign",
        existing_name: "Card",
      },
    ]);

    // Use existing foreign component: no replacement, instance points at it.
    const useExisting = planClipboardPaste({
      document: targetDoc,
      pageId: "doc-dst-page",
      payload,
      idFactory: idFactory("use"),
      componentChoices: { "comp-src": "use-existing" },
    });
    expect(useExisting.ok).toBe(true);
    if (!useExisting.ok) return;
    expect(useExisting.operations.some((op) => op.kind === "CreateComponent")).toBe(false);
    const storeUse = new DocumentStore({ document: targetDoc });
    expect(
      storeUse.applyBatch({ expected_revision: storeUse.getRevision(), operations: useExisting.operations }).ok,
    ).toBe(true);
    const afterUse = storeUse.getDocument();
    expect(afterUse.components).toHaveLength(1);
    expect(afterUse.components[0]).toEqual(targetForeign);
    const pastedUse = afterUse.manifest.pages[0]!.nodes.find(
      (node) => node.id.value === useExisting.root_ids[0]!.value,
    )!;
    expect(pastedUse.component_ref?.value).toBe("comp-foreign");

    // Keep both: add a renamed copy, keep foreign component intact.
    const keepBoth = planClipboardPaste({
      document: targetDoc,
      pageId: "doc-dst-page",
      payload,
      idFactory: idFactory("both"),
      componentChoices: { "comp-src": "keep-both" },
    });
    expect(keepBoth.ok).toBe(true);
    if (!keepBoth.ok) return;
    const createComponent = keepBoth.operations.find((op) => op.kind === "CreateComponent");
    expect(createComponent?.kind).toBe("CreateComponent");
    if (createComponent?.kind === "CreateComponent") {
      expect(createComponent.component.id.value).not.toBe("comp-foreign");
      expect(createComponent.component.name).toBe("Card (copy)");
      expect(createComponent.component.nodes[0]!.id.value).not.toBe("comp-src-root");
    }
    const storeBoth = new DocumentStore({ document: targetDoc });
    expect(
      storeBoth.applyBatch({ expected_revision: storeBoth.getRevision(), operations: keepBoth.operations }).ok,
    ).toBe(true);
    const afterBoth = storeBoth.getDocument();
    expect(afterBoth.components.find((c) => c.id.value === "comp-foreign")).toEqual(targetForeign);
    expect(afterBoth.components).toHaveLength(2);
    const pastedBoth = afterBoth.manifest.pages[0]!.nodes.find(
      (node) => node.id.value === keepBoth.root_ids[0]!.value,
    )!;
    expect(pastedBoth.component_ref?.value).not.toBe("comp-foreign");
    expect(validateStrict(afterBoth).ok).toBe(true);
  });

  it("a mask and a boolean shape inside a pasted component refer to its new layers", () => {
    const surface = (value: object) => value as unknown as Node["surface"];
    const source = makeComponent("comp-src", "Badge", 1);
    source.nodes[0]!.kind = "frame";
    source.nodes[0]!.children = [parseId("shape"), parseId("photo")];
    source.nodes.push(
      { ...makeNode("shape", { kind: "frame", name: "Shape", parent_id: parseId("comp-src-root"), children: [parseId("left"), parseId("right")] }), surface: surface({ boolean: { op: "union", argument_ids: ["left", "right"] } }) } as Node,
      makeNode("left", { name: "Left", parent_id: parseId("shape") }),
      makeNode("right", { name: "Right", parent_id: parseId("shape") }),
      { ...makeNode("photo", { name: "Photo", parent_id: parseId("comp-src-root") }), surface: surface({ mask: { kind: "alpha", mask_id: "shape" } }) } as Node,
    );
    const payload = serializeClipboard(componentDocument(source, "doc-src", "inst-src"), "doc-src-page", ["inst-src"]);
    const target = componentDocument(makeComponent("comp-foreign", "Card", 200), "doc-dst", "inst-dst");
    const planned = planClipboardPaste({ document: target, pageId: "doc-dst-page", payload, idFactory: idFactory("mask") });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document: target });
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations })).toMatchObject({ ok: true });
    const pasted = store.getDocument().components.find((component) => component.name === "Badge")!;
    const layer = (name: string) => pasted.nodes.find((node) => node.name === name)!;
    expect(layer("Shape").surface?.boolean?.argument_ids).toEqual([layer("Left").id.value, layer("Right").id.value]);
    expect(layer("Photo").surface?.mask?.mask_id).toBe(layer("Shape").id.value);
    expect(validateStrict(store.getDocument()).ok).toBe(true);
  });

  it("copies referenced tokens when pasting into a document without them", () => {
    const token: Token = {
      id: parseId("tok-fill"),
      name: "Brand/Fill",
      kind: { kind: "color" },
      value: { r: 1, g: 2, b: 3, a: 255 },
      alias: null,
    };
    const node = makeNode("token-node", {
      paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 },
      token_bindings: { fill: parseId("tok-fill") },
    });
    const sourceDoc = makeDocument([makePage("page-src", [node], ["token-node"])], {
      docId: "doc-token-src",
      tokens: [token],
    });
    const payload = serializeClipboard(sourceDoc, "page-src", ["token-node"]);
    expect(payload.tokens.map((item) => item.id.value)).toEqual(["tok-fill"]);
    const targetDoc = makeDocument([makePage("page-dst", [], [])], { docId: "doc-token-dst" });
    const planned = planClipboardPaste({
      document: targetDoc,
      pageId: "page-dst",
      payload,
      idFactory: idFactory("tok"),
    });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(planned.operations.some((op) => op.kind === "CreateToken")).toBe(true);
    const store = new DocumentStore({ document: targetDoc });
    const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations });
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const after = store.getDocument();
    expect(after.tokens).toHaveLength(1);
    const pasted = after.manifest.pages[0]!.nodes.find((item) => item.id.value === planned.root_ids[0]!.value)!;
    expect(pasted.token_bindings?.fill?.value).toBe("tok-fill");
    expect(validateStrict(after).ok).toBe(true);
  });

  it("keeps the slots of a pasted component: the layer that holds them and what they allow", () => {
    const item = makeComponent("comp-item", "Item", 9);
    const card = makeComponent("comp-card", "Card", 1);
    const host = makeNode("comp-card-host", { kind: "frame", parent_id: parseId("comp-card-root") });
    card.nodes = [{ ...card.nodes[0]!, kind: "frame", children: [parseId("comp-card-host")] }, host];
    card.slots = [{ name: "content", node_id: parseId("comp-card-host"), allowed_kinds: ["instance"], allowed_components: [parseId("comp-item")] }];
    const sourceDoc = componentDocument(card, "doc-src", "inst-src");
    sourceDoc.components = [card, item];
    // The target already has a component under the id of the allowed one, so it gets a new id.
    const taken = makeComponent("comp-item", "Other", 3);
    const targetDoc = makeDocument([makePage("page-dst", [], [])], { docId: "doc-dst", components: [taken] });
    const payload = serializeClipboard(sourceDoc, "doc-src-page", ["inst-src"]);
    const planned = planClipboardPaste({ document: targetDoc, pageId: "page-dst", payload, idFactory: idFactory("slot"), componentChoices: { "comp-item": "keep-both" } });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const store = new DocumentStore({ document: targetDoc });
    const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations });
    expect(applied.ok ? "" : applied.error.message).toBe("");
    const pasted = store.getDocument().components.find((component) => component.name === "Card")!;
    const allowed = store.getDocument().components.find((component) => component.name === "Item (copy)")!;
    expect(pasted.nodes.map((node) => node.id.value)).toContain(pasted.slots![0]!.node_id.value);
    expect(pasted.slots![0]!.node_id.value).not.toBe("comp-card-host");
    expect(pasted.slots![0]!.allowed_components!.map((id) => id.value)).toEqual([allowed.id.value]);
    expect(validateStrict(store.getDocument()).ok).toBe(true);
  });

  it("takes what is in the slots of an instance along, and lets a layer copied alone fall to a slot that is there", () => {
    const card = makeComponent("comp-card", "Card", 1);
    const head = makeNode("comp-card-head", { kind: "frame", parent_id: parseId("comp-card-root") });
    const foot = makeNode("comp-card-foot", { kind: "frame", parent_id: parseId("comp-card-root") });
    card.nodes = [{ ...card.nodes[0]!, kind: "frame", children: [head.id, foot.id] }, head, foot];
    card.slots = [
      { id: "head", name: "Head", node_id: head.id, allowed_kinds: ["rect"] },
      { id: "foot", name: "Foot", node_id: foot.id, allowed_kinds: ["rect"], preferred: [parseId("comp-gone")] },
    ];
    const sourceDoc = componentDocument(card, "doc-src", "inst-src");
    const nodes = sourceDoc.manifest.pages[0]!.nodes;
    nodes.find((node) => node.id.value === "inst-src")!.children = [parseId("held")];
    nodes.push({ ...makeNode("held", { kind: "rect", parent_id: parseId("inst-src") }), slot: "foot" });
    const paste = (ids: string[], target: Document, parent?: string) => {
      const pageId = target.manifest.pages[0]!.id.value;
      const planned = planClipboardPaste({
        document: target,
        pageId,
        payload: serializeClipboard(sourceDoc, "doc-src-page", ids),
        idFactory: idFactory(`p${target.manifest.pages[0]!.nodes.length}`),
        ...(parent === undefined ? {} : { parentId: parent }),
      });
      if (!planned.ok) throw new Error(planned.message);
      const store = new DocumentStore({ document: target });
      const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations });
      expect(applied.ok ? "" : applied.error.message).toBe("");
      const after = store.getDocument();
      expect(validateStrict(after).ok).toBe(true);
      return { document: after, layer: after.manifest.pages[0]!.nodes.find((node) => node.id.value === planned.root_ids[0]!.value)! };
    };
    const other = makeDocument([makePage("page-dst", [], [])], { docId: "doc-dst" });
    const whole = paste(["inst-src"], other);
    const inside = whole.document.manifest.pages[0]!.nodes.find((node) => node.id.value === whole.layer.children[0]!.value)!;
    expect(inside.slot).toBe("foot");
    expect(whole.document.components[0]!.slots![1]!.preferred).toBeUndefined();
    expect(paste(["held"], whole.document).layer.slot).toBeUndefined();
    expect(paste(["held"], whole.document, whole.layer.id.value).layer.slot).toBe("foot");
  });

  it("keeps pasted content in its slot when the component that is already here has the slots in another order", () => {
    const card = makeComponent("comp-card", "Card", 1);
    const head = makeNode("comp-card-head", { kind: "frame", parent_id: parseId("comp-card-root") });
    const foot = makeNode("comp-card-foot", { kind: "frame", parent_id: parseId("comp-card-root") });
    card.nodes = [{ ...card.nodes[0]!, kind: "frame", children: [head.id, foot.id] }, head, foot];
    card.slots = [
      { id: "head", name: "Head", node_id: head.id, allowed_kinds: ["rect"] },
      { id: "foot", name: "Foot", node_id: foot.id, allowed_kinds: ["rect"] },
    ];
    const sourceDoc = componentDocument(card, "doc-src", "inst-src");
    const nodes = sourceDoc.manifest.pages[0]!.nodes;
    nodes.find((node) => node.id.value === "inst-src")!.children = [parseId("held")];
    nodes.push(makeNode("held", { kind: "rect", parent_id: parseId("inst-src") }));
    const target = componentDocument({ ...structuredClone(card), slots: [...card.slots].reverse() }, "doc-dst", "inst-dst");
    const planned = planClipboardPaste({
      document: target,
      pageId: target.manifest.pages[0]!.id.value,
      payload: serializeClipboard(sourceDoc, "doc-src-page", ["inst-src"]),
      idFactory: idFactory("q"),
      componentChoices: { "comp-card": "use-existing" },
    });
    if (!planned.ok) throw new Error(planned.message);
    const store = new DocumentStore({ document: target });
    const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations });
    expect(applied.ok ? "" : applied.error.message).toBe("");
    const layers = store.getDocument().manifest.pages[0]!.nodes;
    const pasted = layers.find((node) => node.id.value === planned.root_ids[0]!.value)!;
    expect(layers.find((node) => node.id.value === pasted.children[0]!.value)!.slot).toBe("head");
  });

  function variants(): Document {
    const member = (id: string, labelColor: number): Component => {
      const base = makeComponent(id, id, labelColor);
      const badge = makeNode(`${id}-badge`, { kind: "rect", name: "Badge", parent_id: parseId(`${id}-root`) });
      return { ...base, nodes: [{ ...base.nodes[0]!, kind: "frame", children: [badge.id] }, badge], overrides_whitelist: [`${id}-badge.visible`] };
    };
    const small = member("small", 1);
    const large = member("large", 2);
    large.nodes[1] = { ...large.nodes[1]!, name: "Mark" };
    const document = componentDocument(small, "doc-sets", "one");
    document.components = [small, large];
    document.component_sets = [
      { id: parseId("buttons"), name: "Button", axes: [{ name: "Size", values: ["Small", "Large"] }], members: [{ component_id: small.id, values: ["Small"] }, { component_id: large.id, values: ["Large"] }] },
    ];
    // Hidden on the large one, then back to small: the value waits.
    document.manifest.pages[0]!.nodes[0]!.overrides = { "large-badge.visible": false };
    return document;
  }

  it("brings the whole set of a pasted instance, with the values that wait for another variant", () => {
    const sourceDoc = variants();
    const payload = serializeClipboard(sourceDoc, "doc-sets-page", ["one"]);
    expect(payload.components.map((component) => component.id.value).sort()).toEqual(["large", "small"]);
    const taken = makeComponent("large", "Other", 3);
    const targetDoc = makeDocument([makePage("page-dst", [], [])], { docId: "doc-dst", components: [taken] });
    const planned = planClipboardPaste({ document: targetDoc, pageId: "page-dst", payload, idFactory: idFactory("set"), componentChoices: { large: "keep-both" } });
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    const store = new DocumentStore({ document: targetDoc });
    const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: planned.operations });
    expect(applied.ok ? "" : applied.error.message).toBe("");
    const after = store.getDocument();
    const set = after.component_sets![0]!;
    expect(set.name).toBe("Button");
    const large = after.components.find((component) => component.id.value === set.members[1]!.component_id.value)!;
    expect(large.id.value).not.toBe("large");
    const pasted = after.manifest.pages[0]!.nodes.find((node) => node.id.value === planned.root_ids[0]!.value)!;
    expect(pasted.overrides).toEqual({ [`${large.nodes[1]!.id.value}.visible`]: false });
    expect(validateStrict(after).ok).toBe(true);

    // A second paste finds the set there and makes no other.
    const again = planClipboardPaste({ document: after, pageId: "page-dst", payload, idFactory: idFactory("again"), componentChoices: { small: "use-existing", large: "use-existing" } });
    expect(again.ok && again.operations.some((op) => op.kind === "CreateComponentSet")).toBe(false);
  });

  it("moves a value that waits to the layer of the variant that is there", () => {
    const target = new DocumentStore({ document: makeDocument([makePage("page-dst", [], [])], { docId: "doc-dst" }) });
    const paste = (prefix: string) => {
      const planned = planClipboardPaste({
        document: target.getDocument(),
        pageId: "page-dst",
        payload: serializeClipboard(variants(), "doc-sets-page", ["one"]),
        idFactory: idFactory(prefix),
        componentChoices: { small: "use-existing", large: "use-existing" },
      });
      if (!planned.ok) throw new Error(planned.message);
      const applied = target.applyBatch({ expected_revision: target.getRevision(), operations: planned.operations });
      expect(applied.ok ? "" : applied.error.message).toBe("");
      return target.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === planned.root_ids[0]!.value)!;
    };
    paste("first");
    const pasted = paste("again");
    const large = target.getDocument().components.find((component) => component.id.value === "large")!;
    expect(large.nodes[1]!.id.value).not.toBe("large-badge");
    expect(pasted.overrides).toEqual({ [`${large.nodes[1]!.id.value}.visible`]: false });
  });

  /** `variants()` with a third variant "medium", which the instance uses. */
  function grown(): Document {
    const document = variants();
    const medium = makeComponent("medium", "medium", 3);
    const set = document.component_sets![0]!;
    document.components.push(medium);
    set.axes[0]!.values.push("Medium");
    set.members.push({ component_id: medium.id, values: ["Medium"] });
    document.manifest.pages[0]!.nodes[0]!.component_ref = medium.id;
    document.manifest.pages[0]!.nodes[0]!.overrides = {};
    return document;
  }

  /** A project that has the first two variants from an earlier paste, changed by `change`. */
  function pastedTwice(change: (store: DocumentStore, set: ComponentSet) => void = () => {}) {
    const target = new DocumentStore({ document: makeDocument([makePage("page-dst", [], [])], { docId: "doc-dst" }) });
    const paste = (source: Document, prefix: string) => {
      const payload = serializeClipboard(source, "doc-sets-page", ["one"]);
      const planned = planClipboardPaste({
        document: target.getDocument(),
        pageId: "page-dst",
        payload,
        idFactory: idFactory(prefix),
        componentChoices: { small: "use-existing", large: "use-existing" },
      });
      if (!planned.ok) throw new Error(planned.message);
      const applied = target.applyBatch({ expected_revision: target.getRevision(), operations: planned.operations });
      expect(applied.ok ? "" : applied.error.message).toBe("");
      return planned;
    };
    paste(variants(), "first");
    change(target, target.getDocument().component_sets![0]!);
    const second = paste(grown(), "second");
    return { document: target.getDocument(), second };
  }

  it("adds a new variant to the set that is here", () => {
    const { document, second } = pastedTwice();
    expect(document.component_sets).toHaveLength(1);
    expect(document.component_sets![0]!.members.map((member) => member.values[0])).toEqual(["Small", "Large", "Medium"]);
    expect(document.component_sets![0]!.axes[0]!.values).toEqual(["Small", "Large", "Medium"]);
    expect(second.variants_outside_set).toBeUndefined();
    expect(validateStrict(document).ok).toBe(true);
  });

  it("keeps a new variant outside when its values are taken here, and says so", () => {
    const { document, second } = pastedTwice((store, set) => {
      const added = store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [
          { kind: "CreateComponent", component: makeComponent("own", "own", 4) },
          {
            kind: "UpdateComponentSet",
            id: set.id,
            patch: { axes: [{ name: "Size", values: ["Small", "Large", "Medium"] }], members: [...set.members, { component_id: parseId("own"), values: ["Medium"] }] },
          },
        ],
      });
      expect(added.ok ? "" : added.error.message).toBe("");
    });
    const medium = document.components.find((component) => component.name === "medium")!;
    expect(second.variants_outside_set).toEqual([{ component_id: medium.id.value, name: "medium", set_name: "Button" }]);
    expect(document.component_sets![0]!.members.map((member) => member.component_id.value)).not.toContain(medium.id.value);
  });

  it("keeps a new variant outside when the axes of the set here have other names", () => {
    const { second } = pastedTwice((store, set) => {
      const renamed = store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "UpdateComponentSet", id: set.id, patch: { axes: [{ name: "Width", values: ["Small", "Large"] }] } }],
      });
      expect(renamed.ok ? "" : renamed.error.message).toBe("");
    });
    expect(second.variants_outside_set!.map((item) => item.name)).toEqual(["medium"]);
  });

  it("copies only the variant in use when the set is larger than a copy holds, and says which set", () => {
    const sourceDoc = variants();
    const large = sourceDoc.components[1]!;
    large.nodes = [large.nodes[0]!, ...Array.from({ length: 5001 }, (_, index) => makeNode(`big-${index}`, { parent_id: parseId("large-root") }))];
    large.nodes[0] = { ...large.nodes[0]!, children: large.nodes.slice(1).map((node) => node.id) };
    large.overrides_whitelist = ["big-0.visible"];
    sourceDoc.manifest.pages[0]!.nodes[0]!.overrides = { "big-0.visible": false };
    const payload = serializeClipboard(sourceDoc, "doc-sets-page", ["one"]);
    expect(payload.components.map((component) => component.id.value)).toEqual(["small"]);
    expect(payload.component_sets).toBeUndefined();
    expect(payload.sets_left_out).toEqual(["Button"]);
    expect(payload.subtrees[0]!.nodes[0]!.overrides).toEqual({});
  });
});

describe("tokens of a collection go to another project with their collection", () => {
  const brand = { id: parseId("brand"), name: "Brand", description: "Ours" };
  const unused = { id: parseId("unused"), name: "Unused" };
  const ink = (): Token => ({
    id: parseId("ink"), name: "ink", kind: { kind: "color" }, value: "#102030", alias: null, collection: parseId("brand"),
  });
  const source = (): Document => ({
    ...makeDocument(
      [makePage("page-a", [makeNode("a", { token_bindings: { fill: parseId("ink") } })], ["a"])],
      { docId: "doc-a", projectId: "proj-a", tokens: [ink()] },
    ),
    token_collections: [brand, unused],
  });
  const target = (collections: Document["token_collections"] = [], tokens: Token[] = []): Document => ({
    ...makeDocument([makePage("page-b", [], [])], { docId: "doc-b", projectId: "proj-b", tokens }),
    ...(collections.length > 0 ? { token_collections: collections } : {}),
  });
  const paste = (into: Document, text = serializeClipboardPayload(serializeClipboard(source(), "page-a", ["a"]))) => {
    const parsed = parseClipboardPayload(text);
    if (!parsed.ok) throw new Error(parsed.message);
    const plan = planClipboardPaste({ document: into, pageId: "page-b", payload: parsed.payload, idFactory: idFactory() });
    if (!plan.ok) throw new Error(plan.message);
    const store = new DocumentStore({ document: into });
    const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations });
    if (!applied.ok) throw new Error(applied.error.message);
    return store.getDocument();
  };

  it("makes the collection that is not there, and only the one a pasted token is in", () => {
    const pasted = paste(target());
    expect(pasted.token_collections).toEqual([brand]);
    expect(pasted.tokens.map((token) => [token.name, token.collection?.value])).toEqual([["ink", "brand"]]);
  });

  it("joins the collection of the same name that is there", () => {
    const own = { id: parseId("theirs"), name: "Brand" };
    const pasted = paste(target([own]));
    expect(pasted.token_collections).toEqual([own]);
    expect(pasted.tokens[0]!.collection?.value).toBe("theirs");
  });

  it("makes no collection for a token the project already has", () => {
    const { collection: _collection, ...loose } = ink();
    const pasted = paste(target([], [loose]));
    expect(pasted.token_collections).toBeUndefined();
    expect(pasted.tokens).toHaveLength(1);
  });

  it("takes a token in without a collection when an older copy does not carry it", () => {
    const payload = serializeClipboard(source(), "page-a", ["a"]);
    delete payload.token_collections;
    const pasted = paste(target(), serializeClipboardPayload(payload));
    expect(pasted.tokens[0]!.collection).toBeUndefined();
  });

  it("refuses a copy whose list of collections is not one", () => {
    const payload = { ...serializeClipboard(source(), "page-a", ["a"]), token_collections: [{ name: "no id" }] };
    expect(parseClipboardPayload(JSON.stringify(payload)).ok).toBe(false);
  });
});

describe("half a character from the clipboard", () => {
  // The native engine does not read a string with one half of a surrogate pair, so none may reach the document.
  it("becomes the replacement character in copied layers, names and keys", () => {
    const text = makeNode("t", { kind: "text", name: "a\ud800", text: { characters: "x\udc00y 🙂", font_size: 16, font_id: PINNED_FONT_ID }, overrides: { "k\ud800": true } });
    const document = {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t", created_at: "0", updated_at: "0", active_branch: null, revision: 1,
        pages: [makePage("page-1", [text], ["t"])],
      },
      tokens: [], components: [],
    } as Document;
    const parsed = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(document, "page-1", ["t"])));
    if (!parsed.ok) throw new Error(parsed.message);
    const root = parsed.payload.subtrees[0]!.nodes[0]!;
    expect([root.name, root.text && "characters" in root.text ? root.text.characters : null, Object.keys(root.overrides)]).toEqual(["a\ufffd", "x\ufffdy 🙂", ["k\ufffd"]]);
  });

  it("becomes the replacement character in text and file names from other programs", async () => {
    const imported = await importSystemClipboard([{ kind: "text", mime: "text/plain", text: "cut \ud83d off 🙂" }]);
    expect(imported.accepted[0]).toMatchObject({ text: "cut \ufffd off 🙂" });
  });
});
