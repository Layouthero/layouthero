/**
 * AI13: audit after an edit. Rules run for the changed frames and their dependencies
 * (`updateIncrementalAudit`), and the engine lays out only the root frames that changed. The merged
 * result is the same set of findings a full audit of the document would report.
 *
 * Runs inside the audit worker. "Changed" means a different object, so the documents passed in must
 * share the objects an edit did not touch and must never be written to.
 */
import { canonicalJson, type Document, type Node, type Page } from "@layouthero/core";
import {
  createIncrementalAuditState,
  projectLayoutBoxes,
  updateIncrementalAudit,
  RESPONSIVE_PREVIEW_WIDTHS,
  type IncrementalAuditState,
  type LayoutEngine,
  type LayoutProjection,
  type QualityIssue,
  type QualityOptions,
} from "@layouthero/quality";

export interface EditAuditResult {
  documentId: string;
  revision: number;
  issues: QualityIssue[];
  /** Engine boxes per preview width; undefined when there is no renderer (authored geometry judged). */
  layout: LayoutProjection[] | undefined;
  /** Root frames the engine laid out for this run. */
  projectedRoots: string[];
  /** True when everything was recomputed (first run, or a change outside layers, tokens and components). */
  full: boolean;
}

/** Everything the per-layer diff does not see; a change here means a full audit. */
function contextKey(document: Document, assetHashes: readonly string[] | undefined): string {
  const { pages, revision: _revision, updated_at: _updated, ...manifest } = document.manifest;
  return canonicalJson({
    manifest,
    // Root order stays in: it is paint order, which contrast depends on and no layer diff shows.
    pages: pages.map(({ nodes: _nodes, ...page }: Page) => page),
    reviews: document.quality_reviews ?? [],
    fonts: document.fonts ?? [],
    assets: assetHashes ? [...assetHashes].sort() : null,
  });
}

export class EditAudit {
  private state: IncrementalAuditState | null = null;
  private context = "";
  private last: EditAuditResult | null = null;
  private shared: readonly unknown[] = [];
  /** Page id → root id → the layers the boxes were computed from, and the boxes per preview width. */
  private readonly pages = new Map<string, Map<string, RootLayout>>();

  private readonly engine: LayoutEngine | null;

  constructor(engine: LayoutEngine | null) {
    this.engine = engine;
  }

  run(document: Document, assetHashes?: readonly string[]): EditAuditResult {
    const documentId = document.manifest.document_id.value;
    const revision = document.manifest.revision;
    // A result for an older revision must never replace a newer one.
    if (this.last && this.last.documentId === documentId && revision < this.last.revision) return this.last;

    const projectedRoots: string[] = [];
    const layout = this.engine ? this.layout(document, projectedRoots) : undefined;
    const options: QualityOptions = {
      ...(assetHashes ? { assetHashes: [...assetHashes] } : {}),
      ...(layout ? { layoutProjections: layout } : {}),
    };
    const context = contextKey(document, assetHashes);
    let full = !this.state || context !== this.context || this.last?.documentId !== documentId;
    if (!full) {
      const update = updateIncrementalAudit(this.state!, document, options);
      if (update.ok) {
        this.state = update.state;
        full = update.full_recompute;
      } else full = true;
    }
    if (full) this.state = createIncrementalAuditState(document, options);
    this.context = context;
    this.last = {
      documentId,
      revision,
      issues: this.state!.entries.map((entry) => entry.issue),
      layout,
      projectedRoots,
      full,
    };
    return this.last;
  }

  private layout(document: Document, projected: string[]): LayoutProjection[] {
    const shared = [
      document.tokens,
      document.components,
      document.manifest.breakpoints,
      document.manifest.artwork_theme,
    ];
    if (shared.some((item, index) => item !== this.shared[index])) this.pages.clear();
    this.shared = shared;
    const merged: Boxes[] = RESPONSIVE_PREVIEW_WIDTHS.map((width) => ({ width, boxes: [] }));
    for (const page of document.manifest.pages) {
      for (const root of this.layoutPage(document, page, projected)) {
        root.layout.forEach((view, index) => {
          const target = merged[index]!.boxes;
          for (const box of view.boxes) target.push(box);
        });
      }
    }
    return merged;
  }

  /** Lays out the root frames whose layers changed, together in one pass; the rest come from the cache. */
  private layoutPage(document: Document, page: Page, projected: string[]): RootLayout[] {
    const roots = layersByRoot(page);
    const cache = this.pages.get(page.id.value);
    const next = new Map<string, RootLayout>();
    const changed: string[] = [];
    for (const [rootId, nodes] of roots) {
      const known = cache?.get(rootId);
      if (known && known.nodes.length === nodes.length && nodes.every((node, index) => node === known.nodes[index])) {
        next.set(rootId, known);
      } else changed.push(rootId);
    }
    if (changed.length > 0) {
      const only = new Set(changed);
      let failed = false;
      const project = (roots_: Page): LayoutProjection[] =>
        projectLayoutBoxes(
          {
            projectShapes: (doc, width, height) => {
              try {
                return this.engine!.projectShapes(doc, width, height);
              } catch (error) {
                failed = true;
                throw error;
              }
            },
          },
          { ...document, manifest: { ...document.manifest, pages: [roots_] } },
        );
      const boxes = project({
        ...page,
        nodes: changed.flatMap((rootId) => roots.get(rootId)!),
        ordered_root_ids: page.ordered_root_ids.filter((id) => only.has(id.value)),
      });
      // A page the engine rejects is judged by authored geometry as a whole, as in a full audit.
      if (failed) {
        this.pages.delete(page.id.value);
        projected.push(...roots.keys());
        return [{ nodes: [], layout: project(page) as Boxes[] }];
      }
      const rootOf = new Map<string, string>();
      for (const rootId of changed) {
        next.set(rootId, {
          nodes: roots.get(rootId)!,
          layout: RESPONSIVE_PREVIEW_WIDTHS.map((width): Boxes => ({ width, boxes: [] })),
        });
        for (const node of roots.get(rootId)!) rootOf.set(node.id.value, rootId);
      }
      boxes.forEach((view, index) => {
        for (const box of view.boxes) {
          const rootId = rootOf.get(box.id);
          if (rootId !== undefined) next.get(rootId)!.layout[index]!.boxes.push(box);
        }
      });
      projected.push(...changed);
    }
    this.pages.set(page.id.value, next);
    return [...next.values()];
  }
}

/** A {@link LayoutProjection} that is still being filled. */
interface Boxes {
  width: number;
  boxes: Array<LayoutProjection["boxes"][number]>;
}

interface RootLayout {
  nodes: readonly Node[];
  layout: Boxes[];
}

/** The layers of each root frame's subtree, in page order. */
function layersByRoot(page: Page): Map<string, Node[]> {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const listed = new Set(page.ordered_root_ids.map((id) => id.value));
  const roots = new Map<string, Node[]>();
  for (const node of page.nodes) {
    let root = node;
    const seen = new Set<string>([node.id.value]);
    while (root.parent_id) {
      const parent = byId.get(root.parent_id.value);
      if (!parent || seen.has(parent.id.value)) break;
      seen.add(parent.id.value);
      root = parent;
    }
    // A layer outside every listed root is not painted, so the engine has no box for it either.
    if (!listed.has(root.id.value)) continue;
    const list = roots.get(root.id.value);
    if (list) list.push(node);
    else roots.set(root.id.value, [node]);
  }
  return roots;
}
