import {
  documentInUse,
  parseId,
  type ArtworkTheme,
  type Component,
  type Document,
  type Node,
  seenLayer,
} from "@layouthero/core";
import { layersLeftOut, type RendererScene, type RustRenderer } from "@layouthero/renderer";
import { buildLongLabelOverride } from "./componentMatrix.ts";
import { MAX_VIEW_EDGE } from "./widthViews.ts";

/** DS14: one real render of a component variant, produced by the same WASM renderer as the canvas. */
export interface MatrixRenderVariant {
  id: "light" | "dark" | "long" | "narrow" | "wide";
  theme: ArtworkTheme;
  /** Instance width relative to the component's own root width. */
  widthScale: number;
  longLabel: boolean;
}

export const MATRIX_RENDER_VARIANTS: readonly MatrixRenderVariant[] = [
  { id: "light", theme: "light", widthScale: 1, longLabel: false },
  { id: "dark", theme: "dark", widthScale: 1, longLabel: false },
  { id: "long", theme: "light", widthScale: 1, longLabel: true },
  { id: "narrow", theme: "light", widthScale: 0.8, longLabel: false },
  { id: "wide", theme: "light", widthScale: 1.25, longLabel: false },
];

export const MATRIX_RENDER_PADDING = 8;
const INSTANCE_ID = "matrix-render-instance";
const MAX_RENDER_EDGE = 1024;

export type MatrixRenderPlan =
  | { ok: true; document: Document; width: number; height: number }
  | { ok: false; reason: "no-long-label" | "too-large" | "no-root" };

/**
 * Build the throw-away one-page document the renderer draws for a matrix cell: a single instance of
 * `component` with the given variant combination, in the requested artwork theme. The user's document is
 * never modified; tokens and components are shared so token modes and variants resolve as on the canvas.
 */
/**
 * The document without sets that follow the width. A picture of a component is as wide as the component, and a
 * frame of that width would draw another variant of it than the one asked for.
 */
function withoutWidthAxes(document: Document): Document {
  const follows = (sets: Document["component_sets"]) => sets?.some((set) => set.width_axis !== undefined) ?? false;
  if (!follows(document.component_sets) && !document.library?.releases.some((release) => follows(release.component_sets))) return document;
  const used = documentInUse(document);
  return { ...used, component_sets: (used.component_sets ?? []).map(({ width_axis: _axis, ...set }) => set) };
}

export function planMatrixRender(
  document: Document,
  component: Component,
  combination: Record<string, string>,
  variant: MatrixRenderVariant,
  propertyValues?: Record<string, unknown>,
): MatrixRenderPlan {
  const root = component.nodes.find((n) => n.id.value === component.root_node_id.value);
  if (!root) return { ok: false, reason: "no-root" };
  let overrides: Record<string, unknown> = {};
  if (variant.longLabel) {
    const built = buildLongLabelOverride(component);
    if (!built) return { ok: false, reason: "no-long-label" };
    overrides = built;
  }
  // The values chosen in the playground go on the instance as the same overrides
  // “Insert this” gives createInstanceCommand, keyed by propertyKey. The core resolves
  // them against the property definition, so a property with an id, with several targets
  // or an instance swap draws the same as it would insert. Over the long label: a person
  // who picked words does not want the long ones.
  if (propertyValues) overrides = { ...overrides, ...propertyValues };
  const size = seenLayer(document, root).geometry;
  const width = Math.max(1, Math.round(size.width * variant.widthScale));
  const height = Math.max(1, Math.round(size.height));
  const surfaceW = width + MATRIX_RENDER_PADDING * 2;
  const surfaceH = height + MATRIX_RENDER_PADDING * 2;
  if (surfaceW > MAX_RENDER_EDGE || surfaceH > MAX_RENDER_EDGE) return { ok: false, reason: "too-large" };
  const instance: Node = {
    id: parseId(INSTANCE_ID),
    kind: "instance",
    name: component.name,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: MATRIX_RENDER_PADDING, y: MATRIX_RENDER_PADDING, width, height, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: component.id,
    overrides,
    semantic_role: null,
    variant: { ...combination },
  };
  const drawn = withoutWidthAxes(document);
  const source = drawn.manifest;
  return {
    ok: true,
    width: surfaceW,
    height: surfaceH,
    document: {
      ...drawn,
      manifest: {
        ...source,
        artwork_theme: variant.theme,
        pages: [
          {
            id: parseId("matrix-render-page"),
            name: "matrix",
            nodes: [instance],
            ordered_root_ids: [instance.id],
          },
        ],
      },
    },
  };
}

export type MatrixRenderResult =
  | { status: "ready"; png: Uint8Array; rgba: Uint8Array; width: number; height: number; /** The size of the component itself, as the canvas has it. */ own: readonly [number, number]; /** Names of the layers of the component that could not be drawn. */ leftOut?: string[] }
  | { status: "skipped"; reason: "no-long-label" | "too-large" | "no-root" }
  | { status: "error"; message: string };

/** The layers of the drawn component that are not in the picture; the component itself when nothing of it is. */
function partsLeftOut(document: Document, scene: RendererScene): string[] {
  const { nodes, diagnostics } = scene;
  const within = `${INSTANCE_ID}__`;
  const component = document.components.find((item) => item.id.value === document.manifest.pages[0]!.nodes[0]!.component_ref?.value);
  const pages = [{ ...document.manifest.pages[0]!, nodes: component?.nodes ?? [] }];
  const parts = layersLeftOut(
    { manifest: { ...document.manifest, pages } },
    {
      nodes: nodes.filter((node) => node.id.startsWith(within)).map((node) => ({ ...node, id: node.id.slice(within.length) })),
      diagnostics: (diagnostics ?? []).filter((entry) => entry.nodeId?.startsWith(within)).map((entry) => ({ ...entry, nodeId: entry.nodeId!.slice(within.length) })),
    },
  );
  return (parts.length > 0 ? parts : layersLeftOut(document, scene)).map((layer) => layer.name);
}

/**
 * Render one plan with `renderer`. Never fabricates pixels: failures are returned as such. `density` is the
 * number of raster pixels per CSS pixel; `width` and `height` of the result are CSS pixels.
 *
 * A component that takes the size of its content is drawn a second time when the size turns out to be another one than
 * that of its main component: the picture ends where the instance ends, so it stands in the middle and nothing is cut.
 */
export function renderMatrixPlan(renderer: RustRenderer, plan: MatrixRenderPlan, density = 1, fitted = false): MatrixRenderResult {
  if (!plan.ok) return { status: "skipped", reason: plan.reason };
  try {
    const { document, width, height } = plan;
    const scale = renderer.projectShapesRegion ? Math.max(1, Math.min(density, MAX_VIEW_EDGE / Math.max(width, height))) : 1;
    const across = Math.round(width * scale);
    const down = Math.round(height * scale);
    const scene =
      scale === 1
        ? renderer.projectShapes(document, width, height)
        : renderer.projectShapesRegion!(document, width, height, { x: 0, y: 0, width: across, height: down, scale });
    if (scene.png.byteLength === 0 || scene.width !== across || scene.height !== down) {
      return { status: "error", message: "empty render" };
    }
    const drawn = scene.nodes.find((node) => node.id === INSTANCE_ID);
    if (drawn && !fitted) {
      const [own, tall] = [drawn.width, drawn.height].map((size) => Math.max(1, Math.ceil(size - 0.01)) + MATRIX_RENDER_PADDING * 2) as [number, number];
      if (own !== width || tall !== height) {
        if (own > MAX_RENDER_EDGE || tall > MAX_RENDER_EDGE) return { status: "skipped", reason: "too-large" };
        return renderMatrixPlan(renderer, { ...plan, width: own, height: tall }, density, true);
      }
    }
    const leftOut = partsLeftOut(document, scene);
    return { status: "ready", ...(leftOut.length > 0 ? { leftOut } : {}), png: scene.png, rgba: scene.rgba, width, height, own: drawn ? [drawn.width, drawn.height] : [width - MATRIX_RENDER_PADDING * 2, height - MATRIX_RENDER_PADDING * 2] };
  } catch (error) {
    return { status: "error", message: error instanceof Error ? error.message : String(error) };
  }
}
