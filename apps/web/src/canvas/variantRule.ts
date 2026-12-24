import { missingVariantCombinations, type Component, type ComponentVariant, type Document, type Node, type Rgba } from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import { updateComponentCommand, type ComponentCommandResult } from "./componentCommand.ts";

/** What a variant can change in a layer, in words a designer uses. A colour is a token or a colour of its own. */
export type RuleValue =
  | { kind: "colour"; tokenId: string }
  | { kind: "colour"; colour: Rgba }
  | { kind: "visible"; visible: boolean }
  | { kind: "text"; text: string };
export type RuleKind = RuleValue["kind"];

type Combination = Record<string, string>;
const MAX_COMBINATIONS = 256;
const PROPERTIES: Readonly<Record<RuleKind, readonly string[]>> = {
  colour: ["paint", "token_bindings.fill"],
  visible: ["visible"],
  text: ["text.characters"],
};

const same = (a: Combination, b: Combination): boolean => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
};

export function readPaint(raw: unknown): Rgba | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { r, g, b, a } = ("solid" in raw && typeof raw.solid === "object" && raw.solid !== null ? raw.solid : raw) as Record<string, unknown>;
  if (typeof r !== "number" || typeof g !== "number" || typeof b !== "number") return null;
  return { r, g, b, a: typeof a === "number" ? a : 255 };
}

/** The layers of a component from the outside in, with how deep each one lies. */
export function layersInOrder(component: Component): { node: Node; depth: number }[] {
  const byId = new Map(component.nodes.map((node) => [node.id.value, node]));
  const walk = (id: string, depth: number): { node: Node; depth: number }[] => {
    const node = byId.get(id);
    return node ? [{ node, depth }, ...node.children.flatMap((child) => walk(child.value, depth + 1))] : [];
  };
  return walk(component.root_node_id.value, 0);
}

/** A nested instance has the colours and texts of its own component; here it can only be shown or hidden. */
export function ruleKinds(node: Node): RuleKind[] {
  if (node.kind === "instance") return ["visible"];
  return node.kind === "text" ? ["colour", "visible", "text"] : ["colour", "visible"];
}

export function ruleOf(component: Component, combination: Combination): ComponentVariant | undefined {
  return component.variants?.find((variant) => same(variant.combination, combination));
}

/** The keys of one property of a layer. The root is written without its id, but a file can have it. */
function keysOf(component: Component, layerId: string, kind: RuleKind): string[] {
  const own = PROPERTIES[kind].map((property) => `${layerId}.${property}`);
  return layerId === component.root_node_id.value ? [...PROPERTIES[kind], ...own] : own;
}

function valueIn(kind: RuleKind, paint: unknown, token: unknown, visible: unknown, text: unknown): RuleValue | null {
  if (kind === "visible") return typeof visible === "boolean" ? { kind, visible } : null;
  if (kind === "text") return typeof text === "string" ? { kind, text } : null;
  // A colour of its own is drawn over a token.
  const colour = readPaint(paint);
  if (colour) return { kind, colour };
  return typeof token === "string" ? { kind, tokenId: token } : null;
}

/** What the variant says about a property, and what the component has without it. */
export function ruleValue(component: Component, combination: Combination, node: Node, kind: RuleKind): { set: RuleValue | null; base: RuleValue | null } {
  const properties = ruleOf(component, combination)?.properties ?? {};
  const said = (property: string) => {
    const key = keysOf(component, node.id.value, kind).find((candidate) => candidate.endsWith(property) && Object.hasOwn(properties, candidate));
    return key === undefined ? undefined : properties[key];
  };
  const token = said("token_bindings.fill") as { token_id?: unknown } | undefined;
  const bound = node.token_bindings?.fill?.value;
  return {
    set: valueIn(kind, said("paint"), token?.token_id, said("visible"), said("text.characters")),
    base: valueIn(kind, bound === undefined && node.paint.kind === "solid" ? node.paint : null, bound, node.visible, node.text?.characters),
  };
}

function write(document: Document, component: Component, combination: Combination, change: (properties: Record<string, unknown>) => void): ComponentCommandResult {
  const variants = JSON.parse(JSON.stringify(component.variants ?? [])) as ComponentVariant[];
  let variant = variants.find((item) => same(item.combination, combination));
  if (!variant) variants.push((variant = { combination, properties: {} }));
  change(variant.properties);
  // A component with rules must name every combination, or the instances that show another one have no variant.
  const missing = missingVariantCombinations({ ...component, variants });
  if (variants.length + missing.length > MAX_COMBINATIONS) return { ok: false, message: translateNow("cmd.component.zaDuzoKombinacji") };
  variants.push(...missing.map((item) => ({ combination: item, properties: {} })));
  return updateComponentCommand({ document, id: component.id.value, patch: { variants } });
}

export function setRuleCommand(document: Document, component: Component, combination: Combination, layerId: string, value: RuleValue): ComponentCommandResult {
  return write(document, component, combination, (properties) => {
    const keys = keysOf(component, layerId, value.kind);
    for (const key of keys) delete properties[key];
    if (value.kind === "visible") properties[keys[0]!] = value.visible;
    else if (value.kind === "text") properties[keys[0]!] = value.text;
    else if ("tokenId" in value) properties[keys[1]!] = { token_id: value.tokenId };
    else properties[keys[0]!] = { solid: { ...value.colour } };
  });
}

export function removeRuleCommand(document: Document, component: Component, combination: Combination, key: string): ComponentCommandResult {
  return write(document, component, combination, (properties) => {
    delete properties[key];
  });
}
