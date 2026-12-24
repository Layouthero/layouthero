# Text alignment and a text layer's own line height (`text.paragraph.1`)

Status: **approved by the owner on 2026-12-22 and implemented.** Additive and optional; `format_version` stays 1.

## 1. Fields

Two optional keys of the text body (`Node.text`), next to `characters`, `font_size` and `font_id`:

| Key | Values | Absent (default) |
|---|---|---|
| `align` | `"left"`, `"center"`, `"right"` | The lines start where the text starts: left in a left-to-right paragraph, right in a right-to-left one. |
| `line_height` | CSS px, a finite number from 4 to 1 000 000 000 (`MAX_COORDINATE`) | The font's own line height. |

- `null` means absent. Editors remove the key instead of writing `null`.
- `left` and `right` are physical sides, also in right-to-left text. There is no `start`, `end` or `justify`: `start` is the absent key, and the engine does not justify lines.
- The lower limit of 4 px keeps out CSS multiples such as `1.4`. As pixels they would draw all lines on top of each other.
- The values belong to the whole layer. The format has no styled runs inside a text layer, so there is nothing to mix within one. Lines that use a fallback font (Hebrew, Arabic) keep the layer's line height and alignment.

## 2. Precedence

Line height, first match wins (the same order as the font size today):

1. the text style of the layer: an inline `overrides.typography`, else the bound typography token (`token_bindings.typography`), also through an alias or a theme mode;
2. the layer's own `text.line_height`;
3. the font's own metrics.

A typography token always carries a line height, so a layer with a text style shows the style's value. Its own value stays in the file and counts again once the style is detached. The inspector shows the field as set by the style.

Alignment is not part of a text style. The layer's own `text.align` always decides.

Component instances take both values from the component node. They can be changed for one instance or one variant like the other text properties, when the component allows the key:

- keys `text.align` and `text.line_height` (or `<layer>.text.align`); the value `null` returns to the default;
- key `text` replaces characters, size and font. `align` and `line_height` that it does not name stay as in the component; `null` clears them.

Detaching an instance writes the values it was drawn with. Per-width overrides (`width_overrides`) do not carry these keys.

## 3. Drawing

- Each line is placed in the box of the layer: `left` at the left edge, `right` at the right edge, `center` in the middle. Spaces at the end of a line do not count.
- A line wider than the box begins at the start edge of its paragraph, as in CSS, so that its beginning stays visible.
- The difference between the line height and the font's own height is split above and below the glyphs (CSS half-leading). Wrapping does not change. A box that hugs its height grows and shrinks with it.
- A box that hugs its width is as wide as its longest line. A single line looks the same with every alignment; shorter lines move within that width.
- Clicking works on the box of the layer, so alignment does not change it. The text editor on the canvas shows the same alignment, size and line height, so the caret and the selection are next to the text they belong to. It is a browser text field: while a person types a space at the end of a centered or right-aligned line, that space still counts there.

## 3a. Letter spacing of a layer (`text.spacing.1`)

Approved by the owner on 2026-12-24 (decision D11). One more optional key of the text body:

| Key | Values | Absent (default) |
|---|---|---|
| `letter_spacing` | CSS px, a finite number from -1 000 000 000 to 1 000 000 000 (the limits of a text style); negative brings letters closer | No extra space. |

- **Precedence**, first match wins: a text style that states a letter spacing (also `0`); the layer's own value; none. A text style that states no letter spacing leaves the layer's own value in force. While the style's value counts, the layer's stays in the file and counts again once the style is detached; the inspector shows the field as set by the style.
- It can be changed for one instance or one variant with the key `text.letter_spacing`, when the component allows it; `null` returns to none. A replaced `text` keeps what it does not name. Detaching writes the value the instance was drawn with. Per-width overrides do not carry it, as they carry no text.
- The engine, the editor on the canvas, PNG, PDF and the HTML, React and Tailwind exports draw it. SVG export writes vector layers only and has no text.
- **Arabic** (and Syriac, N'Ko) is written joined, so the layer's own letter spacing is not applied to it, as browsers do not apply it. A text style's letter spacing is still applied by the engine to every character, as before this key, and then differs from the export for such text.
- The inspector takes the key away when `0` is typed. A file or a command may hold `0`.
- A document that uses it declares `text.spacing.1`. Without the key its bytes do not change. Commands refuse other values and the whole batch with them; a file that already holds one keeps it without an effect and without the feature. An older file whose text already held a usable `letter_spacing` had it reported as an unknown field and its text left out of the engine's picture; it is drawn now.
- Import from HTML/CSS does not read `letter-spacing` yet.

## 4. Files

- A document that uses a valid value on a page layer, a component layer, an instance override or a variant declares `text.paragraph.1` in `manifest.required_features`. A build without it refuses the file and asks for an update; it does not drop the values.
- A document without the keys keeps its bytes and its pixels.
- Commands, proposals and pasted operations with a value outside section 1 are refused. AI and MCP agents set the fields with the operations that already edit text (`CreateNode`, `UpdateNode`, `SetOverride`, `CreateComponent`, `UpdateComponent`); there is no new operation or permission.
- A file written earlier may hold a value that is not valid, because nothing checked it. It still opens. The value stays in the file, has no effect and is reported as `UNSUPPORTED_FIELD` on its layer, as before. It does not declare the feature. It goes away when a person sets a valid value, and copies of the layer leave it out.

## 5. Files from the starter kits

The kits have always written both keys, without an effect. After this change a person who opens such a project sees:

- the label of kit buttons in the middle of the button instead of at its left edge;
- lines 1.4 times as high as the font size instead of about 1.21 times: single lines sit 1 to 3 px lower, and wrapped text is taller. In a box of fixed height the end of a long text can be cut off earlier;
- no change in text with a text style: the style decided the line height before too;
- no more `UNSUPPORTED_FIELD` message on those layers.

Nothing is removed or rewritten on opening. The next save adds `text.paragraph.1`, and from then on an older build refuses the file.

## 6. Export and import

HTML, React and Tailwind write `text-align` and a `line-height` in px. A browser places a line by the spaces at its end too, so for a layer with `align` the export leaves those spaces out. PNG and PDF use the engine's picture. SVG export writes vector layers only and has no text. Import from HTML/CSS reads `text-align` (`left`, `center`, `right`) and a `line-height` in px or as a multiple of the font size; other values are reported.
