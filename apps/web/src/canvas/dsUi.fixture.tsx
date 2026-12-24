// Shared fixtures and harness for the DS05–DS13 panel tests. Tests use the real DocumentStore.
import * as React from "react";
import {
  DocumentStore,
  PINNED_FONT_ID,
  parseId,
  type ApplyResult,
  type CommandResult,
  type Component,
  type Document,
  type Node,
  type PreviewResult,
} from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";

export function makeNode(
  idValue: string,
  kind: Node["kind"],
  parentId: string | null = null,
  extra: Partial<Node> = {},
): Node {
  return {
    id: parseId(idValue),
    kind,
    name: extra.name ?? idValue,
    parent_id: parentId ? parseId(parentId) : null,
    children: extra.children ?? [],
    visible: true,
    locked: extra.locked ?? false,
    geometry: extra.geometry ?? { x: 0, y: 0, width: 120, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: extra.paint ?? { kind: "solid", r: 88, g: 73, b: 213, a: 255 },
    asset_ref: null,
    component_ref: extra.component_ref ?? null,
    overrides: extra.overrides ?? {},
    semantic_role: null,
    ...(extra.text !== undefined ? { text: extra.text } : {}),
    ...(extra.variant !== undefined ? { variant: extra.variant } : {}),
  };
}

export function buttonComponent(): Component {
  return {
    id: parseId("comp-btn"),
    name: "Button",
    group: "Actions",
    root_node_id: parseId("btn-root"),
    nodes: [
      makeNode("btn-root", "frame", null, {
        children: [parseId("btn-icon"), parseId("btn-label")],
      }),
      makeNode("btn-icon", "rect", "btn-root", { name: "Icon" }),
      makeNode("btn-label", "text", "btn-root", {
        name: "Label",
        text: { characters: "Continue", font_size: 14, font_id: PINNED_FONT_ID },
      }),
    ],
    overrides_whitelist: ["btn-label.text.characters", "paint"],
    properties: [
      { name: "showIcon", type: "boolean", default: true, target: "btn-icon.visible" },
      { name: "label", type: "text", default: "Continue", target: "btn-label.text.characters" },
      {
        name: "tone",
        type: "select",
        default: "primary",
        options: ["primary", "secondary"],
        target: "paint",
      },
    ],
    variant_axes: [
      { name: "tone", values: ["primary", "secondary"], default_value: "primary" },
      { name: "state", values: ["default", "disabled"], default_value: "default" },
    ],
    variants: [
      { combination: { tone: "primary", state: "default" }, properties: {} },
      { combination: { tone: "secondary", state: "default" }, properties: {} },
    ],
  };
}

export function linkComponent(): Component {
  return {
    id: parseId("comp-link"),
    name: "Link",
    group: "Actions",
    root_node_id: parseId("link-root"),
    nodes: [
      makeNode("link-root", "frame", null, { children: [parseId("link-label")] }),
      makeNode("link-label", "text", "link-root", {
        name: "Label",
        text: { characters: "Learn more", font_size: 14, font_id: PINNED_FONT_ID },
      }),
    ],
    overrides_whitelist: ["paint"],
    properties: [
      { name: "label", type: "text", default: "Learn more", target: "link-label.text.characters" },
      {
        name: "tone",
        type: "select",
        default: "primary",
        options: ["primary", "secondary"],
        target: "paint",
      },
    ],
    variant_axes: [
      { name: "tone", values: ["primary", "secondary"], default_value: "primary" },
      { name: "state", values: ["default", "disabled"], default_value: "default" },
    ],
    variants: [
      { combination: { tone: "primary", state: "default" }, properties: {} },
      { combination: { tone: "secondary", state: "default" }, properties: {} },
    ],
  };
}

export function cardComponent(): Component {
  return {
    id: parseId("comp-card"),
    name: "Card",
    group: "Data Display",
    root_node_id: parseId("card-root"),
    nodes: [
      makeNode("card-root", "frame", null, { children: [parseId("card-body")] }),
      makeNode("card-body", "frame", "card-root", {
        children: [parseId("card-default-title"), parseId("card-default-text")],
      }),
      makeNode("card-default-title", "text", "card-body", {
        name: "Przykładowy tytuł",
        text: { characters: "Design systems", font_size: 16, font_id: PINNED_FONT_ID },
      }),
      makeNode("card-default-text", "text", "card-body", {
        name: "Przykładowy tekst",
        text: { characters: "Reusable cards", font_size: 13, font_id: PINNED_FONT_ID },
      }),
    ],
    overrides_whitelist: [],
    slots: [
      {
        name: "content",
        node_id: parseId("card-body"),
        allowed_kinds: ["frame", "text", "instance"],
        allowed_components: [parseId("comp-btn")],
        min: 0,
        max: 2,
      },
    ],
  };
}

/** Button instance, Card instance (slot host) and an empty page-level text node. */
export function makeDsDoc(opts: {
  components?: Component[];
  nodes?: Node[];
} = {}): Document {
  const nodes = opts.nodes ?? [
    makeNode("inst-btn-1", "instance", null, {
      name: "Primary CTA",
      paint: { kind: "none" },
      component_ref: parseId("comp-btn"),
      variant: { tone: "primary", state: "default" },
    }),
    makeNode("inst-card-1", "instance", null, {
      name: "Karta 1",
      paint: { kind: "none" },
      component_ref: parseId("comp-card"),
    }),
  ];
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-ds-ui"),
      project_id: parseId("proj-ds-ui"),
      title: "DS UI",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Main",
          nodes,
          ordered_root_ids: nodes.filter((n) => n.parent_id === null).map((n) => parseId(n.id.value)),
        },
      ],
      active_branch: null,
      revision: 1,
      artwork_theme: "light",
    },
    tokens: [],
    components: opts.components ?? [buttonComponent(), linkComponent(), cardComponent()],
  };
}

export interface HarnessApi {
  store: DocumentStore;
  errors: string[];
  infos: string[];
}

export function createApi(doc: Document): HarnessApi {
  return { store: new DocumentStore({ document: doc }), errors: [], infos: [] };
}

/** Holds the live document from a real store; `render(doc)` draws the panel under test. */
export function StoreHarness({
  api,
  children,
}: {
  api: HarnessApi;
  children: (props: {
    document: Document;
    onCommand: (b: CanvasBatch) => CommandResult<ApplyResult>;
    onPreview: (b: CanvasBatch) => CommandResult<PreviewResult>;
    onError: (m: string) => void;
    onInfo: (m: string) => void;
  }) => React.ReactNode;
}) {
  const [doc, setDoc] = React.useState(() => api.store.getDocument());
  const onCommand = React.useCallback(
    (b: CanvasBatch) => {
      const res = api.store.applyBatch(b);
      if (res.ok) setDoc(api.store.getDocument());
      return res;
    },
    [api],
  );
  const onPreview = React.useCallback((b: CanvasBatch) => api.store.previewBatch(b), [api]);
  const onError = React.useCallback((m: string) => void api.errors.push(m), [api]);
  const onInfo = React.useCallback((m: string) => void api.infos.push(m), [api]);
  return <>{children({ document: doc, onCommand, onPreview, onError, onInfo })}</>;
}

export function plainComponent(id: string, name: string, nodes: Node[], rootId: string, extra: Partial<Component> = {}): Component {
  return {
    id: parseId(id),
    name,
    root_node_id: parseId(rootId),
    nodes,
    overrides_whitelist: [],
    ...extra,
  };
}

/** Minimal component: root frame with one text child. */
export function textCard(id: string, name: string, text: string, extra: Partial<Component> = {}): Component {
  return plainComponent(
    id,
    name,
    [
      makeNode(`${id}-root`, "frame", null, { children: [parseId(`${id}-text`)] }),
      makeNode(`${id}-text`, "text", `${id}-root`, {
        text: { characters: text, font_size: 14, font_id: PINNED_FONT_ID },
      }),
    ],
    `${id}-root`,
    extra,
  );
}

export function instanceOf(id: string, comp: string, extra: Partial<Node> = {}): Node {
  return makeNode(id, "instance", null, { name: id, paint: { kind: "none" }, component_ref: parseId(comp), ...extra });
}
