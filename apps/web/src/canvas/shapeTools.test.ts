// How new layers are numbered and which picture they get in the layer list.
import { describe, expect, it } from "vitest";
import type { Node } from "@layouthero/core";
import { documentOf, layer } from "../test/realDoc.ts";
import { nextEllipseName, nextRectName } from "./frameCommand.ts";
import { pictureKind } from "./NodeKindIcon.tsx";
import { nextNumber } from "./shapeTools.ts";

const pageOf = (...nodes: Node[]) => documentOf("Names", [nodes]).manifest.pages[0]!;
const named = (name: string) => layer("rect", name, [0, 0, 10, 10]);
const point = { x: 0, y: 0 };
const path = (name: string): Node => ({ ...named(name), surface: { curves: [{ id: "c", p0: point, c1: point, c2: point, p1: point }] } as unknown as Node["surface"] });
const pencil = (n: number) => `Pencil ${n}`;

describe("the number of a new layer", () => {
  it("does not count layers of another name", () => {
    expect(nextNumber(pageOf(), pencil)).toBe(1);
    expect(nextNumber(pageOf(path("Arrow 1"), path("Path 7"), named("Pencil case"), named("Pencil 2 copy")), pencil)).toBe(1);
  });

  it("is one more than the highest, so a deleted layer leaves no name twice", () => {
    expect(nextNumber(pageOf(path("Pencil 2")), pencil)).toBe(3);
    expect(nextNumber(pageOf(path("Pencil 9"), path("Pencil 10")), pencil)).toBe(11);
  });

  it("reads a name whose number is not at the end", () => {
    expect(nextNumber(pageOf(named("4. star")), (n) => `${n}. star`)).toBe(5);
  });

  it("does not follow a number that nobody counts to", () => {
    expect(nextNumber(pageOf(named("Pencil 20261231235959")), pencil)).toBe(1);
  });

  it("does not count a polygon, a star or a path as a rectangle", () => {
    const polygon: Node = { ...named("Polygon 1"), shape: { kind: "polygon", sides: 5 } };
    const page = pageOf(polygon, path("Arrow 1"), named("Hero"));
    expect(nextRectName(page)).toMatch(/ 2$/);
    expect(nextEllipseName(page)).toMatch(/ 1$/);
  });
});

describe("pictureKind", () => {
  it("tells a polygon and a star from a rectangle", () => {
    expect(pictureKind({ ...named("a"), shape: { kind: "polygon", sides: 5 } })).toBe("polygon");
    expect(pictureKind({ ...named("a"), shape: { kind: "star", points: 5, ratio: 0.5 } })).toBe("star");
    expect(pictureKind({ ...layer("ellipse", "a", [0, 0, 10, 10]), shape: { kind: "arc", start: 0, sweep: 90, inner: 0 } })).toBe("ellipse");
    expect(pictureKind(named("a"))).toBe("rect");
    expect(pictureKind(path("a"))).toBe("path");
  });
});
