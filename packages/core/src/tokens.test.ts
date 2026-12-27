import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  PINNED_FONT_ID,
  contrastRatio,
  effectiveArtworkTheme,
  exportTokensToDtcg,
  fromJson,
  importTokensFromDtcg,
  parseId,
  resolveNodeLayout,
  resolveNodePaint,
  resolveNodeCorners,
  resolveNodeRadius,
  resolveNodeTypography,
  resolveToken,
  tokenResolver,
  toJson,
  tokenUsage,
  validateStrict,
  wouldCreateAliasCycle,
  type Document,
  type Node,
  type Token,
} from "./index";

function makeNode(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? idValue,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: true,
    locked: false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 120, height: 60, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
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
      document_id: parseId("doc-tokens"),
      project_id: parseId("proj-tokens"),
      title: "Token Fixture",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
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

describe("M2-03 + C2-02 typed design tokens, aliases, themes, and DTCG", () => {
  it("validates typed color, typography, spacing, and radius tokens and rejects invalid values", () => {
    const validTokens: Token[] = [
      {
        id: parseId("tok-color"),
        name: "color.brand",
        kind: { kind: "color" },
        value: { r: 88, g: 73, b: 213, a: 255 },
        alias: null,
      },
      {
        id: parseId("tok-type"),
        name: "type.heading",
        kind: { kind: "typography" },
        value: {
          font_family: "Inter",
          font_size: 24,
          line_height: 32,
          font_weight: 700,
          letter_spacing: -0.5,
        },
        alias: null,
      },
      {
        id: parseId("tok-space"),
        name: "space.md",
        kind: { kind: "spacing" },
        value: 16,
        alias: null,
      },
      {
        id: parseId("tok-radius"),
        name: "radius.card",
        kind: { kind: "radius" },
        value: 12,
        alias: null,
      },
    ];
    const doc = makeDoc(validTokens);
    expect(validateStrict(doc).ok).toBe(true);
    expect(fromJson(toJson(doc))).toEqual(doc);

    // Invalid negative spacing
    const negSpace = makeDoc([
      {
        id: parseId("tok-neg"),
        name: "space.bad",
        kind: { kind: "spacing" },
        value: -4,
        alias: null,
      },
    ]);
    const negRes = validateStrict(negSpace);
    expect(negRes.ok).toBe(false);
    if (!negRes.ok) expect(negRes.error.code).toBe("INVALID_FORMAT");

    // Invalid negative radius
    const negRadius = makeDoc([
      {
        id: parseId("tok-neg-r"),
        name: "radius.bad",
        kind: { kind: "radius" },
        value: -1,
        alias: null,
      },
    ]);
    expect(validateStrict(negRadius).ok).toBe(false);

    // Invalid color channel > 255
    const badColor = makeDoc([
      {
        id: parseId("tok-bad-c"),
        name: "color.bad",
        kind: { kind: "color" },
        value: { r: 300, g: 0, b: 0, a: 255 },
        alias: null,
      },
    ]);
    expect(validateStrict(badColor).ok).toBe(false);

    // Invalid typography font_size <= 0
    const badType = makeDoc([
      {
        id: parseId("tok-bad-t"),
        name: "type.bad",
        kind: { kind: "typography" },
        value: { font_family: "Inter", font_size: 0, line_height: 20, font_weight: 400 },
        alias: null,
      },
    ]);
    expect(validateStrict(badType).ok).toBe(false);
  });

  it("rejects direct and transitive alias cycles including per-theme mode aliases", () => {
    const a: Token = {
      id: parseId("tok-a"),
      name: "A",
      kind: { kind: "color" },
      value: { r: 1, g: 2, b: 3, a: 255 },
      alias: parseId("tok-b"),
    };
    const b: Token = {
      id: parseId("tok-b"),
      name: "B",
      kind: { kind: "color" },
      value: { r: 1, g: 2, b: 3, a: 255 },
      alias: parseId("tok-c"),
    };
    const c: Token = {
      id: parseId("tok-c"),
      name: "C",
      kind: { kind: "color" },
      value: { r: 1, g: 2, b: 3, a: 255 },
      alias: parseId("tok-a"),
    };
    const res = validateStrict(makeDoc([a, b, c]));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("ALIAS_CYCLE");

    // Helper detects cycle before command commit
    const validChain: Token[] = [
      { ...a, alias: parseId("tok-b") },
      { ...b, alias: parseId("tok-c") },
      { ...c, alias: null },
    ];
    expect(wouldCreateAliasCycle(validChain, parseId("tok-c"), parseId("tok-a"))).toBe(true);
    expect(wouldCreateAliasCycle(validChain, parseId("tok-a"), parseId("tok-a"))).toBe(true);

    // Mode-level cycle in dark mode only
    const modeCycleA: Token = {
      id: parseId("tok-m1"),
      name: "M1",
      kind: { kind: "color" },
      value: { r: 0, g: 0, b: 0, a: 255 },
      alias: null,
      modes: {
        light: { r: 255, g: 255, b: 255, a: 255 },
        dark: { alias: "tok-m2" },
      },
    };
    const modeCycleB: Token = {
      id: parseId("tok-m2"),
      name: "M2",
      kind: { kind: "color" },
      value: { r: 0, g: 0, b: 0, a: 255 },
      alias: null,
      modes: {
        light: { r: 240, g: 240, b: 240, a: 255 },
        dark: { alias: "tok-m1" },
      },
    };
    const modeRes = validateStrict(makeDoc([modeCycleA, modeCycleB]));
    expect(modeRes.ok).toBe(false);
    if (!modeRes.ok) expect(modeRes.error.code).toBe("ALIAS_CYCLE");
  });

  it("resolves light/dark artwork themes, node bindings, local overrides, and contrast", () => {
    const paletteLight: Token = {
      id: parseId("tok-white"),
      name: "palette.white",
      kind: { kind: "color" },
      value: { r: 248, g: 249, b: 252, a: 255 },
      alias: null,
    };
    const paletteDark: Token = {
      id: parseId("tok-ink"),
      name: "palette.ink",
      kind: { kind: "color" },
      value: { r: 24, g: 27, b: 37, a: 255 },
      alias: null,
    };
    const surfaceBg: Token = {
      id: parseId("tok-surface"),
      name: "surface.bg",
      kind: { kind: "color" },
      value: { r: 248, g: 249, b: 252, a: 255 },
      alias: null,
      modes: {
        light: { alias: "tok-white" },
        dark: { alias: "tok-ink" },
      },
    };
    const typeBody: Token = {
      id: parseId("tok-body"),
      name: "type.body",
      kind: { kind: "typography" },
      value: { font_family: "Inter", font_size: 14, line_height: 21, font_weight: 400 },
      alias: null,
    };
    const spaceGap: Token = {
      id: parseId("tok-gap"),
      name: "space.gap",
      kind: { kind: "spacing" },
      value: 12,
      alias: null,
    };
    const cardRadius: Token = {
      id: parseId("tok-rad"),
      name: "radius.card",
      kind: { kind: "radius" },
      value: 8,
      alias: null,
    };

    const card = makeNode("card", {
      kind: "frame",
      layout: {
        kind: "row",
        gap: 4,
        padding: { top: 4, right: 4, bottom: 4, left: 4 },
        align: "start",
      },
      token_bindings: {
        fill: parseId("tok-surface"),
        gap: parseId("tok-gap"),
        radius: parseId("tok-rad"),
      },
    });
    const overriddenCard = makeNode("overridden", {
      parent_id: parseId("card"),
      overrides: {
        paint: { kind: "solid", r: 200, g: 50, b: 50, a: 255 },
      },
      token_bindings: {
        fill: parseId("tok-surface"),
      },
    });
    const titleNode = makeNode("title", {
      kind: "text",
      parent_id: parseId("card"),
      text: { characters: "Hello", font_size: 12, font_id: PINNED_FONT_ID },
      token_bindings: {
        typography: parseId("tok-body"),
      },
    });
    card.children = [overriddenCard.id, titleNode.id];

    const doc = makeDoc(
      [paletteLight, paletteDark, surfaceBg, typeBody, spaceGap, cardRadius],
      [card, overriddenCard, titleNode],
    );
    expect(effectiveArtworkTheme(doc)).toBe("light");

    const lightTok = resolveToken(doc.tokens, parseId("tok-surface"), "light");
    const darkTok = resolveToken(doc.tokens, parseId("tok-surface"), "dark");
    expect(lightTok.ok && lightTok.value.alias_trail.map((x) => x.value)).toEqual([
      "tok-surface",
      "tok-white",
    ]);
    expect(darkTok.ok && darkTok.value.alias_trail.map((x) => x.value)).toEqual([
      "tok-surface",
      "tok-ink",
    ]);

    const lightPaint = resolveNodePaint(doc, card, "light");
    const darkPaint = resolveNodePaint(doc, card, "dark");
    expect(lightPaint).toEqual({ kind: "solid", r: 248, g: 249, b: 252, a: 255 });
    expect(darkPaint).toEqual({ kind: "solid", r: 24, g: 27, b: 37, a: 255 });

    // Local override is NOT overwritten by bound token
    expect(resolveNodePaint(doc, overriddenCard, "dark")).toEqual({
      kind: "solid",
      r: 200,
      g: 50,
      b: 50,
      a: 255,
    });

    expect(resolveNodeTypography(doc, titleNode, "light")?.font_size).toBe(14);
    expect(resolveNodeLayout(doc, card, "light")).toMatchObject({ kind: "row", gap: 12 });
    expect(resolveNodeRadius(doc, card, "light")).toBe(8);
    // The token goes before the layer's own radii and leaves the smoothing.
    expect(resolveNodeCorners(doc, card, "light")).toEqual({ radii: [8, 8, 8, 8], smooth: 0, proportion_lock: false });
    const own = { radii: [1, 2, 3, 4] as [number, number, number, number], smooth: 0.5, proportion_lock: false };
    expect(resolveNodeCorners(doc, { ...card, surface: { corners: own } }, "light")).toEqual({ ...own, radii: [8, 8, 8, 8] });
    expect(resolveNodeCorners(doc, { ...titleNode, surface: { corners: own } }, "light")).toBeNull();

    const ratio = contrastRatio(
      { r: 24, g: 27, b: 37, a: 255 },
      { r: 248, g: 249, b: 252, a: 255 },
    );
    expect(ratio).toBeGreaterThan(14);
    expect(tokenUsage(doc, parseId("tok-surface")).node_bindings.length).toBe(2);
  });

  it("applies CreateToken, UpdateToken, BindToken, SetArtworkTheme, DeleteToken with undo/redo", () => {
    const root = makeNode("root", { kind: "frame" });
    const store = new DocumentStore({ document: makeDoc([], [root]) });

    const c1 = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "CreateToken",
          token: {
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
        },
        {
          kind: "BindToken",
          node_id: parseId("root"),
          property: "fill",
          token_id: parseId("tok-primary"),
        },
        {
          kind: "SetArtworkTheme",
          theme: "dark",
        },
      ],
    });
    expect(c1.ok).toBe(true);
    expect(effectiveArtworkTheme(store.current)).toBe("dark");
    expect(resolveNodePaint(store.current, store.current.manifest.pages[0]!.nodes[0]!, "dark")).toEqual({
      kind: "solid",
      r: 178,
      g: 169,
      b: 255,
      a: 255,
    });

    // Reject deleting referenced token alone
    const delErr = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "DeleteToken", id: parseId("tok-primary") }],
    });
    expect(delErr.ok).toBe(false);

    // Atomic unbind + delete succeeds, and undo restores both binding and token
    const delOk = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        { kind: "BindToken", node_id: parseId("root"), property: "fill", token_id: null },
        { kind: "DeleteToken", id: parseId("tok-primary") },
      ],
    });
    expect(delOk.ok).toBe(true);
    expect(store.current.tokens.length).toBe(0);

    const undone = store.undo();
    expect(undone.ok).toBe(true);
    expect(store.current.tokens.length).toBe(1);
    expect(store.current.manifest.pages[0]!.nodes[0]!.token_bindings?.fill?.value).toBe("tok-primary");
  });

  it("exports DTCG-compatible subset with explicit warnings and imports valid tokens while rejecting cycles/unsupported types", () => {
    const doc = makeDoc(
      [
        {
          id: parseId("tok-base"),
          name: "palette.brand",
          kind: { kind: "color" },
          value: { r: 88, g: 73, b: 213, a: 255 },
          alias: null,
          modes: {
            light: { r: 88, g: 73, b: 213, a: 255 },
            dark: { r: 178, g: 169, b: 255, a: 255 },
          },
        },
        {
          id: parseId("tok-accent"),
          name: "semantic.accent",
          kind: { kind: "color" },
          value: { r: 0, g: 0, b: 0, a: 255 },
          alias: parseId("tok-base"),
        },
        {
          id: parseId("tok-body"),
          name: "type.body",
          kind: { kind: "typography" },
          value: { font_family: "Inter", font_size: 14, line_height: 21, font_weight: 400 },
          alias: null,
        },
        {
          id: parseId("tok-space"),
          name: "space.md",
          kind: { kind: "spacing" },
          value: 16,
          alias: null,
        },
        {
          id: parseId("tok-rad"),
          name: "radius.card",
          kind: { kind: "radius" },
          value: 8,
          alias: null,
        },
      ],
      [
        makeNode("root", {
          token_bindings: { fill: parseId("tok-accent") },
        }),
      ],
    );

    const exported = exportTokensToDtcg(doc, { theme: "dark", include_extensions: true });
    expect(exported.warnings.some((w) => w.code === "THEME_MODES_SUBSET")).toBe(true);
    expect(exported.warnings.some((w) => w.code === "NODE_BINDINGS_OMITTED")).toBe(true);
    const palette = exported.dtcg.palette as { brand: { $type: string; $value: string } };
    expect(palette.brand.$type).toBe("color");
    expect(palette.brand.$value).toBe("#b2a9ff");
    const semantic = exported.dtcg.semantic as { accent: { $value: string } };
    expect(semantic.accent.$value).toBe("{palette.brand}");

    const imported = importTokensFromDtcg(exported.dtcg);
    expect(imported.errors).toEqual([]);
    expect(imported.tokens.length).toBe(5);
    const roundSpace = imported.tokens.find((t) => t.id.value === "tok-space");
    const roundRad = imported.tokens.find((t) => t.id.value === "tok-rad");
    expect(roundSpace?.kind.kind).toBe("spacing");
    expect(roundRad?.kind.kind).toBe("radius");

    // Unsupported DTCG construct emits warning, cycle emits error
    const withUnsupportedAndCycle = importTokensFromDtcg({
      fx: {
        elevation: { $type: "transition", $value: { duration: "1s" } },
        half: { $type: "shadow", $value: { color: "#000", offsetX: "0px" } },
      },
      a: { $type: "color", $value: "{b}" },
      b: { $type: "color", $value: "{a}" },
    });
    expect(withUnsupportedAndCycle.warnings.some((w) => w.code === "UNSUPPORTED_DTCG_TYPE")).toBe(
      true,
    );
    expect(withUnsupportedAndCycle.warnings.some((w) => w.code === "UNSUPPORTED_DTCG_VALUE" && w.path === "fx.half")).toBe(true);
    expect(withUnsupportedAndCycle.errors.some((e) => e.code === "ALIAS_CYCLE")).toBe(true);
  });

  it("resolveNodeLayout preserves wrap row_gap and grid columns while resolving gap spacing token", () => {
    const gapToken = {
      id: parseId("tok-gap"),
      name: "space.md",
      kind: { kind: "spacing" as const },
      value: 20,
      alias: null,
    };
    const wrapNode = makeNode("wrap", {
      kind: "frame",
      layout: {
        kind: "wrap",
        gap: 4,
        row_gap: 10,
        padding: { top: 2, right: 2, bottom: 2, left: 2 },
        align: "start",
      },
      token_bindings: { gap: gapToken.id },
    });
    const gridNode = makeNode("grid", {
      kind: "frame",
      layout: {
        kind: "grid",
        columns: 4,
        gap: 4,
        row_gap: 14,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        align: "justify",
      },
      token_bindings: { gap: gapToken.id },
    });
    const doc = makeDoc([gapToken], [wrapNode, gridNode]);
    expect(resolveNodeLayout(doc, wrapNode, "light")).toEqual({
      kind: "wrap",
      gap: 20,
      row_gap: 10,
      padding: { top: 2, right: 2, bottom: 2, left: 2 },
      align: "start",
    });
    expect(resolveNodeLayout(doc, gridNode, "light")).toEqual({
      kind: "grid",
      columns: 4,
      gap: 20,
      row_gap: 14,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      align: "justify",
    });
  });
});

describe("DTCG dimension without a number", () => {
  it("rejects a bare unit such as 'px' or 'rem' instead of importing 0", () => {
    for (const raw of ["px", "rem", " px "]) {
      const imported = importTokensFromDtcg({ space: { bare: { $type: "dimension", $value: raw } } });
      expect(imported.tokens).toEqual([]);
      expect(imported.warnings.some((w) => w.code === "UNSUPPORTED_DTCG_VALUE" && w.path === "space.bare")).toBe(true);
    }
  });
});

describe("a resolver for many tokens", () => {
  it("gives what resolveToken gives, and finds a token by its id", () => {
    const tokens = [
      { id: parseId("base"), name: "base", kind: { kind: "number" as const }, value: 4, alias: null, modes: { dark: 8 } },
      { id: parseId("ref"), name: "ref", kind: { kind: "number" as const }, value: 0, alias: parseId("base") },
    ];
    const many = tokenResolver(tokens);
    for (const id of ["base", "ref", "gone"]) {
      for (const theme of ["light", "dark"] as const) expect(many.resolve(parseId(id), theme)).toEqual(resolveToken(tokens, parseId(id), theme));
    }
    expect(many.get("ref")).toBe(tokens[1]);
    expect(many.get("gone")).toBeUndefined();
  });
});
