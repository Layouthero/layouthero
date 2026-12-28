// V5-E03: putting a symbol of an icon font into a text, as one command batch.
import { codePointLabel, createId, parseProjectFace, projectFaceId, type Node, type Operation } from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";

/** A symbol chosen in the picker, with the face of the file it was read from. */
export interface SymbolChoice {
  codePoint: number;
  name?: string;
  sha256: string;
  weight: number;
}

/** The layer's name for a symbol: its name, or "Symbol U+E123" when the font names none. */
export function symbolNameFor(choice: Pick<SymbolChoice, "codePoint" | "name">): string {
  return choice.name ?? translateNow("symbols.symbol", { code: codePointLabel(choice.codePoint) });
}

/**
 * The symbol at the end of a text layer already written in this face, as one `UpdateNode`: the rest of the
 * text and its runs are carried along untouched. Null when the layer is not such a text.
 */
export function appendSymbolOperation(node: Node, choice: SymbolChoice): Operation | null {
  if (node.kind !== "text" || !node.text) return null;
  if (parseProjectFace(node.text.font_id)?.sha256 !== choice.sha256) return null;
  return {
    kind: "UpdateNode",
    id: node.id,
    patch: { text: { ...node.text, characters: `${node.text.characters}${String.fromCodePoint(choice.codePoint)}` } },
  };
}

/** A new text layer holding the symbol, 24 px in the face it was chosen from. */
export function newSymbolNode(choice: SymbolChoice, x: number, y: number): Node {
  return {
    id: createId(),
    kind: "text",
    name: symbolNameFor(choice),
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y, width: 24, height: 32, rotation: 0 },
    layout: { kind: "none" },
    // As wide as the symbol: an icon font may draw some wider than 24 px.
    size_mode: ["hug", "hug"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: { characters: String.fromCodePoint(choice.codePoint), font_size: 24, font_id: projectFaceId(choice.sha256, choice.weight) },
  };
}
