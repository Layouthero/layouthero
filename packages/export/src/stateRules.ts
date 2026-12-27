// 0.3.8: the rules of the looks. A format writes a layer of a look as it writes any layer; what differs from the
// layer at rest, at any width, is written in every look, under a selector for the states that draw it. So the
// last rule that matches is the whole of one look, as `stateMember` picks it: hover, then focus, then pressed,
// then disabled.
import { nodeForRange, type BreakpointRange, type Document, type Node } from "@layouthero/core";
import { mediaQuery } from "./responsive";
import { STATES, type ControlState, type ExportControl, type Family, type LookLayer, type Selection, type StatePlan } from "./controlStates";

/** The declarations of one layer: of its element (suffix ""), and of the boxes and elements beside it. */
export type Declarations = Map<string, Map<string, string>>;

export interface LayerContent<T> {
  /** Equal for two looks that write the same words and drawings. */
  key: string;
  written: T;
}

export interface LookWriter<T> {
  declarations: (layer: LookLayer, id: string) => Declarations;
  /** What the element of the layer holds beside its layers; `variant` 0 is the first of them. */
  content: (layer: LookLayer, id: string, variant: number) => LayerContent<T>;
}

export interface StateRule {
  element: string;
  /** What follows the element in the selector: `::after`, ` > .lh__w1`; `@media` before it when the rule has one. */
  suffix: string;
  /** The controls whose states the rule is for, outer first. Empty for a rule of the layer at rest. */
  when: Array<{ control: ExportControl; state: ControlState | "rest" }>;
  /** The range of widths the rule is for; null: every width. */
  range: BreakpointRange | null;
  lines: Array<[string, string]>;
}

export interface LookRules<T> {
  rules: StateRule[];
  /** The contents of the elements that hold other words or drawings under some look, the one at rest first. */
  contents: Map<string, T[]>;
  /** Elements that have rules of their own, so the class that hides for good must not be on them. */
  layers: Set<string>;
}

/** A suffix key of a rule that stands in a media query of its own. */
export const beside = (suffix: string, media?: string): string => (media ? `@${media}@${suffix}` : suffix);

const ABSENT: Declarations = new Map([["", new Map([["display", "none"]])]]);

/** Properties that one declaration can replace together: a shorthand and its longhands are written as one group. */
const GROUPS = ["padding", "margin", "border", "background", "flex", "mask", "-webkit-mask", "font", "text-decoration", "overflow", "outline", "grid", "gap", "row-gap", "column-gap"];
const groupOf = (property: string): string => {
  if (property === "row-gap" || property === "column-gap") return "gap";
  return GROUPS.find((group) => property === group || property.startsWith(`${group}-`)) ?? property;
};

const same = (a: Declarations, b: Declarations): boolean => {
  if (a.size !== b.size) return false;
  for (const [suffix, lines] of a) {
    const other = b.get(suffix);
    if (!other || other.size !== lines.size) return false;
    for (const [property, value] of lines) if (other.get(property) !== value) return false;
  }
  return true;
};

const rank = (state: ControlState | "rest"): number => (state === "rest" ? 0 : STATES.indexOf(state) + 1);

/** Every combination of the states of these controls but the one of rest, the winning one of any two later. */
function combinations(controls: readonly ExportControl[]): Array<Array<ControlState | "rest">> {
  let out: Array<Array<ControlState | "rest">> = [[]];
  for (const control of controls) out = out.flatMap((head) => (["rest", ...control.states] as const).map((state) => [...head, state]));
  return out.filter((states) => states.some((state) => state !== "rest")).sort((a, b) => {
    for (let at = 0; at < a.length; at += 1) if (rank(a[at]!) !== rank(b[at]!)) return rank(a[at]!) - rank(b[at]!);
    return 0;
  });
}

const atRange = (layer: LookLayer, range: BreakpointRange): LookLayer => ({
  node: nodeForRange(layer.node, range.id.value),
  parent: layer.parent ? nodeForRange(layer.parent, range.id.value) : null,
  document: layer.document,
});

/** Ranges are written for frames that fill the window, as for the page at rest (`responsiveCss`). */
function rangesFor(document: Document, element: string): readonly BreakpointRange[] {
  const ranges = document.manifest.breakpoints ?? [];
  if (ranges.length === 0) return [];
  const byId = new Map(document.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node]));
  let node: Node | undefined = byId.get(element);
  for (let left = byId.size; node?.parent_id && left > 0; left -= 1) node = byId.get(node.parent_id.value);
  return node?.size_mode[0] === "fill" ? ranges : [];
}

/** What stands for a property that a look does not declare. */
const missing = (suffix: string, property: string): string => (property === "content" && /::(before|after)/.test(suffix) ? "none" : "revert");

export function lookRules<T>(plan: StatePlan, writer: LookWriter<T>): LookRules<T> {
  const out: LookRules<T> = { rules: [], contents: new Map(), layers: new Set() };
  /** Rules of one width, by range id; "" for every width. */
  const atWidth = new Map<string, StateRule[]>();
  const push = (rule: StateRule) => {
    const key = rule.range?.id.value ?? "";
    atWidth.set(key, [...(atWidth.get(key) ?? []), rule]);
  };

  for (const family of plan.families) {
    const rest = family.look([]);
    for (const control of family.controls) for (const state of control.states) family.look([{ control: control.id, state }]);
    const done = new Set<string>();
    // A combination of looks can bring a layer that no single look has; it is taken in turn.
    for (let waiting = family.elements(family.root); waiting.length > 0; waiting = family.elements(family.root).filter((id) => !done.has(id))) {
      for (const element of waiting) {
        done.add(element);
        layerRules(family, rest, element, writer, plan.document(), push, out);
      }
    }
  }
  for (const [, rules] of [...atWidth].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : 0))) out.rules.push(...rules);
  return out;
}

function layerRules<T>(
  family: Family,
  rest: ReadonlyMap<string, LookLayer>,
  element: string,
  writer: LookWriter<T>,
  document: Document,
  push: (rule: StateRule) => void,
  out: LookRules<T>,
): void {
  const ranges = rangesFor(document, element);
  const atRest = rest.get(element);
  const describe = (layer: LookLayer | undefined, range: BreakpointRange | null): Declarations =>
    layer ? writer.declarations(range ? atRange(layer, range) : layer, element) : ABSENT;
  const restContent = atRest ? writer.content(atRest, element, 0) : null;

  const affects = family.controls.filter((control) => {
    if (control.states.length === 0 || !family.elements(control.id).includes(element)) return false;
    // A focus look takes the place of the browser's outline, even where it draws nothing else.
    if (control.id === element && control.states.includes("focus")) return true;
    return control.states.some((state) => {
      const layer = family.look([{ control: control.id, state }]).get(element);
      if (!layer !== !atRest) return true;
      if (!layer || !atRest) return false;
      if (writer.content(layer, element, 0).key !== restContent!.key) return true;
      return [null, ...ranges].some((range) => !same(describe(layer, range), describe(atRest, range)));
    });
  });
  if (affects.length === 0) return;
  out.layers.add(element);

  const looks = combinations(affects).map((states) => {
    const selection: Selection[] = affects.flatMap((control, at) => (states[at] === "rest" ? [] : [{ control: control.id, state: states[at] as ControlState }]));
    return { when: affects.map((control, at) => ({ control, state: states[at]! })), layer: family.look(selection).get(element) };
  });

  // Other words or another drawing stand once each, and the rules show one of them.
  const contents: LayerContent<T>[] = restContent ? [restContent] : [];
  const contentOf = looks.map(({ layer }) => {
    if (!layer) return 0;
    const probe = writer.content(layer, element, 0);
    let at = contents.findIndex((item) => item.key === probe.key);
    if (at < 0) {
      at = contents.length;
      contents.push(writer.content(layer, element, at));
    }
    return at;
  });
  const shown = (at: number, declarations: Declarations): Declarations => {
    if (contents.length < 2) return declarations;
    const all = new Map(declarations);
    contents.forEach((_, index) => all.set(` > .lh__w${index}`, new Map([["display", index === at ? "contents" : "none"]])));
    return all;
  };
  if (contents.length > 1) {
    out.contents.set(element, contents.map((item) => item.written));
    for (const [suffix, lines] of shown(0, new Map())) push({ element, suffix, when: [], range: null, lines: [...lines] });
  } else if (!atRest && contents.length === 1) out.contents.set(element, [contents[0]!.written]);

  const widths = [null, ...ranges].map((range) => ({
    range,
    rest: shown(0, describe(atRest, range)),
    looks: looks.map(({ layer }, at) => shown(contentOf[at]!, describe(layer, range))),
  }));
  const base = widths[0]!;
  const written = widths.filter((width) => width.range === null || !same(width.rest, base.rest) || width.looks.some((look, at) => !same(look, base.looks[at]!)));

  /** By suffix, the properties that differ between rest and a look at some width. */
  const differing = new Map<string, Set<string>>();
  const seen = new Map<string, Set<string>>();
  for (const width of written) {
    for (const look of [width.rest, ...width.looks]) {
      // A layer that a look does not have is only hidden: nothing else of it shows.
      for (const [suffix, lines] of look) for (const property of lines.keys()) seen.set(suffix, (seen.get(suffix) ?? new Set()).add(property));
    }
    for (const [at, look] of width.looks.entries()) {
      const absent = !looks[at]!.layer;
      for (const [suffix, properties] of seen) {
        if (absent && suffix !== "") continue;
        for (const property of absent ? ["display"] : properties) {
          if (look.get(suffix)?.get(property) !== width.rest.get(suffix)?.get(property)) differing.set(suffix, (differing.get(suffix) ?? new Set()).add(property));
        }
      }
    }
  }
  if (!atRest) differing.set("", (differing.get("") ?? new Set()).add("display"));
  // Every property of a group that one of them differs in.
  for (const [suffix, properties] of differing) {
    const groups = new Set([...properties].map(groupOf));
    for (const property of seen.get(suffix) ?? []) if (groups.has(groupOf(property))) properties.add(property);
  }

  for (const width of written) {
    for (const [at, look] of width.looks.entries()) {
      const { when, layer } = looks[at]!;
      const focused = when.some(({ control, state }) => control.id === element && state === "focus");
      for (const [suffix, properties] of new Map([["", new Set<string>()], ...differing])) {
        if (!layer && suffix !== "") continue;
        const own = look.get(suffix) ?? new Map<string, string>();
        // Removals first: reverting a shorthand (gap, padding) must not undo a longhand set below.
        const lines: Array<[string, string]> = layer
          ? [
              ...[...properties].filter((property) => !own.has(property)).map((property): [string, string] => [property, missing(suffix, property)]),
              ...[...own].filter(([property]) => properties.has(property)),
            ]
          : [["display", "none"]];
        if (suffix === "" && focused) lines.push(["outline", "none"]);
        if (lines.length > 0) push({ element, suffix, when, range: width.range, lines });
      }
    }
  }
}

/** What a state selects, on the element of its control. A disabled one reacts to nothing else. */
export function stateSelector(state: ControlState | "rest", native: boolean): string {
  if (state === "rest") return "";
  const off = native ? ":disabled" : '[aria-disabled="true"]';
  if (state === "disabled") return off;
  return `${state === "hover" ? ":hover" : state === "focus" ? ":focus-visible" : ":active"}:not(${off})`;
}

export interface RuleWords {
  /** Whether the element of the control is a `<button>`, which is disabled by its attribute. */
  native: (control: ExportControl) => boolean;
  /** The class selector of an element. */
  element: (id: string) => string;
  /** The declarations stand in `style` attributes (React), which only `!important` overrides. */
  important: boolean;
}

/** The media conditions around one rule, and its selector. */
export function ruleParts(rule: StateRule, words: RuleWords): { media: string; selector: string } {
  const own = /^@(.*)@([\s\S]*)$/.exec(rule.suffix);
  const suffixes = (own ? own[2]! : rule.suffix).split("\u0000");
  const chain = rule.when.map(({ control, state }) => `${words.element(control.id)}${stateSelector(state, words.native(control))}`);
  if (rule.when.at(-1)?.control.id !== rule.element) chain.push(words.element(rule.element));
  const media = [
    ...(rule.when.some((item) => item.state === "hover") ? ["(hover: hover)"] : []),
    ...(rule.range ? [mediaQuery(rule.range.min_width, rule.range.max_width)] : []),
    ...(own ? [own[1]!] : []),
  ].join(" and ");
  return { media, selector: suffixes.map((suffix) => `${chain.join(" ")}${suffix}`).join(", ") };
}

/** The rules as a style sheet, in their order; neighbours of one media condition share its block. */
export function rulesCss(rules: readonly StateRule[], words: RuleWords): string {
  const out: string[] = [];
  let open = "";
  const written = new Set<string>();
  for (const rule of rules) {
    const { media, selector } = ruleParts(rule, words);
    // Elements that share a class bring the same rule each.
    const key = JSON.stringify([media, selector, rule.lines]);
    if (written.has(key)) continue;
    written.add(key);
    if (media !== open) {
      if (open) out.push("}");
      if (media) out.push(`@media ${media} {`);
      open = media;
    }
    // A rule of the layer at rest overrides nothing that stands in the element itself.
    const suffix = words.important && rule.when.length > 0 ? " !important" : "";
    out.push(`${selector} {`, ...rule.lines.map(([property, value]) => `  ${property}: ${value}${suffix};`), "}");
  }
  if (open) out.push("}");
  return out.length > 0 ? `${out.join("\n")}\n` : "";
}

/**
 * Copies of one member have the same rules under other names. Each group of controls with the same rules gets a class
 * of its own for each element, so the rules are written once for all of them (see `rulesCss`). A filter or a drawn
 * gradient is named by its layer: layers that have one differ and keep their own rules.
 */
export function sharedClasses(rules: readonly StateRule[], families: ReadonlyArray<readonly string[]>, native: (control: ExportControl) => boolean): Map<string, string> {
  const familyOf = new Map(families.flatMap((elements, family) => elements.map((id): [string, number] => [id, family])));
  const order = families.map((): string[] => []);
  const said = families.map((): string[] => []);
  for (const rule of rules) {
    const family = familyOf.get(rule.element);
    if (family === undefined) continue;
    const at = (id: string): number => {
      const known = order[family]!.indexOf(id);
      return known < 0 ? order[family]!.push(id) - 1 : known;
    };
    const when = rule.when.map(({ control, state }) => [at(control.id), state, native(control)]);
    said[family]!.push(JSON.stringify([at(rule.element), rule.suffix, rule.range?.id.value ?? null, when, rule.lines]));
  }
  const alike = new Map<string, number[]>();
  said.forEach((lines, family) => {
    if (lines.length === 0) return;
    const key = lines.join("\n");
    alike.set(key, [...(alike.get(key) ?? []), family]);
  });
  const out = new Map<string, string>();
  let group = 0;
  for (const members of alike.values()) {
    if (members.length < 2) continue;
    group += 1;
    for (const family of members) order[family]!.forEach((id, index) => out.set(id, `lh-s${group}-${index}`));
  }
  return out;
}
