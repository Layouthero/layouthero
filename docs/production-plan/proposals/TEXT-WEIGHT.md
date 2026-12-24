# Weights of the bundled Inter face (`text.weight.1`)

Status: built on the working branch, **not yet decided by the owner**. It can be taken back as one commit.

## 1. What a person gets

The text section of the inspector starts with two fields, font family and weight. Inter has Regular (400), Medium (500), SemiBold (600) and Bold (700). Noto Sans Hebrew and Amiri have one weight. The fields work for one layer and for several; every change is one undo step.

## 2. Storage

A weight is a face of its own. The layer names it in the key it always had, `text.font_id`:

| Weight | `font_id` |
|---|---|
| 400 | `inter-regular-4.0` |
| 500 | `inter-medium-4.0` |
| 600 | `inter-semibold-4.0` |
| 700 | `inter-bold-4.0` |

There is no new key and `format_version` stays 1. An older build has no such face and would leave the text out of the picture without a word, so a document that names a heavier face on a layer, an instance override, a variant or a component property declares `text.weight.1` in `manifest.required_features`. An older build refuses that file and asks for an update. Other documents keep their bytes.

## 3. Text styles

A typography token always carried `font_weight`. Until now the engine ignored it and drew Regular. Now a style with the family Inter is drawn with the nearest weight there is: below 450 Regular, below 550 Medium, below 650 SemiBold, from there Bold. The token keeps the number it was given.

**This changes how existing files look.** Text with a style of 450 or more is drawn heavier and a few percent wider, so a line can break earlier. The three starter kits have a heading style of 600. Nothing in the file changes and no feature is declared for it. Weights of 100 to 300 are still drawn as Regular; the library and the export say so.

## 4. Export and import

HTML, React and Tailwind write the weight that is drawn. A style with a weight in between gets a finding that names both numbers. PNG and PDF use the engine's picture. Import from HTML/CSS reads `font-weight` (`normal`, `bold`, a number), also inherited and the browser's own bold of headings, and names a weight it had to replace.

## 5. Files

The three files come from the official Inter 4.0 release, the one the Regular file is from, under the same OFL 1.1 notice.

| File | SHA-256 |
|---|---|
| `Inter-Medium.ttf` | `1bda81124d6ae26ed16a7201e2bd93766af5a3b14faf79eea14d191ebbd41146` |
| `Inter-SemiBold.ttf` | `0dc98e8aa59585394880f25ab89e6d915ad5134522e961b046ca51fad3a18255` |
| `Inter-Bold.ttf` | `0cb1bc1335372d9e3a0cf6f5311c7cce87af90d2a777fdeec18be605a2a70bc1` |

The engine file grows from 10.47 to 11.70 MB, compressed from 2.99 to 3.58 MB.

## 6. Not part of this

Italics, other families, letter spacing on the canvas, a weight for part of a text, and variable fonts (after V4 by an earlier decision).
