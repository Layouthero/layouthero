import { readFileSync } from "node:fs";
import * as path from "node:path";
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  defaultOverrideKeys,
  iconDrawingOf,
  iconLayer,
  lucideSet,
  parseId,
  phosphorSet,
  type Component,
  type Node,
} from "@layouthero/core";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { StoreHarness, createApi, makeDsDoc, makeNode } from "./dsUi.fixture.tsx";

const DATA = path.resolve(process.cwd(), "../../packages/core/data/icons");
const read = (name: string): unknown => JSON.parse(readFileSync(path.join(DATA, name), "utf8"));
const lucide = lucideSet(read("lucide.json") as never);
const phosphor = phosphorSet(read("phosphor.json") as never, {
  thin: read("phosphor-thin.json") as never,
  light: read("phosphor-light.json") as never,
  regular: read("phosphor-regular.json") as never,
  bold: read("phosphor-bold.json") as never,
  fill: read("phosphor-fill.json") as never,
});
const drawingOf = (set: typeof lucide, name: string, weight?: string) => {
  const made = iconDrawingOf(set, name, weight);
  if (typeof made === "string") throw new Error(made);
  return made;
};

function iconDoc(overrides: Record<string, unknown>) {
  const mark = iconLayer({ drawing: drawingOf(lucide, "house"), id: parseId("mark"), parent_id: parseId("c-root"), size: 24, x: 0, y: 0 });
  mark.icon = { ...mark.icon!, label: "Component label" };
  const component: Component = {
    id: parseId("button"),
    name: "Button",
    root_node_id: parseId("c-root"),
    nodes: [makeNode("c-root", "frame", null, { children: [parseId("mark")] }), mark],
    overrides_whitelist: defaultOverrideKeys([makeNode("c-root", "frame", null), mark], "c-root"),
  };
  const use = makeNode("use", "instance", null, { paint: { kind: "none" }, component_ref: parseId("button"), overrides });
  return makeDsDoc({ components: [component], nodes: [use] });
}

function mount(api: ReturnType<typeof createApi>) {
  return render(
    <StoreHarness api={api}>
      {(p) => {
        const node = p.document.manifest.pages[0]!.nodes.find((n) => n.id.value === "use")!;
        return (
          <ComponentInstanceInspector
            document={p.document}
            pageId="page-1"
            node={node}
            disabled={false}
            onCommand={p.onCommand}
            onPreview={p.onPreview}
            onError={p.onError}
            onInfo={p.onInfo}
          />
        );
      }}
    </StoreHarness>,
  );
}

const stored = (api: ReturnType<typeof createApi>) =>
  api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "use")!;

describe("the label of an icon swapped in an instance", () => {
  it("has no field while the instance uses the component's icon", () => {
    mount(createApi(iconDoc({})));
    expect(screen.queryByTestId("instance-icon-label")).not.toBeInTheDocument();
  });

  it("shows a field for the swapped icon, commits one edit, and one undo takes it back", () => {
    const swapped = { ...drawingOf(phosphor, "star", "fill"), icon: { ...drawingOf(phosphor, "star", "fill").icon, label: "Stop" } };
    const api = createApi(iconDoc({ "mark.icon": swapped }));
    mount(api);
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^house/ }));
    const field = screen.getByTestId("instance-icon-label") as HTMLInputElement;
    expect(field.value).toBe("Stop");
    fireEvent.change(field, { target: { value: "Ring" } });
    fireEvent.blur(field);
    expect(stored(api).overrides["mark.icon"]).toMatchObject({ icon: { name: "star", label: "Ring" } });
    api.store.undo();
    expect(stored(api).overrides["mark.icon"]).toMatchObject({ icon: { label: "Stop" } });
    api.store.redo();
    expect(stored(api).overrides["mark.icon"]).toMatchObject({ icon: { label: "Ring" } });
    expect(api.errors).toEqual([]);
  });

  it("clears the label when the field is emptied", () => {
    const swapped = { ...drawingOf(phosphor, "star", "fill"), icon: { ...drawingOf(phosphor, "star", "fill").icon, label: "Stop" } };
    const api = createApi(iconDoc({ "mark.icon": swapped }));
    mount(api);
    fireEvent.click(within(screen.getByTestId("instance-look-tree")).getByRole("treeitem", { name: /^house/ }));
    const field = screen.getByTestId("instance-icon-label");
    fireEvent.change(field, { target: { value: "  " } });
    fireEvent.blur(field);
    expect(stored(api).overrides["mark.icon"].icon.label).toBeUndefined();
  });
});
