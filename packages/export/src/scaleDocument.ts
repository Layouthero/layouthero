// A copy of a document with every length multiplied, for drawing it at another size. The area export and the
// pixel preview draw this copy, so that a length stays a length at every scale. The document is not changed.
import {
  documentInUse,
  MAX_COORDINATE,
  MAX_PARAGRAPH_PX,
  MAX_SHAPE_RADIUS,
  MAX_TILE_SCALE,
  MAX_UNDERLINE,
  MIN_TILE_SCALE,
  cutId,
  type AxisAnchor,
  type BlurEffect,
  type Document,
  type FillLayer,
  type GridTrack,
  type Layout,
  type Node,
  type NodeSurface,
  type Placement,
  type StyledRange,
  type Token,
  type WidthOverrideSet,
} from "@layouthero/core";

function scaleBound(value: number, factor: number): number {
  if (!Number.isFinite(value)) return value;
  const scaled = value * factor;
  return Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, scaled));
}

/** A `px` track is a length; the value of an `fr` track is a share and stays. */
function scaleTracks(tracks: GridTrack[], factor: number): GridTrack[] {
  return tracks.map((track) => (track.kind === "px" && track.value !== undefined ? { ...track, value: scaleBound(track.value, factor) } : track));
}

/** A gap scales like every other length, with no -1000 floor: that floor is for
 * what a person types (`layout.space.1`), and a scaled copy is derived, never
 * saved. The engine takes the scaled value, so -600 becomes -1200 at 2x. */
function scaleGap(value: number, factor: number): number {
  return scaleBound(value, factor);
}

function scaleLayout(layout: Layout, factor: number): Layout {
  if (layout.kind === "none") return layout;
  const padding = {
    top: scaleBound(layout.padding.top, factor),
    right: scaleBound(layout.padding.right, factor),
    bottom: scaleBound(layout.padding.bottom, factor),
    left: scaleBound(layout.padding.left, factor),
  };
  if (layout.kind === "wrap") {
    return {
      ...layout,
      gap: scaleGap(layout.gap, factor),
      row_gap: scaleGap(layout.row_gap, factor),
      padding,
    };
  }
  if (layout.kind === "grid") {
    return {
      ...layout,
      gap: scaleGap(layout.gap, factor),
      row_gap: scaleGap(layout.row_gap, factor),
      padding,
      ...(layout.column_tracks ? { column_tracks: scaleTracks(layout.column_tracks, factor) } : {}),
      ...(layout.row_tracks ? { row_tracks: scaleTracks(layout.row_tracks, factor) } : {}),
    };
  }
  return {
    ...layout,
    gap: scaleGap(layout.gap, factor),
    padding,
  };
}

function scaleTypographyObject(
  value: Record<string, unknown>,
  factor: number,
): Record<string, unknown> {
  return {
    ...value,
    ...(typeof value.font_size === "number" ? { font_size: scaleBound(value.font_size, factor) } : {}),
    ...(typeof value.line_height === "number" ? { line_height: scaleBound(value.line_height, factor) } : {}),
    ...(typeof value.letter_spacing === "number"
      ? { letter_spacing: scaleBound(value.letter_spacing, factor) }
      : {}),
  };
}

function scaleTokenModeEntry(kind: Token["kind"]["kind"], entry: unknown, factor: number): unknown {
  if (entry === null || entry === undefined || typeof entry === "string") return entry;
  if ((kind === "spacing" || kind === "radius") && typeof entry === "number") {
    return scaleBound(entry, factor);
  }
  if (kind === "typography" && typeof entry === "object" && !Array.isArray(entry)) {
    const rec = entry as Record<string, unknown>;
    if ("alias" in rec) return entry;
    return scaleTypographyObject(rec, factor);
  }
  // A shadow variable holds shadows as a surface does.
  if (kind === "shadow" && Array.isArray(entry)) {
    return (entry as NonNullable<NodeSurface["shadows"]>).map((shadow) => scaleShadow(shadow, factor));
  }
  return entry;
}

function scaleShadow<T extends { blur: number; spread: number; offset_x: number; offset_y: number }>(shadow: T, factor: number): T {
  const f = (v: number) => scaleBound(v, factor);
  return { ...shadow, blur: f(shadow.blur), spread: f(shadow.spread), offset_x: f(shadow.offset_x), offset_y: f(shadow.offset_y) };
}

function scaleToken(token: Token, factor: number): Token {
  if (token.kind.kind === "color") return token;
  let value: unknown = token.value;
  if ((token.kind.kind === "spacing" || token.kind.kind === "radius") && typeof token.value === "number") {
    value = scaleBound(token.value, factor);
  } else if (token.kind.kind === "typography" || token.kind.kind === "shadow") {
    value = scaleTokenModeEntry(token.kind.kind, token.value, factor);
  }
  const themes = (modes: NonNullable<Token["modes"]>) => ({
    ...(modes.light !== undefined ? { light: scaleTokenModeEntry(token.kind.kind, modes.light, factor) } : {}),
    ...(modes.dark !== undefined ? { dark: scaleTokenModeEntry(token.kind.kind, modes.dark, factor) } : {}),
  });
  return {
    ...token,
    value,
    ...(token.modes ? { modes: themes(token.modes) } : {}),
    // What the token is in the other modes of its collection.
    ...(token.mode_values
      ? {
          mode_values: Object.fromEntries(
            Object.entries(token.mode_values).map(([mode, entry]) => [
              mode,
              {
                ...entry,
                ...(entry.value !== undefined ? { value: scaleTokenModeEntry(token.kind.kind, entry.value, factor) } : {}),
                ...(entry.modes ? { modes: themes(entry.modes) } : {}),
              },
            ]),
          ),
        }
      : {}),
  };
}

/**
 * Lengths inside node.surface are CSS px like geometry, so they scale with it: corner radii, shadow
 * offset/blur/spread, stroke width and dash, blur radius and vector coordinates. Unit-less values
 * (gradient stops, opacity, fills) stay.
 */
function scaleSurface(surface: NodeSurface, factor: number): NodeSurface {
  const f = (v: number) => scaleBound(v, factor);
  const vec = (v: { x: number; y: number }) => ({ x: f(v.x), y: f(v.y) });
  // The two points of a progressive blur are fractions of the box; its two radii are lengths.
  const blurred = (blur: BlurEffect): BlurEffect => ({ ...blur, radius: f(blur.radius), ...(blur.progressive ? { progressive: { ...blur.progressive, start: f(blur.progressive.start) } } : {}) });
  return {
    ...surface,
    ...(surface.corners
      ? { corners: { ...surface.corners, radii: surface.corners.radii.map(f) as [number, number, number, number] } }
      : {}),
    ...(surface.shadows
      ? { shadows: surface.shadows.map((s) => scaleShadow(s, factor)) }
      : {}),
    ...(surface.strokes
      ? { strokes: surface.strokes.map((s) => ({ ...s, thickness: f(s.thickness), dash: s.dash.map(f) })) }
      : {}),
    ...(surface.blur ? { blur: blurred(surface.blur) } : {}),
    ...(surface.more_blur ? { more_blur: surface.more_blur.map(blurred) } : {}),
    // Curves on a grid are drawn to fit the layer, so they follow its size on their own.
    ...(surface.drawing_box?.line_fixed && surface.drawing_box.line_width !== undefined
      ? { drawing_box: { ...surface.drawing_box, line_width: f(surface.drawing_box.line_width) } }
      : {}),
    ...(surface.curves && !surface.drawing_box
      ? { curves: surface.curves.map((c) => ({ ...c, p0: vec(c.p0), c1: vec(c.c1), c2: vec(c.c2), p1: vec(c.p1) })) }
      : {}),
    ...(surface.network
      ? { network: { ...surface.network, vertices: surface.network.vertices.map((v) => ({ ...v, x: f(v.x), y: f(v.y) })) } }
      : {}),
    // The size the points were written for grows with them.
    ...(surface.path_box ? { path_box: { width: f(surface.path_box.width), height: f(surface.path_box.height) } } : {}),
  };
}

/**
 * A length that both cores read only up to `most`. A value they read stays one they read, so a large one does not
 * fall away at a large scale; a value they pass over stays as it is, so it does not come into use at a small one.
 */
const scaleUpTo = (value: number, factor: number, most: number) =>
  Math.abs(value) <= most ? Math.min(most, Math.max(-most, value * factor)) : value;

const PARAGRAPH_KEYS = ["paragraph_spacing", "paragraph_indent", "list_spacing"];
const UNDERLINE_KEYS = ["underline_thickness", "underline_offset"];

/** The lengths of one stretch of a text: its size and its underline. */
function scaleRun(run: StyledRange, factor: number): StyledRange {
  const next: Record<string, unknown> = { ...run };
  if (typeof next.font_size === "number") next.font_size = scaleBound(next.font_size, factor);
  for (const key of UNDERLINE_KEYS) {
    if (typeof next[key] === "number") next[key] = scaleUpTo(next[key], factor, MAX_UNDERLINE);
  }
  return next as unknown as StyledRange;
}

/** Every length of a text body; other values stay as they are. */
function scaleTextBody<T extends Record<string, unknown>>(body: T, factor: number): T {
  const next: Record<string, unknown> = { ...body };
  for (const key of ["font_size", "line_height", "letter_spacing"]) {
    if (typeof next[key] === "number") next[key] = scaleBound(next[key], factor);
  }
  for (const key of PARAGRAPH_KEYS) {
    if (typeof next[key] === "number") next[key] = scaleUpTo(next[key], factor, MAX_PARAGRAPH_PX);
  }
  if (Array.isArray(next.runs)) next.runs = (next.runs as StyledRange[]).map((run) => scaleRun(run, factor));
  return next as T;
}

/** `value` with the numbers under `keys` enlarged. */
function scaleFields(value: Record<string, unknown>, keys: readonly string[], factor: number): Record<string, unknown> {
  const next = { ...value };
  for (const key of keys) {
    if (typeof next[key] === "number") next[key] = scaleBound(next[key], factor);
  }
  return next;
}

/** A layout as an override writes it: `"none"`, `{kind, …}` or `{row: {…}}`. */
function scaleLayoutSetting(value: Record<string, unknown>, factor: number): Record<string, unknown> {
  const body = (from: Record<string, unknown>): Record<string, unknown> => {
    // Like `scaleGap`: no -1000 floor on a derived copy.
    const next = scaleFields(from, ["gap", "row_gap"], factor);
    if (typeof next.padding === "object" && next.padding !== null && !Array.isArray(next.padding)) {
      next.padding = scaleFields(next.padding as Record<string, unknown>, ["top", "right", "bottom", "left"], factor);
    }
    return next;
  };
  if (typeof value.kind === "string") return body(value);
  return Object.fromEntries(Object.entries(value).map(([kind, inner]) => [kind, typeof inner === "object" && inner !== null && !Array.isArray(inner) ? body(inner as Record<string, unknown>) : inner]));
}

/**
 * The lengths an instance override or a variant sets for a layer of the component: its layout, box, corner
 * radius and text. The keys name the layer ("card.layout") or are bare for the top one.
 */
function scaleSettings(properties: Record<string, unknown>, factor: number): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(properties).map(([key, value]) => {
      const field = /(?:^|[./])text\.(\w+)$/.exec(key)?.[1];
      // One field of a text body, set by name, scales as it does inside the body.
      if (field && (typeof value === "number" || field === "runs")) return [key, scaleTextBody({ [field]: value }, factor)[field]];
      const name = /(?:^|[./])(text|layout|geometry|radius|typography)$/.exec(key)?.[1];
      if (name === "radius" && typeof value === "number") return [key, scaleBound(value, factor)];
      if (name && typeof value === "object" && value !== null && !Array.isArray(value)) {
        const given = value as Record<string, unknown>;
        if (name === "text") return [key, scaleTextBody(given, factor)];
        if (name === "layout") return [key, scaleLayoutSetting(given, factor)];
        if (name === "geometry") return [key, scaleFields(given, ["x", "y", "width", "height"], factor)];
        if (name === "typography") return [key, scaleTypographyObject(given, factor)];
      }
      return [key, value];
    }),
  );
}

function scaleNode(node: Node, factor: number): Node {
  const overrides = scaleSettings(node.overrides, factor);
  return {
    ...node,
    geometry: {
      ...node.geometry,
      x: scaleBound(node.geometry.x, factor),
      y: scaleBound(node.geometry.y, factor),
      width: scaleBound(node.geometry.width, factor),
      height: scaleBound(node.geometry.height, factor),
    },
    layout: scaleLayout(node.layout, factor),
    ...(node.margin
      ? {
          margin: Object.fromEntries(
            Object.entries(node.margin).map(([side, value]) => [side, scaleBound(value, factor)]),
          ) as Node["margin"],
        }
      : {}),
    min: [scaleBound(node.min[0], factor), scaleBound(node.min[1], factor)],
    max: [scaleBound(node.max[0], factor), scaleBound(node.max[1], factor)],
    overrides,
    ...(node.surface ? { surface: scaleSurface(node.surface, factor) } : {}),
    // The rounding of a shape's corners is a length; its other values are counts, angles and shares.
    // Held at the largest a layer may carry, which its edges hold long before at any size that renders.
    ...(node.shape && "radius" in node.shape && node.shape.radius !== undefined
      ? { shape: { ...node.shape, radius: Math.min(MAX_SHAPE_RADIUS, scaleBound(node.shape.radius, factor)) } }
      : {}),
    ...(node.text ? { text: scaleTextBody(node.text, factor) } : {}),
  };
}

/**
 * The rest of the lengths: the offsets of pinned layers, the size of a repeated picture, and the width
 * ranges with the sizes they set. Without this a phone page at 2x is a tablet page.
 */
function scaleTheRest(document: Document, scale: number): Document {
  const by = (value: number) => scaleBound(value, scale);
  const pair = ([a, b]: [number, number]): [number, number] => [by(a), by(b)];
  const anchor = (at: AxisAnchor): AxisAnchor =>
    at.kind === "stretch" ? { ...at, start: by(at.start), end: by(at.end) } : { ...at, offset: by(at.offset) };
  const pinned = ({ x, y }: Placement): Placement => ({ x: anchor(x), y: anchor(y) });
  const inRange = (set: WidthOverrideSet): WidthOverrideSet => ({
    ...set,
    ...(set.size
      ? {
          size: {
            ...(set.size.width !== undefined ? { width: by(set.size.width) } : {}),
            ...(set.size.height !== undefined ? { height: by(set.size.height) } : {}),
          },
        }
      : {}),
    ...(set.min ? { min: pair(set.min) } : {}),
    ...(set.max ? { max: pair(set.max) } : {}),
    ...(set.layout ? { layout: scaleLayout(set.layout, scale) } : {}),
    ...(set.text
      ? { text: Object.fromEntries(Object.entries(set.text).map(([key, value]) => [key, typeof value === "number" ? by(value) : value])) }
      : {}),
    ...(set.placement ? { placement: pinned(set.placement) } : {}),
    ...(set.margin
      ? {
          margin: Object.fromEntries(
            Object.entries(set.margin).map(([side, value]) => [side, by(value)]),
          ) as WidthOverrideSet["margin"],
        }
      : {}),
  });
  // A fill or a stroke that repeats a picture.
  const repeated = <T extends { paint?: FillLayer["paint"] }>(item: T): T =>
    item.paint?.kind === "image" && item.paint.scale_mode === "tile"
      ? { ...item, paint: { ...item.paint, tile_scale: Math.max(MIN_TILE_SCALE, Math.min(MAX_TILE_SCALE, (item.paint.tile_scale ?? 1) * scale)) } }
      : item;
  const painted = (surface: NodeSurface): NodeSurface => ({
    ...surface,
    ...(surface.fills ? { fills: surface.fills.map(repeated) } : {}),
    ...(surface.strokes ? { strokes: surface.strokes.map(repeated) } : {}),
  });
  const nodesOf = (nodes: Node[]) =>
    nodes.map((node) => ({
      ...node,
      ...(node.surface?.fills || node.surface?.strokes ? { surface: painted(node.surface) } : {}),
      ...(node.placement ? { placement: pinned(node.placement) } : {}),
      ...(node.width_overrides ? { width_overrides: node.width_overrides.map((item) => ({ ...item, set: inRange(item.set) })) } : {}),
    }));
  return {
    ...document,
    ...(document.styles
      ? {
          styles: document.styles.map((style) =>
            style.fills || style.strokes
              ? {
                  ...style,
                  ...(style.fills ? { fills: style.fills.map(repeated) } : {}),
                  ...(style.strokes ? { strokes: style.strokes.map(repeated) } : {}),
                }
              : style,
          ),
        }
      : {}),
    components: document.components.map((component) => ({ ...component, nodes: nodesOf(component.nodes) })),
    manifest: {
      ...document.manifest,
      ...(document.manifest.breakpoints
        ? {
            breakpoints: document.manifest.breakpoints.map((range) => ({
              ...range,
              min_width: by(range.min_width),
              max_width: range.max_width === null ? null : by(range.max_width),
            })),
          }
        : {}),
      pages: document.manifest.pages.map((page) => ({ ...page, nodes: nodesOf(page.nodes) })),
    },
  };
}

/** The keys whose number is a length in pixels; a font weight, an opacity or an angle is not one. */
const LENGTH_KEYS: ReadonlySet<string> = new Set([
  "gap", "row_gap", "padding", "padding_top", "padding_right", "padding_bottom", "padding_left", "radius",
  "width", "height", "min_width", "max_width", "min_height", "max_height",
  "font_size", "line_height", "letter_spacing", "paragraph_spacing", "paragraph_indent",
]);

/** The keys that take a number, a spacing or a radius variable and are not lengths. */
const PLAIN_KEYS: ReadonlySet<string> = new Set(["opacity", "rotation"]);

/**
 * Scaling goes by the kind of a variable, and the kind does not say what a use of it is. A number is not enlarged,
 * but may be a width here and a font weight there; a spacing or a radius is enlarged, but may also be an angle or an
 * opacity. Where a use differs from the kind, it names a copy of the variable, a number with the value the picture
 * needs there; the variable itself stays for the rest.
 */
function withCopiedVariables(document: Document, factor: number): Document {
  const variables = new Map(
    document.tokens.filter((token) => ["number", "spacing", "radius"].includes(token.kind.kind)).map((token) => [token.id.value, token]),
  );
  if (variables.size === 0) return document;
  const taken = new Set(document.tokens.map((token) => token.id.value));
  const copies = new Map<string, Token>();
  const copyOf = (id: string, length: boolean): string => {
    const token = variables.get(id);
    // A length needs a copy of a number; an angle or an opacity needs one of a spacing or a radius.
    if (!token || (token.kind.kind === "number") !== length) return id;
    const known = copies.get(id);
    if (known) return known.id.value;
    let next = cutId(`x${factor}.${id}`);
    for (let at = 2; taken.has(next); at++) next = cutId(`x${factor}-${at}.${id}`);
    taken.add(next);
    const made: Token = { ...token, id: { value: next }, name: `${token.name} @${factor}x`, kind: { kind: "number" } };
    copies.set(id, made);
    const scaled = (entry: unknown): unknown => {
      if (typeof entry === "number") return length ? scaleBound(entry, factor) : entry;
      const alias = typeof entry === "object" && entry !== null ? (entry as { alias?: unknown }).alias : undefined;
      return typeof alias === "string" ? { alias: copyOf(alias, length) } : entry;
    };
    const themes = (modes: NonNullable<Token["modes"]>) => Object.fromEntries(Object.entries(modes).map(([theme, entry]) => [theme, scaled(entry)]));
    made.value = scaled(token.value) as Token["value"];
    if (token.alias) made.alias = { value: copyOf(token.alias.value, length) };
    if (token.modes) made.modes = themes(token.modes);
    if (token.mode_values) {
      made.mode_values = Object.fromEntries(
        Object.entries(token.mode_values).map(([mode, entry]) => [
          mode,
          {
            ...entry,
            ...(entry.value !== undefined ? { value: scaled(entry.value) } : {}),
            ...(entry.alias !== undefined ? { alias: copyOf(entry.alias, length) } : {}),
            ...(entry.modes ? { modes: themes(entry.modes) } : {}),
          },
        ]),
      );
    }
    return next;
  };

  /** The variable a layer should name where it gives this property. */
  const used = (property: string, id: string): string =>
    LENGTH_KEYS.has(property) ? copyOf(id, true) : PLAIN_KEYS.has(property) ? copyOf(id, false) : id;
  /** The bindings an instance override or a variant sets for a layer of the component. */
  const properties = (given: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(given).map(([key, value]) => {
        const property = /(?:^|[./])token_bindings\.([a-z_]+)$/.exec(key)?.[1];
        const id = (value as { token_id?: unknown } | null)?.token_id;
        return property && typeof id === "string" ? [key, { token_id: used(property, id) }] : [key, value];
      }),
    );
  /** A stroke takes its width from a variable of its own, on a layer and in a saved style. */
  const strokes = <T extends { width_token?: string }>(list: T[]): T[] =>
    list.map((stroke) => (stroke.width_token ? { ...stroke, width_token: copyOf(stroke.width_token, true) } : stroke));
  const layer = (node: Node): Node => ({
    ...node,
    ...(node.surface?.strokes ? { surface: { ...node.surface, strokes: strokes(node.surface.strokes) } } : {}),
    ...(node.token_bindings
      ? {
          token_bindings: Object.fromEntries(
            Object.entries(node.token_bindings).map(([key, id]) => [key, id ? { value: used(key, id.value) } : id]),
          ) as Node["token_bindings"],
        }
      : {}),
    overrides: properties(node.overrides),
  });
  const components = document.components.map((component) => ({
    ...component,
    nodes: component.nodes.map(layer),
    ...(component.variants ? { variants: component.variants.map((variant) => ({ ...variant, properties: properties(variant.properties) })) } : {}),
  }));
  const pages = document.manifest.pages.map((page) => ({ ...page, nodes: page.nodes.map(layer) }));
  const styles = document.styles?.map((style) => (style.strokes ? { ...style, strokes: strokes(style.strokes) } : style));
  return { ...document, tokens: [...document.tokens, ...copies.values()], ...(styles ? { styles } : {}), components, manifest: { ...document.manifest, pages } };
}

/**
 * Create a non-canonical derived document scaled by `scale` for target export raster projection.
 */
export function scaledDocument(stored: Document, scale: number): Document {
  if (scale === 1) return stored;
  // A pinned library version is put in place first: its components are drawn, so they are what is enlarged.
  const document = documentInUse(stored);
  const numbered = withCopiedVariables(document, scale);
  return scaleTheRest({
    ...numbered,
    // A saved style holds lengths as a surface does.
    ...(numbered.styles ? { styles: numbered.styles.map((style) => scaleSurface(style as unknown as NodeSurface, scale) as unknown as typeof style) } : {}),
    tokens: numbered.tokens.map((token) => scaleToken(token, scale)),
    components: numbered.components.map((component) => ({
      ...component,
      nodes: component.nodes.map((node) => scaleNode(node, scale)),
      ...(component.variants
        ? { variants: component.variants.map((v) => ({ ...v, properties: scaleSettings(v.properties, scale) })) }
        : {}),
    })),
    manifest: {
      ...numbered.manifest,
      pages: numbered.manifest.pages.map((page) => ({
        ...page,
        nodes: page.nodes.map((node) => scaleNode(node, scale)),
      })),
    },
  }, scale);
}
