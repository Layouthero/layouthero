/** What a change did, for the history: the kind of change and the name of the layer, read from the document before and after. */
import { canonicalJson, type Document, type Node } from "@layouthero/core";
import { translateNow, type MessageKey } from "../i18n/index.ts";
import { layerWord, pageWord } from "../i18n/shownName.ts";

export interface ChangeSummary {
  did: MessageKey;
  /** The first thing changed. */
  name: string;
  /** How many more changed with it. */
  more: number;
  /** How far or to what size, the same in every language: "→ 10 px ↓ 4 px", "200 × 40 → 300 × 40". */
  detail?: string;
}

interface Named {
  before?: { name: string; node?: Node };
  after?: { name: string; node?: Node };
  type: "node" | "Token" | "Component" | "Page";
}

/** The parts of both documents that carry one of the ids. One pass, no copy: this runs on every edit. */
function find(before: Document, after: Document, ids: ReadonlySet<string>): Map<string, Named> {
  const found = new Map<string, Named>();
  const put = (side: "before" | "after", id: string, type: Named["type"], name: string, node?: Node): void => {
    if (!ids.has(id)) return;
    const entry = found.get(id) ?? { type };
    entry[side] ??= { name, node };
    found.set(id, entry);
  };
  for (const [side, document] of [["before", before], ["after", after]] as const) {
    for (const page of document.manifest.pages) {
      put(side, page.id.value, "Page", page.name);
      for (const node of page.nodes) put(side, node.id.value, "node", node.name, node);
    }
    for (const component of document.components ?? []) {
      put(side, component.id.value, "Component", component.name);
      for (const node of component.nodes) put(side, node.id.value, "node", node.name, node);
    }
    for (const token of document.tokens ?? []) put(side, token.id.value, "Token", token.name);
  }
  return found;
}

const same = (a: unknown, b: unknown): boolean => a === b || canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** The kind of change of one layer; null when nothing of its own changed (a parent that only got a new child). */
export function nodeChange(before: Node, after: Node): MessageKey | null {
  const kinds: MessageKey[] = [];
  const { geometry: a, text: ta } = before;
  const { geometry: b, text: tb } = after;
  if (before.name !== after.name) kinds.push("history.did.renamed");
  if (before.visible !== after.visible) kinds.push(after.visible ? "history.did.shown" : "history.did.hidden");
  if (before.locked !== after.locked) kinds.push(after.locked ? "history.did.locked" : "history.did.unlocked");
  if (before.parent_id?.value !== after.parent_id?.value) kinds.push("history.did.regrouped");
  if (ta?.characters !== tb?.characters) kinds.push("history.did.text");
  else if (!same(ta, tb)) kinds.push("history.did.type");
  if (!same(before.paint, after.paint) || !same(before.surface, after.surface)) kinds.push("history.did.look");
  if (!same(before.layout, after.layout)) kinds.push("history.did.layout");
  if (a.width !== b.width || a.height !== b.height) kinds.push("history.did.resized");
  else if (a.rotation !== b.rotation) kinds.push("history.did.rotated");
  else if (a.x !== b.x || a.y !== b.y) kinds.push("history.did.moved");
  if (kinds.length > 0) {
    // A new parent also gives a layer a new place, and a new text a new size: the first one is what the user did.
    return kinds.length === 1 || kinds[0] === "history.did.regrouped" || kinds[0] === "history.did.text" || kinds[0] === "history.did.type" ? kinds[0]! : "history.did.changed";
  }
  return same({ ...before, children: null }, { ...after, children: null }) ? null : "history.did.changed";
}

const size = (value: number): number => Math.round(value * 10) / 10;

/** How far the layers went or what size they got; nothing when they did not all do the same. */
function changeDetail(did: MessageKey, nodes: Array<{ before: Node; after: Node }>): string | undefined {
  const each = nodes.map(({ before: { geometry: a }, after: { geometry: b } }) => {
    if (did === "history.did.resized") return `${size(a.width)} × ${size(a.height)} → ${size(b.width)} × ${size(b.height)}`;
    if (did !== "history.did.moved") return "";
    const [dx, dy] = [size(b.x - a.x), size(b.y - a.y)];
    return [dx === 0 ? "" : `${dx > 0 ? "→" : "←"} ${Math.abs(dx)} px`, dy === 0 ? "" : `${dy > 0 ? "↓" : "↑"} ${Math.abs(dy)} px`].filter(Boolean).join(" ");
  });
  return each[0] && each.every((text) => text === each[0]) ? each[0] : undefined;
}

export function summarizeChange(before: Document, after: Document, changedIds: readonly { value: string }[]): ChangeSummary | null {
  const ids = new Set(changedIds.map((id) => id.value));
  const found = find(before, after, ids);
  const items = [...ids].map((id) => found.get(id)).filter((item): item is Named => item !== undefined);
  const nodes = items.filter((item) => item.type === "node");
  const outermost = (side: "before" | "after", list: Named[]): Named[] =>
    list.filter((item) => {
      const parent = item[side]!.node?.parent_id?.value;
      return !parent || !list.includes(found.get(parent)!);
    });
  const summary = (did: MessageKey, list: Named[]): ChangeSummary => ({ did, name: (list[0]!.after ?? list[0]!.before)!.name, more: list.length - 1 });

  const added = nodes.filter((item) => !item.before);
  const deleted = nodes.filter((item) => !item.after);
  if (added.length > 0 && deleted.length === 0) return summary("history.did.added", outermost("after", added));
  if (deleted.length > 0 && added.length === 0) return summary("history.did.deleted", outermost("before", deleted));
  const changed = nodes
    .filter((item) => item.before?.node && item.after?.node)
    .map((item) => ({ item, did: nodeChange(item.before!.node!, item.after!.node!) }))
    .filter((change): change is { item: Named; did: MessageKey } => change.did !== null);
  if (changed.length > 0) {
    const did = changed.every((change) => change.did === changed[0]!.did) ? changed[0]!.did : "history.did.changed";
    const detail = changeDetail(did, changed.map(({ item }) => ({ before: item.before!.node!, after: item.after!.node! })));
    return { ...summary(did, changed.map((change) => change.item)), ...(detail ? { detail } : {}) };
  }
  const other = items.find((item) => item.type !== "node" && !(item.type === "Page" && item.before?.name === item.after?.name && item.before && item.after));
  if (!other) return null;
  const operation = !other.before ? "Create" : !other.after ? "Delete" : other.type === "Page" ? "Rename" : "Update";
  return summary(`history.op.${operation}${other.type}` as MessageKey, items.filter((item) => item.type === other.type));
}

export function changeText({ did, name, more }: ChangeSummary): string {
  const text = `${translateNow(did)}: ${did.endsWith("Page") ? pageWord(name) : layerWord(name)}`;
  return more > 0 ? translateNow("history.changeMore", { text, count: more }) : text;
}
