# Changelog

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
