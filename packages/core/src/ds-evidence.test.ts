import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  explainTokenResolution,
  exportTokenExchangePackage,
  importTokenExchangePackage,
  parseId,
  planTokenMerge,
  resolveNodeLayout,
  resolveNodePaint,
  resolveToken,
  tokenTypeGraph,
  type Document,
  type Node,
  type Token,
} from "./index";

const EVIDENCE_DIR = process.env.DS_EVIDENCE_DIR;

function writeEvidence(card: string, file: string, content: string): void {
  if (!EVIDENCE_DIR) return;
  const dir = join(EVIDENCE_DIR, card);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), content, "utf8");
}

function makeNode(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "frame",
    name: overrides.name ?? idValue,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: true,
    locked: false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 120, height: 60, rotation: 0 },
    layout: overrides.layout ?? {
      kind: "column",
      gap: 4,
      padding: { top: 4, right: 4, bottom: 4, left: 4 },
      align: "start",
    },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: overrides.paint ?? { kind: "solid", r: 240, g: 240, b: 240, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: overrides.overrides ?? {},
    semantic_role: null,
    text: overrides.text ?? null,
    ...(overrides.token_bindings !== undefined ? { token_bindings: overrides.token_bindings } : {}),
  };
}

function makeDoc(
  tokens: Token[],
  nodes: Node[] = [makeNode("root")],
  projectId = "proj-ds",
  docId = "doc-ds",
): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId(docId),
      project_id: parseId(projectId),
      title: "DS Token Evidence Fixture",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes,
          ordered_root_ids: [nodes[0]!.id],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens,
    components: [],
  };
}

describe("DS evidence artifacts (generated only when DS_EVIDENCE_DIR is set)", () => {
  it("DS01 type graph and two-level base propagation", () => {
    const tokens: Token[] = [
      {
        id: parseId("tok-color-base"),
        name: "palette.ink",
        kind: { kind: "color" },
        value: { r: 24, g: 27, b: 37, a: 255 },
        alias: null,
        tier: "base",
      },
      {
        id: parseId("tok-color-semantic"),
        name: "semantic.surface",
        kind: { kind: "color" },
        value: null,
        alias: parseId("tok-color-base"),
        tier: "semantic",
        modes: {
          light: { r: 248, g: 249, b: 252, a: 255 },
          dark: { r: 24, g: 27, b: 37, a: 255 },
        },
      },
      {
        id: parseId("tok-color-component"),
        name: "component.card.fill",
        kind: { kind: "color" },
        value: null,
        alias: parseId("tok-color-semantic"),
        tier: "component",
      },
      {
        id: parseId("tok-space-base"),
        name: "space.base",
        kind: { kind: "spacing" },
        value: { value: 16, unit: "px" },
        alias: null,
        tier: "base",
      },
      {
        id: parseId("tok-space-semantic"),
        name: "semantic.gap.md",
        kind: { kind: "spacing" },
        value: 0,
        alias: parseId("tok-space-base"),
        tier: "semantic",
      },
      {
        id: parseId("tok-space-component"),
        name: "component.card.gap",
        kind: { kind: "spacing" },
        value: 0,
        alias: parseId("tok-space-semantic"),
        tier: "component",
      },
      {
        id: parseId("tok-type-base"),
        name: "type.family.body",
        kind: { kind: "typography" },
        value: { font_family: "Inter", font_size: 14, line_height: 21, font_weight: 400 },
        alias: null,
        tier: "base",
      },
      {
        id: parseId("tok-radius-base"),
        name: "radius.card",
        kind: { kind: "radius" },
        value: "0.5rem",
        alias: null,
        tier: "base",
      },
    ];
    const node = makeNode("card", {
      token_bindings: {
        fill: parseId("tok-color-component"),
        gap: parseId("tok-space-component"),
        radius: parseId("tok-radius-base"),
      },
    });
    const doc = makeDoc(tokens, [node]);
    const store = new DocumentStore({ document: doc });
    const before = {
      semantic_gap: resolveToken(store.current.tokens, parseId("tok-space-semantic"), "light"),
      component_gap: resolveToken(store.current.tokens, parseId("tok-space-component"), "light"),
      node_layout: resolveNodeLayout(store.current, node, "light"),
    };
    store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateToken",
          id: parseId("tok-space-base"),
          patch: { value: { value: 20, unit: "px" } },
        },
      ],
    });
    const after = {
      semantic_gap: resolveToken(store.current.tokens, parseId("tok-space-semantic"), "light"),
      component_gap: resolveToken(store.current.tokens, parseId("tok-space-component"), "light"),
      node_layout: resolveNodeLayout(store.current, node, "light"),
    };
    const graph = tokenTypeGraph(tokens);
    const artifact = {
      card: "DS01",
      fixture: "card with fill/gap/radius bindings and base->semantic->component spacing chain",
      tokens: tokens.map((t) => ({
        id: t.id.value,
        name: t.name,
        kind: t.kind.kind,
        tier: t.tier,
        value: t.value,
        alias: t.alias?.value ?? null,
      })),
      type_graph: graph,
      propagation: {
        base_change: { from: { value: 16, unit: "px" }, to: { value: 20, unit: "px" } },
        before,
        after,
      },
      negative_probe: {
        input: { token: "semantic.gap.md", path: "tokens[0].value", value: "150ms" },
        expected: "rejected with INVALID_FORMAT, time unit 'ms' and full token path",
        actual:
          "test ds-tokens.test.ts asserts INVALID_FORMAT, tokens[0].value, time unit 'ms', semantic.gap.md and unchanged document revision",
      },
    };
    writeEvidence("DS01", "type-graph.json", `${JSON.stringify(artifact, null, 2)}\n`);
    expect(graph.by_tier.base.length).toBe(4);
    expect(after.node_layout).toMatchObject({ kind: "column", gap: 20 });
    expect(store.undo().ok).toBe(true);
  });

  it("DS02 resolution table rows for local, mode, fallback and missing", () => {
    const tokens: Token[] = [
      {
        id: parseId("tok-surface"),
        name: "surface.card",
        kind: { kind: "color" },
        value: { r: 255, g: 255, b: 255, a: 255 },
        alias: null,
        modes: {
          light: { r: 255, g: 255, b: 255, a: 255 },
          dark: { r: 32, g: 36, b: 49, a: 255 },
        },
      },
      {
        id: parseId("tok-fallback"),
        name: "surface.fallback",
        kind: { kind: "color" },
        value: { r: 240, g: 240, b: 240, a: 255 },
        alias: null,
        modes: { light: { r: 255, g: 255, b: 255, a: 255 } },
      },
      {
        id: parseId("tok-light-only"),
        name: "surface.light_only",
        kind: { kind: "color" },
        value: null,
        alias: null,
        modes: { light: { r: 250, g: 250, b: 250, a: 255 } },
      },
      {
        id: parseId("tok-alias-light"),
        name: "semantic.light_surface",
        kind: { kind: "color" },
        value: null,
        alias: parseId("tok-light-only"),
      },
    ];
    const bound = makeNode("bound", { token_bindings: { fill: parseId("tok-surface") } });
    const local = makeNode("local", {
      parent_id: bound.id,
      token_bindings: { fill: parseId("tok-surface") },
      overrides: { paint: { kind: "solid", r: 200, g: 30, b: 30, a: 255 } },
    });
    bound.children = [local.id];
    const doc = makeDoc(tokens, [bound, local]);
    const rows = [
      {
        case: "local_override_dark",
        precedence: "local > mode",
        node_id: local.id.value,
        result: resolveNodePaint(doc, local, "dark"),
      },
      {
        case: "mode_value_dark",
        precedence: "mode",
        report: explainTokenResolution(doc.tokens, parseId("tok-surface"), "dark"),
      },
      {
        case: "mode_value_light",
        precedence: "mode",
        report: explainTokenResolution(doc.tokens, parseId("tok-surface"), "light"),
      },
      {
        case: "explicit_fallback_dark",
        precedence: "explicit fallback",
        report: explainTokenResolution(doc.tokens, parseId("tok-fallback"), "dark"),
      },
      {
        case: "missing_chain_dark",
        precedence: "missing -> error (no default black)",
        report: explainTokenResolution(doc.tokens, parseId("tok-alias-light"), "dark"),
      },
    ];
    const artifact = {
      card: "DS02",
      fixture: "surface.card modes, local node paint override, fallback-only token, light-only alias chain",
      rows,
      negative_probe: {
        input: "semantic.light_surface in dark theme (chain tok-alias-light -> tok-light-only)",
        expected: "MISSING_TOKEN_VALUE with full chain, not #000000",
        actual: explainTokenResolution(doc.tokens, parseId("tok-alias-light"), "dark"),
      },
    };
    writeEvidence("DS02", "resolution-table.json", `${JSON.stringify(artifact, null, 2)}\n`);
    expect(rows[1]).toMatchObject({ report: { ok: true, used_fallback: false } });
    expect(rows[3]).toMatchObject({ report: { ok: true, used_fallback: true, missing_theme_value: true } });
    expect(rows[4]).toMatchObject({ report: { ok: false, error: { code: "MISSING_TOKEN_VALUE" } } });
  });

  it("DS03 two exchange packages and values diff", () => {
    const tokensA: Token[] = [
      {
        id: parseId("tok-indigo"),
        name: "palette.indigo",
        kind: { kind: "color" },
        value: { r: 88, g: 73, b: 213, a: 255 },
        alias: null,
        tier: "base",
      },
      {
        id: parseId("tok-accent"),
        name: "semantic.accent",
        kind: { kind: "color" },
        value: { r: 88, g: 73, b: 213, a: 255 },
        alias: parseId("tok-indigo"),
        tier: "semantic",
        modes: {
          light: { r: 88, g: 73, b: 213, a: 255 },
          dark: { r: 178, g: 169, b: 255, a: 255 },
        },
      },
      {
        id: parseId("tok-space-base"),
        name: "space.base",
        kind: { kind: "spacing" },
        value: "1rem",
        alias: null,
        tier: "base",
      },
      {
        id: parseId("tok-gap-semantic"),
        name: "semantic.gap",
        kind: { kind: "spacing" },
        value: 0,
        alias: parseId("tok-space-base"),
        tier: "semantic",
      },
      {
        id: parseId("tok-card-gap"),
        name: "component.card.gap",
        kind: { kind: "spacing" },
        value: 0,
        alias: parseId("tok-gap-semantic"),
        tier: "component",
      },
      {
        id: parseId("tok-radius"),
        name: "radius.card",
        kind: { kind: "radius" },
        value: { value: 8, unit: "px" },
        alias: null,
        tier: "base",
      },
    ];
    const docA = makeDoc(tokensA, [makeNode("root")], "proj-a", "doc-a");
    const { package: pkgA } = exportTokenExchangePackage(docA, { theme: "light" });
    const imported = importTokenExchangePackage(JSON.parse(JSON.stringify(pkgA)));
    const projectBBase = makeDoc([], [makeNode("root")], "proj-b", "doc-b");
    const storeB = new DocumentStore({ document: projectBBase });
    const applyRes = storeB.applyBatch({
      expected_revision: storeB.getRevision(),
      operations: imported.tokens.map((token) => ({ kind: "CreateToken" as const, token })),
    });
    const { package: pkgB } = exportTokenExchangePackage(storeB.current, { theme: "light" });
    const diff: Array<Record<string, unknown>> = [];
    for (const tokenA of docA.tokens) {
      for (const theme of ["light", "dark"] as const) {
        const a = resolveToken(docA.tokens, tokenA.id, theme);
        const b = resolveToken(storeB.current.tokens, tokenA.id, theme);
        const av = a.ok ? a.value.typed : null;
        const bv = b.ok ? b.value.typed : null;
        const at = a.ok ? a.value.alias_trail.map((id) => id.value) : null;
        const bt = b.ok ? b.value.alias_trail.map((id) => id.value) : null;
        diff.push({
          id: tokenA.id.value,
          name: tokenA.name,
          theme,
          project_a: av,
          project_b: bv,
          alias_trail_a: at,
          alias_trail_b: bt,
          equal: JSON.stringify(av) === JSON.stringify(bv) && JSON.stringify(at) === JSON.stringify(bt),
        });
      }
    }
    writeEvidence("DS03", "project-a-package.json", `${JSON.stringify(pkgA, null, 2)}\n`);
    writeEvidence("DS03", "project-b-package.json", `${JSON.stringify(pkgB, null, 2)}\n`);
    writeEvidence(
      "DS03",
      "values-diff.json",
      `${JSON.stringify(
        {
          card: "DS03",
          apply_ok: applyRes.ok,
          import_errors: imported.errors,
          import_warnings: imported.warnings,
          compared_rows: diff.length,
          equal_rows: diff.filter((row) => row.equal).length,
          rows: diff,
        },
        null,
        2,
      )}\n`,
    );
    expect(applyRes.ok).toBe(true);
    expect(diff.every((row) => row.equal)).toBe(true);
  });

  it("DS04 merge ID map and conflicts", () => {
    const baseTokens: Token[] = [
      {
        id: parseId("tok-base-primary"),
        name: "primary",
        kind: { kind: "color" },
        value: { r: 17, g: 17, b: 17, a: 255 },
        alias: null,
        tier: "base",
      },
      {
        id: parseId("tok-base-semantic"),
        name: "semantic.primary",
        kind: { kind: "color" },
        value: null,
        alias: parseId("tok-base-primary"),
        tier: "semantic",
      },
    ];
    const incomingTokens: Token[] = [
      {
        id: parseId("tok-incoming-primary"),
        name: "primary",
        kind: { kind: "color" },
        value: { r: 34, g: 34, b: 34, a: 255 },
        alias: null,
        tier: "base",
      },
      {
        id: parseId("tok-incoming-semantic"),
        name: "semantic.incoming",
        kind: { kind: "color" },
        value: null,
        alias: parseId("tok-incoming-primary"),
        tier: "semantic",
      },
    ];
    const plan = planTokenMerge({
      base_tokens: baseTokens,
      incoming_tokens: incomingTokens,
      base_document_id: parseId("doc-ds"),
      incoming_label: "b",
      suffix: "-b",
    });
    const idConflictPlan = planTokenMerge({
      base_tokens: baseTokens,
      incoming_tokens: [
        {
          id: parseId("tok-base-primary"),
          name: "primary",
          kind: { kind: "color" },
          value: { r: 255, g: 0, b: 0, a: 255 },
          alias: null,
          tier: "base",
        },
      ],
      base_document_id: parseId("doc-ds"),
    });
    const artifact = {
      card: "DS04",
      base_collection: baseTokens.map((t) => ({ id: t.id.value, name: t.name, value: t.value })),
      incoming_collection: incomingTokens.map((t) => ({
        id: t.id.value,
        name: t.name,
        value: t.value,
        alias: t.alias?.value ?? null,
      })),
      id_map: plan.id_map,
      conflicts: plan.conflicts,
      entries: plan.entries,
      operation_summary: plan.operations.map((op) =>
        op.kind === "CreateToken" ? { kind: op.kind, id: op.token.id.value, name: op.token.name } : op,
      ),
      has_blocking_conflicts: plan.has_blocking_conflicts,
      id_conflict_probe: {
        has_blocking_conflicts: idConflictPlan.has_blocking_conflicts,
        conflicts: idConflictPlan.conflicts,
        operations: idConflictPlan.operations,
      },
    };
    writeEvidence("DS04", "id-map.json", `${JSON.stringify(artifact, null, 2)}\n`);
    expect(plan.conflicts[0]?.type).toBe("same_name_different_id");
    expect(plan.entries[0]?.final_name).toBe("primary-b");
    expect(idConflictPlan.has_blocking_conflicts).toBe(true);
  });
});
