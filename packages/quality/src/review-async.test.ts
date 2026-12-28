import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, PINNED_FONT_ID, parseId, type Document, type Node } from "@layouthero/core";
import {
  auditDocument,
  auditDocumentAsync,
  auditDocumentScoped,
  auditDocumentScopedAsync,
  createScopedReview,
  createScopedReviewAsync,
  projectLayoutBoxes,
  projectLayoutBoxesAsync,
  rerunScope,
  rerunScopeAsync,
  type LayoutEngine,
} from "./index";

function makeNode(overrides: Partial<Node> & Pick<Node, "id" | "kind" | "name" | "geometry">): Node {
  return {
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [10_000, 10_000],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
    ...(overrides.token_bindings !== undefined ? { token_bindings: overrides.token_bindings } : {}),
    ...overrides,
  } as Node;
}

function makeRichDocument(pagesCount = 2, nodesPerPage = 10): Document {
  const pages = Array.from({ length: pagesCount }, (_, p) => {
    const frameId = parseId(`frame-${p}`);
    const children: { value: string }[] = [];
    const nodes: Node[] = [];
    for (let i = 0; i < nodesPerPage; i++) {
      const id = parseId(`n-${p}-${i}`);
      children.push(id);
      if (i % 3 === 0) {
        nodes.push(
          makeNode({
            id,
            kind: "text",
            name: `Text ${p}-${i}`,
            parent_id: frameId,
            geometry: { x: 10, y: 10 + (i % 2) * 5, width: 120, height: 18, rotation: 0 },
            paint: { kind: "solid", r: 170, g: 170, b: 170, a: 255 },
            text: { characters: "Long text that might clip or overlap its neighbor", font_size: 16, font_id: PINNED_FONT_ID },
          }),
        );
      } else if (i % 3 === 1) {
        nodes.push(
          makeNode({
            id,
            kind: "rect",
            name: `Button ${p}-${i}`,
            parent_id: frameId,
            semantic_role: "button",
            geometry: { x: 10, y: 60 + i * 24, width: 16, height: 16, rotation: 0 },
            paint: { kind: "solid", r: 230, g: 230, b: 230, a: 255 },
          }),
        );
      } else {
        nodes.push(
          makeNode({
            id,
            kind: "rect",
            name: `Photo ${p}-${i}`,
            parent_id: frameId,
            asset_ref: `missing-${p}-${i}`,
            geometry: { x: 200, y: 20 + i * 30, width: 80, height: 40, rotation: 0 },
          }),
        );
      }
    }
    nodes.unshift(
      makeNode({
        id: frameId,
        kind: "frame",
        name: `Screen ${p}`,
        children,
        layout: { kind: "column", gap: 4, padding: { top: 8, right: 8, bottom: 8, left: 8 }, align: "start" },
        geometry: { x: 0, y: 0, width: 320, height: 240, rotation: 0 },
        paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
      }),
    );
    return {
      id: parseId(`page-${p}`),
      name: `Page ${p}`,
      nodes,
      ordered_root_ids: [frameId],
      prototype: {
        start_frame_id: frameId,
        links: [{ id: parseId(`link-${p}`), source_node_id: frameId, target_frame_id: parseId("missing-target"), trigger: "click" as const }],
      },
    };
  });
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-async-test"),
      project_id: parseId("proj-async-test"),
      title: "Async parity fixture",
      created_at: "2026-12-27T00:00:00.000Z",
      updated_at: "2026-12-27T00:00:00.000Z",
      pages,
      active_branch: null,
      revision: 3,
    },
    tokens: [
      {
        id: parseId("tok-cycle-a"),
        name: "cycle-a",
        kind: { kind: "color" },
        value: "#000000",
        alias: parseId("tok-cycle-b"),
        modes: null,
      },
      {
        id: parseId("tok-cycle-b"),
        name: "cycle-b",
        kind: { kind: "color" },
        value: "#000000",
        alias: parseId("tok-cycle-a"),
        modes: null,
      },
    ],
    components: [
      {
        id: parseId("comp-btn"),
        name: "PrimaryButton",
        root_node_id: parseId("comp-root"),
        nodes: [
          makeNode({
            id: parseId("comp-root"),
            kind: "frame",
            name: "Root",
            semantic_role: "button",
            geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
          }),
        ],
        overrides_whitelist: [],
      },
    ],
  };
}

function makeFakeEngine(onProject?: (nodeCount: number) => void): LayoutEngine {
  return {
    projectShapes(doc, width) {
      const page = doc.manifest.pages[0]!;
      onProject?.(page.nodes.length);
      return {
        nodes: page.nodes.map((n) => ({
          id: n.id.value,
          x: n.geometry.x,
          y: n.geometry.y,
          width: n.id.value.startsWith("measure-") && n.id.value.endsWith("-line") ? 360 : Math.min(width, n.geometry.width),
          height: n.id.value.startsWith("measure-") && n.id.value.endsWith("-wrapped") ? 48 : n.geometry.height,
          rotation: n.geometry.rotation,
        })),
      };
    },
  };
}

describe("cooperative async quality checks", () => {
  it("produces the exact same projections, findings list, scoped state and rerun as sync", async () => {
    const doc = makeRichDocument(3, 18);
    const options = { assetHashes: [] as string[], layoutProjections: projectLayoutBoxes(makeFakeEngine(), doc) };
    const asyncProjections = await projectLayoutBoxesAsync(makeFakeEngine(), doc);
    expect(asyncProjections).toEqual(options.layoutProjections);

    const syncReport = auditDocument(doc, options);
    const asyncReport = await auditDocumentAsync(doc, options);
    expect(asyncReport.issues).toEqual(syncReport.issues);
    expect(asyncReport.passed).toBe(syncReport.passed);
    expect(asyncReport.revision).toBe(syncReport.revision);

    const scope = { nodeIds: new Set(["n-0-0", "n-0-1", "n-0-2"]), tokenIds: new Set<string>(), componentIds: new Set<string>() };
    expect((await auditDocumentScopedAsync(doc, options, scope)).issues).toEqual(
      auditDocumentScoped(doc, options, scope).issues,
    );

    const syncScoped = createScopedReview(doc, options);
    const asyncScoped = await createScopedReviewAsync(doc, options);
    expect(asyncScoped).toEqual(syncScoped);

    const scopeKey = "frame:frame-0";
    expect(await rerunScopeAsync(asyncScoped, doc, scopeKey, options)).toEqual(
      rerunScope(syncScoped, doc, scopeKey, options),
    );
  });

  it("bounds work between two pauses instead of relying on wall-clock timing", async () => {
    const doc = makeRichDocument(4, 120); // 484 nodes across 4 pages
    let projectCallsSincePause = 0;
    let maxProjectCallsBetweenPauses = 0;
    let maxTextsPerCall = 0;
    let layoutPauses = 0;
    const engine: LayoutEngine = {
      projectShapes(d, w, h) {
        projectCallsSincePause += 1;
        const page = d.manifest.pages[0]!;
        if (page.nodes.some((n) => n.id.value.startsWith("measure-"))) {
          maxTextsPerCall = Math.max(maxTextsPerCall, page.nodes.length / 2);
        }
        return makeFakeEngine().projectShapes(d, w, h);
      },
    };

    const projections = await projectLayoutBoxesAsync(engine, doc, undefined, {
      measureBatch: 8,
      pause: async () => {
        layoutPauses += 1;
        maxProjectCallsBetweenPauses = Math.max(maxProjectCallsBetweenPauses, projectCallsSincePause);
        projectCallsSincePause = 0;
      },
    });
    expect(layoutPauses).toBeGreaterThan(10);
    expect(maxProjectCallsBetweenPauses).toBe(1);
    expect(maxTextsPerCall).toBeLessThanOrEqual(8);

    let auditPauses = 0;
    const state = await createScopedReviewAsync(
      doc,
      { assetHashes: [], layoutProjections: projections },
      {
        nodeBatch: 50,
        pause: async () => {
          auditPauses += 1;
        },
      },
    );
    expect(auditPauses).toBeGreaterThan(10);
    expect(state.entries.length).toBeGreaterThan(50);
  });

  it("aborts immediately when the signal is aborted mid-run", async () => {
    const doc = makeRichDocument(4, 40);
    const controller = new AbortController();
    let projectCalls = 0;
    let pauses = 0;
    const engine = makeFakeEngine(() => {
      projectCalls += 1;
    });

    await expect(
      projectLayoutBoxesAsync(engine, doc, undefined, {
        signal: controller.signal,
        pause: async () => {
          pauses += 1;
          if (pauses === 2) controller.abort();
        },
      }),
    ).rejects.toThrow();
    expect(projectCalls).toBe(2);

    const auditController = new AbortController();
    let auditPauses = 0;
    await expect(
      createScopedReviewAsync(
        doc,
        { assetHashes: [] },
        {
          signal: auditController.signal,
          pause: async () => {
            auditPauses += 1;
            if (auditPauses === 2) auditController.abort();
          },
        },
      ),
    ).rejects.toThrow();
    expect(auditPauses).toBe(2);
  });
});
