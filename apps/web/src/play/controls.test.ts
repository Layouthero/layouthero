// 0.3.8 part 3: the controls of a frame, found in the document and drawn in a session copy.
// Pure functions: no DOM, no stored document changed.
import { describe, expect, it } from "vitest";
import { componentAtPath, parseId, resolveInstance, stateMember, type Component, type Document, type Node } from "@layouthero/core";
import { applyControlLooks, controlsOfFrame, type ControlLook } from "./controls.ts";

const id = (value: string) => parseId(value);

const layer = (
  value: string,
  kind: Node["kind"],
  parent: string | null,
  children: string[],
  extra: Partial<Node> = {},
): Node => ({
  id: id(value),
  kind,
  name: value,
  parent_id: parent === null ? null : id(parent),
  children: children.map(id),
  visible: true,
  locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
  layout: { kind: "none" },
  size_mode: ["fixed", "fixed"],
  min: [0, 0],
  max: [10000, 10000],
  paint: { kind: "none" },
  asset_ref: null,
  component_ref: null,
  overrides: {},
  semantic_role: null,
  ...extra,
});

const text = (value: string, parent: string, characters: string): Node =>
  layer(value, "text", parent, [], { text: { characters, font_id: "inter-regular-4.0", font_size: 14 } });

/** A button member: a root with a label. */
const buttonMember = (key: string, role: string | null = "button"): Component => ({
  id: id(key),
  name: key,
  root_node_id: id(`${key}-root`),
  nodes: [
    layer(`${key}-root`, "frame", null, [`${key}-label`], { semantic_role: role }),
    { ...text(`${key}-label`, `${key}-root`, "Continue"), name: "Label" },
  ],
  overrides_whitelist: [`${key}-label.text.characters`],
});

const BUTTON_SET = {
  id: id("buttons"),
  name: "Button",
  axes: [
    { name: "State", values: ["Default", "Hover", "Off"], states: { hover: "Hover", disabled: "Off" } },
    { name: "Size", values: ["Small", "Large"] },
  ],
  members: [
    { component_id: id("btn-default-small"), values: ["Default", "Small"] },
    { component_id: id("btn-hover-small"), values: ["Hover", "Small"] },
    { component_id: id("btn-off-small"), values: ["Off", "Small"] },
    { component_id: id("btn-default-large"), values: ["Default", "Large"] },
  ],
};

const PANEL_SET = {
  id: id("panels"),
  name: "Panel",
  axes: [{ name: "Kind", values: ["A", "B"] }],
  members: [
    { component_id: id("panel-a"), values: ["A"] },
    { component_id: id("panel-b"), values: ["B"] },
  ],
};

const panel = (key: string): Component => ({
  id: id(key),
  name: key,
  root_node_id: id(`${key}-root`),
  nodes: [layer(`${key}-root`, "frame", null, [`${key}-slot`]), layer(`${key}-slot`, "frame", `${key}-root`, [])],
  overrides_whitelist: [],
  slots: [{ id: id(`${key}-slot`), node_id: id(`${key}-slot`), name: "Slot" }],
});

const card = (key: string, buttonLayer: string, swapProperty?: { name: string; defaultComponent: string }): Component => ({
  id: id(key),
  name: key,
  root_node_id: id(`${key}-root`),
  nodes: [
    layer(`${key}-root`, "frame", null, [`${key}-title`, buttonLayer]),
    text(`${key}-title`, `${key}-root`, "Card"),
    layer(buttonLayer, "instance", `${key}-root`, [], { component_ref: id("btn-default-small") }),
  ],
  overrides_whitelist: [],
  ...(swapProperty
    ? {
        properties: [
          {
            id: swapProperty.name,
            name: swapProperty.name,
            type: "instance" as const,
            default: swapProperty.defaultComponent,
            targets: [`${buttonLayer}.component`],
            allowed_component_ids: ["btn-default-small", "btn-hover-small", "btn-off-small", "btn-default-large"],
          },
        ],
      }
    : {}),
});

const list = (): Component => ({
  id: id("list"),
  name: "list",
  root_node_id: id("list-root"),
  nodes: [layer("list-root", "frame", null, ["list-card"]), layer("list-card", "instance", "list-root", [], { component_ref: id("card") })],
  overrides_whitelist: [],
});

/** A page with a button, a card, two lists and a swap card, plus a panel with slot content. */
function fixture(): Document {
  const pageNodes: Node[] = [
    layer("screen", "frame", null, ["page-btn", "page-card", "page-list-1", "page-list-2", "page-swap", "page-panel", "page-panel-content"]),
    layer("page-btn", "instance", "screen", [], { component_ref: id("btn-default-small") }),
    layer("page-card", "instance", "screen", ["page-content"], { component_ref: id("card") }),
    text("page-content", "page-card", "Given"),
    layer("page-list-1", "instance", "screen", [], { component_ref: id("list") }),
    layer("page-list-2", "instance", "screen", [], { component_ref: id("list") }),
    layer("page-swap", "instance", "screen", [], { component_ref: id("card-swap"), overrides: { button: "btn-hover-small" } }),
    layer("page-panel", "instance", "screen", ["page-panel-content"], { component_ref: id("panel-a") }),
    text("page-panel-content", "page-panel", "Panel words"),
  ];
  return {
    manifest: {
      format_version: 1,
      document_id: id("doc"),
      project_id: id("project"),
      title: "Play",
      created_at: "2026-12-26T00:00:00Z",
      updated_at: "2026-12-26T00:00:00Z",
      active_branch: null,
      revision: 1,
      pages: [{ id: id("page"), name: "Page", nodes: pageNodes, ordered_root_ids: [id("screen")] }],
    },
    tokens: [],
    components: [
      buttonMember("btn-default-small"),
      buttonMember("btn-hover-small"),
      buttonMember("btn-off-small"),
      buttonMember("btn-default-large"),
      card("card", "card-btn"),
      card("card-swap", "swap-btn", { name: "button", defaultComponent: "btn-default-small" }),
      list(),
      panel("panel-a"),
      panel("panel-b"),
    ],
    component_sets: [BUTTON_SET, PANEL_SET],
  };
}

const control = (document: Document, instanceId: string, path: string[]) =>
  controlsOfFrame(document, "screen", {})?.find(
    (entry) => entry.instanceId === instanceId && entry.path.length === path.length && entry.path.every((segment, at) => segment === path[at] || segment.endsWith(`:${path[at]}`)),
  );

describe("controlsOfFrame", () => {
  it("finds the page instance, the one in a card and the ones in two lists, in layer order", () => {
    const found = controlsOfFrame(fixture(), "screen", {});
    expect(found?.map((entry) => `${entry.instanceId}/${entry.path.join("/")}`)).toEqual([
      "page-btn/",
      "page-card/card-btn",
      "page-list-1/list-card/card-btn",
      "page-list-2/list-card/card-btn",
      "page-swap/swap-btn",
    ]);
    expect(control(fixture(), "page-btn", [])?.values).toEqual(["Default", "Small"]);
    expect(control(fixture(), "page-btn", [])?.role).toBe("button");
    expect(control(fixture(), "page-btn", [])?.name).toBe("Continue");
    expect(control(fixture(), "page-btn", [])?.disabled).toBe(false);
  });

  it("resolves a control chosen by a swap property, and says it is disabled on the disabled value", () => {
    const document = fixture();
    expect(control(document, "page-swap", ["swap-btn"])?.values).toEqual(["Hover", "Small"]);
    const off = fixture();
    off.components.find((item) => item.id.value === "btn-off-small")!;
    off.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.component_ref = id("btn-off-small");
    expect(control(off, "page-btn", [])?.disabled).toBe(true);
  });

  it("skips a hidden instance and one inside a hidden layer", () => {
    const document = fixture();
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-list-1")!.visible = false;
    expect(controlsOfFrame(document, "screen", {})?.map((entry) => entry.instanceId)).not.toContain("page-list-1");
    const hiddenLayer = fixture();
    hiddenLayer.components.find((item) => item.id.value === "card")!.nodes.find((node) => node.id.value === "card-btn")!.visible = false;
    expect(controlsOfFrame(hiddenLayer, "screen", {})?.map((entry) => entry.instanceId)).not.toContain("page-card");
  });

  it("names a control by the words the instance shows, not the member's own", () => {
    const document = fixture();
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.overrides = {
      "btn-default-small-label.text.characters": "Buy",
    };
    expect(control(document, "page-btn", [])?.name).toBe("Buy");
  });

  it("names a nested control by the words the outer instance shows", () => {
    const document = fixture();
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-card")!.overrides = {
      "card-btn/btn-default-small-label.text.characters": "Buy",
    };
    expect(control(document, "page-card", ["card-btn"])?.name).toBe("Buy");
  });

  it("names a nested control by the words the layer itself carries", () => {
    const document = fixture();
    document.components.find((item) => item.id.value === "card")!.nodes.find((node) => node.id.value === "card-btn")!.overrides = {
      "btn-default-small-label.text.characters": "Inside",
    };
    expect(control(document, "page-card", ["card-btn"])?.name).toBe("Inside");
  });

  it("names a control by a property's value, and by the chosen member's role", () => {
    const document = fixture();
    const member = document.components.find((item) => item.id.value === "btn-default-small")!;
    member.properties = [
      { id: "label", name: "Label", type: "text" as const, default: "Continue", targets: ["btn-default-small-label.text.characters"] },
    ];
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.overrides = { label: "Buy now" };
    expect(control(document, "page-btn", [])?.name).toBe("Buy now");
    const hover = document.components.find((item) => item.id.value === "btn-hover-small")!;
    hover.nodes.find((node) => node.id.value === "btn-hover-small-root")!.semantic_role = "link";
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.component_ref = id("btn-hover-small");
    expect(control(document, "page-btn", [])?.role).toBe("link");
  });

  it("names a control by the words that are drawn, allowed or not", () => {
    // The text the renderer draws for the page button's label, by the core's own resolution.
    const drawn = (document: Document) => {
      const pageNode = document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!;
      const label = resolveInstance(document, pageNode).resolved_nodes.find(
        (entry) => entry.template_node_id.value === "btn-default-small-label",
      );
      return label && label.node.text && typeof label.node.text.characters === "string" ? label.node.text.characters : null;
    };
    // A value the component does not allow is refused by the core, so the drawn words stay
    // the component's own: the name must say those, not the refused value.
    const refused = fixture();
    refused.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.overrides = {
      "btn-default-small-label.text.characters": "Buy",
    };
    refused.components.find((item) => item.id.value === "btn-default-small")!.overrides_whitelist = [];
    expect(drawn(refused)).toBe("Continue");
    expect(control(refused, "page-btn", [])?.name).toBe("Continue");
    // A value the component allows is drawn, and the name follows it.
    const allowed = fixture();
    allowed.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.overrides = {
      "btn-default-small-label.text.characters": "Buy",
    };
    expect(drawn(allowed)).toBe("Buy");
    expect(control(allowed, "page-btn", [])?.name).toBe("Buy");
  });

  /** The button's words are a variable with a German value; the screen or a layer inside names the mode. */
  const spoken = (german: "screen" | "page-btn" | "card-btn" | null): Document => {
    const document = fixture();
    document.token_collections = [{ id: id("lang"), name: "Language", modes: [{ id: "en", name: "English" }, { id: "de", name: "German" }] }];
    document.tokens = [
      { id: id("buy"), name: "buy", kind: { kind: "text" }, value: "Buy", alias: null, collection: id("lang"), mode_values: { de: { value: "Kaufen" } } },
    ] as Document["tokens"];
    for (const component of document.components) {
      for (const node of component.nodes) if (node.name === "Label") node.token_bindings = { characters: id("buy") };
    }
    const holders = [document.manifest.pages[0]!.nodes, ...document.components.map((component) => component.nodes)].flat();
    if (german) holders.find((node) => node.id.value === german)!.modes = { lang: "de" };
    return document;
  };

  it("names a control in the mode of the place it stands in", () => {
    const names = (document: Document) => [control(document, "page-btn", [])?.name, control(document, "page-card", ["card-btn"])?.name, control(document, "page-list-1", ["list-card", "card-btn"])?.name];
    expect(names(spoken(null))).toEqual(["Buy", "Buy", "Buy"]);
    // One revision, other modes: a name is never taken from another reading of the document.
    expect(names(spoken("screen"))).toEqual(["Kaufen", "Kaufen", "Kaufen"]);
    expect(names(spoken("page-btn"))).toEqual(["Kaufen", "Buy", "Buy"]);
    expect(names(spoken("card-btn"))).toEqual(["Buy", "Kaufen", "Kaufen"]);
  });

  it("a changed value gives the new name, not the kept one", () => {
    const first = fixture();
    expect(control(first, "page-btn", [])?.name).toBe("Continue");
    // An edit gives a new document, as through the store.
    const second = structuredClone(first);
    second.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.overrides = { "btn-default-small-label.text.characters": "Buy" };
    expect(control(second, "page-btn", [])?.name).toBe("Buy");
    expect(control(first, "page-btn", [])?.name).toBe("Continue");
  });

  it("leaves a hidden label out of the name", () => {
    const document = fixture();
    // The component allows the key, so the core applies it and the label is not drawn.
    document.components.find((item) => item.id.value === "btn-default-small")!.overrides_whitelist.push("btn-default-small-label.visible");
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.overrides = { "btn-default-small-label.visible": false };
    expect(control(document, "page-btn", [])?.name).toBe("page-btn");
  });

  it("names a control by the words of a text inside a frame of the button", () => {
    const document = fixture();
    const member = document.components.find((item) => item.id.value === "btn-default-small")!;
    const label = member.nodes.find((node) => node.id.value === "btn-default-small-label")!;
    label.parent_id = id("btn-default-small-group");
    member.nodes.find((node) => node.id.value === "btn-default-small-root")!.children = [id("btn-default-small-group")];
    member.nodes.push(layer("btn-default-small-group", "frame", "btn-default-small-root", ["btn-default-small-label"]));
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.overrides = {
      "btn-default-small-label.text.characters": "Buy",
    };
    expect(control(document, "page-btn", [])?.name).toBe("Buy");
  });

  it("names a control by the words of a label component inside the button", () => {
    const document = fixture();
    document.components.push({
      id: id("label-chip"),
      name: "Label chip",
      root_node_id: id("label-chip-root"),
      nodes: [layer("label-chip-root", "frame", null, ["label-chip-text"]), text("label-chip-text", "label-chip-root", "Label words")],
      overrides_whitelist: [],
    });
    const member = document.components.find((item) => item.id.value === "btn-default-small")!;
    member.nodes = member.nodes.filter((node) => node.id.value !== "btn-default-small-label");
    member.nodes.find((node) => node.id.value === "btn-default-small-root")!.children = [id("btn-default-small-chip")];
    member.nodes.push(layer("btn-default-small-chip", "instance", "btn-default-small-root", [], { component_ref: id("label-chip") }));
    expect(control(document, "page-btn", [])?.name).toBe("Label words");
  });

  it("names a control by a property driven by a variable", () => {
    const document = fixture();
    const member = document.components.find((item) => item.id.value === "btn-default-small")!;
    member.properties = [
      { id: "label", name: "Label", type: "text" as const, default: "Continue", targets: ["btn-default-small-label.text.characters"] },
    ];
    document.tokens = [{ id: id("words"), name: "words", kind: { kind: "text" }, value: "From a variable", alias: null }];
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.overrides = { label: { token_id: "words" } };
    expect(control(document, "page-btn", [])?.name).toBe("From a variable");
  });

  it("leaves a hidden text inside a frame of the button out of the name", () => {
    const document = fixture();
    const member = document.components.find((item) => item.id.value === "btn-default-small")!;
    const label = member.nodes.find((node) => node.id.value === "btn-default-small-label")!;
    label.parent_id = id("btn-default-small-group");
    member.nodes.find((node) => node.id.value === "btn-default-small-root")!.children = [id("btn-default-small-group")];
    member.nodes.push(layer("btn-default-small-group", "frame", "btn-default-small-root", ["btn-default-small-label"]));
    // The component allows the key, so the core applies it and the label is not drawn.
    member.overrides_whitelist.push("btn-default-small-label.visible");
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.overrides = {
      "btn-default-small-label.visible": false,
    };
    expect(control(document, "page-btn", [])?.name).toBe("page-btn");
  });

  it("names a control by its layer when it has no words to read", () => {
    const document = fixture();
    const member = document.components.find((item) => item.id.value === "btn-default-small")!;
    member.nodes.find((node) => node.id.value === "btn-default-small-label")!.text = { characters: "  ", font_id: "inter-regular-4.0", font_size: 14 };
    expect(control(document, "page-btn", [])?.name).toBe("page-btn");
  });
});

describe("the document controls are read from", () => {
  it("is the one Preview draws: what a variable shows is listed, what it hides is not", () => {
    const document = fixture();
    const nodes = document.manifest.pages[0]!.nodes;
    const layerOf = (value: string) => nodes.find((node) => node.id.value === value)!;
    document.tokens = [
      { id: id("on"), name: "on", kind: { kind: "boolean" }, value: true, alias: null },
      { id: id("off"), name: "off", kind: { kind: "boolean" }, value: false, alias: null },
    ];
    Object.assign(layerOf("page-btn"), { visible: false, token_bindings: { visible: id("on") } });
    Object.assign(layerOf("page-card"), { token_bindings: { visible: id("off") } });
    const listed = controlsOfFrame(document, "screen", {}).map((entry) => entry.instanceId);
    expect(listed).toContain("page-btn");
    expect(listed).not.toContain("page-card");
    // The stored document keeps what it said.
    expect(layerOf("page-btn").visible).toBe(false);
  });
});

describe("applyControlLooks", () => {
  it("puts a page instance on the look with variantSwitch and leaves the stored document alone", () => {
    const document = fixture();
    const before = JSON.stringify(document);
    const out = applyControlLooks(document, [{ instanceId: "page-btn", path: [], componentId: "btn-hover-small" }]).document;
    expect(JSON.stringify(document)).toBe(before);
    expect(out.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.component_ref?.value).toBe("btn-hover-small");
  });

  it("copies only the way to a nested control, so the same component elsewhere does not react", () => {
    const document = fixture();
    const out = applyControlLooks(document, [{ instanceId: "page-card", path: ["card-btn"], componentId: "btn-hover-small" }]).document;
    const pageCard = out.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-card")!;
    expect(pageCard.component_ref?.value).not.toBe("card");
    const copy = out.components.find((item) => item.id.value === pageCard.component_ref?.value)!;
    expect(copy.nodes.find((node) => node.id.value.endsWith(":card-btn"))!.component_ref?.value).toBe("btn-hover-small");
    // The original card and the lists still stand on the rest look.
    expect(out.components.find((item) => item.id.value === "card")!.nodes.find((node) => node.id.value === "card-btn")!.component_ref?.value).toBe("btn-default-small");
    expect(out.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-list-1")!.component_ref?.value).toBe("list");
  });

  it("reads the instance's stored variant: an instance standing on Off is disabled", () => {
    const document = fixture();
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.variant = { State: "Off" };
    const found = controlsOfFrame(document, "screen", {});
    expect(found?.find((entry) => entry.instanceId === "page-btn")).toMatchObject({ disabled: true, values: ["Off", "Small"] });
  });

  it("gives a nested look copies with their own node ids, so the drawn document has none twice", () => {
    const document = fixture();
    const out = applyControlLooks(document, [{ instanceId: "page-card", path: ["card-btn"], componentId: "btn-hover-small" }]).document;
    const ids = out.manifest.pages.flatMap((page) => page.nodes).concat(out.components.flatMap((component) => component.nodes)).map((node) => node.id.value);
    expect(new Set(ids).size).toBe(ids.length);
    const pageCard = out.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-card")!;
    const copy = out.components.find((item) => item.id.value === pageCard.component_ref?.value)!;
    expect(copy.nodes.find((node) => node.component_ref?.value === "btn-hover-small")).toBeDefined();
  });

  it("reacts in only one of two lists", () => {
    const document = fixture();
    const out = applyControlLooks(document, [{ instanceId: "page-list-1", path: ["list-card", "card-btn"], componentId: "btn-off-small" }]).document;
    expect(control(out, "page-list-1", ["list-card", "card-btn"])?.values).toEqual(["Off", "Small"]);
    expect(control(out, "page-list-2", ["list-card", "card-btn"])?.values).toEqual(["Default", "Small"]);
  });

  it("follows a swap property to the look and keeps the property's value", () => {
    const document = fixture();
    const out = applyControlLooks(document, [{ instanceId: "page-swap", path: ["swap-btn"], componentId: "btn-off-small" }]).document;
    expect(control(out, "page-swap", ["swap-btn"])?.values).toEqual(["Off", "Small"]);
    const pageSwap = out.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-swap")!;
    expect(pageSwap.overrides.button).toBe("btn-off-small");
  });

  it("keeps a label changed in the instance, and one changed through the outer instance, in every look", () => {
    const document = fixture();
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.overrides = { "btn-default-small-label.text.characters": "Buy now" };
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-card")!.overrides = { "card-btn/btn-default-small-label.text.characters": "Buy now" };
    const pageOut = applyControlLooks(document, [{ instanceId: "page-btn", path: [], componentId: "btn-hover-small" }]).document;
    expect(pageOut.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.overrides).toEqual({ "btn-hover-small-label.text.characters": "Buy now" });
    const cardOut = applyControlLooks(document, [{ instanceId: "page-card", path: ["card-btn"], componentId: "btn-hover-small" }]).document;
    expect(cardOut.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-card")!.overrides).toEqual({ "play-card:card-btn/btn-hover-small-label.text.characters": "Buy now" });
  });

  it("keeps slot content when a page instance goes to another member", () => {
    const document = fixture();
    const out = applyControlLooks(document, [{ instanceId: "page-panel", path: [], componentId: "panel-b" }]).document;
    const pagePanel = out.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-panel")!;
    expect(pagePanel.component_ref?.value).toBe("panel-b");
    const content = out.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-panel-content")!;
    expect(content.slot).toBeUndefined();
  });

  it("draws two looks inside one page instance, both of them", () => {
    const document = fixture();
    const twin: Component = {
      id: id("twin"),
      name: "twin",
      root_node_id: id("twin-root"),
      nodes: [
        layer("twin-root", "frame", null, ["twin-title", "twin-btn-1", "twin-btn-2"]),
        text("twin-title", "twin-root", "Twin"),
        layer("twin-btn-1", "instance", "twin-root", [], { component_ref: id("btn-default-small") }),
        layer("twin-btn-2", "instance", "twin-root", [], { component_ref: id("btn-default-small") }),
      ],
      overrides_whitelist: ["twin-title.text.characters"],
    };
    document.components.push(twin);
    document.manifest.pages[0]!.nodes.push(layer("page-twin", "instance", "screen", [], { component_ref: id("twin") }));
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "screen")!.children.push(id("page-twin"));
    const out = applyControlLooks(document, [
      { instanceId: "page-twin", path: ["twin-btn-1"], componentId: "btn-hover-small" },
      { instanceId: "page-twin", path: ["twin-btn-2"], componentId: "btn-off-small" },
    ]).document;
    expect(control(out, "page-twin", ["twin-btn-1"])?.values).toEqual(["Hover", "Small"]);
    expect(control(out, "page-twin", ["twin-btn-2"])?.values).toEqual(["Off", "Small"]);
  });

  it("draws two looks three deep in one page instance", () => {
    const document = fixture();
    const mid: Component = {
      id: id("mid"),
      name: "mid",
      root_node_id: id("mid-root"),
      nodes: [
        layer("mid-root", "frame", null, ["mid-inner"]),
        layer("mid-inner", "instance", "mid-root", [], { component_ref: id("card") }),
      ],
      overrides_whitelist: [],
    };
    const deep: Component = {
      id: id("deep"),
      name: "deep",
      root_node_id: id("deep-root"),
      nodes: [
        layer("deep-root", "frame", null, ["deep-mid-1", "deep-mid-2"]),
        layer("deep-mid-1", "instance", "deep-root", [], { component_ref: id("mid") }),
        layer("deep-mid-2", "instance", "deep-root", [], { component_ref: id("mid") }),
      ],
      overrides_whitelist: [],
    };
    document.components.push(mid, deep);
    document.manifest.pages[0]!.nodes.push(layer("page-deep", "instance", "screen", [], { component_ref: id("deep") }));
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "screen")!.children.push(id("page-deep"));
    const out = applyControlLooks(document, [
      { instanceId: "page-deep", path: ["deep-mid-1", "mid-inner", "card-btn"], componentId: "btn-hover-small" },
      { instanceId: "page-deep", path: ["deep-mid-2", "mid-inner", "card-btn"], componentId: "btn-off-small" },
    ]).document;
    expect(control(out, "page-deep", ["deep-mid-1", "mid-inner", "card-btn"])?.values).toEqual(["Hover", "Small"]);
    expect(control(out, "page-deep", ["deep-mid-2", "mid-inner", "card-btn"])?.values).toEqual(["Off", "Small"]);
  });

  it("keeps the card's own title when its button is hovered", () => {
    const document = fixture();
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-card")!.overrides = {
      "card-title.text.characters": "Hello",
    };
    const out = applyControlLooks(document, [{ instanceId: "page-card", path: ["card-btn"], componentId: "btn-hover-small" }]).document;
    const pageCard = out.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-card")!;
    expect(pageCard.overrides).toEqual({ "play-card:card-title.text.characters": "Hello" });
  });

  it("draws a size without a hover look as the member stateMember chooses", () => {
    const document = fixture();
    document.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.component_ref = id("btn-default-large");
    const chosen = stateMember(BUTTON_SET, ["Default", "Large"], { disabled: false, pressed: false, focused: false, hovered: true });
    expect(chosen?.values).toEqual(["Default", "Large"]);
    const out = applyControlLooks(document, [{ instanceId: "page-btn", path: [], componentId: chosen!.component_id.value }]).document;
    expect(out.manifest.pages[0]!.nodes.find((node) => node.id.value === "page-btn")!.component_ref?.value).toBe("btn-default-large");
  });
});

describe("applyControlLooks on a pinned release", () => {
  it("reads the role from the released version", () => {
    const document = fixture();
    document.library = {
      releases: [
        {
          version: "1.0.0",
          content_hash: "released",
          manifest: { version: "1.0.0", content_hash: "released", components: [], contract_changes: [] },
          components: [buttonMember("btn-default-small", "link")],
          component_sets: [BUTTON_SET],
        },
      ],
      pin: "1.0.0",
    };
    expect(control(document, "page-btn", [])?.role).toBe("link");
  });
});
