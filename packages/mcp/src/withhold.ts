// What an agent is told about withheld layers (`withheldLayerIds`): nothing but how many there are. A layer it
// may not see is left out of lists, and an operation that names one is answered as if there were no such layer.
import { seenLayer, withheldLayerIds, type Document, type Id, type Node, type Operation, type WithheldOptions } from "@layouthero/core";

export const WITHHELD_REFUSAL = "INVALID_OPERATION: this change cannot be made because of a layer that is withheld from you";

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** `part` standing on its own: an id "n-1" is not named by "n-10". */
const stands = (text: string, part: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}_-])${escape(part)}(?![\\p{L}\\p{N}_-])`, "u").test(text);

const layersOf = (document: Document): Node[] => [
  ...document.manifest.pages.flatMap((page) => page.nodes),
  ...document.components.flatMap((component) => component.nodes),
];
/** The name of a layer and its words: the stored ones, and the ones a text variable shows in their place. */
const wordsOf = (document: Document, node: Node): string[] => {
  const seen = seenLayer(document, node);
  return [node.name, ...[node, seen].map((layer) => (layer.text && "characters" in layer.text ? layer.text.characters : ""))];
};

export interface Disguised {
  /** The operations with every withheld id replaced by one that no layer has. */
  operations: Operation[];
  /** The first withheld id they named. */
  named: string;
  /** Put the agent's own ids back into a message about the replaced operations. */
  restore(message: string): string;
}

export interface Withholding {
  has(id: string): boolean;
  /** Spread into an answer: how many layers are left out of it, or nothing. */
  notice: { withheld?: string };
  visible(ids: readonly Id[]): Id[];
  /** Whether a text names a withheld layer by id, or by a name or text that no layer in sight shares. */
  mentions(text: string): boolean;
  /** A refusal of the core, or a fixed one when its words would name a withheld layer. */
  refusal(message: string): string;
  /** Null when the operations name no withheld layer. */
  disguise(operations: readonly Operation[]): Disguised | null;
}

export function withholding(document: Document, options: WithheldOptions = {}): Withholding {
  const ids = new Set(withheldLayerIds(document, options));
  let secrets: string[] | null = null;
  const secretWords = (): string[] => {
    if (secrets) return secrets;
    const layers = layersOf(document);
    const open = new Set(layers.filter((node) => !ids.has(node.id.value)).flatMap((node) => wordsOf(document, node)));
    secrets = layers.filter((node) => ids.has(node.id.value)).flatMap((node) => wordsOf(document, node)).filter((word) => word.length > 1 && !open.has(word));
    return secrets;
  };
  const mentions = (text: string): boolean => [...ids, ...(ids.size > 0 ? secretWords() : [])].some((part) => text.includes(part) && stands(text, part));

  return {
    has: (id) => ids.has(id),
    notice: ids.size === 0 ? {} : { withheld: `${ids.size} ${ids.size === 1 ? "layer" : "layers"} withheld` },
    visible: (list) => list.filter((id) => !ids.has(id.value)),
    mentions,
    refusal: (message) => (mentions(message) ? WITHHELD_REFUSAL : message),
    disguise(operations) {
      const stand = new Map<string, string>();
      let named: string | null = null;
      const swap = (id: string): string => {
        if (!ids.has(id)) return id;
        named ??= id;
        let other = stand.get(id);
        if (!other) stand.set(id, (other = `absent-${crypto.randomUUID()}`));
        return other;
      };
      // A layer is named by an id, by a key such as "<layer>.text", or by a path "<instance>/<layer>/<key>".
      const text = (value: string): string => (ids.has(value) ? swap(value) : value.split(/([./])/).map(swap).join(""));
      const walk = (value: unknown): unknown => {
        if (typeof value === "string") return text(value);
        if (Array.isArray(value)) return value.map(walk);
        if (value === null || typeof value !== "object") return value;
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [text(key), walk(item)]));
      };
      const replaced = ids.size === 0 ? [] : (walk(operations) as Operation[]);
      if (named === null) return null;
      return {
        operations: replaced,
        named,
        restore: (message) => [...stand].reduce((out, [id, other]) => out.split(other).join(id), message),
      };
    },
  };
}

interface AuditIssue {
  nodeId?: Id;
  nodeIds?: Id[];
  tokenId?: Id;
  message: string;
}

/**
 * Whether a finding of the audit may be told. Not one about a withheld layer, one that names one, or one about a
 * picture or a font that only withheld layers use. A variable's finding stays: it is about the variable.
 */
export function mayTell(issue: AuditIssue, withheld: Withholding): boolean {
  if (issue.nodeId && withheld.has(issue.nodeId.value)) return false;
  if (!issue.tokenId && issue.nodeIds && issue.nodeIds.length > 0 && issue.nodeIds.every((id) => withheld.has(id.value))) return false;
  return !withheld.mentions(issue.message);
}
