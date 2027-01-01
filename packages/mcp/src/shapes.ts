// V5-F07: polygons, stars, arcs, lines and arrows for agents and the command line. Insert and set only build
// operations: an agent gets them as a proposal, and the command rules check every value.
import {
  DEFAULT_SHAPES,
  DEFAULT_SHAPE_SIZE,
  createId,
  hasOpenRun,
  lineLayer,
  parseId,
  shapeLayer,
  STROKE_HEADS,
  type Document,
  type LayerShape,
  type Node,
  type Operation,
  type Paint,
  type Rgba,
  type StrokeHead,
} from "@layouthero/core";
import { pageForNew, parseIconColor as parseColor } from "./icons";
import type { McpSession, McpTool } from "./types";

export const SHAPE_KINDS = ["polygon", "star", "arc", "line", "arrow"] as const;

/** The fill of a new shape and the color of a new line, as the canvas starts them on white. */
const FILL: Rgba = { r: 217, g: 217, b: 227, a: 255 };
const INK: Rgba = { r: 0, g: 0, b: 0, a: 255 };

/** The values of a shape that can be given by name. */
const VALUES = ["sides", "points", "ratio", "radius", "start", "sweep", "inner"] as const;
type ValueName = (typeof VALUES)[number];
/** Those a kind holds. */
const HELD: Record<LayerShape["kind"], readonly ValueName[]> = {
  polygon: ["sides", "radius"],
  star: ["points", "ratio", "radius"],
  arc: ["start", "sweep", "inner"],
};

export interface ShapeValues extends Partial<Record<ValueName, number>> {
  kind?: string;
  /** "none" takes a head off. */
  start_head?: string;
  end_head?: string;
}

export interface ShapeInsert extends ShapeValues {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** Where a line or arrow ends; without them it is level and `width` long. */
  to_x?: number;
  to_y?: number;
  thickness?: number;
  color?: string;
  page_id?: string;
  parent_id?: string;
  name?: string;
}

/** What `set` can change. */
const CHANGED: readonly string[] = ["kind", ...VALUES, "start_head", "end_head"];

const isShapeKind = (kind: string): kind is LayerShape["kind"] => kind === "polygon" || kind === "star" || kind === "arc";

function headWord(value: string | undefined): StrokeHead | "none" | undefined {
  if (value === undefined || value === "none") return value;
  if (!(STROKE_HEADS as readonly string[]).includes(value)) throw new Error(`a head is one of ${STROKE_HEADS.join(", ")} or none; got "${value}"`);
  return value as StrokeHead;
}

/** Refuses what would be left out without a word. */
function refuse(input: object, names: readonly string[], why: (name: string) => string): void {
  const given = names.find((name) => (input as Record<string, unknown>)[name] !== undefined);
  if (given) throw new Error(why(given));
}

/** `shape` with the given values put on it. A value the kind does not hold is refused. */
function withValues(shape: LayerShape, values: ShapeValues): LayerShape {
  const out = { ...shape } as unknown as Record<string, unknown>;
  for (const name of VALUES) {
    if (values[name] === undefined) continue;
    if (!HELD[shape.kind].includes(name)) throw new Error(`a shape of kind ${shape.kind} has no ${name}`);
    out[name] = values[name];
  }
  return out as unknown as LayerShape;
}

export function insertShapeOperations(document: Document, input: ShapeInsert): { id: string; operations: Operation[] } {
  const kind = input.kind ?? "";
  if (!(SHAPE_KINDS as readonly string[]).includes(kind)) throw new Error(`kind is one of ${SHAPE_KINDS.join(", ")}; got "${kind}"`);
  const page = pageForNew(document, input);
  const id = createId();
  const parent_id = input.parent_id ? parseId(input.parent_id) : null;
  const x = input.x ?? 0;
  const y = input.y ?? 0;
  const name = input.name ?? kind[0]!.toUpperCase() + kind.slice(1);
  const color = input.color !== undefined ? parseColor(input.color) : undefined;
  let node: Node;
  if (isShapeKind(kind)) {
    if (input.start_head !== undefined || input.end_head !== undefined) throw new Error("heads stand on a line, not on a shape");
    refuse(input, ["to_x", "to_y", "thickness"], (name) => `a ${kind} has no ${name}`);
    const geometry = { x, y, width: input.width ?? DEFAULT_SHAPE_SIZE, height: input.height ?? input.width ?? DEFAULT_SHAPE_SIZE, rotation: 0 };
    if (!(geometry.width > 0 && geometry.height > 0)) throw new Error("width and height must be above 0");
    const paint: Paint = { kind: "solid", ...(color ?? FILL) };
    node = shapeLayer({ shape: withValues(DEFAULT_SHAPES[kind], input), id, name, parent_id, geometry, paint });
  } else {
    refuse(input, [...VALUES, "height"], (name) => `a ${kind} has no ${name}`);
    if (input.to_x !== undefined) refuse(input, ["width"], (name) => `give a ${kind} its end as to_x or its length as ${name}, not both`);
    const start = headWord(input.start_head);
    const end = headWord(input.end_head) ?? (kind === "arrow" ? "arrow" : undefined);
    const to = { x: input.to_x ?? x + (input.width ?? DEFAULT_SHAPE_SIZE), y: input.to_y ?? y };
    node = lineLayer({
      id, name, parent_id, from: { x, y }, to, color: color ?? INK,
      ...(input.thickness !== undefined ? { thickness: input.thickness } : {}),
      ...(start && start !== "none" ? { start_head: start } : {}),
      ...(end && end !== "none" ? { end_head: end } : {}),
    });
  }
  return { id: id.value, operations: [{ kind: "CreateNode", node, page_id: page.id }] };
}

const allLayers = (document: Document): Node[] => [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)];

export function setShapeOperations(document: Document, layerIds: readonly string[], values: ShapeValues): Operation[] {
  if (layerIds.length === 0) throw new Error("name at least one layer");
  refuse(values, Object.keys(values).filter((name) => !CHANGED.includes(name)), (name) => `set changes the shape and its heads, not ${name}`);
  if (values.kind === "none") refuse(values, VALUES, (name) => `kind none removes the shape, so it takes no ${name}`);
  const layers = new Map(allLayers(document).map((node) => [node.id.value, node]));
  const heads = { start_head: headWord(values.start_head), end_head: headWord(values.end_head) };
  const reshapes = values.kind !== undefined || VALUES.some((name) => values[name] !== undefined);
  if (!reshapes && heads.start_head === undefined && heads.end_head === undefined) throw new Error("name what to change");
  return layerIds.map((id) => {
    const node = layers.get(id);
    if (!node) throw new Error(`there is no layer ${id}`);
    const patch: Extract<Operation, { kind: "UpdateNode" }>["patch"] = {};
    if (values.kind === "none") patch.shape = null;
    else if (reshapes) {
      const kind = values.kind ?? node.shape?.kind;
      if (kind === undefined) throw new Error(`layer ${id} has no shape; name its kind`);
      if (!isShapeKind(kind)) throw new Error(`the kind of a shape is polygon, star, arc or none; got "${kind}"`);
      // Another kind starts from its usual values; the rounding of the corners stays.
      const radius = node.shape && "radius" in node.shape && kind !== "arc" ? node.shape.radius : undefined;
      const from = node.shape?.kind === kind ? node.shape : { ...DEFAULT_SHAPES[kind], ...(radius !== undefined ? { radius } : {}) };
      patch.shape = withValues(from, values);
    }
    if (heads.start_head !== undefined || heads.end_head !== undefined) {
      const strokes = node.surface?.strokes ?? [];
      if (strokes.length === 0) throw new Error(`layer ${id} has no stroke to put a head on`);
      // A head nothing draws would still make the file need `shapes.1`.
      const adds = [heads.start_head, heads.end_head].some((head) => head !== undefined && head !== "none");
      if (adds && (node.kind === "text" || node.kind === "image" || !hasOpenRun(node.surface))) {
        throw new Error(`layer ${id} has no open end for a head`);
      }
      patch.surface = {
        ...node.surface,
        strokes: strokes.map((stroke) => {
          const next = { ...stroke };
          for (const end of ["start_head", "end_head"] as const) {
            const head = heads[end];
            if (head === "none") delete next[end];
            else if (head) next[end] = head;
          }
          return next;
        }),
      };
    }
    return { kind: "UpdateNode", id: parseId(id), patch };
  });
}

const WORDS = ["kind", "start_head", "end_head", "color", "page_id", "parent_id", "name"] as const;
const NUMBERS = [...VALUES, "x", "y", "width", "height", "to_x", "to_y", "thickness"] as const;

/** What a tool call names. `null` counts as not named; a value of the wrong type is refused. */
function valuesOf(args: Record<string, unknown>): ShapeInsert {
  const out: Record<string, unknown> = {};
  for (const key of [...WORDS, ...NUMBERS]) {
    const value = args[key];
    if (value === undefined || value === null) continue;
    const word = (WORDS as readonly string[]).includes(key);
    if (word ? typeof value !== "string" : typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${key} must be a ${word ? "string" : "number"}`);
    out[key] = value;
  }
  return out;
}

/**
 * The `shapes` tool. `propose` is the server's own propose tool, so a change passes the same checks and waits
 * for the same approval as any other.
 */
export function buildShapeTool(document: () => Document, propose: McpTool): McpTool {
  const number = { type: "number" };
  const word = { type: "string" };
  return {
    name: "shapes",
    version: "1.0.0",
    description:
      'Polygons, stars, arcs, lines and arrows. action "insert" (kind polygon|star|arc|line|arrow; x, y, width, height, color "#rrggbb", ' +
      'page_id, parent_id; polygon: sides 3-60, radius; star: points 3-60, ratio 0.01-1, radius; arc: start, sweep, inner 0-0.99, with a sweep of 360 ' +
      'and a hole it is a ring; line and arrow: to_x, to_y, thickness, start_head, end_head) and action "set" (layer_ids, the same values; kind "none" ' +
      `removes the shape; heads are ${STROKE_HEADS.join(", ")} or none) return a proposal: nothing changes until it is applied`,
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["insert", "set"] },
        kind: word, sides: number, points: number, ratio: number, radius: number, start: number, sweep: number, inner: number,
        start_head: word, end_head: word, x: number, y: number, width: number, height: number, to_x: number, to_y: number,
        thickness: number, color: word, page_id: word, parent_id: word, name: word, layer_ids: { type: "array" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    requiredScope: "preview",
    handler: async (args: Record<string, unknown>, session: McpSession) => {
      const values = valuesOf(args);
      if (args.action === "set") {
        const ids = Array.isArray(args.layer_ids) ? args.layer_ids : [];
        if (!ids.every((id): id is string => typeof id === "string")) throw new Error("layer_ids must be a list of layer ids");
        return propose.handler({ operations: setShapeOperations(document(), ids, values), brief: `Change the shape of ${ids.length} layer(s)` }, session);
      }
      if (args.action !== "insert") throw new Error('action is "insert" or "set"');
      const { id, operations } = insertShapeOperations(document(), values);
      const proposal = await propose.handler({ operations, brief: `Insert ${values.kind}` }, session);
      return { ...(proposal as Record<string, unknown>), layer_id: id };
    },
  };
}
