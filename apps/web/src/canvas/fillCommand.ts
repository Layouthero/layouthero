/** One colour for all selected layers, as one undo step. */
import { resolveNodePaint, type ArtworkTheme, type Document, type Node, type Operation, type Rgba } from "@layouthero/core";
import { withoutRunStyles } from "./textParagraphCommand.ts";
import { shownSurface } from "./surfaceEdit.ts";

const WITH_FILL: ReadonlySet<string> = new Set(["frame", "rect", "ellipse", "text"]);

/** The colour a layer is filled with; null without one, undefined when its fill is more than one plain colour. */
export function fillColourOf(document: Document, node: Node, theme: ArtworkTheme): Rgba | null | undefined {
  if (!WITH_FILL.has(node.kind)) return undefined;
  const fills = shownSurface(node).fills ?? [];
  if (fills.length > 0) return fills.length === 1 && fills[0]!.paint.kind === "solid" ? fills[0]!.paint.color : undefined;
  const paint = resolveNodePaint(document, node, theme);
  if (paint.kind === "solid") return { r: paint.r, g: paint.g, b: paint.b, a: paint.a };
  return paint.kind === "none" ? null : undefined;
}

/** A layer keeps its own opacity, and a layer bound to a colour token lets go of it. */
export function fillOperations(document: Document, nodes: readonly Node[], { r, g, b }: Rgba, theme: ArtworkTheme): Operation[] {
  return nodes.flatMap((node): Operation[] => [...letterColourOperations(node), ...layerColourOperations(node)]);

  /** Letters with a color of their own take the new one too. */
  function letterColourOperations(node: Node): Operation[] {
    const text = node.kind === "text" && node.text ? withoutRunStyles(node.text, ["color"]) : node.text;
    return text && text !== node.text ? [{ kind: "UpdateNode", id: node.id, patch: { text } }] : [];
  }

  function layerColourOperations(node: Node): Operation[] {
    const before = fillColourOf(document, node, theme);
    if (before === undefined) return [];
    const colour = { r, g, b, a: before?.a ?? 255 };
    if (before && before.r === r && before.g === g && before.b === b) return [];
    const [fill] = shownSurface(node).fills ?? [];
    if (fill) return [{ kind: "UpdateNode", id: node.id, patch: { surface: { ...node.surface!, fills: [{ ...fill, paint: { kind: "solid", color: colour } }] } } }];
    return [
      ...(node.token_bindings?.fill ? [{ kind: "BindToken" as const, node_id: node.id, property: "fill" as const, token_id: null }] : []),
      { kind: "SetStyle", id: node.id, paint: { kind: "solid", ...colour } },
    ];
  }
}
