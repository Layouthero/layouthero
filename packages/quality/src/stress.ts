// Pseudo-localisation and RTL layout check (X.06 / M4-01).
// A DERIVED copy of the document gets every text node pseudo-localised (about +40 % longer, accented
// Latin so the pinned font still has the glyphs) and the layout mirrored for right-to-left (row and
// wrap containers reverse their child order, text composition direction becomes "rtl").
// The copy is laid out by whatever engine `project` wraps (the real renderer in the app) and each
// text node is reported as fitting or overflowing/clipped. The source document is never touched.
import { boundsInParent, type Document, type Node } from "@layouthero/core";

/** Boxes (and engine diagnostics) of one layout pass of a document at one width. */
export interface StressProjection {
  boxes: ReadonlyArray<{ id: string; x: number; y: number; width: number; height: number; rotation?: number }>;
  diagnostics?: ReadonlyArray<{ code: string; nodeId: string | null; message: string }>;
}

/** Lay `document` out at `width` with the real engine. */
export type StressProjector = (document: Document, width: number) => StressProjection;

export interface StressOptions {
  /** Growth of every text, 0.4 = +40 %. Default 0.4. */
  expansion?: number;
  /** Mirror the layout for right-to-left. Default true. */
  rtl?: boolean;
  /** Preview widths. Default 320, 390, 768, 1440. */
  widths?: readonly number[];
}

export const DEFAULT_STRESS_WIDTHS = [320, 390, 768, 1440] as const;
export const DEFAULT_STRESS_EXPANSION = 0.4;

const ACCENTS: Record<string, string> = {
  a: "à", e: "é", i: "î", o: "õ", u: "ü", y: "ý", c: "ç", n: "ñ", s: "š", z: "ž",
  A: "À", E: "É", I: "Î", O: "Õ", U: "Ü", Y: "Ý", C: "Ç", N: "Ñ", S: "Š", Z: "Ž",
};
const FILLER_WORD = "éîõüà";

/**
 * Pseudo-localise one string: letters get accents, and the string grows by `expansion`
 * (rounded up) with filler words, so wrapping and overflow behave like a longer translation.
 */
export function pseudoLocalize(text: string, expansion = DEFAULT_STRESS_EXPANSION): string {
  if (text.length === 0) return text;
  const chars = Array.from(text);
  const accented = chars.map((ch) => ACCENTS[ch] ?? ch).join("");
  const extra = Math.ceil(chars.length * expansion);
  if (extra <= 0) return accented;
  // " " + word + " " + word ...; exactly `extra` extra characters.
  let filler = "";
  while (filler.length < extra) filler += ` ${FILLER_WORD}`;
  return accented + filler.slice(0, extra);
}

function isTextNode(node: Node): boolean {
  return node.kind === "text" && Boolean(node.text) && "characters" in (node.text ?? {});
}

/**
 * The derived copy: pseudo-localised text and optional RTL mirroring. Deep clone; the argument is
 * never modified.
 */
export function deriveStressDocument(document: Document, options: Pick<StressOptions, "expansion" | "rtl"> = {}): Document {
  const expansion = options.expansion ?? DEFAULT_STRESS_EXPANSION;
  const rtl = options.rtl ?? true;
  const copy = structuredClone(document) as Document;
  for (const page of copy.manifest.pages) {
    for (const node of page.nodes) {
      if (isTextNode(node) && node.text) {
        node.text = { ...node.text, characters: pseudoLocalize(String(node.text.characters), expansion) };
        if (rtl) {
          const surface = node.surface ?? {};
          node.surface = {
            ...surface,
            text_composition: { ligatures: true, fallback_font_id: null, ...(surface.text_composition ?? {}), direction: "rtl" },
          };
        }
      }
      if (rtl && (node.layout.kind === "row" || node.layout.kind === "wrap")) {
        node.children = [...node.children].reverse();
      }
    }
  }
  return copy;
}

/** Copy of a (derived) document whose text may grow in height, to read the height each text needs. */
function measuringCopy(document: Document): Document {
  const copy = structuredClone(document) as Document;
  for (const page of copy.manifest.pages) {
    for (const node of page.nodes) {
      if (!isTextNode(node)) continue;
      node.size_mode = [node.size_mode[0], "hug"];
      node.min = [node.min[0], 0];
      node.max = [node.max[0], 1_000_000];
    }
  }
  return copy;
}

export type StressStatus = "ok" | "overflow";
export type StressReason = "text_taller_than_box" | "text_wider_than_box" | "outside_parent";

export interface StressWidthResult {
  width: number;
  status: StressStatus;
  reasons: StressReason[];
  /** Box the engine gives the node in the derived copy. */
  available: { width: number; height: number };
  /** Size the pseudo-localised text needs when allowed to grow. */
  needed: { width: number; height: number };
  /** Box the engine gives the node in the unchanged document. */
  original: { width: number; height: number } | null;
}

export interface StressNodeResult {
  nodeId: string;
  nodeName: string;
  status: StressStatus;
  widths: StressWidthResult[];
}

export interface StressReport {
  schema: "layouthero.stress-check.v1";
  documentRevision: number;
  expansion: number;
  rtl: boolean;
  widths: number[];
  nodes: StressNodeResult[];
  overflowCount: number;
  /** Engine diagnostics on the derived copy (for example a glyph the pinned font lacks). */
  diagnostics: Array<{ code: string; nodeId: string | null; message: string }>;
}

const EPS = 0.5;

/**
 * Check the pseudo-localised/RTL copy of `document` per text node and width. Read-only on the
 * document: only the derived copy is handed to `project`.
 */
export function analyzeStressLayout(
  document: Document,
  project: StressProjector,
  options: StressOptions = {},
): StressReport {
  const expansion = options.expansion ?? DEFAULT_STRESS_EXPANSION;
  const rtl = options.rtl ?? true;
  const widths = [...(options.widths ?? DEFAULT_STRESS_WIDTHS)];
  const derived = deriveStressDocument(document, { expansion, rtl });
  const measuring = measuringCopy(derived);

  const textNodes: Array<{ node: Node; parentId: string | null }> = [];
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (isTextNode(node) && node.visible) textNodes.push({ node, parentId: node.parent_id?.value ?? null });
    }
  }
  const results = new Map<string, StressNodeResult>(
    textNodes.map(({ node }) => [node.id.value, { nodeId: node.id.value, nodeName: node.name, status: "ok", widths: [] }]),
  );
  const diagnostics: StressReport["diagnostics"] = [];
  const seenDiagnostics = new Set<string>();

  for (const width of widths) {
    const original = project(document, width);
    const stressed = project(derived, width);
    const grown = project(measuring, width);
    for (const d of stressed.diagnostics ?? []) {
      const key = `${d.code}:${d.nodeId}`;
      if (seenDiagnostics.has(key) || d.code === "NOT_PAINTED_HIDDEN") continue;
      seenDiagnostics.add(key);
      diagnostics.push({ code: d.code, nodeId: d.nodeId, message: d.message });
    }
    const box = (boxes: StressProjection["boxes"], id: string) => boxes.find((b) => b.id === id);
    for (const { node, parentId } of textNodes) {
      const own = box(stressed.boxes, node.id.value);
      const need = box(grown.boxes, node.id.value);
      if (!own || !need) continue; // the engine did not lay this node out: nothing to judge
      const before = box(original.boxes, node.id.value);
      const reasons: StressReason[] = [];
      if (need.height > own.height + EPS) reasons.push("text_taller_than_box");
      if (need.width > own.width + EPS) reasons.push("text_wider_than_box");
      const parent = parentId ? box(stressed.boxes, parentId) : undefined;
      const inside = parent && boundsInParent(own, parent);
      if (
        parent &&
        inside &&
        (inside.x < -EPS ||
          inside.y < -EPS ||
          inside.x + inside.width > parent.width + EPS ||
          inside.y + inside.height > parent.height + EPS)
      ) {
        reasons.push("outside_parent");
      }
      const status: StressStatus = reasons.length > 0 ? "overflow" : "ok";
      const entry = results.get(node.id.value)!;
      entry.widths.push({
        width,
        status,
        reasons,
        available: { width: own.width, height: own.height },
        needed: { width: need.width, height: need.height },
        original: before ? { width: before.width, height: before.height } : null,
      });
      if (status === "overflow") entry.status = "overflow";
    }
  }
  const nodes = Array.from(results.values());
  return {
    schema: "layouthero.stress-check.v1",
    documentRevision: document.manifest.revision,
    expansion,
    rtl,
    widths,
    nodes,
    overflowCount: nodes.filter((n) => n.status === "overflow").length,
    diagnostics,
  };
}
