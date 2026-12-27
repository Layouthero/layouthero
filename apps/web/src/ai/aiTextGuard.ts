// What the assistant was not shown in full, it cannot replace. A text is left as it is, and named, when it was
// sent shortened, was left out of the request or has changed since.
import type { Component, Document, Node, NodePatch, Operation } from "@layouthero/core";

/** A longer text is sent without its end. */
export const MAX_TEXT_CHARS = 400;

export interface KeptText {
  /** The layer the words belong to. */
  name: string;
  reason: "long" | "unseen";
}

export function allNodes(document: Document): Map<string, Node> {
  const map = new Map<string, Node>();
  for (const page of document.manifest.pages) for (const node of page.nodes) map.set(node.id.value, node);
  for (const component of document.components) for (const node of component.nodes) map.set(node.id.value, node);
  return map;
}

/** A longer text as the request carries it: without its end (`buildContextPreview`). */
const asSent = (characters: string): string => `${characters.slice(0, MAX_TEXT_CHARS)}…`;

/** Which words each key of an override record holds: a whole text body, its characters or a text property. */
function overrideWords(document: Document): (overrides: Record<string, unknown>) => Map<string, string> {
  const properties = new Set(document.components.flatMap((component) => component.properties ?? []).filter((property) => property.type === "text").map((property) => property.name));
  return (overrides) => {
    const found = new Map<string, string>();
    for (const [key, value] of Object.entries(overrides)) {
      // A nested key names its layer before the last part.
      const last = key.split("/").at(-1)!;
      if (!/(^|\.)text(\.characters)?$/.test(last) && !properties.has(last)) continue;
      const words = typeof value === "string" ? value : (value as { characters?: unknown } | null)?.characters;
      if (typeof words === "string") found.set(key, words);
    }
    return found;
  };
}

/**
 * What the assistant may not do with words it did not get: write others over them or take them away. Only a
 * layer's own text is ever sent; of instances and components no words are, so theirs all stay.
 *
 * `UpdateNode` with `patch.text` replaces the whole text: new words are left out, with everything else in
 * that text body. A text sent back as it is, or as it was shown, changes only how it looks, on the whole
 * text. The rest of a patch stays. Removing a layer or a component is not a replacement and passes.
 *
 * `shown`: the layers whose whole text is in the request.
 */
export function keepUnseenTexts(document: Document, operations: readonly Operation[], shown: ReadonlySet<string>): { operations: Operation[]; kept: KeptText[] } {
  const known = allNodes(document);
  const wordsIn = overrideWords(document);
  const kept = new Map<string, KeptText>();
  const keep = ({ id, name }: { id: { value: string }; name: string }, reason: KeptText["reason"] = "unseen") => void kept.set(id.value, { name, reason });
  const differs = (before: Map<string, string>, after: Map<string, string>) => [...before.keys(), ...after.keys()].some((key) => before.get(key) !== after.get(key));
  const filled = (patch: object) => Object.keys(patch).length > 0;

  const guardPatch = (node: Node | undefined, patch: NodePatch): NodePatch => {
    // A layer this batch creates has nothing to lose.
    if (!node) return patch;
    let next = patch;
    if (next.overrides !== undefined && node.kind === "instance" && differs(wordsIn(node.overrides), wordsIn(next.overrides))) {
      const { overrides, ...rest } = next;
      next = rest;
      keep(node);
    }
    const current = node.text;
    // An empty text has nothing to lose either.
    if (next.text === undefined || !current || current.characters === "" || shown.has(node.id.value)) return next;
    const long = current.characters.length > MAX_TEXT_CHARS;
    const { text, ...rest } = next;
    const sentBack = long ? [asSent(current.characters), current.characters.slice(0, MAX_TEXT_CHARS), current.characters] : [current.characters];
    const unwritten = text !== null && sentBack.includes(text.characters);
    if (!unwritten) keep(node, long ? "long" : "unseen");
    const restyled = unwritten ? { ...current, ...text, characters: current.characters } : current;
    return JSON.stringify(restyled) === JSON.stringify(current) ? rest : { ...rest, text: restyled };
  };

  /** True, with what is concerned named, when new layers or variants would not keep the component's words. */
  const losesWords = (component: Component, { nodes, variants }: { nodes?: Node[]; variants?: Component["variants"] | null }): boolean => {
    if (nodes) {
      const next = new Map(nodes.map((node) => [node.id.value, node]));
      const lost = component.nodes.filter((node) => {
        const after = next.get(node.id.value);
        if (node.text?.characters && after?.text?.characters !== node.text.characters) return true;
        return node.kind === "instance" && differs(wordsIn(node.overrides), wordsIn(after?.overrides ?? {}));
      });
      lost.forEach((node) => keep(node));
      if (lost.length > 0) return true;
    }
    if (variants === undefined) return false;
    const next = new Map((variants ?? []).map((variant) => [JSON.stringify(Object.entries(variant.combination).sort()), wordsIn(variant.properties)]));
    const lost = (component.variants ?? []).some((variant) => differs(wordsIn(variant.properties), next.get(JSON.stringify(Object.entries(variant.combination).sort())) ?? new Map()));
    if (lost) keep(component);
    return lost;
  };

  const result = operations.flatMap((operation): Operation[] => {
    switch (operation.kind) {
      case "UpdateNode": {
        const patch = guardPatch(known.get(operation.id.value), operation.patch);
        if (patch === operation.patch) return [operation];
        return filled(patch) ? [{ ...operation, patch }] : [];
      }
      case "SetOverride": {
        const node = known.get(operation.instance_id.value);
        if (!node || !differs(wordsIn(node.overrides), wordsIn({ ...node.overrides, [operation.key]: operation.value }))) return [operation];
        keep(node);
        return [];
      }
      case "ResetOverride": {
        const node = known.get(operation.instance_id.value);
        const held = wordsIn(node?.overrides ?? {});
        if (!node || held.size === 0 || (operation.key && !held.has(operation.key))) return [operation];
        keep(node);
        // A reset of everything still resets what holds no words.
        return operation.key ? [] : Object.keys(node.overrides).filter((key) => !held.has(key)).map((key) => ({ ...operation, key }));
      }
      case "BindToken": {
        // Without a token and with a key, this deletes the override.
        const node = known.get(operation.node_id.value);
        if (operation.token_id !== null || !node || !wordsIn(node.overrides).has(operation.override_key?.trim() ?? "")) return [operation];
        keep(node);
        return [];
      }
      case "UpdateComponent": {
        const component = document.components.find((entry) => entry.id.value === operation.id.value);
        if (!component) return [operation];
        if (losesWords(component, operation.patch)) return [];
        const { node_patches, ...rest } = operation.patch;
        if (!node_patches) return [operation];
        const patches = node_patches.flatMap(({ id, patch }) => {
          const next = guardPatch(known.get(id.value), patch);
          return filled(next) ? [{ id, patch: next }] : [];
        });
        const patch = patches.length > 0 ? { ...rest, node_patches: patches } : rest;
        return filled(patch) ? [{ ...operation, patch }] : [];
      }
      default:
        return [operation];
    }
  });
  return { operations: result, kept: [...kept.values()] };
}
