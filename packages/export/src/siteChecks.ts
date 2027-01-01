// Check before you publish (`check_site`, 0.5.3 part A). One function over the pages or screens a
// website export writes, returning findings with a rule id, a level, the layer and the page or screen,
// and named parts for the sentence. It asks the same functions the export asks — `expandInstances` and
// `planElements` for what a layer is written as, `spokenOf` and `holdsContent` for what a screen reader
// hears — and takes the existing quality rules as they are. Checks never block an export.
import {
  documentInUse,
  instanceSizeRel,
  withheldLayerIds,
  withoutPrivateLayers,
  type Document,
  type Node,
  type Page,
} from "@layouthero/core";
import {
  checkAssets,
  checkContrast,
  checkFonts,
  checkTargetSize,
  checkTextOverlapAndClip,
  makeEvidence,
  type LayoutProjection,
  type QualityIssue,
} from "@layouthero/quality";
import { buildFittedSiteLinks, pageOfScreen, placeOnlyAtSomeWidths, screensOf, type FittedScreen } from "./byWidth";
import { planElements, tagOf } from "./elements";
import { expandInstances } from "./expandInstances";
import { holdsContent } from "./html";
import { spokenName, spokenOf } from "./reading";
import { buildSiteLinks } from "./siteLinks";

export type SiteCheckLevel = "error" | "warning" | "note";

/** The quality rules that stand in the same list. Another rule of theirs is not listed before it is named here. */
const QUALITY_RULES = [
  "CONTRAST_LOW", "CONTRAST_MANUAL_REVIEW", "TARGET_TOO_SMALL", "MISSING_FONT", "MISSING_ASSET", "TEXT_CLIPPED", "TEXT_TOO_LONG",
] as const;

/** Every rule a finding can have: whoever lists findings has words for each of these. */
export const SITE_CHECK_RULES = [
  "IMAGE_MISSING_ALT", "CONTROL_MISSING_NAME", "LINK_NO_ADDRESS", "LINK_TARGET_MISSING", "LINK_TARGET_PRIVATE",
  "LINK_PLACE_ONE_WIDTH", "NESTED_CONTROL", "LIST_NOT_KEPT",
  "HEADING_MISSING_H1", "HEADING_MULTIPLE_H1", "HEADING_SKIPPED_LEVEL", "MULTIPLE_MAIN", "LANGUAGE_NOT_CHOSEN",
  ...QUALITY_RULES,
] as const;
export type SiteCheckRule = (typeof SITE_CHECK_RULES)[number];

export interface SiteFinding {
  /** The rule id, as the export and the quality rules name it. */
  rule: SiteCheckRule;
  level: SiteCheckLevel;
  pageId: string;
  pageName: string;
  /** The screen, when the target is a screen of a website for different widths. */
  screenName?: string;
  /**
   * The document layer to open: the instance itself for a layer inside a component.
   * Absent for findings about the page as a whole.
   */
  layerId?: string;
  /** The layer's name in words. Absent for a private or confidential layer: only its id is named. */
  layerName?: string;
  /** The name of the layer it lies in, to tell layers of one name apart. Absent for a private layer and at the top of a page. */
  parentName?: string;
  /** The expanded id of a layer inside a component, when `layerId` is its instance. */
  sourceId?: string;
  /** Named parts for the sentence; never the words of a private layer. */
  parts: Record<string, string | number>;
  /** The layer is private or confidential, or stands inside one. */
  private?: true;
}

export interface SiteCheckOptions {
  /** One page, by its name. */
  page?: string;
  /** One screen of a website for different widths, by its name. */
  screen?: string;
  /** Known asset hashes; without them the missing-asset rule is not run. */
  assetHashes?: string[];
  contrastMinRatio?: number;
  /**
   * The engine's boxes at the preview widths (`projectLayoutBoxes`). The file does not say where auto layout
   * puts a layer or how large it makes it, so without boxes those layers give no finding about cut text or size.
   */
  layoutProjections?: readonly LayoutProjection[];
}

interface Target {
  page: Page;
  screen?: FittedScreen;
  /** The document with this page, or this screen, only. */
  document: Document;
}

function targets(document: Document, options: SiteCheckOptions): Target[] {
  const used = documentInUse(document);
  if (options.page !== undefined && options.screen !== undefined) throw new Error("check one of a page or a screen, not both");
  if (options.screen !== undefined) {
    // Screens are those of the document without its private layers: the name of a private frame is said nowhere.
    const shown = withoutPrivateLayers(used).document;
    const found = shown.manifest.pages.flatMap((page) =>
      screensOf(shown, page)
        .filter((screen) => screen.name === options.screen || screen.name.toLowerCase() === options.screen!.toLowerCase())
        .map((screen) => ({ page: used.manifest.pages.find((item) => item.id.value === page.id.value)!, screen })),
    );
    if (found.length === 0) throw new Error(`unknown screen "${options.screen}"`);
    return found.map(({ page, screen }) => ({
      page,
      screen,
      document: { ...used, manifest: { ...used.manifest, pages: [pageOfScreen(page, screen, new Set())] } },
    }));
  }
  if (options.page !== undefined) {
    const page = used.manifest.pages.find((item) => item.name === options.page);
    if (!page) throw new Error(`unknown page "${options.page}"`);
    return [{ page, document: { ...used, manifest: { ...used.manifest, pages: [page] } } }];
  }
  return used.manifest.pages.map((page) => ({ page, document: { ...used, manifest: { ...used.manifest, pages: [page] } } }));
}

/** A picture: its own file, a file on the layer, or a fill that is an image (`accessibilityChoice`). */
const isPicture = (node: Node): boolean =>
  node.kind === "image" || !!node.asset_ref || (node.surface?.fills ?? []).some((fill) => fill.paint.kind === "image");

/** Whether a box holds words: its own, those of a layer inside, or those of the component it is a copy of. */
function holdsText(document: Document, id: string): boolean {
  const layers = new Map(document.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node]));
  const within = (node: Node | undefined, byId: ReadonlyMap<string, Node>): boolean => {
    if (!node?.visible) return false;
    if (node.text) return true;
    if (node.component_ref) {
      const template = document.components.find((item) => item.id.value === node.component_ref!.value);
      const inside = new Map(template?.nodes.map((item) => [item.id.value, item]));
      return within(inside.get(template?.root_node_id.value ?? ""), inside);
    }
    return node.children.some((child) => within(byId.get(child.value), byId));
  };
  return within(layers.get(id), layers);
}

/** Words a screen reader meets in the layer: its own text, or a named picture or drawing inside. */
function hasWords(node: Node, byId: ReadonlyMap<string, Node>): boolean {
  if (node.text && "characters" in node.text && String(node.text.characters).trim()) return true;
  if (spokenName(node) !== undefined) return true;
  if (node.icon?.label !== undefined && !node.accessibility?.decorative) return true;
  for (const child of node.children) {
    const layer = byId.get(child.value);
    if (layer?.visible && hasWords(layer, byId)) return true;
  }
  return false;
}

/** Whether the export writes this layer as a picture with no name for a screen reader. */
function pictureWithoutName(node: Node, planned: Document): boolean {
  if (node.text) return false;
  const tag = tagOf(node);
  const role = node.element?.role;
  const spoken = spokenOf(node, { tag, role, content: () => holdsContent(node, planned) }, []);
  if (spoken.hidden) return false;
  if (isPicture(node) && !holdsContent(node, planned)) {
    return !(spoken.role === "img" && spoken.label !== undefined);
  }
  // A drawing that speaks itself (`voice` in html.ts): its own words or the icon's label name it.
  if (node.icon && tag === "div" && role === undefined && !holdsContent(node, planned)) {
    if (node.accessibility?.decorative) return false;
    return spokenName(node) === undefined && node.icon.label === undefined;
  }
  return false;
}

function structuralFindings(target: Target, site: Document): SiteFinding[] {
  const expanded = expandInstances(target.document);
  const planned = planElements(expanded.document, expanded.templateLayers);
  const page = planned.document.manifest.pages[0]!;
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const original = new Map(target.document.manifest.pages.flatMap((item) => item.nodes).map((node) => [node.id.value, node]));

  const findings: SiteFinding[] = [];
  const push = (rule: SiteCheckRule, level: SiteCheckLevel, node: Node | undefined, parts: SiteFinding["parts"] = {}): void => {
    if (!node) {
      findings.push({ rule, level, pageId: target.page.id.value, pageName: target.page.name, ...(target.screen ? { screenName: target.screen.name } : {}), parts });
      return;
    }
    const expandedId = node.id.value;
    const layerId = expanded.templateLayers.get(expandedId)?.value ?? expandedId;
    const isPrivate = expanded.privateLayers.has(expandedId) || expanded.privateLayers.has(layerId);
    findings.push({
      rule, level,
      pageId: target.page.id.value, pageName: target.page.name,
      ...(target.screen ? { screenName: target.screen.name } : {}),
      layerId,
      ...(layerId !== expandedId ? { sourceId: expandedId } : {}),
      ...(!isPrivate ? { layerName: original.get(layerId)?.name ?? node.name } : {}),
      parts,
      ...(isPrivate ? { private: true as const } : {}),
    });
  };

  // What planElements downgraded because the export cannot write it: a list that could not stay a
  // list, and a control inside a control that a record asks for. Its node id is already the
  // instance for a layer inside a component, as the export reports it. The private set is built once:
  // a private expanded layer makes its instance private, for every diagnostic below.
  const privateIds = new Set<string>(expanded.privateLayers);
  for (const [expandedId, instanceId] of expanded.templateLayers) {
    if (expanded.privateLayers.has(expandedId)) privateIds.add(instanceId.value);
  }
  const privateId = (id: string): boolean => privateIds.has(id);
  for (const diagnostic of planned.diagnostics) {
    const rule = diagnostic.ruleId === "ELEMENT_LIST_NOT_KEPT" ? "LIST_NOT_KEPT" : diagnostic.ruleId === "ELEMENT_NESTED_CONTROL" ? "NESTED_CONTROL" : null;
    if (!rule || !diagnostic.nodeId) continue;
    const id = diagnostic.nodeId.value;
    const node = original.get(id) ?? byId.get(id);
    if (!node) continue;
    // Hidden layers give no finding, as in the walk below.
    let shown = true;
    for (let at: Node | undefined = node; at; at = at.parent_id ? original.get(at.parent_id.value) : undefined) {
      if (!at.visible) { shown = false; break; }
    }
    if (!shown) continue;
    const isPrivate = privateId(id);
    findings.push({
      rule, level: "warning",
      pageId: target.page.id.value, pageName: target.page.name,
      ...(target.screen ? { screenName: target.screen.name } : {}),
      layerId: id,
      ...(!isPrivate ? { layerName: node.name } : {}),
      parts: {},
      ...(isPrivate ? { private: true as const } : {}),
    });
  }


  const hasSiteLink = site.manifest.pages.some((page) => page.nodes.some((node) => node.link?.to !== undefined || node.text?.runs?.some((run) => run.link !== undefined)));
  // A screen is checked as the website for different widths writes it: a layer beside the screens is in no file.
  const siteLinks = !hasSiteLink ? undefined : target.screen ? buildFittedSiteLinks(documentInUse(site), "") : buildSiteLinks(site);
  const pageId = target.page.id.value;
  const checkTarget = (node: Node, to: string | undefined): void => {
    if (to === undefined || to.trim() === "") {
      push("LINK_NO_ADDRESS", "warning", node, {});
      return;
    }
    if (!siteLinks) {
      push("LINK_TARGET_MISSING", "warning", node, {});
      return;
    }
    const result = siteLinks.resolve(to, pageId);
    if (result.ok) {
      // A place that lives on one width of a screen: the website for different widths opens that screen at its top
      // at the other widths. The finding names the layer that holds the link, never a private target.
      if (result.kind === "node" && result.nodeId !== undefined && placeOnlyAtSomeWidths(site, result.nodeId)) {
        push("LINK_PLACE_ONE_WIDTH", "warning", node, {});
      }
      return;
    }
    if (result.reason === "invalid") {
      push("LINK_NO_ADDRESS", "warning", node, {});
      return;
    }
    if (result.reason === "node-private" || result.privateTarget) {
      // The private target is never named, by id, name, slug or anchor.
      push("LINK_TARGET_PRIVATE", "warning", node, {});
      return;
    }
    push("LINK_TARGET_MISSING", "warning", node, {});
  };
  /** A layer written as a link holds its address itself: the export writes the words inside it without theirs. */
  const checkLayerAddress = (node: Node): void => {
    if (node.link?.to !== undefined) checkTarget(node, node.link.to);
    else push("LINK_NO_ADDRESS", "warning", node, {});
  };

  const headings: { node: Node; level: number }[] = [];
  let mains = 0;
  const visit = (id: string, controlAncestor: Node | null): void => {
    const node = byId.get(id);
    if (!node?.visible) return;
    const tag = tagOf(node);
    if (pictureWithoutName(node, planned.document)) push("IMAGE_MISSING_ALT", "error", node, { tag });
    if (tag === "button" || tag === "a") {
      if (controlAncestor) push("NESTED_CONTROL", "warning", node);
      const spoken = spokenOf(node, { tag, role: node.element?.role, content: () => holdsContent(node, planned.document) }, []);
      if (spoken.label === undefined && !hasWords(node, byId)) push("CONTROL_MISSING_NAME", "error", node, { tag });
      if (tag === "a") checkLayerAddress(node);
    }
    const heading = /^h([1-6])$/.exec(tag);
    if (heading) headings.push({ node, level: Number(heading[1]) });
    if (tag === "main") {
      mains += 1;
      if (mains > 1) push("MULTIPLE_MAIN", "warning", node, { count: mains });
    }
    if (node.link?.to !== undefined && tag !== "a") checkTarget(node, node.link.to);
    // Inside a link or a button the export writes no word link; one that leads nowhere is broken all the same.
    const dropped = tag === "a" || tag === "button" || controlAncestor !== null;
    for (const run of node.text?.runs ?? []) {
      if (run.link !== undefined && (!dropped || siteLinks?.resolve(run.link, pageId).ok !== true)) checkTarget(node, run.link);
    }
    for (const child of node.children) visit(child.value, tag === "button" || tag === "a" || node.link?.to !== undefined ? node : controlAncestor);
  };
  for (const root of page.ordered_root_ids) visit(root.value, null);

  if (!headings.some((heading) => heading.level === 1)) push("HEADING_MISSING_H1", "warning", undefined);
  for (const heading of headings) {
    if (heading.level === 1 && headings.filter((item) => item.level === 1).indexOf(heading) > 0) {
      push("HEADING_MULTIPLE_H1", "warning", heading.node, { count: headings.filter((item) => item.level === 1).length });
    }
  }
  let previous: number | undefined;
  for (const heading of headings) {
    if (previous !== undefined && heading.level > previous + 1) {
      push("HEADING_SKIPPED_LEVEL", "warning", heading.node, { from: previous, to: heading.level });
    }
    previous = heading.level;
  }
  return findings;
}

/**
 * Which layers have their size and place written in the file as they are drawn: fixed on both axes, and for the
 * place, in frames without auto layout that are fixed themselves.
 */
function drawnAsWritten(document: Document) {
  const byId = new Map(document.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node]));
  const roots = new Map(document.components.map((item) => [item.id.value, item.nodes.find((node) => node.id.value === item.root_node_id.value)]));
  const size = (id: string): boolean => {
    const node = byId.get(id);
    if (!node || node.size_mode[0] !== "fixed" || node.size_mode[1] !== "fixed") return false;
    const root = node.component_ref ? roots.get(node.component_ref.value) : undefined;
    return !(root ? instanceSizeRel(root, node) : node.size_rel);
  };
  const place = (id: string): boolean => {
    const node = byId.get(id);
    const parent = node?.parent_id ? byId.get(node.parent_id.value) : undefined;
    return !!node && (!parent || (parent.layout.kind === "none" && size(parent.id.value)));
  };
  return { size, place };
}

function qualityFindings(target: Target, options: SiteCheckOptions): SiteFinding[] {
  const evidence = makeEvidence({ revision: target.document.manifest.revision, document: target.document });
  const projections = options.layoutProjections;
  const measured = new Set(projections?.flatMap((view) => view.boxes.map((box) => box.id)));
  const written = drawnAsWritten(target.document);
  const known = (issue: QualityIssue, as: "size" | "place"): boolean => {
    const id = issue.nodeId?.value ?? "";
    return measured.has(id) || written[as](id);
  };
  const issues: QualityIssue[] = [
    ...checkContrast(target.document, { contrastMinRatio: options.contrastMinRatio ?? 4.5, maxContrastFailures: 0 }, evidence),
    ...checkTargetSize(target.document, evidence, undefined, projections).filter((issue) => known(issue, "size")),
    ...checkFonts(target.document, evidence),
    ...(options.assetHashes !== undefined ? checkAssets(target.document, { assetHashes: options.assetHashes }, evidence) : []),
    // The rule also names a box that leaves its frame; in this list it says that words are cut, so only words count.
    ...checkTextOverlapAndClip(target.document, evidence, undefined, projections).filter(
      (issue) => issue.ruleId === "TEXT_TOO_LONG" || (issue.ruleId === "TEXT_CLIPPED" && known(issue, "place") && holdsText(target.document, issue.nodeId?.value ?? "")),
    ),
  ];
  const names = new Map(target.document.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node.name]));
  const withheld = new Set(withheldLayerIds(target.document, { includeHidden: true }));
  return issues.flatMap((issue): SiteFinding[] => {
    const layerId = issue.nodeId?.value ?? issue.nodeIds?.[0]?.value;
    const rule = QUALITY_RULES.find((listed) => listed === issue.ruleId);
    if (!layerId || !rule) return [];
    const parts: SiteFinding["parts"] = {};
    if (issue.contrast) {
      parts.ratio = Math.round(issue.contrast.ratio * 100) / 100;
      parts.threshold = issue.contrast.threshold;
    }
    if (issue.clippedEdges?.length) parts.edges = issue.clippedEdges.map((edge) => `${edge.edge} edge by ${edge.by} px`).join(", ");
    if (issue.manualReview) parts.reason = issue.manualReview.reason;
    const isPrivate = withheld.has(layerId);
    return [{
      rule,
      level: issue.severity === "info" ? "note" : issue.severity,
      pageId: target.page.id.value, pageName: target.page.name,
      ...(target.screen ? { screenName: target.screen.name } : {}),
      layerId,
      ...(!isPrivate ? { layerName: names.get(layerId) ?? layerId } : {}),
      parts,
      ...(isPrivate ? { private: true as const } : {}),
    }];
  });
}

/**
 * The checks for the pages or screens the export writes. Existing quality rules come in the same list
 * with their own levels. Hidden layers give no finding; a private layer is named by id and rule only.
 */
export function checkSite(document: Document, options: SiteCheckOptions = {}): SiteFinding[] {
  const findings: SiteFinding[] = [];
  const languagePages = new Set<string>();
  for (const target of targets(document, options)) {
    const layers = new Map(target.document.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node]));
    for (const finding of [...structuralFindings(target, document), ...qualityFindings(target, options)]) {
      // Whatever lies in a private layer is private too, so the layer around a named one may be named.
      const parent = layers.get(layers.get(finding.layerId ?? "")?.parent_id?.value ?? "");
      findings.push(finding.layerName !== undefined && parent ? { ...finding, parentName: parent.name } : finding);
    }
    if (!languagePages.has(target.page.id.value)) {
      languagePages.add(target.page.id.value);
      if (target.page.language === undefined && target.document.manifest.language === undefined) {
        findings.push({
          rule: "LANGUAGE_NOT_CHOSEN", level: "note",
          pageId: target.page.id.value, pageName: target.page.name,
          ...(target.screen ? { screenName: target.screen.name } : {}),
          parts: {},
        });
      }
    }
  }
  return findings;
}

/** A short hash of what a finding says, so that a dismissal counts only while the finding is still the same. */
export function siteFindingFingerprint(finding: SiteFinding): string {
  const text = JSON.stringify([finding.rule, finding.pageId, finding.layerId ?? "", finding.parts]);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

/**
 * The findings to list and those a person dismissed, as the card, the command line and MCP all count them. The stored
 * review begins with the fingerprint of the finding; the reason follows it.
 */
export function splitDismissed(document: Document, findings: readonly SiteFinding[]): { listed: SiteFinding[]; dismissed: SiteFinding[] } {
  const listed: SiteFinding[] = [];
  const dismissed: SiteFinding[] = [];
  for (const finding of findings) {
    const prefix = `${siteFindingFingerprint(finding)}|`;
    const covered = (document.quality_reviews ?? []).some(
      (review) => review.rule === finding.rule && review.node_id.value === finding.layerId && review.fingerprint.startsWith(prefix),
    );
    (covered ? dismissed : listed).push(finding);
  }
  return { listed, dismissed };
}
