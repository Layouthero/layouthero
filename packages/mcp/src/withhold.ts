// What an agent is told about withheld layers (`withheldLayerIds`): nothing but how many there are. A layer it
// may not see is left out of lists, and an operation that names one is answered as if there were no such layer.
import { privateLibrary, seenLayer, withheldLayerIds, type Document, type DocumentStore, type Id, type Node, type Operation, type PrivateLibrary, type WithheldOptions } from "@layouthero/core";

export const WITHHELD_REFUSAL = "INVALID_OPERATION: this change cannot be made because of a layer that is withheld from you";

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** `part` standing on its own: an id "n-1" is not named by "n-10". */
const stands = (text: string, part: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}_-])${escape(part)}(?![\\p{L}\\p{N}_-])`, "u").test(text);

/** The core names a place in the file, and its numbers count the withheld layers before it: they are not told. */
const inWords = (message: string): string =>
  message.replace(/(?:manifest\.pages\[\d+\]|components\[\d+\])\.nodes\[\d+\]/g, "the layer").replace(/components\[\d+\]/g, "the component");

/** A key whose text a person reads. It is no id, even when it spells one. */
const freeText = (key: unknown): boolean => typeof key === "string" && /(^|\.)(name|characters|label|alt|title|description|bullet|prefix|suffix)$/.test(key);

/** Whether a command adds something with this id. */
export function addsId(operation: Operation, id: string): boolean {
  const op = operation as unknown as Record<string, any>;
  const made = op.kind === "CreatePage" || op.kind === "CreateInstance" ? [op.id] : op.kind === "DuplicatePage" ? [op.new_id] : [op.node?.id, op.token?.id, op.component?.id, op.style?.id, op.collection?.id];
  if (op.kind === "CreateComponent" && Array.isArray(op.component?.nodes)) made.push(...op.component.nodes.map((node: any) => node?.id));
  return made.some((item) => item?.value === id);
}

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
  /** Whether one of the operations would take a withheld layer along to another page. */
  wouldMove(operations: readonly Operation[]): boolean;
  /** Null when the operations name no withheld layer. */
  disguise(operations: readonly Operation[]): Disguised | null;
  /** The saved styles, variables and components that only withheld layers use. */
  library: PrivateLibrary;
  /** The design without them, for what a tool reads and tells. */
  document: Document;

}

const readings = new WeakMap<Document, Map<boolean, Withholding>>();

/** A store returns the same immutable snapshot until a commit or restore. */
export function withholdingFor(store: DocumentStore, options: WithheldOptions = {}): Withholding {
  const snapshot = store.getSnapshot() as Document;
  let cache = readings.get(snapshot);
  if (!cache) readings.set(snapshot, (cache = new Map()));
  const includeHidden = options.includeHidden === true;
  let result = cache.get(includeHidden);
  if (!result) cache.set(includeHidden, (result = withholding(snapshot, { includeHidden })));
  return result;
}

export function withholding(document: Document, options: WithheldOptions = {}): Withholding {
  const ids = new Set(withheldLayerIds(document, options));
  // A component whose root layer is withheld is not in `inspect`, so its id is withheld with the root.
  let secrets: string[] | null = null;
  const secretWords = (): string[] => {
    if (secrets) return secrets;
    const layers = layersOf(document);
    const open = new Set(layers.filter((node) => !ids.has(node.id.value)).flatMap((node) => wordsOf(document, node)));
    secrets = layers.filter((node) => ids.has(node.id.value)).flatMap((node) => wordsOf(document, node)).filter((word) => word.length > 1 && !open.has(word));
    return secrets;
  };
  const mentions = (text: string): boolean => [...ids, ...(ids.size > 0 ? secretWords() : [])].some((part) => text.includes(part) && stands(text, part));

  let library: PrivateLibrary | null = null;
  const quiet = (): PrivateLibrary => (library ??= privateLibrary(document, ids, options.includeHidden === true));

  const unseen = (id: string): boolean => {
    const { layers, components } = quiet();
    return ids.has(id) || layers.has(id) || components.has(id);
  };

  return {
    get library() {
      return quiet();
    },
    get document() {
      const { tokens, styles, components, withoutWrites } = quiet();
      const members = (collection: Id) => document.tokens.filter((token) => token.collection?.value === collection.value);
      // A collection that holds only variables nobody may be told of is not told of either; an empty one is.
      const holdsShown = ({ id }: { id: Id }) => tokens.size === 0 || members(id).length === 0 || members(id).some((token) => !tokens.has(token.id.value));
      const open = <T extends { id: { value: string } }>(list: readonly T[], gone: ReadonlySet<string>) => list.filter((item) => !gone.has(item.id.value));
      return {
        ...withoutWrites,
        tokens: open(withoutWrites.tokens, tokens),
        components: open(withoutWrites.components, components),
        ...(withoutWrites.styles ? { styles: open(withoutWrites.styles, styles) } : {}),
        ...(withoutWrites.token_collections ? { token_collections: withoutWrites.token_collections.filter(holdsShown) } : {}),
      };
    },
    has: (id) => ids.has(id),
    notice: ids.size === 0 ? {} : { withheld: `${ids.size} ${ids.size === 1 ? "layer" : "layers"} withheld` },
    visible: (list) => list.filter((id) => !unseen(id.value) && !quiet().tokens.has(id.value) && !quiet().styles.has(id.value)),
    mentions,
    refusal: (message) => (mentions(message) ? WITHHELD_REFUSAL : inWords(message)),
    wouldMove(operations) {
      if (ids.size === 0) return false;
      const layers = new Map(layersOf(document).map((node) => [node.id.value, node]));
      return operations.some((op) => {
        if (op.kind !== "MoveNodeToPage") return false;
        const stack = [op.id, ...(op.with ?? [])].map((id) => id.value);
        const seen = new Set<string>();
        while (stack.length > 0) {
          const id = stack.pop()!;
          if (ids.has(id)) return true;
          if (seen.has(id)) continue;
          seen.add(id);
          for (const child of layers.get(id)?.children ?? []) stack.push(child.value);
        }
        return false;
      });
    },
    disguise(operations) {
      const { tokens, styles, components } = quiet();
      // A direct edit can reveal or overwrite a withheld library item. Bindings
      // that use an already-known library id keep their existing behavior.
      const updates = new Set(operations.flatMap((operation) =>
        (operation.kind === "UpdateToken" && tokens.has(operation.id.value)) ||
        (operation.kind === "UpdateStyle" && styles.has(operation.id.value)) ? [operation.id.value] : [],
      ));
      const held = (id: string) => unseen(id) || updates.has(id);
      const stand = new Map<string, string>();
      let named: string | null = null;
      const swap = (id: string): string => {
        if (!held(id)) return id;
        named ??= id;
        let other = stand.get(id);
        if (!other) stand.set(id, (other = `absent-${crypto.randomUUID()}`));
        return other;
      };
      // A layer is named by an id, by a key such as "<layer>.text", by a path "<instance>/<layer>/<key>", or by a link "node:<layer>".
      const text = (value: string): string =>
        held(value) ? swap(value) : value.startsWith("node:") ? `node:${text(value.slice(5))}` : value.split(/([./])/).map(swap).join("");
      const walk = (value: unknown, field?: string): unknown => {
        if (typeof value === "string") return text(value);
        if (Array.isArray(value)) return value.map((item) => walk(item));
        if (value === null || typeof value !== "object") return value;
        const record = value as Record<string, unknown>;
        const keyedByPath = field === "overrides" || field === "properties";
        const read = (key: string) => (!keyedByPath && key === "kind") || freeText(key)
          || (key === "value" && record.kind === "SetOverride" && freeText(record.key));
        return Object.fromEntries(Object.entries(record).map(([key, item]) => [
          keyedByPath ? text(key) : key,
          typeof item === "string" && read(key) ? item : walk(item, key),
        ]));
      };
      const replaced = ids.size + updates.size + components.size === 0 ? [] : (walk(operations) as Operation[]);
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
  const { layers, tokens } = withheld.library;
  if (issue.nodeId && (withheld.has(issue.nodeId.value) || layers.has(issue.nodeId.value))) return false;
  if (issue.tokenId && tokens.has(issue.tokenId.value)) return false;
  if (!issue.tokenId && issue.nodeIds && issue.nodeIds.length > 0 && issue.nodeIds.every((id) => withheld.has(id.value) || layers.has(id.value))) return false;
  if ([...tokens, ...withheld.library.styles, ...withheld.library.components].some((id) => stands(issue.message, id))) return false;
  return !withheld.mentions(issue.message);
}
