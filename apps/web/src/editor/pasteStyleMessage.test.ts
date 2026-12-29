import { describe, expect, it } from "vitest";
import type { ApplyStylePlan, StyleApplication } from "@layouthero/core";
import { parseId } from "@layouthero/core";
import { pasteStyleMessage } from "./pasteStyleMessage.ts";

const application = (over: Partial<StyleApplication> = {}) => ({ id: parseId("layer-1"), patch: {}, applied: [], skipped: [], missing: [], detached: [], ...over });
const plan = (over: Partial<ApplyStylePlan> = {}): ApplyStylePlan => ({ ok: true, operations: [{ kind: "UpdateNode", id: parseId("layer-1"), patch: {} }], applications: [application()], left: { locked: 0, hidden: 0 }, style: { kind: "layouthero.style", format_version: 1, source_kind: "rect", fields: {} }, ...over });

describe("what a paste of a style says", () => {
  it("is one short sentence when everything was taken", () => {
    expect(pasteStyleMessage(plan())).toEqual({ text: "Wklejono styl.", level: "done" });
  });

  it("names everything else in the same message, without codes or ids", () => {
    const { text } = pasteStyleMessage(plan({
      left: { locked: 2, hidden: 1 },
      applications: [
        application({ skipped: ["surface.corners", "text.font_size", "text.font_id", "token_bindings.fill", "style"], missing: ["Brand", "Card"] }),
        application({ skipped: ["surface.corners", "surface.tokens"], missing: ["Brand"], detached: ["Raised"] }),
      ],
    }));
    expect(text).toBe("Wklejono styl. Pominięte zablokowane warstwy: 2. Pominięte ukryte warstwy: 1. Bez: narożniki, styl tekstu, tokeny. Brak w tym projekcie: Brand, Card. Odłączony zapisany styl: Raised.");
    expect(text).not.toMatch(/token_bindings|surface\.|layer-1/);
  });

  it("says that nothing was pasted when every layer was left out", () => {
    expect(pasteStyleMessage(plan({ operations: [], applications: [], left: { locked: 1, hidden: 0 } }))).toEqual({ text: "Nic nie wklejono. Pominięte zablokowane warstwy: 1.", level: "info" });
  });
});
