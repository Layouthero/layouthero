// A picture is an export, so private and confidential layers stay out of it unless the person includes them.
// The export window, Copy as PNG and the command line ask here.
import { documentInUse, hiddenLayers, isolateLayers, withoutPrivateLayers, type Document, type LeftOutLayer, type Node, type PictureSource } from "@layouthero/core";
import { expandInstances } from "./expandInstances";

export interface PicturePrivacy {
  /** The design without its private and confidential layers. */
  document: Document;
  /** The source without the chosen layers that are left out; null when none of them is left. */
  source: PictureSource | null;
  /** The left-out layers that this picture would have shown. */
  left: LeftOutLayer[];
}

export function picturePrivacy(document: Document, pageId: string, source: PictureSource): PicturePrivacy {
  const reduced = withoutPrivateLayers(document);
  const onPage = reduced.left.filter((entry) => entry.where === "component" || entry.holderId === pageId);
  // An area shows whatever lies in it.
  if (source.kind === "area") return { document: reduced.document, source, left: onPage };

  const kept = new Set(reduced.document.manifest.pages.find((page) => page.id.value === pageId)?.nodes.map((node) => node.id.value));
  const layers = source.layer_ids.filter((id) => kept.has(id));
  const nodes = document.manifest.pages.find((page) => page.id.value === pageId)?.nodes ?? [];
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  const chosen = new Set(source.layer_ids);
  const lineOf = (id: string): Node[] => {
    const line: Node[] = [];
    for (let at = byId.get(id); at && line.length <= nodes.length; at = at.parent_id ? byId.get(at.parent_id.value) : undefined) line.push(at);
    return line;
  };
  const inChosen = (node: Node) => lineOf(node.id.value).some((item) => chosen.has(item.id.value));
  const above = new Set(source.layer_ids.flatMap((id) => lineOf(id).map((node) => node.id.value)));
  const hasInstance = nodes.some((node) => node.kind === "instance" && inChosen(node));
  const touching = onPage.filter((entry) => {
    if (entry.where === "component") return hasInstance;
    const node = byId.get(entry.id);
    return node !== undefined && (above.has(entry.id) || inChosen(node));
  });
  // A chosen layer can go with a private one elsewhere, its mask for one: then all of them are named.
  const left = touching.length === 0 && layers.length < source.layer_ids.length ? onPage : touching;
  return { document: reduced.document, source: layers.length > 0 ? { kind: "layers", layer_ids: layers } : null, left };
}

const holdsLink = (node: Node): boolean =>
  node.link?.to !== undefined || (node.text?.runs ?? []).some((run) => run.link !== undefined);

/** Whether the layers or the export area of a picture hold a site link or a run link, as the picture draws them. */
export function pictureHoldsLinks(document: Document, pageId: string, source: PictureSource): boolean {
  const used = documentInUse(document);
  const page = used.manifest.pages.find((item) => item.id.value === pageId);
  if (!page) return false;
  // Instances made into their layers, with the links of their components; then the chosen layers taken out.
  let scene = expandInstances({ ...used, manifest: { ...used.manifest, pages: [page] } }).document;
  let drawn: ReadonlySet<string> | null = null;
  if (source.kind === "layers") {
    const isolated = isolateLayers(scene, pageId, source.layer_ids);
    if (!isolated.ok) return false;
    scene = isolated.document;
    drawn = new Set(isolated.drawnIds);
  }
  const area = source.kind === "area" ? page.export_areas?.find((item) => item.id.value === source.area_id) : undefined;
  if (source.kind === "area" && !area) return false;
  const nodes = scene.manifest.pages[0]!.nodes;
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  const isHidden = hiddenLayers(scene);
  const lineOf = (node: Node): Node[] => {
    const line: Node[] = [];
    for (let at: Node | undefined = node; at && line.length <= nodes.length; at = at.parent_id ? byId.get(at.parent_id.value) : undefined) line.push(at);
    return line;
  };
  return nodes.some((node) => {
    if (!holdsLink(node) || (drawn && !drawn.has(node.id.value))) return false;
    const line = lineOf(node);
    if (line.some(isHidden)) return false;
    if (!area) return true;
    // A child stands from the corner of its parent.
    const x = line.reduce((sum, item) => sum + item.geometry.x, 0);
    const y = line.reduce((sum, item) => sum + item.geometry.y, 0);
    const { width, height } = node.geometry;
    return x < area.rect.x + area.rect.width && x + width > area.rect.x && y < area.rect.y + area.rect.height && y + height > area.rect.y;
  });
}
