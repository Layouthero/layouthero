# Changelog

## 0.2.3, pre-alpha, 2026-12-25

- **Styles inside a sentence**: select letters and give them their own typeface, weight, italic, size, color, underline, strikethrough, letter case, superscript or subscript, and a link. Set the thickness, offset and color of an underline. The canvas, Play and every export draw them.
- **Links**: a link on a part of a text is a real link in Play and in the HTML and React exports. Only web, mail and phone addresses are accepted.
- **Paste**: text pasted inside a layer keeps its basic formatting and safe links. Hold Shift to paste the letters only.
- **Many layers at once**: italic, lines, superscript, subscript, letter case and link for all selected texts. Changing the size, typeface, weight or color of a layer now also changes letters that had their own.
- **Google Fonts**: when GitHub limits downloads for a while, the message says so and no longer blames your connection.

Known limits: italic needs an italic font file in the project; the bundled fonts have none. PNG and PDF have no links. A part of the text of a component instance cannot be styled on its own: do it in the component. Emoji show as empty boxes on the canvas, in PNG and in PDF, as before.

Projects from 0.2.2 and older open as before. A project with styles inside a sentence needs 0.2.3 or later: 0.2.2 and older refuse to open it and leave the file as it is.

## 0.2.2, pre-alpha, 2026-12-25

- **Google Fonts**: find a typeface by name in the dialog of project fonts and add the files you choose. Nothing is asked of any host until you allow downloads. Then only the chosen file is downloaded from raw.githubusercontent.com (GitHub), which sees the address of your computer. The file is kept in the project with its source and license, and nothing is loaded from the network afterwards.
- **A sample first**: "Show sample" writes a line in the chosen files before you add them, with the words of the selected text. Only the files you chose are downloaded, and they are not kept unless you add them.
- **Fonts move with the work**: layers pasted into another project, and a section moved there, take their project fonts along.
- **Text styles**: the samples in the library are written with the font of the style.
- A font file that the browser cannot read gets its own message and is no longer called damaged.

Known limits: the list of families is fixed with each version. A family without a weight axis is drawn at its default weight only. A color font is drawn in one color on the canvas, in PNG and in PDF. Files over 10 MB do not work.

Projects from 0.2.1 and older open as before. A typeface from Google Fonts needs nothing newer than 0.2.1.

## 0.2.1, pre-alpha, 2026-12-24

- **Your own font**: add a TTF or OTF file to a project, in the text section of the inspector or by dropping the file on the window. Use it in text layers and in text styles. The file is saved with the project and travels with every export, together with the license you state.
- **No silent replacement**: a file that is damaged, too large or not allowed to be embedded is refused with the reason. When a font lacks letters that a text uses, or its file is missing, the inspector says so.
- **Arabic, Syriac and N'Ko** stay joined on the canvas, in PNG and in PDF when a text style sets a letter spacing. Older projects with such a text look different: the letters are no longer pulled apart.

Known limits: WOFF, WOFF2, font collections and variable OTF files do not work. A text pasted into another project does not take its font along: add the same file there.

Projects from 0.1.0 and 0.2.0 open as before. A project with a font of its own needs 0.2.1 or later.

## 0.2.0, pre-alpha, 2026-12-24

- **Layer opacity**: any layer, group or component instance can be see-through. A group fades as one picture, so its parts do not show through each other. The canvas and every export draw it, and the design check asks you to judge the contrast of see-through text yourself.
- **Letter spacing of one text**: set it on a layer, without making a text style. A text style that has its own letter spacing still wins.
- **Export**: a project with one page is now `index.html` and `index.css`, so a web server opens it by itself. Before, the name was `document-<id>.html`. A script that looks for the old name needs the new one.
- **English**: messages, warnings and generated names that were still Polish in the English interface, the command line and the MCP server are in English.
- **Keyboard**: a button in Plan, Connections or the width ranges, pressed in the moment the page appears, no longer loses the focus on the way to its field.
- A project from a newer version is refused with the names of the features this version lacks.

Projects from 0.1.0 open as before. A project that uses layer opacity or the letter spacing of a layer needs 0.2.0 or later.

## 0.1.0, pre-alpha, 2026-12-24

The first public version.

- **Editor**: canvas drawn by an own engine (Rust, WebAssembly), auto layout, sizes for screen widths, components with variants and slots, tokens with modes, text styles, pen tool, pictures, blur and shadows, history with versions.
- **Project steps**: Plan, Explore, Design, Review and Deliver on one document.
- **Prototype**: links between screens, transitions and a preview at the size of a device.
- **Export**: responsive HTML and CSS, React, Tailwind, PNG, PDF, tokens and the `.lhproj` file. Each export lists what it could not carry over.
- **Agents**: command line and MCP server. An agent proposes a change, a person approves it in their own terminal.
- **AI**: optional, with a model on your own computer.
- Works offline after the first visit. Interface in English and Polish.

Known limits: no shared editing, no cloud storage, no import of Figma files; tested automatically in Chromium, less in Safari and on phones; a very large page (over 5,000 layers) reacts more slowly.
