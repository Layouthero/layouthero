// A link to a place that is not on the screen at the window's width leads to the top of that screen. A browser does
// nothing with a `#name` whose element is not drawn (`display: none`), so at those widths the element stays drawn, with
// no size and nothing to see or hear, and asks to be brought far below the top of the window: the page scrolls to its
// top. It needs no script and no second element with the same id.

/** The element as something a browser can scroll to and nobody meets: no room, not seen, not read, not pressed. */
export const COLLAPSED =
  "visibility: hidden !important; position: absolute !important; left: 0 !important; top: 0 !important; width: 0 !important; height: 0 !important; min-width: 0 !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; overflow: hidden !important;";

/** The rule of the targeted element: the margin is longer than any page, and a scroll stops at the top of it. */
export const landsAtTop = (anchor: string): string => `[id="${anchor}"] { scroll-margin-top: 999999px !important; }`;
