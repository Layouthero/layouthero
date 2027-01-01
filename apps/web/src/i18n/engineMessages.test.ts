// GO02: engine messages exist in one language; the UI translates them by rule code.
import { describe, expect, it } from "vitest";
import { analyzeNodeLayoutDiagnostics } from "@layouthero/core";
import type { QualityIssue, QualityRuleId } from "@layouthero/quality";
import { instantiateStarterKit } from "../kits/starterKits.ts";
import { pl } from "./pl.ts";
import { briefIssueText, findingFixText, findingText, layoutDiagnosticText, namesInText } from "./engineMessages.ts";

const POLISH = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;
const names = { layer: (id: string) => `L-${id}`, readable: (text: string) => text };
const issue = (ruleId: QualityRuleId, message: string, fix?: string): QualityIssue => ({
  ruleId,
  severity: "warning",
  message,
  nodeIds: [{ value: "a" }, { value: "b" }],
  ...(fix ? { fix: { description: fix, safe: true, kind: "manual" as const } } : {}),
  evidence: { revision: 1, snapshotHash: "x" },
});

describe("GO02 audit findings in the chosen language", () => {
  const samples: Array<[QualityRuleId, string, string]> = [
    ["CONTRAST_LOW", "Text contrast ratio 1.53 against its background is below minimum 4.5 (WCAG AA).", "1,53:1"],
    ["TEXT_OVERLAP", "Text nodes a and b overlap in frame f at preview width 320, 390 px.", "Przy szerokości: 320, 390 px."],
    ["TEXT_TOO_LONG", "Text a needs 131 px of height and its box has 22 px at preview width 320, 390 px.", "Tekst „L-a” potrzebuje 131 px wysokości, a ma 22 px, więc jego dalszych linii nie widać. Przy szerokości: 320, 390 px."],
    ["TARGET_TOO_SMALL", "Target a is 16 by 16.5 px; at least 24 by 24 px is easier to press at preview width 320 px.", "„L-a” ma 16 × 16,5 px. Łatwiej trafić w cel, który ma co najmniej 24 × 24 px. Przy szerokości: 320 px."],
    ["VALUE_NOT_LINKED", "Value #E53935 (paint) is written by hand in 1 place; use a token.", "Wartość #E53935 jest wpisana ręcznie w 1 miejscu zamiast brać token."],
    ["VALUE_NOT_LINKED", "Value #E53935 (paint) is written by hand in 2 places; use a token.", "w 2 miejscach"],
    ["TEXT_CLIPPED", "Node a extends beyond parent p bounds (right edge by 12.5 px, bottom edge by 3 px) at preview width 320 px.", "„L-a” wystaje poza „L-p”. Przy szerokości: 320 px."],
    ["MISSING_FONT", 'Font "Helvetica Neue" is not available (light theme); a substitute is drawn.', "Helvetica Neue"],
    ["TOKEN_UNRESOLVED", 'Token "brand" has no value in the dark theme; used by 3 layer(s).', "ciemnym"],
    ["TOKEN_UNRESOLVED", "Token binding fill references unresolved token t.", "fill"],
    ["TOKEN_ALIAS_CYCLE", "Token alias cycle detected starting at t1.", "tokenów"],
    ["TOKEN_UNKNOWN_ALIAS", "Token references unknown alias t9.", "t9"],
    ["MISSING_ASSET", "Asset abc is referenced by 2 node(s) but missing from project storage.", "2"],
    ["COMPONENT_MISSING_STATES", "Component c is missing 4 variant combination(s).", "4"],
    ["CONTROL_NO_FOCUS_STATE", "Set 'Button' has states but no focus look.", "Button"],
    ["CONTROL_NO_FOCUS_STATE", "Set 'Tom's button' has states but no focus look.", "Tom's button"],
    ["KEYBOARD_PATH_MISSING", "Interactive node a (button) has no accessible name for keyboard path.", "L-a"],
    ["PROTOTYPE_LINK_DANGLING_TARGET", "Link from Buy (a) points to f9, which does not exist.", "Link z warstwy „L-a” prowadzi do ramki, której już nie ma."],
    ["COORDINATE_OUT_OF_BOUNDS", "geometry.x 9 is out of bounds for node a.", "geometry.x"],
    ["WIDTH_INVALID", "min exceeds max for node a.", "L-a"],
    ["CONTRAST_MANUAL_REVIEW", "Text sits over an image: contrast cannot be computed.", "ręcznie"],
  ];

  it("both languages carry the facts of the audit in the words of the app", () => {
    for (const [rule, message, fact] of samples) {
      const english = findingText(issue(rule, message), "en", names);
      expect(english, rule).not.toMatch(POLISH);
      expect(english, rule).not.toMatch(/\bnodes?\b/i);
      const polish = findingText(issue(rule, message), "pl", names);
      expect(polish, rule).toContain(fact);
      expect(polish, rule).not.toMatch(/\b(the|is|are|not|of|node|below)\b/i);
    }
    const fix = issue("MISSING_FONT", samples[3]![1], "Choose an available font.");
    expect(findingFixText(fix, "pl")).toBe(pl["findingFix.font"]);
    expect(findingFixText(fix, "en")).toBe("Choose an available font.");
  });

  it("says a missing or private social picture with the page's name and no id, in both languages", () => {
    const missing = issue("SITE_SEARCH_IMAGE_MISSING", "The social picture of page About names frame hero-1, which is no longer in the document.");
    expect(findingText(missing, "en", names)).toBe("The page “About” has no social picture: its frame is no longer in the document.");
    expect(findingText(missing, "pl", names)).toBe("Strona „About” nie ma obrazu do udostępniania: jej ramki nie ma już w dokumencie.");
    const priv = issue("SITE_SEARCH_IMAGE_PRIVATE", "The social picture of page About is a private layer, so the website has none.");
    expect(findingText(priv, "en", names)).toBe("The social picture of “About” is a private layer, so the website has none.");
    expect(findingText(priv, "pl", names)).toBe("Obraz do udostępniania strony „About” jest warstwą prywatną, więc witryna go nie ma.");
    expect(findingText(missing, "en", names)).not.toContain("hero-1");
    expect(findingText(missing, "pl", names)).not.toContain("hero-1");
  });

  it("layout sentences from the engine are Polish in pl and English in en", () => {
    const document = instantiateStarterKit("kit-saas", "GO02");
    const page = document.manifest.pages[0]!;
    const node = structuredClone(page.nodes[0]!);
    node.min = [500, 500];
    node.max = [10, 10];
    page.nodes[0] = node;
    const [diag] = analyzeNodeLayoutDiagnostics(document, page.id.value, node.id.value, null);
    // The engine says it in English; the app writes its own sentence, with sizes on spaces that do not break.
    expect(layoutDiagnosticText(diag!, "pl")).toBe("min (500\u00a0×\u00a0500) przekracza max (10\u00a0×\u00a010).");
    expect(layoutDiagnosticText({ code: "OVERFLOW_VERTICAL", message: "Vertical overflow" }, "pl")).toBe(pl["layoutDiag.overflowY"]);
    const english = layoutDiagnosticText(diag!, "en");
    expect(english).toContain("min (500\u00a0×\u00a0500) is larger than max (10\u00a0×\u00a010)");
    expect(english).not.toMatch(POLISH);
    const finding = findingText({ ...issue("INVALID_CONSTRAINT", `${diag!.message} (320 px)`) }, "en", names);
    expect(finding).toBe(`${english} At width: 320 px.`);
  });

  it("names a grid-order difference with a quoted layer name intact, in both languages", () => {
    const message = "The layers of “Siatka „Główna”” are seen in another order than they are read. “Przycisk „Kup”” is seen before “Drugi”.";
    expect(layoutDiagnosticText({ code: "GRID_ORDER_DIFFERS", message }, "pl")).toBe("Warstwy „Siatka „Główna”” widać w kolejności innej niż kolejność czytania. „Przycisk „Kup”” widać przed „Drugi”.");
    expect(layoutDiagnosticText({ code: "GRID_ORDER_DIFFERS", message }, "en")).toBe(message);
    expect(layoutDiagnosticText({ code: "GRID_ORDER_DIFFERS", message: "Something else entirely." }, "pl")).toBe("Something else entirely.");
  });

  it("brief validation messages have an English form for every code", () => {
    const text = briefIssueText({ code: "MISSING_FRAME", severity: "error", message: "Ramka x nie istnieje.", entityId: "screen-1" }, "en");
    expect(text).toContain("#1");
    expect(text).not.toMatch(POLISH);
  });
});

describe("P2-B-05: layer names in engine messages", () => {
  const names = new Map([["hero-title", "Title"], ["a1", "Card"], ["frame", "Never"], ["3f0c2a52-0b1e-4c5d-8f1a-0123456789ab", "Badge"]]);
  it("replaces ids of any form, and no plain word of the sentence", () => {
    const text = "Text nodes hero-title and 3f0c2a52-0b1e-4c5d-8f1a-0123456789ab overlap in frame a1 at preview width 320, 390 px.";
    expect(namesInText(text, (id) => names.get(id))).toBe("Text nodes Title and Badge overlap in frame Card at preview width 320, 390 px.");
    expect(namesInText("Layer unknown-1 is gone.", (id) => names.get(id))).toBe("Layer unknown-1 is gone.");
  });
});
