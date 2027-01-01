# Canonical document, graph, commands and durability

Proposed design; version numbers, extension and field schema require review after M0. The v1 schema is not the previous JavaScript test fixture. It must remain implementable in browser and native without loss.

## Package and canonical graph

| Record | Purpose / essential fields |
|---|---|
| Manifest | `formatVersion`, project/document IDs, title, explicit units, selected branch, revision, required feature/extension capabilities, asset/font hashes, schema version. Created/updated metadata separate from semantic content hashing. |
| Page | Stable ID, name, ordered root IDs, viewport metadata optional and separate. |
| Node | Stable UUID-like opaque ID, node kind, parent ID, ordered child IDs, title, lock/visibility, design intent, transform, semantic role, references. Type-discriminated fields, not arbitrary property maps. |
| Layout | None/row/column initially, grid later; sizing intent fixed/fill/hug/min/max, gaps/padding, alignment, constraints, overflow policy, breakpoint override map. Derived world/local resolved bounds excluded. |
| Paint/style | Typed color space/value, solid/gradient/stroke/radius/opacity/effects/text; token binding and explicit fallback diagnostics. No raw executable CSS. |
| Text | UTF-8 string and normalized style spans with explicit offset encoding, font refs/variations/language/direction, line/paragraph rules. Caret/selection not canonical. |
| Component | Definition and slots, instance reference, stable variant IDs, typed override paths and inheritance; cycles forbidden, definitions not mutable through instances without explicit command. |
| Token | Typed name/id, modes, literal or alias, unit/type, aliases checked for cycles/mismatch. |
| Assets/fonts | Content hashes, MIME, byte sizes, dimensions and provenance/license; portable project-relative references only, no secrets/absolute paths. Missing blobs explicit diagnostics. |
| Product map | Requirement, journey, screen, state, breakpoint and decision IDs linked to real nodes/components; distinct from scene tree. V3.1 references preserved as metadata, not URLs into prototype. |
| History | Revisions and parent references, atomic batches, inverse or delta, actor attribution, content digest and diagnostics; state restore creates new revision. |

Propose portable directory/archive (`manifest.json`, `document.json`, `assets/<sha256>`, optional revision history/extensions, `fonts/` only where redistribution permitted). Archive magic/type + schema, not extension alone; still check extension collision before public naming. Native store may be SQLite or atomic snapshot+journal; storage implementation is not file format. Diff-friendly JSON canonical ordering, stable IDs, stable semantic hashes; sort map keys, arrays preserve semantic order. Never silently omit unknown required features. Optional opaque metadata may be preserved if bounded and safe, report ignored semantics; unsupported required feature rejects import. Explicit schema migration with backup, no in-place overwrite until validation passes. Distinguish normalized semantic equality from byte equality of compressed archives.

## Required features
A field added after version 1 is optional, `format_version` stays `1`, and a document that uses it names a required feature. A build that does not have the name refuses the project, says which names it lacks and leaves the file as it is.

- Where the names stand: the archive manifest of a `.lhproj` lists every feature of the project (`computeRequiredFeatures`). The stored form (`toJson`, the engine's `to_json`: storage records, history, recovery copies, CLI and engine output) and a JSON design saved by `mcp serve` list `manifest.required_features` without the names only an archive declares (`ARCHIVE_ONLY_FEATURES` in `migrations.ts`). The list is derived on every write and left out of the semantic hash. The `document.json` entry inside an archive carries none; its manifest does.
- One refusal: `createNewerFormatNotice` and `inspectRawDocumentForNewerFormat` in the TypeScript core, `refuse_unknown_features` in the engine. Every load path goes through them, and every save through `toJson`/`withRequiredFeatures` or `packArchive`.
- Two lists of the same names, in the same order: `SUPPORTED_FORMAT_FEATURES` in `packages/core/src/migrations.ts` and in `benchmarks/native/core/src/lib.rs`.
- Planned names stand apart, in `packages/core/src/plannedFeatures.ts`. **A planned name is never in a supported list**: a build that lists a feature it cannot read opens the file and drops the fields. A name moves to both supported lists in the same commit that reads, writes, draws and exports its fields, and leaves the register then. A released name never gains further fields; more fields need another name.
- A new value of an existing field needs a name too when an older build would refuse it or draw something else. Detect a feature by what only a newer build can write, never by a combination an old file may already hold. Old files may hold a surface on a text or image layer that the engine does not draw, so `paint.on-content.1` needs a field of its own; the old surface keeps its meaning.
- Detection is written twice (`computeRequiredFeatures` and the engine's `gated_features`) and has to look at page layers, component layers and library release snapshots. A name added since V4.0 gets one entry in `ADDED_FEATURES` (`packages/core/src/addedFeatures.ts`) and in `benchmarks/native/core/src/added_features.rs`; the entry is applied to all three places. The names of V4.0 are not looked for in release snapshots, so that old files keep their bytes.
- Each supported name has a project file in `packages/core/src/__fixtures__/v4-baseline/`, or in a later set beside it. The tests fail when a supported name has none, when the two lists differ, or when the two sides derive different names for a file. Add a file; do not write an old one again. A file of the set outside `packages` and `examples` also has to stand in `open-source/split.json`, or the public repository lacks it.
- Page `sections` and `export_areas` and frame `layout_grids` and `baseline_grid` are older than the engine's copy of them and have no required feature: builds before 0.3.0 drop them in `lh-cli apply`. The engine now writes them as it read them, checks them as the TypeScript core does (one table of cases, `editor-field-cases.json`), takes a deleted layer out of its section, and applies or refuses an `UpdateNode` patch of the grids.

## Strokes, clipping and paint on content (`paint.strokes.2`, `paint.clip.1`, `paint.on-content.1`)
Optional fields. Without them a layer keeps its bytes, its drawing and its exported markup.

- `surface.strokes[].sides`: some of `top`, `right`, `bottom`, `left`, each once and in that order. All four is written as no key; an empty list is refused. Frames, rectangles and images only.
- `surface.strokes[].dash_fit: "corners"`: a whole dash on every corner. Only on a stroke with dashes, on the same kinds.
- `surface.strokes[].paint`: a `gradient` or `image` paint, as in a fill, on every outline. `color` stays and is what the stroke has without the paint.
- `surface.on_content: true`: fills and strokes are drawn on the letters of a `text`, fills over the picture of an `image`. Its own key, because a file may already hold a surface on such a layer that nothing draws. A text with it takes no dashed stroke; its shadows, blur and blend mode are `paint.on-content.2`.
- `clip_content: false` on a `frame`: what is inside is not cut at its edge. `true` and `null` in a patch remove the key.

A key with `null` is refused for `sides`, `dash_fit` and `paint`. A value out of range refuses the whole batch. `NodePatch` of `UpdateNode` takes `clip_content`; the other fields travel in `surface` of the existing commands. Cases both cores must answer the same way: `packages/core/src/__fixtures__/paint-field-cases.json`. What an export cannot draw the same way is reported.

## Canvas color of a page (`page.canvas.1`)
Optional `Page.canvas_color` = `{ r, g, b, a }` with `a` 255, the color the editor paints behind the frames. No export, Play, PNG or PDF shows it. `SetPageCanvas {id, color}` sets it, `color: null` removes it, one undo step. A color that is not opaque, or a key with `null` in a file, is refused.

## Shadows, blur and blend modes (`paint.on-content.2`, `paint.blend.2`, `paint.effects.2`)
Optional fields and further words. Without them a layer keeps its bytes, its drawing and its exported markup.

- `paint.blend.2`: a `surface.fills[].blend` or `surface.blend.mode` of `darken`, `color-burn`, `lighten`, `color-dodge`, `overlay`, `soft-light`, `hard-light`, `difference`, `exclusion`, `hue`, `saturation`, `color` or `luminosity`, beside `normal`, `multiply` and `screen`. A word outside the list is still kept, not drawn and reported.
- `surface.shadows[].behind: true`: an outer shadow is also drawn under the layer's own box. Frames, rectangles, ellipses, images and other boxes, not paths, networks or texts. `false` is written as no key.
- `surface.more_blur[]`: up to 3 further blurs (`kind`, `radius`, `progressive`), only beside `surface.blur`, applied after it.
- `progressive: {x0, y0, x1, y1, start}` on a blur: the radius is `start` at the first point and `radius` at the second, in fractions of the box, and stays beyond them. `start` is 0 or more; the two points differ.
- `paint.on-content.2`: a `text` with `on_content` and a visible shadow, a blur or a layer blend mode. Its shadows have no `spread` and no `behind`, and its blurs are of kind `layer`. Also an `instance` with `on_content`: its `surface.blend` mixes the picture of its component as one, in place of the root's own blend mode. An instance takes nothing else in `surface`; a blend mode without the key is kept and not drawn, as before. Detaching carries it to the layer that stays.

Out of range refuses the whole batch and the load. The fields travel in `surface` of the existing commands. Cases both cores must answer the same way: `paint-field-cases.json` and `blend-cases.json` in `packages/core/src/__fixtures__/`. What an export cannot draw the same way is reported.

## Export settings (`export.settings.1`)
What to export, said once. Optional fields; a design without them keeps its bytes.

- `export_settings` on a layer and on an export area: 1 to 10 rows. A row is one file: `format` (`png`, `jpg`, `webp`, `avif`, `svg`), `size` (`{by: scale|width|height, value}`; an `svg` row has none), `quality`, `lossless`, `background`, `resampling`, `outside`, `frame_fill`, as in a picture request, and `prefix` and `suffix` of at most 32 characters. A default is never written: `{}` is a PNG at 1x.
- `export_presets` on the document: up to 50 `{id, name, rows}`. Applying a preset copies its rows to layers. Changing or deleting a preset changes no layer.
- A format this version does not write is refused by its name, at load and by a command. Another format is another feature name.
- `UpdateNode` and `UpdateExportArea` patch `export_settings` with the whole list; `null` or `[]` removes it. `SetExportPresets {presets}` replaces the list of presets. Each is one undo step.
- An instance without rows of its own is exported with those of the root of its component, as published while a library version is pinned. Detaching keeps the rows on the layer. Copy and paste of a layer take them; copying a style does not.
- File names: prefix, name, suffix, extension. In a ZIP or a chosen folder a slash in the name of a layer or area makes a folder; each part is cleaned on its own, names equal but for letter case get `-2`, names Windows keeps for devices get `_`, and a part has at most 120 characters and 240 bytes.
- The engine draws no row. It keeps and checks them.

Cases both cores must answer the same way: `packages/core/src/__fixtures__/export-settings-cases.json`. Names of files: `export-name-cases.json`.

## Guides and grids (`guides.1`)

- `pages[].guides` and `nodes[].guides` (frames only): `id`, `axis` (`x` a vertical line, `y` a horizontal one), `position`, `locked` (only `true` is written) and `color` (opaque). A guide of a page is in canvas coordinates, one of a frame counts from its top left corner. At most 200 per owner; an id is unique among the guides of its owner only.
- `nodes[].layout_grids` also takes `rows` (the fields of a column grid, down the frame) and `square` (`size`, 2 to 4096).
- A document needs `guides.1` when it has a guide, or a row or square grid. Column and baseline grids need no name.
- Commands: `AddGuide`, `UpdateGuide` and `RemoveGuide` with `page_id` and, for a guide of a frame, `node_id`. `UpdateGuide.to` gives the guide to another frame, or to the page with `null`. A locked guide is protected from the pointer in the editor, not from commands.
- Only the editor draws guides and grids. No export, Play view, thumbnail or picture for an agent reads them.

## Pages: copy and move

- `DuplicatePage {id, new_id, name}` puts a copy of the whole page after it. Layers, sections, export areas, links and guides of the copy get the ids `new_id-1`, `new_id-2`, and so on; the start screen and the links point at the copies. Fields the command does not know are copied with the rest. Instances use the same components, and no copied layer is a component source. A link that already led nowhere is not copied.
- `MoveNodeToPage {id, page_id, with?, drawn?, remove_links?}` takes layers of one page to another and keeps their ids. They become top layers where they were on the canvas, turned as they were seen (a turned frame around them leaves its turn on them), or right of what is there, 40 px away, if they would cover it; `with` moves more layers that keep their places to each other. `drawn` gives where layers are drawn, which in auto layout is not what is stored; a side that filled its frame keeps the drawn size. Links between moved layers go along. A link with one end on each page refuses the command and is named; `remove_links: true` removes such links. A moved layer leaves its section. The start screen is set on the other page only when that page had no prototype data. A locked layer, a layer under or over a locked one, and a layer inside an instance are not moved.
- No new field in the file. Both cores answer the same: `page-move-cases.json` and `page-copy-cases.json` in `packages/core/src/__fixtures__/`.

## Shapes and line ends (`shapes.1`)
Optional `Node.shape` and two optional fields of a stroke. Without them a layer keeps its bytes, its drawing and its exported markup.

- `shape`: `{ "kind": "polygon", "sides", "radius"? }` or `{ "kind": "star", "points", "ratio", "radius"? }` on a `rect`; `{ "kind": "arc", "start", "sweep", "inner" }` on an `ellipse`. `sides` and `points` are whole numbers from 3 to 60, `ratio` 0.01 to 1, `radius` 0 to 10000, `start` -360 to 360, `sweep` above 0 and up to 360, `inner` 0 to 0.99. Angles are degrees, clockwise from 3 o'clock. `radius` 0 is written as no key; an arc with `sweep` 360 and `inner` 0 is an ellipse and is written as no `shape`.
- The outline is not stored. Both cores compute it from the box and the values, and it is drawn, hit and exported as a path: resizing stretches it, `radius` rounds every point, a hole runs the other way. A width or height of 0 has no outline. Selection, snapping and alignment stay on the box. As on any path, a shadow has a hard edge and no inner variant.
- A layer with `shape` has no `curves` and no `network` in its `surface`. `UpdateNode` patches `shape` (`null` removes it), `CreateNode` carries it. A wrong kind of layer or a value out of range refuses the whole batch. A layer becomes an editable path by `shape: null` together with the outline in `surface.curves`.
- `surface.strokes[].start_head` and `end_head`: `arrow`, `triangle`, `circle`, `diamond` or `bar`, in units of the stroke width. Drawn on open runs only; the line stops at the base of every head but `bar`. Heads count for hit testing, shadows and the area of a layer export, and a clipping frame cuts them.
- An instance cannot override `shape`. Cases both cores must answer the same way: `packages/core/src/__fixtures__/shape-geometry-cases.json`.

## Project fonts (`fonts.project.1`)
Optional `Document.fonts` = `[{ sha256, family, name, weight, weight_range?, license, source }]`, omitted when empty. The file is the asset `assets/<sha256>` of the project. `license` is what the user states, `not stated` when empty. `source` is `{ "kind": "file" }` or `{ "kind": "google_fonts", "commit", "path" }`. A layer names a face in `text.font_id` as `font:<sha256>@<weight>`; a text style names a family and a weight and takes the nearest weight of the family. A family may not take the name of a bundled one. A document that lists a font, or names a `font:` face on a layer, in a component or in a library release snapshot, lists the required feature `fonts.project.1`. `format_version` stays `1`.

- Compatibility: a build without the feature refuses the project by that name and leaves the file as it is. Old documents keep their bytes.
- Limits: one file 10 MiB, all files of a project 40 MiB, 32 files, 30 000 glyphs and 80 tables in a file. TTF and OTF only; WOFF, WOFF2, collections and variable CFF2 files are refused, as are files whose `fsType` forbids embedding. TypeScript and Rust check a file before the shaper reads it.
- Drawing: the file, then bundled Inter at the nearest weight, Noto Sans Hebrew and Amiri. The engine reports the letters it took from elsewhere (`FONT_LETTERS_MISSING`) and does not draw a text whose file it does not have (`FONT_FILE_MISSING`); it never draws it with another font.
- Commands (strict, one undo step each): `AddProjectFont {font}`, `RemoveProjectFont {sha256}` (refused with `FONT_IN_USE` and the layers and styles that use the file), `SetProjectFontLicense {sha256, license}`. They record the entry only; the bytes are stored beside the document by the host that read the file.

## Color emoji (`text.emoji.1`)
Optional `Document.script_fonts` = `{ "emoji": true }`: the emoji of the document are drawn in color. The key is omitted when off; `{}` and `false` are refused. A document with it lists `text.emoji.1`. Without it a document keeps its bytes and its drawing, whether or not the engine holds an emoji font.

- Command (strict, one undo step): `SetFallbackFonts {emoji?, cjk?}`, at least one of the two. Each switch that is given is set, one that is left out stays. `emoji: false` and `cjk: null` remove a switch; without any the key goes.
- The emoji font is part of the build, not of the project. The host gives it to the engine as the asset `emoji:<sha256>`. It has to be COLR version 0 with a CPAL table. Without it, text is drawn as without the key and the engine reports `EMOJI_FONT_MISSING`.
- What shows as emoji (Unicode 16.0): a character with `Emoji_Presentation`; an `Extended_Pictographic` one followed by U+FE0F, joined by U+200D or with a skin tone; a keycap with U+20E3. U+FE0E keeps the text form.
- A grapheme cluster is drawn from one face. No line breaks inside it, no style run is cut inside it, and letter spacing is added after it, not inside it.
- Colors come from the first palette of the font; a layer with the foreground color takes the color of the text. Opacity, shadows and blur act on emoji as on letters. Fills and strokes on content leave emoji as they are.
- The editor switches it on with the first emoji typed or pasted into a document that had none. A document that already holds emoji offers "Draw emoji".
- HTML, React and Tailwind exports write each emoji in an element of its own with the family `LayoutHero Emoji`, and a text part that ends inside a sequence ends behind it. The zips hold the font cut to the emoji of the design and its license. An export made without the font writes the text unchanged and reports `EMOJI_FONT_NOT_EMBEDDED`.
- The font file is not in Git: `node scripts/fonts/fetch-emoji-font.mts` puts the pinned one into `apps/web/public/fonts/`. A build without it draws no color emoji and says that the font did not load. The command line reads the same file.

## Chinese, Japanese and Korean (`text.cjk.1`)
Optional `Document.script_fonts.cjk` = `"zh-Hans"`, `"zh-Hant"`, `"ja"` or `"ko"`: Han, kana and Hangul of the document are drawn with Noto Sans CJK of that language. Optional `text.language` (the same four values), on a layer or in an override (`text.language` or inside `text`), says the language of one layer. A document with either field lists `text.cjk.1`. Without them a document keeps its bytes and its drawing.

- Another value of `text.language` is kept as written, without effect; commands refuse to write it.
- The language is not part of a layer's look: "paste properties" leaves it.
- The face of a letter: the layer's own face when it has the letter, else one CJK file. Its language is `text.language`, else the document's when it is Chinese and the text is mostly Han, else by the layer's letters (kana `ja`, Hangul `ko`), else the document's. Hangul in a text of another language comes from the Korean file. Weights above 500 take Bold. No other language steps in: a letter the file lacks is a box and `MISSING_GLYPH` names it; a file that is not loaded is also reported as `CJK_FONT_MISSING`.
- The files are not in Git (`node scripts/fonts/fetch-emoji-font.mts`). The host hands each to the engine as the asset `cjk:<language>:<weight>:<sha256>`. The command line reads the ones a design needs.
- A space, a digit or a sign that the layer's own face has is drawn with that face, also between these letters.

Lines of a text drawn with these fonts (the rules of `line-break: strict` and `word-break: normal`, measured in Chromium, WebKit and Firefox by `scripts/v5-e03/measure-cjk-breaks.mjs`):

- A line may end between two Han, kana or Hangul letters, and between such a letter and Latin letters or digits, without a space. Korean therefore breaks at spaces and between syllables.
- No line begins with a closing bracket or full stop, a small kana, `ー`, `々` or another mark of repetition, a middle dot, a hyphen, a dash, an ellipsis or a percent sign. None ends with an opening bracket or a sign of money before its number. Quotation marks hold on to both sides.
- A justified line grows after every Han, kana and punctuation letter of these scripts and at its spaces, never between Hangul syllables.
- A text without these fonts breaks and justifies as before: at spaces, and anywhere in a word that is too long.

Differences from the browsers that remain: Chromium lets a line begin with a small kana in a text marked as Korean (WebKit, Firefox and the engine do not). Where a justified line has Latin letters or ends in a space the three browsers differ from each other by a few pixels; the engine gives nothing after a Latin letter and nothing after the last letter of a line.

The comparison is `cargo test -p lh-text --test cjk_breaks -- --ignored`, with the fonts fetched.

## Chinese (`text.cjk.2`)
`script_fonts.cjk` and `text.language` also take `"zh-Hans"` and `"zh-Hant"`; a tag such as `zh-CN` is refused. A document that holds either value anywhere (the project's default, a layer, an override, a variant, a property, a library release) needs `text.cjk.2` beside `text.cjk.1`: 0.3.10 knows only `ja` and `ko` and would draw an override wrongly.

## Prototype links (`prototype.1`)
Optional `Page.prototype` = `{ start_frame_id?, links: [{ id, source_node_id, trigger: click|hover|after_delay, target_frame_id, delay_ms? }] }`. Page-level (not on `Node`) so one validated block holds the start frame and every link, copy/paste and duplicate never clone link ids, and Rust `Node` stays unchanged. The key is omitted when there is no start frame and no link, so a document without prototype data keeps exactly its previous bytes. `format_version` stays `1`; a package whose document uses it lists the required feature `prototype.1`.

- Compatibility: a build without `prototype.1` refuses such a package as a newer format (original untouched, never downgraded or saved lossily). Builds with it read every older document unchanged. A build that ignores the unknown page key (the Rust engine before this change) simply drops it from a re-serialization, which is why the package declares the feature.
- Validation: `after_delay` needs integer `delay_ms` 100..60000, other triggers must not carry it; link ids are globally unique; a start/target that exists must be a frame; at most 1000 links per page. A missing source layer or target frame is **dangling**, not a load error: it is kept and reported (`dangling_source`, `dangling_target`, `dangling_start_frame`, plus `no_start_frame`), never silently removed.
- Commands (strict, one undo step each): `SetPrototypeStartFrame`, `CreatePrototypeLink` (source on the page, target an existing frame), `DeletePrototypeLink`.

## Manual-review marks (`document.quality-reviews`)
Optional `Document.quality_reviews` = `[{ rule, node_id, fingerprint, actor, at }]` (wire: `node_id` is a string id). One entry per `(rule, node_id)`. `fingerprint` is the content fingerprint the quality check computed for that layer when a person marked the finding reviewed (today: `CONTRAST_MANUAL_REVIEW`, text colour and the layers under the text); the mark counts only while the finding's current fingerprint is equal, so any change to the judged inputs invalidates it without deleting the entry. The key is omitted when there are no marks, so a document without marks keeps exactly its previous bytes. `format_version` stays `1`; a package whose document carries marks lists the required feature `document.quality-reviews`.

Optional `text.align` (`left`, `center`, `right`) and `text.line_height` (px, 4 to the coordinate limit) on a text layer. No key: the text starts where its direction starts and lines have the font's own height. Commands refuse other values; a file that already holds one keeps it without an effect. A document that uses a valid value lists the required feature `text.paragraph.1`; without the keys its bytes do not change. Precedence, overrides and drawing: [TEXT-ALIGN-AND-LINE-HEIGHT.md](../production-plan/proposals/TEXT-ALIGN-AND-LINE-HEIGHT.md).

Optional `distribute` (`start`, `center`, `end`, `between`) on a layout `row`, `column` or `wrap` places the children along the main axis; `align` then places them only across it. No key: `align` places both axes, and `justify` means equal spaces along the main axis, as before. `justify` next to `distribute` puts the children at the start across. A grid cannot have the key: commands refuse it. The key may also stand in the layout of a width range and of an override. A document that uses it lists the required feature `layout.distribute.1`; without it the bytes do not change. The editor writes it only when one `align` cannot say the same.

Optional `text.letter_spacing` (px, may be negative, the limits of a text style) on a text layer, also as `text.letter_spacing` in an instance override or a variant. A text style that states a letter spacing wins; otherwise the layer's value counts. A document that uses a usable value lists the required feature `text.spacing.1`. Details: section 3a of [TEXT-ALIGN-AND-LINE-HEIGHT.md](../production-plan/proposals/TEXT-ALIGN-AND-LINE-HEIGHT.md).

Optional `opacity` (a number from 0 to 1) on any layer: frame, group, text, image, shape and instance. No key means 1. The layer fades with everything in it as one picture, so layers inside it do not show through each other; nested opacities multiply, and an instance multiplies its own with that of its component's root. A blend mode and a blur of what is behind apply to the whole faded picture. At 0 the layer is not drawn, keeps its place in the layout and can still be clicked. It may stand in an instance override or a variant as `opacity`, but not in a width range, like fills and corners. A command that would write another value is refused with its whole batch; `null` and 1 in a patch remove the key. A file that already holds another value keeps it, without effect. A document with a usable value lists the required feature `paint.opacity.1`. Contrast of a see-through text or control is not computed: the check asks a person to judge it.

`text.font_id` names a bundled face. A heavier face of Inter (`inter-medium-4.0`, `inter-semibold-4.0`, `inter-bold-4.0`) lists the required feature `text.weight.1`, because a build without it would not draw the text. Details: [TEXT-WEIGHT.md](../production-plan/proposals/TEXT-WEIGHT.md).

- Compatibility: a build without the feature refuses such a package as a newer format (never downgraded or saved lossily). Builds with it read every older document unchanged. The Rust projection lists `quality_reviews` as a known document key and ignores it (an unknown key would block painting); the Rust `Document` struct carries it unchanged, so a Rust re-serialization (CLI `apply`) keeps the marks.
- Validation: array of objects, non-empty strings (<= 512 chars) for `rule`, `fingerprint`, `actor`, `at`; `node_id` an id; one entry per `(rule, node_id)`; at most 10 000 entries. A mark whose layer is gone loads (it can never match a finding) and is dropped by the next `SetQualityReview`.
- Commands (strict, one undo step each): `SetQualityReview` (layer must exist; replaces the entry for the same rule and layer; `at` is supplied by the caller so replay is deterministic), `ClearQualityReview` (error when there is no such mark; the field is removed when the list becomes empty). Both go through `DocumentStore.applyBatch` like any edit, so they bump the revision, appear in history and undo with Ctrl+Z.

## Brief state exceptions (`brief.state-exceptions`)
Optional `stateExceptions: [{ stateId, reason, author, revision }]` in `brief.json` (the project brief, not the document). `revision` is the brief `version` at which the exception was recorded. An exception never counts as state coverage: coverage totals and `MISSING_*_STATE` findings are unchanged, and the state is listed with its reason in a separate "exception, not coverage" line. The key is omitted when empty, so a brief without exceptions keeps its bytes. An archive whose brief carries at least one exception lists the required feature `brief.state-exceptions` (an older build refuses it instead of dropping the exceptions on its next save). An exception whose state no longer exists is a brief validation error (`ORPHAN_REFERENCE`); removing a requirement removes the exceptions of its states.

## Image fill scale modes (`paint.image-scale`)
Optional `scale_mode` on an image fill paint: `fill` (cover, centred, cropped), `fit` (contain, centred), `crop` (natural size, centred, clipped), `tile` (repeat at natural size from the top-left). `tile` may carry `tile_scale` 0.05..16 (default 1); `tile_scale` with any other mode is rejected. An absent `scale_mode` keeps the historical behaviour (cover) and the exact previous bytes. `format_version` stays `1`; a package that uses a mode lists the required feature `paint.image-scale`, so an older build refuses it instead of rendering it as cover. Rust renders all modes (native and wasm share the sampler). HTML/CSS export maps them to `background-size` (`cover`/`contain`/`auto`) and `background-repeat`; CSS cannot scale a tile by a factor, so `tile_scale` other than 1 yields the diagnostic `SURFACE_FILL_IMAGE_TILE_SCALE`. Image fills are CSS backgrounds, so `object-fit` is not used.

## Out-of-flow placement (`layout.out-of-flow.1`)
Optional `placement` on a node: `{ x: AxisAnchor, y: AxisAnchor }` with `AxisAnchor` = `{kind:"start"|"end"|"center", offset}` or `{kind:"stretch", start, end}` (px, may be negative, finite, |v| <= 1e9). A **visible** node with a placement leaves its parent's flow in any parent layout: no space, no gap, no grid cell, no share of a hug size, not overflow content. It is placed after the parent's own box is known, against the parent's **border box**: `start` x = offset; `end` x = parent.w - offset - w; `center` x = (parent.w - w)/2 + offset; `stretch` x = start, w = parent.w - start - end clamped by min/max (a clamped stretch stays start-anchored). Same for y. Authored `geometry.x/y` are ignored while anchored and kept as the last position. A hidden anchored node behaves like any hidden node (no space, authored offset). Rotation applies about the box centre after anchoring, as before.
- Validation: needs a parent (`PLACEMENT_WITHOUT_PARENT`); a `stretch` axis needs `size_mode` `fill` on that axis and every other anchor forbids `fill`; unknown keys/kinds and non-finite or out-of-range numbers are rejected on load and in commands.
- Command: `SetPlacement { id, placement | null, position? }`, one validated revision = one undo step. It normalises `size_mode` (stretch -> fill, other anchors never fill) and, when given, writes parent-relative `position` to `geometry.x/y` in the same revision. `null` puts the node back in flow and drops the key. Instances inherit the field from the component node; an instance override (`SetOverride` key `placement`) is rejected (`placement cannot be overridden on an instance`).
- Format: `format_version` stays `1`; the key is omitted when unused, so documents without it keep their bytes. A document that uses it lists the required feature `layout.out-of-flow.1`; a build without it refuses the package before parsing (like `prototype.1`). Rust `Node.placement` and the adapter key lists carry it; a placement edit is a full renderer sync (not a field patch).
- Export: HTML/React write `position:absolute` with `left/right/top/bottom` from the anchors (stretch: both edges, no size; centre: both edges with auto margins), inside the positioned parent. Offsets are from the parent's padding box, which equals the border box because exported frames have no border.

## Grid column span (`layout.grid-span.1`)
Optional `grid_span: { columns }` on a node, integer 1..12, column span only. Auto placement stays row-major in tree order without dense packing: a child that does not fit in the rest of a row starts the next one. Cell width = `s * track + (s - 1) * gap`. A span above the parent's column count is valid and clamped, with the warning `GRID_SPAN_CLAMPED`; a span on a node that is not placed by a grid (other parent, or out of flow) has no effect and reports `GRID_SPAN_IGNORED`.

- Command: `SetGridSpan { id, grid_span | null }` (TypeScript and `lh-commands`), one revision = one undo step. `null` or 1 column removes the key. Instance overrides of `grid_span` are rejected; instances inherit it from the component node.
- Format: `format_version` stays `1`; the key is omitted when unused. A document that uses it declares `layout.grid-span.1`.
- Export: `grid-column: span N` (clamped), diagnostic `GRID_SPAN_CLAMPED`.

## Icons (`icons.1`)

An icon is one `rect` layer that holds its own drawing, so it looks the same without the set and after the set changes. Three optional fields, `format_version` stays `1`:

- `node.icon` = `{ set, name, version, license, weight?, label?, detached? }`. A record is an object with a text `set` and `name`; it must then be complete. Any other value was never written and has no effect.
- `surface.drawing_box` = `{ width, height, line_width?, line_fixed? }`: `surface.curves` are written on a grid of this size and drawn to fit the layer's box, the same on both axes, centred. With `line_width` (grid units, or px with `line_fixed`) the curves are stroked in the color of the layer's paint and not filled.
- `surface.fill_rule` = `"nonzero"`: all closed outlines are filled together, so one inside another cuts a hole.

A document with any of these, or with an override or variant property `<layer>.icon` that holds a drawing, or with a component that allows the override `<layer>.icon`, lists the feature `icons.1`. A component property that is named `icon` holds no drawing and needs nothing. A build without it refuses the project by that name and leaves the file as it is.

- Commands (TypeScript and `lh-commands`), one layer each; a batch is one revision and one undo step and is applied whole or not at all. `SwapIcon {id, drawing}` with `drawing` = `{ icon, drawing_box, fill_rule?, curves }`: replaces the drawing and keeps place, size, rotation, color and token, constraints, links, label, the line width between two line icons and a name the person gave. `SetIconStyle {id, style: { color?, line_width?, line_fixed?, label? }}`. Both refuse a locked layer, a layer that is no icon and an icon that was turned into paths.
- Any other command that changes the curves or the grid of an icon sets `icon.detached`.
- An instance changes the color with the `paint` override and the drawing with the override `<layer>.icon`. As a swap on a layer, the override keeps the line width of the component's layer: it is applied when the instance is resolved, and the drawing is stored as the set gives it.
- The clipboard text names no feature. In it a layer with a grid stands as ordinary paths in px, which 0.2.6 draws the same, with the grid form beside it under `icon_layer`; `parseClipboardPayload` puts that back.
- Limits: 2,000 curves in a drawing, line width 1,000, label 200 characters; `set` 40, `name` 80, `version` 40, `license` 80, `weight` 16 characters.
- Hit testing picks an icon by its box.

## Grid track sizes (`layout.grid-tracks.1`)
Optional `column_tracks` and `row_tracks` on a grid layout: lists of `{ kind, value? }`. `kind` is `fr` (a share of what is left; `value` above 0 up to 1000, absent means 1), `px` (`value` required, not negative), `auto` or `hug` (no `value`). `column_tracks` has exactly `columns` entries. `row_tracks` names the first rows, up to 100; rows past them are `hug`. A grid may name rows that hold nothing: that is how a row is added.

Sizing follows CSS Grid with the tracks at the start. The export writes `fr` as `minmax(0, Nfr)`, `px` as `Npx`, `auto` as `auto`, `hug` as `max-content`, and `grid-auto-rows: max-content` for the rows past the named ones. A `hug` track is as large as its largest layer. An `auto` track follows its content and can be narrower when space runs out. An `fr` track gets nothing when nothing is left. A layer placed by size (`fixed`, or `hug` in width) keeps that width; a `fill` layer and every layer of a grid aligned `justify` take the width of their cell and stand at its start.

`gridTracksExport.browser.test.ts` compares 950 made grids in Chromium, Firefox and WebKit with the engine. Where one browser stands alone the engine follows the other two. In a cell of no width Firefox and WebKit give each space of a text a line of its own; the engine does as Chromium and does not.

- Commands: `SetLayout`, and every command that carries a whole layout (`UpdateNode`, `UpdateComponent`, `CreateNode`, `SetWidthOverride`). A command drops `column_tracks` that are all one `fr`, and `row_tracks` that are all `hug` and name no row beyond those the layers fill. A list that does not fit the grid is refused and names the field.
- Format: `format_version` stays `1`; both keys are omitted when unused. A document that uses them declares `layout.grid-tracks.1`. A grid without them keeps the equal columns and the boxes it had.

## Per-width overrides (`layout.width-overrides.1`)

- Fields: `manifest.breakpoints[] { id, name, min_width, max_width | null }` (at most 8, half-open `[min, max)`, no overlaps; a gap uses the base values) and `node.width_overrides[] { range_ids, set }` (at most 8 per layer). `set` keys: `visible`, `size_mode`, `size { width?, height? }`, `min`, `max`, `layout`, `placement` (`null` = back in flow), `grid_span` (`null` = one column). Everything else keeps the base value in every range.
- The range is chosen by the width of the layer's root frame, resolved from the root's base values. An override beats a token binding.
- Commands (TypeScript and `lh-commands`), one revision = one undo step each: `DefineBreakpoint`, `UpdateBreakpoint`, `DeleteBreakpoint` (also removes the values stored for that range), `SetWidthOverride`, `ClearWidthOverride`. Instance overrides of the new fields are rejected.
- Export: range media queries (`@media (600px <= width < 900px)`) in HTML and React. A root that does not fill the viewport exports its base values with the warning `WIDTH_OVERRIDES_ROOT_NOT_FILL`; the website for different widths lets such a frame follow the window (`WIDTH_RANGES_IN_WEBSITE`), from the first range it has values for that is wider than the next narrower frame of the screen; gaps are reported as `BREAKPOINT_RANGE_GAP`.
- Format: `format_version` stays `1`; both keys are omitted when unused. A document that uses them declares `layout.width-overrides.1` and older builds refuse it. Pasting drops values that name a range the target document does not have.
- `SetPlacement` is now also in `lh-commands`.

## Number, text and on/off tokens (`tokens.types.1`, `tokens.bindings.2`)
Tokens of kind `number`, `text` and `boolean` stand in `Document.tokens` next to the others, with the same `alias`, `modes` and commands. A number is finite with `|v| <= 1e9`, a text at most 10 000 characters.

- `token_bindings` takes, beside `fill`, `typography`, `gap`, `padding` and `radius`: `row_gap`, `padding_top`, `padding_right`, `padding_bottom`, `padding_left`, `width`, `height`, `min_width`, `max_width`, `min_height`, `max_height`, `font_size`, `line_height`, `letter_spacing`, `paragraph_spacing`, `paragraph_indent`, `font_weight`, `font_family`, `characters`, `visible`. An override or a variant names one as `<layer>.token_bindings.<key>`.
- Kinds: sizes and text lengths take `number`, `spacing` or `radius`; `font_weight` takes `number`; `font_family` and `characters` take `text`; `visible` takes `boolean`. The text keys stand only on a text or an instance.
- `BindToken` refuses another kind (the details name the layer, the key and both kinds). `DeleteToken` refuses a token that a layer, an override or a variant uses with `TOKEN_IN_USE` and the names of the layers.
- A binding never writes the layer. The value is read when the layer is laid out, drawn or exported: mode, then `alias`, then the override of an instance, then the range of the field. A value outside the range is brought into it, not refused. `min` wins over a smaller `max`. A width range that states a value wins over the token.
- One function writes the values into a copy of the layers, `withBoundValues` in the TypeScript core and `with_bound_values` in the engine. A layer without the new keys comes through as it is.
- `tokens.types.1` is declared when a token of a new kind exists, `tokens.bindings.2` when a new key is used, or `gap`, `padding` or `radius` take a kind they did not take before. Cases both cores answer the same way: `packages/core/src/__fixtures__/variables-parity.json`.
- Design tokens: `number` is `$type: "number"`; `text` and `boolean` are written as `string` and `boolean`, which the format does not have, and the export says so.

## Collections, descriptions and scopes of tokens (`tokens.library.1`)
`Document.token_collections` is an ordered list of `{id, name, description?}`; a token names its collection with `collection`. The list keeps its order and an empty collection, and is absent when there is none. The order of `Document.tokens` is the order of the tokens. A token may have a `description` (at most 10 000 characters) and `scopes`: the places it may be used. Absent means everywhere its kind fits; an empty list is refused.

- Scopes by kind: color `fill`, `stroke`, `shadow`, `gradient`; number, spacing and radius `size`, `spacing`, `radius`, `text_style`, `opacity`, `rotation`, `stroke_width`; text `content`, `typeface`. Other kinds take none.
- `BindToken` refuses a new use outside the scopes with `TOKEN_OUT_OF_SCOPE`. A use that is already there stays when scopes are set later, and may be set again.
- Commands: `CreateTokenCollection`, `UpdateTokenCollection`, `DeleteTokenCollection` (its tokens stay, in no collection), `MoveTokenCollection` and `MoveTokens` (`before` null puts them last). `UpdateToken` takes `collection`, `description` and `scopes`; null removes one. A batch is one revision and one undo step.
- Design tokens: a description is `$description`, read from any file. Collections are listed in `$extensions.com.layouthero` of the root, and a token names its collection and scopes in its own. An export without extensions says that they are left out. An import joins a collection to one of the same name.
- Shared command cases of both cores: `packages/core/src/__fixtures__/token-library-parity.json`.

## Tokens for shadows and text properties (`tokens.types.2`, `tokens.bindings.3`)
- Kinds: `shadow` (a list of `{kind, offset_x, offset_y, blur, spread, color}` with the limits of a layer's shadows; may be empty), `font_family` (a family name), `font_weight` (a whole number 1 to 1000) and `text_case` (`upper`, `lower`, `title`, `none`). `font_family` also takes a `text` token and `font_weight` a `number`, as before.
- Keys of `token_bindings`, and so of overrides and variants: `opacity` (percent, 0 to 100), `rotation` (degrees), `shadow` and `text_case`. A value out of range is brought into range. `text_case` is for text layers.
- As drawn: a shadow token replaces the layer's shadows, with the ids `<token id>-1`, `-2` and so on; opacity 100 removes the field; a case token stands over the case of single letters. The stored layer is not written.
- Design tokens: `shadow`, `fontFamily`, `fontWeight` and `textCase` (not a DTCG type, reported). A `shadow` of another file may be one object or a list, with px or rem lengths and `inset`.
- `tokens.types.2` is declared when a token of a new kind exists or a color factor is used, `tokens.bindings.3` when one of the new keys or a reference on an item is used.

### Items of the appearance
- `color_token` stands on a solid fill, a gradient stop (of a fill or of a stroke), a stroke and a shadow; `width_token` on a stroke. The item keeps its stored color or thickness; the token's value is what is drawn.
- `BindItemToken {node_id, list, item, stop?, property, token_id}`: `list` is `fills`, `strokes` or `shadows`, `property` is `color` or `width`, and `token_id` null removes the reference and its factor. A color takes a `color` token, a width a number.
- `color_opacity` beside `color_token`, and `fill_color_opacity` on a layer beside the token of `fill`, is a factor from 0 to 1. Drawn alpha = alpha of the token × factor. The token is not changed. A factor without a reference is refused; `fill_color_opacity` of 1 or null removes the field, and removing the fill token removes it too.
- Scopes: a solid fill `fill`, a gradient stop `gradient`, a stroke color `stroke`, a stroke width `stroke_width`, a shadow `shadow`. A new use outside the scope is refused, also when it comes with a whole surface; a use the layer already had stays.
- A reference is a use: the token cannot be deleted, and copy, paste, components and project files carry it along.

### In the HTML export
- A color is `var(--lh-token-…)`, with a factor or a fill opacity `color-mix(in srgb, var(…) N%, transparent)`; a stroke width is `calc(var(…) * 1px)` for a number token.
- `opacity` is `calc(var(…) * 1%)`, `rotation` `rotate(calc(var(…) * 1deg))`, all shadows of a shadow token one `box-shadow: var(…)`, and a letter case `text-transform: var(…)` with the text written as typed. Typeface and weight are written as their variables too.
- Written as the value, with `VARIABLE_WRITTEN_AS_VALUE`: a gradient that fades (CSS needs extra fixed stops), title case, text shadows, and strokes that need a box of their own (their width).
- Tailwind and React write the values of these, as they do for other variables without a theme class. The token file of a delivery bundle carries `token_collections` beside the tokens.

## Slots with an id (`components.slots.2`)
A slot of a component is `{name, node_id, allowed_kinds, allowed_components?, min?, max?}`. With an `id` it is a slot of release 0.3.5 and may also have `description` and `preferred`. A slot without an `id` behaves as before: its content is drawn after the layers of the component, at most one per component, and a document that breaks its limits is refused.

- **Content** is ordinary page layers that are children of the instance. `layer.slot` names the slot and is written only when it is not the first; absent means the first.
- **Drawing.** The content of a slot with an id is drawn inside its frame, where the layout of the frame places it, in place of the example. A slot on the root frame stays at the end of the component. The engine and the export do the same.
- **Shape.** Up to 8 slots; with more than one, every slot needs an id. A slot frame is a frame or group, lies in no other slot frame and carries one slot. `id` is 1 to 64 of `A-Z a-z 0-9 _ -`; name up to 64 characters, description up to 1000, up to 50 preferred and 100 allowed components, limits up to 200.
- **Limits are rules for new content.** `CreateNode` or `CreateInstance` into an instance, and `MoveNode` into an instance or to another slot, are refused when the slot is full or does not take the layer. What is already there stays and is marked `over`, `not_allowed` or `needs`; the minimum refuses nothing. `MoveNode` and `CreateInstance` take `slot`; `CreateNode` carries `node.slot`. A layer that leaves an instance loses `slot`.
- **Changing a component.** Content of a slot that `UpdateComponent` removes is listed and refused without `confirm`; `keep_content` instead stands it next to its instance, where it was drawn. Giving an older slot an id moves its content into the frame, and is listed the same way. Instances that draw a pinned release are left alone.
- **Changing the component of an instance** (variant, swap, migration): content goes to the slot with the same id, else the same name. With no such slot the change is refused and names the slot and the layers. A team merge carries content added on one side to the variant the other side chose.

## Modes, chosen variants and saved styles (`tokens.modes.2`, `tokens.bindings.4`, `styles.saved.1`)
Optional fields. Without them a layer keeps its bytes, its drawing and its exported markup.

- `TokenCollection.modes` = `[{ id, name }]` in order, and `default_mode` (absent: the first). A token's `value`, `alias` and `modes` (light and dark) are its values in the default mode; `mode_values: { <mode id>: { value?, alias?, modes? } }` holds every other mode. A mode without an entry takes the default.
- `Page.modes` and `Node.modes` = `{ <collection id>: <mode id> }`. The nearest wins: layer, its ancestors, page, default. Inside an instance the place of the instance counts. `SetPageModes` sets a page's, `UpdateNode` a layer's. An instance takes its size from the default mode, and a layer inside a nested instance cannot name a mode of its own.
- `Node.variant_tokens` = `{ <axis>: <token id> }` on an instance, with a text or an on/off token. A value the component lacks leaves the stored `variant`. Setting a variant by hand takes the reference of that axis off.
- `Document.styles` = `[{ id, name, description?, kind: "appearance" | "effects", fills?, strokes?, shadows?, blur?, more_blur?, corners? }]`, and `Node.style` / `Node.effect_style` = a style id. The layer keeps its own appearance underneath; an effect style wins for shadows and blurs; a layer takes from a style only what its kind can hold. `CreateStyle`, `UpdateStyle`, `DeleteStyle` and `MoveStyle {id, index}` change the list; `MoveStyle` puts a style at `index` in the whole list, counting the list after the move, and refuses an unknown id or an index out of range. Corners in an appearance style (`styles.corners.1`) are given to every layer but a text and an ellipse, and drop the layer's `radius` variable while they stand.
- Limits: 128 modes in a collection, 1,000 styles.
- A mode or a style in use is not deleted (`MODE_IN_USE`, `STYLE_IN_USE`) unless the command says `detach`; layers then keep what they showed. A mode or a style that a published release uses is not deleted.
- Detection: `tokens.modes.2` for modes on a collection, `mode_values`, or `modes` on a page or layer; `tokens.bindings.4` for `variant_tokens`; `styles.saved.1` for `styles`, `style` or `effect_style`; `styles.corners.1` for a style holding `corners`. Empty maps and lists declare nothing.

## Sets of variants (`components.sets.1`)
`Document.component_sets` is a list of `{id, name, axes, members}`, left out when empty. An axis is `{name, values, switch_on?}`, a member `{component_id, values}` with one value per axis in the order of the axes. Each member is an ordinary component; an instance points at its variant through `component_ref`. The first member is the default. `format_version` stays `1`.

- Valid: 1 to 6 axes and at least one member; a component is in one set; every combination once; names and values trimmed, not empty, at most 64 characters; `switch_on` needs exactly two values; no member has a variant rule axis with the name of an axis of its set. At most 500 variants and 4,000 layers in a set.
- Commands (both cores): `CreateComponentSet {set}`, `UpdateComponentSet {id, patch: {name?, axes?, members?}, confirm?}`, `DeleteComponentSet {id, confirm?}` (the components stay). Renaming a set, an axis or a value touches no instance. `SetInstanceVariant` takes the axes of the set; what is left goes to the rule axes of the member.
- A variable on a rule axis (`variant_tokens`) that the new member lacks rests on the instance until a member with that axis is chosen; choosing the axis by hand takes it off.
- A combination that does not exist: the member must have one of the wanted values, then keeps as many other values as it can, an earlier axis before a later one, then the first in the set.
- Values on a change of variant: a property by its key, else by name and kind; a value on a layer by the path of names and the kind, siblings of one name in their order. A value with a place moves to its key there. A value without one stays under its key and is read past until a member takes it. A value in use wins over a resting one.
- `DeleteComponentSet`, taking a member out and `DeleteComponent` of a member drop the resting values that then belong to no member, and are refused without `confirm`. `DeleteComponent` of a member that instances use is refused and lists them; with `confirm` they move to the nearest member. A member that a pinned release holds goes on drawing its instances.
- A release of the library records the sets of its components; under a pin the variants are those the release recorded.
- A project that uses a set, live or in a release, declares `components.sets.1`, and a build without it refuses the file.
- Shared command cases of both cores: `packages/core/src/__fixtures__/component-set-cases.json`.

## Words of a component (`components.description.1`)
Optional `description` (a text of at most 2,000 characters) and `keywords` (at most 20 words of at most 40 characters) on a component, and on a component in a library release. Characters are code points. Without them a component keeps its bytes; they change no drawing and no export. `format_version` stays `1`.

- `CreateComponent` takes both; `UpdateComponent` takes them in its patch. Null, an empty or blank text and an empty list remove the key. A word given twice, also in other letter case, is kept once, as it was first given. A value over a limit, a blank word and a value of a wrong kind refuse the whole batch.
- A file made elsewhere loses only what no command writes: a word that is blank, too long or no text, the words past the twentieth and a second copy of a word. A description or a list of another form is left out. An older version does not read these keys at all.
- A release records them, so a pinned version shows the words it was published with. A copy of an instance takes them with its component.
- Search (web) asks every word of the query and matches the name, the group, the keywords, the description and the id, in that order; deprecated components come last. Case and marks do not count, and `ł`, `đ`, `ø` match `l`, `d`, `o`.
- Cases both cores must answer the same way: `packages/core/src/__fixtures__/component-description-cases.json`.

## Invariants and numeric decisions to test
- Unique IDs globally per document; exactly one parent for nonroot, matching child links, roots owned by one page, no cycles, bounded tree/refs/count. No implicit cross-document reference. Copy/paste must remap IDs and asset refs atomically. Deleted IDs cannot be silently reallocated; define undo restoration explicitly.
- Propose signed integer fixed units `1/1024` logical CSS px for canonical lengths/positions with checked range <= 2^40 units (safe integers at JS JSON interface). Nonnegative dimensions; percentages, scale/rotation and color channels get explicit fixed representation and bounded range, rather than ambiguous mixed floats. Use checked widened arithmetic for intermediate sizes; overflow returns diagnostic, never wraps/clamps silently. Derived transforms, paths, raster and font metrics may use validated f64/f32 where necessary; tolerances defined in benchmark contract. Quantization at boundaries only; no repeated rounding of canonical inputs. Trial this encoding against design precision and compatibility in N0-02 before format commitment.
- UTF-8 canonical spans use byte offsets on valid grapheme-safe editing boundaries; host adapters explicitly map UTF-16/platform indices to scalar/grapheme/cluster maps. Define normalization policy: preserve original Unicode text, normalize only documented identifier/search keys not user text. Reject invalid span ranges; handle IME composition without splitting grapheme or committing partial composition.
- Visible/locked behavior inherited down graph; mutation scope validated for affected subtree/refs; component/tokens type-consistency; branch references pinned to revisions, not mutable raw pointers. Explicit diagnostics for absent font or geometry overflow. User assets untrusted data, no embedded execution. Provide parser limits on file size, nodes, text length, reference depth, recursion and decoded bytes, selected in M0/M1 measurements and enforced before allocation, never infinite recursion from malformed cycle.

## Operation categories and transactions
`CreateNode`, `UpdateText`, `SetStyle`, `SetLayout`, `Reorder`, `Move`, `Delete`, `Duplicate`, `SetToken`, `DefineComponent`, `CreateInstance`, `SetOverride`, `BindAsset`, `SetRequirement`, `LinkScreen`, and later advanced vector operations. MVP supports only declared subset; no generic arbitrary function execution. Each op carries a stable operation ID, explicit target ID, typed fields, and flags that do not grant permission. Validation resolves all dependencies and generates impacted IDs/diagnostics incl. protected/locked ancestors, limits, type and scope. No automatic multi-project overwrite.

```text
request -> parse bounded schema -> authenticate/authorize host actor + scope
        -> check document/branch/revision and idempotency digest
        -> stage copy/delta; validate all ops and graph invariants
        -> compute affected layout and rule evidence in isolated snapshot
        -> preview diff -> explicit approval for scoped AI/external writes
        -> recheck revision/approval/permissions -> storage transaction
        -> publish new committed revision + ChangeSet or fail without mutation
        -> invalidate derived caches by impact -> notify subscribers
```
UI local owner simple edits may use policy-approved direct batch without modal, still same validation. AI/external changes default propose; approval bound to actor, project, branch, revision, digest, scope and expiration; approval consumed atomically with commit, one-use. `expectedRevision` and `(actor,doc,operationId,digest)` support retries; same ID/different payload fails. Preview lifecycle `draft -> ready -> stale/rejected/applied/expired`. No successful save status until durable commit. Storage failure leaves old durable revision and editable dirty buffer/recovery export state; no inconsistent split between journal, index and canonical snapshot. If process dies mid-commit, restart recovers last complete verified transaction.

Undo/redo is not rewind of global pointer: undo constructs new batch/restored delta referencing original revision, verifies no conflicting subsequent edits; if conflict returns explicit resolution rather than restoring unrelated content. Redo repeats semantic intent at new revision or conflicts. Bounded history/checkpoint compaction, preserve user-visible undo window and pinned branches; never discard retained data silently. Future collaboration M6 separate ADR: CRDT/merge operation reconciliation must pass canonical validation, roles, explicit conflicts and idempotency. No realtime last-writer-wins bypass. Exploration branch shares immutable base, diff by stable IDs and semantic values, three-way merge in transaction; structural changes and token propagation have dependency-aware conflicts. M1 local single writer, multi-tab/window revision lease/conflict test before syncing.

## Storage adapters and platform boundaries
| Host | Local adapter direction | Recovery proof |
|---|---|---|
| Native CLI/desktop | Project directory/atomic snapshot and journal or audited SQLite transaction + asset blob store | Kill during write, disk full, checksum mismatch, rename/permissions, concurrent process lock; old durable revision recoverable |
| Web/WASM | Host IndexedDB transactional checkpoints and optional OPFS blob store | Quota, denied persistence, crash/reload, two tabs, private mode, eviction; explicit download backup |
| Optional hosted | Versioned metadata/revision store and content-addressed blob objects | Tenant auth, optimistic revision, backup and restore, migration rollback; M5+ only |

Storage is host-provided `load`, `commit(expected_revision, delta/snapshot, digest)`, `enumerate`, `read_blob`, `put_staged_blob`, `recover`, `export_backup`. No absolute filesystem path accepted from tools; local CLI sandboxed to project root. Canonical project exports omit credentials, host access tokens and machine-specific state. OS keychain or separate encrypted secret service; browser never embeds keys in document/localStorage. Capture crash/recovery and migration tests with synthetic fixtures and actual errors. Every boundary rejects malformed data before the command service touches state.

## M0/M1 verification
Initial minimal proof includes versioned document, 20 frames × 25 real nodes, create/edit, duplicate ID and cycle rejection, text mutation, transaction rollback, stale revision, idempotency digest, undo/redo as new revision, persistence roundtrip, corrupt input and simulated commit failure. Native and WASM runs compare canonical digests and meaningful diagnostics. Fuzz graph operations and import limits; use property-based randomized valid sequences and invalid mutations, recorded seeds and counterexamples. Full component/token/native format/remote collaboration behavior remains later mapped milestones.
