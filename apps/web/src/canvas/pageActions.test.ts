import { describe, expect, it } from "vitest";
import { componentLayerId, componentLayersFrom, DocumentStore, type Document } from "@layouthero/core";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { withFittedGroups } from "./groupFit.ts";
import { pageActionDocument as load } from "./pageActions.fixture.ts";
import { deletePagesCommand, duplicatePageCommand, pagesAtStake, planMoveToPage } from "./pageActions.ts";

const id = (value: string) => ({ value });

const run = (document: Document, batch: Parameters<typeof applyCanvasCommand>[1]) => {
  const store = new DocumentStore({ document });
  const result = applyCanvasCommand(store, batch);
  if (!result.ok) throw new Error(result.error.message);
  return store;
};

describe("duplicatePageCommand", () => {
  it("names the copy after the original and names the links that lead nowhere", () => {
    const document = load();
    const built = duplicatePageCommand({ document, pageId: "p-a" });
    if (!built.ok) throw new Error(built.message);
    expect(built.name).toBe("Home – kopia");
    // The link starts at a layer that is not on the page: it is said in words, never by its id.
    expect(built.broken).toEqual(["„usunięta warstwa” → „Next”"]);
    const pages = run(document, built.batch).getDocument().manifest.pages;
    expect(pages.map((page) => page.name)).toEqual(["Home", "Home – kopia", "Other", "Empty"]);
    expect(pages[1]!.id.value).toBe(built.pageId);
  });

  it("says in words that the screen a link leads to is gone, and that a layer has no name", () => {
    const document = load();
    const page = document.manifest.pages[0]!;
    page.nodes.find((node) => node.id.value === "start")!.name = "";
    page.prototype!.links = [{ id: id("l3"), source_node_id: id("start"), trigger: "click", target_frame_id: id("away") }];
    const built = duplicatePageCommand({ document, pageId: "p-a" });
    expect(built.ok && built.broken).toEqual(["„warstwa bez nazwy” → „usunięta ramka”"]);
  });

  it("numbers a second copy and keeps a long name within the limit", () => {
    const document = load();
    document.manifest.pages[1]!.name = "Home – kopia";
    const second = duplicatePageCommand({ document, pageId: "p-a" });
    expect(second.ok && second.name).toBe("Home – kopia 2");
    document.manifest.pages[0]!.name = "x".repeat(80);
    const long = duplicatePageCommand({ document, pageId: "p-a" });
    expect(long.ok && long.name.length).toBeLessThanOrEqual(80);
    expect(long.ok && long.name.endsWith("kopia")).toBe(true);
  });
});

describe("the name of a copy", () => {
  const named = (name: string) => {
    const document = load();
    document.manifest.pages[0]!.name = name;
    const built = duplicatePageCommand({ document, pageId: "p-a" });
    return built.ok ? built.name : built.message;
  };

  it("keeps the signs of the name as they are", () => {
    expect(named("Cena $$ i $& oraz $'")).toBe("Cena $$ i $& oraz $' – kopia");
  });

  it("does not cut a character in two", () => {
    // " – kopia" leaves 72 places, and the emoji needs the 72nd and the 73rd.
    expect(named(`${"x".repeat(71)}😀`)).toBe(`${"x".repeat(71)} – kopia`);
  });
});

describe("deletePagesCommand", () => {
  it("says what each page holds", () => {
    const document = load();
    expect(pagesAtStake(document).map(({ name, layers, links, components }) => [name, layers, links, components])).toEqual([
      ["Home", 6, 2, []],
      ["Other", 1, 0, []],
      ["Empty", 0, 0, []],
    ]);
  });

  it("deletes the chosen pages in one step and opens the nearest page that stays", () => {
    const document = load();
    const built = deletePagesCommand({ document, pageIds: ["p-b", "p-a"], activePageId: "p-a" });
    if (!built.ok) throw new Error(built.message);
    expect(built.nextActivePageId).toBe("p-c");
    expect(built.emptied).toBe(false);
    const store = run(document, built.batch);
    expect(store.getDocument().manifest.pages.map((page) => page.name)).toEqual(["Empty"]);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages.map((page) => page.name)).toEqual(["Home", "Other", "Empty"]);
  });

  it("leaves one empty page when all are chosen, and keeps the open page when it stays", () => {
    const document = load();
    const all = deletePagesCommand({ document, pageIds: ["p-a", "p-b", "p-c"], activePageId: "p-b" });
    if (!all.ok) throw new Error(all.message);
    expect(all.emptied).toBe(true);
    const pages = run(document, all.batch).getDocument().manifest.pages;
    expect(pages.map((page) => [page.name, page.nodes.length])).toEqual([["Strona 1", 0]]);
    expect(pages[0]!.id.value).toBe(all.nextActivePageId);
    const kept = deletePagesCommand({ document: load(), pageIds: ["p-c"], activePageId: "p-b" });
    expect(kept.ok && kept.nextActivePageId).toBe("p-b");
    expect(deletePagesCommand({ document: load(), pageIds: [], activePageId: "p-b" }).ok).toBe(false);
  });
});

describe("planMoveToPage", () => {
  const plan = (ids: string[], targetPageId = "p-b", document = load()) => planMoveToPage({ document, pageId: "p-a", ids, targetPageId, sceneNodes: null });

  it("names a mask that would be left behind, or would leave its layer, before anything moves", () => {
    const masked = load();
    const [one, two] = ["one", "two"].map((name) => masked.manifest.pages[0]!.nodes.find((node) => node.id.value === name)!);
    one!.surface = { mask: { mask_id: two!.id.value } } as NonNullable<typeof one>["surface"];
    for (const ids of [["one"], ["two"]]) expect(plan(ids, "p-b", masked)).toEqual({ ok: false, message: "Warstwa „one” jest maskowana przez „two”. Przenieś je razem." });
    expect(plan(["group"], "p-b", masked).ok).toBe(true);
  });

  it("names what is lost before the change", () => {
    const made = plan(["next"]);
    if (!made.ok) throw new Error(made.message);
    // The link that already led nowhere has one end on the page and goes where that end goes.
    expect(made.removedLinks).toEqual(["„Start” → „Next”"]);
    expect(made.leftSections).toEqual(["Flow"]);
    expect(made.startScreen).toBe(null);
    expect(made.count).toBe(1);
    const store = run(load(), made.batch);
    expect(store.getDocument().manifest.pages[0]!.prototype?.links).toEqual([]);
    expect(store.getDocument().manifest.pages[1]!.prototype?.links.map((link) => link.id.value)).toEqual(["l2"]);
    expect(store.getDocument().manifest.pages[1]!.ordered_root_ids).toEqual([id("there"), id("next")]);
  });

  it("says what happens to the start screen", () => {
    const whole = plan(["start", "next"]);
    expect(whole.ok && whole.startScreen).toBe("follows");
    const document = load();
    document.manifest.pages[1]!.prototype = { links: [{ id: id("l3"), source_node_id: id("there"), trigger: "click", target_frame_id: id("there") }] };
    const held = plan(["start", "next"], "p-b", document);
    expect(held.ok && held.startScreen).toBe("dropped");
  });

  it("does not move a locked layer and says which one", () => {
    const made = plan(["start", "pinned"]);
    expect(made.ok).toBe(false);
    if (!made.ok) expect(made.message).toContain("„Pinned”");
  });

  it("names the layers that leave the source of a component", () => {
    const loaded = load();
    const page = loaded.manifest.pages[0]!;
    const group = page.nodes.find((node) => node.id.value === "group")!;
    const document = run(loaded, {
      expected_revision: 1,
      operations: [{ kind: "CreateComponent", component: { id: id("comp"), name: "Pair", root_node_id: id(componentLayerId("comp", "group")), nodes: componentLayersFrom("comp", page, group), overrides_whitelist: [] } }],
    }).getDocument();
    const one = plan(["one", "next"], "p-b", document);
    expect(one.ok && one.leftSources).toEqual([{ layer: "one", component: "Pair" }]);
    // The source moves as a whole and stays a source.
    const whole = plan(["group"], "p-b", document);
    expect(whole.ok && whole.leftSources).toEqual([]);
  });

  it("names the layers that are hidden or private only because of what they leave", () => {
    const made = (change: (node: (name: string) => Document["manifest"]["pages"][number]["nodes"][number]) => void, ids = ["one"]) => {
      const document = load();
      change((name) => document.manifest.pages[0]!.nodes.find((node) => node.id.value === name)!);
      const result = plan(ids, "p-b", document);
      return result.ok ? result.uncovered : result.message;
    };
    expect(made((node) => { node("group").semantic_role = "private"; })).toEqual(["one"]);
    expect(made((node) => { node("group").semantic_role = "confidential"; node("one").visible = false; })).toEqual(["one"]);
    expect(made((node) => { node("group").visible = false; })).toEqual(["one"]);
    // Hidden or private by itself, it stays so.
    expect(made((node) => { node("group").visible = false; node("one").visible = false; })).toEqual([]);
    expect(made((node) => { node("group").semantic_role = "private"; node("one").semantic_role = "private"; })).toEqual([]);
    expect(made((node) => { node("group").semantic_role = "private"; }, ["group"])).toEqual([]);
  });

  it("removes and names the link of a group that the move leaves empty", () => {
    const document = load();
    document.manifest.pages[0]!.prototype!.links.push({ id: id("l4"), source_node_id: id("group"), trigger: "click", target_frame_id: id("next") });
    const made = plan(["one", "two"], "p-b", document);
    if (!made.ok) throw new Error(made.message);
    expect(made.removedLinks).toEqual(["„group” → „Next”"]);
    const store = run(document, withFittedGroups(document, made.batch, null));
    expect(store.getDocument().manifest.pages[0]!.prototype?.links.map((link) => link.id.value)).toEqual(["l1", "l2"]);
    expect(store.undo().ok).toBe(true);
  });

  it("gives the drawn box of each layer that moves", () => {
    const sceneNodes = [{ id: "one", x: 7, y: 201, width: 20, height: 20, painted: true }];
    const made = planMoveToPage({ document: load(), pageId: "p-a", ids: ["one"], targetPageId: "p-b", sceneNodes });
    if (!made.ok) throw new Error(made.message);
    expect(made.batch.operations).toEqual([
      { kind: "MoveNodeToPage", id: id("one"), page_id: id("p-b"), drawn: [{ id: id("one"), x: 7, y: 201, width: 20, height: 20 }] },
    ]);
  });
});

describe("withFittedGroups and a move to another page", () => {
  const batch = (ids: string[]) => ({
    expected_revision: 1,
    operations: [{ kind: "MoveNodeToPage" as const, id: id(ids[0]!), page_id: id("p-b"), ...(ids.length > 1 ? { with: ids.slice(1).map(id) } : {}) }],
  });

  it("fits the group a layer left", () => {
    const document = load();
    const store = run(document, withFittedGroups(document, batch(["one"]), null));
    const group = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "group")!;
    expect(group.geometry).toMatchObject({ x: 40, y: 200, width: 20, height: 20 });
  });

  it("takes a group that is left empty away", () => {
    const document = load();
    const store = run(document, withFittedGroups(document, batch(["one", "two"]), null));
    expect(store.getDocument().manifest.pages[0]!.nodes.some((node) => node.id.value === "group")).toBe(false);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes).toHaveLength(6);
  });
});
