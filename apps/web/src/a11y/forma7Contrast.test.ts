// Forma stage 7: every colour pair introduced by the state panels, offline indicator and
// scroll affordances is >= 4.5:1 for text and >= 3:1 for non-text, in light and dark.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./scanner.ts";

const css = readFileSync(path.resolve(import.meta.dirname, "../index.css"), "utf8");

function block(selectorStart: string): string {
  const idx = css.indexOf(selectorStart);
  if (idx < 0) throw new Error(`Missing CSS block ${selectorStart}`);
  const open = css.indexOf("{", idx);
  return css.slice(open + 1, css.indexOf("\n}", open));
}
const hexTokens = (source: string) =>
  new Map([...source.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map((m) => [m[1]!, m[2]!] as const));

const light = hexTokens(block(":root {"));
const dark = new Map([...light, ...hexTokens(block("body.dark {"))]);

type Pair = [kind: "text" | "non-text", foreground: string, background: string];
const PAIRS: Pair[] = [
  ["text", "text", "panel"], // state title and body
  ["text", "muted", "panel"], // hint, meta, count
  ["text", "text", "raised"], // error detail box
  ["text", "muted", "raised"],
  ["text", "text", "bg"], // offline indicator on the status bar is on --panel; banners on --bg
  ["text", "text", "panel"], // offline indicator
  ["non-text", "danger", "raised"], // error mark
  ["non-text", "warning", "raised"], // blocked mark
  ["non-text", "accent", "raised"], // info mark and loading ring
  ["non-text", "field-border", "bg"], // scroll bar thumb of the horizontal scrollers
  ["non-text", "warning", "panel"], // offline dot
];

describe("Forma stage 7 colour pairs", () => {
  for (const [theme, tokens] of [["light", light], ["dark", dark]] as const) {
    for (const [kind, fg, bg] of PAIRS) {
      it(`${theme}: --${fg} on --${bg} (${kind})`, () => {
        const ratio = contrastRatio(tokens.get(fg)!, tokens.get(bg)!);
        expect(ratio).toBeGreaterThanOrEqual(kind === "text" ? 4.5 : 3);
      });
    }
  }

  it("the loading ring uses --accent, not --control-on (2.82:1 on the dark raised surface)", () => {
    const state = css.slice(css.indexOf("FORMA stage 7: state panels"));
    const ring = state.slice(state.indexOf(".lh-state--loading .lh-state__mark::before"));
    expect(ring.slice(0, 400)).toContain("border-top-color: var(--accent)");
    expect(contrastRatio(dark.get("control-on")!, dark.get("raised")!)).toBeLessThan(3);
  });
});

// WCAG 1.4.11: the edge of a primary button must be >= 3:1 on every surface it sits on, in both themes.
// The edge colour is read from the real rules (`border-color` of `.lh-button--primary`, resting and
// hover) and resolved through the real theme tokens, so a one-off colour in the rule cannot pass.
describe("primary button edge (WCAG 1.4.11)", () => {
  const SURFACES = ["bg", "panel", "raised", "hover", "canvas", "selection"] as const;

  function edgeTokenOf(selector: string): string {
    const rule = block(selector);
    const match = /border-color:\s*var\(--([a-z0-9-]+)\)/.exec(rule);
    if (!match) throw new Error(`${selector} must take its edge from a token, got: ${rule}`);
    return match[1]!;
  }
  const resting = edgeTokenOf(".lh-button--primary {");
  const hover = edgeTokenOf(".lh-button--primary:hover:not(:disabled) {");

  for (const [theme, tokens] of [["light", light], ["dark", dark]] as const) {
    for (const [state, token] of [["resting", resting], ["hover", hover]] as const) {
      for (const surface of SURFACES) {
        it(`${theme}: ${state} edge --${token} on --${surface} is at least 3:1`, () => {
          const edge = tokens.get(token);
          expect(edge, `--${token} is defined for ${theme}`).toBeDefined();
          expect(contrastRatio(edge!, tokens.get(surface)!)).toBeGreaterThanOrEqual(3);
        });
      }
    }
  }

  it("the fill keeps white text at >= 4.5:1 (the edge, not the fill, got lighter)", () => {
    for (const tokens of [light, dark]) {
      expect(contrastRatio(tokens.get("on-primary")!, tokens.get("primary")!)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(tokens.get("on-primary")!, tokens.get("primary-hover")!)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

// The same 1.4.11 rule for the other two controls that drew their edge with --primary (2.7-2.9:1 on
// the dark surfaces): the active stage tab and the pressed tool button. Read from the real rules.
describe("active stage tab and pressed tool edge (WCAG 1.4.11)", () => {
  const SURFACES = ["bg", "panel", "raised", "hover", "canvas", "selection"] as const;
  const RULES: Array<[name: string, selector: string]> = [
    ["active stage tab", ".lh-stage-button--active:hover {"],
    ["pressed tool button", '.lh-tool.lh-button[aria-pressed="true"] {'],
  ];

  for (const [name, selector] of RULES) {
    const token = /border-color:\s*var\(--([a-z0-9-]+)\)/.exec(block(selector))?.[1];

    it(`${name}: edge comes from --primary-edge, not the fill token --primary`, () => {
      expect(token).toBe("primary-edge");
    });

    for (const [theme, tokens] of [["light", light], ["dark", dark]] as const) {
      for (const surface of SURFACES) {
        it(`${theme}: ${name} edge on --${surface} is at least 3:1`, () => {
          expect(token, `${name} must take its edge from a token`).toBeDefined();
          expect(contrastRatio(tokens.get(token!)!, tokens.get(surface)!)).toBeGreaterThanOrEqual(3);
        });
      }
    }
  }

  it("the old --primary edge was below 3:1 on a dark surface (why the token changed)", () => {
    const worst = Math.min(...SURFACES.map((surface) => contrastRatio(dark.get("primary")!, dark.get(surface)!)));
    expect(worst).toBeLessThan(3);
  });
});
