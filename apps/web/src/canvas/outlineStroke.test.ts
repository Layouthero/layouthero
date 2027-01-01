import { describe, expect, it } from "vitest";
import { setLocale, translateCount } from "../i18n/index.ts";
import { describeLosses } from "./outlineStroke.ts";

const docWith = (nodes: Array<{ id: string; name: string; semantic_role?: string }>) =>
  ({
    manifest: {
      pages: [{ nodes: nodes.map((node) => ({ ...node, id: { value: node.id } })) }],
    },
    components: [],
  }) as never;

describe("describeLosses", () => {
  it("says what goes, grouped by layer, and drops the stroke that becomes the shape", () => {
    setLocale("en");
    const result = describeLosses(
      "outline-stroke",
      [
        { kind: "stroke", name: "Hidden fill", what: "s1" },
        { kind: "fill", name: "Hidden fill", what: "f1" },
        { kind: "token", name: "Hidden fill", what: "width_token" },
      ],
      docWith([{ id: "n1", name: "Hidden fill" }]),
    );
    expect(result.total).toBe(2);
    expect(result.lines).toEqual([
      "Hidden fill: its fill, the link of the stroke width to a token",
    ]);
    expect(result.lines.join(" ")).not.toContain("s1");
    expect(result.lines.join(" ")).not.toContain("f1");
    expect(result.lines.join(" ")).not.toContain("width_token");
  });

  it("asks nothing when the only loss is the stroke that becomes the shape", () => {
    setLocale("en");
    const result = describeLosses(
      "outline-stroke",
      [{ kind: "stroke", name: "Line", what: "s1" }],
      docWith([{ id: "n1", name: "Line" }]),
    );
    expect(result.total).toBe(0);
    expect(result.lines).toEqual([]);
  });

  it("keeps a stroke that goes in a flatten, grouped per layer", () => {
    setLocale("en");
    const result = describeLosses(
      "flatten",
      [
        { kind: "layer", name: "Box B", what: "n2" },
        { kind: "fill", name: "Box B", what: "paint" },
        { kind: "opacity", name: "Box B", what: "opacity" },
        { kind: "stroke", name: "Box A", what: "s9" },
        { kind: "prototype-link", name: "Box B", what: "link-1" },
      ],
      docWith([
        { id: "n1", name: "Box A" },
        { id: "n2", name: "Box B" },
      ]),
    );
    expect(result.total).toBe(5);
    expect(result.lines).toEqual([
      "Box B: the layer itself, its fill, its opacity, its prototype link",
      "Box A: its stroke",
    ]);
  });

  it("never repeats a fragment and caps the lines at five", () => {
    setLocale("en");
    const losses = Array.from({ length: 7 }, (_, i) => ({
      kind: "fill" as const,
      name: `Layer ${i}`,
      what: `f${i}`,
    }));
    losses.push({ kind: "fill", name: "Layer 0", what: "f0" });
    const result = describeLosses(
      "flatten",
      losses,
      docWith(losses.map((loss) => ({ id: loss.what, name: loss.name }))),
    );
    expect(result.lines).toHaveLength(5);
    expect(result.extra).toBe(2);
    expect(result.lines[0]).toBe("Layer 0: its fill");
  });

  it("counts private layers without naming them", () => {
    setLocale("pl");
    const result = describeLosses(
      "flatten",
      [
        { kind: "layer", name: "Secret", what: "n1" },
        { kind: "fill", name: "Secret", what: "f1" },
        { kind: "layer", name: "Secret two", what: "n2" },
        { kind: "fill", name: "Shown", what: "f2" },
      ],
      docWith([
        { id: "n1", name: "Secret", semantic_role: "private" },
        { id: "n2", name: "Secret two", semantic_role: "private" },
        { id: "n3", name: "Shown" },
      ]),
    );
    expect(result.privateCount).toBe(2);
    expect(result.lines).toEqual(["Shown: wypełnienie"]);
    expect(translateCount("pl", "outline.ask.private", 2)).toBe("2 warstwy prywatne");
    expect(translateCount("pl", "outline.ask.private", 5)).toBe("5 warstw prywatnych");
    expect(translateCount("pl", "outline.ask.private", 1)).toBe("1 warstwa prywatna");
  });

  it("translates every kind in Polish without ids or field names", () => {
    setLocale("pl");
    const result = describeLosses(
      "flatten",
      [
        { kind: "stroke", name: "A", what: "s1" },
        { kind: "fill", name: "A", what: "f1" },
        { kind: "token", name: "A", what: "stroke_width" },
        { kind: "style", name: "A", what: "ink" },
        { kind: "effects", name: "A", what: "shadows" },
        { kind: "opacity", name: "A", what: "opacity" },
        { kind: "override", name: "A", what: "label" },
        { kind: "variant", name: "A", what: "size" },
      ],
      docWith([{ id: "n1", name: "A" }]),
    );
    expect(result.lines).toEqual([
      "A: obrys, wypełnienie, połączenie szerokości obrysu z tokenem, zapisany styl, cień, nieprzezroczystość, nadpisanie, wybór wariantu",
    ]);
    expect(result.lines[0]).not.toContain("s1");
    expect(result.lines[0]).not.toContain("stroke_width");
  });
});
