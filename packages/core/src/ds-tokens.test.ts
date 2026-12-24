import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  explainTokenResolution,
  exportTokenExchangePackage,
  exportTokensToDtcg,
  importTokenExchangePackage,
  importTokensFromDtcg,
  planTokenMerge,
  tokenExchangeProfile,
  parseId,
  resolveNodeLayout,
  resolveNodePaint,
  resolveToken,
  tokenTypeGraph,
  validateStrict,
  type Document,
  type Node,
  type Token,
} from "./index";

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
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: null,
    text: overrides.text ?? null,
    ...(overrides.token_bindings !== undefined ? { token_bindings: overrides.token_bindings } : {}),
  };
}

function makeDoc(tokens: Token[], nodes: Node[] = [makeNode("root")]): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-ds"),
      project_id: parseId("proj-ds"),
      title: "DS Token Fixture",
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

describe("DS01 token types, explicit units, tiers, and type graph", () => {
  it("separates base, semantic and component spacing values and propagates a base change through two alias levels", () => {
    const base: Token = {
      id: parseId("tok-space-base"),
      name: "space.base",
      kind: { kind: "spacing" },
      value: { value: 16, unit: "px" },
      alias: null,
      tier: "base",
    };
    const semantic: Token = {
      id: parseId("tok-gap-semantic"),
      name: "semantic.gap.md",
      kind: { kind: "spacing" },
      value: 0,
      alias: parseId("tok-space-base"),
      tier: "semantic",
    };
    const component: Token = {
      id: parseId("tok-card-gap"),
      name: "component.card.gap",
      kind: { kind: "spacing" },
      value: 0,
      alias: parseId("tok-gap-semantic"),
      tier: "component",
    };
    const card = makeNode("card", {
      token_bindings: { gap: parseId("tok-card-gap") },
    });
    const doc = makeDoc([base, semantic, component], [card]);
    expect(validateStrict(doc).ok).toBe(true);

    // Explicit unit mapping: 1.5rem -> 24px canonical.
    const remToken: Token = {
      id: parseId("tok-rem"),
      name: "space.rem",
      kind: { kind: "spacing" },
      value: "1.5rem",
      alias: null,
      tier: "base",
    };
    expect(validateStrict(makeDoc([remToken])).ok).toBe(true);
    const remResolved = resolveToken([remToken], remToken.id, "light");
    expect(remResolved.ok && remResolved.value.typed).toEqual({ kind: "spacing", value: 24 });

    // Type graph records tiers and both alias hops.
    const graph = tokenTypeGraph(doc.tokens);
    expect(graph.by_tier.base.map((id) => id.value)).toEqual(["tok-space-base"]);
    expect(graph.by_tier.semantic.map((id) => id.value)).toEqual(["tok-gap-semantic"]);
    expect(graph.by_tier.component.map((id) => id.value)).toEqual(["tok-card-gap"]);
    expect(graph.edges).toEqual([
      { from: parseId("tok-gap-semantic"), to: parseId("tok-space-base"), via: "alias" },
      { from: parseId("tok-card-gap"), to: parseId("tok-gap-semantic"), via: "alias" },
    ]);
    expect(graph.nodes.find((n) => n.id.value === "tok-space-base")?.aliased_by).toEqual([
      parseId("tok-gap-semantic"),
    ]);

    const store = new DocumentStore({ document: doc });
    expect(resolveNodeLayout(store.current, card, "light")).toMatchObject({ kind: "column", gap: 16 });
    // Direct resolution of both alias levels.
    const semBefore = resolveToken(store.current.tokens, parseId("tok-gap-semantic"), "light");
    const compBefore = resolveToken(store.current.tokens, parseId("tok-card-gap"), "light");
    expect(semBefore.ok && semBefore.value.typed).toEqual({ kind: "spacing", value: 16 });
    expect(compBefore.ok && compBefore.value.typed).toEqual({ kind: "spacing", value: 16 });

    // Change only the base spacing token through the validated command API.
    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        { kind: "UpdateToken", id: base.id, patch: { value: { value: 20, unit: "px" } } },
      ],
    });
    expect(applied.ok).toBe(true);
    const semAfter = resolveToken(store.current.tokens, parseId("tok-gap-semantic"), "light");
    const compAfter = resolveToken(store.current.tokens, parseId("tok-card-gap"), "light");
    expect(semAfter.ok && semAfter.value.typed).toEqual({ kind: "spacing", value: 20 });
    expect(compAfter.ok && compAfter.value.typed).toEqual({ kind: "spacing", value: 20 });
    expect(
      resolveNodeLayout(store.current, store.current.manifest.pages[0]!.nodes[0]!, "light"),
    ).toMatchObject({ kind: "column", gap: 20 });

    // Undo/redo restore and reapply the propagated base value.
    expect(store.undo().ok).toBe(true);
    expect(
      resolveToken(store.current.tokens, parseId("tok-card-gap"), "light"),
    ).toMatchObject({ ok: true, value: { typed: { kind: "spacing", value: 16 } } });
    expect(store.redo().ok).toBe(true);
    expect(
      resolveToken(store.current.tokens, parseId("tok-card-gap"), "light"),
    ).toMatchObject({ ok: true, value: { typed: { kind: "spacing", value: 20 } } });
  });

  it("rejects time in place of length with the full token path and without mutation", () => {
    const base: Token = {
      id: parseId("tok-base"),
      name: "space.base",
      kind: { kind: "spacing" },
      value: { value: 8, unit: "px" },
      alias: null,
      tier: "base",
    };
    const semantic: Token = {
      id: parseId("tok-gap"),
      name: "semantic.gap.md",
      kind: { kind: "spacing" },
      value: 0,
      alias: parseId("tok-base"),
      tier: "semantic",
    };
    const doc = makeDoc([base, semantic]);

    const badString = validateStrict(
      makeDoc([{ ...semantic, value: "150ms", alias: null }], [makeNode("root")]),
    );
    expect(badString.ok).toBe(false);
    if (!badString.ok) {
      expect(badString.error.code).toBe("INVALID_FORMAT");
      expect(badString.error.message).toContain("tokens[0].value");
      expect(badString.error.message).toContain("time unit 'ms'");
      expect(badString.error.message).toContain("semantic.gap.md");
    }

    const badObject = validateStrict(
      makeDoc([base, { ...semantic, value: { value: 150, unit: "ms" }, alias: null }]),
    );
    expect(badObject.ok).toBe(false);
    if (!badObject.ok) {
      expect(badObject.error.code).toBe("INVALID_FORMAT");
      expect(badObject.error.message).toContain("tokens[1].value");
      expect(badObject.error.message).toContain("semantic.gap.md");
      expect(badObject.error.message).toContain("time unit 'ms'");
    }

    // Unsupported unit and base-tier alias are rejected too.
    const badUnit = validateStrict(makeDoc([{ ...base, value: "12vh" }]));
    expect(badUnit.ok).toBe(false);
    const baseAlias = validateStrict(
      makeDoc([{ ...base, alias: parseId("tok-gap") }, { ...semantic, alias: null }]),
    );
    expect(baseAlias.ok).toBe(false);
    if (!baseAlias.ok) expect(baseAlias.error.code).toBe("TIER_VIOLATION");

    // Command API rejects the time value atomically and keeps the last valid content.
    const store = new DocumentStore({ document: doc });
    const revision = store.getRevision();
    const bad = store.applyBatch({
      expected_revision: revision,
      operations: [
        { kind: "UpdateToken", id: semantic.id, patch: { value: "150ms", alias: null } },
      ],
    });
    expect(bad.ok).toBe(false);
    expect(store.getRevision()).toBe(revision);
    expect(store.current.tokens).toEqual(doc.tokens);

    // DTCG import rejects time dimensions and reports the full DTCG path.
    const imported = importTokensFromDtcg({
      space: {
        slow: { $type: "dimension", $value: "150ms" },
      },
    });
    expect(imported.tokens).toEqual([]);
    expect(
      imported.warnings.some(
        (w) =>
          w.code === "UNSUPPORTED_DTCG_VALUE" &&
          w.path === "space.slow" &&
          w.message.includes("time unit 'ms'"),
      ),
    ).toBe(true);
  });
});

describe("DS02 mode inheritance precedence and missing-value reporting", () => {
  it("changes only the dark mode of one token while local overrides and other tokens stay unchanged", () => {
    const white: Token = {
      id: parseId("tok-white"),
      name: "palette.white",
      kind: { kind: "color" },
      value: { r: 255, g: 255, b: 255, a: 255 },
      alias: null,
    };
    const ink: Token = {
      id: parseId("tok-ink"),
      name: "palette.ink",
      kind: { kind: "color" },
      value: { r: 24, g: 27, b: 37, a: 255 },
      alias: null,
    };
    const surface: Token = {
      id: parseId("tok-surface"),
      name: "surface.card",
      kind: { kind: "color" },
      value: { r: 255, g: 255, b: 255, a: 255 },
      alias: null,
      modes: {
        light: { r: 255, g: 255, b: 255, a: 255 },
        dark: { r: 32, g: 36, b: 49, a: 255 },
      },
    };
    const accent: Token = {
      id: parseId("tok-accent"),
      name: "accent.action",
      kind: { kind: "color" },
      value: { r: 88, g: 73, b: 213, a: 255 },
      alias: null,
      modes: {
        light: { r: 88, g: 73, b: 213, a: 255 },
        dark: { r: 178, g: 169, b: 255, a: 255 },
      },
    };
    const bound = makeNode("bound", { token_bindings: { fill: parseId("tok-surface") } });
    const local = makeNode("local", {
      parent_id: bound.id,
      token_bindings: { fill: parseId("tok-surface") },
      overrides: { paint: { kind: "solid", r: 200, g: 30, b: 30, a: 255 } },
    });
    const accentNode = makeNode("accent-node", {
      parent_id: bound.id,
      token_bindings: { fill: parseId("tok-accent") },
    });
    bound.children = [local.id, accentNode.id];
    const doc = makeDoc([white, ink, surface, accent], [bound, local, accentNode]);
    expect(validateStrict(doc).ok).toBe(true);

    const store = new DocumentStore({ document: doc });
    expect(resolveNodePaint(store.current, bound, "dark")).toEqual({
      kind: "solid",
      r: 32,
      g: 36,
      b: 49,
      a: 255,
    });
    expect(resolveNodePaint(store.current, local, "dark")).toEqual({
      kind: "solid",
      r: 200,
      g: 30,
      b: 30,
      a: 255,
    });
    expect(resolveNodePaint(store.current, accentNode, "dark")).toEqual({
      kind: "solid",
      r: 178,
      g: 169,
      b: 255,
      a: 255,
    });

    // Change only dark mode of surface.card through UpdateToken.
    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateToken",
          id: surface.id,
          patch: {
            modes: {
              light: { r: 255, g: 255, b: 255, a: 255 },
              dark: { r: 10, g: 12, b: 20, a: 255 },
            },
          },
        },
      ],
    });
    expect(applied.ok).toBe(true);
    expect(resolveNodePaint(store.current, bound, "dark")).toEqual({
      kind: "solid",
      r: 10,
      g: 12,
      b: 20,
      a: 255,
    });
    // Light mode of the same token did not change.
    expect(resolveNodePaint(store.current, bound, "light")).toEqual({
      kind: "solid",
      r: 255,
      g: 255,
      b: 255,
      a: 255,
    });
    // Local node override still wins over the dark mode token value.
    expect(resolveNodePaint(store.current, local, "dark")).toEqual({
      kind: "solid",
      r: 200,
      g: 30,
      b: 30,
      a: 255,
    });
    // Other tokens remain unchanged in both themes.
    expect(resolveNodePaint(store.current, accentNode, "dark")).toEqual({
      kind: "solid",
      r: 178,
      g: 169,
      b: 255,
      a: 255,
    });
    expect(resolveNodePaint(store.current, accentNode, "light")).toEqual({
      kind: "solid",
      r: 88,
      g: 73,
      b: 213,
      a: 255,
    });

    // Resolution table shows mode precedence and explicit fallback.
    const darkReport = explainTokenResolution(store.current.tokens, surface.id, "dark");
    expect(darkReport.ok).toBe(true);
    expect(darkReport.used_fallback).toBe(false);
    expect(darkReport.rows).toEqual([
      {
        id: surface.id,
        name: "surface.card",
        source: "mode",
        action: "value",
        value: { kind: "color", value: { r: 10, g: 12, b: 20, a: 255 } },
      },
    ]);

    // Undo restores the previous dark mode without touching light or other tokens.
    expect(store.undo().ok).toBe(true);
    expect(resolveNodePaint(store.current, bound, "dark")).toEqual({
      kind: "solid",
      r: 32,
      g: 36,
      b: 49,
      a: 255,
    });
  });

  it("reports MISSING_TOKEN_VALUE across the whole chain instead of defaulting to black", () => {
    // Mode-only token: valid because light mode has a value, but dark has no value or fallback.
    const modeOnly: Token = {
      id: parseId("tok-light-only"),
      name: "surface.light_only",
      kind: { kind: "color" },
      value: null,
      alias: null,
      modes: { light: { r: 250, g: 250, b: 250, a: 255 } },
    };
    const semanticAlias: Token = {
      id: parseId("tok-alias-light"),
      name: "semantic.surface",
      kind: { kind: "color" },
      value: null,
      alias: parseId("tok-light-only"),
    };
    const node = makeNode("bound", { token_bindings: { fill: parseId("tok-alias-light") } });
    const doc = makeDoc([modeOnly, semanticAlias], [node]);
    expect(validateStrict(doc).ok).toBe(true);

    const light = explainTokenResolution(doc.tokens, semanticAlias.id, "light");
    expect(light.ok).toBe(true);
    expect(light.trail.map((id) => id.value)).toEqual(["tok-alias-light", "tok-light-only"]);
    expect(light.rows.map((r) => `${r.source}:${r.action}`)).toEqual([
      "explicit_fallback:alias",
      "mode:value",
    ]);
    expect(light.value).toEqual({ kind: "color", value: { r: 250, g: 250, b: 250, a: 255 } });

    // Dark mode: the chain ends without a value; report error with full chain, not #000000.
    const dark = explainTokenResolution(doc.tokens, semanticAlias.id, "dark");
    expect(dark.ok).toBe(false);
    expect(dark.error?.code).toBe("MISSING_TOKEN_VALUE");
    expect(dark.error?.message).toContain("tok-alias-light -> tok-light-only");
    expect(dark.error?.message).toContain("surface.light_only");
    expect(dark.rows.map((r) => `${r.source}:${r.action}`)).toEqual([
      "explicit_fallback:alias",
      "missing:missing",
    ]);

    const darkResolve = resolveToken(doc.tokens, parseId("tok-alias-light"), "dark");
    expect(darkResolve.ok).toBe(false);
    if (!darkResolve.ok) {
      expect(darkResolve.error.code).toBe("MISSING_TOKEN_VALUE");
      expect(darkResolve.error.message).toContain("tok-alias-light -> tok-light-only");
    }

    // A token with only dark mode rejects light resolution too; no implicit black fallback.
    const darkOnly: Token = {
      id: parseId("tok-dark-only"),
      name: "surface.dark_only",
      kind: { kind: "color" },
      value: null,
      alias: null,
      modes: { dark: { r: 16, g: 16, b: 16, a: 255 } },
    };
    const lightOnDarkOnly = resolveToken([darkOnly], darkOnly.id, "light");
    expect(lightOnDarkOnly.ok).toBe(false);
    if (!lightOnDarkOnly.ok) {
      expect(lightOnDarkOnly.error.code).toBe("MISSING_TOKEN_VALUE");
    }

    // Explicit top-level fallback still wins when active mode is absent.
    const fallbackToken: Token = {
      id: parseId("tok-fallback"),
      name: "surface.fallback",
      kind: { kind: "color" },
      value: { r: 240, g: 240, b: 240, a: 255 },
      alias: null,
      modes: { light: { r: 255, g: 255, b: 255, a: 255 } },
    };
    const fallbackReport = explainTokenResolution([fallbackToken], fallbackToken.id, "dark");
    expect(fallbackReport.ok).toBe(true);
    expect(fallbackReport.used_fallback).toBe(true);
    expect(fallbackReport.missing_theme_value).toBe(true);
    expect(fallbackReport.value).toEqual({ kind: "color", value: { r: 240, g: 240, b: 240, a: 255 } });
    expect(fallbackReport.rows[0]?.source).toBe("explicit_fallback");

    // Invalid token with neither alias, value nor modes is still rejected by validation.
    const emptyToken: Token = {
      id: parseId("tok-empty"),
      name: "surface.empty",
      kind: { kind: "color" },
      value: null,
      alias: null,
    };
    expect(validateStrict(makeDoc([emptyToken])).ok).toBe(false);
  });
});


describe("DS03 token exchange profile, aliases, groups, units, and unknown extensions", () => {
  it("moves a token library with aliases between two projects and compares resolved values", () => {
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
        id: parseId("tok-body"),
        name: "type.body",
        kind: { kind: "typography" },
        value: { font_family: "Inter", font_size: 14, line_height: 21, font_weight: 400 },
        alias: null,
        tier: "semantic",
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
    const docA = makeDoc(tokensA);
    expect(validateStrict(docA).ok).toBe(true);

    const { package: pkgA } = exportTokenExchangePackage(docA, { theme: "light" });
    // Two serialized packages: package A and package B (project B empty before import).
    const pkgAJson = JSON.stringify(pkgA, null, 2);
    const parsedPkgA = JSON.parse(pkgAJson) as unknown;
    expect(pkgA.profile).toBe("layouthero.tokens.exchange");
    expect(pkgA.version).toBe(1);
    expect(pkgA.profile_definition).toEqual(tokenExchangeProfile());
    expect(pkgA.stats.token_count).toBe(7);
    expect(pkgA.stats.alias_count).toBe(3);
    expect(pkgA.stats.groups).toEqual(["component", "palette", "radius", "semantic", "space", "type"]);
    expect(pkgA.stats.tiers).toEqual({ base: 3, semantic: 3, component: 1 });

    const imported = importTokenExchangePackage(parsedPkgA);
    expect(imported.errors).toEqual([]);
    expect(imported.tokens.length).toBe(tokensA.length);
    expect(imported.source?.project_id).toBe("proj-ds");
    expect(imported.theme).toBe("light");
    expect(pkgA.warnings.some((w) => w.code === "THEME_MODES_SUBSET")).toBe(true);

    // Project B starts empty; import creates tokens through validated command API.
    const docBBase = makeDoc([]);
    const projectB: Document = {
      ...docBBase,
      manifest: { ...docBBase.manifest, project_id: parseId("proj-b"), document_id: parseId("doc-b") },
    };
    const storeB = new DocumentStore({ document: projectB });
    const applied = storeB.applyBatch({
      expected_revision: storeB.getRevision(),
      operations: imported.tokens.map((token) => ({ kind: "CreateToken" as const, token })),
    });
    expect(applied.ok).toBe(true);
    expect(validateStrict(storeB.current).ok).toBe(true);
    const { package: pkgB } = exportTokenExchangePackage(storeB.current, { theme: "light" });

    // Compare values, alias chains, tiers and extensions for both themes.
    const diff: Array<Record<string, unknown>> = [];
    for (const tokenA of docA.tokens) {
      const tokenB = storeB.current.tokens.find((t) => t.id.value === tokenA.id.value);
      expect(tokenB).toBeDefined();
      for (const theme of ["light", "dark"] as const) {
        const a = resolveToken(docA.tokens, tokenA.id, theme);
        const b = resolveToken(storeB.current.tokens, tokenA.id, theme);
        expect(a.ok).toBe(true);
        expect(b.ok).toBe(true);
        if (a.ok && b.ok) {
          if (JSON.stringify(a.value.typed) !== JSON.stringify(b.value.typed)) {
            diff.push({ id: tokenA.id.value, theme, a: a.value.typed, b: b.value.typed });
          }
          expect(a.value.typed).toEqual(b.value.typed);
          expect(a.value.alias_trail).toEqual(b.value.alias_trail);
        }
      }
      expect(tokenB?.name).toBe(tokenA.name);
      expect(tokenB?.tier).toBe(tokenA.tier);
    }
    expect(diff).toEqual([]);
    expect(pkgB.source.project_id).toBe("proj-b");
    expect(pkgB.stats.token_count).toBe(pkgA.stats.token_count);
    expect(pkgB.stats.alias_count).toBe(pkgA.stats.alias_count);
    expect(pkgB.stats.tiers).toEqual(pkgA.stats.tiers);
    expect(pkgB.stats.groups).toEqual(pkgA.stats.groups);
    // Selected values explicitly compared.
    const compGapA = resolveToken(docA.tokens, parseId("tok-card-gap"), "light");
    const compGapB = resolveToken(storeB.current.tokens, parseId("tok-card-gap"), "light");
    expect(compGapA.ok && compGapA.value.typed).toEqual({ kind: "spacing", value: 16 });
    expect(compGapB.ok && compGapB.value.typed).toEqual({ kind: "spacing", value: 16 });
    const accentDarkA = resolveToken(docA.tokens, parseId("tok-accent"), "dark");
    const accentDarkB = resolveToken(storeB.current.tokens, parseId("tok-accent"), "dark");
    expect(accentDarkA.ok && accentDarkA.value.typed).toEqual({
      kind: "color",
      value: { r: 178, g: 169, b: 255, a: 255 },
    });
    expect(accentDarkB.ok && accentDarkB.value.typed).toEqual({
      kind: "color",
      value: { r: 178, g: 169, b: 255, a: 255 },
    });
  });

  it("preserves unknown extensions or aborts with a loss report, and maps rem units", () => {
    // Unit mapping rem -> px (base 16).
    const mapped = importTokensFromDtcg({
      space: { sm: { $type: "dimension", $value: "0.5rem" } },
    });
    expect(mapped.errors).toEqual([]);
    expect(mapped.tokens[0]?.value).toBe(8);
    expect(
      mapped.warnings.some(
        (w) =>
          w.code === "UNIT_MAPPED" &&
          w.path === "space.sm" &&
          w.message.includes("rem -> px (factor 16)"),
      ),
    ).toBe(true);

    const withUnknown = {
      color: {
        brand: {
          $type: "color",
          $value: "#112233",
          $extensions: {
            "com.layouthero": { id: "tok-brand", kind: "color" },
            "com.acme": { chart: 1, note: "keep-me" },
            "com.other": { enabled: true },
          },
        },
      },
    };

    // Preserve: unknown extensions stay on the token and re-export intact.
    const preserved = importTokensFromDtcg(withUnknown);
    expect(preserved.errors).toEqual([]);
    expect(preserved.tokens.length).toBe(1);
    expect(preserved.tokens[0]?.extensions).toEqual({
      "com.acme": { chart: 1, note: "keep-me" },
      "com.other": { enabled: true },
    });
    expect(preserved.warnings.filter((w) => w.code === "EXTENSION_PRESERVED").length).toBe(2);
    const reexport = exportTokensToDtcg(makeDoc(preserved.tokens));
    const brandLeaf = (reexport.dtcg.color as Record<string, Record<string, unknown>>).brand;
    const extensions = brandLeaf!.$extensions as Record<string, unknown>;
    expect(extensions["com.acme"]).toEqual({ chart: 1, note: "keep-me" });
    expect(extensions["com.other"]).toEqual({ enabled: true });
    expect(extensions["com.layouthero"]).toEqual({ id: "tok-brand", kind: "color" });

    // Abort: loss report lists the unknown extensions and returns no tokens.
    const aborted = importTokensFromDtcg(withUnknown, { unknown_extensions: "abort" });
    expect(aborted.tokens).toEqual([]);
    const lossReports = aborted.errors.filter((e) => e.code === "LOSS_REPORT");
    expect(lossReports.length).toBe(2);
    expect(lossReports.some((e) => e.path === "color.brand" && e.message.includes("com.acme"))).toBe(
      true,
    );
    expect(lossReports.some((e) => e.message.includes("com.other"))).toBe(true);

    // Strict loss report also aborts on unsupported DTCG types instead of partial import.
    const strict = importTokensFromDtcg(
      {
        fx: { elevation: { $type: "shadow", $value: { color: "#000" } } },
        color: { ok: { $type: "color", $value: "#ffffff" } },
      },
      { strict_loss_report: true },
    );
    expect(strict.tokens).toEqual([]);
    expect(strict.errors.some((e) => e.code === "LOSS_REPORT" && e.path === "fx.elevation")).toBe(
      true,
    );

    // Group-level unknown extension cannot be preserved: reported as loss; abort in abort mode.
    const groupExt = {
      palette: {
        $extensions: { "com.acme": { group: true } },
        brand: { $type: "color", $value: "#000000" },
      },
    };
    const groupPreserve = importTokensFromDtcg(groupExt);
    expect(groupPreserve.tokens.length).toBe(1);
    expect(groupPreserve.warnings.some((w) => w.code === "EXTENSION_LOSS" && w.path === "palette")).toBe(
      true,
    );
    const groupAbort = importTokensFromDtcg(groupExt, { unknown_extensions: "abort" });
    expect(groupAbort.tokens).toEqual([]);
    expect(groupAbort.errors.some((e) => e.code === "LOSS_REPORT" && e.path === "palette")).toBe(true);

    // Package profile/version validation.
    const badPackage = importTokenExchangePackage({ profile: "other", version: 99, dtcg: {} });
    expect(badPackage.tokens).toEqual([]);
    expect(badPackage.errors.map((e) => e.code)).toContain("UNSUPPORTED_PROFILE");
    expect(badPackage.errors.map((e) => e.code)).toContain("UNSUPPORTED_VERSION");
  });
});


describe("DS04 token collection merge, conflicts, and cancel safety", () => {
  function baseMergeDoc(): { doc: Document; bound: Node } {
    const primary: Token = {
      id: parseId("tok-base-primary"),
      name: "primary",
      kind: { kind: "color" },
      value: { r: 17, g: 17, b: 17, a: 255 },
      alias: null,
      tier: "base",
    };
    const semantic: Token = {
      id: parseId("tok-base-semantic"),
      name: "semantic.primary",
      kind: { kind: "color" },
      value: null,
      alias: parseId("tok-base-primary"),
      tier: "semantic",
    };
    const bound = makeNode("bound", { token_bindings: { fill: parseId("tok-base-primary") } });
    return { doc: makeDoc([primary, semantic], [bound]), bound };
  }

  it("merges two collections that both define primary with different values by renaming and exposes the ID map", () => {
    const { doc } = baseMergeDoc();
    const incoming: Token[] = [
      {
        id: parseId("tok-import-primary"),
        name: "primary",
        kind: { kind: "color" },
        value: { r: 34, g: 34, b: 34, a: 255 },
        alias: null,
        tier: "base",
      },
      {
        id: parseId("tok-import-semantic"),
        name: "semantic.incoming",
        kind: { kind: "color" },
        value: null,
        alias: parseId("tok-import-primary"),
        tier: "semantic",
      },
      // Same ID + identical definition is a no-op, distinct from name collisions.
      {
        id: parseId("tok-base-primary"),
        name: "primary",
        kind: { kind: "color" },
        value: { r: 17, g: 17, b: 17, a: 255 },
        alias: null,
        tier: "base",
      },
    ];

    const plan = planTokenMerge({
      base_tokens: doc.tokens,
      incoming_tokens: incoming,
      base_document_id: doc.manifest.document_id,
      incoming_label: "b",
      suffix: "-b",
    });
    expect(plan.has_blocking_conflicts).toBe(false);
    expect(plan.conflicts.length).toBe(1);
    const conflict = plan.conflicts[0]!;
    expect(conflict.type).toBe("same_name_different_id");
    expect(conflict.base_id.value).toBe("tok-base-primary");
    expect(conflict.incoming_id.value).toBe("tok-import-primary");
    expect(conflict.differences).toEqual(["value"]);
    expect(conflict.message).toContain("primary-b");

    const byId = new Map(plan.entries.map((e) => [e.incoming_id.value, e]));
    expect(byId.get("tok-base-primary")?.kind).toBe("identical_by_id");
    expect(byId.get("tok-base-primary")?.action).toBe("none");
    expect(byId.get("tok-import-primary")?.kind).toBe("renamed_by_name_conflict");
    expect(byId.get("tok-import-primary")?.final_name).toBe("primary-b");
    expect(byId.get("tok-import-primary")?.action).toBe("create");
    expect(byId.get("tok-import-semantic")?.kind).toBe("add");
    expect(byId.get("tok-import-semantic")?.final_name).toBe("semantic.incoming");

    // ID map distinguishes ID identity from name compatibility.
    expect(plan.id_map).toEqual([
      {
        incoming_id: parseId("tok-import-primary"),
        final_id: parseId("tok-import-primary"),
        incoming_name: "primary",
        final_name: "primary-b",
        outcome: "renamed_by_name_conflict",
      },
      {
        incoming_id: parseId("tok-import-semantic"),
        final_id: parseId("tok-import-semantic"),
        incoming_name: "semantic.incoming",
        final_name: "semantic.incoming",
        outcome: "add",
      },
      {
        incoming_id: parseId("tok-base-primary"),
        final_id: parseId("tok-base-primary"),
        incoming_name: "primary",
        final_name: "primary",
        outcome: "identical_by_id",
      },
    ]);
    expect(plan.operations.map((op) => (op.kind === "CreateToken" ? op.token.name : op.kind))).toEqual([
      "primary-b",
      "semantic.incoming",
    ]);

    const store = new DocumentStore({ document: doc });
    const preview = store.previewBatch({
      expected_revision: store.getRevision(),
      operations: plan.operations,
    });
    expect(preview.ok).toBe(true);
    const applied = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: plan.operations,
    });
    expect(applied.ok).toBe(true);
    expect(validateStrict(store.current).ok).toBe(true);

    // Base token, its node binding and alias chain stay on the original ID/name.
    const basePrimary = store.current.tokens.find((t) => t.id.value === "tok-base-primary");
    const importedPrimary = store.current.tokens.find((t) => t.id.value === "tok-import-primary");
    expect(basePrimary?.name).toBe("primary");
    expect(importedPrimary?.name).toBe("primary-b");
    expect(resolveNodePaint(store.current, store.current.manifest.pages[0]!.nodes[0]!, "light")).toEqual({
      kind: "solid",
      r: 17,
      g: 17,
      b: 17,
      a: 255,
    });
    const baseAliasRes = resolveToken(store.current.tokens, parseId("tok-base-semantic"), "light");
    expect(baseAliasRes.ok && baseAliasRes.value.alias_trail.map((id) => id.value)).toEqual([
      "tok-base-semantic",
      "tok-base-primary",
    ]);
    const incomingAliasRes = resolveToken(
      store.current.tokens,
      parseId("tok-import-semantic"),
      "light",
    );
    expect(incomingAliasRes.ok && incomingAliasRes.value.typed).toEqual({
      kind: "color",
      value: { r: 34, g: 34, b: 34, a: 255 },
    });

    // Undo/redo through the command API.
    expect(store.undo().ok).toBe(true);
    expect(store.current.tokens.length).toBe(2);
    expect(store.redo().ok).toBe(true);
    expect(store.current.tokens.length).toBe(4);
  });

  it("cancelling a merge leaves references unchanged and blocks conflicting IDs", () => {
    const { doc } = baseMergeDoc();
    const snapshot = JSON.stringify(doc);
    const incoming: Token[] = [
      {
        id: parseId("tok-import-primary"),
        name: "primary",
        kind: { kind: "color" },
        value: { r: 34, g: 34, b: 34, a: 255 },
        alias: null,
        tier: "base",
      },
    ];
    const plan = planTokenMerge({
      base_tokens: doc.tokens,
      incoming_tokens: incoming,
      base_document_id: doc.manifest.document_id,
      incoming_label: "b",
    });
    // Planning is pure: the input document is byte-for-byte unchanged.
    expect(JSON.stringify(doc)).toBe(snapshot);

    // Preview then cancel: document, revision and all references stay unchanged.
    const store = new DocumentStore({ document: doc });
    const revisionBefore = store.getRevision();
    const preview = store.previewBatch({
      expected_revision: revisionBefore,
      operations: plan.operations,
    });
    expect(preview.ok).toBe(true);
    // Cancel = discard preview plan without applying it.
    expect(store.getRevision()).toBe(revisionBefore);
    expect(store.current.tokens.map((t) => `${t.id.value}:${t.name}`)).toEqual([
      "tok-base-primary:primary",
      "tok-base-semantic:semantic.primary",
    ]);
    expect(store.current.manifest.pages[0]!.nodes[0]!.token_bindings?.fill?.value).toBe(
      "tok-base-primary",
    );
    expect(resolveNodePaint(store.current, store.current.manifest.pages[0]!.nodes[0]!, "light")).toEqual({
      kind: "solid",
      r: 17,
      g: 17,
      b: 17,
      a: 255,
    });
    const aliasBefore = resolveToken(store.current.tokens, parseId("tok-base-semantic"), "light");
    expect(aliasBefore.ok && aliasBefore.value.alias_trail.map((id) => id.value)).toEqual([
      "tok-base-semantic",
      "tok-base-primary",
    ]);
    expect(JSON.stringify(store.current)).toBe(snapshot);

    // Same ID with different value is an ID conflict, not a rename; it is blocked.
    const idConflictIncoming: Token[] = [
      {
        id: parseId("tok-base-primary"),
        name: "primary",
        kind: { kind: "color" },
        value: { r: 255, g: 0, b: 0, a: 255 },
        alias: null,
        tier: "base",
      },
    ];
    const conflictPlan = planTokenMerge({
      base_tokens: doc.tokens,
      incoming_tokens: idConflictIncoming,
      base_document_id: doc.manifest.document_id,
    });
    expect(conflictPlan.has_blocking_conflicts).toBe(true);
    expect(conflictPlan.operations).toEqual([]);
    expect(conflictPlan.entries[0]?.kind).toBe("id_conflict");
    expect(conflictPlan.entries[0]?.action).toBe("blocked");
    expect(conflictPlan.conflicts[0]?.type).toBe("same_id_different_content");
    expect(conflictPlan.conflicts[0]?.differences).toEqual(["value"]);
    expect(JSON.stringify(doc)).toBe(snapshot);
  });
});

describe("DS01 stage 3: UpdateToken can change and clear the tier", () => {
  const spacingToken = (tier?: "base" | "semantic" | "component"): Token => ({
    id: parseId("tok-tier"),
    name: "space.tier",
    kind: { kind: "spacing" },
    value: 8,
    alias: null,
    ...(tier ? { tier } : {}),
  });

  it("sets, changes and clears the tier in one revision each; undo restores", () => {
    const store = new DocumentStore({ document: makeDoc([spacingToken()]) });
    const apply = (tier: "base" | "semantic" | null) =>
      store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "UpdateToken", id: parseId("tok-tier"), patch: { tier } }],
      });
    const r0 = store.getRevision();
    expect(apply("base").ok).toBe(true);
    expect(store.current.tokens[0]!.tier).toBe("base");
    expect(store.getRevision()).toBe(r0 + 1);
    expect(apply("semantic").ok).toBe(true);
    expect(store.current.tokens[0]!.tier).toBe("semantic");
    expect(apply(null).ok).toBe(true);
    expect("tier" in store.current.tokens[0]!).toBe(false);
    store.undo();
    expect(store.current.tokens[0]!.tier).toBe("semantic");
  });

  it("rejects an unknown tier and keeps the document unchanged", () => {
    const store = new DocumentStore({ document: makeDoc([spacingToken("base")]) });
    const revision = store.getRevision();
    const bad = store.applyBatch({
      expected_revision: revision,
      operations: [
        { kind: "UpdateToken", id: parseId("tok-tier"), patch: { tier: "weird" as unknown as "base" } },
      ],
    });
    expect(bad.ok).toBe(false);
    expect(store.getRevision()).toBe(revision);
    expect(store.current.tokens[0]!.tier).toBe("base");
  });
});

describe("DS04 stage 3: same-ID conflict resolutions", () => {
  const color = (id: string, name: string, v: number, extra: Partial<Token> = {}): Token => ({
    id: parseId(id),
    name,
    kind: { kind: "color" },
    value: { r: v, g: v, b: v, a: 255 },
    alias: null,
    ...extra,
  });
  const base = [color("tok-a", "primary", 10), color("tok-b", "other", 90)];

  it("blocks unresolved conflicts, as before", () => {
    const plan = planTokenMerge({ base_tokens: base, incoming_tokens: [color("tok-a", "primary", 20)] });
    expect(plan.has_blocking_conflicts).toBe(true);
    expect(plan.operations).toEqual([]);
    expect(plan.entries[0]!.resolution).toBeNull();
  });

  it("keep_base: no operation and nothing blocks", () => {
    const plan = planTokenMerge({
      base_tokens: base,
      incoming_tokens: [color("tok-a", "primary", 20)],
      resolutions: { "tok-a": "keep_base" },
    });
    expect(plan.has_blocking_conflicts).toBe(false);
    expect(plan.operations).toEqual([]);
    expect(plan.entries[0]).toMatchObject({ action: "none", resolution: "keep_base" });
  });

  it("replace: one UpdateToken carrying the incoming definition; applies in one revision and undoes", () => {
    const doc = makeDoc(base);
    const plan = planTokenMerge({
      base_tokens: doc.tokens,
      incoming_tokens: [color("tok-a", "primary", 20, { tier: "base" })],
      resolutions: { "tok-a": "replace" },
    });
    expect(plan.has_blocking_conflicts).toBe(false);
    expect(plan.operations).toHaveLength(1);
    expect(plan.operations[0]!.kind).toBe("UpdateToken");
    const store = new DocumentStore({ document: doc });
    const r = store.getRevision();
    expect(store.applyBatch({ expected_revision: r, operations: plan.operations }).ok).toBe(true);
    expect(store.getRevision()).toBe(r + 1);
    expect(store.current.tokens[0]!.value).toEqual({ r: 20, g: 20, b: 20, a: 255 });
    expect(store.current.tokens[0]!.tier).toBe("base");
    store.undo();
    expect(store.current.tokens[0]!.value).toEqual({ r: 10, g: 10, b: 10, a: 255 });
  });

  it("replace is refused (still blocking) when the kind differs", () => {
    const incoming: Token = { id: parseId("tok-a"), name: "primary", kind: { kind: "spacing" }, value: 4, alias: null };
    const plan = planTokenMerge({
      base_tokens: base,
      incoming_tokens: [incoming],
      resolutions: { "tok-a": "replace" },
    });
    expect(plan.has_blocking_conflicts).toBe(true);
    expect(plan.conflicts[0]!.message).toContain("rejected");
  });

  it("import_copy: fresh id, suffixed name, aliases of other incoming tokens follow the copy", () => {
    const aliasTok: Token = {
      id: parseId("tok-c"),
      name: "semantic.c",
      kind: { kind: "color" },
      value: null,
      alias: parseId("tok-a"),
    };
    const plan = planTokenMerge({
      base_tokens: base,
      incoming_tokens: [color("tok-a", "primary", 20), aliasTok],
      resolutions: { "tok-a": "import_copy" },
      suffix: "-in",
    });
    expect(plan.has_blocking_conflicts).toBe(false);
    const copy = plan.operations[0]!;
    expect(copy.kind === "CreateToken" && copy.token.id.value).not.toBe("tok-a");
    expect(copy.kind === "CreateToken" && copy.token.name).toBe("primary-in");
    const alias = plan.operations[1]!;
    expect(alias.kind === "CreateToken" && alias.token.alias?.value).toBe(
      copy.kind === "CreateToken" ? copy.token.id.value : "?",
    );
    const store = new DocumentStore({ document: makeDoc(base) });
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations }).ok).toBe(true);
    expect(store.current.tokens).toHaveLength(4);
  });
});
