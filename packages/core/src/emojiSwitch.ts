// V5-E03: the editor switches color emoji on with the first emoji a person types or pastes. A document
// that already shows some keeps them as they are until the person asks: a file of an earlier version
// does not change its look by itself.
import { DocumentStore, type Operation } from "./commands";
import { hasEmoji } from "./emojiText";
import type { Document, Node } from "./index";

/** The layers, of pages and components, whose words or overrides hold an emoji. */
export function emojiLayerIds(document: Document): string[] {
  const holds = (node: Node): boolean => hasEmoji(node.text?.characters ?? "") || hasEmoji(JSON.stringify(node.overrides ?? {}));
  return [...document.manifest.pages, ...document.components].flatMap((owner) => owner.nodes.filter(holds).map((node) => node.id.value));
}

/** Whether any layer, override, text variable, variant or property default of the document holds an emoji. */
export function documentHasEmojiText(document: Document): boolean {
  const written = (value: unknown): boolean => hasEmoji(JSON.stringify(value) ?? "");
  return (
    emojiLayerIds(document).length > 0 ||
    document.tokens.some((token) => written(token.value) || written(token.modes)) ||
    document.components.some(
      (component) =>
        (component.variants ?? []).some((variant) => written(variant.properties)) ||
        (component.properties ?? []).some((property) => written(property.default)),
    )
  );
}

/** `operations`, with `SetFallbackFonts` after them when they bring the first emoji into the document. */
export function operationsWithEmojiSwitch(document: Document, operations: readonly Operation[]): Operation[] {
  const same = [...operations];
  if (document.script_fonts?.emoji || !hasEmoji(JSON.stringify(operations)) || documentHasEmojiText(document)) return same;
  const store = new DocumentStore({ document });
  const applied = store.applyBatch({ expected_revision: store.getRevision(), operations: same });
  // A refused edit stays as it is; the real command says why.
  if (!applied.ok || !documentHasEmojiText(store.getDocument())) return same;
  return [...operations, { kind: "SetFallbackFonts", emoji: true }];
}
