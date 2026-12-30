// E075: what a set of changes to the code becomes: existing commands, what goes, what lets go of a variable or a
// saved style, and every change that is not applied, with its line. Nothing here edits the stored document.
import {
  DocumentStore,
  axesFields,
  boundNode,
  boundTokenId,
  effectiveArtworkTheme,
  interFace,
  isAnchored,
  layoutAxes,
  reconcileRuns,
  resolveNodeTypography,
  runsOf,
  drawnFace,
  styleFace,
  parseId,
  type CrossAlignment,
  type Distribution,
  type Document,
  type Layout,
  type Node,
  type NodePatch,
  type Operation,
  type TextBody,
  type TokenBindingProperty,
} from "@layouthero/core";
import type { FrameCode, LayerRef } from "./generate.ts";
import { CORNERS, textPieces, type Added, type Change, type Finding, type ReadResult, type Written } from "./changes.ts";
import { paint, plain, px } from "./values.ts";
import { withHandDetach } from "../handDetach.ts";
import { withOwnSize } from "../ownSizeByHand.ts";
import { createNodeCommand } from "../frameCommand.ts";

type StyleChange = Extract<Change, { kind: "style" }>;
type TextChange = Extract<Change, { kind: "text" }>;

export interface Plan {
  operations: Operation[];
  findings: Finding[];
  removed: { key: string; name: string }[];
  /** Variables a layer lets go of, and the saved styles taken off. */
  detached: { layer: string; name: string }[];
  styles: string[];
  /** Prototype links that will lead nowhere. */
  links: { from: string; to: string }[];
  /** The document as the operations leave it. */
  document: Document;
}

/** The limits of the values the editor takes; a value outside is a finding, never a cut value. */
export const LIMITS = { size: 100_000, space: 10_000, fontSize: 1000, lineHeight: 2000 };

type Problem = "property" | "value" | "limit" | "no_auto_layout" | "inside_instance" | "gradient_fill" | "no_weight" | "text_colour" | "layer_colour" | "list_lines" | "text_pieces";

interface Built {
  patch: NodePatch;
  unbind: TokenBindingProperty[];
  problems: { code: Problem; change: StyleChange | TextChange }[];
}

/** Writes one change of a declaration into `patch`; the problem, when the layer cannot take it. */
function write(document: Document, seen: Node, built: Built, change: StyleChange, group: readonly StyleChange[]): Problem | null {
  const { property, to } = change;
  const { patch } = built;
  const layout = (): Layout => patch.layout ?? seen.layout;
  const set = (next: Layout): null => {
    patch.layout = next;
    return null;
  };
  const let_go = (...properties: TokenBindingProperty[]): void => {
    built.unbind.push(...properties.filter((name) => boundTokenId(seen, name)));
  };
  const within = (value: number | null, low: number, high: number): Problem | null => (value === null ? "value" : value < low || value > high ? "limit" : null);

  if (property === "width" || property === "height") {
    const axis = property === "width" ? 0 : 1;
    const mode = [...(patch.size_mode ?? seen.size_mode)] as Node["size_mode"];
    if (to === "max-content") {
      mode[axis] = "hug";
    } else {
      const value = to === null ? null : px(to);
      const problem = within(value, 0, LIMITS.size);
      if (problem || value === 0) return problem ?? "limit";
      mode[axis] = "fixed";
      patch.geometry = { ...(patch.geometry ?? seen.geometry), [property]: value! };
    }
    patch.size_mode = mode;
    let_go(property);
    return null;
  }

  if (property === "left" || property === "top") {
    // Only where the layer stands freely in a frame: in an auto layout, or held by a side, its place is not a number of its own.
    const parent = seen.parent_id && document.manifest.pages.flatMap((page) => page.nodes).find((node) => node.id.value === seen.parent_id!.value);
    if (!parent || parent.layout.kind !== "none" || isAnchored(seen)) return "property";
    const value = to === null ? 0 : px(to);
    const problem = within(value, -LIMITS.size, LIMITS.size);
    if (problem) return problem;
    patch.geometry = { ...(patch.geometry ?? seen.geometry), [property === "left" ? "x" : "y"]: value! };
    return null;
  }
  const side = /^padding-(top|right|bottom|left)$/.exec(property)?.[1] as "top" | "right" | "bottom" | "left" | undefined;
  if (side) {
    const now = layout();
    if (now.kind === "none") return "no_auto_layout";
    const value = to === null ? 0 : px(to);
    const problem = within(value, 0, LIMITS.space);
    if (problem) return problem;
    let_go(`padding_${side}`, "padding");
    return set({ ...now, padding: { ...now.padding, [side]: value! } });
  }

  if (property === "row-gap" || property === "column-gap") {
    const now = layout();
    if (now.kind === "none") return "no_auto_layout";
    const value = to === null ? 0 : px(to);
    const problem = within(value, 0, LIMITS.space);
    if (problem) return problem;
    const main = now.kind === "column" ? "row-gap" : "column-gap";
    if (property === main) {
      let_go("gap");
      return set({ ...now, gap: value! });
    }
    if (now.kind === "wrap" || now.kind === "grid") {
      let_go("row_gap");
      return set({ ...now, row_gap: value! });
    }
    // The other gap of a row or a column has no effect; with `gap:` both change, and only one counts.
    return group.some((item) => item.property === main) ? null : "property";
  }

  if (property === "display") {
    const now = layout();
    if (to === "block") return set({ kind: "none" });
    if (to === "flex") return now.kind === "row" || now.kind === "column" || now.kind === "wrap" ? null : set({ kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" });
    return "value";
  }
  if (property === "flex-direction" || property === "flex-wrap") {
    const now = layout();
    if (now.kind !== "row" && now.kind !== "column" && now.kind !== "wrap") return "no_auto_layout";
    const value = to ?? (property === "flex-wrap" ? "nowrap" : "row");
    const { kind, reverse, ...rest } = now as Extract<Layout, { kind: "row" | "column" | "wrap" }>;
    const { row_gap, align_content, ...shared } = rest as typeof rest & { row_gap?: number; align_content?: string };
    const wrapped = (gap: number, reversed: boolean | undefined): Layout => ({ ...shared, kind: "wrap", gap, row_gap: row_gap ?? gap, ...(align_content ? { align_content } : {}), ...(reversed ? { reverse: true } : {}) }) as Layout;
    if (property === "flex-wrap") {
      if (value === "nowrap") return kind === "wrap" ? set({ ...shared, kind: "row", ...(reverse ? { reverse } : {}) } as Layout) : null;
      if (value !== "wrap" || kind === "column") return "value";
      return kind === "wrap" ? null : set(wrapped(now.gap, reverse));
    }
    const found = /^(row|column)(-reverse)?$/.exec(value);
    if (!found || (kind === "wrap" && found[1] === "column")) return "value";
    if (kind === "wrap") return set(wrapped(now.gap, Boolean(found[2])));
    return set({ ...shared, kind: found[1] as "row" | "column", ...(found[2] ? { reverse: true as const } : {}) } as Layout);
  }
  if (property === "align-items" || property === "justify-content" || property === "align-content") {
    const now = layout();
    if (now.kind !== "row" && now.kind !== "column" && now.kind !== "wrap") return now.kind === "grid" ? "property" : "no_auto_layout";
    const word = (to ?? "flex-start").replace(/^safe /, "").replace(/^flex-/, "").replace(/^space-/, "");
    const places: Record<string, Distribution> = { start: "start", center: "center", end: "end", between: "between", around: "around", evenly: "evenly" };
    if (property === "align-content") {
      if (now.kind !== "wrap" || !places[word]) return "value";
      const { align_content: _, ...rest } = now;
      return set(word === "start" ? rest : { ...rest, align_content: places[word] });
    }
    const axes = layoutAxes(now);
    const { distribute: _, baseline, ...rest } = now;
    if (property === "align-items") {
      // Removed, CSS stretches: the layout has no such thing for a frame as a whole.
      if (to === null) return "value";
      if (to === "baseline") return now.kind === "column" ? "value" : set({ ...now, baseline: true });
      if (word !== "start" && word !== "center" && word !== "end") return "value";
      return set({ ...rest, ...axesFields(axes.main, word as CrossAlignment) });
    }
    if (!places[word]) return "value";
    return set({ ...rest, ...(baseline ? { baseline } : {}), ...axesFields(places[word]!, axes.cross) });
  }

  if (property === "background-color" || property === "color") {
    if (property === "color" && seen.kind !== "text") return "text_colour";
    if (property === "background-color" && seen.kind === "text") return "layer_colour";
    if ((seen.surface?.fills?.length ?? 0) > 0 || seen.asset_ref) return "gradient_fill";
    const value = to === null ? (property === "color" ? null : ({ kind: "none" } as const)) : paint(to);
    if (!value) return "value";
    patch.paint = value;
    if (boundTokenId(seen, "fill")) {
      if (seen.fill_color_opacity !== undefined) patch.fill_color_opacity = null;
      let_go("fill");
    }
    return null;
  }

  const corner = CORNERS.findIndex((name) => property === `border-${name}-radius`);
  if (corner >= 0) {
    if (seen.kind === "ellipse" || seen.kind === "text") return "property";
    const value = to === null ? 0 : px(to);
    const problem = within(value, 0, LIMITS.space);
    if (problem) return problem;
    const surface = patch.surface ?? seen.surface ?? {};
    const corners = surface.corners ?? { radii: [0, 0, 0, 0] as [number, number, number, number], smooth: 0, proportion_lock: false };
    const radii = [...corners.radii] as [number, number, number, number];
    radii[corner] = value!;
    patch.surface = { ...surface, corners: { ...corners, radii } };
    let_go("radius");
    return null;
  }

  if (property === "opacity") {
    const value = to === null ? 1 : plain(to);
    const problem = within(value, 0, 1);
    if (problem) return problem;
    patch.opacity = value === 1 ? null : value;
    let_go("opacity");
    return null;
  }

  if (seen.kind !== "text" || !seen.text) return "property";
  const text: TextBody = patch.text ?? { ...seen.text };
  const token = boundTokenId(seen, "typography");
  // A text style is several values: with one typed by hand, the layer keeps the others as they are seen.
  const holdTypography = (): void => {
    const typography = resolveNodeTypography(document, seen, effectiveArtworkTheme(document));
    if (!token || !typography) return;
    Object.assign(text, {
      font_size: typography.font_size,
      line_height: typography.line_height ?? null,
      letter_spacing: typography.letter_spacing ?? null,
      font_id: drawnFace(seen.text, typography, document.fonts)?.id ?? text.font_id,
    });
    let_go("typography");
  };
  if (property === "font-size") {
    const value = to === null ? null : px(to);
    const problem = within(value, 1, LIMITS.fontSize);
    if (problem) return problem;
    holdTypography();
    text.font_size = value!;
    let_go("font_size");
  } else if (property === "font-weight") {
    const weight = to === "normal" ? 400 : to === "bold" ? 700 : to === null ? null : plain(to);
    const problem = within(weight, 1, 1000);
    if (problem) return problem;
    const typography = resolveNodeTypography(document, seen, effectiveArtworkTheme(document));
    const family = drawnFace(seen.text, typography, document.fonts)?.family;
    const face = family === undefined ? undefined : family === "Inter" ? interFace(weight!) : styleFace({ font_family: family, font_weight: weight! }, document.fonts);
    if (!face || face.weight !== weight) return "no_weight";
    holdTypography();
    text.font_id = face.id;
    let_go("font_weight");
  } else if (property === "line-height") {
    const unit = to === null ? null : plain(to);
    const value = to === null || to === "normal" ? null : unit !== null ? unit * text.font_size : px(to);
    const problem = to === null || to === "normal" ? null : within(value, 1, LIMITS.lineHeight);
    if (problem) return problem;
    holdTypography();
    text.line_height = value;
    let_go("line_height");
  } else if (property === "text-align") {
    const align = to === null ? null : to === "start" || to === "left" || to === "center" || to === "right" || to === "end" ? to : undefined;
    if (align === undefined) return "value";
    text.align = (align === "start" ? null : align) as TextBody["align"];
  } else return "property";
  patch.text = text;
  return null;
}

/**
 * `characters` with the pieces that changed from `from` to `to` written in. The pieces are the words as the export
 * wrote them; what they leave out of the stored text (spaces at a line's end, the ends of paragraphs) stays.
 */
function changedText(characters: string, from: readonly string[], to: readonly string[], runs: TextBody["runs"]): { characters: string; runs: TextBody["runs"] } | null {
  const letters = [...characters];
  if (from.length === 0) return characters === "" ? { characters: to.join(""), runs } : null;
  if (from.length !== to.length) return to.length === 0 && from.length === 1 ? changedText(characters, from, [""], runs) : null;
  const edits: { start: number; end: number; text: string }[] = [];
  let cursor = 0;
  for (const [index, piece] of from.entries()) {
    const places: number[] = [];
    for (const letter of piece) {
      while (cursor < letters.length && letters[cursor] !== letter && /\s/.test(letters[cursor]!)) cursor += 1;
      if (letters[cursor] !== letter) return null;
      places.push(cursor++);
    }
    const next = to[index]!;
    if (next === piece) continue;
    const before = [...piece];
    const after = [...next];
    let head = 0;
    while (head < before.length && head < after.length && before[head] === after[head]) head += 1;
    let tail = 0;
    while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
    const stop = before.length - tail;
    const start = places[head] ?? (places.length > 0 ? places[places.length - 1]! + 1 : cursor);
    edits.push({ start, end: stop > head ? places[stop - 1]! + 1 : start, text: after.slice(head, after.length - tail).join("") });
  }
  let out = characters;
  let ranges = runs;
  for (const edit of edits.reverse()) {
    const now = [...out];
    const next = [...now.slice(0, edit.start), ...edit.text, ...now.slice(edit.end)].join("");
    if (ranges) ranges = reconcileRuns(out, next, ranges);
    out = next;
  }
  return { characters: out, runs: ranges };
}

function writeText(seen: Node, built: Built, change: TextChange, from: readonly string[]): Problem | null {
  const body = built.patch.text ?? seen.text;
  if (!body) return "property";
  const lines = (value: string) => value.split("\n").length;
  const next = changedText(body.characters, from, change.to, runsOf(body));
  if (!next) return "text_pieces";
  // Which paragraphs are items is counted by paragraphs: with another number of lines it would move.
  if (body.list_items?.length && lines(next.characters) !== lines(body.characters)) return "list_lines";
  const text: TextBody = { ...body, characters: next.characters };
  if (next.runs?.length) text.runs = next.runs;
  else delete text.runs;
  built.patch.text = text;
  if (boundTokenId(seen, "characters")) built.unbind.push("characters");
  return null;
}

// A line height without a unit is a part of the letters' size, so the size comes before it.
const FIRST: Record<string, number> = { display: 0, "flex-wrap": 1, "flex-direction": 2, "font-size": 3 };

function build(document: Document, seen: Node, changes: readonly (StyleChange | TextChange)[], pieces: ReadonlyMap<string, string[]>): Built {
  const built: Built = { patch: {}, unbind: [], problems: [] };
  const styles = changes.filter((change): change is StyleChange => change.kind === "style");
  const ordered = [...changes].sort((a, b) => (a.kind === "style" ? (FIRST[a.property] ?? 4) : 5) - (b.kind === "style" ? (FIRST[b.property] ?? 4) : 5));
  for (const change of ordered) {
    const problem = change.kind === "style" ? write(document, seen, built, change, styles) : writeText(seen, built, change, pieces.get(change.key) ?? []);
    if (problem) built.problems.push({ code: problem, change });
  }
  built.unbind = [...new Set(built.unbind)];
  return built;
}

const findingAt = (change: StyleChange | TextChange, code: string): Finding => ({
  code,
  part: change.kind === "style" ? "css" : "html",
  line: change.line,
  column: change.column,
  layer: change.key,
  ...(change.kind === "style" ? { property: change.property } : {}),
});

/** What a component lets an instance say for a layer inside it, and the name of that key. */
function overridesOf(patch: NodePatch): { suffix: string; value: unknown }[] | null {
  const out: { suffix: string; value: unknown }[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (key === "paint") out.push({ suffix: "paint", value });
    else if (key === "layout") out.push({ suffix: "layout", value });
    else if (key === "opacity") out.push({ suffix: "opacity", value: value ?? 1 });
    else if (key === "text") out.push({ suffix: "text.characters", value: (value as TextBody).characters });
    else return null;
  }
  return out;
}

/** The changes of `read` against the frame `code` of `document`, as the commands that make them. */
export function planEdit(document: Document, code: FrameCode, read: ReadResult): Plan {
  const theme = effectiveArtworkTheme(document);
  const findings = [...read.findings];
  const removed: Plan["removed"] = [];
  const detached: Plan["detached"] = [];
  const styles = new Set<string>();
  const operations: Operation[] = [];
  const store = new DocumentStore({ document: structuredClone(document) });
  const page = () => store.getDocument().manifest.pages.find((item) => item.id.value === code.pageId)!;
  const stored = new Map(document.manifest.pages.find((item) => item.id.value === code.pageId)!.nodes.map((node) => [node.id.value, node]));
  const nodeNow = (id: string): Node | undefined => page().nodes.find((node) => node.id.value === id);
  const nameOfToken = (id: string): string => document.tokens.find((token) => token.id.value === id)?.name ?? id;
  const keyOfId = new Map([...code.layers.values()].map((ref) => [ref.id, ref.key]));
  /** Whether the layer of the page `id`, or one around it, is locked. */
  const locked = (id: string): boolean => {
    for (let node = stored.get(id), left = stored.size; node && left >= 0; node = node.parent_id ? stored.get(node.parent_id.value) : undefined, left -= 1) {
      if (node.locked) return true;
    }
    return false;
  };
  const refOf = (key: string): LayerRef | undefined => code.layers.get(key);
  const pieces = textPieces(code);

  /** Applies `next` to the scratch document as the canvas would; the refusal of the core otherwise. */
  const attempt = (next: Operation[]): { code: string; details?: unknown; message: string } | null => {
    if (next.length === 0) return null;
    const now = store.getDocument();
    const hand = withHandDetach(now, { expected_revision: now.manifest.revision, operations: next });
    const result = store.applyBatch(withOwnSize(now, hand.batch));
    if (!result.ok) return result.error;
    operations.push(...next);
    for (const name of hand.styles) styles.add(name);
    return null;
  };

  // ── What goes ────────────────────────────────────────────────────────────
  const gone = new Set<string>();
  const removals = read.changes.filter((change) => change.kind === "remove");
  const removedKeys = new Set(removals.map((change) => change.key));
  for (const { key, line, column } of removals) {
    const ref = refOf(key);
    if (!ref) continue;
    const refuse = (why: string) => findings.push({ code: why, part: "html", line, column, layer: key });
    if (ref.instanceId && ref.path !== "") {
      if (!removedKeys.has(keyOfId.get(ref.instanceId) ?? "")) refuse("inside_instance");
      continue;
    }
    const node = stored.get(ref.id);
    if (!node) continue;
    // A layer under one that goes is taken with it.
    let above = node.parent_id?.value;
    while (above !== undefined && !removedKeys.has(keyOfId.get(above) ?? "")) above = stored.get(above)?.parent_id?.value;
    if (above !== undefined) continue;
    const all: string[] = [];
    const walk = (id: string): void => {
      all.push(id);
      for (const child of stored.get(id)?.children ?? []) walk(child.value);
    };
    walk(node.id.value);
    // What the text does not show is not taken away with it, and nothing locked is.
    if (locked(node.id.value) || all.some((id) => stored.get(id)!.locked)) refuse("locked");
    else if (all.some((id) => !keyOfId.has(id))) refuse("holds_unshown");
    else if (all.some((id) => !removedKeys.has(keyOfId.get(id)!))) refuse("holds_moved");
    else {
      const error = attempt([{ kind: "DeleteNode", id: node.id }]);
      if (error) findings.push({ code: "refused", part: "html", line, column, layer: key, name: node.name, error });
      else {
        removed.push({ key, name: node.name });
        all.forEach((id) => gone.add(id));
      }
    }
  }

  // ── What changes ─────────────────────────────────────────────────────────
  const groups = new Map<string, (StyleChange | TextChange)[]>();
  for (const change of read.changes) {
    if (change.kind === "style" || change.kind === "text") groups.set(change.key, [...(groups.get(change.key) ?? []), change]);
  }
  for (const [key, changes] of groups) {
    const ref = refOf(key);
    // Gone from the document since the text was opened: said, not passed over.
    if (!ref) {
      findings.push(findingAt(changes[0]!, "layer_gone"));
      continue;
    }
    const inner = ref.instanceId !== undefined;
    const own = stored.get(inner ? ref.instanceId! : ref.id);
    if (!own || gone.has(own.id.value)) continue;
    if (locked(own.id.value) || (inner && code.seen.get(ref.id)?.locked)) {
      findings.push(findingAt(changes[0]!, "locked"));
      continue;
    }
    const seen = inner ? code.seen.get(ref.id)! : boundNode(document, own, theme);
    /** The commands of `subset`, and what they let go of. */
    const commands = (subset: readonly (StyleChange | TextChange)[]) => {
      const built = build(document, seen, subset, pieces);
      const next: Operation[] = [];
      const let_go: string[] = [];
      const problems = [...built.problems];
      if (Object.keys(built.patch).length === 0) return { next, let_go, problems };
      const names = built.unbind.map((property) => boundTokenId(seen, property)!.value);
      if (!inner) {
        next.push(...built.unbind.map((property) => ({ kind: "BindToken" as const, node_id: own.id, property, token_id: null })));
        next.push({ kind: "UpdateNode", id: own.id, patch: built.patch });
        let_go.push(...names.map(nameOfToken));
      } else {
        // The instance itself stands in the page: its size and fading are its own. The rest it says as an override.
        const patch: NodePatch = { ...built.patch };
        if (ref.path === "") {
          const direct: NodePatch = {};
          for (const field of ["geometry", "size_mode", "opacity"] as const) {
            if (patch[field] !== undefined) Object.assign(direct, { [field]: patch[field] });
            delete patch[field];
          }
          if (direct.geometry) {
            const now = own.geometry;
            const shown = seen.geometry;
            // Only the side that was typed is the instance's own.
            direct.geometry = { ...now, x: direct.geometry.x, y: direct.geometry.y, width: direct.geometry.width !== shown.width ? direct.geometry.width : now.width, height: direct.geometry.height !== shown.height ? direct.geometry.height : now.height };
          }
          if (Object.keys(direct).length > 0) next.push({ kind: "UpdateNode", id: own.id, patch: direct });
        }
        // Of a text inside an instance only the words are its own: a size or a weight is the component's.
        const restyled = patch.text !== undefined && Object.entries(patch.text ?? {}).some(([field, value]) => field !== "characters" && field !== "runs" && value !== (seen.text as unknown as Record<string, unknown> | undefined)?.[field]);
        const overrides = restyled ? null : overridesOf(patch);
        if (!overrides) return { next: [], let_go, problems: [...problems, { code: "inside_instance" as const, change: subset[0]! }] };
        for (const { suffix, value } of overrides) {
          next.push({ kind: "SetOverride", instance_id: own.id, key: ref.path === "" ? suffix : `${ref.path}.${suffix}`, value });
        }
        let_go.push(...names.map(nameOfToken));
      }
      return { next, let_go, problems };
    };
    const take = (subset: readonly (StyleChange | TextChange)[], last: boolean): boolean => {
      const made = commands(subset);
      const error = attempt(made.next);
      if (error && !last) return false;
      findings.push(...made.problems.map((problem) => findingAt(problem.change, problem.code)));
      if (error) findings.push({ ...findingAt(subset[0]!, "refused"), name: own.name, error });
      else detached.push(...made.let_go.map((name) => ({ layer: own.name, name })));
      return true;
    };
    // What the core refuses as a whole is tried one declaration at a time: the rest is still applied.
    if (!take(changes, changes.length === 1)) for (const change of changes) take([change], true);
  }

  // ── What is new ──────────────────────────────────────────────────────────
  /** New layers by the layer they stand in, each with the key of what it follows. */
  const fresh = new Map<string, { after: string | null; id: string; key: string }[]>();
  let added = 0;
  const create = (parent: Node, spec: Added): string | null => {
    const kind = spec.tag === "div" && spec.text === null ? "frame" : "text";
    const heading = spec.tag.startsWith("h");
    const made = createNodeCommand({
      document: store.getDocument(),
      pageId: code.pageId,
      name: (spec.text?.trim().split("\n")[0]?.slice(0, 40) || (kind === "frame" ? `${spec.tag} ${++added}` : `${spec.tag}`)) as string,
      kind,
      geometry: { x: 0, y: 0, width: 100, height: kind === "frame" ? 100 : 20 },
      ...(kind === "text" ? { text: { characters: spec.text ?? "", font_size: heading ? 32 : 16, font_id: interFace(heading ? 700 : 400).id } } : {}),
    });
    if (!made.ok || made.batch.operations[0]?.kind !== "CreateNode") return null;
    let node: Node = { ...made.batch.operations[0].node, parent_id: parent.id };
    const flow = parent.layout.kind !== "none";
    node.size_mode = kind === "text" ? (flow ? ["fill", "hug"] : ["hug", "hug"]) : spec.children.length > 0 ? (flow ? ["fill", "hug"] : ["hug", "hug"]) : ["fixed", "fixed"];
    node.max = [LIMITS.size, LIMITS.size];
    if (kind === "frame") {
      node.paint = { kind: "none" };
      // A block stacks what is in it downwards.
      if (spec.children.length > 0) node.layout = { kind: "column", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
    }
    if (heading) node.semantic_role = "heading";
    const changes: StyleChange[] = [...spec.style].map(([property, written]: [string, Written]) => ({ kind: "style", key: "", property, from: null, to: written.value, line: written.line, column: written.column }));
    const place = changes.filter((change) => change.property === "left" || change.property === "top");
    if (!flow) {
      for (const change of place) {
        const value = px(change.to!);
        if (value === null || Math.abs(value) > LIMITS.size) findings.push({ ...findingAt(change, "value"), layer: undefined });
        else node.geometry = { ...node.geometry, [change.property === "left" ? "x" : "y"]: value };
      }
    }
    const built = build(store.getDocument(), node, changes.filter((change) => flow || !place.includes(change)).filter((change) => !(change.property === "position")), new Map());
    findings.push(...built.problems.map((problem) => ({ ...findingAt(problem.change, problem.code), layer: undefined })));
    node = { ...node, ...built.patch } as Node;
    if (node.opacity === null) delete node.opacity;
    const error = attempt([{ kind: "CreateNode", node, page_id: parseId(code.pageId) }]);
    if (error) {
      findings.push({ code: "refused", part: "html", line: spec.line, column: spec.column, name: node.name, error });
      return null;
    }
    for (const child of spec.children) create(node, child);
    return node.id.value;
  };
  for (const change of read.changes) {
    if (change.kind !== "add") continue;
    const ref = refOf(change.parent);
    const refuse = (why: string) => findings.push({ code: why, part: "html", line: change.line, column: change.column });
    const parent = ref && !ref.instanceId ? nodeNow(ref.id) : undefined;
    if (ref?.instanceId) refuse("inside_instance");
    else if (!parent) refuse("layer_gone");
    else if (locked(parent.id.value)) refuse("locked");
    else {
      const list = fresh.get(parent.id.value) ?? [];
      const id = create(parent, change.added);
      if (id !== null) fresh.set(parent.id.value, [...list, { after: change.after, id, key: change.parent }]);
    }
  }

  // ── Where everything stands ──────────────────────────────────────────────
  const orders = new Map<string, string[]>();
  for (const change of read.changes) {
    if (change.kind !== "order") continue;
    const ref = refOf(change.key);
    const refuse = (why: string) => findings.push({ code: why, part: "html", line: change.line, column: change.column, layer: change.key });
    if (!ref) continue;
    if (ref.instanceId) {
      refuse("inside_instance");
      continue;
    }
    const idOf = (key: string): string => refOf(key)?.id ?? "";
    const isLocked = (key: string) => stored.get(idOf(key))?.locked === true;
    // A locked layer keeps its place: its order among the others may not change.
    const beforeLocked = (list: readonly string[]) => list.filter(isLocked).map((key) => `${key}:${list.indexOf(key)}`).join(" ");
    if (locked(ref.id) || beforeLocked(change.from) !== beforeLocked(change.to)) {
      refuse("locked");
      continue;
    }
    orders.set(ref.id, change.to.filter((key) => !isLocked(key)).map(idOf));
  }
  for (const parentId of new Set([...orders.keys(), ...fresh.keys()])) {
    const parent = nodeNow(parentId);
    if (!parent) continue;
    const added = fresh.get(parentId) ?? [];
    const now = parent.children.map((child) => child.value);
    const news = new Set(added.map((item) => item.id));
    const wanted = (orders.get(parentId) ?? []).filter((id) => now.includes(id));
    const members = new Set(wanted);
    let taken = 0;
    // Layers that are not in the text, and locked ones, keep their places; the others fill the places between.
    const target = now.filter((id) => !news.has(id)).map((id) => (members.has(id) ? wanted[taken++]! : id));
    const last = new Map<string | null, string>();
    for (const item of added) {
      const before = last.get(item.after) ?? (item.after === null ? null : refOf(item.after)?.id ?? null);
      const first = target.findIndex((id) => keyOfId.has(id));
      const index = before === null ? Math.max(0, first) : target.indexOf(before) + 1;
      target.splice(index, 0, item.id);
      last.set(item.after, item.id);
    }
    const current = [...now];
    for (const [index, id] of target.entries()) {
      if (current[index] === id) continue;
      const error = attempt([{ kind: "MoveNode", id: parseId(id), parent_id: parent.id, index }]);
      if (error) {
        findings.push({ code: "refused", part: "html", line: 1, column: 1, name: parent.name, error });
        break;
      }
      current.splice(current.indexOf(id), 1);
      current.splice(index, 0, id);
    }
  }

  const links: Plan["links"] = [];
  if (gone.size > 0) {
    for (const link of document.manifest.pages.find((item) => item.id.value === code.pageId)!.prototype?.links ?? []) {
      const source = link.source_node_id.value;
      const target = link.target_frame_id.value;
      if (!gone.has(source) && gone.has(target)) links.push({ from: stored.get(source)?.name ?? source, to: stored.get(target)?.name ?? target });
    }
  }
  // A shorthand is two declarations: what is wrong with it is said once.
  const said = new Map(findings.map((item) => [`${item.code} ${item.part} ${item.line} ${item.column} ${item.layer ?? ""}`, item]));
  return { operations, findings: [...said.values()], removed, detached, styles: [...styles], links, document: store.getDocument() };
}

export interface Clash {
  mine: Extract<Change, { kind: "style" | "text" }>;
  theirs: Extract<Change, { kind: "style" | "text" }>;
}

const valueKey = (change: Change): string | null =>
  change.kind === "style" ? `${change.key} ${change.property}` : change.kind === "text" ? `${change.key} text` : null;

/** Values that both changed since the text was opened, each to something else. */
export function clashes(mine: readonly Change[], theirs: readonly Change[]): Clash[] {
  const other = new Map(theirs.flatMap((change) => {
    const key = valueKey(change);
    return key === null ? [] : [[key, change] as const];
  }));
  return mine.flatMap((change) => {
    const key = valueKey(change);
    const found = key === null ? undefined : other.get(key);
    if (!found || JSON.stringify((found as Clash["theirs"]).to) === JSON.stringify((change as Clash["mine"]).to)) return [];
    return [{ mine: change as Clash["mine"], theirs: found as Clash["theirs"] }];
  });
}

/** `changes` without those of `clashing` where the other side is to be kept. */
export const keeping = (changes: readonly Change[], keepTheirs: readonly Clash[]): Change[] => {
  const left = new Set(keepTheirs.map((clash) => valueKey(clash.mine)));
  return changes.filter((change) => !left.has(valueKey(change)));
};
