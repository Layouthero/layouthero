/**
 * @vitest-environment node
 *
 * Undo gives back exactly the document that was there, and redo exactly the one after: canonical JSON apart from
 * revision and time. For every operation of the `Operation` union (read from the source of the core, so a new one has
 * to get its cases here) and for the batches the editor makes of one gesture.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { canonicalJson, createFollowingStore, iconLayer, parseId, toJson, type Document, type DocumentStore, type Node, type Operation } from "@layouthero/core";
import * as F from "./lookTruth.fixture.ts";
import { COMMANDS } from "./lookTruth.commands.ts";
import { everyFieldDocument } from "./everyField.fixture.ts";

const coreSource = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../packages/core/src");

function operationKinds(): string[] {
  const files = fs.readdirSync(coreSource).filter((name) => name.endsWith(".ts") && !name.includes(".test.")).map((name) => fs.readFileSync(path.join(coreSource, name), "utf8"));
  const union = /export type Operation =([^;]+);/.exec(files.find((text) => /export type Operation =/.test(text))!)![1]!;
  const names = [...union.matchAll(/Operation[A-Za-z]+/g)].map((match) => match[0]);
  return names.map((name) => {
    for (const text of files) {
      const found = new RegExp(`interface ${name}\\b[^{]*\\{[^}]*?kind: "([A-Za-z]+)"`).exec(text);
      if (found) return found[1]!;
    }
    throw new Error(`no kind for ${name}`);
  });
}

function canonical(document: Document): string {
  const wire = JSON.parse(toJson(document)) as { manifest: Record<string, unknown> };
  delete wire.manifest.revision;
  delete wire.manifest.created_at;
  delete wire.manifest.updated_at;
  return canonicalJson(wire);
}

const id = parseId;
const PICTURE = "1234".repeat(16);
const rgba = { r: 1, g: 2, b: 3, a: 255 };

/** A random design with a thing of every sort that an operation can change. */
function rich(seed: number): Document {
  const made = F.randomDocument(seed);
  const store = made.store;
  const attempt = (operation: Operation) => {
    const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations: [operation] });
    if (!result.ok) throw new Error(`${operation.kind}: ${result.error.message}`);
  };
  const doc = () => store.getDocument() as Document;
  const roots = () => F.pageOf(doc()).ordered_root_ids;
  attempt({ kind: "CreatePage", id: id("pg2"), name: "Second" });
  attempt({ kind: "CreateSection", page_id: id("pg"), id: id("sec"), name: "Section", frame_ids: [roots()[3]!] });
  attempt({ kind: "AddGuide", page_id: id("pg"), guide: { id: id("guide"), axis: "x", position: 40 } });
  attempt({ kind: "CreateExportArea", page_id: id("pg"), id: id("area"), name: "Area", rect: { x: 0, y: 0, width: 100, height: 80 } });
  attempt({ kind: "SetSite", patch: { url: "https://example.com" } });
  attempt({ kind: "PutSiteFile", path: "llms.txt", text: "one" });
  attempt({ kind: "SetPageWeb", id: id("pg2"), patch: { path: "second", title: "Second" } });
  attempt({ kind: "SetExportPresets", presets: [{ id: id("preset"), name: "Web", rows: [{ format: "png" }] }] });
  attempt({ kind: "CreatePrototypeLink", page_id: id("pg"), id: id("link"), source_node_id: roots()[4]!, trigger: "click", target_frame_id: roots()[5]! });
  attempt({ kind: "SetPrototypeStartFrame", page_id: id("pg"), frame_id: roots()[4]! });
  attempt({ kind: "SetQualityReview", rule: "rule", node_id: roots()[0]!, fingerprint: "print", actor: "someone", at: "2026-12-21T00:00:00Z" });
  attempt({ kind: "CreateNode", node: iconLayer({ drawing: ICON, x: 900, y: 600, id: id("icon") }), page_id: id("pg") });
  attempt({ kind: "CreateNode", node: F.leaf("words", "text", null, [700, 600, 160, 60], { text: { characters: "one two\nthree", font_size: 14, font_id: "inter-regular-4.0" } }), page_id: id("pg") });
  attempt({ kind: "CreateNode", node: F.leaf("grid", "frame", null, [500, 600, 160, 90], { layout: { kind: "grid", columns: 2, gap: 4, row_gap: 4, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } }), page_id: id("pg") });
  attempt({ kind: "CreateNode", node: F.leaf("cell", "rect", "grid", [0, 0, 30, 20], { surface: { fills: [{ id: "fill", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: rgba } }], strokes: [{ id: "stroke", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: rgba }] } }) });
  attempt({ kind: "CreateToken", token: { id: id("t-width"), name: "line", kind: { kind: "spacing" }, value: { value: 3, unit: "px" }, alias: null } });
  attempt({ kind: "CreateTokenCollection", collection: { id: id("col2"), name: "Other" } });
  attempt({ kind: "AddProjectFont", font: { sha256: PICTURE, family: "Mine", name: "Mine", weight: 400, license: "OFL", source: { kind: "file" } as never } });
  return doc();
}

const ICON = {
  icon: { set: "lucide", name: "circle", version: "1", license: "ISC" },
  drawing_box: { width: 24, height: 24, line_width: 2 },
  curves: [{ id: "c1", p0: { x: 3, y: 3 }, c1: { x: 9, y: 3 }, c2: { x: 15, y: 3 }, p1: { x: 21, y: 3 } }],
} as never;

/** Candidate batches of one operation on a document; those the core refuses count for nothing. */
function candidates(d: Document): Record<string, Operation[]> {
  const page = d.manifest.pages[0]!;
  const nodes = page.nodes;
  const byKind = (kind: Node["kind"]) => nodes.filter((node) => node.kind === kind);
  const instances = byKind("instance");
  const frames = byKind("frame");
  const texts = byKind("text").slice(0, 4);
  const plain = nodes.filter((node) => node.kind !== "instance" && node.parent_id).slice(0, 8);
  const some = [...plain, ...instances.slice(0, 3), ...frames.slice(0, 4), ...nodes.filter((node) => node.id.value === "cell")];
  const components = d.components;
  const sets = d.component_sets ?? [];
  const styles = d.styles ?? [];
  const collections = d.token_collections ?? [];
  const tokens = d.tokens;
  const pages = d.manifest.pages;
  const sections = page.sections ?? [];
  const guides = page.guides ?? [];
  const areas = page.export_areas ?? [];
  const links = page.prototype?.links ?? [];
  const ranges = d.manifest.breakpoints ?? [];
  const fonts = d.fonts ?? [];
  const icons = nodes.filter((node) => node.icon);
  const pid = page.id;
  const box = { x: 1, y: 2, width: 30, height: 20, rotation: 0 };
  const each = <T,>(items: readonly T[], make: (item: T, at: number) => Operation | Operation[]): Operation[] => items.flatMap(make);
  const fill = (node: Node) => node.surface?.fills?.[0];
  return {
    CreatePage: [{ kind: "CreatePage", id: id("new-page"), name: "New" }],
    RenamePage: each(pages, (p) => ({ kind: "RenamePage", id: p.id, name: "Renamed" })),
    SetPageCanvas: [{ kind: "SetPageCanvas", id: pid, color: rgba }, { kind: "SetPageCanvas", id: pid, color: null }],
    SetPageModes: each(collections, (c) => [...(c.modes ?? []).map((mode): Operation => ({ kind: "SetPageModes", id: pid, modes: { [c.id.value]: mode.id } })), { kind: "SetPageModes", id: pid, modes: null }]),
    CreateStyle: [{ kind: "CreateStyle", style: { id: id("new-style"), name: "New", kind: "appearance", fills: [] } as never }, { kind: "CreateStyle", style: { id: id("new-fx"), name: "Fx", kind: "effects", blur: { kind: "layer", radius: 4 } } as never }],
    UpdateStyle: each(styles, (s) => [{ kind: "UpdateStyle", id: s.id, patch: { name: "Other", description: "note" } }, { kind: "UpdateStyle", id: s.id, patch: { fills: [], description: null } }]),
    DeleteStyle: each(styles, (s) => [{ kind: "DeleteStyle", id: s.id }, { kind: "DeleteStyle", id: s.id, detach: true }]),
    MoveStyle: each(styles, (s) => [{ kind: "MoveStyle", id: s.id, index: 0 }, { kind: "MoveStyle", id: s.id, index: styles.length - 1 }]),
    SetFallbackFonts: [{ kind: "SetFallbackFonts", emoji: true }, { kind: "SetFallbackFonts", emoji: false }, { kind: "SetFallbackFonts", cjk: "ja" as never }, { kind: "SetFallbackFonts", cjk: null }],
    SetAnimatedPictures: [{ kind: "SetAnimatedPictures", add: [PICTURE] }, ...(d.animated_pictures ?? []).map((picture): Operation => ({ kind: "SetAnimatedPictures", remove: [picture] }))],
    ReorderPage: [{ kind: "ReorderPage", id: pid, index: 1 }],
    DeletePage: [...pages.map((p): Operation => ({ kind: "DeletePage", id: p.id })), { kind: "DeletePage", id: pid, replacement_page: { id: id("spare"), name: "Spare" } }],
    DuplicatePage: each(pages, (p) => ({ kind: "DuplicatePage", id: p.id, new_id: id(`${p.id.value}-copy`), name: "Copy" })),
    MoveNodeToPage: each(page.ordered_root_ids, (root) => ({ kind: "MoveNodeToPage", id: root, page_id: pages[pages.length - 1]!.id, remove_links: true })),
    CreateSection: [{ kind: "CreateSection", page_id: pid, id: id("new-section"), name: "New" }, { kind: "CreateSection", page_id: pid, id: id("new-section"), name: "New", frame_ids: [page.ordered_root_ids[0]!] }],
    RenameSection: each(sections, (s) => ({ kind: "RenameSection", page_id: pid, id: s.id, name: "Renamed" })),
    DeleteSection: each(sections, (s) => ({ kind: "DeleteSection", page_id: pid, id: s.id })),
    SetSectionFrames: each(sections, (s) => [{ kind: "SetSectionFrames", page_id: pid, id: s.id, frame_ids: [] }, { kind: "SetSectionFrames", page_id: pid, id: s.id, frame_ids: page.ordered_root_ids.slice(0, 2) }]),
    AddGuide: [{ kind: "AddGuide", page_id: pid, guide: { id: id("new-guide"), axis: "y", position: 5 } }, ...frames.slice(0, 3).map((f): Operation => ({ kind: "AddGuide", page_id: pid, node_id: f.id, guide: { id: id("new-guide"), axis: "y", position: 5 } }))],
    UpdateGuide: each(guides, (g) => ({ kind: "UpdateGuide", page_id: pid, id: g.id, position: 77, locked: true, color: rgba, axis: "y" })),
    RemoveGuide: each(guides, (g) => ({ kind: "RemoveGuide", page_id: pid, id: g.id })),
    CreateExportArea: [{ kind: "CreateExportArea", page_id: pid, id: id("new-area"), name: "New", rect: { x: 1, y: 1, width: 9, height: 9 } }],
    UpdateExportArea: each(areas, (a) => [{ kind: "UpdateExportArea", page_id: pid, id: a.id, patch: { name: "Other", export_settings: [{ format: "png", suffix: "@2x" }] } }, { kind: "UpdateExportArea", page_id: pid, id: a.id, patch: { export_settings: null } }]),
    DeleteExportArea: each(areas, (a) => ({ kind: "DeleteExportArea", page_id: pid, id: a.id })),
    SetExportPresets: [{ kind: "SetExportPresets", presets: [] }, { kind: "SetExportPresets", presets: [{ id: id("p9"), name: "Nine", rows: [{ format: "svg" } as never] }] }],
    SetPrototypeStartFrame: [{ kind: "SetPrototypeStartFrame", page_id: pid, frame_id: null }, ...page.ordered_root_ids.slice(0, 3).map((root): Operation => ({ kind: "SetPrototypeStartFrame", page_id: pid, frame_id: root }))],
    CreatePrototypeLink: each(page.ordered_root_ids.slice(0, 5), (root) => ({ kind: "CreatePrototypeLink", page_id: pid, id: id("new-link"), source_node_id: root, trigger: "hover", target_frame_id: page.ordered_root_ids.at(-1)! })),
    DeletePrototypeLink: each(links, (l) => ({ kind: "DeletePrototypeLink", page_id: pid, id: l.id })),
    SetQualityReview: each(some.slice(0, 3), (n) => ({ kind: "SetQualityReview", rule: "r2", node_id: n.id, fingerprint: "f", actor: "a", at: "2026-12-22T00:00:00Z" })),
    ClearQualityReview: each(d.quality_reviews ?? [], (r) => ({ kind: "ClearQualityReview", rule: r.rule, node_id: r.node_id })),
    FormatText: each(texts, (t) => [{ kind: "FormatText", id: t.id, start: 0, end: 1, format: { underline: true, color: rgba as never, font_size: 20 } }, { kind: "FormatText", id: t.id, start: 0, end: (t.text!.characters as string).length, format: { font_size: 22, link: "https://example.com" } }, { kind: "FormatText", id: t.id, start: 0, end: 1, format: { underline: false, color: null } }]),
    FormatList: each(texts, (t) => [{ kind: "FormatList", id: t.id, from: 0, to: 1, list: { kind: "bullet" as never } }, { kind: "FormatList", id: t.id, from: 0, to: 1, list: null }]),
    SetTextRuns: each(texts, (t) => [{ kind: "SetTextRuns", id: t.id, runs: [{ start: 0, end: 1, underline: true }] as never }, { kind: "SetTextRuns", id: t.id, runs: [] }]),
    AddProjectFont: [{ kind: "AddProjectFont", font: { sha256: "5".repeat(64), family: "Other", name: "Other", weight: 700, license: "OFL", source: { kind: "file" } as never } }],
    RemoveProjectFont: each(fonts, (f) => ({ kind: "RemoveProjectFont", sha256: f.sha256 })),
    SetProjectFontLicense: each(fonts, (f) => ({ kind: "SetProjectFontLicense", sha256: f.sha256, license: "Other" })),
    CreateNode: [
      { kind: "CreateNode", node: F.leaf("new", "rect", null, [1, 1, 9, 9]), page_id: pid },
      ...frames.slice(0, 6).map((f): Operation => ({ kind: "CreateNode", node: F.leaf("new", "rect", f.id.value, [1, 1, 9, 9]) })),
      ...instances.slice(0, 4).map((i): Operation => ({ kind: "CreateNode", node: F.leaf("new", "rect", i.id.value, [1, 1, 9, 9], { slot: "slot1" }) })),
    ],
    UpdateNode: each(some, (n) => [
      { kind: "UpdateNode", id: n.id, patch: { name: "Renamed", visible: !n.visible, locked: true } },
      { kind: "UpdateNode", id: n.id, patch: { geometry: { ...box, rotation: 30 }, opacity: 0.3 } },
      { kind: "UpdateNode", id: n.id, patch: { paint: { kind: "none" }, surface: null } as never },
      { kind: "UpdateNode", id: n.id, patch: { size_mode: ["hug", "fill"], min: [1, 1], max: [500, 500], clip_content: false } as never },
      { kind: "UpdateNode", id: n.id, patch: { style: null, effect_style: null, modes: null, element: null, accessibility: { label: "l" } } as never },
      ...(n.text ? [{ kind: "UpdateNode" as const, id: n.id, patch: { text: { ...n.text, characters: "Different words", runs: undefined } } as never }] : []),
    ]),
    SwapIcon: each(icons, (n) => ({ kind: "SwapIcon", id: n.id, drawing: { ...(ICON as object), icon: { set: "lucide", name: "square", version: "1", license: "ISC" } } as never })),
    SetIconStyle: each(icons, (n) => ({ kind: "SetIconStyle", id: n.id, style: { color: rgba, line_width: 3, label: "Icon", line_fixed: true } })),
    MoveNode: each(some, (n) => [{ kind: "MoveNode", id: n.id, parent_id: null }, { kind: "MoveNode", id: n.id, parent_id: n.parent_id, index: 0 }, ...frames.slice(0, 3).map((f): Operation => ({ kind: "MoveNode", id: n.id, parent_id: f.id, index: 0 }))]),
    DeleteNode: each([...some, ...page.ordered_root_ids.map((root) => nodes.find((n) => n.id.value === root.value)!)], (n) => ({ kind: "DeleteNode", id: n.id })),
    SetLayout: each(frames.slice(0, 6), (f) => [{ kind: "SetLayout", id: f.id, layout: { kind: "none" } }, { kind: "SetLayout", id: f.id, layout: { kind: "row", gap: 2, padding: { top: 1, right: 1, bottom: 1, left: 1 }, align: "center" } }]),
    SetPlacement: each(some, (n) => [{ kind: "SetPlacement", id: n.id, placement: { x: { kind: "stretch", start: 1, end: 2 }, y: { kind: "end", offset: 3 } } }, { kind: "SetPlacement", id: n.id, placement: null, position: { x: 4, y: 5 } }]),
    SetGridSpan: each(some, (n) => [{ kind: "SetGridSpan", id: n.id, grid_span: { columns: 2 } }, { kind: "SetGridSpan", id: n.id, grid_span: null }]),
    SetGridCell: each(some, (n) => [{ kind: "SetGridCell", id: n.id, grid_cell: { column: 2, row: 2 } }, { kind: "SetGridCell", id: n.id, grid_cell: null }]),
    SetLayoutItem: each(some, (n) => [{ kind: "SetLayoutItem", id: n.id, set: { align_self: "end", margin: { top: 3 }, keeps_space: true, size_rel: { width: { percent: 33, of: "parent" } } } }, { kind: "SetLayoutItem", id: n.id, set: { align_self: null, margin: null, size_rel: null } }]),
    DefineBreakpoint: [{ kind: "DefineBreakpoint", breakpoint: { id: id("wide"), name: "Wide", min_width: 2000, max_width: null } }],
    UpdateBreakpoint: each(ranges, (r) => ({ kind: "UpdateBreakpoint", breakpoint: { ...r, name: "Other", max_width: 300 } })),
    DeleteBreakpoint: each(ranges, (r) => ({ kind: "DeleteBreakpoint", id: r.id })),
    SetWidthOverride: each(some, (n) => ranges.map((r): Operation => ({ kind: "SetWidthOverride", id: n.id, range_ids: [r.id], set: { visible: false, size: { width: 11 }, min: [2, 2] } }))),
    ClearWidthOverride: each(nodes.filter((n) => n.width_overrides).slice(0, 4), (n) => [{ kind: "ClearWidthOverride", id: n.id, range_ids: n.width_overrides![0]!.range_ids }, { kind: "ClearWidthOverride", id: n.id, range_ids: n.width_overrides![0]!.range_ids, properties: ["visible"] as never }]),
    SetStyle: each(some, (n) => ({ kind: "SetStyle", id: n.id, paint: { kind: "solid", ...rgba } })),
    CreateToken: [{ kind: "CreateToken", token: { id: id("new-token"), name: "new", kind: { kind: "number" }, value: 4, alias: null } }],
    UpdateToken: each(tokens, (t) => [{ kind: "UpdateToken", id: t.id, patch: { name: "other.name", description: "d" } }, { kind: "UpdateToken", id: t.id, patch: { mode_values: null, description: null, collection: null } }, { kind: "UpdateToken", id: t.id, patch: { value: t.kind.kind === "color" ? "#010203" : { value: 9, unit: "px" } } }]),
    DeleteToken: each(tokens, (t) => ({ kind: "DeleteToken", id: t.id })),
    CreateTokenCollection: [{ kind: "CreateTokenCollection", collection: { id: id("new-collection"), name: "New", default_mode: "a", modes: [{ id: "a", name: "A" }] } }],
    UpdateTokenCollection: each(collections, (c) => [{ kind: "UpdateTokenCollection", id: c.id, patch: { name: "Other", description: "d" } }, { kind: "UpdateTokenCollection", id: c.id, patch: { modes: null }, detach: true }, { kind: "UpdateTokenCollection", id: c.id, patch: { modes: (c.modes ?? []).slice(0, 1), default_mode: c.modes?.[0]?.id ?? null }, detach: true }]),
    DeleteTokenCollection: each(collections, (c) => [{ kind: "DeleteTokenCollection", id: c.id }, { kind: "DeleteTokenCollection", id: c.id, detach: true }]),
    MoveTokenCollection: each(collections, (c) => [{ kind: "MoveTokenCollection", id: c.id, before: null }, { kind: "MoveTokenCollection", id: c.id, before: collections[0]!.id }]),
    MoveTokens: each(tokens, (t) => [{ kind: "MoveTokens", ids: [t.id], before: null }, { kind: "MoveTokens", ids: [t.id], before: tokens[0]!.id }]),
    SetSite: [{ kind: "SetSite", patch: { url: "https://example.org", hidden: true } }, { kind: "SetSite", patch: { url: null, icon: null, hidden: null } }],
    SetPageWeb: each(pages, (p) => [{ kind: "SetPageWeb", id: p.id, patch: { path: "other", title: "Title", description: "Words", image: { node_id: page.ordered_root_ids[0]! }, hidden: true } }, { kind: "SetPageWeb", id: p.id, patch: { path: null, title: null, description: null, image: null, hidden: false } }]),
    PutSiteFile: [{ kind: "PutSiteFile", path: "llms.txt", text: "two" }, { kind: "PutSiteFile", path: "ads.txt", text: "one" }],
    DeleteSiteFile: each(d.manifest.site?.files ?? [], (file) => ({ kind: "DeleteSiteFile", path: file.path })),
    SetArtworkTheme: [{ kind: "SetArtworkTheme", theme: "dark" }, { kind: "SetArtworkTheme", theme: "light" }],
    SetLanguage: [{ kind: "SetLanguage", language: "de" }, { kind: "SetLanguage", language: null }, { kind: "SetLanguage", page_id: pid, language: "pl" }],
    BindToken: each(some, (n) => tokens.slice(0, 6).flatMap((t): Operation[] => (["fill", "gap", "opacity", "width"] as const).map((property) => ({ kind: "BindToken", node_id: n.id, property, token_id: t.id }))).concat([{ kind: "BindToken", node_id: n.id, property: "fill", token_id: null }])),
    BindItemToken: each(some.filter(fill), (n) => [{ kind: "BindItemToken", node_id: n.id, list: "fills", item: fill(n)!.id, property: "color", token_id: tokens.find((t) => t.kind.kind === "color")?.id ?? null }, { kind: "BindItemToken", node_id: n.id, list: "strokes", item: n.surface?.strokes?.[0]?.id ?? "none", property: "width", token_id: tokens.find((t) => t.kind.kind === "spacing")?.id ?? null }]),
    CreateComponent: [{ kind: "CreateComponent", component: { id: id("new-comp"), name: "New", root_node_id: id("new-root"), nodes: [F.leaf("new-root", "frame", null, [0, 0, 9, 9])], overrides_whitelist: ["paint"] } }],
    UpdateComponent: each(components, (c) => [{ kind: "UpdateComponent", id: c.id, patch: { name: "Other", description: "d", group: "g", keywords: ["k"] } as never, confirm: true }, { kind: "UpdateComponent", id: c.id, patch: { slots: [], properties: [], overrides_whitelist: [] } as never, confirm: true }, { kind: "UpdateComponent", id: c.id, patch: { nodes: c.nodes.map((n) => ({ ...n, name: `${n.name}!` })) } as never, confirm: true }]),
    DeleteComponent: each(components, (c) => [{ kind: "DeleteComponent", id: c.id, confirm: true }, { kind: "DeleteComponent", id: c.id, detach_instances: true, confirm: true }]),
    CreateComponentSet: components.length > 1 ? [{ kind: "CreateComponentSet", set: { id: id("new-set"), name: "New", axes: [{ name: "a", values: ["1", "2"] }], members: [{ component_id: components[0]!.id, values: ["1"] }, { component_id: components[1]!.id, values: ["2"] }] } }] : [],
    UpdateComponentSet: each(sets, (s) => [{ kind: "UpdateComponentSet", id: s.id, patch: { name: "Other" } }, { kind: "UpdateComponentSet", id: s.id, patch: { members: s.members.slice(0, 1), axes: s.axes, width_axis: null }, confirm: true }]),
    DeleteComponentSet: each(sets, (s) => ({ kind: "DeleteComponentSet", id: s.id, confirm: true })),
    CreateInstance: each(components, (c) => [{ kind: "CreateInstance", id: id("new-inst"), component_id: c.id, page_id: pid }, ...frames.slice(0, 2).map((f): Operation => ({ kind: "CreateInstance", id: id("new-inst"), component_id: c.id, parent_id: f.id, name: "n" }))]),
    SetOverride: each(instances, (i) => (components.find((c) => c.id.value === i.component_ref?.value)?.overrides_whitelist ?? []).slice(0, 8).map((key): Operation => ({ kind: "SetOverride", instance_id: i.id, key, value: key.endsWith("characters") ? "v" : key.endsWith("visible") ? false : key.endsWith("name") ? "v" : key.endsWith("paint") ? { kind: "solid", ...rgba } : key.endsWith("font_size") ? 19 : key.endsWith("fill") ? { token_id: "t-color" } : null }))),
    ResetOverride: each(instances.filter((i) => Object.keys(i.overrides).length), (i) => [{ kind: "ResetOverride", instance_id: i.id }, { kind: "ResetOverride", instance_id: i.id, key: Object.keys(i.overrides)[0]! }]),
    PushOverrides: each(instances.filter((i) => Object.keys(i.overrides).length), (i) => ({ kind: "PushOverrides", instance_id: i.id, confirm: true })),
    SetInstanceVariant: each(instances, (i) => sets.flatMap((s) => s.axes[0]!.values.map((value): Operation => ({ kind: "SetInstanceVariant", instance_id: i.id, variant: { [s.axes[0]!.name]: value } })))),
    DetachInstance: each(instances, (i) => [{ kind: "DetachInstance", instance_id: i.id }, { kind: "DetachInstance", instance_id: i.id, deep: true }]),
    SwapInstance: each(instances, (i) => components.map((c): Operation => ({ kind: "SwapInstance", instance_id: i.id, target_component_id: c.id, confirm: true }))),
    PublishLibraryRelease: [{ kind: "PublishLibraryRelease", version: "9.0.0" }],
    PinLibraryRelease: [...(d.library_releases ?? []).map((r: { version: string }): Operation => ({ kind: "PinLibraryRelease", version: r.version })), { kind: "PinLibraryRelease", version: null }],
    MigrateInstances: each(instances, (i) => components.map((c): Operation => ({ kind: "MigrateInstances", instance_ids: [i.id], target_component_id: c.id, field_map: [], confirm: true }))),
    RecordCodeConsistency: [{ kind: "RecordCodeConsistency", code_contracts: [] }, { kind: "RecordCodeConsistency", code_contracts: null }],
  };
}

/** Applies each batch on a fresh history and on one long one; says where undo or redo gives another document. */
function check(base: Document, batches: Operation[][]): { applied: number; wrong: string[] } {
  const wrong: string[] = [];
  let applied = 0;
  let store: DocumentStore | null = null;
  let start = "";
  for (const operations of batches) {
    if (!store) {
      store = F.storeOf(base);
      start = canonical(store.getDocument() as Document);
    }
    const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
    if (!result.ok) continue;
    applied++;
    const after = canonical(store.getDocument() as Document);
    const label = JSON.stringify(operations).slice(0, 200);
    const undone = store.undo();
    if (!undone.ok) wrong.push(`undo refused (${undone.error.message}): ${label}`);
    else if (canonical(store.getDocument() as Document) !== start) wrong.push(`undo: ${label}`);
    const redone = store.redo();
    if (!redone.ok) wrong.push(`redo refused (${redone.error.message}): ${label}`);
    else if (canonical(store.getDocument() as Document) !== after) wrong.push(`redo: ${label}`);
    const again = store.undo();
    if (!again.ok || canonical(store.getDocument() as Document) !== start) {
      wrong.push(`second undo: ${label}`);
      store = null;
    }
  }
  return { applied, wrong };
}

/** A long history: many edits, all undone and then all redone, every state compared. */
function walk(base: Document, batches: Operation[][]): string[] {
  const store = F.storeOf(base);
  const states = [canonical(store.getDocument() as Document)];
  const labels: string[] = [];
  for (const operations of batches) {
    if (!store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations }).ok) continue;
    states.push(canonical(store.getDocument() as Document));
    labels.push(operations.map((o) => o.kind).join("+"));
    if (labels.length === 40) break;
  }
  const wrong: string[] = [];
  for (let at = labels.length - 1; at >= 0; at--) {
    if (!store.undo().ok || canonical(store.getDocument() as Document) !== states[at]) wrong.push(`undo of step ${at} ${labels[at]}`);
  }
  for (let at = 0; at < labels.length; at++) {
    if (!store.redo().ok || canonical(store.getDocument() as Document) !== states[at + 1]) wrong.push(`redo of step ${at} ${labels[at]}`);
  }
  return wrong;
}

function bases(): Array<[string, Document]> {
  return [
    ["every field", everyFieldDocument()],
    ...[1, 2].map((seed): [string, Document] => {
      vi.spyOn(Math, "random").mockImplementation(F.seeded(seed * 97));
      return [`random ${seed}`, rich(seed)];
    }),
  ];
}

describe("undo and redo give back exactly what was there", () => {
  it("for every operation of the core", () => {
    const applied = new Map<string, number>();
    const wrong: string[] = [];
    const all = bases();
    for (const [name, base] of all) {
      const made = candidates(base);
      for (const kind of operationKinds()) {
        // A few places of each sort are enough; which ones differ from design to design.
        const list = made[kind] ?? [];
        const step = Math.max(1, Math.floor(list.length / 6));
        const chosen = list.filter((_, at) => at % step === 0);
        const result = check(base, chosen.map((operation) => [operation]));
        applied.set(kind, (applied.get(kind) ?? 0) + result.applied);
        wrong.push(...result.wrong.map((text) => `${name}: ${text}`));
      }
    }
    expect(wrong).toEqual([]);
    // Every operation was done at least once; a new one needs its case above.
    expect(operationKinds().filter((kind) => !applied.get(kind))).toEqual([]);
  }, 60_000);

  it("through long histories of mixed edits", () => {
    const wrong: string[] = [];
    for (const [name, base] of bases()) {
      const made = Object.values(candidates(base)).flatMap((list) => list);
      const rnd = F.seeded(name.length);
      for (let round = 0; round < 1; round++) {
        const shuffled = [...made].sort(() => rnd() - 0.5);
        wrong.push(...walk(base, shuffled.map((operation) => [operation])).map((text) => `${name} round ${round}: ${text}`));
      }
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it("for a key held down, which makes one step of many batches", () => {
    const base = bases()[1]![1];
    const store = F.storeOf(base);
    const start = canonical(store.getDocument() as Document);
    const startRevision = store.getRevision();
    const page = F.pageOf(store.getDocument() as Document);
    // A layer of a component's source, so that the components that follow it are part of the step.
    const moved = [page.nodes.find((n) => n.kind !== "instance" && n.parent_id)!, page.nodes.find((n) => n.kind === "instance")!];
    for (let press = 0; press < 5; press++) {
      const operations: Operation[] = moved.map((n) => ({ kind: "UpdateNode", id: n.id, patch: { geometry: { ...n.geometry, x: n.geometry.x + press + 1 } } }));
      const batch = { expected_revision: store.getRevision(), operations };
      const result = press ? store.applyToStep(batch, startRevision) : store.applyBatch(batch);
      expect(result.ok).toBe(true);
    }
    const after = canonical(store.getDocument() as Document);
    expect(store.undo().ok).toBe(true);
    expect(canonical(store.getDocument() as Document)).toBe(start);
    expect(store.redo().ok).toBe(true);
    expect(canonical(store.getDocument() as Document)).toBe(after);
  });

  it.skipIf(!F.hasWasm)("for the batches the editor makes of one gesture", async () => {
    const renderer = await F.openRenderer();
    const wrong: string[] = [];
    let gestures = 0;
    try {
      for (const seed of [1, 2]) {
        vi.spyOn(Math, "random").mockImplementation(F.seeded(seed * 97));
        const document = F.randomDocument(seed).store.getDocument() as Document;
        const scene = F.boxesOf(renderer, document);
        for (const command of COMMANDS) {
          const places = command.places(document);
          for (let at = 0; at < places.length; at += Math.max(1, Math.floor(places.length / 3))) {
            const store = F.storeOf(document);
            const states = [canonical(store.getDocument() as Document)];
            const applyBatch = store.applyBatch.bind(store);
            vi.spyOn(store, "applyBatch").mockImplementation((...args) => {
              const result = applyBatch(...args);
              if (result.ok) states.push(canonical(store.getDocument() as Document));
              return result;
            });
            // The look is not asked for here.
            command.run({ renderer: { ...renderer, projectFrame: () => ({ rgba: new Uint8Array(0), nodes: [] }) } as never, store, scene, before: [] }, places[at]!);
            if (states.length === 1) continue;
            gestures++;
            const label = `seed ${seed}: ${command.name} on ${places[at]}`;
            for (let step = states.length - 2; step >= 0; step--) if (!store.undo().ok || canonical(store.getDocument() as Document) !== states[step]) wrong.push(`${label}: undo ${step}`);
            for (let step = 1; step < states.length; step++) if (!store.redo().ok || canonical(store.getDocument() as Document) !== states[step]) wrong.push(`${label}: redo ${step}`);
          }
        }
      }
    } finally {
      renderer.dispose();
    }
    expect(wrong).toEqual([]);
    expect(gestures).toBeGreaterThan(60);
  }, 60_000);
});
