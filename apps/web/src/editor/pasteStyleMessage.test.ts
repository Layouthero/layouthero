import { describe, expect, it } from "vitest";
import type { ApplyStylePlan, StyleApplication } from "@layouthero/core";
import { parseId } from "@layouthero/core";
import { pasteStyleMessage } from "./pasteStyleMessage.ts";

type Application = ApplyStylePlan["applications"][number];
const application = (over: Partial<StyleApplication> = {}): Application => ({ id: parseId("layer-1"), patch: {}, applied: [], skipped: [], missing: [], ...over });
const plan = (over: Partial<ApplyStylePlan> = {}): ApplyStylePlan => ({ ok: true, operations: [{ kind: "UpdateNode", id: parseId("layer-1"), patch: {} }], applications: [application()], ...over });

describe("what a paste of a style says", () => {
  it("is one short sentence when everything was taken", () => {
    expect(pasteStyleMessage(plan())).toEqual({ text: "Wklejono styl.", level: "done" });
  });

  it("names everything else in words, without codes or ids", () => {
    const { text } = pasteStyleMessage(plan({
      applications: [
        application({ skipped: ["surface.strokes.sides", "text.font_size", "text.font_id", "token_bindings.fill", "style"], missing: ["Brand", "Card"] }),
        application({ skipped: ["surface.strokes.sides", "surface.tokens"], missing: ["Brand"] }),
      ],
    }));
    expect(text).toBe("Wklejono styl. Bez: strony obrysu, styl tekstu, tokeny. Brak w tym projekcie: Brand, Card.");
    expect(text).not.toMatch(/token_bindings|surface\.|layer-1/);
  });

  it("says that nothing was pasted when no layer took anything", () => {
    expect(pasteStyleMessage(plan({ operations: [], applications: [application({ skipped: ["surface.blur"] })] }))).toEqual({ text: "Nic nie wklejono. Bez: rozmycie.", level: "info" });
  });
});
