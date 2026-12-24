import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  PINNED_FONT_ID,
  componentUsage,
  diagnoseDocumentComponents,
  documentDependencyGraph,
  fromJson,
  missingVariantCombinations,
  parseDocumentJson,
  parseId,
  resolveInstance,
  toJson,
  validateComponents,
  type Component,
  type Document,
  type Node,
} from "./index";

function makeNode(id: string, kind: Node["kind"], parentId: string | null = null): Node {
  return {
    id: parseId(id),
    kind,
    name: id,
    parent_id: parentId ? parseId(parentId) : null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeDoc(): Document {
  const tplRoot = makeNode("btn-root", "frame", null);
  tplRoot.children = [parseId("btn-label")];
  tplRoot.token_bindings = { fill: parseId("tok-primary") };

  const tplLabel = makeNode("btn-label", "text", "btn-root");
  tplLabel.paint = { kind: "solid", r: 255, g: 255, b: 255, a: 255 };
  tplLabel.text = { characters: "Continue", font_size: 14, font_id: PINNED_FONT_ID };

  const comp: Component = {
    id: parseId("comp-btn"),
    name: "Button",
    group: "Actions",
    root_node_id: parseId("btn-root"),
    nodes: [tplRoot, tplLabel],
    overrides_whitelist: ["btn-label.text.characters", "paint", "token_bindings.fill"],
    variant_axes: [
      { name: "tone", values: ["primary", "secondary"], default_value: "primary" },
      { name: "state", values: ["default", "disabled"], default_value: "default" },
    ],
    variants: [
      { combination: { tone: "primary", state: "default" }, properties: {} },
      {
        combination: { tone: "secondary", state: "default" },
        properties: { token_bindings_unused: undefined } as unknown as Record<string, unknown>,
      },
    ],
  };
  comp.variants = [
    { combination: { tone: "primary", state: "default" }, properties: {} },
    {
      combination: { tone: "secondary", state: "default" },
      properties: { "token_bindings.fill": { token_id: "tok-secondary" } },
    },
  ];

  const inst1 = makeNode("inst-1", "instance", null);
  inst1.paint = { kind: "none" };
  inst1.component_ref = parseId("comp-btn");
  inst1.overrides = { "btn-label.text.characters": "Save" };

  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-comp"),
      project_id: parseId("proj-comp"),
      title: "Component Test",
      created_at: "0",
      updated_at: "0",
      pages: [
        {
          id: parseId("page-1"),
          name: "Main",
          nodes: [inst1],
          ordered_root_ids: [parseId("inst-1")],
        },
      ],
      active_branch: null,
      revision: 1,
      artwork_theme: "light",
    },
    tokens: [
      {
        id: parseId("tok-primary"),
        name: "brand.primary",
        kind: { kind: "color" },
        value: { r: 88, g: 73, b: 213, a: 255 },
        alias: null,
        modes: {
          light: { r: 88, g: 73, b: 213, a: 255 },
          dark: { r: 178, g: 169, b: 255, a: 255 },
        },
      },
      {
        id: parseId("tok-secondary"),
        name: "brand.secondary",
        kind: { kind: "color" },
        value: { r: 226, g: 232, b: 240, a: 255 },
        alias: null,
      },
    ],
    components: [comp],
  };
}

describe("M2-04 / C2-03 Components, Variants, Overrides, and Propagation", () => {
  it("validates component definitions, detects missing/duplicate variants, and roundtrips canonical JSON", () => {
    const doc = makeDoc();
    const wire = toJson(doc);
    const parsed = parseDocumentJson(wire);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(toJson(parsed.value)).toBe(wire);

    const missing = missingVariantCombinations(parsed.value.components[0]!);
    expect(missing).toHaveLength(2);

    const dupDoc = fromJson(wire);
    dupDoc.components[0]!.variants!.push({
      combination: { tone: "primary", state: "default" },
      properties: {},
    });
    expect(validateComponents(dupDoc.components, dupDoc.tokens).ok).toBe(false);
  });

  it("produces explicit diagnostics for missing_source, invalid_variant, and invalid_override", () => {
    const doc = makeDoc();
    const badInst: Node = {
      ...makeNode("inst-bad", "instance"),
      paint: { kind: "none" },
      component_ref: parseId("comp-btn"),
      variant: { tone: "ghost" },
      overrides: { locked: true },
    };
    const orphanInst: Node = {
      ...makeNode("inst-orphan", "instance"),
      paint: { kind: "none" },
      component_ref: null,
    };
    doc.manifest.pages[0]!.nodes.push(badInst, orphanInst);
    doc.manifest.pages[0]!.ordered_root_ids.push(parseId("inst-bad"), parseId("inst-orphan"));

    const diags = diagnoseDocumentComponents(doc);
    const codes = diags.map((d) => d.code);
    expect(codes).toContain("missing_variant_combination");
    expect(codes).toContain("invalid_variant");
    expect(codes).toContain("invalid_override");
    expect(codes).toContain("missing_source");
  });

  it("executes atomic component/instance commands, preserves overrides, shows preview diffs, and supports undo/redo", () => {
    const doc = makeDoc();
    const store = new DocumentStore({ document: doc });

    // CreateInstance
    const createInst = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "CreateInstance",
          id: parseId("inst-2"),
          component_id: parseId("comp-btn"),
          overrides: { paint: { solid: { r: 12, g: 34, b: 56, a: 255 } } },
        },
      ],
    });
    expect(createInst.ok).toBe(true);

    // Reject disallowed override
    const badOverride = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "SetOverride",
          instance_id: parseId("inst-1"),
          key: "locked",
          value: true,
        },
      ],
    });
    expect(badOverride.ok).toBe(false);
    if (!badOverride.ok) {
      expect(badOverride.error.code).toBe("INVALID_OVERRIDE");
    }

    // Reject invalid variant
    const badVariant = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "SetInstanceVariant",
          instance_id: parseId("inst-1"),
          variant: { tone: "unknown" },
        },
      ],
    });
    expect(badVariant.ok).toBe(false);
    if (!badVariant.ok) {
      expect(badVariant.error.code).toBe("INVALID_VARIANT");
    }

    // Switch variant on inst-1 -> preserves compatible text override
    const switched = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "SetInstanceVariant",
          instance_id: parseId("inst-1"),
          variant: { tone: "secondary" },
        },
      ],
    });
    expect(switched.ok).toBe(true);
    const resolved1 = resolveInstance(
      store.getDocument(),
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-1")!,
      "light"
    );
    expect(resolved1.resolved_nodes[1]!.node.text?.characters).toBe("Save");
    expect(resolved1.resolved_nodes[0]!.effective_paint).toEqual({
      kind: "solid",
      r: 226,
      g: 232,
      b: 240,
      a: 255,
    });

    // Preview token update shows affected instances & dependency counts
    const previewTok = store.previewBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateToken",
          id: parseId("tok-secondary"),
          patch: { value: { r: 245, g: 158, b: 11, a: 255 } },
        },
      ],
    });
    expect(previewTok.ok).toBe(true);
    if (previewTok.ok) {
      expect(previewTok.value.diff.affected_instance_ids?.map((i) => i.value)).toContain("inst-1");
      expect(previewTok.value.diff.dependency_counts?.["comp-btn"]).toBe(2);
    }

    // DetachInstance + Undo restores instance
    const detached = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "DetachInstance", instance_id: parseId("inst-2") }],
    });
    expect(detached.ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-2")?.kind
    ).toBe("frame");

    const undone = store.undo();
    expect(undone.ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-2")?.kind
    ).toBe("instance");
  });

  it("verifies 3-group >=10-instance propagation, override preservation, and dependency graph", () => {
    const base = makeDoc();
    const doc = fromJson(toJson(base));
    const navRoot = makeNode("nav-root", "frame", null);
    navRoot.children = [parseId("nav-label")];
    navRoot.token_bindings = { fill: parseId("tok-secondary"), typography: parseId("tok-type") };
    const navLabel = makeNode("nav-label", "text", "nav-root");
    navLabel.text = { characters: "Nav", font_size: 14, font_id: PINNED_FONT_ID };
    navLabel.token_bindings = { typography: parseId("tok-type") };

    const cardRoot = makeNode("card-root", "frame", null);
    cardRoot.children = [parseId("card-title")];
    cardRoot.token_bindings = { fill: parseId("tok-primary") };
    const cardTitle = makeNode("card-title", "text", "card-root");
    cardTitle.text = { characters: "Metric", font_size: 14, font_id: PINNED_FONT_ID };
    cardTitle.token_bindings = { typography: parseId("tok-type") };

    doc.tokens.push({
      id: parseId("tok-type"),
      name: "type.label",
      kind: { kind: "typography" },
      value: { font_family: "Inter", font_size: 14, line_height: 20, font_weight: 500 },
      alias: null,
    });
    doc.components[0]!.nodes[1]!.token_bindings = { typography: parseId("tok-type") };
    doc.components.push(
      {
        id: parseId("comp-nav"),
        name: "NavItem",
        group: "Navigation",
        root_node_id: parseId("nav-root"),
        nodes: [navRoot, navLabel],
        overrides_whitelist: ["nav-label.text.characters", "paint"],
        variant_axes: [{ name: "state", values: ["default", "active"], default_value: "default" }],
        variants: [
          { combination: { state: "default" }, properties: {} },
          {
            combination: { state: "active" },
            properties: { paint: { solid: { r: 237, g: 233, b: 254, a: 255 } } },
          },
        ],
      },
      {
        id: parseId("comp-card"),
        name: "MetricCard",
        group: "Data Display",
        root_node_id: parseId("card-root"),
        nodes: [cardRoot, cardTitle],
        overrides_whitelist: ["card-title.text.characters", "paint"],
        variant_axes: [{ name: "emphasis", values: ["standard", "highlighted"], default_value: "standard" }],
        variants: [
          { combination: { emphasis: "standard" }, properties: {} },
          {
            combination: { emphasis: "highlighted" },
            properties: { paint: { solid: { r: 254, g: 243, b: 199, a: 255 } } },
          },
        ],
      },
    );

    // Build 12 instances across the 3 component groups
    doc.manifest.pages[0]!.nodes = [];
    doc.manifest.pages[0]!.ordered_root_ids = [];
    const specs: Array<[string, string, Record<string, unknown>]> = [
      ["inst-btn-1", "comp-btn", { "btn-label.text.characters": "One" }],
      ["inst-btn-2", "comp-btn", { "btn-label.text.characters": "Two" }],
      ["inst-btn-3", "comp-btn", {}],
      ["inst-btn-4", "comp-btn", { paint: { solid: { r: 10, g: 20, b: 30, a: 255 } } }],
      ["inst-nav-1", "comp-nav", { "nav-label.text.characters": "Home" }],
      ["inst-nav-2", "comp-nav", {}],
      ["inst-nav-3", "comp-nav", {}],
      ["inst-nav-4", "comp-nav", { paint: { solid: { r: 40, g: 50, b: 60, a: 255 } } }],
      ["inst-card-1", "comp-card", { "card-title.text.characters": "MRR" }],
      ["inst-card-2", "comp-card", {}],
      ["inst-card-3", "comp-card", {}],
      ["inst-card-4", "comp-card", { paint: { solid: { r: 250, g: 204, b: 21, a: 255 } } }],
    ];
    for (const [idStr, compId, overrides] of specs) {
      const inst = makeNode(idStr, "instance", null);
      inst.paint = { kind: "none" };
      inst.component_ref = parseId(compId);
      inst.overrides = overrides;
      doc.manifest.pages[0]!.nodes.push(inst);
      doc.manifest.pages[0]!.ordered_root_ids.push(parseId(idStr));
    }

    expect(doc.components).toHaveLength(3);
    const groups = new Set(doc.components.map((c) => c.group));
    expect(groups).toEqual(new Set(["Navigation", "Actions", "Data Display"]));

    const graph = documentDependencyGraph(doc);
    const totalInstances = Object.values(graph.components).reduce((sum, ids) => sum + ids.length, 0);
    expect(totalInstances).toBe(12);
    expect(totalInstances).toBeGreaterThanOrEqual(10);
    expect(componentUsage(doc, parseId("comp-nav")).instance_ids).toHaveLength(4);
    expect(componentUsage(doc, parseId("comp-btn")).instance_ids).toHaveLength(4);
    expect(componentUsage(doc, parseId("comp-card")).instance_ids).toHaveLength(4);

    const store = new DocumentStore({ document: doc });

    // Shared typography token edit propagates across all 12 instances in 3 groups!
    const tokenPreview = store.previewBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateToken",
          id: parseId("tok-type"),
          patch: {
            value: { font_family: "Inter", font_size: 16, line_height: 24, font_weight: 600 },
          },
        },
      ],
    });
    expect(tokenPreview.ok).toBe(true);
    if (tokenPreview.ok) {
      expect(tokenPreview.value.diff.affected_instance_ids).toHaveLength(12);
    }
    expect(
      store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [
          {
            kind: "UpdateToken",
            id: parseId("tok-type"),
            patch: {
              value: { font_family: "Inter", font_size: 16, line_height: 24, font_weight: 600 },
            },
          },
        ],
      }).ok
    ).toBe(true);

    // Artwork Dark theme updates inheriting instances while preserving inst-card-4 & inst-nav-4 local paint overrides
    expect(
      store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "SetArtworkTheme", theme: "dark" }],
      }).ok
    ).toBe(true);

    const latest = store.getDocument();
    const card2 = latest.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-2")!;
    const card4 = latest.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-4")!;

    const resCard2 = resolveInstance(latest, card2, "dark");
    const resCard4 = resolveInstance(latest, card4, "dark");

    // Inheriting card-2 adopts dark tok-primary (178,169,255) and updated tok-type (font_size 16)
    expect(resCard2.resolved_nodes[0]!.effective_paint).toEqual({
      kind: "solid",
      r: 178,
      g: 169,
      b: 255,
      a: 255,
    });
    expect(resCard2.resolved_nodes[1]!.effective_typography?.font_size).toBe(16);

    // Overridden card-4 preserves local paint (250,204,21) AND adopts updated tok-type (font_size 16)
    expect(resCard4.resolved_nodes[0]!.effective_paint).toEqual({
      kind: "solid",
      r: 250,
      g: 204,
      b: 21,
      a: 255,
    });
    expect(resCard4.resolved_nodes[1]!.effective_typography?.font_size).toBe(16);
  });
});
