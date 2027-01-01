// HTML/CSS semantic export — M4-02.
// Converts LayoutHero Document to semantic HTML + CSS with tokens, layout, and diagnostics.
import {
  askedTag,
  onlyPrivateLetters,
  drawingBoxOf,
  iconOf,
  sampleGradient,
  clipsContent,
  effectiveArtworkTheme,
  modeChoice,
  modesAt,
  type ModeChoice,
  imagePaints,
  fileNamePart,
  layerOpacity,
  resolveNodeCorners,
  resolveNodeLayout,
  itemTokenUses,
  resolveNodePaint,
  resolveNodeTypography,
  paragraphCount,
  resolveToken,
  textAlignOf,
  textJustified,
  type TypedTokenValue,
  textLineLimitOf,
  textListSpacingOf,
  textParagraphSpacingOf,
  textTrimOf,
  textWrapOf,
  textVerticalAlignOf,
  listItemsOf,
  boundTokenId,
  percentOfHugSentence,
  percentsOfHug,
  type TextTrimBox,
  type Document,
  type Node,
  type Id,
  type Page,
  type Paint,
  nodeForRange,
} from "@layouthero/core";
import type {
  CutPlace,
  ExportOptions,
  ExportResult,
  ExportDiagnostic,
  ExportContext,
  ExportProvenance,
  PageHeadMeta,
} from "./types";
import { isSupportedKind } from "./types";
import { needsOwnBox, type ExtraRule } from "./strokeBox";
import { imageFillUrl, shadowCss, surfaceToCss } from "./surface";
import { iconNoticeFiles } from "./iconNotice";
import { drawingFrame, isNetworkNode, networkMask, networkSvg } from "./networkSvg";
import { planElements, tagOf } from "./elements";
import { spokenName, spokenOf, type Spoken } from "./reading";
import { inStoredIds } from "./expandInstances";
import { expandForExport, type ExportExpansion } from "./widthCopies";
import { framesCutAtTheirEdge, roomBefore, fromPageOrigin, lookFromPageOrigin, onPage, pageOrigin } from "./pageOrigin";
import {
  absoluteItemCss,
  anchoredItemCss,
  containerCss,
  flowItemCss,
  hasGridCells,
  isAnchoredChild,
  isExportableLayout,
  isFlowChild,
  keepsSpace,
  asksMainFrame,
} from "./layoutCss";
import { withStrokeRoom } from "./strokeRoomCss";
import { editorDifferences } from "./editorDifferences";
import { fontFaceCss } from "./fontFaces";
import { blockClasses, blockSpacing, breakPieces, listTree, prettyNode, followsText, RIGHT_TO_LEFT, splitParagraphs, textReach, textWrappers, webkitRagged, type ItemBlock, type ListBlock, type ParagraphBlock } from "./textBlocks";
import { layerTrim, textCharacters, textCss, textFont } from "./textCss";
import { hasRangeTextSize, scriptVariables, linkGroups, textParts, type LinkGroup, type TextPart } from "./runCss";
import { newTabNote, buildSiteLinks, type SiteLinks } from "./siteLinks";
import { EMOJI_STYLE, emojiExported, emojiPieces, wholeEmojiParts } from "./emojiCss";
import { CJK_STYLE, cjkLanguageOfNode, withCjkFamily } from "./cjkCss";
import { mediaQuery, responsiveCss, type PartsOf, type ResponsiveCss } from "./responsive";
import { COLLAPSED, landsAtTop } from "./hiddenTargets";
import { exportPages, pageClass, uniqueDiagnostics } from "./pages";
import { documentSetsSiteSearch, EMPTY_PREPARED_SITE, pageHead, REACT_SITE_NO_HEAD_MESSAGE, siteDocumentFiles, siteNote, unpreparedSiteNotes } from "./siteSharing";
import { expandWithLooks, statePlan, withLookNodes, type ExportControl, type StatePlan } from "./controlStates";
import { rulesCss, type RuleWords, type StateRule } from "./stateRules";
import { looksOf, withAdded, type Looks } from "./looks";
import {
  appearanceReports,
  CSS_TEXT_CASE,
  cssString,
  variableName,
  variableReports,
  withAppearanceVariables,
  withCaseAsCss,
  withVariables,
  writtenAsBefore,
} from "./variableCss";
import { modeAttributes, modeAxes, modeRules, saidModes } from "./modeCss";

const CSS_UNIT = "px";

/** CSS declarations need kebab-case property names; React style objects keep camelCase. */
function toCssProperty(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

export function escapeCssIdent(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "-");
}

function paintToCss(paint: Paint): string | null {
  if (paint.kind !== "solid") return null;
  const { r, g, b, a } = paint;
  // Paint alpha is 0–255; anything below 255 is translucent.
  if (a < 255) return `rgba(${r},${g},${b},${Number((a / 255).toFixed(4))})`;
  return `rgb(${r},${g},${b})`;
}

/**
 * Whether the width of a text can change on the exported page: a width that is not fixed, a per-width
 * value, a variable, a stretch, a parent that fills or shrinks, a grid that justifies its cells, or a
 * wrapping mode that breaks the lines another way. At a width that cannot change, what the engine cut
 * at the size the text has still holds.
 */
/** Answers of `widthCanChange` by document and layer id, so a page of limited texts walks its layers once. */
const widthCanChangeCache = new WeakMap<Document, Map<string, boolean>>();

function widthCanChange(document: Document, node: Node): boolean {
  let cache = widthCanChangeCache.get(document);
  if (!cache) widthCanChangeCache.set(document, (cache = new Map()));
  const known = cache.get(node.id.value);
  if (known !== undefined) return known;
  const result = computeWidthCanChange(document, node);
  cache.set(node.id.value, result);
  return result;
}

function computeWidthCanChange(document: Document, node: Node): boolean {
  if (node.size_mode[0] !== "fixed") return true;
  if ((node.width_overrides?.length ?? 0) > 0) return true;
  if (node.token_bindings?.width) return true;
  if (node.placement?.x.kind === "stretch") return true;
  if (node.text && textWrapOf(node.text) !== undefined) return true;
  const byId = nodesById(document);
  let current = node;
  let parent = node.parent_id ? byId.get(node.parent_id.value) : undefined;
  while (parent) {
    if (parent.size_mode[0] !== "fixed" || (parent.width_overrides?.length ?? 0) > 0 || parent.token_bindings?.width) return true;
    if (isFlowChild(current, parent) && parent.layout.kind === "grid" && parent.layout.align === "justify") return true;
    current = parent;
    parent = parent.parent_id ? byId.get(parent.parent_id.value) : undefined;
  }
  return false;
}

/**
 * Whether a limited text is written with a clamp. The engine says whether it cut the text at the size it
 * has (`ExportOptions.cutTexts`); a text the engine did not cut, whose width cannot change, is written
 * without one, so no browser writes a sign for nothing. Without that knowledge every limited text is clamped.
 */
function isClamped(node: Node, document: Document, cutTexts?: ExportOptions["cutTexts"]): boolean {
  if (!node.text || textLineLimitOf(node.text) === undefined) return false;
  return !(cutTexts?.[node.id.value] === false && !widthCanChange(document, node));
}

/**
 * The windows in which the engine cuts the text (`cut`), or leaves nothing out of it, as a media query; "" for every
 * window and null for none. Only a page whose frame fills the window changes with it. Between two windows the engine
 * was asked about, with another answer in each, nothing is known, and the browser's own way of cutting stays.
 */
function windowsWhere(node: Node, document: Document, context: ExportContext, cut: boolean): string | null {
  const media = cutRuns(node, document, context).filter((run) => run.cut === cut).map((run) => run.media);
  return media.length === 0 ? null : media.includes("") ? "" : media.join(", ");
}

/** Neighbouring windows in which the engine draws the text alike, as a media query ("": every window), and how it is there. */
interface CutRun {
  media: string;
  cut: boolean;
  place?: CutPlace;
}

/** See `windowsWhere`. Runs that differ only in the place are apart with `places`. */
function cutRuns(node: Node, document: Document, context: ExportContext, places = false): CutRun[] {
  const drawn = context.options.cutTexts?.[node.id.value];
  if (drawn === undefined) return [];
  const here = context.options.cutPlaces?.[node.id.value];
  const everywhere: CutRun[] = [{ media: "", cut: drawn, ...(here ? { place: here } : {}) }];
  const page = document.manifest.pages.find((item) => item.nodes.some((other) => other.id.value === node.id.value));
  let probes = context.options.cutWindows?.[node.id.value];
  if (!page || !probes) return everywhere;
  const byId = nodesById(document);
  let root = node;
  while (root.parent_id && byId.has(root.parent_id.value)) root = byId.get(root.parent_id.value)!;
  if (root.size_mode[0] !== "fill") return everywhere;
  if (!context.fitsWindow) {
    // This page is never wider than its design.
    const width = exportedPageSize(page).width + roomBefore(page).left;
    probes = [...probes.filter(([window]) => window < width), here ? [width, drawn, here] : [width, drawn]];
  }
  const runs: CutRun[] = [];
  for (let first = 0; first < probes.length; first += 1) {
    const [, cut, place] = probes[first]!;
    const alike = (at: number) =>
      probes![at]![1] === cut && (!places || !cut || (Math.abs((probes![at]![2]?.height ?? 0) - (place?.height ?? 0)) < 0.5 && probes![at]![2]?.ends === place?.ends));
    let last = first;
    while (last + 1 < probes.length && alike(last + 1)) last += 1;
    const media = [first > 0 ? `(min-width: ${probes[first]![0]}px)` : "", last < probes.length - 1 ? `(max-width: ${probes[last]![0]}px)` : ""].filter(Boolean).join(" and ");
    runs.push({ media, cut, ...(place ? { place } : {}) });
    first = last;
  }
  return runs;
}

/** What only WebKit supports, and what neither WebKit nor Firefox does. */
const WEBKIT = "(font: -apple-system-body)";
const CHROMIUM = "(not (font: -apple-system-body)) and (not (-moz-appearance: none))";

/** Rules inside `@supports`, and inside a media query when there is one. */
const supportsRule = (condition: string, media: string, rules: readonly string[]): string =>
  [`@supports ${condition} {`, ...(media ? [`  @media ${media} {`, ...rules.map((rule) => `    ${rule}`), "  }"] : rules.map((rule) => `  ${rule}`)), "}"].join("\n");

/**
 * Chromium aligns a centred or right-aligned last line as if it had no sign, so the sign of a cut text stands past
 * the box. Two floats shorten the last line alone: one without width, as high as the lines before it, and below it
 * one as wide as the sign. Chromium aligns the line in what is left, and the sign ends at the edge. Only a text the
 * engine cut takes them: in one with fewer lines than its limit they would make the box higher. Blocks of paragraphs
 * and lists keep the room of the clamp itself. Undefined: the text needs none.
 */
function chromiumSignRule(node: Node, document: Document, context: ExportContext): string | undefined {
  const limit = node.text ? textLineLimitOf(node.text) : undefined;
  if (!node.text || limit === undefined || blockSpacing(node) !== undefined || !isClamped(node, document, context.options.cutTexts)) return undefined;
  const align = textAlignOf(node.text);
  const side = endSide(node);
  if (!side || (align !== "center" && align !== side) || textJustified(node.text)) return undefined;
  const windows = windowsWhere(node, document, context, true);
  if (windows === null) return undefined;
  const name = cssClassName(node);
  return supportsRule(CHROMIUM, windows, [
    `.${name}__e { float: ${side}; width: 0; height: calc(${limit - 1} * 1lh); }`,
    `.${name}__s { float: ${side}; clear: ${side}; visibility: hidden; }`,
    // The sign is no letter of the text: it is not copied, found or read out.
    `.${name}__s::before { content: "\u2026"; }`,
  ]);
}

/** The side the lines of a text end at; undefined: its paragraphs run in both directions. */
function endSide(node: Node): "left" | "right" | undefined {
  if (!followsText(node)) return node.surface?.text_composition?.direction === "rtl" ? "left" : "right";
  const first = node.text!.characters.split("\n").flatMap((paragraph) => paragraph.match(/\p{L}/u) ?? []);
  const left = first.filter((letter) => RIGHT_TO_LEFT.test(letter)).length;
  return left === 0 ? "right" : left === first.length ? "left" : undefined;
}

/**
 * What the browsers are told about a text in blocks (paragraphs, lists) or with justified lines. In a block WebKit writes
 * the sign after the last word also where it does not fit, and Chromium aligns a centred or right-aligned line as if it had
 * none, so the sign stands past the box; and WebKit draws letters over the sign of a justified line. Two floats shorten the
 * last line alone, as in a text without blocks above. In blocks the second one only keeps the room of the sign. A
 * justified line that is cut in WebKit takes no clamp: the box is as high as its lines, and the float is the sign, at the edge,
 * where the shortened line ends. Undefined: the text needs none, or the engine was not asked.
 */
function cutLineRules(node: Node, document: Document, context: ExportContext): string[] | undefined {
  const limit = node.text ? textLineLimitOf(node.text) : undefined;
  if (!node.text || limit === undefined || !isClamped(node, document, context.options.cutTexts)) return undefined;
  const blocks = blockSpacing(node) !== undefined;
  // A painted sign would take the paint of a box of its own.
  const justified = textJustified(node.text) && !paintedLetters(node);
  if (!blocks && !justified) return undefined;
  const side = endSide(node);
  if (!side) return undefined;
  const runs = cutRuns(node, document, context, true);
  if (!runs.some((run) => run.cut && run.place)) return undefined;
  const name = cssClassName(node);
  const align = textAlignOf(node.text);
  const aligned = blocks && !textJustified(node.text) && (align === "center" || align === side);
  // Between two windows a paragraph may end in the last line, or not: only a text of one paragraph is sure.
  const sure = (runs.length === 1 && runs[0]!.media === "") || paragraphCount(node.text.characters) === 1;
  const spaced = (textParagraphSpacingOf(node.text) ?? 0) > 0 || (textListSpacingOf(node.text) ?? 0) > 0;
  const rules = [`.${name}__b { display: contents; }`, `.${name}__e, .${name}__s { display: none; }`];
  const floats = (down: string, sign: string) => [
    `.${name}__b { display: block; }`,
    `.${name}__e { display: block; float: ${side}; width: 0; height: calc(${down}); }`,
    `.${name}__s { display: block; float: ${side}; clear: ${side}; ${sign} }`,
    `.${name}__s::before { content: "\u2026"; }`,
  ];
  for (const { media, cut, place } of runs) {
    if (cut && place) {
      const own = justified && sure && !place.ends;
      const whole = justified && sure && place.ends;
      // The space between the paragraphs above the last line.
      const space = spaced ? `max(0px, ${Number(place.height.toFixed(2))}px - ${limit} * 1lh) + ` : "";
      // WebKit places every line at a whole pixel, so its lines are as high as the whole pixels of their height.
      const line = "round(down, 1lh, 1px)";
      if (own || whole || blocks)
        rules.push(
          supportsRule(WEBKIT, media, [
            ...(own ? [`.${name}__c { display: block !important; -webkit-line-clamp: none !important; max-height: calc(${space}${limit} * ${line}); text-align: inherit; }`] : []),
            ...(whole ? [`.${name}__c { text-align: inherit; }`] : []),
            // A pixel lower than the line above ends, or that line is shortened too.
            ...(own ? floats(`${space}${limit - 1} * ${line} + 1px`, "position: relative; top: -1px;") : floats(`${space}${limit - 1} * ${line} + 0.25lh`, "visibility: hidden;")),
          ]),
        );
      if (aligned) rules.push(supportsRule(CHROMIUM, media, floats(`${space}${limit - 0.75} * 1lh`, "visibility: hidden;")));
    } else if (!cut && justified) {
      rules.push(supportsRule(WEBKIT, media, [`.${name}__c { display: block !important; -webkit-line-clamp: none !important; text-align: inherit; }`]));
    }
  }
  return rules;
}

/** node.surface as CSS plus its loss diagnostics, and the not-embedded warning for image fills. */
function surfaceStyle(node: Node, rasters?: ExportOptions["rasterFills"], reach?: { x: number; y: number }, animated?: ReadonlySet<string>) {
  const result = surfaceToCss(node, rasters, reach, animated);
  const diagnostics = [...result.diagnostics];
  const style = { ...result.style };
  if (node.kind === "ellipse") style.borderRadius = "50%";
  for (const ref of new Set(result.assetRefs)) {
    diagnostics.push({
      ruleId: "ASSET_NOT_EMBEDDED",
      severity: "warning",
      nodeId: node.id,
      message: `Asset ${ref} is referenced but not embedded in this export.`,
      suggestion: "Use provenance entry to copy or link the asset in the target project.",
    });
  }
  return { style, diagnostics, rules: result.rules ?? [], filter: result.filter };
}

/** Fills are drawn on the letters of this text. */
const paintedLetters = (node: Node): boolean => node.surface?.on_content === true && node.surface.fills?.some((fill) => fill.visible && fill.opacity > 0) === true;

/**
 * Firefox draws the ellipsis of a cut line with the fill of its block, not with a background cut to the letters,
 * and painted letters have a transparent fill. Its blocks take one color of the paint there, and the letters
 * stand in spans that keep the fill clear. Undefined: the text is not painted or has no limit.
 */
function signRule(node: Node, name: string, clamped = true): string | undefined {
  if (!clamped || !node.text || textLineLimitOf(node.text) === undefined || !paintedLetters(node)) return undefined;
  const fill = node.surface!.fills!.filter((item) => item.visible && item.opacity > 0).at(-1)!;
  // Where the sign mostly stands: at the end of the lowest line.
  const color =
    fill.paint.kind === "solid"
      ? fill.paint.color
      : fill.paint.kind === "gradient"
        ? sampleGradient(fill.paint.gradient, 0.9, 1 - 0.5 / textLineLimitOf(node.text)!)
        : node.paint.kind === "solid"
          ? node.paint
          : { r: 0, g: 0, b: 0, a: 255 };
  return [
    "@supports (-moz-appearance: none) {",
    "  @media (forced-colors: none) {",
    `    .${name}__c, .${name}__c p, .${name}__c li, .${name}__c h1, .${name}__c h2, .${name}__c h3 {`,
    `      -webkit-text-fill-color: rgb(${Math.round(color.r)}, ${Math.round(color.g)}, ${Math.round(color.b)});`,
    "    }",
    `    .${name}__f, .${name}__c li::before {`,
    "      -webkit-text-fill-color: transparent;",
    "    }",
    "  }",
    "}",
  ].join("\n");
}

/**
 * WebKit ends the last block of a clamped text with a sign also when nothing is left out. Where the width can change
 * the clamp stays, so where nothing is cut the blocks take a clear fill, which is the one the sign takes, and the letters and
 * the markers keep theirs. Undefined: the text is not in blocks, was cut, is painted, or has no clamp.
 */
function webkitSignRule(node: Node, document: Document, context: ExportContext): string | undefined {
  if (!isClamped(node, document, context.options.cutTexts) || blockSpacing(node) === undefined || paintedLetters(node)) return undefined;
  const windows = windowsWhere(node, document, context, false);
  if (windows === null) return undefined;
  const name = cssClassName(node);
  return supportsRule(WEBKIT, windows, [
    `.${name}__c, .${name}__c p, .${name}__c li, .${name}__c h1, .${name}__c h2, .${name}__c h3 { -webkit-text-fill-color: transparent; }`,
    `.${name}__f, .${name}__f *, .${name}__c li::before { -webkit-text-fill-color: currentColor; }`,
  ]);
}

/** Px the painted letters of a text stand out of its box; undefined: none do, or nothing is painted. */
function letterReach(node: Node, document: Document, metrics: ExportOptions["fontMetrics"], clamped = true): { x: number; y: number } | undefined {
  if (node.kind !== "text" || !paintedLetters(node)) return undefined;
  const typography = resolveNodeTypography(document, node, effectiveArtworkTheme(document));
  const font = textFont(node, typography, document.fonts);
  return font ? textReach(node, layerTrim(node, typography, document.fonts, metrics), font.size, clamped) : undefined;
}

/**
 * The elements around the text of a layer, outermost first. Painted letters that stand out of the box take one
 * more around the others, as large as they reach, which holds the fills.
 */
function wrappersOf(node: Node, document: Document, context: ExportContext, trim: TextTrimBox | undefined): { name: string; style: Record<string, string> }[] {
  const clamped = isClamped(node, document, context.options.cutTexts);
  const wrappers = textWrappers(node, trim, clamped);
  const reach = letterReach(node, document, context.options.fontMetrics, clamped);
  const box = reach && surfaceToCss(node, context.options.rasterFills, reach).paintBox;
  if (!box) return wrappers;
  const lays: Record<string, string> = isColumn(node) ? { display: "flex", flexDirection: "column" } : { display: "block" };
  return [{ name: "p", style: { ...lays, ...box, unicodeBidi: "inherit" } }, ...wrappers];
}

/** A rule beside the one of a layer, as text. */
function extraRuleText(node: Node, rule: ExtraRule): string {
  const selector = rule.suffixes.map((suffix) => `.lh-id-${escapeCssIdent(node.id.value)}${suffix}`).join(", ");
  const text = [`${selector} {`, ...Object.entries(rule.style).map(([key, value]) => `  ${toCssProperty(key)}: ${value};`), "}"].join("\n");
  return rule.media ? [`@media ${rule.media} {`, text, "}"].join("\n") : text;
}

const nodeIndexes = new WeakMap<Document, Map<string, Node>>();

/**
 * Every layer of the document by its id, made once for one document. The exporters hand on
 * documents of their own and do not change one after its layers were written.
 */
function nodesById(document: Document): ReadonlyMap<string, Node> {
  let found = nodeIndexes.get(document);
  if (!found) {
    found = new Map(document.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node]));
    nodeIndexes.set(document, found);
  }
  return found;
}

/** The main frame a layer stands in; the layer itself when it has no parent. */
function mainFrameOf(document: Document, node: Node): Node {
  let frame = node;
  for (let left = nodesById(document).size; frame.parent_id && left > 0; left -= 1) {
    const parent = nodesById(document).get(frame.parent_id.value);
    if (!parent) break;
    frame = parent;
  }
  return frame;
}

const containerFacts = new WeakMap<Document, { roots: ReadonlySet<string>; used: boolean }>();

/** The main frames of a document and whether any layer is a percent of one, read once. */
function mainFrames(document: Document): { roots: ReadonlySet<string>; used: boolean } {
  let found = containerFacts.get(document);
  if (!found) {
    const pages = document.manifest.pages;
    found = {
      roots: new Set(pages.flatMap((page) => page.ordered_root_ids.map((id) => id.value))),
      // A width range can be the only one that asks for such a percent.
      used: pages.some((page) => page.nodes.some((node) => asksMainFrame(node) || (node.width_overrides ?? []).some((entry) => asksMainFrame(entry.set)))),
    };
    containerFacts.set(document, found);
  }
  return found;
}

/** The main frame is the query container for `cqw`/`cqh` sizes, when anything uses them. */
function mainFrameContainerType(document: Document, node: Node): "size" | "inline-size" | undefined {
  const { roots, used } = mainFrames(document);
  if (!used || !roots.has(node.id.value) || node.size_mode[0] === "hug") return undefined;
  return node.size_mode[1] === "hug" ? "inline-size" : "size";
}

/**
 * Every CSS declaration of one node, in order (camelCase keys; HTML kebab-cases them, React keeps
 * them). A child of an auto-layout frame flows in its parent (display/size from the engine's rules);
 * roots and children of a `none` frame stay absolutely positioned. A visible child with a placement is
 * absolutely positioned from its parent's box in any parent layout (left/right/top/bottom). Hidden nodes
 * take no space.
 */
function nodeStyleWithoutRoom(
  authored: Node,
  parent: Node | null,
  document: Document,
  diags: ExportDiagnostic[],
  rasters?: ExportOptions["rasterFills"],
  metrics?: ExportOptions["fontMetrics"],
  /** Receives the rules the layer needs beside its own. */
  beside?: ExtraRule[],
  /** Receives the SVG filters the layer refers to, to be written inside its element. */
  filters?: string[],
  /** Receives what a drawing over blurred ground takes from its element, see `Glass`. */
  glass?: Glass,
  /** Write the colors, widths and shadows of the appearance as their variables, where CSS can hold them. */
  variables = false,
  /** Whether the engine cut each limited text; see `isClamped`. */
  cutTexts?: ExportOptions["cutTexts"],
  animated?: ReadonlySet<string>,
  /** The main frame as the view being written draws it, where that is not as `document` holds it. */
  drawnFrame?: Node,
): Array<[string, string]> {
  // Token bindings and local overrides are resolved as the engine resolves them.
  const theme = effectiveArtworkTheme(document);
  const corners = resolveNodeCorners(document, authored, theme);
  const node: Node = {
    ...authored,
    paint: resolveNodePaint(document, authored, theme),
    layout: resolveNodeLayout(document, authored, theme),
    ...(corners ? { surface: { ...authored.surface, corners } } : {}),
  };
  // What the browser gives the element and the canvas does not draw. The styles of the layer come after.
  const style: Record<string, string> = { boxSizing: "border-box", margin: "0", padding: "0", border: "0", ...elementStyle(node) };
  const anchored = isAnchoredChild(node, parent);
  const flow = isFlowChild(node, parent);
  const span = node.grid_span?.columns ?? 1;
  if (flow && parent?.layout.kind === "grid" && span > parent.layout.columns) {
    diags.push({
      ruleId: "GRID_SPAN_CLAMPED",
      severity: "warning",
      nodeId: node.id,
      message: `The layer spans ${span} columns; its grid has ${parent.layout.columns}, so it is exported with ${parent.layout.columns}.`,
    });
  }
  const children = authored.children.map((child) => nodesById(document).get(child.value)).filter((child): child is Node => child !== undefined);
  // What a percent of the main frame is taken of, with its padding as the engine resolves it.
  const main = node.size_rel ? (drawnFrame ?? mainFrameOf(document, authored)) : undefined;
  const frame = main && { ...main, layout: resolveNodeLayout(document, main, theme) };
  for (const found of percentsOfHug(node, parent, main)) {
    diags.push({ ruleId: "PERCENT_OF_HUG", severity: "warning", nodeId: node.id, message: percentOfHugSentence(found) });
  }
  Object.assign(
    style,
    anchored ? anchoredItemCss(node, parent!, parent!.parent_id ? nodesById(document).get(parent!.parent_id.value) : null) : flow ? flowItemCss(node, parent!, document, frame) : absoluteItemCss(node, parent, frame),
    containerCss(node, hasGridCells(document, node), children, mainFrameContainerType(document, node)),
  );

  const color = paintToCss(node.paint);
  const clamped = node.kind === "text" ? isClamped(node, document, cutTexts) : true;
  if (node.kind === "text") {
    Object.assign(style, textCss(node, resolveNodeTypography(document, authored, theme), color, document.fonts, metrics, clamped));
    const language = cjkLanguageOfNode(node, document);
    if (language && style.fontFamily) Object.assign(style, CJK_STYLE, { fontFamily: withCjkFamily(style.fontFamily, language, node.text!.characters) });
  } else if (color && !isNetworkNode(node)) {
    style.backgroundColor = color;
  }
  // A <button> has a grey background of its own.
  if (tagOf(node) === "button" && !style.backgroundColor) style.backgroundColor = "transparent";
  // A frame hides what its layers draw outside it. A path draws outside its own box, so it is not clipped.
  if (clipsContent(node) && node.children.length > 0 && !isNetworkNode(node)) style.overflow = "hidden";

  const surface = surfaceStyle(variables ? withAppearanceVariables(node, document, modesAt(document, authored)) : node, rasters, letterReach(authored, document, metrics, clamped), animated);
  diags.push(...surface.diagnostics);
  if (variables) diags.push(...appearanceReports(node, document, JSON.stringify([surface.style, surface.rules])));
  Object.assign(style, surface.style);
  beside?.push(...surface.rules);
  if (surface.filter) filters?.push(surface.filter);

  if (anchored) {
    // left/right/top/bottom were set by the anchors; the containing block is the (positioned) parent.
    style.position = "absolute";
  } else if (flow) {
    style.position = "relative";
  } else {
    style.position = "absolute";
    style.left = `${node.geometry.x}${CSS_UNIT}`;
    style.top = `${node.geometry.y}${CSS_UNIT}`;
  }
  // The document and the engine use degrees. An idle transform would cut off the blending of child layers.
  if (node.geometry.rotation !== 0) style.transform = `rotate(${node.geometry.rotation}deg)`;
  // The layer and what is in it fade as one picture, which is what CSS opacity does.
  const opacity = layerOpacity(node);
  if (opacity < 1) style.opacity = `${Number(opacity.toFixed(4))}`;
  // A hidden layer is not drawn and takes no auto-layout space (the engine skips it in flow).
  // One that keeps its space (`keepsSpace`) stays in the flow, so it is only made invisible: the box remains.
  if (!node.visible) {
    if (keepsSpace(node)) style.visibility = "hidden";
    else style.display = "none";
  }
  dropLimitsWithoutEffect(node, style);
  // A smallest size of zero is left out, unless a variable says it: the variable may change.
  if (boundTokenId(authored, "min_width")) style.minWidth = `${node.min[0]}${CSS_UNIT}`;
  if (boundTokenId(authored, "min_height")) style.minHeight = `${node.min[1]}${CSS_UNIT}`;
  // "No limit" of a frame of the page is said: it stands against the rule for small windows (`documentBoxCss`).
  if (!parent && node.max[0] >= NO_LIMIT) style.maxWidth = "none";
  if (isNetworkNode(node) && style.backdropFilter) {
    // An element blurs what is behind its whole box, but a drawing only what is behind its ink.
    for (const key of ["filter", "opacity", "mixBlendMode"]) {
      if (style[key] === undefined) continue;
      if (glass) glass.drawing[key] = style[key];
      delete style[key];
    }
    if (glass) Object.assign(glass.ground, glassStyle(node, style, glass.drawing.opacity));
    delete style.WebkitBackdropFilter;
    delete style.backdropFilter;
  }
  return Object.entries(style);
}

/** `nodeStyleWithoutRoom` with the room of the strokes in its padding and margin. */
function nodeStyle(...args: Parameters<typeof nodeStyleWithoutRoom>): Array<[string, string]> {
  const [authored, parent] = args;
  const lines = nodeStyleWithoutRoom(...args).map(([property, value]) => ({ property, value }));
  return withStrokeRoom(lines, authored, parent).map((line): [string, string] => [line.property, line.value]);
}

/**
 * A drawing with a background blur: an element of its own, cut to the drawing, blurs the ground under it. A browser
 * blurs nothing behind an element whose parent is see-through, filtered or blended, so these pass to the drawing.
 */
interface Glass {
  ground: Record<string, string>;
  drawing: Record<string, string>;
}

function glassStyle(node: Node, style: Record<string, string>, opacity: string | undefined): Record<string, string> {
  const { url, bounds } = networkMask(node);
  const mask = `${url} 0 0 / 100% 100% no-repeat`;
  return {
    position: "absolute",
    left: `${bounds.x}px`,
    top: `${bounds.y}px`,
    width: `${bounds.width}px`,
    height: `${bounds.height}px`,
    pointerEvents: "none",
    ...(opacity === undefined ? {} : { opacity }),
    WebkitMask: mask,
    mask,
    ...(style.WebkitBackdropFilter ? { WebkitBackdropFilter: style.WebkitBackdropFilter } : {}),
    backdropFilter: style.backdropFilter!,
  };
}

/** Declarations for a `style` attribute. */
const inlineStyle = (style: Record<string, string>): string =>
  escapeHtml(Object.entries(style).map(([key, value]) => `${toCssProperty(key)}:${value}`).join(";"));

/** List markers, and the colour, lines and text settings a button or a link would take from the browser. */
function elementStyle(node: Node): Record<string, string> {
  switch (node.element?.tag) {
    case "ul":
    case "ol":
    case "li":
      return { listStyleType: "none" };
    case "button":
      return { color: "inherit", textAlign: "inherit", letterSpacing: "inherit", lineHeight: "inherit" };
    case "a":
      return { color: "inherit", textDecoration: "none" };
    default:
      return {};
  }
}

/** The size the format writes for "no limit". */
const NO_LIMIT = 100_000;

/** Only what a person would write: no limit that limits nothing. An item of a flex or grid box needs its zero minimum. */
function dropLimitsWithoutEffect(node: Node, style: Record<string, string>): void {
  if (node.max[0] >= NO_LIMIT) delete style.maxWidth;
  if (node.max[1] >= NO_LIMIT) delete style.maxHeight;
  if (style.position !== "absolute") return;
  if (node.min[0] === 0) delete style.minWidth;
  if (node.min[1] === 0) delete style.minHeight;
}

const tokenVariableName = variableName;

/** The tokens the layers of the pages use. */
function usedTokens(document: Document): Set<string> {
  const used = new Set<string>();
  for (const node of document.manifest.pages.flatMap((page) => page.nodes)) {
    for (const id of Object.values(node.token_bindings ?? {})) if (id) used.add(id.value);
    for (const use of itemTokenUses(node.surface)) used.add(use.token_id);
  }
  return used;
}

/** The attributes of an element that names modes; they are noted so that the rules for them are written. */
function modeWords(context: ExportContext, own: Node["modes"], choice: () => ModeChoice): string {
  const modes = context.modes;
  if (!modes) return "";
  const said = saidModes(modes.axes, own, choice(), modes.used);
  if (!said) return "";
  modes.said.push(said);
  return modeAttributes(modes.axes, said);
}

function collectTokens(document: Document, context: ExportContext): void {
  for (const token of document.tokens) {
    if (token.alias) continue;
    context.tokenMap.set(token.id, tokenVariableName(token.id));
  }
}

/** A value of a variable as CSS writes it; null for one CSS has no value for. */
export function cssTokenValue(typed: TypedTokenValue): string | null {
  if (typed.kind === "color") return paintToCss({ kind: "solid", ...typed.value });
  if (typed.kind === "number") return `${typed.value}`;
  if (typed.kind === "text") return cssString(typed.value.trim());
  if (typed.kind === "boolean") return null;
  if (typed.kind === "font_family") return cssString(typed.value.trim());
  if (typed.kind === "font_weight") return `${typed.value}`;
  if (typed.kind === "text_case") return CSS_TEXT_CASE[typed.value] ?? null;
  // CSS lists the top shadow first. No shadow at all cannot stand in a list of them.
  if (typed.kind === "shadow") return typed.value.length > 0 ? [...typed.value].reverse().map(shadowCss).join(", ") : null;
  return typeof typed.value === "number" ? `${typed.value}${CSS_UNIT}` : null;
}

/** CSS value of a token as the engine resolves it: theme value first, then aliases. */
export function resolveTokenValue(document: Document, tokenId: Id, choice: ModeChoice = {}): string | null {
  const resolved = resolveToken(document.tokens, tokenId, effectiveArtworkTheme(document), choice);
  // A text style is several declarations: what is stored is all there is to say in one.
  if (resolved.ok && resolved.value.typed.kind !== "typography") return cssTokenValue(resolved.value.typed);
  const raw = document.tokens.find((t) => t.id.value === tokenId.value)?.value;
  return typeof raw === "number" ? `${raw}${CSS_UNIT}` : typeof raw === "string" ? raw : null;
}

function nodeToHtmlClass(node: Node, shownByRange = false): string {
  const parts: string[] = ["lh-node", `lh-kind-${escapeCssIdent(node.kind)}`, `lh-id-${escapeCssIdent(node.id.value)}`];
  if (node.locked) parts.push("lh-locked");
  // A layer that keeps its space is hidden by its own rule, not by the class that removes the box.
  if (!node.visible && !shownByRange && !keepsSpace(node)) parts.push("lh-hidden");
  return parts.join(" ");
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Whether a link inside this layer would sit inside another link or a button, which HTML does not allow. */
const isInteractive = (node: Node): boolean => ["a", "button"].includes(tagOf(node));

/** Tags whose layer is itself written as an <a> when it links. Every other tag keeps its element around the link. */
const DIRECT_LINK_TAGS: ReadonlySet<string> = new Set(["div", "span", "button", "a"]);

/** A linked layer is written as an <a> itself: no element tag, or div, span, button or a. */
const directLayerLink = (node: Node): boolean => {
  const tag = node.element?.tag;
  return tag === undefined || DIRECT_LINK_TAGS.has(tag);
};

/** Reset of what the browser gives a link, so a link looks like the layer did; the focus ring stays. */
const SITE_LINK_RESET_CSS = ":where(a.lh-site-link) {\n  color: inherit;\n  text-decoration: none;\n  font: inherit;\n}\n";

/** The hidden phrase a new-tab link carries for screen readers; it takes no space and paints nothing. */
const NEW_TAB_HIDDEN_CSS = "position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0;top:0;left:0";
const NEW_TAB_HIDDEN_JSX = '{position: "absolute", width: "1px", height: "1px", padding: 0, margin: "-1px", overflow: "hidden", clip: "rect(0,0,0,0)", clipPath: "inset(50%)", whiteSpace: "nowrap", border: 0, top: 0, left: 0}';

function newTabPhraseHtml(context: ExportContext): string {
  const note = newTabNote(context.language ?? "en");
  const lang = note.lang ? ` lang="${note.lang}"` : "";
  return `<span${lang} style="${NEW_TAB_HIDDEN_CSS}">${escapeHtml(note.text)}</span>`;
}

function newTabPhraseJsx(context: ExportContext): string {
  const note = newTabNote(context.language ?? "en");
  const lang = note.lang ? 'lang: "en", ' : "";
  return `React.createElement("span", {${lang}style: ${NEW_TAB_HIDDEN_JSX}}, ${JSON.stringify(note.text)})`;
}

/** The layer a finding names: a layer of a component points at its instance. */
const holderOf = (node: Node, context: ExportContext): Id => context.templateLayers?.get(node.id.value) ?? node.id;

/** One site-link finding, written once for each link it names. Never names a target. */
function reportSiteLink(context: ExportContext, diags: ExportDiagnostic[], node: Node, ruleId: string, message: string): void {
  const key = `${ruleId}\n${node.id.value}\n${message}`;
  context.reportedSiteLinks ??= new Set();
  if (context.reportedSiteLinks.has(key)) return;
  context.reportedSiteLinks.add(key);
  diags.push({ ruleId, severity: "warning", nodeId: holderOf(node, context), message });
}

/** A run link that goes nowhere in this export: state the holder and never the target. */
function reportRunLinkMissing(node: Node, context: ExportContext, diags: ExportDiagnostic[]): void {
  const holder = holderOf(node, context);
  reportSiteLink(context, diags, node, "SITE_LINK_TARGET_MISSING", `Layer ${holder.value}: a link in its text points to a target that is not part of this export, so it is written as plain text.`);
}

/** A layer link that goes nowhere in this export: state the holder and never the target. */
function reportLayerLinkMissing(node: Node, context: ExportContext, diags: ExportDiagnostic[]): void {
  const holder = holderOf(node, context);
  reportSiteLink(context, diags, node, "SITE_LINK_TARGET_MISSING", `Layer ${holder.value}: the target of its link is not part of this export, so it is written without a link.`);
}

/** A layer link under another link or a button: written without an anchor, and reported once. */
function reportLayerLinkNested(node: Node, context: ExportContext, diags: ExportDiagnostic[]): void {
  const holder = holderOf(node, context);
  reportSiteLink(context, diags, node, "SITE_LINK_NESTED", `Layer ${holder.value}: its link lies inside a link or a button, so it is written without its address.`);
}

function emittedLinkOf(node: Node, context: ExportContext, diags: ExportDiagnostic[], insideControl: boolean): { href: string; newTab: boolean; name: string } | undefined {
  if (node.link?.to === undefined) return undefined;
  if (insideControl) {
    reportLayerLinkNested(node, context, diags);
    return undefined;
  }
  if (!context.siteLinks || context.pageId === undefined) return undefined;
  const result = context.siteLinks.resolve(node.link.to, context.pageId);
  if (result.ok) return { href: result.href, newTab: node.link.new_tab === true && result.kind === "address", name: context.siteLinks.nameOf(node.link.to) };
  reportLayerLinkMissing(node, context, diags);
  return undefined;
}

/**
 * The name of a linked layer that says nothing itself: its own name, or, when the layer is marked decorative and so
 * names a drawing rather than a way, the name of where the link leads.
 */
const nameOfEmptyLink = (node: Node, link: { name: string }): string => (node.accessibility?.decorative ? link.name || node.name : node.name);

/** The layers that lie inside a link or a button, themselves included. */
function insideInteractive(document: Document, node: Node): boolean {
  const nodes = nodesById(document);
  let at: Node | undefined = node;
  for (let left = nodes.size; at && left > 0; left -= 1) {
    if (isInteractive(at)) return true;
    const parent: string | undefined = at.parent_id?.value;
    at = parent === undefined ? undefined : nodes.get(parent);
  }
  return false;
}

/** Whether a layer around this one is written as an element that takes words but no blocks. */
function underPhrasing(document: Document, node: Node): boolean {
  const nodes = nodesById(document);
  let at: Node | undefined = node;
  for (let left = nodes.size; at && left > 0; left -= 1) {
    const parent: string | undefined = at.parent_id?.value;
    at = parent === undefined ? undefined : nodes.get(parent);
    const parentTag = at ? tagOf(at) : undefined;
    if (parentTag && (parentTag === "a" || parentTag === "button" || /^h[1-6]$/.test(parentTag))) return true;
  }
  return false;
}

/** The blocks that neither a button nor a heading may hold, however deep. */
const BLOCKS = new Set(["div", "p", "h1", "h2", "h3", "h4", "h5", "h6", "main", "header", "footer", "section", "article", "nav", "aside", "figure", "ul", "ol", "li", "form", "blockquote"]);

/** What the layers inside this one stand in. */
function withinLayer(node: Node, around: ExportContext["within"]): ExportContext["within"] {
  const tag = tagOf(node);
  if (/^h[1-6]$/.test(tag) || tag === "button") return { ...around, phrasing: true, ...(tag === "button" ? { button: true } : {}) };
  return tag === "a" ? { ...around, link: true } : around;
}

/** Whether HTML would close the element around this one before it: a button in a button or a link, a link in a link. */
const isNested = (tag: string, within: ExportContext["within"]): boolean =>
  (tag === "button" && Boolean(within?.button || within?.link)) || (tag === "a" && Boolean(within?.link));

/**
 * The element of a layer where it stands, and what it says there. Inside a button or a heading a block becomes a
 * `span`: every layer there is laid out by its parent or by its place, so the browser draws it as a block all the same.
 */
function placedElement(node: Node, control: ExportControl | undefined, element: string | undefined, context: ExportContext): { tag: string; attributes: Record<string, string> } {
  const own = element ?? tagOf(node);
  const nested = isNested(own, context.within);
  const written = control
    ? controlElement(own, control, nested || (context.looks?.nested.has(control.id) ?? false))
    : { tag: nested ? "div" : own, attributes: (nested ? { role: own === "a" ? "link" : "button", tabindex: "0" } : {}) as Record<string, string> };
  return context.within?.phrasing && BLOCKS.has(written.tag) ? { ...written, tag: "span" } : written;
}

/** The parts of a text layer with ranges; a link that has no place in HTML is left out and reported. */
function layerParts(node: Node, document: Document, context: ExportContext, diags: ExportDiagnostic[], insideSelf: boolean): TextPart[] | undefined {
  const theme = effectiveArtworkTheme(document);
  const written = textParts(node, resolveNodeTypography(document, node, theme), document.fonts, diags);
  const whole = written && document.script_fonts?.emoji ? wholeEmojiParts(written) : written;
  // A part in another typeface has the same letters behind it.
  const language = cjkLanguageOfNode(node, document);
  const parts = language ? whole?.map((part) => (part.style?.fontFamily ? { ...part, style: { ...part.style, fontFamily: withCjkFamily(part.style.fontFamily, language, node.text!.characters) } } : part)) : whole;
  if (!parts?.some((part) => part.link)) return parts;
  if (insideSelf || insideInteractive(document, node)) {
    diags.push({
      ruleId: "TEXT_LINK_NESTED",
      severity: "warning",
      nodeId: node.id,
      message: `A link in the text of layer ${node.id.value} lies inside a link or a button, so it is written without its address.`,
    });
    return parts.map(({ link: _, newTab: __, siteLink: ___, ...part }) => part);
  }
  const links = context.siteLinks;
  if (!links || context.pageId === undefined) return parts;
  let changed = false;
  const out: TextPart[] = parts.map((part) => {
    if (part.link === undefined) return part;
    const result = links.resolve(part.link, context.pageId!);
    if (!result.ok) {
      changed = true;
      reportRunLinkMissing(node, context, diags);
      const { link: _link, newTab: _newTab, siteLink: _siteLink, ...plain } = part;
      return plain;
    }
    const legacy = result.kind === "address" && part.newTab !== true;
    // Today's address run link keeps its href as written and its bytes; only new fields change it.
    if (legacy) return part;
    changed = true;
    const next: TextPart = { ...part, link: result.href };
    if (part.newTab === true && result.kind === "address") next.newTab = true;
    else delete next.newTab;
    if (!legacy) next.siteLink = true;
    else delete next.siteLink;
    return next;
  });
  return changed ? out : parts;
}

type ParagraphPiece = { part: TextPart; index: number; text: string };

/** The paragraphs of a layer whose paragraphs are blocks, each with its parts. */
function paragraphsOf(node: Node, parts: readonly TextPart[] | undefined): ParagraphPiece[][] {
  return splitParagraphs<TextPart>(parts ?? [{ text: textCharacters(node.text!) }]);
}

/** The pieces of one paragraph in their links. */
const paragraphLinks = (pieces: readonly ParagraphPiece[]): Array<LinkGroup & { parts: { part: TextPart; index: number; text: string; last: boolean }[] }> =>
  linkGroups(pieces.map((piece) => piece.part)).map((group) => ({
    ...group,
    parts: group.parts.map(({ index }) => ({ ...pieces[index]!, last: index === pieces.length - 1 })),
  }));

/** The phrasing content of an element takes no `div` and no `p`. */
const PHRASING = new Set(["p", "span", "button", "a", "h1", "h2", "h3", "h4", "h5", "h6"]);

/**
 * The element of a text layer and of each of its paragraphs, when paragraphs are blocks. A link or a button
 * cannot hold a list: a text with items is then a `div`, and says so.
 */
function blockTags(node: Node, document: Document, diags: ExportDiagnostic[]): { element: string; block: "p" | "span" } {
  let own = tagOf(node);
  if (isInteractive(node) && listItemsOf(node.text!).length > 0) {
    own = "div";
    diags.push({
      ruleId: "TEXT_LIST_INTERACTIVE",
      severity: "warning",
      nodeId: node.id,
      message: `Layer ${node.id.value}: a link or a button cannot hold a list, so the text is written without the link or button.`,
    });
  }
  // Its own element is gone by now; what lies around it still counts.
  const inside = underPhrasing(document, node);
  const element = own === "p" || own === "div" ? (inside ? "span" : "div") : own;
  return { element, block: PHRASING.has(element) || inside ? "span" : "p" };
}

/** The element of a list and of an item, or spans with their roles where no list may stand. */
function listElement(block: ListBlock | ItemBlock | ParagraphBlock, tag: "p" | "span"): { tag: string; role?: string } {
  if (block.kind === "paragraph") return { tag };
  if (block.kind === "item") return tag === "p" ? { tag: "li" } : { tag: "span", role: "listitem" };
  return tag === "p" ? { tag: block.ordered ? "ol" : "ul", role: "list" } : { tag: "span", role: "list" };
}

/** The trim of a layer's text, and the finding when it cannot be written. */
function writtenTrim(node: Node, document: Document, context: ExportContext, diags: ExportDiagnostic[]): TextTrimBox | undefined {
  const theme = effectiveArtworkTheme(document);
  const trim = layerTrim(node, resolveNodeTypography(document, node, theme), document.fonts, context.options.fontMetrics);
  if (trim === null) {
    diags.push({
      ruleId: "TEXT_TRIM_UNAVAILABLE",
      severity: "warning",
      nodeId: node.id,
      message: `Layer ${node.id.value}: the cap height of its font is not known, so the text is written without its trim.`,
    });
  }
  return trim ?? undefined;
}

const cssRule = (selector: string, style: Record<string, string>): string =>
  [`${selector} {`, ...Object.entries(style).map(([key, value]) => `  ${toCssProperty(key)}: ${value};`), "}"].join("\n");

/**
 * The class of the element around the letters of a text. Chrome on Linux rounds the width of every letter to whole
 * pixels unless it is told not to (`text-rendering`), and where it is told, it lifts the line by a pixel at every second
 * size. The place of a line comes from the block the letters stand in, their widths from this element: it asks for the
 * true widths and has no height of its own, so it does not move the line.
 */
const LETTERS = "lh__letters";
const LETTERS_CSS = `.${LETTERS} { text-rendering: geometricPrecision; line-height: 0; }`;
const lettersHtml = (letters: string): string => (letters === "" ? "" : `<span class="${LETTERS}">${letters}</span>`);
const lettersJsx = (letters: string): string => `React.createElement("span", {className: "${LETTERS}"}, ${letters})`;

/** The parts of one link group as HTML; `text` writes the letters of a part. */
function groupHtml(
  node: Node,
  group: { link?: string; newTab?: true; siteLink?: true; parts: { part: TextPart; index: number; text?: string; last?: boolean }[] },
  rules: Set<string>,
  text: (value: string, last: boolean) => string,
  context: ExportContext,
): string {
  const inner = group.parts
    .map(({ part, index, text: piece, last }) => {
      const content = lettersHtml(text(piece ?? part.text, last ?? false));
      if (!part.style) return content;
      const span = (className: string, style: Record<string, string>, inside: string): string => {
        rules.add(cssRule(`.${className}`, style));
        return `<span class="${className}">${inside}</span>`;
      };
      const name = `${cssClassName(node)}__r${index}`;
      return span(name, part.style, part.under ? span(`${name}u`, part.under, content) : content);
    })
    .join("");
  if (!group.link) return inner;
  const attrs = group.newTab
    ? ` href="${escapeHtml(group.link)}" target="_blank" rel="noopener"`
    : ` href="${escapeHtml(group.link)}" rel="noopener noreferrer"`;
  let className = "";
  if (group.siteLink) {
    context.usedSiteLinkReset = true;
    className = ' class="lh-site-link"';
  }
  const note = group.newTab ? newTabPhraseHtml(context) : "";
  return `<a${attrs}${className}>${inner}${note}</a>`;
}

/**
 * WebKit writes a link that ends a clamped box again, after the ellipsis, also when the limit leaves it out. It
 * does not when something follows the link: an empty element, which adds no letter to the text.
 */
const endsInLink = (node: Node, groups: readonly { link?: string }[], clamped = true) => clamped && textLineLimitOf(node.text) !== undefined && !!groups.at(-1)?.link;

/** The text of a layer as HTML, the element it stands in, and the rules it needs. */
function textHtml(
  layer: Node,
  document: Document,
  context: ExportContext,
  diags: ExportDiagnostic[],
  insideSelf = false,
): { html: string; rules: string[]; element?: string; hidden?: boolean } {
  const node = prettyNode(layer);
  const parts = layerParts(node, document, context, diags, insideSelf);
  const trim = writtenTrim(node, document, context, diags);
  const wrappers = wrappersOf(node, document, context, trim);
  const spacing = blockSpacing(node);
  const rules = new Set<string>();
  const name = cssClassName(node);
  const clamped = isClamped(node, document, context.options.cutTexts);
  const sign = signRule(node, name, clamped);
  const webkitSign = webkitSignRule(node, document, context);
  let html: string;
  let element: string | undefined;
  const emoji = emojiExported(document, context.options);
  const writeText = (value: string): string =>
    !emoji
      ? escapeHtml(value)
      : emojiPieces(value)
          .map((piece) => {
            if (!piece.emoji) return escapeHtml(piece.text);
            rules.add(cssRule(".lh-emoji", EMOJI_STYLE));
            return `<span class="lh-emoji">${escapeHtml(piece.text)}</span>`;
          })
          .join("");
  if (spacing !== undefined) {
    const tags = blockTags(node, document, diags);
    element = tags.element;
    const dir = followsText(node) ? ' dir="auto"' : "";
    const inline = (value: string, last: boolean) =>
      breakPieces(value, last).map((piece) => (piece === null ? "<br>" : writeText(piece))).join("");
    const paragraphs = paragraphsOf(node, parts);
    const content = (at: number) => {
      const groups = paragraphLinks(paragraphs[at]!);
      const written = groups.map((group) => groupHtml(node, group, rules, inline, context)).join("") + (endsInLink(node, groups, clamped) ? "<span></span>" : "") || "<br>";
      return sign || webkitSign ? `<span class="${name}__f">${written}</span>` : written;
    };
    const tree = listTree(node);
    if (tree) {
      const write = (block: ParagraphBlock | ListBlock | ItemBlock): string => {
        const { tag, role } = listElement(block, tags.block);
        const own = blockClasses(name, block, clamped, paintedLetters(node));
        for (const [selector, style] of own.rules) rules.add(cssRule(selector, style));
        const attributes = [
          role ? ` role="${role}"` : "",
          block.kind === "list" && tag === "ol" ? ` start="${block.start}"` : "",
          ` class="${own.classes}"`,
          block.kind === "item" ? ` data-marker="${escapeHtml(block.marker)}"` : "",
          block.kind === "list" ? "" : dir,
        ].join("");
        const inside =
          block.kind === "list" ? block.items.map(write).join("") : content(block.paragraph) + (block.kind === "item" ? block.lists.map(write).join("") : "");
        return `<${tag}${attributes}>${inside}</${tag}>`;
      };
      html = tree.map(write).join("");
    } else {
      rules.add(cssRule(`.${name}__p`, { display: "block", margin: "0" }));
      if (spacing > 0) rules.add(cssRule(`.${name}__p + .${name}__p`, { marginTop: `${spacing}px` }));
      html = paragraphs.map((_, at) => `<${tags.block} class="${name}__p"${dir}>${content(at)}</${tags.block}>`).join("");
    }
  } else if (parts) {
    const groups = linkGroups(parts);
    html = groups.map((group) => groupHtml(node, group, rules, writeText, context)).join("") + (endsInLink(node, groups, clamped) ? "<span></span>" : "");
  } else {
    html = lettersHtml(writeText(textCharacters(node.text!)));
  }
  // A column lays each element out on its own: the letters stay lines of text inside one element.
  if (spacing === undefined && html && wrappers.every((wrapper) => wrapper.name === "p") && isColumn(node)) html = `<span>${html}</span>`;
  const room = chromiumSignRule(node, document, context);
  if (room) {
    rules.add(room);
    html = `<span class="${name}__e"></span><span class="${name}__s"></span>${html}`;
  }
  // A link keeps the colour and the lines of its text; the browser would draw it blue and underlined.
  if (parts?.some((part) => part.link)) rules.add(`.${name} a {\n  color: inherit;\n  text-decoration: none;\n}`);
  if (sign) {
    rules.add(sign);
    if (spacing === undefined) html = `<span class="${name}__f">${html}</span>`;
  }
  if (webkitSign) rules.add(webkitSign);
  const tag = PHRASING.has(element ?? tagOf(node)) ? "span" : "div";
  const cutLine = cutLineRules(node, document, context);
  if (cutLine) html = `<${tag} class="${name}__b"><span class="${name}__e"></span><span class="${name}__s"></span>${html}</${tag}>`;
  for (const wrapper of [...wrappers].reverse()) {
    rules.add(cssRule(`.${name}__${wrapper.name}`, wrapper.style));
    html = `<${tag} class="${name}__${wrapper.name}">${html}</${tag}>`;
  }
  const ragged = webkitRagged(node, name, clamped);
  if (ragged) rules.add(ragged);
  for (const rule of cutLine ?? []) rules.add(rule);
  return {
    html,
    rules: [...rules],
    ...(element ? { element } : {}),
    ...(node.text && "characters" in node.text && onlyPrivateLetters(textCharacters(node.text)) ? { hidden: true } : {}),
  };
}

/** Whether the element of a text lays its content out as a column. */
const isColumn = (node: Node) => askedTag(node) === "button" || textVerticalAlignOf(node.text) !== undefined || textTrimOf(node.text) !== undefined;

/** The same as arguments of `React.createElement`, and the element the text stands in. */
function textJsx(layer: Node, document: Document, context: ExportContext, diags: ExportDiagnostic[], insideSelf = false): { jsx: string; element?: string; rules: string[]; hidden?: boolean } {
  const node = prettyNode(layer);
  const parts = layerParts(node, document, context, diags, insideSelf);
  const trim = writtenTrim(node, document, context, diags);
  const wrappers = wrappersOf(node, document, context, trim);
  const spacing = blockSpacing(node);
  const clamped = isClamped(node, document, context.options.cutTexts);
  const sign = signRule(node, cssClassName(node), clamped);
  const webkitSign = webkitSignRule(node, document, context);
  const inFill = (args: string) => `React.createElement("span", {className: ${JSON.stringify(`${cssClassName(node)}__f`)}}, ${args})`;
  const object = (style: Record<string, string>) =>
    `{${Object.entries(style).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join(",")}}`;
  const group = (
    item: { link?: string; parts: { part: TextPart; text?: string; last?: boolean }[] },
    text: (value: string, last: boolean) => string,
  ): string => {
    const inner = item.parts
      .map(({ part, text: piece, last }) => {
        const content = lettersJsx(text(piece ?? part.text, last ?? false));
        if (!part.style) return content;
        const span = (style: Record<string, string>, inside: string): string =>
          `React.createElement("span", {style: ${object(style)}}, ${inside})`;
        return span(part.style, part.under ? span(part.under, content) : content);
      })
      .join(", ");
    if (!item.link) return inner;
    const site = item as { newTab?: true; siteLink?: true };
    const extra = [
      site.newTab ? 'target: "_blank"' : "",
      site.newTab ? 'rel: "noopener"' : 'rel: "noopener noreferrer"',
      site.siteLink ? 'className: "lh-site-link"' : "",
    ].filter(Boolean).join(", ");
    if (site.siteLink) context.usedSiteLinkReset = true;
    const note = site.newTab ? `, ${newTabPhraseJsx(context)}` : "";
    return `React.createElement("a", {href: ${JSON.stringify(item.link)}, ${extra}, style: {color: "inherit", textDecoration: "none"}}, ${inner}${note})`;
  };
  let jsx: string;
  let element: string | undefined;
  // What inline styles cannot say: the markers of list items.
  const rules = new Set<string>();
  const emoji = emojiExported(document, context.options);
  /** `value` as children of `React.createElement`, one or several. */
  const writeText = (value: string): string =>
    !emoji
      ? JSON.stringify(value)
      : emojiPieces(value)
          .map((piece) =>
            piece.emoji ? `React.createElement("span", {style: ${object(EMOJI_STYLE)}}, ${JSON.stringify(piece.text)})` : JSON.stringify(piece.text),
          )
          .join(", ") || '""';
  if (spacing !== undefined) {
    const tags = blockTags(node, document, diags);
    element = tags.element;
    const inline = (value: string, last: boolean) =>
      breakPieces(value, last).map((piece) => (piece === null ? 'React.createElement("br")' : writeText(piece))).join(", ");
    const paragraphs = paragraphsOf(node, parts);
    const content = (at: number) => {
      const groups = paragraphLinks(paragraphs[at]!);
      const written = [...groups.map((item) => group(item, inline)), ...(endsInLink(node, groups, clamped) ? ['React.createElement("span")'] : [])];
      const all = written.join(", ") || 'React.createElement("br")';
      return sign || webkitSign ? inFill(all) : all;
    };
    const dir = followsText(node) ? ['dir: "auto"'] : [];
    const tree = listTree(node);
    if (tree) {
      const write = (block: ParagraphBlock | ListBlock | ItemBlock, at: number): string => {
        const { tag, role } = listElement(block, tags.block);
        const own = blockClasses(cssClassName(node), block, clamped, paintedLetters(node));
        for (const [selector, style] of own.rules) rules.add(cssRule(selector, style));
        const props = [
          `key: ${at}`,
          ...(role ? [`role: "${role}"`] : []),
          ...(block.kind === "list" && tag === "ol" ? [`start: ${block.start}`] : []),
          `className: ${JSON.stringify(own.classes)}`,
          ...(block.kind === "item" ? [`"data-marker": ${JSON.stringify(block.marker)}`] : []),
          ...(block.kind === "list" ? [] : dir),
        ].join(", ");
        const inside =
          block.kind === "list"
            ? block.items.map(write).join(", ")
            : [content(block.paragraph), ...(block.kind === "item" ? block.lists.map(write) : [])].join(", ");
        return `React.createElement("${tag}", {${props}}, ${inside})`;
      };
      jsx = tree.map(write).join(", ");
    } else {
      jsx = paragraphs
        .map((_, at) => {
          const style = { display: "block", margin: "0", ...(at > 0 && spacing > 0 ? { marginTop: `${spacing}px` } : {}) };
          const props = [`key: ${at}`, ...dir, `style: ${object(style)}`].join(", ");
          return `React.createElement("${tags.block}", {${props}}, ${content(at)})`;
        })
        .join(", ");
    }
  } else if (parts) {
    const groups = linkGroups(parts);
    jsx = groups.map((item) => group(item, writeText)).join(", ");
    if (endsInLink(node, groups, clamped)) jsx += ', React.createElement("span")';
  } else {
    const characters = textCharacters(node.text!);
    jsx = characters === "" ? '""' : lettersJsx(writeText(characters));
  }
  if (spacing === undefined && jsx !== '""' && wrappers.every((wrapper) => wrapper.name === "p") && isColumn(node)) jsx = `React.createElement("span", null, ${jsx})`;
  const room = chromiumSignRule(node, document, context);
  if (room) {
    rules.add(room);
    jsx = `React.createElement("span", {className: "${cssClassName(node)}__e"}), React.createElement("span", {className: "${cssClassName(node)}__s"}), ${jsx}`;
  }
  if (sign) {
    rules.add(sign);
    if (spacing === undefined) jsx = inFill(jsx);
  }
  if (webkitSign) rules.add(webkitSign);
  const tag = PHRASING.has(element ?? tagOf(node)) ? "span" : "div";
  // The rule for WebKit is the one thing the style of the element cannot say: the box takes a class for it.
  const ragged = webkitRagged(node, cssClassName(node), clamped);
  if (ragged) rules.add(ragged);
  const cutLine = cutLineRules(node, document, context);
  if (cutLine) {
    for (const rule of cutLine) rules.add(rule);
    const own = (part: string) => `{className: "${cssClassName(node)}__${part}"}`;
    jsx = `React.createElement("${tag}", ${own("b")}, React.createElement("span", ${own("e")}), React.createElement("span", ${own("s")}), ${jsx})`;
  }
  for (const wrapper of [...wrappers].reverse()) {
    // The boxes a rule of the stylesheet names: the cut lines for WebKit, the paint with forced colors.
    // A width range that resizes the text names them too.
    const ruled = ((ragged || sign || webkitSign || cutLine) && wrapper.name === "c") || wrapper.name === "p" || hasRangeTextSize(node);
    const named = ruled ? `className: ${JSON.stringify(`${cssClassName(node)}__${wrapper.name}`)}, ` : "";
    jsx = `React.createElement("${tag}", {${named}style: ${object(wrapper.style)}}, ${jsx})`;
  }
  return {
    jsx,
    rules: [...rules],
    ...(element ? { element } : {}),
    ...(node.text && "characters" in node.text && onlyPrivateLetters(textCharacters(node.text)) ? { hidden: true } : {}),
  };
}

function collectProvenance(document: Document): ExportProvenance[] {
  const byAsset = new Map<string, string[]>();
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      const refs = new Set<string>();
      if (node.asset_ref) refs.add(node.asset_ref);
      for (const paint of imagePaints(node.surface)) {
        if (paint.status !== "broken") refs.add(paint.asset_ref);
      }
      for (const ref of refs) {
        const list = byAsset.get(ref) ?? [];
        if (!list.includes(node.id.value)) list.push(node.id.value);
        byAsset.set(ref, list);
      }
    }
  }
  return Array.from(byAsset.entries()).map(([assetRef, nodeIds]) => ({
    assetRef,
    nodeIds,
    source: "document.asset_ref" as const,
  }));
}

/** CSS class the HTML export gives a node. */
export function cssClassName(node: Node): string {
  return `lh-${escapeCssIdent(node.id.value)}`;
}

export interface NodeCssLine {
  property: string;
  value: string;
  /** `token` when the value is a `var(--lh-token-…)` binding, `layer` for everything computed from the layer itself. */
  source: "layer" | "token";
  tokenId?: string;
  /** The value without its variable, for a writer that cannot use one. */
  plain?: string;
}

/** Every declaration of the rule the HTML export writes for one node, in output order. */
function nodeCssLines(
  node: Node,
  parent: Node | null,
  document: Document,
  context: ExportContext,
  diags: ExportDiagnostic[],
  beside?: ExtraRule[],
  filters?: string[],
  glass?: Glass,
  drawnFrame?: Node,
): NodeCssLine[] {
  const lines: NodeCssLine[] = [];
  // Only the HTML export has the variables beside its rules; the other writers take values.
  const variables = context.options.format === "html";
  for (const [k, v] of nodeStyleWithoutRoom(node, parent, document, diags, context.options.rasterFills, context.options.fontMetrics, beside, filters, glass, variables, context.options.cutTexts, context.options.animatedPictures, drawnFrame)) {
    lines.push({ property: toCssProperty(k), value: v, source: "layer" });
  }
  if (context.cutAtEdge?.has(node.id.value)) lines.push({ property: "clip-path", value: "inset(0)", source: "layer" });
  if (variables) {
    for (const use of itemTokenUses(node.surface)) context.tokenMap.set({ value: use.token_id }, tokenVariableName({ value: use.token_id }));
    const shadow = boundTokenId(node, "shadow");
    if (shadow) context.tokenMap.set(shadow, tokenVariableName(shadow));
  }
  if (node.token_bindings) {
    const { gap, padding: padBinding } = node.token_bindings;
    // A local colour wins over the binding, so the variable must not replace it.
    const fill = node.overrides.paint === undefined ? node.token_bindings.fill : null;
    if (fill) {
      const val = resolveTokenValue(document, fill);
      if (val) {
        context.tokenMap.set(fill, tokenVariableName(fill));
        const variable = `var(--lh-token-${escapeCssIdent(fill.value)})`;
        const factor = node.fill_color_opacity;
        lines.push({
          // A drawing is written in `currentColor`, so the variable colors it through the color of its layer.
          property: node.kind === "text" || isNetworkNode(node) ? "color" : "background-color",
          value: factor === undefined ? variable : `color-mix(in srgb, ${variable} ${Number((factor * 100).toFixed(4))}%, transparent)`,
          source: "token",
          tokenId: fill.value,
          // A theme class holds the token alone, so a writer of classes takes the value with its factor.
          ...(factor === undefined ? {} : { plain: paintToCss(resolveNodePaint(document, node, effectiveArtworkTheme(document)))! }),
        });
      } else {
        diags.push({
          ruleId: "UNRESOLVED_TOKEN",
          severity: "warning",
          nodeId: node.id,
          message: `Token binding fill references unresolved token ${fill.value}.`,
        });
      }
    }
    if (gap && writtenAsBefore(node, "gap", document)) {
      context.tokenMap.set(gap, tokenVariableName(gap));
      lines.push({ property: "gap", value: `var(--lh-token-${escapeCssIdent(gap.value)})`, source: "token", tokenId: gap.value });
    }
    if (padBinding && writtenAsBefore(node, "padding", document)) {
      context.tokenMap.set(padBinding, tokenVariableName(padBinding));
      lines.push({
        property: "padding",
        value: `var(--lh-token-${escapeCssIdent(padBinding.value)})`,
        source: "token",
        tokenId: padBinding.value,
      });
    }
  }
  const written = withVariables(lines, node, document, (id) => context.tokenMap.set(id, tokenVariableName(id)));
  // A width that is a variable stays one in the room of the stroke.
  return withStrokeRoom(written, variables ? withAppearanceVariables(node, document, modesAt(document, node)) : node, parent);
}

/** A path drawn on a grid to fit its box, which is what an icon is. */
const isIconDrawing = (node: Node): boolean => isNetworkNode(node) && drawingBoxOf(node.surface) !== undefined;

/**
 * How the `<svg>` of a layer speaks: an icon with a label is a picture with that name; every other drawing
 * is decoration.
 */
function drawingLabel(node: Node): string | undefined {
  if (!isIconDrawing(node) || node.accessibility?.decorative) return undefined;
  return spokenName(node) ?? iconOf(node)?.label;
}

/**
 * What the element of a layer and the `<svg>` in it say. The record of a drawing in a plain box is what the
 * drawing itself says; else the element says it, and the drawing keeps the label of its icon.
 */
function voice(node: Node, tag: string, drawing: boolean, document: Document, diags: ExportDiagnostic[]): { spoken: Spoken; drawingName: string | undefined } {
  const role = node.element?.role;
  const onDrawing = drawing && tag === "div" && role === undefined;
  // Of a drawing that speaks itself, only being the chosen one is a matter of the element.
  const asked = onDrawing ? { ...node, accessibility: node.accessibility?.selected ? { selected: true as const } : undefined } : node;
  const spoken = spokenOf(asked, { tag, role, content: () => holdsContent(node, document) }, diags);
  const own = isIconDrawing(node) ? iconOf(node)?.label : undefined;
  const drawingName = node.accessibility?.decorative ? undefined : onDrawing ? (spokenName(node) ?? own) : own;
  return { spoken, drawingName };
}

/** The color token that colors a drawing, and its value there; null when the layer's own color does. */
function drawingToken(node: Node, document: Document): { id: Id; value: string } | null {
  const id = node.overrides.paint === undefined ? node.token_bindings?.fill : null;
  const value = id ? resolveTokenValue(document, id, modesAt(document, node)) : null;
  return id && value ? { id, value } : null;
}

/**
 * The color of a drawing in React: the variable beside its value. No element says its mode there, so the variable is
 * that of the default modes, and a drawing that has another value where it stands says the value alone.
 */
function reactDrawingColor(bound: { id: Id; value: string }, node: Node, document: Document): string {
  const color = resolveTokenValue(document, bound.id) === bound.value ? `var(--lh-token-${escapeCssIdent(bound.id.value)}, ${bound.value})` : bound.value;
  const factor = node.fill_color_opacity;
  return factor === undefined ? color : `color-mix(in srgb, ${color} ${Number((factor * 100).toFixed(4))}%, transparent)`;
}

/** The drawing of a network node with its diagnostics, or null for every other node. */
function networkDrawing(node: Node, context: ExportContext, diags: ExportDiagnostic[]): string | null {
  if (!isNetworkNode(node)) return null;
  let shown = node;
  let ink: string | undefined;
  // A drawing takes its color from the paint, which a token or an override may have set.
  if (node.token_bindings?.fill || node.overrides.paint !== undefined) shown = { ...node, paint: resolveNodePaint(context.document, node, effectiveArtworkTheme(context.document)) };
  if (drawingToken(node, context.document)) ink = "currentColor";
  const drawn = networkSvg(shown, imageFillUrl, context.options.rasterFills, ink);
  diags.push(...drawn.diagnostics);
  for (const ref of new Set(drawn.assetRefs)) {
    diags.push({
      ruleId: "ASSET_NOT_EMBEDDED",
      severity: "warning",
      nodeId: node.id,
      message: `Asset ${ref} is referenced but not embedded in this export.`,
      suggestion: "Use provenance entry to copy or link the asset in the target project.",
    });
  }
  return drawn.inner;
}

/** Placement of the drawing: node-local px from the box corner, free to paint outside the box. */
const NETWORK_SVG_STYLE = { position: "absolute", left: "0", top: "0", overflow: "visible", pointerEvents: "none" } as const;

/** What neither exporter can write for a layer, whatever its style. */
function reportUnsupported(node: Node, diags: ExportDiagnostic[]): void {
  if (node.asset_ref) {
    diags.push({
      ruleId: "ASSET_NOT_EMBEDDED",
      severity: "warning",
      nodeId: node.id,
      message: `Asset ${node.asset_ref} is referenced but not embedded in this export.`,
      suggestion: "Use provenance entry to copy or link the asset in the target project.",
    });
  }

  if (!isSupportedKind(node.kind)) {
    diags.push({
      ruleId: "UNSUPPORTED_NODE_KIND",
      severity: "warning",
      nodeId: node.id,
      message: `Node kind "${node.kind}" is not supported for export. Rendered as generic div.`,
      suggestion: "Use frame, group, rect, ellipse, text, image, or instance.",
    });
  }

  if (!isExportableLayout(node.layout)) {
    diags.push({
      ruleId: "UNSUPPORTED_LAYOUT_KIND",
      severity: "warning",
      nodeId: node.id,
      message: `Layout kind "${node.layout.kind}" is not supported for export. Rendered as block.`,
      suggestion: "Use none, row, column, wrap, or grid layout with a column count.",
    });
  }
}

/** What an element holds beside its layers, as HTML. */
interface HtmlContent {
  html: string;
  rules: string[];
  element?: string;
  /** Only letters without a meaning: nothing in it is read out. */
  hidden?: boolean;
}

/** A drawing of a network layer as HTML, with the ground it blurs. */
function drawingHtml(node: Node, drawing: string, glass: Glass, drawingName: string | undefined): string {
  const style = inlineStyle({ ...NETWORK_SVG_STYLE, ...glass.drawing });
  const ground = Object.keys(glass.ground).length > 0 ? `<span aria-hidden="true" style="${inlineStyle(glass.ground)}"></span>` : "";
  const frame = Object.entries(drawingFrame(node)).map(([key, value]) => `${key}="${value}"`).join(" ");
  const spoken = drawingName ? `role="img" aria-label="${escapeHtml(drawingName)}"` : 'aria-hidden="true"';
  return `${ground}<svg ${frame} ${spoken} style="${style}">${drawing}</svg>`;
}

/** The words and the drawing of one layer; `glass` is what its declarations took from the drawing. */
function ownHtml(node: Node, document: Document, context: ExportContext, diags: ExportDiagnostic[], glass: Glass, drawingName?: string, insideSelf = false): HtmlContent {
  const text = node.text && "characters" in node.text ? textHtml(node, document, context, diags, insideSelf) : undefined;
  const drawing = networkDrawing(node, { ...context, document }, diags);
  const name = drawing === null ? undefined : (drawingName ?? drawingLabel(node));
  return {
    html: `${drawing === null ? "" : drawingHtml(node, drawing, glass, name)}${text?.html ?? ""}`,
    rules: text?.rules ?? [],
    ...(text?.element ? { element: text.element } : {}),
    ...(text?.hidden ? { hidden: true } : {}),
  };
}

/** Whether an element is left out for a screen reader: letters without a meaning in every look, and nothing to name or to press. */
function saysNothing(node: Node, contents: readonly { hidden?: boolean }[], label: string | null, looks: Looks<unknown> | undefined): boolean {
  const id = node.id.value;
  return label === null && !looks?.named.has(id) && !looks?.controls.has(id) && contents.every((content) => content.hidden);
}

const elementSelector = (id: string): string => `.lh-id-${escapeCssIdent(id)}`;

/** The selector the rules of the looks name an element by: the class it shares with its copies, or its own. */
const lookSelector = (looks: Looks<unknown> | undefined) => (id: string): string => {
  const shared = looks?.shared.get(id);
  return shared ? `.${shared}` : elementSelector(id);
};

/** The element of a control, and what says on it what it is and whether it can be used. */
function controlElement(own: string, control: ExportControl, nested: boolean): { tag: string; attributes: Record<string, string> } {
  // HTML closes a button before a button in it, and a link before a link: the inner one says its role instead.
  const tag = nested ? "div" : own;
  const attributes: Record<string, string> = {};
  if (tag !== own) attributes.role = own === "a" ? "link" : "button";
  if (tag === "button") {
    if (control.disabled) attributes.disabled = "";
  } else {
    if (control.disabled) attributes["aria-disabled"] = "true";
    // A link or a button that is not an element of its kind is reached by the keys only with a tab index; so is a
    // layer without a role that draws a focus look.
    if (tag === "a" || attributes.role || control.states.includes("focus")) attributes.tabindex = control.disabled ? "-1" : "0";
  }
  // Safari on a phone draws `:active` only on an element that listens for touches.
  if (control.states.includes("pressed")) attributes.ontouchstart = "";
  return { tag, attributes };
}

/** How the declarations of one node reach the page: classes for its element and rules for the style sheet. */
export type NodeRuleWriter = (node: Node, lines: NodeCssLine[], diags: ExportDiagnostic[], context: ExportContext) => { classes: string; css: string };

/** What a browser gives an element of its own; one rule of the page takes it away, so the rules of the layers need not. */
const RESET: ReadonlySet<string> = new Set(["box-sizing: border-box", "margin: 0", "padding: 0", "border: 0"]);
const RESET_CSS = `.lh-document * { ${[...RESET].join("; ")}; }\n`;

/** The rule of a node as text, without what the reset of the page says already. */
function ruleText(selector: string, lines: readonly NodeCssLine[]): string {
  const own = lines.map((line) => `${line.property}: ${line.value}`).filter((line) => !RESET.has(line));
  return [`${selector} {`, ...own.map((line) => `  ${line};`), "}"].join("\n");
}

/** The HTML export: one rule per node. */
const oneRulePerNode: NodeRuleWriter = (node, lines) => {
  const className = cssClassName(node);
  return { classes: className, css: ruleText(`.${className}`, lines) };
};

function exportNode(
  node: Node,
  document: Document,
  context: ExportContext,
  parent: Node | null = null,
  shownByRange: ReadonlySet<string> = new Set(),
  writeRule: NodeRuleWriter = oneRulePerNode,
  insideControl = false,
): { html: string; css: string; diagnostics: ExportDiagnostic[] } {
  const diags: ExportDiagnostic[] = [];
  const cssRules: string[] = [];
  const emittedLayerLink = emittedLinkOf(node, context, diags, insideControl);
  const insideSelf = insideControl || isInteractive(node) || emittedLayerLink !== undefined;

  reportUnsupported(node, diags);

  const beside: ExtraRule[] = [];
  const filters: string[] = [];
  const glass: Glass = { ground: {}, drawing: {} };
  const lines = nodeCssLines(node, parent, document, context, diags, beside, filters, glass);
  diags.push(...variableReports(node, document, lines));
  const rule = writeRule(node, lines, diags, context);
  if (rule.css) cssRules.push(rule.css);
  cssRules.push(...beside.flatMap((item) => extraRuleText(node, item).split("\n")));

  let childrenHtml = "";
  const aroundWithin = context.within;
  context.within = withinLayer(node, aroundWithin);
  if (emittedLayerLink) context.within = { ...context.within, link: true };
  for (const childId of node.children) {
    const child = nodesById(document).get(childId.value);
    if (child) {
      const result = exportNode(child, document, context, node, shownByRange, writeRule, insideSelf);
      childrenHtml += result.html;
      for (const line of result.css.split("\n")) {
        if (line.trim()) cssRules.push(line);
      }
      diags.push(...result.diagnostics);
    }
  }
  context.within = aroundWithin;

  // Under looks a layer can hold other words or another drawing: each stands once, and the rules show one.
  const looks = context.looks as Looks<HtmlContent> | undefined;
  const baseTag = tagOf(node);
  const { spoken, drawingName } = voice(node, baseTag, isNetworkNode(node), document, diags);
  const variants = looks?.contents.get(node.id.value) ?? [ownHtml(node, document, context, diags, glass, drawingName, insideSelf)];
  cssRules.push(...variants.flatMap((variant) => variant.rules).flatMap((item) => item.split("\n")));
  let innerHtml = variants.length > 1 ? variants.map((variant, index) => `<span class="lh__w lh__w${index}">${variant.html}</span>`).join("") : variants[0]!.html;
  innerHtml += childrenHtml;
  const element = variants.find((variant) => variant.element)?.element;
  const allFilters = [...filters, ...(looks?.filtersOf(node.id.value) ?? [])];
  if (allFilters.length > 0) {
    innerHtml = `<svg width="0" height="0" aria-hidden="true" style="position:absolute">${allFilters.join("")}</svg>${innerHtml}`;
  }

  const around = emittedLayerLink !== undefined && !directLayerLink(node);
  const control = looks?.controls.get(node.id.value);
  const written = placedElement(node, control, element, context);
  const tag = emittedLayerLink !== undefined ? (around ? written.tag : "a") : written.tag;
  const role = written.attributes.role ?? node.element?.role ?? spoken.role;
  const empty = !hasWords(node, document);
  const linked = emittedLayerLink !== undefined && !around;
  const newTab = emittedLayerLink?.newTab === true;
  const noteText = newTab ? newTabNote(context.language ?? "en").text : "";
  const emptyName = emittedLayerLink ? nameOfEmptyLink(node, emittedLayerLink) : node.name;
  const ariaLabel =
    spoken.label !== undefined
      ? spoken.label
      : !looks?.named.has(node.id.value) && needsName(node, tag, linked) && empty && !(spoken.hidden && !emittedLayerLink)
        ? emptyName
        : null;
  // A link is heard even when its layer is artwork: only what is drawn inside it is decoration.
  const hidden = !emittedLayerLink && (spoken.hidden || (ariaLabel === null && saysNothing(node, variants, null, looks)));
  const extraAttrs = Object.entries(written.attributes)
    .filter(([name]) => name !== "role")
    .map(([name, value]) => ` ${name}="${value}"`)
    .join("");
  const directLabel = linked && newTab && ariaLabel !== null ? `${ariaLabel}${noteText}` : ariaLabel;
  const anchor = context.siteLinks?.targetAnchor(node.id.value);
  const roleAttrs =
    (anchor !== undefined && !around ? ` id="${escapeHtml(anchor)}"` : "") +
    (tag === "button" ? ` type="${node.element?.submit ? "submit" : "button"}"` : "") +
    (role ? ` role="${escapeHtml(role)}"` : "") +
    (tag === "a" && !control && !written.attributes.tabindex && !emittedLayerLink ? ' tabindex="0"' : "") +
    extraAttrs +
    (directLabel === null ? "" : ` aria-label="${escapeHtml(directLabel)}"`) +
    (hidden ? ' aria-hidden="true"' : "") +
    (spoken.selected ? ' aria-selected="true"' : "");
  const modeAttrs = modeWords(context, node.modes, () => modesAt(document, node));
  const language = cjkLanguageOfNode(node, document);
  const shown = shownByRange.has(node.id.value) || (looks?.layers.has(node.id.value) ?? false);
  const shared = looks?.shared.get(node.id.value);
  const classes = `${nodeToHtmlClass(node, shown)} ${escapeHtml(rule.classes)}${shared ? ` ${shared}` : ""}`;
  if (!emittedLayerLink) {
    const html = `<${tag}${roleAttrs}${modeAttrs}${language ? ` lang="${language}"` : ""} class="${classes}">${innerHtml}</${tag}>`;
    return { html, css: cssRules.join("\n"), diagnostics: diags };
  }
  context.usedSiteLinkReset = true;
  const linkAttrs = ` href="${escapeHtml(emittedLayerLink.href)}"${newTab ? ' target="_blank" rel="noopener"' : ""}`;
  if (!around) {
    const linkNote = newTab && ariaLabel === null ? newTabPhraseHtml(context) : "";
    const html = `<a${linkAttrs}${roleAttrs}${modeAttrs}${language ? ` lang="${language}"` : ""} class="${classes} lh-site-link">${innerHtml}${linkNote}</a>`;
    return { html, css: cssRules.join("\n"), diagnostics: diags };
  }
  const innerRaw = spoken.label ?? (!hasWords(node, document) ? nameOfEmptyLink(node, emittedLayerLink) : undefined);
  const innerName = newTab && innerRaw !== undefined ? `${innerRaw}${noteText}` : innerRaw;
  const innerLabelled = innerName !== undefined;
  const linkNote = newTab && !innerLabelled ? newTabPhraseHtml(context) : "";
  const innerAttributes =
    (anchor !== undefined ? ` id="${escapeHtml(anchor)}"` : "") +
    (innerLabelled ? ` aria-label="${escapeHtml(innerName!)}"` : "");
  const link = `<a${linkAttrs}${innerAttributes} class="${classes} lh-site-link">${innerHtml}${linkNote}</a>`;
  // A heading or landmark keeps its tag around the link; display:contents keeps the layout.
  const html = `<${tag}${roleAttrs}${modeAttrs}${language ? ` lang="${language}"` : ""} style="display:contents">${link}</${tag}>`;
  return { html, css: cssRules.join("\n"), diagnostics: diags };
}

/** Whether words, controls or pictures with a name stand in the layer, which a screen reader would lose in a picture. */
export function holdsContent(node: Node, document: Document): boolean {
  if (node.text && "characters" in node.text && textCharacters(node.text).trim() && !onlyPrivateLetters(textCharacters(node.text))) return true;
  const inside = new Set(node.children.map((child) => child.value));
  if (inside.size === 0) return false;
  return document.manifest.pages.some((page) =>
    page.nodes.some((child) => {
      if (!inside.has(child.id.value) || !child.visible) return false;
      const tag = tagOf(child);
      return tag === "button" || tag === "a" || spokenName(child) !== undefined || !!drawingLabel(child) || holdsContent(child, document);
    }),
  );
}

/** Whether the layer or what is shown in it has words, or a picture with a name. */
function hasWords(node: Node, document: Document): boolean {
  if (node.text && "characters" in node.text && textCharacters(node.text).trim() && !onlyPrivateLetters(textCharacters(node.text))) return true;
  if (drawingLabel(node) || spokenName(node) !== undefined) return true;
  const inside = new Set(node.children.map((child) => child.value));
  if (inside.size === 0) return false;
  return document.manifest.pages.some((page) => page.nodes.some((child) => inside.has(child.id.value) && child.visible && hasWords(child, document)));
}

/** Whether an empty layer takes its name as its label: a button or a link. */
function needsName(node: Node, tag: string, linked = false): boolean {
  if (linked && tag === "a") return true;
  if (node.element?.tag) return tag === "button" || tag === "a";
  return tag === "button" || tag === "a" || node.semantic_role === "button" || node.semantic_role === "link";
}

function rootNodes(page: Page): Node[] {
  const own = new Map(page.nodes.map((node) => [node.id.value, node]));
  return page.ordered_root_ids.flatMap((rootId) => own.get(rootId.value) ?? []);
}

function collectAllRootNodes(document: Document): Node[] {
  return document.manifest.pages.flatMap(rootNodes);
}

/**
 * The rules for the places something links to that a width range hides, themselves or with a layer around them: see
 * `hiddenTargets.ts`. Only where the media rules of the range are written at all.
 */
function hiddenTargetCss(document: Document, context: ExportContext, selector: (node: Node) => string): string {
  const ranges = document.manifest.breakpoints ?? [];
  if (ranges.length === 0 || !context.siteLinks) return "";
  const blocks: string[] = [];
  for (const range of ranges) {
    const rules = new Set<string>();
    for (const page of document.manifest.pages) {
      const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
      for (const node of page.nodes) {
        const anchor = context.siteLinks.targetAnchor(node.id.value);
        if (anchor === undefined) continue;
        const chain: Node[] = [];
        for (let at: Node | undefined = node; at && chain.length <= page.nodes.length; at = at.parent_id ? byId.get(at.parent_id.value) : undefined) chain.push(at);
        // A frame that does not fill the width keeps its values: nothing in it is hidden by a media rule.
        if (chain.at(-1)!.size_mode[0] !== "fill") continue;
        const hidden = chain.filter((item) => !nodeForRange(item, range.id.value).visible);
        if (hidden.length === 0) continue;
        for (const item of hidden) rules.add(`  ${selector(item)} { display: block !important; ${COLLAPSED} }`);
        rules.add(`  ${landsAtTop(anchor)}`);
      }
    }
    if (rules.size > 0) blocks.push([`@media ${mediaQuery(range.min_width, range.max_width)} {`, ...rules, "}"].join("\n"));
  }
  return blocks.length > 0 ? `${blocks.join("\n")}\n` : "";
}

/** The media rules with those of the hidden link targets after them, which have the last word. */
const withHiddenTargets = (responsive: ResponsiveCss, hidden: string): ResponsiveCss => (hidden === "" ? responsive : { ...responsive, css: responsive.css + hidden });

/**
 * The elements around the letters of a text whose margins follow its sizes (a trim, what painted letters
 * reach past the box): the range that resizes the text resizes them too.
 */
function textBoxParts(document: Document, context: ExportContext, selector: (node: Node) => string): PartsOf {
  return (node) => {
    if (node.kind !== "text" || !node.text) return new Map();
    const written = prettyNode(node);
    const wrappers = wrappersOf(written, document, context, writtenTrim(written, document, context, []));
    const name = cssClassName(node);
    const parts = new Map(wrappers.map((wrapper) => [`.${name}__${wrapper.name}`, new Map(Object.entries(wrapper.style).map(([key, value]) => [toCssProperty(key), value]))]));
    const typography = resolveNodeTypography(document, node, effectiveArtworkTheme(document));
    const font = textFont(node, typography, document.fonts);
    const scripts = font ? scriptVariables(node, font.size) : new Map<string, string>();
    if (scripts.size > 0) parts.set(selector(node), scripts);
    return parts;
  };
}

/** Layers that only a media rule draws, for what a page has to bring with it. */
const alternativeNodes = ({ alternatives }: ExportExpansion): Node[] => [...alternatives.values()].flatMap((byLayer) => [...byLayer.values()]);

/** Media rules of the HTML export: the same declarations as the base rules, per width range. */
function htmlResponsiveCss(document: Document, context: ExportContext, alternatives?: ExportExpansion["alternatives"]): ResponsiveCss {
  const selector = (node: Node) => `.${cssClassName(node)}`;
  const responsive = responsiveCss(
    document,
    (node, parent, diags, frame) =>
      new Map(nodeCssLines(node, parent, document, context, diags, undefined, undefined, undefined, frame).map((line) => [line.property, line.value])),
    selector,
    false,
    textBoxParts(document, context, selector),
    alternatives,
  );
  return withHiddenTargets(responsive, hiddenTargetCss(document, context, selector));
}

/** React styles are inline, so its media rules target the node class with `!important`. */
function reactResponsiveCss(document: Document, context: ExportContext, alternatives: ExportExpansion["alternatives"]): ResponsiveCss {
  const selector = (node: Node) => `.lh-id-${escapeCssIdent(node.id.value)}`;
  const responsive = responsiveCss(
    document,
    (node, parent, diags, frame) =>
      new Map(
        nodeStyle(node, parent, document, diags, context.options.rasterFills, context.options.fontMetrics, undefined, undefined, undefined, false, context.options.cutTexts, context.options.animatedPictures, frame).map(([key, value]) => [toCssProperty(key), value]),
      ),
    selector,
    true,
    textBoxParts(document, context, selector),
    alternatives,
  );
  return withHiddenTargets(responsive, hiddenTargetCss(document, context, selector));
}

const interactiveKind = (node: Node): "a" | "button" | null => {
  const tag = tagOf(node);
  return tag === "a" || tag === "button" ? tag : null;
};

/** Gives the looks of the HTML export: the same declarations and the same contents as for the page at rest. */
function htmlLooks(plan: StatePlan, context: ExportContext, languages: readonly (string | undefined)[]): Looks<HtmlContent> {
  return looksOf(plan, context, interactiveKind, escapeHtml, (name) => `<span class="lh__name">${name}</span>`, languages, {
    declarations: (layer, extras, filters, diags) => {
      const lines = nodeCssLines(layer.node, layer.parent, layer.document, context, diags, extras, filters);
      diags.push(...variableReports(layer.node, layer.document, lines));
      return lines.map((line): [string, string] => [line.property, line.value]);
    },
    content: (node, document, diags) => {
      const glass: Glass = { ground: {}, drawing: {} };
      nodeStyle(node, null, document, [], context.options.rasterFills, context.options.fontMetrics, undefined, undefined, glass, false, context.options.cutTexts, context.options.animatedPictures);
      const written = ownHtml(node, document, context, diags, glass, undefined, isInteractive(node) || node.link?.to !== undefined);
      return { written, key: `${written.html}\n${written.rules.join("\n")}` };
    },
    named: (written, extra) => ({ ...written, html: `${written.html}${extra}` }),
    renamed: (written, from, to) => ({ ...written, rules: written.rules.map((rule) => rule.replace(from, to)) }),
  });
}

/** `:root` token variables plus the document box and responsive rules; call after the node walk filled `tokenMap`. */
function buildBaseCss(document: Document, context: ExportContext): string {
  return tokenVariablesCss(document, context) + documentBoxCss(document);
}

function tokenVariablesCss(document: Document, context: ExportContext): string {
  let variables = "";
  const written = new Set<string>();
  for (const [tid] of context.tokenMap) {
    if (written.has(tid.value)) continue;
    written.add(tid.value);
    const token = document.tokens.find((t) => t.id.value === tid.value);
    if (token) {
      const val = resolveTokenValue(document, tid);
      if (val) variables += `  ${tokenVariableName(tid)}: ${val};\n`;
    }
  }
  const root = variables ? `:root {\n${variables}}\n` : "";
  const modes = context.modes;
  if (!modes) return root;
  const declared = [...written].filter((id) => modes.used.has(id));
  return (
    root +
    modeRules(modes.axes, modes.said, declared, (id, choice) => {
      const value = resolveTokenValue(document, { value: id }, choice);
      return value ? `  ${tokenVariableName({ value: id })}: ${value};\n` : null;
    })
  );
}

/**
 * How large an exported page is. Roots are absolutely positioned, so the document box would collapse to 0 height.
 * It spans the visible roots' extent from the page's corner (hidden roots take no space).
 */
export function exportedPageSize(page: Page): { width: number; height: number } {
  const origin = pageOrigin(page);
  const roots = rootNodes(page)
    .filter((root) => root.visible)
    .map((root) => ({ ...onPage(root, origin), width: root.geometry.width, height: root.geometry.height }));
  return {
    width: Math.ceil(Math.max(0, ...roots.map((root) => root.x + root.width))),
    height: Math.ceil(Math.max(0, ...roots.map((root) => root.y + root.height))),
  };
}

function documentBoxCss(document: Document): string {
  const sizes = document.manifest.pages.map((page) => {
    const { width, height } = exportedPageSize(page);
    const size = `width: ${width}${CSS_UNIT}; height: ${height}${CSS_UNIT};`;
    const { left, top } = roomBefore(page);
    // A stroke or a shadow at the top or left edge of the page is not cut off.
    return left || top ? `${size} max-width: calc(100% - ${left}${CSS_UNIT}); margin: ${top}${CSS_UNIT} 0 0 ${left}${CSS_UNIT};` : size;
  });
  const single = pageClass(document, 0) === null;
  return [
    // The page starts at the window's corner, not 8px inside it (the browser's default body margin).
    // macOS draws letters heavier than the editor does unless it is told not to.
    "body { margin: 0; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }",
    `.lh-document { position: relative; ${single ? `${sizes[0] ?? ""} ` : ""}max-width: 100%; }`,
    ...(single ? [] : sizes.map((size, index) => `.${pageClass(document, index)} { ${size} }`)),
    ".lh-hidden { display: none !important; }",
    LETTERS_CSS,
    "@media (max-width: 768px) {",
    "  .lh-document > * { max-width: 100%; }",
    "  .lh-document img { max-width: 100%; height: auto; }",
    "}",
    "",
  ].join("\n");
}

export interface HtmlParts {
  /** The document with its instances expanded. */
  document: Document;
  /** The `<body>` content of each page, in document order. */
  bodies: string[];
  /** Rules that load the font files the export brings. */
  fontCss: string;
  /** `:root` variables of the tokens. */
  tokenCss: string;
  /** Rules for the modes said on elements, for variables named and valued by `declare`; empty without modes. */
  modeCss: (declare: (tokenId: string, choice: ModeChoice) => string | null) => string;
  /** The page's box and helper classes. */
  boxCss: string;
  /** Rules of the nodes, as the writer made them. */
  nodeCss: string;
  /** Media rules of the width ranges; they come after the rules of the nodes. */
  responsiveCss: string;
  /** The rules of the looks of the controls, which come after everything else; empty where nothing draws one. */
  stateRules: StateRule[];
  /** What the page at rest needs for the looks. */
  lookCss: string;
  stateWords: RuleWords;
  diagnostics: ExportDiagnostic[];
  provenance: ExportProvenance[];
}

/** Gives `context` the modes of `document`, when it has any; every `ExportContext` gets them alike. */
function modesOf(document: Document, context: ExportContext, also: readonly Node[] = []): void {
  const axes = modeAxes(document);
  if (axes.names.size > 0) context.modes = { axes, used: usedTokens(withLookNodes(document, also)), said: [] };
}

/** The pages of every HTML-based export; they differ only in how a node's declarations are written. */
export function htmlParts(source: Document, options: ExportOptions, writeRule: NodeRuleWriter = oneRulePerNode, languages?: readonly string[], fitsWindow = false, siteLinks?: SiteLinks): HtmlParts {
  const spoken = languages ?? exportPages(source).map((page) => page.lang);
  const links = siteLinks ?? buildSiteLinks(source);
  const expanded = expandForExport(source);
  const planned = planElements(fromPageOrigin(expanded.document), expanded.templateLayers);
  const placed = planned.document;
  const rest = options.format === "html" ? withCaseAsCss(placed) : placed;
  const prepare = (document: Document) => {
    const moved = planElements(lookFromPageOrigin(expanded.document, document), expanded.templateLayers).document;
    return options.format === "html" ? withCaseAsCss(moved) : moved;
  };
  const plan = statePlan(expanded.source, expanded, rest, prepare, expanded.choice);
  const document = plan ? plan.document() : rest;
  const context: ExportContext = {
    document,
    options,
    tokenMap: new Map(),
    componentMap: new Map(),
    cutAtEdge: framesCutAtTheirEdge(document),
    fitsWindow,
    privateLayers: expanded.privateLayers,
    siteLinks: links,
    templateLayers: expanded.templateLayers,
    reportedSiteLinks: new Set(),
    diagnostics: [...expanded.diagnostics, ...planned.diagnostics, ...editorDifferences(expanded, [...(options.fonts ?? []), ...(options.projectFonts ?? [])], options.emojiFont, options.cjkFonts)],
  };

  collectTokens(withLookNodes(document, alternativeNodes(expanded)), context);
  modesOf(document, context, [...(plan?.lookNodes ?? []), ...alternativeNodes(expanded)]);

  // The looks first: a combination of them can bring a layer of its own, which the page then holds.
  const looks = plan ? htmlLooks(plan, context, spoken) : undefined;
  if (looks) {
    context.looks = looks;
    context.diagnostics.push(...looks.diagnostics);
  }
  const merged = plan ? plan.document() : document;
  context.document = merged;
  const responsive = htmlResponsiveCss(merged, context, expanded.alternatives);
  context.diagnostics.push(...responsive.diagnostics);
  context.ranged = (id) => new RegExp(`\\.lh-(id-)?${escapeCssIdent(id)}(?![\\w-])`).test(responsive.css);

  let nodeCss = "";
  const bodies = merged.manifest.pages.map((page, index) => {
    context.language = spoken[index];
    context.pageId = page.id.value;
    const parts: string[] = [];
    for (const root of rootNodes(page)) {
      const result = exportNode(root, merged, context, null, responsive.shownByRange, writeRule);
      parts.push(result.html);
      if (result.css) nodeCss += result.css + "\n";
      context.diagnostics.push(...result.diagnostics);
    }
    const classes = ["lh-document", pageClass(merged, index)].filter(Boolean).join(" ");
    const modes = modeWords(context, page.modes, () => modeChoice(merged.token_collections ?? [], page.modes));
    return [`<div class="${classes}"${modes} id="${escapeHtml(merged.manifest.document_id.value)}">`, ...parts, "</div>"].join("\n");
  });

  const stateWords: RuleWords = { native: (control) => looks?.native(control) ?? false, element: lookSelector(looks), important: false };
  const used = withLookNodes(merged, [...(plan?.lookNodes ?? []), ...alternativeNodes(expanded)]);
  return {
    document: merged,
    bodies,
    fontCss: fontFaceCss(used === merged ? expanded : { document: used }, options),
    tokenCss: tokenVariablesCss(merged, context),
    modeCss: (declare) => (context.modes ? modeRules(context.modes.axes, context.modes.said, [...context.modes.used], declare) : ""),
    // Tailwind has a reset of its own, and its classes say the same for each element.
    boxCss: (options.format === "tailwind" ? "" : RESET_CSS) + documentBoxCss(rest) + (context.usedSiteLinkReset ? SITE_LINK_RESET_CSS : ""),
    nodeCss,
    responsiveCss: responsive.css,
    stateRules: looks?.rules ?? [],
    lookCss: looks?.css ?? "",
    stateWords,
    diagnostics: inStoredIds(context.diagnostics, withAdded(expanded, plan)),
    provenance: collectProvenance(used),
  };
}

/** A complete page. `head` is what brings the styles. */
export function htmlPage({ title, lang, meta }: { title: string; lang: string; meta?: PageHeadMeta }, head: string[], body: string): string {
  const tags: string[] = [];
  if (meta?.description !== undefined) tags.push(`<meta name="description" content="${escapeHtml(meta.description)}">`);
  if (meta?.robotsNoindex) tags.push(`<meta name="robots" content="noindex">`);
  if (meta?.ogTitle !== undefined) tags.push(`<meta property="og:title" content="${escapeHtml(meta.ogTitle)}">`);
  if (meta?.ogDescription !== undefined) tags.push(`<meta property="og:description" content="${escapeHtml(meta.ogDescription)}">`);
  if (meta?.ogType !== undefined) tags.push(`<meta property="og:type" content="${escapeHtml(meta.ogType)}">`);
  if (meta?.ogUrl !== undefined) tags.push(`<meta property="og:url" content="${escapeHtml(meta.ogUrl)}">`);
  if (meta?.ogImage !== undefined) tags.push(`<meta property="og:image" content="${escapeHtml(meta.ogImage)}">`);
  if (meta?.icon !== undefined) tags.push(`<link rel="icon" href="${escapeHtml(meta.icon)}">`);
  if (meta?.canonical !== undefined) tags.push(`<link rel="canonical" href="${escapeHtml(meta.canonical)}">`);
  return [
    "<!DOCTYPE html>",
    `<html lang="${lang}">`,
    "<head>",
    "<meta charset=\"UTF-8\">",
    `<meta name="viewport" content="width=device-width, initial-scale=1.0">`,
    `<title>${escapeHtml(title)}</title>`,
    ...tags,
    ...head,
    "</head>",
    "<body>",
    body,
    "</body>",
    "</html>",
  ].join("\n");
}

/** One HTML file and one CSS file per page, first page first. The first page is `index.html`: a web server opens it by itself. */
export function exportHtml(source: Document, options: ExportOptions): ExportResult {
  const pages = exportPages(source);
  const links = buildSiteLinks(source);
  const prepared = options.site ?? EMPTY_PREPARED_SITE;
  const files: ExportResult["files"] = [];
  const found: ExportDiagnostic[] = [];
  for (const [index, page] of pages.entries()) {
    const { bodies, fontCss, tokenCss, boxCss, nodeCss, responsiveCss, lookCss, stateRules, stateWords, diagnostics } = htmlParts(page.document, options, undefined, [page.lang], false, links);
    const css = fontCss + tokenCss + boxCss + nodeCss + responsiveCss + lookCss + rulesCss(stateRules, stateWords);
    const sourcePage = source.manifest.pages[index] ?? page.document.manifest.pages[0]!;
    const head = pageHead(source, sourcePage, page.slug, page.title, prepared);
    // Document text (a font or token name) must not end the style element; in CSS "\/" means "/".
    files.push({ path: `${page.slug}.html`, content: htmlPage({ title: head.title, lang: page.lang, meta: head.meta }, ["<style>", css.replaceAll("</", "<\\/"), "</style>"], bodies[0] ?? "") }, { path: `${page.slug}.css`, content: css });
    found.push(...diagnostics);
  }
  const siteDocs = siteDocumentFiles(
    source,
    pages.map((page, index) => ({ id: source.manifest.pages[index]?.id.value ?? page.document.manifest.pages[0]!.id.value, slug: page.slug, page: source.manifest.pages[index] ?? page.document.manifest.pages[0]! })),
  );
  files.push(...siteDocs.files);
  const diagnostics = uniqueDiagnostics([...found, ...prepared.diagnostics, ...siteDocs.diagnostics, ...(options.site === undefined ? unpreparedSiteNotes(source) : [])]);
  files.push(...iconNoticeFiles(source));
  const siteFiles = [...prepared.files, ...siteDocs.customFiles];

  return {
    format: "html",
    revision: source.manifest.revision,
    documentId: source.manifest.document_id,
    files,
    ...(siteFiles.length > 0 ? { siteFiles } : {}),
    diagnostics,
    provenance: collectProvenance(expandWithLooks(source).document),
    supported: !diagnostics.some((d) => d.severity === "error"),
    generatedAt: new Date().toISOString(),
  };
}

/** What an element holds beside its layers, as the source of a React component. */
interface ReactContent {
  jsx: string;
  rules: string[];
  element?: string;
  /** Only letters without a meaning: nothing in it is read out. */
  hidden?: boolean;
}

/** The words and the drawing of one layer; `glass` is what its declarations took from the drawing. */
function ownReact(node: Node, document: Document, context: ExportContext, diags: ExportDiagnostic[], glass: Glass, drawingName?: string, insideSelf = false): ReactContent {
  const drawing = networkDrawing(node, { ...context, document }, diags);
  let drawn = "";
  if (drawing !== null) {
    const frame = Object.entries(drawingFrame(node)).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join(", ");
    const label = drawingName ?? drawingLabel(node);
    const spoken = label ? `role: "img", "aria-label": ${JSON.stringify(label)}` : '"aria-hidden": true';
    const ground = Object.keys(glass.ground).length > 0 ? `React.createElement("span", { "aria-hidden": true, style: ${JSON.stringify(glass.ground)} }), ` : "";
    drawn = `${ground}React.createElement("svg", { ${frame}, ${spoken}, style: ${JSON.stringify({ ...NETWORK_SVG_STYLE, ...glass.drawing })}, dangerouslySetInnerHTML: { __html: ${JSON.stringify(drawing)} } })`;
  }
  const text = node.text && "characters" in node.text ? textJsx(node, document, context, diags, insideSelf) : undefined;
  return {
    jsx: [text?.jsx, drawn].filter(Boolean).join(", "),
    rules: text?.rules ?? [],
    ...(text?.element ? { element: text.element } : {}),
    ...(text?.hidden ? { hidden: true } : {}),
  };
}

/** An attribute of `controlElement` as a React component says it. */
function reactAttribute(name: string, value: string): string {
  if (name === "disabled") return "disabled: true";
  if (name === "tabindex") return `tabIndex: ${value}`;
  if (name === "ontouchstart") return "onTouchStart: () => {}";
  return `${JSON.stringify(name)}: ${JSON.stringify(value)}`;
}

function exportReactNode(
  node: Node,
  document: Document,
  context: ExportContext,
  parent: Node | null = null,
  insideControl = false,
): { component: string; rules: string[]; diagnostics: ExportDiagnostic[] } {
  const diags: ExportDiagnostic[] = [];
  const rules: string[] = [];
  const emittedLayerLink = emittedLinkOf(node, context, diags, insideControl);
  const insideSelf = insideControl || isInteractive(node) || emittedLayerLink !== undefined;
  reportUnsupported(node, diags);
  diags.push(...variableReports(node, document, null));
  const className = `LH${escapeCssIdent(node.id.value).replaceAll("-", "_")}`;
  const styleProps: string[] = [];
  const beside: ExtraRule[] = [];
  const filters: string[] = [];
  const glass: Glass = { ground: {}, drawing: {} };

  for (const [k, v] of nodeStyle(node, parent, document, diags, context.options.rasterFills, context.options.fontMetrics, beside, filters, glass, false, context.options.cutTexts, context.options.animatedPictures)) {
    styleProps.push(`${k}: ${JSON.stringify(v)}`);
  }
  if (context.cutAtEdge?.has(node.id.value)) styleProps.push(`clipPath: "inset(0)"`);
  rules.push(...beside.map((rule) => extraRuleText(node, rule)));

  // A drawing bound to a color token is drawn in `currentColor`. Like every layer this component has the value
  // itself; beside it stands the variable, which the stylesheet of a React project defines.
  const bound = isNetworkNode(node) ? drawingToken(node, document) : null;
  if (bound) styleProps.push(`color: ${JSON.stringify(reactDrawingColor(bound, node, document))}`);

  const styleObj = `{${styleProps.join(",")}}`;
  // What an <a> takes from the browser is put back to what is around it, unless the layer says it itself.
  const linkDefaults = ['color: "inherit"', 'textDecoration: "none"', 'font: "inherit"'].filter((item) => !styleProps.some((own) => own.startsWith(item.slice(0, item.indexOf(":") + 1))));
  const linkStyleObj = `{${[...linkDefaults, ...styleProps].join(",")}}`;

  let childrenJsx = "";
  let childComponents = "";
  const aroundWithin = context.within;
  context.within = withinLayer(node, aroundWithin);
  if (emittedLayerLink) context.within = { ...context.within, link: true };
  for (const childId of node.children) {
    const child = nodesById(document).get(childId.value);
    if (child) {
      const result = exportReactNode(child, document, context, node, insideSelf);
      const childClassName = `LH${escapeCssIdent(child.id.value).replaceAll("-", "_")}`;
      childrenJsx += `React.createElement(${childClassName}, null), `;
      childComponents += result.component + "\n\n";
      rules.push(...result.rules);
      diags.push(...result.diagnostics);
    }
  }
  context.within = aroundWithin;

  // Under looks a layer can hold other words or another drawing: each stands once, and the rules show one.
  const looks = context.looks as Looks<ReactContent> | undefined;
  const baseTag = tagOf(node);
  const { spoken, drawingName } = voice(node, baseTag, isNetworkNode(node), document, diags);
  const variants = looks?.contents.get(node.id.value) ?? [ownReact(node, document, context, diags, glass, drawingName, insideSelf)];
  const own =
    variants.length > 1
      ? variants.map((variant, index) => `React.createElement("span", { className: "lh__w lh__w${index}" }${variant.jsx ? `, ${variant.jsx}` : ""})`).join(", ")
      : variants[0]!.jsx;
  if (own) childrenJsx = `${own}, ${childrenJsx}`;
  const element = variants.find((variant) => variant.element)?.element;
  const around = emittedLayerLink !== undefined && !directLayerLink(node);
  const control = looks?.controls.get(node.id.value);
  const written = placedElement(node, control, element, context);
  const tag = emittedLayerLink !== undefined ? (around ? written.tag : "a") : written.tag;
  const role = written.attributes.role ?? node.element?.role ?? spoken.role;
  const empty = !hasWords(node, document);
  const linked = emittedLayerLink !== undefined && !around;
  const newTab = emittedLayerLink?.newTab === true;
  const noteText = newTab ? newTabNote(context.language ?? "en").text : "";
  const emptyName = emittedLayerLink ? nameOfEmptyLink(node, emittedLayerLink) : node.name;
  const ariaLabel =
    spoken.label !== undefined
      ? spoken.label
      : !looks?.named.has(node.id.value) && needsName(node, tag, linked) && empty && !(spoken.hidden && !emittedLayerLink)
        ? emptyName
        : null;
  // A link is heard even when its layer is artwork: only what is drawn inside it is decoration.
  const hidden = !emittedLayerLink && (spoken.hidden || (ariaLabel === null && saysNothing(node, variants, null, looks)));
  const directLabel = linked && newTab && ariaLabel !== null ? `${ariaLabel}${noteText}` : ariaLabel;
  const anchor = context.siteLinks?.targetAnchor(node.id.value);
  const classAttr = `lh-node lh-kind-${escapeCssIdent(node.kind)} lh-id-${escapeCssIdent(node.id.value)}${looks?.shared.has(node.id.value) ? ` ${looks.shared.get(node.id.value)}` : ""}`;
  const attrs = [
    `className: "${classAttr}${emittedLayerLink && !around ? " lh-site-link" : ""}"`,
    `style: ${emittedLayerLink && !around ? linkStyleObj : styleObj}`,
    ...(anchor !== undefined && !around ? [`id: ${JSON.stringify(anchor)}`] : []),
    ...(tag === "button" ? [`type: "${node.element?.submit ? "submit" : "button"}"`] : []),
    ...(cjkLanguageOfNode(node, document) ? [`lang: ${JSON.stringify(cjkLanguageOfNode(node, document))}`] : []),
    ...(role ? [`role: ${JSON.stringify(role)}`] : []),
    ...(tag === "a" && !control && !written.attributes.tabindex && !emittedLayerLink ? ["tabIndex: 0"] : []),
    ...Object.entries(written.attributes).filter(([name]) => name !== "role").map(([name, value]) => reactAttribute(name, value)),
    ...(directLabel === null ? [] : [`"aria-label": ${JSON.stringify(directLabel)}`]),
    ...(hidden ? ['"aria-hidden": true'] : []),
    ...(spoken.selected ? ['"aria-selected": true'] : []),
    ...(emittedLayerLink && !around ? [`href: ${JSON.stringify(emittedLayerLink.href)}`, ...(newTab ? [`target: "_blank"`, `rel: "noopener"`] : [])] : []),
  ].join(", ");
  rules.push(...variants.flatMap((variant) => variant.rules));
  const allFilters = [...filters, ...(looks?.filtersOf(node.id.value) ?? [])];
  if (allFilters.length > 0) {
    childrenJsx = `React.createElement("svg", { width: 0, height: 0, "aria-hidden": true, style: { position: "absolute" }, dangerouslySetInnerHTML: { __html: ${JSON.stringify(allFilters.join(""))} } }), ${childrenJsx}`;
  }
  const linkNote = emittedLayerLink && newTab && ariaLabel === null ? `, ${newTabPhraseJsx(context)}` : "";
  const content = childrenJsx || linkNote ? `React.createElement(React.Fragment, null, ${[childrenJsx.replace(/,\s*$/, ""), linkNote.replace(/^, /, "")].filter(Boolean).join(", ")})` : "null";
  let created: string;
  if (!emittedLayerLink) {
    created = `React.createElement("${tag}", { ${attrs} }, ${content})`;
  } else if (!around) {
    context.usedSiteLinkReset = true;
    created = `React.createElement("a", { ${attrs} }, ${content})`;
  } else {
    context.usedSiteLinkReset = true;
    const innerRaw = spoken.label ?? (!hasWords(node, document) ? nameOfEmptyLink(node, emittedLayerLink) : undefined);
    const innerName = newTab && innerRaw !== undefined ? `${innerRaw}${noteText}` : innerRaw;
    const innerLabelled = innerName !== undefined;
    const innerNote = newTab && !innerLabelled ? `, ${newTabPhraseJsx(context)}` : "";
    const innerContent = childrenJsx || innerNote ? `React.createElement(React.Fragment, null, ${[childrenJsx.replace(/,\s*$/, ""), innerNote.replace(/^, /, "")].filter(Boolean).join(", ")})` : "null";
    const innerAttrs = [
      `href: ${JSON.stringify(emittedLayerLink.href)}`,
      ...(newTab ? [`target: "_blank"`, `rel: "noopener"`] : []),
      `className: "${classAttr} lh-site-link"`,
      `style: ${linkStyleObj}`,
      ...(anchor !== undefined ? [`id: ${JSON.stringify(anchor)}`] : []),
      ...(innerLabelled ? [`"aria-label": ${JSON.stringify(innerName)}`] : []),
    ].join(", ");
    const outerAttrs = [
      `style: {display: "contents"}`,
      ...(role ? [`role: ${JSON.stringify(role)}`] : []),
      ...(cjkLanguageOfNode(node, document) ? [`lang: ${JSON.stringify(cjkLanguageOfNode(node, document))}`] : []),
      ...(ariaLabel === null || innerLabelled ? [] : [`"aria-label": ${JSON.stringify(ariaLabel)}`]),
      ...(hidden ? ['"aria-hidden": true'] : []),
      ...(spoken.selected ? ['"aria-selected": true'] : []),
    ].join(", ");
    created = `React.createElement("${tag}", { ${outerAttrs} }, React.createElement("a", { ${innerAttrs} }, ${innerContent}))`;
  }
  const component = `${childComponents}export const ${className} = () => ${created};`;

  return { component, rules, diagnostics: diags };
}

/** Gives the looks of the React export: the same declarations and the same contents as for the page at rest. */
function reactLooks(plan: StatePlan, context: ExportContext, languages: readonly (string | undefined)[]): Looks<ReactContent> {
  const { rasterFills, fontMetrics, cutTexts } = context.options;
  return looksOf(plan, context, interactiveKind, (value) => value, (name) => `React.createElement("span", { className: "lh__name" }, ${JSON.stringify(name)})`, languages, {
    declarations: (layer, extras, filters, diags) => {
      diags.push(...variableReports(layer.node, layer.document, null));
      const lines = nodeStyle(layer.node, layer.parent, layer.document, diags, rasterFills, fontMetrics, extras, filters, undefined, false, cutTexts, context.options.animatedPictures).map(
        ([key, value]): [string, string] => [toCssProperty(key), value],
      );
      if (context.cutAtEdge?.has(layer.node.id.value)) lines.push(["clip-path", "inset(0)"]);
      const bound = isNetworkNode(layer.node) ? drawingToken(layer.node, layer.document) : null;
      if (bound) lines.push(["color", reactDrawingColor(bound, layer.node, layer.document)]);
      return lines;
    },
    content: (node, document, diags) => {
      const glass: Glass = { ground: {}, drawing: {} };
      nodeStyle(node, null, document, [], rasterFills, fontMetrics, undefined, undefined, glass, false, cutTexts, context.options.animatedPictures);
      const written = ownReact(node, document, context, diags, glass, undefined, isInteractive(node) || node.link?.to !== undefined);
      return { written, key: `${written.jsx}\n${written.rules.join("\n")}` };
    },
    named: (written, extra) => ({ ...written, jsx: [written.jsx, extra].filter(Boolean).join(", ") }),
    renamed: (written, from, to) => ({ ...written, rules: written.rules.map((rule) => rule.replace(from, to)) }),
  });
}

/** What the React exports read: the layers with those only a look has, and the looks. Without states, the page. */
function reactParts(source: Document, options: ExportOptions) {
  const expanded = expandForExport(source);
  const planned = planElements(fromPageOrigin(expanded.document), expanded.templateLayers);
  const rest = planned.document;
  const plan = statePlan(expanded.source, expanded, rest, (document) => planElements(lookFromPageOrigin(expanded.document, document), expanded.templateLayers).document, expanded.choice);
  const start = plan ? plan.document() : rest;
  const context: ExportContext = {
    document: start,
    options,
    tokenMap: new Map(),
    componentMap: new Map(),
    cutAtEdge: framesCutAtTheirEdge(start),
    privateLayers: expanded.privateLayers,
    siteLinks: buildSiteLinks(source),
    templateLayers: expanded.templateLayers,
    reportedSiteLinks: new Set(),
    diagnostics: [],
  };
  modesOf(start, context, [...(plan?.lookNodes ?? []), ...alternativeNodes(expanded)]);
  collectTokens(withLookNodes(start, alternativeNodes(expanded)), context);
  const looks = plan ? reactLooks(plan, context, exportPages(source).map((page) => page.lang)) : undefined;
  context.looks = looks;
  context.language = undefined;
  // Writing the looks can add layers that only a combination of them has.
  const document = plan ? plan.document() : rest;
  context.document = document;
  return { expanded, plan, looks, document, context, plannedDiagnostics: planned.diagnostics };
}

/** The style sheet of the looks, for React, whose layers keep their declarations in `style`. */
function reactStateRules(looks: Looks<ReactContent>): string {
  return looks.css + rulesCss(looks.rules, { native: looks.native, element: lookSelector(looks), important: true });
}

export function exportReact(source: Document, options: ExportOptions): ExportResult {
  const { expanded, plan, looks, document, context, plannedDiagnostics } = reactParts(source, options);
  const instanceDiagnostics = [...expanded.diagnostics, ...plannedDiagnostics, ...editorDifferences(expanded, [...(options.fonts ?? []), ...(options.projectFonts ?? [])], options.emojiFont, options.cjkFonts)];
  const used = withLookNodes(document, [...(plan?.lookNodes ?? []), ...alternativeNodes(expanded)]);

  let componentCode = "";
  let besideCss = "";
  let diagnostics: ExportDiagnostic[] = [...instanceDiagnostics];

  const languages = exportPages(source).map((page) => page.lang);
  context.privateLayers = expanded.privateLayers;
  for (const [index, page] of document.manifest.pages.entries()) {
    context.language = languages[index];
    context.pageId = page.id.value;
    for (const root of rootNodes(page)) {
      const result = exportReactNode(root, document, context);
      componentCode += result.component + "\n\n";
      besideCss += result.rules.map((rule) => `${rule}\n`).join("");
      diagnostics.push(...result.diagnostics);
    }
  }

  const tokenContextCode = "import { createContext, useContext } from 'react';\n\nexport const TokenContext = createContext({});\n\n";

  const tsxContent = `import React from 'react';\n${tokenContextCode}${componentCode}`;

  const responsive = reactResponsiveCss(document, context, expanded.alternatives);
  diagnostics.push(...responsive.diagnostics);
  if (looks) diagnostics = uniqueDiagnostics([...diagnostics, ...looks.diagnostics]);
  diagnostics = inStoredIds(diagnostics, withAdded(expanded, plan));
  if (documentSetsSiteSearch(source)) diagnostics = [...diagnostics, siteNote(REACT_SITE_NO_HEAD_MESSAGE, "info")];
  const stylesheet = `Document-${fileNamePart(document.manifest.document_id.value)}.react.css`;
  // The page that takes these components has no other stylesheet of ours, so the rule of the letters comes along.
  const lettersCss = componentCode.includes(`className: "${LETTERS}"`) ? `${LETTERS_CSS}\n` : "";
  const css = fontFaceCss(used === document ? expanded : { document: used }, options) + lettersCss + besideCss + responsive.css + (looks ? reactStateRules(looks) : "");

  const hasErrors = diagnostics.some((d) => d.severity === "error");

  return {
    format: "react",
    revision: document.manifest.revision,
    documentId: document.manifest.document_id,
    files: [
      {
        path: `Document-${fileNamePart(document.manifest.document_id.value)}.tsx`,
        content: css ? `import "./${stylesheet}";\n${tsxContent}` : tsxContent,
      },
      ...(css ? [{ path: stylesheet, content: css }] : []),
      ...iconNoticeFiles(source),
    ],
    diagnostics,
    provenance: collectProvenance(used),
    supported: !hasErrors,
    generatedAt: new Date().toISOString(),
  };
}

export interface NodeCssExport {
  nodeId: string;
  /** Class selector of the rule in the exported stylesheet. */
  selector: string;
  declarations: NodeCssLine[];
  /** The rule exactly as the exported stylesheet contains it. */
  css: string;
  diagnostics: ExportDiagnostic[];
}

/**
 * The CSS rule the HTML export writes for each node, from the same code path as `exportHtml`
 * (no second approximation). Keyed by node id; a node with an unsupported kind still gets its rule.
 */
export function exportNodeCss(source: Document, options: ExportOptions): Map<string, NodeCssExport> {
  const expanded = expandForExport(source);
  const document = planElements(fromPageOrigin(expanded.document), expanded.templateLayers).document;
  // Keyed by the layers of the source document; expanded template layers have no entry of their own.
  const sourceIds = new Set(source.manifest.pages.flatMap((p) => p.nodes.map((n) => n.id.value)));
  const context: ExportContext = { document, options, tokenMap: new Map(), componentMap: new Map(), diagnostics: [] };
  context.language = exportPages(source)[0]?.lang;
  modesOf(document, context);
  collectTokens(document, context);
  const parentOf = new Map<string, Node>();
  const byId = new Map<string, Node>();
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      byId.set(node.id.value, node);
      for (const child of node.children) parentOf.set(child.value, node);
    }
  }
  const out = new Map<string, NodeCssExport>();
  for (const node of byId.values()) {
    if (!sourceIds.has(node.id.value)) continue;
    const diagnostics: ExportDiagnostic[] = [];
    const extras: ExtraRule[] = [];
    const declarations = nodeCssLines(node, parentOf.get(node.id.value) ?? null, document, context, diagnostics, extras);
    const beside = extras.map((rule) => extraRuleText(node, rule));
    const selector = `.${cssClassName(node)}`;
    out.set(node.id.value, {
      nodeId: node.id.value,
      selector,
      declarations,
      css: [ruleText(selector, declarations), ...beside].join("\n"),
      diagnostics,
    });
  }
  return out;
}

/** Reset, token variables and document box of the HTML export, for a React project's stylesheet. */
export function exportBaseCss(source: Document, options: ExportOptions): string {
  const { plan, document, context } = reactParts(source, options);
  // What follows reads the page at rest.
  context.looks = undefined;
  const beside = rulesBesideLayers(document, context);
  const languages = exportPages(source).map((page) => page.lang);
  for (const [index, page] of document.manifest.pages.entries()) {
    context.language = languages[index];
    context.pageId = page.id.value;
    for (const root of rootNodes(page)) exportNode(root, document, context);
  }
  return fontFaceCss({ document: plan ? withLookNodes(document, plan.lookNodes) : document }, options) + buildBaseCss(document, context) + beside + (context.usedSiteLinkReset ? SITE_LINK_RESET_CSS : "");
}

/**
 * The rules React layers need beside their inline style, in the order of the layers. Only layers that
 * can have one are looked at, so a page without them costs one walk.
 */
function rulesBesideLayers(document: Document, context: ExportContext): string {
  const nodes = new Map(document.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node]));
  let css = "";
  const visit = (node: Node, parent: Node | null): void => {
    if (node.surface?.on_content === true || node.surface?.strokes?.some(needsOwnBox)) {
      const beside: ExtraRule[] = [];
      nodeStyle(node, parent, document, [], context.options.rasterFills, context.options.fontMetrics, beside, undefined, undefined, false, context.options.cutTexts, context.options.animatedPictures);
      css += beside.map((item) => `${extraRuleText(node, item)}\n`).join("");
    }
    // The markers and indents of list items, and what only one browser is told about a text with a limit.
    if (node.text && (listItemsOf(node.text).length > 0 || webkitRagged(node, "", isClamped(node, document, context.options.cutTexts)) !== undefined || signRule(node, "", isClamped(node, document, context.options.cutTexts)) !== undefined || webkitSignRule(node, document, context) !== undefined || chromiumSignRule(node, document, context) !== undefined)) {
      css += textJsx(node, document, context, []).rules.map((rule) => `${rule}\n`).join("");
    }
    for (const id of node.children) {
      const child = nodes.get(id.value);
      if (child) visit(child, node);
    }
  };
  for (const root of collectAllRootNodes(document)) visit(root, null);
  return css;
}

/** Per-width media rules for a React project's stylesheet; empty without exported overrides. */
export function exportReactResponsiveCss(source: Document, options: ExportOptions): string {
  const { expanded, document, context } = reactParts(source, options);
  context.language = exportPages(source)[0]?.lang;
  return reactResponsiveCss(document, context, expanded.alternatives).css;
}

/** The rules of the looks of the controls for a React project's stylesheet; empty where nothing draws one. */
export function exportReactStateCss(source: Document, options: ExportOptions): string {
  const { looks } = reactParts(source, options);
  if (!looks) return "";
  // The rules of the words a look adds; those of the words at rest stand with the other rules of the layers.
  const added = [...looks.contents.values()].flatMap((variants) => variants.slice(1)).flatMap((variant) => variant.rules);
  return added.map((rule) => `${rule}\n`).join("") + reactStateRules(looks);
}

/** Names the React export gives the root components, in document order. Roots keep their ids through instance expansion. */
export function reactRootComponentNames(document: Document): string[] {
  return collectAllRootNodes(document).map((root) => `LH${escapeCssIdent(root.id.value).replaceAll("-", "_")}`);
}
