// V5-F11 0.4.10 r2: the oracle. `seenLook` gives everything seen of a layer; after `replaceValue`
// every layer must look as before with only the named places changed. The old random proof compared
// only layers that were not changed, so it could not see damage in a changed layer.
import { describe, expect, it } from "vitest";
import {
  DocumentStore, FORMAT_VERSION, boundTokenId, drawnFace, familyFace, modesAt, parseId, replaceValue,
  resolveNodeCorners, resolveNodeLayout, resolveNodePaint, resolveNodeTypography, runsOf,
  selectionValues, styledNode, surfaceSlots, tokenResolver, withItemValues,
  type Document, type Node, type SelectionValueRow, type Token, type ValueUse,
} from "./index";

const rgb = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });
const fill = (id: string, color: ReturnType<typeof rgb>) => ({
  id, visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "solid" as const, color },
});
const stroke = (id: string, color: ReturnType<typeof rgb>) => ({
  id, visible: true, thickness: 2, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color,
});
const shadow = (id: string, color: ReturnType<typeof rgb>, offset_x = 0, offset_y = 1, blur = 4) => ({
  id, visible: true, kind: "outer" as const, blur, spread: 0, offset_x, offset_y, color,
});

function layer(id: string, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  };
}

const token = (id: string, name: string, kind: Token["kind"], value: unknown, extra: Partial<Token> = {}): Token =>
  ({ id: parseId(id), name, kind, value, alias: null, ...extra }) as Token;

const TOKENS: Token[] = [
  token("brand", "Brand", { kind: "color" }, rgb(12, 34, 56)),
  token("accent", "Accent", { kind: "color" }, rgb(200, 60, 20)),
  token("space", "Space", { kind: "spacing" }, 8),
  token("space2", "Space 2", { kind: "spacing" }, 16),
  token("padTop", "Pad top", { kind: "spacing" }, 4),
  token("padRight", "Pad right", { kind: "spacing" }, 6),
  token("padBottom", "Pad bottom", { kind: "spacing" }, 8),
  token("padLeft", "Pad left", { kind: "spacing" }, 10),
  token("radiusT", "Radius", { kind: "radius" }, 6),
  token("radius2", "Radius 2", { kind: "radius" }, 12),
  token("typo", "Typo", { kind: "typography" }, { font_family: "Inter", font_size: 16, line_height: 22, font_weight: 400, letter_spacing: 1 }),
  token("typo2", "Typo 2", { kind: "typography" }, { font_family: "Amiri", font_size: 20, line_height: 28, font_weight: 700, letter_spacing: 2 }),
  token("famInter", "Inter", { kind: "font_family" }, "Inter"),
  token("famAmiri", "Amiri", { kind: "font_family" }, "Amiri"),
  token("wt400", "Regular", { kind: "font_weight" }, 400),
  token("wt700", "Bold", { kind: "font_weight" }, 700),
  token("size20", "Size 20", { kind: "number" }, 20),
  token("lh30", "Line height 30", { kind: "spacing" }, 30),
  token("ls3", "Letter spacing 3", { kind: "number" }, 3),
  token("shadow2", "Shadow pair", { kind: "shadow" }, [
    { kind: "outer", offset_x: 0, offset_y: 1, blur: 4, spread: 0, color: rgb(200, 0, 0) },
    { kind: "outer", offset_x: 0, offset_y: 3, blur: 8, spread: 0, color: rgb(0, 0, 200) },
  ]),
  token("shadow3", "Shadow triple", { kind: "shadow" }, [
    { kind: "outer", offset_x: 0, offset_y: 1, blur: 4, spread: 0, color: rgb(200, 0, 0) },
    { kind: "outer", offset_x: 0, offset_y: 2, blur: 6, spread: 0, color: rgb(200, 0, 0) },
    { kind: "outer", offset_x: 0, offset_y: 4, blur: 10, spread: 0, color: rgb(0, 200, 0) },
  ]),
  token("shadowAlt", "Shadow alt", { kind: "shadow" }, [
    { kind: "outer", offset_x: 1, offset_y: 2, blur: 5, spread: 0, color: rgb(0, 180, 0) },
  ]),
  token("modeInk", "Mode ink", { kind: "color" }, rgb(9, 9, 9), { collection: parseId("brandCol"), mode_values: { b: { value: rgb(0, 0, 200) } } }),
];

const STYLES: NonNullable<Document["styles"]> = [
  { id: parseId("fillsOnly"), name: "Fills only", kind: "appearance", fills: [fill("f", rgb(9, 8, 7))] },
  { id: parseId("strokesOnly"), name: "Strokes only", kind: "appearance", strokes: [stroke("s", rgb(1, 1, 1))] },
  { id: parseId("shadowsOnly"), name: "Shadows only", kind: "appearance", shadows: [shadow("sh", rgb(2, 2, 2))] },
  { id: parseId("allStyle"), name: "All", kind: "appearance", fills: [fill("f", rgb(9, 8, 7))], strokes: [stroke("s", rgb(1, 1, 1))], shadows: [shadow("sh", rgb(2, 2, 2))] },
  { id: parseId("effectStyle"), name: "Effects", kind: "effects", shadows: [shadow("sh", rgb(3, 3, 3))], blur: { kind: "layer", radius: 5 } },
];

function docWith(nodes: Node[], extra: Partial<Document> = {}, pageExtra: Partial<Document["manifest"]["pages"][number]> = {}): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
      created_at: "0", updated_at: "0",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.filter((n) => !n.parent_id).map((n) => n.id), ...pageExtra }],
      active_branch: null, revision: 1,
    },
    tokens: structuredClone(TOKENS),
    components: [{ id: parseId("comp"), name: "Comp", root_node_id: parseId("compRoot"), nodes: [layer("compRoot")], overrides_whitelist: [], slots: [{ name: "content", node_id: parseId("compRoot"), allowed_kinds: ["rect"] }] }],
    token_collections: [{ id: parseId("brandCol"), name: "Brand", modes: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }],
    styles: structuredClone(STYLES), ...extra,
  };
}

type Look = Record<string, unknown> & {
  paint: unknown;
  surface: Record<string, unknown> | null;
  corners: number[] | null;
  layout: Record<string, unknown>;
  text: Record<string, unknown> | null;
};

/** Everything seen of a layer: paint, fills with stops, strokes, shadows, blur, corners, layout, text. */
function seenLook(document: Document, node: Node): Look {
  const choice = modesAt(document, node);
  const styled = styledNode(document, node);
  const paint = resolveNodePaint(document, styled, "light", choice);
  const resolver = tokenResolver(document.tokens);
  let surface: Record<string, unknown> | null = null;
  if (styled.surface) {
    const expanded = withItemValues(
      structuredClone(styled.surface),
      (id) => { const found = resolver.resolve(parseId(id), "light", choice); return found.ok && found.value.typed.kind === "color" ? found.value.typed.value : null; },
      (id): number | null => { const found = resolver.resolve(parseId(id), "light", choice); const typed = found.ok ? found.value.typed : null;
        return typed && ["number", "spacing", "radius", "font_weight"].includes(typed.kind) ? (typed.value as number) : null; },
    );
    surface = structuredClone(expanded) as Record<string, unknown>;
    for (const slot of surfaceSlots(surface)) {
      const holder = slot.holder as Record<string, unknown>;
      delete holder.color_token; delete holder.color_opacity; delete holder.width_token;
    }
  }
  // A shadow variable gives the shadows; their ids are the ones `selectionValues` names.
  const shadowBinding = boundTokenId(styled, "shadow");
  if (shadowBinding) {
    const found = resolver.resolve(shadowBinding, "light", choice);
    if (found.ok && found.value.typed.kind === "shadow") {
      surface ??= {};
      surface.shadows = found.value.typed.value.map((item, index) => ({ id: `${shadowBinding.value}-${index + 1}`, visible: true, ...item }));
    }
  }
  const resolvedCorners = resolveNodeCorners(document, styled, "light", choice);
  const corners: number[] | null = resolvedCorners ? [...resolvedCorners.radii] : styled.surface?.corners ? [...styled.surface.corners.radii] : null;
  const layout = resolveNodeLayout(document, styled, "light", choice);
  const layoutLook: Record<string, unknown> = layout.kind === "none"
    ? { kind: "none" }
    : { kind: layout.kind, gap: layout.gap, ...(("row_gap" in layout) ? { row_gap: layout.row_gap } : {}), padding: { ...layout.padding } };
  let text: Record<string, unknown> | null = null;
  if (styled.text) {
    const typo = resolveNodeTypography(document, node, "light");
    const base = typo
      ? { family: typo.font_family, weight: typo.font_weight, size: typo.font_size, line_height: typo.line_height, letter_spacing: typo.letter_spacing ?? null, italic: false }
      : (() => { const face = drawnFace(styled.text, null, document.fonts);
          const resolver2 = tokenResolver(document.tokens);
          const bound = (property: string) => { const id = boundTokenId(node, property as never); if (!id) return null; const found = resolver2.resolve(id, "light", choice); return found.ok ? found.value.typed : null; };
          const fam = bound("font_family"); const wt = bound("font_weight"); const sz = bound("font_size");
          return { family: fam && (fam.kind === "text" || fam.kind === "font_family") ? fam.value : face?.family ?? null, weight: wt && ["number", "spacing", "radius", "font_weight"].includes(wt.kind) ? wt.value : face?.weight ?? null, size: sz && ["number", "spacing", "radius", "font_weight"].includes(sz.kind) ? sz.value : styled.text!.font_size, line_height: styled.text!.line_height ?? null, letter_spacing: styled.text!.letter_spacing ?? null, italic: false }; })();
    text = { characters: styled.text.characters, base, align: styled.text.align ?? null, runs: runsOf(styled.text).map((run) => ({ ...run })) };
  }
  return { paint, surface, corners, layout: layoutLook, text };
}

const looksOf = (document: Document): Map<string, Look> =>
  new Map(document.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, seenLook(document, node)] as const));

function applyUseToLook(look: Look, use: ValueUse, effective: Record<string, unknown>, byValue = false): void {
  const surface = look.surface as { fills?: Array<Record<string, any>>; strokes?: Array<Record<string, any>>; shadows?: Array<Record<string, any>> } | null;
  if (use.property === "paint") { look.paint = { kind: "solid", ...(effective.color as Record<string, unknown>) }; return; }
  if (use.property === "fill" || use.property === "stroke" || use.property === "shadow") {
    if (use.binding === "shadow") {
      const index = Number.parseInt(use.item!.split("-").pop()!, 10) - 1;
      if (effective.shadowList) { (surface as { shadows: Array<Record<string, any>> }).shadows = effective.shadowList as Array<Record<string, any>>; }
      else if (surface?.shadows?.[index]) surface.shadows[index]!.color = effective.color;
      return;
    }
    const list = use.property === "fill" ? surface?.fills : use.property === "stroke" ? surface?.strokes : surface?.shadows;
    const item = list?.find((entry) => entry.id === use.item);
    if (!item) return;
    if (use.stop) {
      const stop = (item.paint as { gradient: { stops: Array<Record<string, any>> } }).gradient.stops.find((entry) => entry.id === use.stop);
      if (stop) stop.color = effective.color;
    } else if (use.property === "fill") (item.paint as { color: unknown }).color = effective.color;
    else item.color = effective.color;
    return;
  }
  if (use.property === "text") {
    const text = look.text as { base: Record<string, unknown>; runs: Array<Record<string, any>> };
    const seenFont = (family: unknown, weight: unknown) => { const face = typeof family === "string" && typeof weight === "number" ? familyFace(family, weight) : undefined; return face ? { family: face.family, weight: face.weight } : { family, weight }; };
    if (use.range) {
      const run = text.runs.find((entry) => entry.start === use.range!.start && entry.end === use.range!.end);
      if (!run) return;
      if (use.field === "color") run.color = effective.color;
      else if (use.field === "underline_color") run.underline_color = effective.color;
      else if (use.field === "font_size") run.font_size = effective.size;
      else if (use.field === "font") { const font = seenFont(effective.family, effective.weight); run.font_family = font.family; run.font_weight = font.weight; run.italic = effective.italic; }
      return;
    }
    if (use.field === "font_size") text.base.size = effective.size;
    else if (use.field === "font") { const font = seenFont(effective.family, effective.weight); text.base.family = font.family; text.base.weight = font.weight; if (effective.italic !== undefined) text.base.italic = effective.italic; if (effective.size !== undefined) text.base.size = effective.size; }
    return;
  }
  if (use.property === "layout") {
    const layout = look.layout as Record<string, any>;
    if (use.field === "gap") layout.gap = effective.number;
    else if (use.field === "row_gap") layout.row_gap = effective.number;
    else if (use.field === "padding" || use.field === "padding_sides") {
      const four = effective.four as [number, number, number, number];
      layout.padding = { top: four[0], right: four[1], bottom: four[2], left: four[3] };
    } else if (use.field?.startsWith("padding_")) {
      const four = effective.four as [number, number, number, number];
      layout.padding[use.field.slice("padding_".length)] = four[["top", "right", "bottom", "left"].indexOf(use.field.slice("padding_".length))];
    }
    return;
  }
  if (use.property === "corners") {
    const four = effective.four as [number, number, number, number];
    look.corners = [...four];
    // A value drops the radius binding and writes the stored radii; a variable keeps them.
    if ((use.field === "radii" || (use.field === "radius" && byValue)) && surface && (surface as { corners?: { radii: number[] } }).corners) (surface as { corners: { radii: number[] } }).corners.radii = [...four];
  }
}

function effectiveFor(use: ValueUse, target: { kind: "value"; value: unknown } | { kind: "token"; token_id: string }, document: Document): Record<string, unknown> {
  if (target.kind === "value") {
    const value = target.value as { family?: string; weight?: number; italic?: boolean } | number | number[] | Record<string, unknown>;
    if (use.property === "paint" || use.property === "fill" || use.property === "stroke" || use.property === "shadow") return { color: value };
    if (use.property === "text" && use.field === "font") return { family: (value as { family: string }).family, weight: (value as { weight: number }).weight, italic: (value as { italic?: boolean }).italic ?? false };
    if (use.property === "text" && use.field === "font_size") return { size: value };
    if (use.property === "layout") return use.field === "gap" || use.field === "row_gap" ? { number: value } : { four: typeof value === "number" ? [value, value, value, value] : value };
    return { four: typeof value === "number" ? [value, value, value, value] : value };
  }
  const node = document.manifest.pages.flatMap((page) => page.nodes).find((entry) => entry.id.value === use.layer)!;
  const found = tokenResolver(document.tokens).resolve(parseId(target.token_id), "light", modesAt(document, node));
  const typed = found.ok ? found.value.typed : null;
  if (typed?.kind === "color") return { color: typed.value };
  if (typed?.kind === "shadow") return { shadowList: typed.value.map((item, index) => ({ id: `${target.token_id}-${index + 1}`, visible: true, ...item })) };
  if (typed?.kind === "typography") return { family: typed.value.font_family, weight: typed.value.font_weight, size: typed.value.font_size };
  if (typed?.kind === "font_family") return { family: typed.value };
  if (typed?.kind === "font_weight") return { weight: typed.value };
  const number = typed && ["number", "spacing", "radius", "font_weight"].includes(typed.kind) ? typed.value : undefined;
  if (use.property === "text" && use.field === "font_size") return { size: number };
  if (use.property === "layout") return use.field === "gap" || use.field === "row_gap" ? { number } : { four: [number!, number!, number!, number!] };
  return { four: [number!, number!, number!, number!] };
}

function replacementFor(row: SelectionValueRow): unknown {
  const other = <T>(candidates: readonly T[]): T => candidates.find((candidate) => JSON.stringify(candidate) !== JSON.stringify(row.value))!;
  switch (row.kind) {
    case "color": return other([rgb(0, 0, 200), rgb(0, 200, 0), rgb(250, 240, 230), rgb(9, 9, 9)]);
    case "font": return { family: (row.value as { family: string }).family === "Inter" ? "Amiri" : "Inter", weight: (row.value as { weight: number }).weight === 400 ? 700 : 400, italic: false };
    case "text_size": return other([12, 20, 28, 14]);
    case "corner": return other([3, 9, [1, 2, 3, 4] as [number, number, number, number]]);
    case "gap": return other([4, 10, 16]);
    case "padding": return other([6, 10, [1, 2, 3, 4] as [number, number, number, number]]);
    case "order": return null;
  }
}

function tokenTargetFor(row: SelectionValueRow, uses: ValueUse[]): { kind: "token"; token_id: string } | null {
  const shadowBinding = uses.some((use) => use.binding === "shadow");
  switch (row.kind) {
    case "color": return { kind: "token", token_id: shadowBinding ? "shadowAlt" : "accent" };
    case "font": return { kind: "token", token_id: "typo" };
    case "text_size": return row.value === 20 ? null : { kind: "token", token_id: "size20" };
    case "corner": return row.value === 12 ? null : { kind: "token", token_id: "radius2" };
    case "gap": return row.value === 16 ? null : { kind: "token", token_id: "space2" };
    case "padding": return row.value === 16 ? null : { kind: "token", token_id: "space2" };
    case "order": return null;
  }
}

function checkDesign(name: string, doc: Document, ids: string[]): void {
  const { rows } = selectionValues(doc, parseId("page-1"), ids.map((id) => parseId(id)));
  expect(rows.length, `${name}: rows`).toBeGreaterThan(0);
  for (const row of rows) {
    if (row.uses.length === 0) continue;
    // By a value.
    const valueTarget = { kind: "value" as const, value: replacementFor(row) };
    const byValue = replaceValue(doc, row.uses, valueTarget);
    expect(byValue.ok, `${name} ${row.kind} ${JSON.stringify(row.value)} by value: ${byValue.ok ? "" : byValue.reason}`).toBe(true);
    if (byValue.ok) {
      const store = new DocumentStore({ document: structuredClone(doc) });
      const made = store.applyBatch({ expected_revision: store.getRevision(), operations: byValue.batch.operations });
      expect(made.ok, `${name} ${row.kind} by value batch: ${made.ok ? "" : made.error.message}`).toBe(true);
      const expected = looksOf(doc);
      for (const use of row.uses) {
        const look = expected.get(use.layer)!;
        const mutated = structuredClone(look) as Look;
        applyUseToLook(mutated, use, effectiveFor(use, valueTarget, doc), true);
        expected.set(use.layer, mutated);
      }
      expect(looksOf(store.getDocument()), `${name} ${row.kind} ${JSON.stringify(row.value)} by value`).toEqual(expected);
    }
    // By a variable, on the places that can take one.
    const bindable = row.uses.filter((use) => !use.range);
    const target = bindable.length > 0 ? tokenTargetFor(row, bindable) : null;
    if (!target) continue;
    // A place that has this variable already is no change.
    const nodeOf = (id: string) => doc.manifest.pages.flatMap((page) => page.nodes).find((entry) => entry.id.value === id)!;
    const fresh = bindable.filter((use) => !(use.binding && boundTokenId(nodeOf(use.layer), use.binding)?.value === target.token_id));
    if (fresh.length === 0) continue;
    bindable.splice(0, bindable.length, ...fresh);
    const byToken = replaceValue(doc, bindable, target);
    expect(byToken.ok, `${name} ${row.kind} ${JSON.stringify(row.value)} by token ${target.token_id}: ${byToken.ok ? "" : byToken.reason}`).toBe(true);
    if (byToken.ok) {
      const store = new DocumentStore({ document: structuredClone(doc) });
      const made = store.applyBatch({ expected_revision: store.getRevision(), operations: byToken.batch.operations });
      expect(made.ok, `${name} ${row.kind} by token batch: ${made.ok ? "" : made.error.message}`).toBe(true);
      const expected = looksOf(doc);
      for (const use of bindable) {
        const mutated = structuredClone(expected.get(use.layer)!) as Look;
        applyUseToLook(mutated, use, effectiveFor(use, target, doc));
        expected.set(use.layer, mutated);
      }
      expect(looksOf(store.getDocument()), `${name} ${row.kind} ${JSON.stringify(row.value)} by token ${target.token_id}`).toEqual(expected);
    }
  }
}

const designs: Array<[string, Document, string[]]> = [];
{
  // Text styles: a typography variable, with and without the five text variables over it.
  const typoPlain = layer("typoPlain", { kind: "text", text: { characters: "Hello", font_size: 16, font_id: "inter-regular-4.0" }, token_bindings: { typography: parseId("typo") } });
  const typoFive = layer("typoFive", { kind: "text", text: { characters: "World", font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 2, font_size: 24 }] },
    token_bindings: { typography: parseId("typo"), font_family: parseId("famAmiri"), font_weight: parseId("wt700"), font_size: parseId("size20"), line_height: parseId("lh30"), letter_spacing: parseId("ls3") } });
  const typoSizeOnly = layer("typoSizeOnly", { kind: "text", text: { characters: "Size", font_size: 16, font_id: "inter-regular-4.0" },
    token_bindings: { typography: parseId("typo"), font_size: parseId("size20") } });
  designs.push(["typography styles", docWith([typoPlain, typoFive, typoSizeOnly]), ["typoPlain", "typoFive", "typoSizeOnly"]]);
}
{
  // Appearance styles: fills only, strokes only, shadows only, all; plus an effect style.
  designs.push(["appearance styles", docWith([
    layer("nFillsOnly", { style: "fillsOnly" }),
    layer("nStrokesOnly", { style: "strokesOnly" }),
    layer("nShadowsOnly", { style: "shadowsOnly" }),
    layer("nAllStyle", { style: "allStyle" }),
    layer("nEffectStyle", { effect_style: "effectStyle" }),
    layer("bothStyles", { style: "allStyle", effect_style: "effectStyle" }),
  ]), ["nFillsOnly", "nStrokesOnly", "nShadowsOnly", "nAllStyle", "nEffectStyle", "bothStyles"]]);
}
{
  // Shadow variables: two and three shadows, two of them of the same color.
  designs.push(["shadow variables", docWith([
    layer("nShadow2", { surface: {}, token_bindings: { shadow: parseId("shadow2") } }),
    layer("nShadow3", { surface: {}, token_bindings: { shadow: parseId("shadow3") } }),
  ]), ["nShadow2", "nShadow3"]]);
}
{
  // Padding with a different binding for each side; a gap and a radius variable.
  designs.push(["per-side padding", docWith([
    layer("padded", { layout: { kind: "row", gap: 4, padding: { top: 1, right: 2, bottom: 3, left: 4 }, align: "start" },
      token_bindings: { padding_top: parseId("padTop"), padding_right: parseId("padRight"), padding_bottom: parseId("padBottom"), padding_left: parseId("padLeft"), gap: parseId("space"), radius: parseId("radiusT") },
      surface: { corners: { radii: [6, 6, 6, 6], smooth: 0, proportion_lock: false } } }),
  ]), ["padded"]]);
}
{
  // Modes: a token whose value changes with the mode chosen on the layer.
  designs.push(["modes", docWith(
    [layer("nModeInk", { paint: { kind: "solid", ...rgb(1, 1, 1) }, token_bindings: { fill: parseId("modeInk") }, modes: { brandCol: "b" } })],
  ), ["nModeInk"]]);
}
{
  // Nested layers, a locked parent, a hidden parent, an instance parent.
  const child = layer("child", { parent_id: parseId("parent"), paint: { kind: "solid", ...rgb(200, 0, 0) } });
  const parent = layer("parent", { children: [parseId("child")] });
  const lockedChild = layer("lockedChild", { parent_id: parseId("lockedParent"), paint: { kind: "solid", ...rgb(0, 0, 200) } });
  const lockedParent = layer("lockedParent", { locked: true, children: [parseId("lockedChild")] });
  const hiddenChild = layer("hiddenChild", { parent_id: parseId("hiddenParent"), paint: { kind: "solid", ...rgb(0, 200, 0) } });
  const hiddenParent = layer("hiddenParent", { visible: false, children: [parseId("hiddenChild")] });
  const inside = layer("inside", { kind: "rect", parent_id: parseId("inst"), paint: { kind: "solid", ...rgb(9, 9, 9) } });
  const inst = layer("inst", { kind: "instance", component_ref: parseId("comp"), children: [parseId("inside")] });
  designs.push(["nested and excluded parents", docWith([parent, child, lockedParent, lockedChild, hiddenParent, hiddenChild, inst, inside]),
    ["parent", "child", "lockedParent", "lockedChild", "hiddenParent", "hiddenChild", "inst", "inside"]]);
}

describe("selectionValues oracle", () => {
  for (const [name, doc, ids] of designs) {
    it(`keeps the look of every layer when ${name} is changed`, () => checkDesign(name, doc, ids));
  }
});
