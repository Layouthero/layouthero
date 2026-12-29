// The sentences for frame-from-cells refusals, in the words of the catalog: a layer that would
// move is named (with the width, when there is one), and a locked layer that only needs to keep
// its cell gets its own sentence, not the mover's.
import { beforeEach, describe, expect, it } from "vitest";
import { setLocale, translateNow, type Locale } from "../i18n/index.ts";
import type { FrameFromCellsRefusal } from "@layouthero/core";
import { frameFromCellsDone, frameFromCellsName, frameFromCellsRefusal } from "./frameFromCellsUi.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

beforeEach(() => setLocale("en"));

const say = (refusal: FrameFromCellsRefusal) => frameFromCellsRefusal(translateNow as never, refusal);

describe("frameFromCellsRefusal", () => {
  it("names the layer that would move, with the width when there is one", () => {
    expect(say({ kind: "wouldMove", name: "card-2" })).toBe("card-2 would move, so the rectangle cannot be framed.");
    expect(say({ kind: "wouldMove", name: "card-2", width: "Phone" })).toBe("At the Phone width, card-2 would move, so the rectangle cannot be framed.");
  });

  it("gives a locked layer that only keeps its cell its own sentence", () => {
    expect(say({ kind: "lockedPin", name: "card-2" })).toBe("card-2 is locked, so its cell cannot be kept.");
  });

  it("keeps the mover sentence for a locked layer inside the rectangle", () => {
    expect(say({ kind: "lockedLayer", name: "card-2" })).toBe("card-2 is locked, so it cannot move into a frame.");
  });

  it("says the picture could not be checked, in both languages", () => {
    setLocale("en");
    expect(say({ kind: "unverified" })).toBe("The picture could not be checked, so the rectangle cannot be framed.");
    setLocale("pl");
    expect(say({ kind: "unverified" })).toBe("Nie można było sprawdzić obrazu, więc prostokąt nie może zostać obramowany.");
  });
});

const done = (locale: Locale, fixedTracks: Parameters<typeof frameFromCellsDone>[4], fixedParentTracks: Parameters<typeof frameFromCellsDone>[5] = []) =>
  frameFromCellsDone(translateNow as never, locale, "F", [], fixedTracks, fixedParentTracks);

describe("frameFromCellsDone", () => {
  it("joins track numbers with the conjunction of the interface language", () => {
    setLocale("pl");
    expect(done("pl", [{ axis: "row", index: 0, size: 1 }, { axis: "row", index: 1, size: 1 }]))
      .toBe("Utworzono ramkę F. Wiersze 1 i 2 nowej ramki mają teraz stałe wysokości, ponieważ ustaliły je warstwy spoza niej.");
    setLocale("en");
    expect(done("en", [{ axis: "row", index: 0, size: 1 }, { axis: "row", index: 1, size: 1 }, { axis: "row", index: 2, size: 1 }]))
      .toBe("Made the frame F. Rows 1, 2, and 3 of the new frame have fixed heights now, because a layer outside set them.");
  });
  it("says what was fixed in the grid around the frame", () => {
    setLocale("en");
    expect(done("en", [], [{ axis: "row", index: 0, size: 1 }]))
      .toBe("Made the frame F. Row 1 of the grid has a fixed height now, so that nothing moves.");
    expect(done("en", [], [{ axis: "column", index: 0, size: 1 }, { axis: "column", index: 1, size: 1 }]))
      .toBe("Made the frame F. Columns 1 and 2 of the grid have fixed widths now, so that nothing moves.");
  });
  it("names the width a fix belongs to", () => {
    setLocale("en");
    expect(done("en", [{ axis: "row", index: 1, size: 1, width: "Phone" }]))
      .toBe("Made the frame F. At the Phone width, row 2 of the new frame has a fixed height now, because a layer outside set it.");
    expect(done("en", [], [{ axis: "row", index: 0, size: 1, width: "Phone" }]))
      .toBe("Made the frame F. At the Phone width, row 1 of the grid has a fixed height now, so that nothing moves.");
  });
});

describe("frameFromCellsRefusal with a distance", () => {
  it("names the layer, the distance and the width", () => {
    setLocale("en");
    expect(say({ kind: "wouldMove", name: "card-2", by: 80, width: "Phone" }))
      .toBe("At the Phone width, card-2 would move by 80 px, so the rectangle cannot be framed.");
    expect(say({ kind: "wouldMove", name: "card-2", by: 16 }))
      .toBe("card-2 would move by 16 px, so the rectangle cannot be framed.");
  });
});

describe("frameFromCellsName", () => {
  const pageOf = (...names: string[]) => {
    const root = boxNode("board", null, names.map((_, index) => `made-${index}`), { kind: "frame", layout: { kind: "grid", columns: 3, gap: 16, row_gap: 16, padding: { top: 24, right: 24, bottom: 24, left: 24 }, align: "start" } });
    return boxDocument([root, ...names.map((name, index) => boxNode(`made-${index}`, "board", [], { kind: "frame", name }))]).manifest.pages[0]!;
  };
  it("starts at 1, whatever other frames the page holds", () => {
    setLocale("en");
    expect(frameFromCellsName(translateNow as never, pageOf())).toBe("Frame from cells 1");
    expect(frameFromCellsName(translateNow as never, pageOf("Card", "Menu"))).toBe("Frame from cells 1");
  });
  it("takes the first free number", () => {
    setLocale("en");
    expect(frameFromCellsName(translateNow as never, pageOf("Frame from cells 1", "Frame from cells 2"))).toBe("Frame from cells 3");
    expect(frameFromCellsName(translateNow as never, pageOf("Frame from cells 2"))).toBe("Frame from cells 1");
  });
});
