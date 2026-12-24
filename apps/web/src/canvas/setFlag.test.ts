import { describe, expect, it } from "vitest";
import { DocumentStore } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { setFlagCommand } from "./nodeCommand.ts";

describe("showing and hiding locked layers", () => {
  it("is one step, also inside locked layers, and every lock is closed again", () => {
    const store = new DocumentStore({
      document: documentOf("Locks", [[
        layer("frame", "Outer", [0, 0, 300, 300], { locked: true }),
        layer("frame", "Inner", [0, 0, 200, 200], { inside: "Outer", locked: true }),
        layer("rect", "Card", [0, 0, 100, 100], { inside: "Inner", locked: true, visible: false }),
        layer("rect", "Free", [0, 0, 50, 50], { inside: "Inner" }),
      ]]),
    });
    const flags = () => Object.fromEntries(store.getDocument().manifest.pages[0]!.nodes.map((node) => [node.name, [node.visible, node.locked]]));
    const before = flags();
    const set = (field: "locked" | "visible", ids: string[], value: boolean) => {
      const built = setFlagCommand({ document: store.getDocument(), pageId: store.getDocument().manifest.pages[0]!.id.value, ids, field, value });
      return built.ok && store.applyBatch(built.batch).ok;
    };
    expect(set("visible", ["Card", "Free"], true)).toBe(true);
    expect(flags()).toEqual({ ...before, Card: [true, true] });
    expect(set("visible", ["Card", "Free"], false)).toBe(true);
    expect(flags()).toEqual({ ...before, Card: [false, true], Free: [false, false] });
    store.undo();
    store.undo();
    expect(flags()).toEqual(before);
    // A lock inside a locked layer is still opened from the outside in.
    expect(set("locked", ["Card"], false)).toBe(false);
  });
});
