// D18: contrast is judged for text against its real composited background, with WCAG thresholds.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type Paint } from "@layouthero/core";
import { checkContrast, defaultOptions, makeEvidence } from "./index";

const solid = (r: number, g: number, b: number, a = 255): Paint => ({ kind: "solid", r, g, b, a });

function node(id: string, over: Partial<Node> & { size?: number } = {}): Node {
  const { size, ...rest } = over;
  return {
    id: parseId(id),
    kind: "rect",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: rest.kind === "text" ? { characters: "Hello", font_size: size ?? 14, font_id: "inter-regular-4.0" } : null,
    ...rest,
  } as Node;
}

function run(nodes: Node[], roots: string[] = [nodes[0]!.id.value], scope?: Set<string>) {
  const doc = {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "T",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p1"), name: "p", nodes, ordered_root_ids: roots.map((r) => parseId(r)) }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as unknown as Document;
  const ev = makeEvidence({ revision: 1, document: doc });
  return checkContrast(doc, defaultOptions(), ev, scope ? { nodeIds: scope } : undefined);
}

const ratioOf = (message: string) => Number(/ratio (\d+\.\d+)/.exec(message)![1]);

describe("checkContrast (D18)", () => {
  it("does not flag decorative fills: a pale grey rectangle with no text is fine", () => {
    expect(run([node("pale", { paint: solid(250, 250, 250) })])).toEqual([]);
    expect(run([node("pale", { kind: "ellipse", paint: solid(240, 240, 240) })])).toEqual([]);
  });

  it("uses the 4.5 threshold for normal text against the white page", () => {
    // #767676 on white = 4.54:1 (passes), #777777 = 4.48:1 (fails). Reference values from WCAG tooling.
    expect(run([node("t", { kind: "text", paint: solid(0x76, 0x76, 0x76) })])).toEqual([]);
    const issues = run([node("t", { kind: "text", paint: solid(0x77, 0x77, 0x77) })]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ ruleId: "CONTRAST_LOW", severity: "warning" });
    expect(ratioOf(issues[0]!.message)).toBeCloseTo(4.48, 2);
  });

  it("judges a text of only a private-use symbol like any other text", () => {
    const symbol = node("t", { kind: "text", paint: solid(0x77, 0x77, 0x77) });
    symbol.text = { ...symbol.text!, characters: String.fromCodePoint(0xe123) };
    const issues = run([symbol]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ ruleId: "CONTRAST_LOW", severity: "warning" });
  });

  it("counts a text as large only when it is large at every width", () => {
    // #888888 on white = 3.54:1: enough for large text, not for small.
    const ranged = (size: number) => node("t", { kind: "text", size: 24, paint: solid(0x88, 0x88, 0x88), width_overrides: [{ range_ids: [parseId("phone")], set: { text: { font_size: size } } }] });
    expect(run([ranged(30)])).toEqual([]);
    const issues = run([ranged(12)]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ ruleId: "CONTRAST_LOW" });
  });

  it("is an error below 3:1", () => {
    const issues = run([node("t", { kind: "text", paint: solid(0xcc, 0xcc, 0xcc) })]); // 1.6:1
    expect(issues[0]).toMatchObject({ ruleId: "CONTRAST_LOW", severity: "error" });
  });

  it("composites a translucent text colour over the background before comparing", () => {
    // Black at alpha 128 over white = #7f7f7f... = 3.95:1 -> below 4.5, above 3.
    const faded = run([node("t", { kind: "text", paint: solid(0, 0, 0, 128) })]);
    expect(faded).toHaveLength(1);
    expect(ratioOf(faded[0]!.message)).toBeCloseTo(3.99, 1);
    expect(faded[0]!.severity).toBe("warning");
    // Fully opaque black is 21:1 and passes.
    expect(run([node("t", { kind: "text", paint: solid(0, 0, 0, 255) })])).toEqual([]);
  });

  it("judges text against its parent fill, not against white", () => {
    // White text on #1a1a1a passes (17.4:1); the same text on a pale card fails.
    const dark = [node("card", { kind: "frame", paint: solid(0x1a, 0x1a, 0x1a), children: [parseId("t")] }), node("t", { kind: "text", paint: solid(255, 255, 255), parent_id: parseId("card") })];
    expect(run(dark)).toEqual([]);
    const pale = [node("card", { kind: "frame", paint: solid(0xee, 0xee, 0xee), children: [parseId("t")] }), node("t", { kind: "text", paint: solid(255, 255, 255), parent_id: parseId("card") })];
    const issues = run(pale);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.nodeId?.value).toBe("t");
    expect(ratioOf(issues[0]!.message)).toBeCloseTo(1.16, 2); // 1.05 / (0.855 + 0.05)
  });

  it("composites translucent layers: a 50% black scrim over white makes white text pass only at 4:1", () => {
    // scrim rgba(0,0,0,128) over white = rgb(127,127,127) -> white text 4.00:1 -> warning at 14px
    const nodes = [
      node("card", { kind: "frame", paint: solid(0, 0, 0, 128), children: [parseId("t")] }),
      node("t", { kind: "text", paint: solid(255, 255, 255), parent_id: parseId("card") }),
    ];
    const issues = run(nodes);
    expect(issues).toHaveLength(1);
    expect(ratioOf(issues[0]!.message)).toBeCloseTo(4.0, 1);
  });

  it("uses the 3:1 threshold for large text (24px, or 18.66px bold via typography override)", () => {
    const grey = solid(0x80, 0x80, 0x80); // 3.95:1 on white
    expect(run([node("big", { kind: "text", size: 24, paint: grey })])).toEqual([]);
    expect(run([node("small", { kind: "text", size: 23, paint: grey })])).toHaveLength(1);
    const bold = node("bold", {
      kind: "text",
      size: 19,
      paint: grey,
      overrides: { typography: { font_family: "Inter", font_size: 19, line_height: 24, font_weight: 700 } },
    });
    expect(run([bold])).toEqual([]);
    // Large text still fails below 3:1.
    expect(run([node("big", { kind: "text", size: 30, paint: solid(0xbb, 0xbb, 0xbb) })])[0]).toMatchObject({ ruleId: "CONTRAST_LOW", severity: "error" });
  });

  it("uses a sibling painted below the text (same free-layout parent, overlapping box)", () => {
    const parent = node("f", { kind: "frame", children: [parseId("bg"), parseId("t")], geometry: { x: 0, y: 0, width: 300, height: 200, rotation: 0 } });
    const bg = node("bg", { paint: solid(10, 20, 60), parent_id: parseId("f"), geometry: { x: 10, y: 10, width: 100, height: 50, rotation: 0 } });
    const overlapping = node("t", { kind: "text", paint: solid(30, 30, 30), parent_id: parseId("f"), geometry: { x: 20, y: 20, width: 60, height: 20, rotation: 0 } });
    expect(run([parent, bg, overlapping])).toHaveLength(1); // dark text on navy
    const apart = node("t", { kind: "text", paint: solid(30, 30, 30), parent_id: parseId("f"), geometry: { x: 150, y: 20, width: 60, height: 20, rotation: 0 } });
    expect(run([parent, bg, apart])).toEqual([]); // beside the navy block, on white
    // A sibling painted ABOVE the text does not count.
    const above = node("f2", { kind: "frame", children: [parseId("t2"), parseId("bg2")] });
    const t2 = node("t2", { kind: "text", paint: solid(30, 30, 30), parent_id: parseId("f2"), geometry: { x: 20, y: 20, width: 60, height: 20, rotation: 0 } });
    const bg2 = node("bg2", { paint: solid(10, 20, 60), parent_id: parseId("f2"), geometry: { x: 10, y: 10, width: 100, height: 50, rotation: 0 } });
    expect(run([above, t2, bg2])).toEqual([]);
  });

  it("ignores hidden layers beneath the text and hidden text", () => {
    const parent = node("f", { kind: "frame", children: [parseId("bg"), parseId("t")] });
    const hiddenBg = node("bg", { visible: false, paint: solid(10, 20, 60), parent_id: parseId("f") });
    const t = node("t", { kind: "text", paint: solid(30, 30, 30), parent_id: parseId("f") });
    expect(run([parent, hiddenBg, t])).toEqual([]);
    const hiddenText = node("t", { kind: "text", visible: false, paint: solid(250, 250, 250), parent_id: parseId("f") });
    expect(run([node("f", { kind: "frame", children: [parseId("t")] }), hiddenText])).toEqual([]);
  });

  it("reads solid and gradient surface fills as background, and marks what it cannot sample (images) for manual review", () => {
    const card = (fills: unknown[]) => [
      node("card", { kind: "frame", children: [parseId("t")], surface: { fills } as never }),
      node("t", { kind: "text", paint: solid(255, 255, 255), parent_id: parseId("card") }),
    ];
    const navy = { id: "a", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: 10, g: 20, b: 60, a: 255 } } };
    expect(run(card([navy]))).toEqual([]);
    const paleGradient = {
      id: "g", visible: true, opacity: 1, blend: "normal",
      paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [
        { id: "1", offset: 0, color: { r: 240, g: 240, b: 240, a: 255 } },
        { id: "2", offset: 1, color: { r: 240, g: 240, b: 240, a: 255 } },
      ] } },
    };
    expect(run(card([paleGradient]))).toHaveLength(1);
    const image = { id: "i", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "x", status: "ok" } };
    // Stage 3 (M4-01.03): an image under the text is no longer silently skipped; it is a
    // "manual review required" finding (neither pass nor fail).
    const imageIssues = run(card([image]));
    expect(imageIssues).toHaveLength(1);
    expect(imageIssues[0]).toMatchObject({
      ruleId: "CONTRAST_MANUAL_REVIEW",
      severity: "info",
      nodeId: { value: "t" },
      manualReview: { reason: "image_background" },
    });
  });

  it("flags an icon-only button whose fill melts into the page, but not decorative shapes or labelled buttons", () => {
    const pale = solid(0xf0, 0xf0, 0xf0); // 1.15:1 on white
    const iconButton = run([node("b", { kind: "frame", semantic_role: "button", paint: pale })]);
    expect(iconButton).toHaveLength(1);
    expect(iconButton[0]).toMatchObject({ ruleId: "CONTRAST_LOW", severity: "warning" });
    expect(iconButton[0]!.message).toContain("1.4.11");
    expect(run([node("b", { kind: "frame", paint: pale })])).toEqual([]); // no role: decorative
    const labelled = [node("b", { kind: "frame", semantic_role: "button", paint: pale, children: [parseId("l")] }), node("l", { kind: "text", paint: solid(0, 0, 0), parent_id: parseId("b") })];
    expect(run(labelled)).toEqual([]);
    const strong = run([node("b", { kind: "frame", semantic_role: "button", paint: solid(0x20, 0x40, 0xa0) })]);
    expect(strong).toEqual([]);
  });

  it("keeps the CONTRAST_LOW code, evidence and node scope filter", () => {
    const nodes = [node("a", { kind: "text", paint: solid(0xcc, 0xcc, 0xcc) }), node("b", { kind: "text", paint: solid(0xcc, 0xcc, 0xcc) })];
    const all = run(nodes, ["a", "b"]);
    expect(all.map((i) => i.ruleId)).toEqual(["CONTRAST_LOW", "CONTRAST_LOW"]);
    expect(all[0]!.evidence.revision).toBe(1);
    expect(run(nodes, ["a", "b"], new Set(["b"])).map((i) => i.nodeId?.value)).toEqual(["b"]);
  });
});

describe("M4-01.03 measured pair and unrecognised backgrounds", () => {
  it("records the colour pair, ratio and threshold on a failure", () => {
    const issues = run([node("t", { kind: "text", paint: solid(150, 150, 150) })]);
    expect(issues[0]!.contrast).toEqual({ foreground: "#969696", background: "#ffffff", ratio: 2.96, threshold: 4.5 });
  });

  it("asks for manual review of a control over an image instead of skipping it", () => {
    const issues = run(
      [
        node("photo", { kind: "image", paint: { kind: "none" }, asset_ref: "a".repeat(64) }),
        node("btn", { semantic_role: "button", paint: solid(250, 250, 250) }),
      ],
      ["photo", "btn"],
    );
    expect(issues.map((i) => [i.ruleId, i.nodeId?.value])).toEqual([["CONTRAST_MANUAL_REVIEW", "btn"]]);
  });
});

describe("checkContrast with a see-through layer (paint.opacity.1)", () => {
  const black = solid(0, 0, 0);
  const reasons = (issues: ReturnType<typeof run>) => issues.map((issue) => [issue.ruleId, issue.manualReview?.reason]);
  const review = [["CONTRAST_MANUAL_REVIEW", "layer_opacity"]];
  const frame = (over: Partial<Node>, ...children: string[]) => node("f", { kind: "frame", children: children.map(parseId), ...over });
  const label = (over: Partial<Node> = {}) => node("t", { kind: "text", paint: black, parent_id: parseId("f"), ...over });

  it("never passes a faded text silently, whether the layer itself or a layer around it is faded", () => {
    expect(run([frame({}, "t"), label()], ["f"])).toEqual([]);
    expect(run([frame({ opacity: 1 }, "t"), label({ opacity: 1 })], ["f"])).toEqual([]);
    for (const opacity of [0.9, 0]) {
      expect(reasons(run([frame({}, "t"), label({ opacity })], ["f"]))).toEqual(review);
      expect(reasons(run([frame({ opacity }, "t"), label()], ["f"]))).toEqual(review);
    }
  });

  it("asks for a review of text over a faded layer and of a faded control", () => {
    const back = node("b", { paint: solid(255, 255, 255), opacity: 0.5 });
    const over = node("t", { kind: "text", paint: black });
    expect(reasons(run([back, over], ["b", "t"]))).toEqual(review);
    const button = node("k", { paint: solid(0, 0, 0), semantic_role: "button", opacity: 0.2 });
    expect(reasons(run([button]))).toEqual(review);
  });

  it("changes the fingerprint of the review with the opacity", () => {
    const fingerprint = (opacity: number) => run([node("t", { kind: "text", paint: black, opacity })])[0]!.manualReview!.fingerprint;
    expect(fingerprint(0.5)).not.toBe(fingerprint(0.6));
  });
});
