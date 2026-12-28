import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  PINNED_FONT_ID,
  toJson,
  type Document,
  type Node,
  type Page,
} from "@layouthero/core";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { updateNodeCommand } from "./nodeCommand.ts";
import { duplicateSelectionCommand, inferDuplicateOffset, rememberDuplicate } from "./duplicate.ts";
import { planRename, renameLayersCommand, renderRenamePattern } from "./rename.ts";
import { findReplaceCommand, planFindReplace, replaceMatches } from "./findReplace.ts";
import {
  deepHitStack,
  deepestSelectableHit,
  enterGroupHit,
  exitSelectionToParent,
  nextDeepHit,
} from "./deepSelect.ts";
import { minimapModel } from "./minimap.ts";
import { boundsForPage, marqueeSelectable } from "./selection.ts";
import { snapMoveRect, snapPoint, snapResizeRect } from "./snap.ts";
import {
  MAX_CAMERA_COORDINATE,
  centerCameraOn,
  clampCamera,
  fitBounds,
  isCameraClamped,
  panBy,
  screenToWorld,
  worldToScreen,
} from "./camera.ts";
import type { SceneBox } from "./types.ts";

function makeNode(id: string, parent: string | null, children: string[], extra: Partial<Node> = {}): Node {
  return {
    id: { value: id },
    kind: extra.kind ?? "rect",
    name: extra.name ?? id,
    parent_id: parent ? { value: parent } : null,
    children: children.map((child) => ({ value: child })),
    visible: extra.visible ?? true,
    locked: extra.locked ?? false,
    geometry: extra.geometry ?? { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
    layout: { kind: "none" },
    size_mode: extra.size_mode ?? ["fixed", "fixed"],
    min: [0, 0],
    max: [1_000_000_000, 1_000_000_000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...(extra.text !== undefined ? { text: extra.text } : {}),
    ...(extra.placement ? { placement: extra.placement } : {}),
  };
}

function makePage(id: string, name: string, nodes: Node[], roots?: string[]): Page {
  return {
    id: { value: id },
    name,
    nodes,
    ordered_root_ids: (roots ?? nodes.filter((node) => node.parent_id === null).map((node) => node.id.value)).map(
      (value) => ({ value }),
    ),
  };
}

function makeDocument(pages: Page[], revision = 1): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: { value: "doc-editing" },
      project_id: { value: "proj-editing" },
      title: "Editing tests",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages,
      active_branch: null,
      revision,
    },
    tokens: [],
    components: [],
  };
}

function sceneFromPage(page: Page): SceneBox[] {
  return page.nodes.map((node) => ({
    id: node.id.value,
    kind: node.kind,
    x: node.geometry.x,
    y: node.geometry.y,
    width: node.geometry.width,
    height: node.geometry.height,
    painted: node.visible,
  }));
}

function textNode(id: string, characters: string, extra: Partial<Node> = {}): Node {
  return makeNode(id, null, [], {
    ...extra,
    kind: "text",
    name: extra.name ?? id,
    text: {
      characters,
      font_size: extra.text?.font_size ?? 16,
      font_id: PINNED_FONT_ID,
      ...(extra.text ?? {}),
    },
  });
}

describe("ED06 smart duplicate", () => {
  it("repeats the remembered offset: X=10 -> 34, 58, 82 and keeps undo history", () => {
    const page = makePage("page-1", "Page", [
      makeNode("item", null, [], { name: "Item", geometry: { x: 10, y: 20, width: 30, height: 20, rotation: 0 } }),
    ]);
    const store = new DocumentStore({ document: makeDocument([page]) });
    const pageId = page.id.value;
    let selection = ["item"];
    let memory = null as ReturnType<typeof rememberDuplicate> | null;
    const xs: number[] = [];
    for (let step = 0; step < 3; step += 1) {
      const built = duplicateSelectionCommand({
        document: store.getDocument(),
        pageId,
        selection,
        memory,
      });
      expect(built.ok).toBe(true);
      if (!built.ok) return;
      expect(built.batch.operations).toHaveLength(1);
      const applied = applyCanvasCommand(store, built.batch);
      expect(applied.ok).toBe(true);
      if (!applied.ok) return;
      expect(applied.value.revision).toBe(2 + step);
      const created = store
        .getDocument()
        .manifest.pages[0]!.nodes.find((node) => node.id.value === built.newIds[0])!;
      xs.push(created.geometry.x);
      expect(created.geometry.y).toBe(20);
      expect(created.id.value).not.toBe("item");
      selection = built.newIds;
      memory = rememberDuplicate(built.newIds, applied.value.revision, built.offset);
    }
    expect(xs).toEqual([34, 58, 82]);
    const all = store.getDocument().manifest.pages[0]!.nodes;
    expect(all).toHaveLength(4);
    expect(new Set(all.map((node) => node.id.value)).size).toBe(4);
    // One undo removes only the last duplicate and restores the previous state.
    expect(store.undo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.map((node) => node.geometry.x)).toEqual([10, 34, 58]);
  });

  it("clears the remembered vector when the selection changes or the object changes", () => {
    const memory = rememberDuplicate(["copy"], 8, { x: 48, y: 12 });
    expect(inferDuplicateOffset({ memory, selection: ["copy"], revision: 8 })).toEqual({ x: 48, y: 12 });
    expect(inferDuplicateOffset({ memory, selection: ["other"], revision: 8 })).toEqual({ x: 24, y: 0 });
    expect(inferDuplicateOffset({ memory, selection: ["copy"], revision: 9 })).toEqual({ x: 24, y: 0 });

    const page = makePage("page-1", "Page", [
      makeNode("item", null, [], { name: "Item", geometry: { x: 10, y: 0, width: 30, height: 20, rotation: 0 } }),
    ]);
    const store = new DocumentStore({ document: makeDocument([page]) });
    const pageId = page.id.value;
    const seededMemory = rememberDuplicate(["item"], store.getRevision(), { x: 48, y: 12 });
    const first = duplicateSelectionCommand({
      document: store.getDocument(),
      pageId,
      selection: ["item"],
      memory: seededMemory,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.offset).toEqual({ x: 48, y: 12 });
    const appliedFirst = applyCanvasCommand(store, first.batch);
    expect(appliedFirst.ok).toBe(true);
    const copyId = first.newIds[0]!;
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === copyId)?.geometry.x).toBe(58);
    const memoryAfterCopy = rememberDuplicate([copyId], appliedFirst.ok ? appliedFirst.value.revision : 0, first.offset);

    // Changing the object bumps the revision and cancels the 48,12 vector.
    const renamed = updateNodeCommand({
      document: store.getDocument(),
      pageId,
      id: copyId,
      patch: { name: "Changed" },
    });
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(applyCanvasCommand(store, renamed.batch).ok).toBe(true);
    const second = duplicateSelectionCommand({
      document: store.getDocument(),
      pageId,
      selection: [copyId],
      memory: memoryAfterCopy,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.offset).toEqual({ x: 24, y: 0 });
    const appliedSecond = applyCanvasCommand(store, second.batch);
    expect(appliedSecond.ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === second.newIds[0])?.geometry.x,
    ).toBe(82);
  });

  it("duplicates a subtree with fresh stable IDs and identical relative layout", () => {
    const page = makePage("page-1", "Page", [
      makeNode("group", null, ["child-a", "child-b"], {
        kind: "group",
        name: "Group",
        geometry: { x: 5, y: 6, width: 50, height: 40, rotation: 0 },
      }),
      makeNode("child-a", "group", [], { geometry: { x: 1, y: 2, width: 10, height: 10, rotation: 0 } }),
      makeNode("child-b", "group", [], { geometry: { x: 20, y: 25, width: 12, height: 8, rotation: 0 } }),
    ]);
    const store = new DocumentStore({ document: makeDocument([page]) });
    const built = duplicateSelectionCommand({
      document: store.getDocument(),
      pageId: "page-1",
      selection: ["group"],
      memory: null,
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.batch.operations).toHaveLength(3);
    expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
    const nodes = store.getDocument().manifest.pages[0]!.nodes;
    const copyId = built.newIds[0]!;
    const copy = nodes.find((node) => node.id.value === copyId)!;
    expect(copy.name).toBe("Group");
    expect(copy.geometry).toMatchObject({ x: 29, y: 6 });
    expect(copy.children).toHaveLength(2);
    expect(copy.children.map((child) => child.value)).not.toContain("child-a");
    const copiedChildren = copy.children.map((child) => nodes.find((node) => node.id.value === child.value)!);
    // P1-B-08: what is in the copy keeps its place in it.
    expect(copiedChildren.map((node) => node.geometry.x)).toEqual([1, 20]);
    expect(copiedChildren.map((node) => node.geometry.y)).toEqual([2, 25]);
    expect(copiedChildren.every((node) => node.parent_id?.value === copyId)).toBe(true);
  });

  it("moves the pins of a pinned layer, so its copy is not hidden under it, and undoes in one step", () => {
    const page = makePage("page-1", "Page", [
      makeNode("frame", null, ["pin", "bar"], { kind: "frame", geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 } }),
      makeNode("pin", "frame", [], {
        geometry: { x: 170, y: 40, width: 20, height: 20, rotation: 0 },
        placement: { x: { kind: "end", offset: 10 }, y: { kind: "center", offset: 0 } },
      }),
      makeNode("bar", "frame", [], {
        geometry: { x: 10, y: 80, width: 180, height: 10, rotation: 0 },
        size_mode: ["fill", "fixed"],
        placement: { x: { kind: "stretch", start: 10, end: 10 }, y: { kind: "start", offset: 80 } },
      }),
    ]);
    const store = new DocumentStore({ document: makeDocument([page]) });
    const built = duplicateSelectionCommand({ document: store.getDocument(), pageId: "page-1", selection: ["pin", "bar"], memory: null, offset: { x: -30, y: 6 } });
    if (!built.ok) throw new Error(built.message);
    expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
    const nodes = () => store.getDocument().manifest.pages[0]!.nodes;
    const placementOf = (id: string) => nodes().find((node) => node.id.value === id)?.placement;
    expect(placementOf(built.newIds[0]!)).toEqual({ x: { kind: "end", offset: 40 }, y: { kind: "center", offset: 6 } });
    expect(placementOf(built.newIds[1]!)).toEqual({ x: { kind: "stretch", start: -20, end: 40 }, y: { kind: "start", offset: 86 } });
    expect(placementOf("pin")).toEqual({ x: { kind: "end", offset: 10 }, y: { kind: "center", offset: 0 } });
    expect(store.undo().ok).toBe(true);
    expect(nodes()).toHaveLength(3);
  });
});

describe("ED07 batch rename", () => {
  function threeLayers() {
    const nodes = ["A", "B", "C"].map((name) =>
      makeNode(name.toLowerCase(), null, [], {
        name,
        geometry: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
      }),
    );
    return makePage("page-1", "Page", nodes);
  }

  it("names three layers Card-08..Card-10 in tree order and undoes in one step", () => {
    const page = threeLayers();
    const store = new DocumentStore({ document: makeDocument([page]) });
    // Selection order is intentionally different from tree order.
    const command = renameLayersCommand({
      document: store.getDocument(),
      pageId: "page-1",
      scope: "selection",
      selection: ["c", "a", "b"],
      options: { pattern: "Card-{n}", startIndex: 8, padding: 2 },
    });
    expect(command.ok).toBe(true);
    if (!command.ok) return;
    expect(command.batch.operations).toHaveLength(3);
    const applied = applyCanvasCommand(store, command.batch);
    expect(applied.ok).toBe(true);
    expect(applied.ok && applied.value.revision).toBe(2);
    expect(store.getDocument().manifest.pages[0]!.nodes.map((node) => node.name)).toEqual([
      "Card-08",
      "Card-09",
      "Card-10",
    ]);
    const undone = store.undo({ expected_revision: store.getRevision() });
    expect(undone.ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.map((node) => node.name)).toEqual(["A", "B", "C"]);
    expect(renderRenamePattern("{name}-{n}", 7, 3, "Row")).toBe("Row-007");
  });

  it("keeps every old name on empty result, invalid pattern or cancel-like no-op", () => {
    const page = threeLayers();
    page.nodes[1]!.locked = true;
    const store = new DocumentStore({ document: makeDocument([page]) });
    const revision = store.getRevision();
    const names = () => store.getDocument().manifest.pages[0]!.nodes.map((node) => node.name);

    const empty = renameLayersCommand({
      document: store.getDocument(),
      pageId: "page-1",
      scope: "selection",
      selection: [],
      options: { pattern: "Card-{n}", startIndex: 8, padding: 2 },
    });
    expect(empty.ok).toBe(false);
    expect(names()).toEqual(["A", "B", "C"]);

    const invalid = planRename({
      document: store.getDocument(),
      pageId: "page-1",
      scope: "page",
      options: { pattern: "No placeholder", startIndex: 1, padding: 2 },
    });
    expect(invalid.ok).toBe(false);

    const unchanged = renameLayersCommand({
      document: store.getDocument(),
      pageId: "page-1",
      scope: "page",
      options: { pattern: "{name}", startIndex: 1, padding: 2 },
    });
    expect(unchanged.ok).toBe(false);
    expect(names()).toEqual(["A", "B", "C"]);

    // Locked layer stays blocked and keeps its name while others rename.
    const partial = renameLayersCommand({
      document: store.getDocument(),
      pageId: "page-1",
      scope: "page",
      options: { pattern: "Card-{n}", startIndex: 8, padding: 2 },
    });
    expect(partial.ok).toBe(true);
    if (!partial.ok) return;
    expect(partial.blockedCount).toBe(1);
    expect(partial.changedCount).toBe(2);
    expect(partial.entries.find((entry) => entry.id === "b")?.blockedReason).toBe("locked");
    expect(store.getRevision()).toBe(revision);
    expect(names()).toEqual(["A", "B", "C"]);
  });
});

describe("ED08 find and replace", () => {
  function fourTextNodes() {
    return makePage(
      "page-1",
      "Page",
      [
        textNode("t1", "Hello world", { name: "One", text: { characters: "Hello world", font_size: 20, font_id: PINNED_FONT_ID, font_weight: 700 } }),
        textNode("t2", "Hello there", { name: "Two" }),
        textNode("t3", "Say Hello", { name: "Three" }),
        textNode("t4", "Hello locked", { name: "Four", locked: true }),
      ],
      ["t1", "t2", "t3", "t4"],
    );
  }

  it("changes three of four hits, reports the locked blocker and preserves text formatting", () => {
    const page = fourTextNodes();
    const store = new DocumentStore({ document: makeDocument([page]) });
    const plan = planFindReplace({
      document: store.getDocument(),
      pageId: "page-1",
      query: "Hello",
      replacement: "Cześć",
      scope: "page",
      fields: ["text"],
    });
    expect(plan.totalOccurrences).toBe(4);
    expect(plan.replaceableOccurrences).toBe(3);
    expect(plan.blockedOccurrences).toBe(1);
    expect(plan.matches).toHaveLength(3);
    expect(plan.blocked[0]).toMatchObject({ nodeId: "t4", reason: "locked", occurrences: 1 });

    const built = findReplaceCommand({
      document: store.getDocument(),
      pageId: "page-1",
      query: "Hello",
      replacement: "Cześć",
      scope: "page",
      fields: ["text"],
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.replacedCount).toBe(3);
    expect(built.batch.operations).toHaveLength(3);
    expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
    const nodes = store.getDocument().manifest.pages[0]!.nodes;
    expect(nodes.find((node) => node.id.value === "t1")?.text).toEqual({
      characters: "Cześć world",
      font_size: 20,
      font_id: PINNED_FONT_ID,
      font_weight: 700,
    });
    expect(nodes.find((node) => node.id.value === "t2")?.text?.characters).toBe("Cześć there");
    expect(nodes.find((node) => node.id.value === "t3")?.text?.characters).toBe("Say Cześć");
    expect(nodes.find((node) => node.id.value === "t4")?.text?.characters).toBe("Hello locked");
    expect(nodes.find((node) => node.id.value === "t1")?.name).toBe("One");
    // One undo reverts all three replacements.
    expect(store.undo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "t1")?.text?.characters).toBe(
      "Hello world",
    );
  });

  it("finds and replaces a private-use symbol like any other letter", () => {
    const symbol = String.fromCodePoint(0xe123);
    const page = makePage("page-1", "Page", [textNode("s1", `Home ${symbol}`), textNode("s2", symbol)], ["s1", "s2"]);
    const store = new DocumentStore({ document: makeDocument([page]) });
    const plan = planFindReplace({ document: store.getDocument(), pageId: "page-1", query: symbol, replacement: "*", scope: "page", fields: ["text"] });
    expect(plan.totalOccurrences).toBe(2);
    const built = findReplaceCommand({ document: store.getDocument(), pageId: "page-1", query: symbol, replacement: "*", scope: "page", fields: ["text"] });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "s1")?.text?.characters).toBe("Home *");
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "s2")?.text?.characters).toBe("*");
  });

  it("handles Unicode text and layer names with selection, page and project scopes", () => {
    expect(replaceMatches("Café — 日本語 😀", "日本", "にほん")).toEqual({
      value: "Café — にほん語 😀",
      count: 1,
    });
    expect(replaceMatches("😀😀", "😀", "★", true)).toEqual({ value: "★★", count: 2 });
    const pageOne = makePage(
      "page-1",
      "Page 1",
      [
        textNode("u1", "Café 日本語 😀", { name: "Card Café" }),
        textNode("u2", "Café", { name: "Other" }),
      ],
      ["u1", "u2"],
    );
    const pageTwo = makePage(
      "page-2",
      "Page 2",
      [textNode("u3", "Café", { name: "Page2 Café" })],
      ["u3"],
    );
    const document = makeDocument([pageOne, pageTwo]);
    const selectionPlan = planFindReplace({
      document,
      pageId: "page-1",
      query: "Café",
      replacement: "Cafe",
      scope: "selection",
      selection: ["u1"],
    });
    expect(selectionPlan.matches.map((match) => `${match.nodeId}:${match.field}`)).toEqual([
      "u1:name",
      "u1:text",
    ]);
    const projectPlan = planFindReplace({
      document,
      pageId: "page-1",
      query: "Café",
      replacement: "Cafe",
      scope: "project",
    });
    expect(projectPlan.replaceableOccurrences).toBe(5);
    expect(projectPlan.matches.some((match) => match.nodeId === "u3")).toBe(true);

    const unicodeCommand = findReplaceCommand({
      document,
      pageId: "page-1",
      query: "日本",
      replacement: "にほん",
      scope: "selection",
      selection: ["u1"],
      fields: ["text"],
    });
    expect(unicodeCommand.ok).toBe(true);
    if (!unicodeCommand.ok) return;
    const store = new DocumentStore({ document });
    expect(applyCanvasCommand(store, unicodeCommand.batch).ok).toBe(true);
    const updated = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "u1")!;
    expect(updated.text?.characters).toBe("Café にほん語 😀");
    expect(updated.name).toBe("Card Café");
  });

  it("recalculates hits when the revision changed before save", () => {
    const page = makePage(
      "page-1",
      "Page",
      [
        textNode("a", "cat", { name: "A" }),
        textNode("b", "cat", { name: "B" }),
      ],
      ["a", "b"],
    );
    const store = new DocumentStore({ document: makeDocument([page]) });
    const oldRevision = store.getRevision();
    const stalePlan = planFindReplace({
      document: store.getDocument(),
      pageId: "page-1",
      query: "cat",
      replacement: "dog",
      scope: "page",
      fields: ["text"],
    });
    expect(stalePlan.revision).toBe(oldRevision);
    expect(stalePlan.replaceableOccurrences).toBe(2);

    const edit = updateNodeCommand({
      document: store.getDocument(),
      pageId: "page-1",
      id: "b",
      patch: { text: { characters: "bird", font_size: 16, font_id: PINNED_FONT_ID } },
    });
    expect(edit.ok).toBe(true);
    if (!edit.ok) return;
    expect(applyCanvasCommand(store, edit.batch).ok).toBe(true);
    expect(store.getRevision()).not.toBe(oldRevision);

    const built = findReplaceCommand({
      document: store.getDocument(),
      pageId: "page-1",
      query: "cat",
      replacement: "dog",
      scope: "page",
      fields: ["text"],
      expectedRevision: oldRevision,
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.recalculated).toBe(true);
    expect(built.plan.revision).toBe(store.getRevision());
    expect(built.batch.expected_revision).toBe(store.getRevision());
    expect(built.replacedCount).toBe(1);
    expect(built.batch.operations).toHaveLength(1);
    expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
    const nodes = store.getDocument().manifest.pages[0]!.nodes;
    expect(nodes.find((node) => node.id.value === "a")?.text?.characters).toBe("dog");
    expect(nodes.find((node) => node.id.value === "b")?.text?.characters).toBe("bird");
  });

  it("keeps the styles and links between several matches of one text", () => {
    // Bold on the first word, a link between the matches, and a letter outside the BMP before all of them.
    const characters = "\u{1F600} cat and more here, cat";
    const link = { start: 15, end: 19, link: "https://example.com" };
    const styled = { characters, font_size: 16, font_id: PINNED_FONT_ID, runs: [{ start: 2, end: 5, font_weight: 700 }, link] };
    const store = new DocumentStore({ document: makeDocument([makePage("page-1", "Page", [textNode("t", characters, { text: styled })], ["t"])]) });
    const built = findReplaceCommand({
      document: store.getDocument(),
      pageId: "page-1",
      query: "cat",
      replacement: "tiger",
      scope: "page",
      fields: ["text"],
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(applyCanvasCommand(store, built.batch).ok).toBe(true);
    const text = () => store.getDocument().manifest.pages[0]!.nodes[0]!.text!;
    expect(text().characters).toBe("\u{1F600} tiger and more here, tiger");
    expect([...text().characters].slice(17, 21).join("")).toBe("here");
    expect(text().runs).toEqual([{ start: 2, end: 7, font_weight: 700 }, { ...link, start: 17, end: 21 }]);
    // One undo step brings back the letters and the styles.
    expect(store.undo({ expected_revision: store.getRevision() }).ok).toBe(true);
    expect(text()).toEqual(styled);
  });

  it("keeps a link when its whole text is replaced", () => {
    const styled = { characters: "Read more", font_size: 16, font_id: PINNED_FONT_ID, runs: [{ start: 5, end: 9, link: "https://example.com" }] };
    const store = new DocumentStore({ document: makeDocument([makePage("page-1", "Page", [textNode("t", "Read more", { text: styled })], ["t"])]) });
    const built = findReplaceCommand({ document: store.getDocument(), pageId: "page-1", query: "more", replacement: "the guide", scope: "page", fields: ["text"] });
    expect(built.ok && applyCanvasCommand(store, built.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.text!.runs).toEqual([{ start: 5, end: 14, link: "https://example.com" }]);
  });

  it("does not mutate when every hit is blocked", () => {
    const page = makePage("page-1", "Page", [textNode("locked", "Hello", { locked: true })], ["locked"]);
    const store = new DocumentStore({ document: makeDocument([page]) });
    const built = findReplaceCommand({
      document: store.getDocument(),
      pageId: "page-1",
      query: "Hello",
      replacement: "X",
      scope: "page",
      fields: ["text"],
    });
    expect(built.ok).toBe(false);
    if (!built.ok) expect(built.message).toMatch(/zablokowanej lub ukrytej/);
    expect(store.getRevision()).toBe(1);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.text?.characters).toBe("Hello");
  });
});

describe("ED09 infinite canvas camera", () => {
  it("pans to distant negative and positive frames, hits them, and returns without mutating the document", () => {
    const page = makePage(
      "page-1",
      "Page",
      [
        makeNode("near", null, [], {
          name: "Near",
          geometry: { x: -500, y: -400, width: 100, height: 80, rotation: 0 },
        }),
        makeNode("far", null, [], {
          name: "Far",
          geometry: { x: 20000, y: 15000, width: 120, height: 60, rotation: 0 },
        }),
      ],
      ["near", "far"],
    );
    const document = makeDocument([page]);
    const hashBefore = toJson(document);
    const scene = sceneFromPage(page);
    const view = { width: 800, height: 600 };
    expect(boundsForPage(page, scene)).toEqual({ x: -500, y: -400, width: 20620, height: 15460 });
    const start = fitBounds(view, { x: -500, y: -400, width: 100, height: 80 }, 24);
    const centerOf = (camera: { x: number; y: number; zoom: number }) =>
      screenToWorld(camera, view.width / 2, view.height / 2);
    const hitAtCenter = (camera: { x: number; y: number; zoom: number }) => {
      const world = centerOf(camera);
      const box = scene.find(
        (item) => world.x >= item.x && world.x < item.x + item.width && world.y >= item.y && world.y < item.y + item.height,
      );
      return box?.id ?? null;
    };
    expect(hitAtCenter(start)).not.toBeNull();

    const target = centerCameraOn(view, 20060, 15030, start.zoom);
    // Pan via screen drags until the far frame is centred (clamped camera keeps it finite).
    let camera = start;
    for (let i = 0; i < 4; i += 1) {
      camera = panBy(camera, -(target.x - camera.x) * camera.zoom, -(target.y - camera.y) * camera.zoom);
      expect(camera.zoom).toBe(start.zoom);
    }
    expect(centerOf(camera).x).toBeCloseTo(20060, 5);
    expect(centerOf(camera).y).toBeCloseTo(15030, 5);
    expect(hitAtCenter(camera)).toBe("far");
    // Return to the start camera: the same hit result appears again.
    const back = panBy(camera, (camera.x - start.x) * camera.zoom, (camera.y - start.y) * camera.zoom);
    expect(back.x).toBeCloseTo(start.x, 5);
    expect(back.y).toBeCloseTo(start.y, 5);
    expect(hitAtCenter(back)).toBe(hitAtCenter(start));
    expect(toJson(document)).toBe(hashBefore);
    expect(document.manifest.revision).toBe(1);
  });

  it("clamps the camera at the precision limit without jumping objects", () => {
    const atLimit = { x: MAX_CAMERA_COORDINATE, y: -MAX_CAMERA_COORDINATE, zoom: 1 };
    const beyond = { x: MAX_CAMERA_COORDINATE + 5000, y: -MAX_CAMERA_COORDINATE - 5000, zoom: 1 };
    expect(isCameraClamped(beyond)).toBe(true);
    expect(clampCamera(beyond)).toEqual(atLimit);
    expect(clampCamera({ x: 0, y: 0, zoom: 999 })).toEqual({ x: 0, y: 0, zoom: 8 });
    expect(clampCamera({ x: Number.NaN, y: Infinity, zoom: 1 })).toEqual({ x: 0, y: 0, zoom: 1 });

    const camera = { x: MAX_CAMERA_COORDINATE - 10, y: 0, zoom: 1 };
    const objectX = MAX_CAMERA_COORDINATE - 200;
    const before = worldToScreen(camera, objectX, 0);
    const pushed = panBy(camera, -1_000_000, 0);
    expect(pushed.x).toBe(MAX_CAMERA_COORDINATE);
    const after = worldToScreen(pushed, objectX, 0);
    expect(Number.isFinite(after.x)).toBe(true);
    // The camera stops at the boundary; another huge pan changes nothing, so no jump.
    const again = panBy(pushed, -1_000_000, 0);
    expect(again).toEqual(pushed);
    expect(worldToScreen(again, objectX, 0)).toEqual(after);
    // The object moved monotonically from before the boundary to the clamped position (<= 10 world px).
    expect(after.x - before.x).toBeGreaterThan(-11);
    expect(after.x - before.x).toBeLessThanOrEqual(0);

    const negativeCenter = centerCameraOn({ width: 100, height: 100 }, -1_000_000, -2_000_000, 2);
    expect(Number.isFinite(negativeCenter.x)).toBe(true);
    expect(Number.isFinite(negativeCenter.y)).toBe(true);
    expect(screenToWorld(negativeCenter, 50, 50).x).toBeCloseTo(-1_000_000, 3);
  });
});

describe("ED10 minimap", () => {
  it("maps extreme frames and agrees with the viewport centre after navigating", () => {
    const page = makePage(
      "page-1",
      "Page",
      [
        makeNode("a", null, [], { name: "A", geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }),
        makeNode("b", null, [], { name: "B", geometry: { x: 10000, y: 8000, width: 200, height: 100, rotation: 0 } }),
      ],
      ["a", "b"],
    );
    const scene = sceneFromPage(page);
    const view = { width: 800, height: 600 };
    const extreme = centerCameraOn(view, 10100, 8050, 1);
    const model = minimapModel({
      page,
      sceneNodes: scene,
      camera: extreme,
      viewSize: view,
      width: 168,
      height: 112,
    });
    expect(model).not.toBeNull();
    if (!model) return;
    expect(model.frameRects.map((frame) => frame.id)).toEqual(["a", "b"]);
    const bFrame = model.frameRects.find((frame) => frame.id === "b")!;
    expect(Number.isFinite(bFrame.rect.x)).toBe(true);
    expect(bFrame.rect.width).toBeGreaterThan(0);
    // Viewport centre on the minimap maps back to the frame centre.
    const viewportCenterMap = {
      x: model.viewportRect.x + model.viewportRect.width / 2,
      y: model.viewportRect.y + model.viewportRect.height / 2,
    };
    const worldAtViewportCenter = model.mapToWorld(viewportCenterMap.x, viewportCenterMap.y);
    expect(worldAtViewportCenter.x).toBeCloseTo(10100, 2);
    expect(worldAtViewportCenter.y).toBeCloseTo(8050, 2);
    // Clicking the extreme frame on the minimap centres the view on it.
    const clickMap = model.worldToMap(10100, 8050);
    const world = model.mapToWorld(clickMap.x, clickMap.y);
    const nextCamera = centerCameraOn(view, world.x, world.y, extreme.zoom);
    expect(nextCamera.x + view.width / (2 * nextCamera.zoom)).toBeCloseTo(10100, 2);
    expect(nextCamera.y + view.height / (2 * nextCamera.zoom)).toBeCloseTo(8050, 2);
  });

  it("returns null on an empty page or degenerate size without division by zero", () => {
    const empty = makePage("page-1", "Empty", [], []);
    const size = { width: 168, height: 112 };
    expect(
      minimapModel({
        page: empty,
        sceneNodes: [],
        camera: { x: 0, y: 0, zoom: 1 },
        viewSize: { width: 800, height: 600 },
        ...size,
      }),
    ).toBeNull();
    const zeroBox = makePage(
      "page-2",
      "Zero",
      [makeNode("zero", null, [], { geometry: { x: 0, y: 0, width: 0, height: 0, rotation: 0 } })],
      ["zero"],
    );
    expect(
      minimapModel({
        page: zeroBox,
        sceneNodes: [{ id: "zero", x: 0, y: 0, width: 0, height: 0, painted: true }],
        camera: { x: 0, y: 0, zoom: 1 },
        viewSize: { width: 800, height: 600 },
        ...size,
      }),
    ).toBeNull();
    const page = makePage("page-3", "Page", [makeNode("a", null, [], {})], ["a"]);
    expect(
      minimapModel({
        page,
        sceneNodes: null,
        camera: { x: 0, y: 0, zoom: 1 },
        viewSize: { width: 800, height: 600 },
        width: 0,
        height: 0,
      }),
    ).toBeNull();
  });
});

describe("ED11 deep selection", () => {
  function stackedPage() {
    return makePage(
      "page-1",
      "Page",
      [
        makeNode("group-a", null, ["group-b"], {
          kind: "group",
          name: "Group A",
          geometry: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        }),
        makeNode("group-b", "group-a", ["group-c"], {
          kind: "group",
          name: "Group B",
          geometry: { x: 0, y: 0, width: 180, height: 180, rotation: 0 },
        }),
        makeNode("group-c", "group-b", ["target", "hidden-child", "locked-child"], {
          kind: "group",
          name: "Group C",
          geometry: { x: 0, y: 0, width: 160, height: 160, rotation: 0 },
        }),
        makeNode("target", "group-c", [], { name: "Target", geometry: { x: 10, y: 10, width: 40, height: 40, rotation: 0 } }),
        makeNode("hidden-child", "group-c", [], {
          name: "Hidden child",
          visible: false,
          geometry: { x: 10, y: 10, width: 30, height: 30, rotation: 0 },
        }),
        makeNode("locked-child", "group-c", [], {
          name: "Locked child",
          locked: true,
          geometry: { x: 10, y: 10, width: 35, height: 35, rotation: 0 },
        }),
      ],
      ["group-a"],
    );
  }

  it("lists the bottom object under three overlapping groups and returns to parent on Esc", () => {
    const page = stackedPage();
    const scene = sceneFromPage(page);
    const stack = deepHitStack(page, scene, 20, 20);
    expect(stack.map((hit) => hit.id)).toEqual(["locked-child", "target", "group-c", "group-b", "group-a"]);
    expect(stack.find((hit) => hit.id === "target")?.selectable).toBe(true);
    expect(nextDeepHit(stack, [])?.id).toBe("target");
    expect(nextDeepHit(stack, ["target"])?.id).toBe("group-c");
    expect(nextDeepHit(stack, ["group-c"])?.id).toBe("group-b");
    expect(nextDeepHit(stack, ["group-b"])?.id).toBe("group-a");
    expect(nextDeepHit(stack, ["group-a"])).toBeNull();
    expect(deepestSelectableHit(stack)?.id).toBe("group-a");
    expect(enterGroupHit(page, scene, 20, 20, "group-a")?.id).toBe("target");
    expect(enterGroupHit(page, scene, 20, 20, "group-c")?.id).toBe("target");
    expect(enterGroupHit(page, scene, 500, 500, "group-a")).toBeNull();
    expect(exitSelectionToParent(page, ["target"])).toEqual({ selection: ["group-c"], exited: true });
    expect(exitSelectionToParent(page, ["group-c"])).toEqual({ selection: ["group-b"], exited: true });
    expect(exitSelectionToParent(page, ["group-a"])).toEqual({ selection: [], exited: false });
  });

  it("skips hidden children and marks locked ones as blocked", () => {
    const page = stackedPage();
    const stack = deepHitStack(page, sceneFromPage(page), 20, 20);
    expect(stack.some((hit) => hit.id === "hidden-child")).toBe(false);
    const locked = stack.find((hit) => hit.id === "locked-child")!;
    expect(locked).toMatchObject({ locked: true, blockedReason: "locked", selectable: false });
    // A descending child of a hidden group is skipped too.
    page.nodes[2]!.visible = false;
    page.ordered_root_ids = [{ value: "group-a" }];
    const noChildren = deepHitStack(page, sceneFromPage(page), 20, 20);
    expect(noChildren.map((hit) => hit.id)).toEqual(["group-b", "group-a"]);
  });
});

describe("ED12 directional marquee selection", () => {
  function halfPage(rotation = 0) {
    return makePage(
      "page-1",
      "Page",
      [
        makeNode("half", null, [], {
          name: "Half",
          geometry: { x: 0, y: 0, width: 100, height: 50, rotation },
        }),
      ],
      ["half"],
    );
  }

  it("adds a half-crossed element only in intersect mode", () => {
    const page = halfPage();
    const scene = sceneFromPage(page);
    const halfCrossed = { x: 50, y: 0, width: 100, height: 60 };
    expect(marqueeSelectable(page, scene, halfCrossed, "intersect")).toEqual(["half"]);
    expect(marqueeSelectable(page, scene, halfCrossed, "contain")).toEqual([]);
    const enclosed = { x: -10, y: -10, width: 140, height: 80 };
    expect(marqueeSelectable(page, scene, enclosed, "intersect")).toEqual(["half"]);
    expect(marqueeSelectable(page, scene, enclosed, "contain")).toEqual(["half"]);
  });

  it("uses rotated corners instead of the unrotated bounding box", () => {
    // Box (0,50)-(100,70) rotated 45 deg around its centre (50,60).
    const page = halfPage(45);
    page.nodes[0]!.geometry = { x: 0, y: 50, width: 100, height: 20, rotation: 45 };
    const scene: SceneBox[] = [{ id: "half", kind: "rect", x: 0, y: 50, width: 100, height: 20, rotation: 45, painted: true }];
    // Top-right corner of the unrotated bbox is outside the rotated diamond.
    const bboxCorner = { x: 88, y: 51, width: 10, height: 8 };
    expect(marqueeSelectable(page, scene, bboxCorner, "intersect")).toEqual([]);
    // A marquee that intersects the rotated strip near its centre line.
    const strip = { x: 35, y: 40, width: 15, height: 15 };
    expect(marqueeSelectable(page, scene, strip, "intersect")).toEqual(["half"]);
    // A marquee containing the unrotated box but not the rotated corners.
    const unrotatedContain = { x: 0, y: 50, width: 100, height: 21 };
    expect(marqueeSelectable(page, scene, unrotatedContain, "contain")).toEqual([]);
    expect(marqueeSelectable(page, scene, unrotatedContain, "intersect")).toEqual(["half"]);
    const big = { x: -10, y: 0, width: 140, height: 130 };
    expect(marqueeSelectable(page, scene, big, "contain")).toEqual(["half"]);
  });
});

describe("ED13 pixel snapping", () => {
  it("snaps X=10.4 edges to the nearest whole pixel across two zoom scales and preserves decimals when disabled", () => {
    const candidate = { x: 10.4, y: 20.6, width: 40, height: 30 };
    const snap1x = snapMoveRect(candidate, [], 0.5, { pixelSnap: true });
    const snap2x = snapMoveRect(candidate, [], 2, { pixelSnap: true });
    expect(snap1x.rect).toEqual({ x: 10, y: 21, width: 40, height: 30 });
    expect(snap2x.rect).toEqual({ x: 10, y: 21, width: 40, height: 30 });

    const snapHigh = snapMoveRect({ x: 10.7, y: 20.2, width: 40, height: 30 }, [], 2, {
      pixelSnap: true,
    });
    expect(snapHigh.rect).toEqual({ x: 11, y: 20, width: 40, height: 30 });

    // Disabled / off preserves fractional coordinates cleanly.
    expect(snapMoveRect(candidate, [], 2, { pixelSnap: false }).rect).toEqual(candidate);
    expect(snapMoveRect(candidate, [], 2, { pixelSnap: true, disabled: true }).rect).toEqual(candidate);

    // Resize & point also respect pixelSnap without distorting fractional values when off.
    expect(
      snapResizeRect({ x: 10, y: 20, width: 40.3, height: 30.8 }, "se", [], 2, { pixelSnap: true })
        .rect,
    ).toEqual({ x: 10, y: 20, width: 40, height: 31 });
    expect(
      snapResizeRect({ x: 10, y: 20, width: 40.3, height: 30.8 }, "se", [], 2, { pixelSnap: false })
        .rect,
    ).toEqual({ x: 10, y: 20, width: 40.3, height: 30.8 });
    expect(snapPoint({ x: 10.4, y: 20.6 }, [], 2, { pixelSnap: true })).toMatchObject({ x: 10, y: 21 });
    expect(snapPoint({ x: 10.4, y: 20.6 }, [], 2, { pixelSnap: false })).toMatchObject({
      x: 10.4,
      y: 20.6,
    });
  });

  it("restores exact X=10.4 after committing pixel-snapped move and undoing", () => {
    const page = makePage(
      "page-1",
      "Page",
      [
        makeNode("chip", null, [], {
          name: "Chip",
          geometry: { x: 10.4, y: 20, width: 40, height: 24, rotation: 0 },
        }),
      ],
      ["chip"],
    );
    const store = new DocumentStore({ document: makeDocument([page]) });
    const snapped = snapMoveRect({ x: 10.4, y: 20, width: 40, height: 24 }, [], 2, { pixelSnap: true });
    expect(snapped.rect.x).toBe(10);
    const cmd = updateNodeCommand({
      document: store.getDocument(),
      pageId: "page-1",
      id: "chip",
      patch: { geometry: { ...page.nodes[0]!.geometry, x: snapped.rect.x, y: snapped.rect.y } },
    });
    expect(cmd.ok).toBe(true);
    if (!cmd.ok) return;
    expect(applyCanvasCommand(store, cmd.batch).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.geometry.x).toBe(10);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.geometry.x).toBe(10.4);
  });
});
