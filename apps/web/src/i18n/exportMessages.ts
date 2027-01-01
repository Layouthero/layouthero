// The export writes its diagnostics in English only. Deliver shows them in the chosen language: each
// rule lists the sentence forms the export writes, and the facts in them (layer, sizes, file) go into
// the translated sentence. The export's own output (codes, messages, files, reports) is not changed.
import { translate, type Locale, type MessageKey } from "./index.ts";

export interface ExportMessage {
  ruleId: string;
  message: string;
}

export interface LayerNames {
  layer: (id: string) => string;
  readable: (text: string) => string;
  /** The ids with a space in them: such an id is not one word of a message. */
  spacedIds?: readonly string[];
}

/** The message with a word in place of every id that has spaces, and the way back from that word to the id. */
function oneWordIds(message: string, ids: readonly string[] = []): { text: string; idOf: (word: string) => string } {
  const held: string[] = [];
  let text = message;
  for (const id of [...ids].sort((a, b) => b.length - a.length)) {
    if (!text.includes(id)) continue;
    text = text.replaceAll(id, `\uE000${held.length}\uE001`);
    held.push(id);
  }
  return { text, idOf: (word) => held[Number(/^\uE000(\d+)\uE001$/.exec(word)?.[1] ?? -1)] ?? word };
}

/** One form of a rule's sentence; the named groups are the parameters of the translation. */
type Form = [pattern: RegExp, key: MessageKey];

const ON = String.raw`on (?:network |path )?(?<layer>\S+)`;
const form = (source: string, key: MessageKey): Form => [new RegExp(`^${source}`), key];

const FORMS: Record<string, Form[]> = {
  ASSET_NOT_EMBEDDED: [
    form(String.raw`Asset (?<asset>\S+) is referenced`, "exportDiag.assetNotEmbedded"),
    form(String.raw`The image file \S+ of layer (?<layer>\S+) is not in this project`, "exportDiag.assetMissing"),
  ],
  ASSET_PHOTO_DATA: [form(String.raw`The image file \S+ of layer (?<layer>\S+) cannot be read to its end`, "exportDiag.assetPhotoData")],
  ASSET_STILL_MISSING: [
    form(String.raw`The first frame of the image file \S+ of layer (?<layer>\S+) cannot be drawn, so it keeps playing`, "exportDiag.stillMissingPlays"),
    form(String.raw`The first frame of the image file \S+ of layer (?<layer>\S+) cannot be drawn, so the packages`, "exportDiag.stillMissingUnchosen"),
  ],
  GRID_SPAN_CLAMPED: [form(String.raw`The layer spans (?<span>\d+) columns; its grid has (?<columns>\d+)`, "exportDiag.gridSpan")],
  PERCENT_OF_HUG: [
    form(String.raw`The parent takes its (?<side>width|height) from its content, so (?<percent>[\d.]+)% of it has no size\. Its last size, (?<size>[\d.]+) px`, "layoutDiag.percentHug"),
    form(String.raw`The parent takes its (?<side>width|height) from its content, so (?<percent>[\d.]+)% of it has no size\. The layer`, "layoutDiag.percentHugMode"),
    form(String.raw`The main frame takes its (?<side>width|height) from its content, so (?<percent>[\d.]+)% of it has no size\. Its last size, (?<size>[\d.]+) px`, "layoutDiag.percentHugMain"),
    form(String.raw`The main frame takes its (?<side>width|height) from its content, so (?<percent>[\d.]+)% of it has no size\. The layer`, "layoutDiag.percentHugMainMode"),
  ],
  UNRESOLVED_TOKEN: [form(String.raw`Token binding (?<property>\S+) references unresolved token (?<token>\S+)\.$`, "exportDiag.tokenUnresolved")],
  TOKEN_NOT_WRITTEN: [form(String.raw`Left out of tokens\.css and tokens\.ts: (?<names>.*)\. tokens\.json`, "exportDiag.tokensLeftOut")],
  TOKEN_MODE_COMBINATIONS: [form(String.raw`Not every combination of modes is written: .* more than (?<count>\d+) combinations`, "exportDiag.modeCombinations")],
  VARIANT_WRITTEN_AS_CHOSEN: [form(String.raw`A variable chooses the variant of instance (?<layer>\S+);`, "exportDiag.variantAsChosen")],
  VARIABLE_CONTENT_STATIC: [form(String.raw`The text of layer (?<layer>\S+) comes from the token "(?<token>.*)";`, "exportDiag.variableContent")],
  VARIABLE_VISIBILITY_STATIC: [form(String.raw`The token "(?<token>.*)" shows or hides layer (?<layer>\S+);`, "exportDiag.variableVisibility")],
  VARIABLE_WRITTEN_AS_VALUE: [form(String.raw`Layer (?<layer>\S+): CSS cannot take (?<property>\S+) from the token "(?<token>.*)",`, "exportDiag.variableAsValue"), form(String.raw`Layer (?<layer>\S+): CSS cannot take this part of the appearance from the token "(?<token>.*)",`, "exportDiag.appearanceAsValue")],
  UNSUPPORTED_NODE_KIND: [form(`Node kind "(?<kind>[^"]*)"`, "exportDiag.nodeKind")],
  UNSUPPORTED_LAYOUT_KIND: [form(`Layout kind "(?<kind>[^"]*)"`, "exportDiag.layoutKind")],
  TAILWIND_TOKEN_NOT_MAPPED: [form(String.raw`Token "(?<token>.*)" \(`, "exportDiag.tailwindToken")],

  SURFACE_NETWORK_IMAGE_SCALE: [form(String.raw`(?:Image fill|The image of stroke) \S+ ${ON} uses the scale mode "(?<scaleMode>\w+)"`, "exportDiag.networkImageScale")],
  SURFACE_NETWORK_ANGULAR: [form(String.raw`(?:Angular gradient|The angular gradient of stroke) \S+ ${ON} has no SVG`, "exportDiag.networkAngular")],
  SURFACE_NETWORK_BLEND_EMPTY: [form(String.raw`Fill \S+ ${ON} blends with a layer below`, "exportDiag.networkBlendEmpty")],
  SURFACE_NETWORK_FILL_ROTATED: [form(String.raw`(?:Network|Path) (?<layer>\S+) is rotated`, "exportDiag.networkFillRotated")],
  SURFACE_NETWORK_FILL_SIZE: [form(String.raw`(?:Network|Path) (?<layer>\S+) has a size that changes; .* for the (?<box>\S+) box`, "exportDiag.networkFillSize")],
  SURFACE_NETWORK_HEAD_SIZE: [form(String.raw`The line (?<layer>\S+) has heads and a size that changes; it is exported for the (?<box>\S+) box`, "exportDiag.networkHeadSize")],

  SURFACE_GRADIENT_ALPHA: [form(`Gradient ${ON} fades`, "exportDiag.gradientAlpha")],
  SURFACE_GRADIENT_ANGLE: [form(`Diagonal linear gradient ${ON} depends`, "exportDiag.gradientAngle")],
  SURFACE_GRADIENT_ANGULAR: [
    form(String.raw`Object (?<layer>\S+) uses an angular gradient.* On a (?<box>\S+) box .* up to (?<degrees>[\d.]+) degrees, so the export draws`, "exportDiag.angularImageFixed"),
    form(String.raw`Object (?<layer>\S+) uses an angular gradient.* On a (?<box>\S+) box .* up to (?<degrees>[\d.]+) degrees\. It is written`, "exportDiag.angularConicFixed"),
    form(String.raw`Object (?<layer>\S+) uses an angular gradient.*, so the export draws`, "exportDiag.angularImageFluid"),
    form(String.raw`Object (?<layer>\S+) uses an angular gradient.*, so the angles`, "exportDiag.angularConicFluid"),
  ],
  SURFACE_GRADIENT_ANGULAR_SCALES: [form(String.raw`The image of the angular gradient ${ON} is (?<box>\S+) px;`, "exportDiag.angularScales")],
  SURFACE_GRADIENT_ANGULAR_RASTER_FAILED: [form(String.raw`The angular gradient fill \S+ ${ON} could not be drawn as an image \((?<reason>.*)\); the export writes`, "exportDiag.angularFailed")],
  SURFACE_FILL_IMAGE_TILE_SCALE: [form(String.raw`Image fill \S+ ${ON} tiles at (?<scale>[\d.]+)x;`, "exportDiag.imageTileScale")],
  SURFACE_FILL_IMAGE_BROKEN: [form(String.raw`(?:Image fill|The image of stroke) \S+ ${ON} points to a broken asset`, "exportDiag.imageBroken")],
  SURFACE_FILL_IMAGE_OPACITY: [form(String.raw`Image fill \S+ ${ON} has opacity (?<opacity>[\d.]+);`, "exportDiag.imageOpacity")],
  SURFACE_FILL_BLEND_ALPHA: [form(String.raw`Fill \S+ ${ON} uses blend "(?<blend>[^"]*)"`, "exportDiag.fillBlendAlpha")],
  SURFACE_BLEND_UNKNOWN: [
    form(String.raw`Unknown blend mode "(?<blend>[^"]*)".*\(fill \S+ on (?<layer>\S+)\);`, "exportDiag.blendUnknownFill"),
    form(String.raw`Unknown blend mode "(?<blend>[^"]*)".*\((?<layer>\S+)\);`, "exportDiag.blendUnknownLayer"),
  ],
  SURFACE_BLEND_GROUP: [form(String.raw`Group (?<layer>\S+) blends each child`, "exportDiag.blendGroup")],
  SURFACE_BLEND_ISOLATED: [form(String.raw`Layer (?<layer>\S+) blends only with what is inside (?<other>\S+) in the export`, "exportDiag.blendIsolated")],
  SURFACE_STROKE_VECTOR: [form(String.raw`Stroke on vector (?<layer>\S+) follows`, "exportDiag.strokeVector")],
  SURFACE_STROKE_DASH: [
    form(String.raw`Stroke \S+ ${ON} has the dash pattern \[(?<pattern>[^\]]*)\]`, "exportDiag.strokeDash"),
    form(String.raw`Stroke \S+ ${ON} is dashed and painted`, "exportDiag.strokeDashPainted"),
  ],
  SURFACE_STROKE_LIMIT: [form(String.raw`Layer (?<layer>\S+) has (?<count>\d+) strokes of chosen sides`, "exportDiag.strokeLimit")],
  SURFACE_STROKE_CLIPPED_OUTSIDE: [form(String.raw`Stroke \S+ ${ON} lies outside a frame`, "exportDiag.strokeClipped")],
  SURFACE_STROKE_ORDER: [form(String.raw`On (?<layer>\S+) a plain stroke lies over`, "exportDiag.strokeOrder")],
  SURFACE_STROKE_TEXT_ONE: [form(String.raw`Text (?<layer>\S+) has (?<count>\d+) outlines;`, "exportDiag.textOutlines")],
  SURFACE_STROKE_TEXT_PAINT: [form(String.raw`The outline of text (?<layer>\S+) is painted`, "exportDiag.textOutlinePaint")],
  SURFACE_STROKE_TEXT_INSIDE: [form(String.raw`The outline of text (?<layer>\S+) lies inside`, "exportDiag.textOutlineInside")],
  SURFACE_STROKE_TEXT_OUTSIDE: [form(String.raw`The outline of text (?<layer>\S+) lies outside`, "exportDiag.textOutlineOutside")],
  SURFACE_STROKE_DASH_MULTI: [form(String.raw`Stroke \S+ ${ON} is dashed, but`, "exportDiag.strokeDashMulti")],
  SURFACE_STROKE_DASH_FIT: [form(String.raw`Dashed stroke \S+ ${ON} uses the browser`, "exportDiag.strokeDashFit")],
  SURFACE_STROKE_CAP: [form(String.raw`Stroke \S+ ${ON} has (?<term>\w+) caps;`, "exportDiag.strokeCap")],
  SURFACE_STROKE_JOIN: [form(String.raw`Stroke \S+ ${ON} has (?<term>\w+) joins;`, "exportDiag.strokeJoin")],
  SURFACE_STROKE_TEXT: [form(String.raw`Stroke on text (?<layer>\S+) outlines`, "exportDiag.strokeText")],
  SURFACE_TEXT_FILL_BLEND: [form(String.raw`Text (?<layer>\S+) mixes its fills;`, "exportDiag.textFillBlend")],
  SURFACE_SHADOW_TEXT: [form(String.raw`Shadow on text (?<layer>\S+) is not drawn`, "exportDiag.shadowText")],
  SURFACE_TEXT_NOT_EXPORTED: [form(String.raw`Not drawn on text (?<layer>\S+), .* editor: (?<terms>.+)\.$`, "exportDiag.textNotExported")],
  SURFACE_CORNER_SMOOTHING: [form(String.raw`Corner smoothing (?<smoothing>[\d.]+) ${ON} cannot`, "exportDiag.cornerSmoothing")],
  SURFACE_BLUR_KERNEL: [
    form(String.raw`Layer blur (?<blur>[\d.]+) ${ON} is exported .*blur\((?<css>[\d.]+)px\)`, "exportDiag.blurLayer"),
    form(String.raw`Background blur (?<blur>[\d.]+) ${ON} is exported .*blur\((?<css>[\d.]+)px\)`, "exportDiag.blurBackground"),
  ],
  SURFACE_BLUR_PROGRESSIVE: [
    form(String.raw`Layer blur (?<blur>[\d.]+) ${ON} changes from (?<start>[\d.]+) .* exported as (?<middle>[\d.]+) everywhere`, "exportDiag.blurProgressiveLayer"),
    form(String.raw`Background blur (?<blur>[\d.]+) ${ON} changes from (?<start>[\d.]+) .* exported as (?<middle>[\d.]+) everywhere`, "exportDiag.blurProgressiveBackground"),
  ],
  SURFACE_SHADOW_BEHIND_SIZE: [form(String.raw`The shadow behind (?<layer>\S+) is drawn for a box of (?<width>[\d.]+) by (?<height>[\d.]+) px`, "exportDiag.shadowBehindSize")],
  SURFACE_SHADOW_TEXT_ALPHA: [form(String.raw`The letters of text (?<layer>\S+) are see-through`, "exportDiag.shadowTextAlpha")],
  SURFACE_MASK_NOT_EXPORTED: [form(`Masks ${ON} cannot`, "exportDiag.mask")],
  SURFACE_BOOLEAN_NOT_EXPORTED: [form(`Boolean shapes ${ON} cannot`, "exportDiag.boolean")],
  SURFACE_VECTOR_NOT_EXPORTED: [form(`Vector (?:curves|networks) ${ON} cannot`, "exportDiag.vector")],
  SURFACE_IMAGE_ADJUST_NOT_EXPORTED: [form(String.raw`Image adjustments .*\) ${ON} cannot`, "exportDiag.imageAdjust")],

  EDITOR_CLIP: [form(String.raw`Frame (?<layer>\S+) is drawn as a path`, "exportDiag.editorClip")],
  EDITOR_TEXT_BREAK: [form(String.raw`Text (?<layer>\S+) can break`, "exportDiag.textBreak")],
  TYPOGRAPHY_NOT_EXPORTED: [
    form(String.raw`The weight (?<weight>\d+) of the text style on (?<layer>\S+) is drawn as (?<drawn>\d+),`, "exportDiag.typographyWeight"),
  ],
  FONT_EMBEDDED: [form("The packages contain the font (?<font>.+)\\. Browsers put", "exportDiag.fontInside")],
  FONT_NOT_EMBEDDED: [form("The export names the font (?<font>.+) but does not contain it;", "exportDiag.font")],
  EMOJI_FONT_NOT_EMBEDDED: [form("The export does not contain the emoji font,", "exportDiag.emojiFont")],
  CJK_FONT_NOT_EMBEDDED: [form("The export does not contain the Chinese, Japanese or Korean font,", "exportDiag.cjkFont")],

  INSTANCE_SOURCE_MISSING: [form(String.raw`instance (?<layer>\S+) (?:has no component_ref source|references missing component)`, "exportDiag.instanceSource")],
  INSTANCE_VARIANT_INVALID: [form("(?:unknown variant axis|invalid value|variant combination|component '.*' has no variant|variant '.*' of '.*' has no value) ", "exportDiag.instanceVariant")],
  INSTANCE_OVERRIDE_IGNORED: [
    form(String.raw`The change (?<change>.+) on instance (?<layer>\S+) is ignored, .*overrides_whitelist`, "exportDiag.overrideNotAllowed"),
    form(String.raw`The change (?<change>.+) on instance (?<layer>\S+) is ignored, .*(?:path segment|not found|missing component)`, "exportDiag.overrideNoLayer"),
    form(String.raw`The change (?<change>.+) on instance (?<layer>\S+) is ignored,`, "exportDiag.overrideValue"),
  ],
  INSTANCE_INVALID: [form("", "exportDiag.instanceInvalid")],
  COMPONENT_CYCLE: [
    form(String.raw`Component cycle through nested instance (?<layer>\S+);`, "exportDiag.componentCycle"),
    form(String.raw`Nested instance (?<layer>\S+) exceeds`, "exportDiag.componentLimit"),
  ],

  FONT_ITALIC_MISSING: [
    form(String.raw`Layer (?<layer>\S+): "(?<family>.*)" has no italic;`, "exportDiag.italicMissing"),
    form(String.raw`Layer (?<layer>\S+): "(?<family>.*)" has no upright face;`, "exportDiag.uprightMissing"),
  ],
  FONT_SUBSTITUTED: [form(String.raw`Layer (?<layer>\S+): there is no typeface named "(?<family>.*)" in the project;`, "exportDiag.typefaceMissing")],
  TEXT_TRIM_UNAVAILABLE: [form(String.raw`Layer (?<layer>\S+): the cap height of its font is not known,`, "exportDiag.trimUnavailable")],
  TEXT_LIST_INTERACTIVE: [form(String.raw`Layer (?<layer>\S+): a link or a button cannot hold a list,`, "exportDiag.listInteractive")],
  TEXT_LINK_NESTED: [form(String.raw`A link in the text of layer (?<layer>\S+) lies inside`, "exportDiag.linkNested")],
  SITE_LINK_NESTED: [form(String.raw`Layer (?<layer>\S+): its link lies inside a link or a button`, "exportDiag.siteLinkNested")],
  SITE_LINK_TARGET_MISSING: [
    form(String.raw`Layer (?<layer>\S+): a link in its text points to a target that is not part of this export`, "exportDiag.siteLinkRunMissing"),
    form(String.raw`Layer (?<layer>\S+): the target of its link is not part of this export`, "exportDiag.siteLinkMissing"),
  ],

  ELEMENT_TAG_IGNORED: [form(String.raw`Layer (?<layer>\S+): the tag (?<tag>\w+) does not fit`, "exportDiag.elementTag")],
  ELEMENT_ITEM_OUTSIDE_LIST: [form(String.raw`Layer (?<layer>\S+): a list item stands only`, "exportDiag.elementItem")],
  ELEMENT_NESTED_CONTROL: [form(String.raw`Layer (?<layer>\S+): a button or a link cannot stand inside`, "exportDiag.elementControl")],
  ELEMENT_NESTED_FORM: [form(String.raw`Layer (?<layer>\S+): a form cannot stand inside`, "exportDiag.elementForm")],
  ELEMENT_LIST_NOT_KEPT: [form(String.raw`Layer (?<layer>\S+): not every layer in it`, "exportDiag.elementList")],
  FORM_SENDS_NOTHING: [form(String.raw`Layer (?<layer>\S+): the form has no address`, "exportDiag.formSends")],
  A11Y_NAME_IGNORED: [form(String.raw`Layer (?<layer>\S+): a screen reader does not read a name`, "exportDiag.a11yName")],
  A11Y_DECORATIVE_IGNORED: [form(String.raw`Layer (?<layer>\S+): a control, or a box with words`, "exportDiag.a11yDecorative")],
  A11Y_SELECTED_IGNORED: [form(String.raw`Layer (?<layer>\S+): only a tab can be the chosen one`, "exportDiag.a11ySelected")],

  WIDTH_OVERRIDES_ROOT_NOT_FILL: [form('Frame "(?<name>.*)" does not fill the width', "exportDiag.widthRoot")],
  WIDTH_RANGES_IN_WEBSITE: [form('Frame "(?<name>.*)" follows the window', "exportDiag.widthWebsite")],
  BREAKPOINT_RANGE_GAP: [form("No range covers (?<ranges>.+); base values", "exportDiag.rangeGap")],
  SITE_SHARING_NOTE: [
    form(String.raw`The site icon is not written: this export did not prepare the site's files\.`, "exportDiag.siteIconUnprepared"),
    form(String.raw`The social picture of page "(?<page>.*)" is not written: this export did not prepare the site's files\.`, "exportDiag.siteSocialUnprepared"),
    form(String.raw`The site icon is missing from the project, so no icon is written\.`, "exportDiag.siteIconMissing"),
    form(String.raw`The site icon must be a PNG file, so the chosen icon is not written\.`, "exportDiag.siteIconNotPng"),
    form(String.raw`The site icon is larger than 1 MB, so it is not written\.`, "exportDiag.siteIconTooLarge"),
    form(String.raw`The data written beside the pixels of the site icon cannot be taken out, so the icon is not written\.`, "exportDiag.siteIconData"),
    form(String.raw`The data written beside the pixels of the social picture of page "(?<page>.*)" cannot be taken out, so the picture is not written\.`, "exportDiag.siteSocialData"),
    form(String.raw`Page "(?<page>.*)" has a social picture, but the site has no address, so the picture and its og:image are not written\.`, "exportDiag.siteSocialNoAddress"),
    form(String.raw`The social picture of page "(?<page>.*)" is missing from the project, so it is not written\.`, "exportDiag.siteSocialMissing"),
    form(String.raw`The social picture of page "(?<page>.*)" is not a PNG or JPEG file, so it is not written\.`, "exportDiag.siteSocialNotPngJpeg"),
    form(String.raw`The social picture of page "(?<page>.*)" is larger than 5 MB, so it is not written\.`, "exportDiag.siteSocialTooLarge"),
    form(String.raw`The frame chosen as the social picture of page "(?<page>.*)" is not on the page, so no picture is written\.`, "exportDiag.siteSocialFrameMissing"),
    form(String.raw`The frame chosen as the social picture of page "(?<page>.*)" is private or inside a private layer, so it is never drawn into a website\. No picture is written\.`, "exportDiag.siteSocialFramePrivate"),
    form(String.raw`The social picture of page "(?<page>.*)" is a frame, and drawing it needs the engine, which is not available here\. No picture is written\.`, "exportDiag.siteSocialFrameNoEngine"),
    form(String.raw`The frame chosen as the social picture of page "(?<page>.*)" cannot be drawn \((?<message>.*)\), so no picture is written\.`, "exportDiag.siteSocialFrameFailed"),
    form(String.raw`robots\.txt is not written: it is read only at the root of a domain, not in a folder\.`, "exportDiag.siteRobotsFolder"),
    form(String.raw`The React export is one TSX file and has no page head, so the page title, description, social picture, site icon and search fields are not written\. Use the HTML export, the website for different widths or the Tailwind export for them\.`, "exportDiag.siteReactNoHead"),
    form(String.raw`Site file "(?<file>.*)" is left out because page "(?<page>.*)" uses that file name\.`, "exportDiag.siteFilePageCollision"),
    form(String.raw`Your own robots\.txt replaces the generated one\.`, "exportDiag.siteFileReplacesRobots"),
    form(String.raw`Your own sitemap\.xml replaces the generated one\.`, "exportDiag.siteFileReplacesSitemap"),
    form(String.raw`Some computers hide files and folders whose name starts with a dot after unzipping\. Check that they were uploaded\.`, "exportDiag.siteFileDotHidden"),
  ],
};

/** Words of the export that stand for a setting; each has its own translation. */
const TERMS: Record<string, MessageKey> = {
  round: "exportDiag.term.round",
  square: "exportDiag.term.square",
  bevel: "exportDiag.term.bevel",
  "fill layers": "exportDiag.term.fillLayers",
  blur: "exportDiag.term.blur",
  "blend mode": "exportDiag.term.blendMode",
};

/** The rules this file can say in both languages (the test compares them with the export's rules). */
export const TRANSLATED_EXPORT_RULES: readonly string[] = Object.keys(FORMS);

/**
 * One export diagnostic in the chosen language, with layer names in place of ids. A sentence this file
 * does not know is shown as the export wrote it: an English fact is better than a wrong translation.
 */
export function exportDiagnosticText(diagnostic: ExportMessage, locale: Locale, names: LayerNames): string {
  const t = (key: MessageKey, params?: Record<string, string>) => translate(locale, key, params);
  const decimal = (value: string) => (locale === "pl" ? value.replace(/(\d)\.(\d)/g, "$1,$2") : value);
  const { text: message, idOf } = oneWordIds(diagnostic.message, names.spacedIds);
  const restored = (text: string) => text.replace(/\uE000\d+\uE001/g, (word) => names.layer(idOf(word)));
  const term = (word: string) => (TERMS[word] ? t(TERMS[word]) : word);
  for (const [pattern, key] of FORMS[diagnostic.ruleId] ?? []) {
    const match = pattern.exec(message);
    if (!match) continue;
    const params: Record<string, string> = {};
    for (const [name, value] of Object.entries(match.groups ?? {})) {
      params[name] =
        name === "layer" || name === "other" ? names.layer(idOf(value))
        : name === "change" || name === "page" || name === "message" ? restored(names.readable(value))
        : name === "side" ? t(`layoutDiag.side.${value}` as MessageKey)
        : name === "scaleMode" ? t(`surface.fill.scaleMode.${value}` as MessageKey)
        : name === "term" ? term(value)
        : name === "terms" ? value.split(", ").map(term).join(", ")
        : name === "ranges" ? rangesText(value, t)
        : ["degrees", "scale", "opacity", "smoothing", "blur", "css", "box", "percent", "size"].includes(name) ? decimal(value).replace(/x/g, "×")
        : value;
    }
    return t(key, params);
  }
  return restored(names.readable(message));
}

/** "320px to 767px, 1200px and wider" in the chosen language. */
function rangesText(value: string, t: (key: MessageKey, params?: Record<string, string>) => string): string {
  return value
    .split(", ")
    .map((range) => {
      const between = /^(\S+?)px to (\S+?)px$/.exec(range);
      if (between) return t("exportDiag.range", { from: between[1]!, to: between[2]! });
      const open = /^(\S+?)px and wider$/.exec(range);
      return open ? t("exportDiag.rangeOpen", { from: open[1]! }) : range;
    })
    .join(", ");
}
