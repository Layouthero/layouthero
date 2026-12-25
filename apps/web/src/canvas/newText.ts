/** P1-B-07: a text that is written on the canvas before its layer exists. */
import type { Node, Operation, Page, TextListItem } from "@layouthero/core";
import { textLineHeightOf } from "@layouthero/core";
import { DEFAULT_TEXT_FONT_SIZE } from "./frameCommand.ts";
import { FONT_LINE_RATIO } from "./textParagraphCommand.ts";
import type { Rect } from "./types.ts";

export interface NewText {
  /** The edit that makes the layer, still without its text. */
  operations: Operation[];
  /** That layer, for the editor. */
  node: Node;
  /** Its box on the page. */
  rect: Rect;
}

/** The layer of a text that is being written. Nothing is stored yet; the panels beside the canvas show it as it will be. */
export interface TextDraft {
  nodeId: string;
  operations: Operation[];
  /** The layer is in the document already and only its words change. */
  existing?: boolean;
}

/**
 * The edit with the text in it. `measure` answers the box that the engine gives the layer, so that the stored
 * size is the drawn one; without an engine the size is an estimate. When the frame is gone meanwhile, the text
 * goes to the page: what was written is never lost.
 */
export function newTextOperations(
  text: NewText,
  page: Page,
  characters: string,
  measure: (operations: Operation[]) => { width: number; height: number } | null,
  items?: readonly TextListItem[] | undefined,
): { operations: Operation[] } {
  const parentId = text.node.parent_id?.value;
  const orphan = parentId !== undefined && !page.nodes.some((node) => node.id.value === parentId);
  const size = text.node.text?.font_size ?? DEFAULT_TEXT_FONT_SIZE;
  const lines = characters.split("\n");
  const guess = {
    width: text.node.size_mode[0] === "fixed" ? text.node.geometry.width : Math.max(1, Math.ceil(Math.max(...lines.map((line) => line.length)) * size * 0.6)),
    height: Math.max(1, Math.ceil(lines.length * (textLineHeightOf(text.node.text) ?? size * FONT_LINE_RATIO))),
  };
  const withSize = ({ width, height }: { width: number; height: number }): Operation[] =>
    text.operations.flatMap((operation): Operation[] => {
      if (operation.kind !== "CreateNode") return orphan ? [] : [operation];
      const { node } = operation;
      const at = orphan ? { x: text.rect.x, y: text.rect.y, rotation: 0 } : node.geometry;
      return [
        {
          ...operation,
          node: { ...node, parent_id: orphan ? null : node.parent_id, geometry: { ...node.geometry, ...at, width, height }, text: { ...node.text!, characters, ...(items?.length ? { list_items: [...items] } : {}) } },
        },
      ];
    });
  const box = measure(withSize(guess));
  if (!box) return { operations: withSize(guess) };
  const fixed = text.node.size_mode[0] === "fixed";
  return { operations: withSize({ width: fixed ? guess.width : Math.max(1, Math.ceil(box.width)), height: Math.max(1, Math.ceil(box.height)) }) };
}
