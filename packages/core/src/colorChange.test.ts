// V5-F11: one color changed everywhere (C100).
import { describe, expect, it } from "vitest";
import shared from "./__fixtures__/color-change-case.json";
import nestedCase from "./__fixtures__/color-change-nested-case.json";
import { BLUE, NEAR_RED, RED, apply, colorDocument, layer, nestedDocument } from "./colorChange.fixture";
import { DocumentStore, documentColors, layerReasons, parseDocumentJson, parseId, planColorChange, similarColors, toJson, type ColorChangePlan, type Document } from "./index";

const where = (place: { holderName: string; nodeName?: string; kind: string }) => `${place.holderName}/${place.nodeName ?? "-"} ${place.kind}`;
const count = (plan: ColorChangePlan, kind: string) => plan.places.filter((place) => place.kind === kind).length;

function change(document: Document, variables?: string[]) {
  const plan = planColorChange(document, { from: RED, to: BLUE, ...(variables ? { variables } : {}) });
  const store = new DocumentStore({ document });
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations });
  if (!result.ok) throw new Error(result.error.message);
  return { plan, store, changed: store.getDocument() };
}

describe("layerReasons", () => {
  it("names a layer left by itself or by a layer around it, and an excluded one", () => {
    const nodes = [
      layer("parent", { locked: true }),
      layer("child", { parent_id: parseId("parent") }),
      layer("own", { locked: true }),
      layer("secret", { semantic_role: "private" }),
      layer("plain"),
      layer("hidden-child", { parent_id: parseId("hidden-parent") }),
      layer("hidden-parent", { visible: false }),
    ];
    const reason = layerReasons(nodes, new Set(["plain"]));
    expect(["parent", "child", "own", "secret", "plain", "hidden-child"].map((id) => reason(id))).toEqual(["locked", "locked", "locked", "private", "excluded", null]);
  });
});

describe("planColorChange", () => {
  it("takes the similar colors a person ticked along, in the same commands", () => {
    const document = colorDocument();
    const plan = planColorChange(document, { from: RED, also: [NEAR_RED], to: BLUE });
    const store = new DocumentStore({ document });
    expect(store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations })).toMatchObject({ ok: true });
    const headline = store.getDocument().manifest.pages[0]!.nodes.find((node) => node.name === "headline")!;
    expect(headline.paint).toMatchObject(BLUE);
    expect((headline.text as { runs: { color: object }[] }).runs.map((run) => run.color)).toEqual([BLUE, BLUE]);
    expect(plan.places.length).toBe(planColorChange(document, { from: RED, to: BLUE }).places.length + planColorChange(document, { from: NEAR_RED, to: BLUE }).places.length);
    // A color that is already the new one is not a place.
    expect(planColorChange(document, { from: RED, also: [BLUE], to: BLUE }).places.length).toBe(planColorChange(document, { from: RED, to: BLUE }).places.length);
  });

  it("names every place by its kind", () => {
    const { plan } = change(colorDocument());
    expect(plan.places.map(where).sort()).toEqual([
      "Badge/badge fill", "Badge/badge fill", "Main/Badge Instance fill", "Main/Badge Instance text_run",
      "Main/badge fill", "Main/deep fill", "Main/deep fill", "Main/deep gradient_stop",
      "Main/edged gradient_stop", "Main/edged shadow", "Main/edged stroke",
      "Main/headline fill", "Main/headline text_run", "Main/hidden fill", "Main/plain fill", "Second/- page_canvas",
    ]);
    expect([count(plan, "fill"), count(plan, "stroke"), count(plan, "gradient_stop"), count(plan, "shadow"), count(plan, "text_run"), count(plan, "page_canvas")]).toEqual([9, 1, 2, 1, 2, 1]);
    expect(plan.places.filter((place) => place.where === "component").map(where)).toEqual(["Badge/badge fill", "Badge/badge fill"]);
    expect(plan.places.filter((place) => place.where === "instance")).toHaveLength(2);
  });

  it("names what it leaves, and why", () => {
    const { plan, changed } = change(colorDocument());
    expect(plan.left.map((place) => `${where(place)} ${place.reason}`).sort()).toEqual([
      "Main/safe fill locked", "Main/seal fill locked", "Main/secret fill private", "Seal/seal fill locked_source",
    ]);
    const paint = (name: string) => [...changed.manifest.pages.flatMap((p) => p.nodes), ...changed.components.flatMap((c) => c.nodes)].find((n) => n.name === name)!.paint;
    for (const name of ["safe", "seal", "secret"]) expect(paint(name)).toMatchObject(RED);
    expect(paint("plain")).toMatchObject(BLUE);
  });

  it("changes nothing that it did not name, and is one undo step", () => {
    const document = colorDocument();
    const { store, changed, plan } = change(document);
    const rest = JSON.stringify(changed).split(JSON.stringify(RED).slice(1, -1)).length - 1;
    // What still is red: the four places left, two variables (one in its dark mode), the hidden paint under the
    // fills of `deep`, the undrawn color of the painted stroke, and the copy a bound layer keeps.
    expect(rest).toBe(plan.left.length + 2 + 3);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages).toEqual(document.manifest.pages);
    expect(store.getDocument().components).toEqual(document.components);
    expect(store.getDocument().tokens).toEqual(document.tokens);
  });

  it("lists the variables with that color and changes only the chosen ones, in the mode that has it", () => {
    const document = colorDocument();
    expect(planColorChange(document, { from: RED, to: BLUE }).variables).toEqual([
      { id: "t-brand", name: "Brand", modes: ["value"], layers: 1 },
      { id: "t-night", name: "Night", modes: ["dark"], layers: 0 },
    ]);
    const { plan, changed } = change(document, ["t-brand", "t-night"]);
    expect(plan.places.filter((place) => place.kind === "variable").map(where)).toEqual(["Brand/- variable", "Night/- variable"]);
    const token = (name: string) => changed.tokens.find((item) => item.name === name)!;
    expect(token("Brand")).toMatchObject({ value: BLUE, modes: { dark: BLUE } });
    expect(token("Night").modes).toEqual({ dark: BLUE });
    expect(token("Alias")).toMatchObject({ value: null, alias: { value: "t-brand" } });
  });

  it("leaves what a pinned library release shows, and names the release", () => {
    const document = apply(colorDocument(),
      { kind: "UpdateNode", id: parseId("seal"), patch: { locked: false } },
      { kind: "PublishLibraryRelease", version: "1.0.0" },
      { kind: "PinLibraryRelease", version: "1.0.0" });
    const { plan, changed } = change(document);
    expect(plan.left.filter((place) => place.reason === "library").map(where).sort()).toEqual(["1.0.0/badge fill", "1.0.0/badge fill", "1.0.0/seal fill"]);
    expect(changed.library!.releases).toEqual(document.library!.releases);
    // The components as they are now follow, so the next release has the new color.
    expect(changed.components.find((c) => c.name === "Seal")!.nodes[0]!.paint).toMatchObject(BLUE);
  });

  it("leaves what was told not to be read, without naming it", () => {
    const plan = planColorChange(colorDocument(), { from: RED, to: BLUE, excluded: new Set(["plain", "secret", "tpl-Badge-badge"]) });
    expect(plan.withheld).toBe(4);
    expect(JSON.stringify([plan.places, plan.left, plan.operations])).not.toMatch(/"plain"|"secret"|"tpl-Badge-badge"/);
  });

  it("hands out no value of a layer that may not be read, also not inside a map of values", () => {
    // The instance has words of its own for `badge-text`; a plan that rewrites its values would repeat them.
    const plan = planColorChange(colorDocument(), { from: RED, to: BLUE, excluded: new Set(["tpl-Badge-badge-text"]) });
    expect(JSON.stringify(plan)).not.toContain("Mine");
    expect(plan.operations.some((operation) => operation.kind === "UpdateNode" && operation.id.value === "inst")).toBe(false);
    expect(plan.withheld).toBe(2);
  });

  it("does nothing when the two colors are the same or nobody has the color", () => {
    for (const input of [{ from: RED, to: RED }, { from: { r: 1, g: 2, b: 3, a: 255 }, to: BLUE }]) {
      const plan = planColorChange(colorDocument(), input);
      expect([plan.places, plan.operations]).toEqual([[], []]);
    }
  });

  it("lists the colors of the file, the most used first, and those close to one of them", () => {
    const colors = documentColors(colorDocument());
    expect(colors[0]!.color).toEqual(RED);
    expect(similarColors(colors, RED).map((entry) => entry.color)).toEqual([NEAR_RED]);
  });

  // benchmarks/native/commands/tests/color_change.rs applies the same commands to the same file.
  it("writes the file the shared case names, from the commands it names", () => {
    const parsed = parseDocumentJson(JSON.stringify(shared.document));
    if (!parsed.ok) throw parsed.error;
    const { plan, changed } = change(parsed.value, ["t-brand", "t-night"]);
    expect(plan.operations).toEqual(shared.operations);
    const after = JSON.parse(toJson(changed));
    expect({ pages: after.manifest.pages, components: after.components, tokens: after.tokens }).toEqual(shared.expected);
  });

  it("stays quick in a file with many components", () => {
    const document = structuredClone(colorDocument());
    const page = document.manifest.pages[0]!;
    for (let i = 0; i < 5000; i += 1) {
      const name = `many-${i}`;
      page.nodes.push({ ...page.nodes.find((n) => n.name === "plain")!, id: parseId(name), name });
      page.ordered_root_ids.push(parseId(name));
    }
    for (let i = 0; i < 2000; i += 1) {
      const root = { ...page.nodes.find((n) => n.name === "plain")!, id: parseId(`tpl-K${i}-many-${i}`) };
      document.components.push({ id: parseId(`K${i}`), name: `K${i}`, root_node_id: root.id, nodes: [root], overrides_whitelist: [] });
    }
    const start = performance.now();
    const plan = planColorChange(document, { from: RED, to: BLUE });
    const ms = performance.now() - start;
    console.log(`color change planned over 5,000 layers and 2,000 components: ${Math.round(ms)} ms`);
    expect(plan.places.filter((place) => place.where === "component").length).toBeGreaterThan(2000);
    expect(ms).toBeLessThan(2500);
  }, 60_000);

  it("goes through the page the same number of times for 5 components and for 50", () => {
    const reads = (count: number) => {
      const document = structuredClone(colorDocument());
      const page = document.manifest.pages[0]!;
      const plain = page.nodes.find((node) => node.name === "plain")!;
      for (let i = 0; i < count; i += 1) {
        page.nodes.push({ ...plain, id: parseId(`many-${i}`), name: `many-${i}` });
        page.ordered_root_ids.push(parseId(`many-${i}`));
        const root = { ...plain, id: parseId(`tpl-K${i}-many-${i}`) };
        document.components.push({ id: parseId(`K${i}`), name: `K${i}`, root_node_id: root.id, nodes: [root], overrides_whitelist: [] });
      }
      let read = 0;
      const layers = page.nodes;
      Object.defineProperty(page, "nodes", { get: () => ((read += 1), layers) });
      expect(planColorChange(document, { from: RED, to: BLUE }).places.length).toBeGreaterThanOrEqual(2 * count);
      return read;
    };
    expect(reads(50)).toBe(reads(5));
  });

  it("changes 5,000 layers in one step", () => {
    const document = structuredClone(colorDocument());
    const page = document.manifest.pages[0]!;
    for (let i = 0; i < 5000; i += 1) {
      const name = `many-${i}`;
      page.nodes.push({ ...page.nodes.find((n) => n.name === "plain")!, id: parseId(name), name });
      page.ordered_root_ids.push(parseId(name));
    }
    const start = performance.now();
    const { plan } = change(document);
    const ms = performance.now() - start;
    console.log(`color change over 5,000 layers: ${Math.round(ms)} ms`);
    expect(plan.places.length).toBeGreaterThan(5000);
    expect(ms).toBeLessThan(5000);
  });
});

describe("planColorChange, what is drawn from other fields", () => {
  const solid = { kind: "solid" as const, ...RED };

  it("changes the color of an underline, in a layer and in a component", () => {
    const text = (characters: string) => ({ characters, font_size: 16, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 3, underline: true, underline_color: RED }] });
    const document = apply(colorDocument(),
      { kind: "UpdateNode", id: parseId("headline"), patch: { text: text("Big news") as never } },
      { kind: "UpdateComponent", id: parseId("Badge"), patch: { node_patches: [{ id: parseId("tpl-Badge-badge-text"), patch: { text: text("New") as never } }] } });
    const { plan, changed } = change(document);
    const runs = [...changed.manifest.pages[0]!.nodes, ...changed.components.flatMap((c) => c.nodes)].filter((n) => n.name === "headline" || n.id.value === "tpl-Badge-badge-text").map((n) => n.text!.runs![0]!.underline_color);
    expect(runs).toEqual([BLUE, BLUE]);
    expect(plan.places.filter((place) => place.kind === "text_run" && place.nodeName !== "Badge Instance").map(where).sort()).toEqual(["Badge/badge-text text_run", "Main/headline text_run"]);
  });

  it("changes the values a component holds for a component placed in it, which are drawn", () => {
    const { plan, changed } = change(nestedDocument());
    const inner = changed.components.find((c) => c.name === "Card")!.nodes.find((n) => n.kind === "instance")!;
    expect(inner.overrides.paint).toMatchObject(BLUE);
    // The layer the card is made from holds the same value, so both are named.
    expect(plan.places.filter((place) => place.where !== "layer").map(where).sort()).toEqual(["Card/Chip Instance fill", "Card/Chip Instance fill", "Main/Chip Instance fill", "Main/Chip Instance fill"]);
  });

  it("names them as left when a pinned library release shows them, and as left in a locked layer", () => {
    const released = apply(nestedDocument(), { kind: "PublishLibraryRelease", version: "1.0.0" }, { kind: "PinLibraryRelease", version: "1.0.0" });
    expect(planColorChange(released, { from: RED, to: BLUE }).left.map((place) => `${where(place)} ${place.reason}`)).toContain("1.0.0/Chip Instance fill library");
    const locked = apply(nestedDocument(), { kind: "UpdateNode", id: parseId("chip-in-card"), patch: { locked: true } });
    expect(planColorChange(locked, { from: RED, to: BLUE }).left.map((place) => `${where(place)} ${place.reason}`)).toContain("Card/Chip Instance fill locked_source");
  });

  it("does not repeat such a value for a layer that may not be read", () => {
    const plan = planColorChange(nestedDocument(), { from: RED, to: BLUE, excluded: new Set(["tpl-Chip-chip-label"]) });
    const card = plan.operations.filter((operation) => operation.kind === "UpdateComponent" && operation.id.value === "Card");
    expect(JSON.stringify(card)).not.toContain("chip-label");
    expect(plan.withheld).toBeGreaterThan(0);
  });

  it("does not repeat the id of a mask or a boolean shape that may not be read", () => {
    const document = apply(colorDocument(),
      { kind: "CreateNode", page_id: parseId("page-1"), node: layer("shape-7", { visible: false }) },
      { kind: "CreateNode", page_id: parseId("page-1"), node: layer("masked", { paint: solid, surface: { mask: { kind: "alpha", mask_id: "shape-7" }, shadows: [{ id: "w", visible: true, kind: "outer", blur: 1, spread: 0, offset_x: 0, offset_y: 0, color: RED }] } } as never) });
    const plan = planColorChange(document, { from: RED, to: BLUE, excluded: new Set(["shape-7"]) });
    expect(JSON.stringify(plan)).not.toContain("shape-7");
    // Its paint is changed all the same; only what would have to be written with the id is not.
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "UpdateNode", id: parseId("masked"), patch: { paint: expect.objectContaining(BLUE) } }));
    expect(plan.withheld).toBe(1);
  });

  it("finds a variable whose value is written as a hex string, and keeps that form", () => {
    const hex = "#c81e28";
    const document = apply(colorDocument(), { kind: "CreateToken", token: { id: parseId("t-hex"), name: "Written", kind: { kind: "color" }, value: hex, alias: null, modes: { dark: "#C81E28FF" } } });
    expect(planColorChange(document, { from: RED, to: BLUE }).variables).toContainEqual({ id: "t-hex", name: "Written", modes: ["value", "dark"], layers: 0 });
    const { changed } = change(document, ["t-hex"]);
    expect(changed.tokens.find((token) => token.name === "Written")).toMatchObject({ value: "#0a3cdc", modes: { dark: "#0a3cdc" } });
  });

  // benchmarks/native/commands/tests/color_change.rs applies these commands too.
  it("writes the file the second shared case names, from the commands it names", () => {
    const parsed = parseDocumentJson(JSON.stringify(nestedCase.document));
    if (!parsed.ok) throw parsed.error;
    const { plan, changed } = change(parsed.value, ["t-hex"]);
    expect(plan.operations).toEqual(nestedCase.operations);
    const after = JSON.parse(toJson(changed));
    expect({ pages: after.manifest.pages, components: after.components, tokens: after.tokens }).toEqual(nestedCase.expected);
  });
});

describe("the fills, strokes and shadows an instance has of its own", () => {
  const fillList = (color: typeof RED) => [
    { id: "a", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color } },
    { id: "g", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: [{ id: "s1", offset: 0, color }, { id: "s2", offset: 1, color: NEAR_RED }] } } },
  ];
  const strokeList = [{ id: "k", visible: true, thickness: 2, align: "center", cap: "butt", join: "miter", dash: [], color: RED }];
  const shadowList = [{ id: "w", visible: true, kind: "outer", blur: 4, spread: 0, offset_x: 0, offset_y: 2, color: RED }];
  const label = "tpl-Chip-chip-label";
  const own = { "surface.fills": fillList(RED), "surface.strokes": strokeList, [`${label}.surface.shadows`]: shadowList };

  /** An instance on the page and one placed in the component "Card", both with `own` values. */
  function ownDocument(): Document {
    const nested = nestedDocument();
    const keys = ["surface.fills", "surface.strokes", `${label}.surface.shadows`];
    const chip = nested.components.find((component) => component.name === "Chip")!;
    const inner = nested.components.find((component) => component.name === "Card")!.nodes.find((node) => node.kind === "instance")!;
    const page = nested.manifest.pages[0]!.nodes.find((node) => node.name === "Chip Instance")!;
    return apply(nested,
      { kind: "UpdateComponent", id: parseId("Chip"), patch: { overrides_whitelist: [...chip.overrides_whitelist, ...keys] } },
      ...[page, inner].flatMap((node) => Object.entries(own).map(([key, value]) => ({ kind: "SetOverride" as const, instance_id: node.id, key, value }))));
  }

  it("changes them like the ones of a layer, on a page and in a component, with the command an instance uses", () => {
    const document = ownDocument();
    const { plan, store, changed } = change(document);
    const holders = [...changed.manifest.pages[0]!.nodes, ...changed.components.flatMap((component) => component.nodes)].filter((node) => node.overrides["surface.fills"] !== undefined);
    expect(holders).toHaveLength(2);
    for (const node of holders) {
      expect(node.overrides["surface.fills"]).toEqual(fillList(BLUE));
      expect(node.overrides["surface.strokes"]).toMatchObject([{ color: BLUE }]);
      expect(node.overrides[`${label}.surface.shadows`]).toMatchObject([{ color: BLUE }]);
    }
    expect(plan.operations.filter((operation) => operation.kind === "SetOverride")).toHaveLength(6);
    // A solid fill, a stop, a stroke and a shadow for each instance, on top of the paints it had.
    const before = planColorChange(nestedDocument(), { from: RED, to: BLUE }).places.length;
    expect(plan.places.length).toBe(before + 8);
    expect(documentColors(document).find((entry) => entry.color.r === RED.r && entry.color.g === RED.g)!.places).toBe(plan.places.length);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().components).toEqual(document.components);
  });

  it("lists a value the component has locked as left, and changes the rest", () => {
    const document = apply(ownDocument(), { kind: "UpdateComponent", id: parseId("Chip"), patch: { locked_overrides: ["surface.strokes"] } });
    const { plan, changed } = change(document);
    expect(plan.left.map((place) => `${where(place)} ${place.reason}`).sort()).toEqual(["Card/Chip Instance stroke locked", "Main/Chip Instance stroke locked"]);
    const node = changed.manifest.pages[0]!.nodes.find((item) => item.name === "Chip Instance")!;
    expect(node.overrides["surface.strokes"]).toMatchObject([{ color: RED }]);
    expect(node.overrides["surface.fills"]).toEqual(fillList(BLUE));
  });

  it("leaves the own colors and words a component has locked, on a page and in a component", () => {
    const nested = nestedDocument();
    const chip = nested.components.find((component) => component.name === "Chip")!;
    const keys = chip.overrides_whitelist.filter((key) => /(^|\.)(paint|text)$/.test(key));
    const free = planColorChange(nested, { from: RED, to: BLUE });
    const document = apply(nested, { kind: "UpdateComponent", id: chip.id, patch: { locked_overrides: keys } });
    const { plan, changed } = change(document);
    const held = (from: Document) => [...from.manifest.pages[0]!.nodes, ...from.components.flatMap((component) => component.nodes)].filter((node) => node.component_ref?.value === chip.id.value).map((node) => node.overrides);
    expect(held(document).some((overrides) => keys.some((key) => key in overrides))).toBe(true);
    expect(held(changed)).toEqual(held(document));
    const locked = plan.left.filter((place) => place.reason === "locked").length - free.left.filter((place) => place.reason === "locked").length;
    expect(locked).toBeGreaterThan(0);
    expect(plan.places.length + locked).toBe(free.places.length);
  });

  it("names those of a placed component as left when a pinned library release shows them", () => {
    const released = apply(ownDocument(), { kind: "PublishLibraryRelease", version: "1.0.0" }, { kind: "PinLibraryRelease", version: "1.0.0" });
    const left = planColorChange(released, { from: RED, to: BLUE }).left.filter((place) => place.reason === "library").map(where);
    expect(left).toEqual(expect.arrayContaining(["1.0.0/Chip Instance stroke", "1.0.0/Chip Instance shadow", "1.0.0/Chip Instance gradient_stop"]));
  });

  it("counts an instance's own fill variable among the layers of the variable", () => {
    const document = colorDocument();
    const chip = document.components.find((component) => component.name === "Badge")!;
    const bound = apply(document,
      { kind: "UpdateComponent", id: chip.id, patch: { overrides_whitelist: [...chip.overrides_whitelist, "token_bindings.fill"] } },
      { kind: "SetOverride", instance_id: parseId("inst"), key: "token_bindings.fill", value: { token_id: "t-brand" } });
    expect(planColorChange(bound, { from: RED, to: BLUE }).variables.find((item) => item.id === "t-brand")!.layers).toBe(2);
  });

  it("counts a layer whose fill, stroke or shadow in the list names the variable, once", () => {
    const document = colorDocument();
    const plain = document.manifest.pages[0]!.nodes.find((node) => node.kind === "rect" && !node.token_bindings?.fill && !node.surface?.fills?.length)!;
    const before = planColorChange(document, { from: RED, to: BLUE }).variables.find((item) => item.id === "t-brand")!.layers;
    const token = { color_token: "t-brand" };
    const listed = apply(document, { kind: "UpdateNode", id: plain.id, patch: { surface: { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: RED, ...token } }], strokes: [{ ...strokeList[0]!, ...token }] } as never } });
    expect(planColorChange(listed, { from: RED, to: BLUE }).variables.find((item) => item.id === "t-brand")!.layers).toBe(before + 1);
  });
});
