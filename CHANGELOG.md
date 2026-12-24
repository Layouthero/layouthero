# Changelog

There is no release yet.

## Unreleased

The first public version.

- **Editor**: canvas drawn by an own engine (Rust, WebAssembly), auto layout, sizes for screen widths, components with variants and slots, tokens with modes, text styles, pen tool, pictures, blur and shadows, history with versions.
- **Project steps**: Plan, Explore, Design, Review and Deliver on one document.
- **Prototype**: links between screens, transitions and a preview at the size of a device.
- **Export**: responsive HTML and CSS, React, Tailwind, PNG, PDF, tokens and the `.lhproj` file. Each export lists what it could not carry over.
- **Agents**: command line and MCP server. An agent proposes a change, a person approves it in their own terminal.
- **AI**: optional, with a model on your own computer.
- Works offline after the first visit. Interface in English and Polish.

Known limits: no shared editing, no cloud storage, no import of Figma files; tested automatically in Chromium, less in Safari and on phones; a very large page (over 5,000 layers) reacts more slowly.
