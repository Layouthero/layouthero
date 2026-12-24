# V4 in WebKit and Firefox

Measured on 23 December 2026 on macOS 15 (Apple silicon) with the production build, in the engines of Playwright 1.55:
Chromium 140, Firefox 141 and WebKit 26.0. "Before" and "after" are the state before and after the repairs of that day.

**WebKit of Playwright is not Safari, and above all not Safari on an iPhone.** It is the same engine without the rest:
no touch keyboard, no memory limits of iOS, no system pinch, no "add to home screen", no private window of Safari. Nobody
has opened V4 in the real Safari or on a phone yet.

How to repeat: `npx playwright install webkit firefox`, then in `apps/web`
`npx vitest run src/real/browsers.real`. An engine that is not installed is skipped, and the name of its group says
"nothing of it was tested". `LH_ENGINE=firefox npx vitest run src/real/<file>` runs an older real test in another engine.

## Main path

Each cell is one part of `apps/web/src/real/browsers.real.browser.test.ts`. A part passes only when the stored document,
the pixels of the canvas or the bytes of the file are right, not when a screen opens.

| Path | What is checked | Chromium | Firefox before → after | WebKit before → after |
| --- | --- | --- | --- | --- |
| New project from an example, draw, drag, resize, undo, redo, open again | geometry in the stored document after each step, equal after a reload; keys with ⌘ | works | works → works | works → works |
| Zoom by wheel with Ctrl and with ⌘, by keys | the point under the pointer stays within 1.5 px; the page itself is not zoomed | works | works → works | works → works |
| Polish text with combining characters on the canvas | the field shows all words while they are written; the stored text; ink in each quarter of the layer | works | **the field stayed as narrow as at the start and hid the beginning** → works | works → works |
| PNG and SVG pasted; an SVG with a script | size of the layers, colours on the canvas, the refusal | works; **the refusal was a Polish sentence in the English interface** → works | the same → works | the same → works |
| HEIC, AVIF, WebP, TIFF, BMP, GIF, CMYK JPEG: dropped, pasted, chosen | see the table below | **the paste said a Polish sentence without advice** → works | the same → works | **not settled**: before, two runs and neither came to its end; after, it passed whole in four runs and stopped half-way in at least five ([below](#this-machine-and-webkit)) |
| History: compare and bring back an earlier point | the stored names | works | works → works | works → works |
| Two tabs | the second says that the first saved, does not overwrite it, and has it after a reload | works | works → works | works → works |
| Play through a link and back | the colour of the frame shown | works | works → works | works → works |
| Every export: website, React, Tailwind, notes, single files, project, PNG, PDF, 1×–3× package | each ZIP is read and holds the words, sizes and colours of the PNG, frame of the PDF; the project file opened again has equal layers | works; **area names lost Polish letters** → kept | the same → works | works; **area names lost Polish letters** → kept |
| Offline | the server is really stopped: the app starts again, opens a file, draws it, keeps a change | works | works → works | works → works |
| The colour picker at 390 px | it lies over the inspector, has the keyboard from the start and keeps Tab; a colour is taken from the design beside it | **the picker opened behind the inspector, and at every width without the keyboard** → works | the same → works | the same → works |
| A colour from the design, without an eyedropper of the browser | one press, one edit, nothing else is chosen; Escape ends it | has its own | **no way to do it** → works | **no way to do it** → works |
| A window that has buttons alone | Tab and Shift+Tab reach every button and never the page behind | works | works → works | **Tab went to the page behind the window** → works |
| A switch of the View menu with the mouse; the focus after a window | the switch turns and the menu stays; the button that opened the window has the focus | works | works → works | **the menu closed and the switch did not turn** → works |
| A layer copied into a project in another tab, cut, pasted back | the stored layers of both projects | works | works → works | **nothing was copied, nothing was cut** → works |
| A double click on a layer with another one behind it | the clicked layer is selected | works | works → works | **the layer behind was selected** → works |
| Dark, 390 px, touch | a file by its button, a tap chooses a layer, no page scrolls sideways | works | works → works | works → works |
