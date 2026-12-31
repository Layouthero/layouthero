// The short mark a layer row has when the layer is more than a box or a paragraph in the code: `H1`, `nav`.
import { askedTag, componentRoot, mergedElement, type Document, type Node } from "@layouthero/core";
import { elementMarkText } from "../i18n/elementNames.ts";

export function layerElementMark(node: Node, components: Document["components"]): string | null {
  const element = node.kind === "instance" && node.component_ref ? mergedElement(node.element, componentRoot(components, node.component_ref.value)?.element) : node.element;
  const mark = askedTag({ element, semantic_role: node.semantic_role }) ?? element?.role;
  return mark ? elementMarkText(mark) : null;
}
