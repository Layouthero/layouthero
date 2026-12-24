/**
 * @vitest-environment node
 *
 * M4-01.01 / .02 / .04 — the literal audit cases on the real engine layout (lh_adapter.wasm), with
 * the same audit inputs as the Review view.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, createOwnerActor, type Document, type Node, type Operation, type Token } from "@layouthero/core";
import { auditDocument } from "@layouthero/quality";
import { formaOverlap } from "../kits/__fixtures__/formaOverlap.ts";
import { collectAuditOptions } from "./auditInputs.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const audit = async (document: Document) =>
  auditDocument(
    document,
    await collectAuditOptions(document, undefined, () => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)))),
  );

const forma = () => formaOverlap();

function storeFor(document: Document) {
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const run = (...operations: Operation[]) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations, actor: createOwnerActor("owner-1") });
    expect(result).toMatchObject({ ok: true });
  };
  return { store, run };
}

const id = (value: string) => ({ value });
const node = (nodeId: string, kind: Node["kind"], geometry: [number, number, number, number], extra: Partial<Node> = {}): Node => ({
  id: id(nodeId),
  kind,
  name: nodeId,
  parent_id: null,
  children: [],
  visible: true,
  locked: false,
  geometry: { x: geometry[0], y: geometry[1], width: geometry[2], height: geometry[3], rotation: 0 },
  layout: { kind: "none" },
  size_mode: ["fixed", "fixed"],
  min: [0, 0],
  max: [10000, 10000],
  paint: { kind: "none" },
  asset_ref: null,
  component_ref: null,
  overrides: {},
  semantic_role: null,
  ...extra,
});
const text = (characters: string) => ({ characters, font_size: 16, font_id: "inter-regular-4.0" });

/** Forma's page with its layers replaced. */
function pageWith(nodes: Node[]): Document {
  const document = forma();
  const page = document.manifest.pages[0]!;
  page.nodes = nodes;
  page.ordered_root_ids = nodes.filter((n) => !n.parent_id).map((n) => n.id);
  return document;
}

withWasm("M4-01 literal audit cases", () => {
  it(".01 faulty Forma 390 × 794: both ids, the overlap, the width and the revision; none after the fix", async () => {
    const { store, run } = storeFor(forma());
    const report = await audit(store.getDocument());
    const hit = report.issues.find((issue) => issue.ruleId === "TEXT_OVERLAP")!;
    expect(hit.nodeIds!.map((n) => n.value)).toEqual(["go08-forma-header", "go08-forma-desc"]);
    // The two heading lines are 40 px high each (their own line height) from y 24, so they reach 24 px into the description.
    expect(hit.overlap).toMatchObject({ x: 24, y: 80, width: 342 });
    expect(hit.overlap!.height).toBeCloseTo(24, 1);
    expect(hit.message).toContain("390");
    expect(hit.evidence.revision).toBe(1);

    const desc = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "go08-forma-desc")!;
    run({ kind: "UpdateNode", id: desc.id, patch: { geometry: { ...desc.geometry, y: 120 } } });
    const after = await audit(store.getDocument());
    expect(after.revision).toBe(2);
    expect(after.issues.filter((issue) => issue.ruleId === "TEXT_OVERLAP" || issue.ruleId === "TEXT_CLIPPED")).toEqual([]);
  }, 120_000);

  it(".02 a badge over an illustration does not block; a button past the frame names the edge", async () => {
    const frame = node("frame", "frame", [0, 0, 390, 794], { children: [id("art"), id("badge"), id("cta"), id("blob")] });
    const child = { parent_id: id("frame") };
    const layers = [
      frame,
      node("art", "rect", [24, 24, 342, 200], { ...child, paint: { kind: "solid", r: 90, g: 120, b: 200, a: 255 } }),
      node("badge", "text", [40, 40, 80, 24], { ...child, text: text("Nowość"), paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } }),
      node("cta", "frame", [320, 700, 120, 48], { ...child, semantic_role: "button" }),
      // A decoration that bleeds out of the frame on purpose.
      node("blob", "rect", [-40, 300, 100, 100], child),
    ];
    const report = await audit(pageWith(layers));
    expect(report.issues.filter((issue) => issue.nodeId?.value === "badge" || issue.nodeIds?.some((n) => n.value === "badge"))).toEqual([]);
    const clipped = report.issues.filter((issue) => issue.ruleId === "TEXT_CLIPPED");
    expect(clipped.map((issue) => issue.nodeId!.value)).toEqual(["cta"]);
    expect(clipped[0]!.clippedEdges).toEqual([{ edge: "right", by: 50 }]);
    expect(clipped[0]!.message).toContain("right edge by 50 px");
    expect(report.issues.filter((issue) => issue.severity === "error")).toEqual([]);
  }, 120_000);

  it(".02 turned layers are judged by where the picture shows them, also inside a turned frame", async () => {
    const turned = (nodeId: string, kind: Node["kind"], geometry: [number, number, number, number], rotation: number, extra: Partial<Node> = {}) => {
      const made = node(nodeId, kind, geometry, extra);
      return { ...made, geometry: { ...made.geometry, rotation } };
    };
    const ink = { paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } } as const;
    const inFrame = { parent_id: id("frame") };
    const label = { ...ink, size_mode: ["fixed", "fixed"] as Node["size_mode"] };
    const found = async (layers: Node[], rule: string) => {
      const children = layers.filter((l) => l.parent_id?.value === "frame").map((l) => l.id);
      const document = pageWith([node("frame", "frame", [0, 0, 390, 794], { children }), ...layers]);
      return (await audit(document)).issues.filter((issue) => issue.ruleId === rule);
    };
    const a = node("a", "text", [100, 200, 160, 20], { ...inFrame, ...label, text: text("Pierwsza") });
    // Upright boxes 40 px apart, but the turned label crosses the other one.
    const crossing = await found([a, turned("b", "text", [100, 240, 160, 20], 90, { ...inFrame, ...label, text: text("Druga") })], "TEXT_OVERLAP");
    expect(crossing.map((issue) => issue.nodeIds!.map((n) => n.value))).toEqual([["a", "b"]]);
    // Upright boxes that cover each other, but the turned label stands beside the short one.
    const short = node("a", "text", [100, 200, 60, 20], { ...inFrame, ...label, text: text("Ab") });
    expect(await found([short, turned("b", "text", [100, 200, 160, 20], 90, { ...inFrame, ...label, text: text("Druga") })], "TEXT_OVERLAP")).toEqual([]);

    // A button in a card turned by 90 degrees: inside along the card's own sides, then 10 px past its right side.
    const card = turned("card", "frame", [100, 300, 200, 100], 90, { ...inFrame, children: [id("cta")] });
    const cta = (x: number) => node("cta", "frame", [x, 45, 80, 40], { parent_id: id("card"), semantic_role: "button" });
    expect(await found([card, cta(30)], "TEXT_CLIPPED")).toEqual([]);
    expect((await found([card, cta(130)], "TEXT_CLIPPED")).map((issue) => [issue.nodeId!.value, issue.clippedEdges])).toEqual([["cta", [{ edge: "right", by: 10 }]]]);
  }, 120_000);

  describe("P2-B-15: text that is cut, letters outside the frame, targets too small to press", () => {
    const ink = { paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 } } as const;
    const inFrame = { parent_id: id("frame") };
    const RULES = ["TEXT_TOO_LONG", "TEXT_CLIPPED", "TARGET_TOO_SMALL"];
    const label = (nodeId: string, geometry: [number, number, number, number], characters: string, extra: Partial<Node> = {}) =>
      node(nodeId, "text", geometry, { ...inFrame, ...ink, ...extra, text: { ...text(characters), ...(extra.text ?? {}) } });
    const page = (layers: Node[]) =>
      pageWith([node("frame", "frame", [0, 0, 390, 794], { children: layers.filter((l) => l.parent_id?.value === "frame").map((l) => l.id) }), ...layers]);
    const found = (issues: Awaited<ReturnType<typeof audit>>["issues"]) =>
      issues.filter((issue) => RULES.includes(issue.ruleId)).map((issue) => `${issue.ruleId} ${issue.nodeId!.value}`).sort();
    const LONG = "To jest bardzo długi tekst, który nie zmieści się w polu o wysokości jednej linii";

    it("finds the three faults, and none of the layers that only look like them", async () => {
      const report = await audit(page([
        label("cut", [20, 20, 120, 22], LONG),
        label("leaves", [340, 60, 200, 24], "Wystaje poza"),
        node("tiny", "rect", [20, 100, 16, 16], { ...inFrame, ...ink, semantic_role: "button" }),
        // Correct layers beside them.
        label("follows", [20, 140, 120, 22], LONG, { size_mode: ["fixed", "hug"] }),
        label("one-line", [20, 340, 120, 20], "Krótki"),
        label("roomy-box", [300, 380, 200, 24], "Mieści się"),
        label("roomy-right", [-80, 420, 200, 24], "Mieści", { text: { align: "right" } as Node["text"] }),
        node("enough", "rect", [20, 460, 24, 24], { ...inFrame, ...ink, semantic_role: "button" }),
        node("no-target", "rect", [60, 460, 16, 16], { ...inFrame, ...ink }),
        node("hidden", "rect", [100, 460, 16, 16], { ...inFrame, ...ink, semantic_role: "button", visible: false }),
        node("big-target", "frame", [140, 460, 44, 44], { ...inFrame, ...ink, semantic_role: "button", children: [id("icon")] }),
        node("icon", "rect", [14, 14, 16, 16], { parent_id: id("big-target"), ...ink, semantic_role: "button" }),
        label("text-link", [20, 520, 80, 18], "Regulamin", { semantic_role: "link" }),
      ]));
      expect(found(report.issues)).toEqual(["TARGET_TOO_SMALL tiny", "TEXT_CLIPPED leaves", "TEXT_TOO_LONG cut"]);
      expect(report.issues.find((issue) => issue.ruleId === "TEXT_TOO_LONG")!.message).toMatch(/^Text cut needs \d{2,3} px of height and its box has 22 px at preview width 320, 390, 768, 1440 px\.$/);
      expect(report.issues.find((issue) => issue.ruleId === "TARGET_TOO_SMALL")!.message).toContain("16 by 16 px");
      expect(report.passed).toBe(true);
    }, 120_000);

    it("a layer that a click link starts from is a target too; a hover link does not make one", async () => {
      const document = page([node("dot", "rect", [20, 20, 12, 12], { ...inFrame, ...ink }), node("other", "rect", [60, 20, 12, 12], { ...inFrame, ...ink })]);
      document.manifest.pages[0]!.prototype = {
        start_frame_id: null,
        links: [
          { id: id("l1"), source_node_id: id("dot"), trigger: "click", target_frame_id: id("frame") },
          { id: id("l2"), source_node_id: id("other"), trigger: "hover", target_frame_id: id("frame") },
        ],
      } as never;
      expect(found((await audit(document)).issues)).toEqual(["TARGET_TOO_SMALL dot"]);
    }, 120_000);

    it("the repairs take the findings away, and undo brings them back", async () => {
      const { store, run } = storeFor(page([
        label("cut", [20, 20, 120, 22], LONG),
        label("leaves", [340, 200, 200, 24], "Wystaje poza"),
        node("tiny", "rect", [20, 300, 16, 16], { ...inFrame, ...ink, semantic_role: "button" }),
      ]));
      const before = found((await audit(store.getDocument())).issues);
      expect(before).toHaveLength(3);
      run(
        { kind: "UpdateNode", id: id("cut"), patch: { size_mode: ["fixed", "hug"] } },
        { kind: "UpdateNode", id: id("leaves"), patch: { geometry: { x: 20, y: 200, width: 200, height: 24, rotation: 0 } } },
        { kind: "UpdateNode", id: id("tiny"), patch: { geometry: { x: 20, y: 300, width: 44, height: 44, rotation: 0 } } },
      );
      expect(found((await audit(store.getDocument())).issues)).toEqual([]);
      expect(store.undo().ok).toBe(true);
      expect(found((await audit(store.getDocument())).issues)).toEqual(before);
    }, 120_000);

    it("without the engine a text is not judged by its length, and the old rule for the frame stays", () => {
      const issues = auditDocument(page([label("cut", [20, 20, 120, 22], LONG), label("leaves", [340, 60, 200, 24], "Wystaje poza"), label("away", [400, 100, 80, 24], "Poza")])).issues;
      expect(found(issues)).toEqual(["TEXT_CLIPPED away"]);
    });
  });

  it(".04 a removed dark alias leads to every use, although the light theme still resolves", async () => {
    const colour = (tokenId: string, extra: Partial<Token>): Token => ({
      id: id(tokenId),
      name: tokenId,
      kind: { kind: "color" },
      value: { r: 20, g: 20, b: 20, a: 255 },
      alias: null,
      ...extra,
    });
    const bound = (token: string) => ({ token_bindings: { fill: id(token) } });
    const document = pageWith([
      node("direct", "rect", [0, 0, 10, 10], bound("color.surface")),
      node("through-alias", "rect", [20, 0, 10, 10], bound("color.card")),
    ]);
    document.tokens = [
      colour("color.ink", {}),
      colour("color.surface", { value: null, modes: { light: { alias: "color.ink" }, dark: { alias: "color.ink" } } }),
      colour("color.card", { value: null, alias: id("color.surface") }),
    ];
    document.manifest.pages.push({
      id: id("page-2"),
      name: "Page 2",
      nodes: [node("other-page", "rect", [0, 0, 10, 10], bound("color.surface"))],
      ordered_root_ids: [id("other-page")],
    });
    const { store, run } = storeFor(document);
    expect((await audit(store.getDocument())).issues.filter((issue) => issue.ruleId === "TOKEN_UNRESOLVED")).toEqual([]);

    run({ kind: "UpdateToken", id: id("color.surface"), patch: { modes: { light: { alias: "color.ink" } } } });
    const found = (await audit(store.getDocument())).issues.filter((issue) => issue.ruleId === "TOKEN_UNRESOLVED");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: "error", tokenId: id("color.surface") });
    expect(found[0]!.message).toContain("dark theme");
    expect(found[0]!.nodeIds!.map((n) => n.value).sort()).toEqual(["direct", "other-page", "through-alias"]);
  }, 120_000);

  it(".04 a font that is not bundled is reported for the theme that asks for it", async () => {
    const document = pageWith([
      node("title", "text", [0, 0, 200, 24], { text: text("Tytuł"), token_bindings: { typography: id("type.title") } }),
      node("note", "text", [0, 40, 200, 24], { text: { ...text("Notka"), font_id: "brand-sans" } }),
    ]);
    const type = (font_family: string) => ({ font_family, font_size: 16, line_height: 24, font_weight: 400 });
    document.tokens = [
      { id: id("type.title"), name: "type.title", kind: { kind: "typography" }, value: type("Inter"), alias: null, modes: { dark: type("Brand Display") } },
    ];
    const missing = (await audit(document)).issues.filter((issue) => issue.ruleId === "MISSING_FONT");
    expect(missing.map((issue) => [issue.nodeIds!.map((n) => n.value), issue.message.match(/"(.+?)".*\((.+?) theme\)/)!.slice(1)])).toEqual([
      [["title"], ["Brand Display", "dark"]],
      [["note"], ["brand-sans", "light and dark"]],
    ]);
  }, 120_000);
});
