import {
  PINNED_FONT_ID,
  parseId,
  type Component,
  type ComponentProperty,
  type ComponentSlot,
  type Document,
  type Node,
} from "./index";

export function makeNode(
  idValue: string,
  kind: Node["kind"],
  parentId: string | null = null,
  overrides: Partial<Node> = {}
): Node {
  return {
    id: parseId(idValue),
    kind,
    name: overrides.name ?? idValue,
    parent_id: parentId ? parseId(parentId) : null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 120, height: 40, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: overrides.paint ?? { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
    asset_ref: null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
    ...(overrides.token_bindings !== undefined ? { token_bindings: overrides.token_bindings } : {}),
    ...(overrides.variant !== undefined ? { variant: overrides.variant } : {}),
  };
}

/** Button: root frame, icon rect, label text, typed properties showIcon/label/tone. */
export function buttonTemplate(): Component {
  const root = makeNode("btn-root", "frame", null, {
    children: [parseId("btn-icon"), parseId("btn-label")],
    paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
  });
  const icon = makeNode("btn-icon", "rect", "btn-root", {
    name: "Icon",
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
  });
  const label = makeNode("btn-label", "text", "btn-root", {
    name: "Label",
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    text: { characters: "Continue", font_size: 14, font_id: PINNED_FONT_ID },
  });
  const properties: ComponentProperty[] = [
    {
      name: "showIcon",
      type: "boolean",
      default: true,
      target: "btn-icon.visible",
    },
    {
      name: "label",
      type: "text",
      default: "Continue",
      target: "btn-label.text.characters",
    },
    {
      name: "tone",
      type: "select",
      default: "primary",
      options: ["primary", "secondary"],
      target: "paint",
    },
  ];
  return {
    id: parseId("comp-btn"),
    name: "Button",
    group: "Actions",
    root_node_id: parseId("btn-root"),
    nodes: [root, icon, label],
    overrides_whitelist: ["btn-label.text.characters", "paint"],
    properties,
    variant_axes: [
      { name: "tone", values: ["primary", "secondary"], default_value: "primary" },
      { name: "state", values: ["default", "disabled"], default_value: "default" },
    ],
    variants: [
      { combination: { tone: "primary", state: "default" }, properties: {} },
      {
        combination: { tone: "secondary", state: "default" },
        properties: { paint: { solid: { r: 226, g: 232, b: 240, a: 255 } } },
      },
    ],
  };
}

export function baseDoc(components: Component[], nodes: Node[]): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-ds-components"),
      project_id: parseId("proj-ds-components"),
      title: "DS Component Fixture",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes,
          ordered_root_ids: nodes.filter((n) => n.parent_id === null).map((n) => parseId(n.id.value)),
        },
      ],
      active_branch: null,
      revision: 1,
      artwork_theme: "light",
    },
    tokens: [],
    components,
  };
}


/** Card component with a single content slot whose fallback is the example title/text. */
export function cardTemplate(): Component {
  const root = makeNode("card-root", "frame", null, {
    name: "Card",
    children: [parseId("card-body")],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
  });
  const body = makeNode("card-body", "frame", "card-root", {
    name: "Body",
    children: [parseId("card-default-title"), parseId("card-default-text")],
    paint: { kind: "solid", r: 244, g: 245, b: 249, a: 255 },
  });
  const defaultTitle = makeNode("card-default-title", "text", "card-body", {
    name: "Example title",
    text: { characters: "Design systems", font_size: 16, font_id: PINNED_FONT_ID },
  });
  const defaultText = makeNode("card-default-text", "text", "card-body", {
    name: "Example text",
    text: { characters: "Reusable cards keep teams aligned.", font_size: 13, font_id: PINNED_FONT_ID },
  });
  const slot: ComponentSlot = {
    name: "content",
    node_id: parseId("card-body"),
    allowed_kinds: ["frame", "text", "instance"],
    allowed_components: [parseId("comp-btn")],
    min: 0,
    max: 2,
  };
  return {
    id: parseId("comp-card"),
    name: "Card",
    group: "Data Display",
    root_node_id: parseId("card-root"),
    nodes: [root, body, defaultTitle, defaultText],
    overrides_whitelist: [],
    slots: [slot],
  };
}

/** Card component containing two nested Button instances that share the same name "Button". */
export function cardWithButtonsTemplate(): Component {
  const root = makeNode("cards-root", "frame", null, {
    name: "Card",
    children: [parseId("card-btn-1"), parseId("card-btn-2")],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
  });
  const btn1 = makeNode("card-btn-1", "instance", "cards-root", {
    name: "Button",
    paint: { kind: "none" },
    component_ref: parseId("comp-btn"),
  });
  const btn2 = makeNode("card-btn-2", "instance", "cards-root", {
    name: "Button",
    paint: { kind: "none" },
    component_ref: parseId("comp-btn"),
  });
  return {
    id: parseId("comp-card-buttons"),
    name: "CardWithButtons",
    group: "Data Display",
    root_node_id: parseId("cards-root"),
    nodes: [root, btn1, btn2],
    overrides_whitelist: [],
  };
}

function plainComponent(id: string, name: string, nodes: Node[], rootId: string): Component {
  return {
    id: parseId(id),
    name,
    root_node_id: parseId(rootId),
    nodes,
    overrides_whitelist: [],
  };
}

/** Icon nested in Button nested in Card, with page frames that use each of them (DS09). */
export function iconDependencyDocument(): Document {
  const icon = plainComponent("comp-icon", "Icon", [makeNode("icon-root", "frame")], "icon-root");
  const button = plainComponent(
    "comp-btn-ds09",
    "Button",
    [
      makeNode("btn-ds09-root", "frame", null, { children: [parseId("btn-ds09-icon")] }),
      makeNode("btn-ds09-icon", "instance", "btn-ds09-root", {
        name: "Icon",
        paint: { kind: "none" },
        component_ref: parseId("comp-icon"),
      }),
    ],
    "btn-ds09-root"
  );
  const card = plainComponent(
    "comp-card-ds09",
    "Card",
    [
      makeNode("card-ds09-root", "frame", null, { children: [parseId("card-ds09-btn")] }),
      makeNode("card-ds09-btn", "instance", "card-ds09-root", {
        name: "Button",
        paint: { kind: "none" },
        component_ref: parseId("comp-btn-ds09"),
      }),
    ],
    "card-ds09-root"
  );
  const section = makeNode("frame-section", "frame", null, { children: [parseId("frame-hero")] });
  const hero = makeNode("frame-hero", "frame", "frame-section", { children: [parseId("inst-card")] });
  const instCard = makeNode("inst-card", "instance", "frame-hero", {
    name: "Card",
    paint: { kind: "none" },
    component_ref: parseId("comp-card-ds09"),
  });
  const toolbar = makeNode("frame-toolbar", "frame", null, { children: [parseId("inst-button")] });
  const instButton = makeNode("inst-button", "instance", "frame-toolbar", {
    name: "Button",
    paint: { kind: "none" },
    component_ref: parseId("comp-btn-ds09"),
  });
  const icons = makeNode("frame-icons", "frame", null, { children: [parseId("inst-icon")] });
  const instIcon = makeNode("inst-icon", "instance", "frame-icons", {
    name: "Icon",
    paint: { kind: "none" },
    component_ref: parseId("comp-icon"),
  });
  const unused = makeNode("frame-unused", "frame", null, { children: [parseId("text-note")] });
  const note = makeNode("text-note", "text", "frame-unused", {
    text: { characters: "Unused", font_size: 12, font_id: PINNED_FONT_ID },
  });
  return baseDoc(
    [icon, button, card],
    [section, hero, instCard, toolbar, instButton, icons, instIcon, unused, note]
  );
}

function slotComponent(id: string, name: string, allowed: string | null): Component {
  const rootId = `${id}-root`;
  const component = plainComponent(id, name, [makeNode(rootId, "frame", null, { name })], rootId);
  if (allowed) {
    component.slots = [
      {
        name: "content",
        node_id: parseId(rootId),
        allowed_kinds: ["instance"],
        allowed_components: [parseId(allowed)],
        min: 0,
        max: 1,
      },
    ];
  }
  return component;
}

/**
 * Acyclic slot chain Card → Button → Icon.
 * Pointing Icon's slot back at Card closes a cycle through those slots (DS09).
 */
export function slotCycleDocument(): Document {
  return baseDoc(
    [
      slotComponent("comp-cycle-icon", "Icon", null),
      slotComponent("comp-cycle-btn", "Button", "comp-cycle-icon"),
      slotComponent("comp-cycle-card", "Card", "comp-cycle-btn"),
    ],
    [makeNode("cycle-anchor", "rect")]
  );
}

/** Link component sharing label/tone contract with Button for DS08 instance swap. */
export function linkTemplate(): Component {
  const root = makeNode("link-root", "frame", null, {
    name: "Link",
    children: [parseId("link-label")],
    paint: { kind: "solid", r: 88, g: 73, b: 213, a: 0 },
  });
  const label = makeNode("link-label", "text", "link-root", {
    name: "Label",
    paint: { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
    text: { characters: "Learn more", font_size: 14, font_id: PINNED_FONT_ID },
  });
  const properties: ComponentProperty[] = [
    { name: "label", type: "text", default: "Learn more", target: "link-label.text.characters" },
    {
      name: "tone",
      type: "select",
      default: "primary",
      options: ["primary", "secondary"],
      target: "paint",
    },
  ];
  return {
    id: parseId("comp-link"),
    name: "Link",
    group: "Actions",
    root_node_id: parseId("link-root"),
    nodes: [root, label],
    overrides_whitelist: ["paint"],
    properties,
    variant_axes: [
      { name: "tone", values: ["primary", "secondary"], default_value: "primary" },
      { name: "state", values: ["default", "disabled"], default_value: "default" },
    ],
    variants: [
      { combination: { tone: "primary", state: "default" }, properties: {} },
      {
        combination: { tone: "secondary", state: "default" },
        properties: { paint: { solid: { r: 226, g: 232, b: 240, a: 255 } } },
      },
    ],
  };
}
