// V5-F06 (0.3.8): turning a set axis into the state of a control in the set panel.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { parseId, type Component, type Document, type Node } from "@layouthero/core";
import { ComponentSetPanel } from "./ComponentSetPanel.tsx";
import { createApi, makeNode, StoreHarness, type HarnessApi } from "./dsUi.fixture.tsx";

const VALUES = ["Default", "Hover", "Focus", "Down", "Off"];

const component = (at: number, role: string | null = null, badge = false): Component => {
  const id = `v${at}`;
  const root = { ...makeNode(`${id}-root`, "frame", null, { name: VALUES[at]!, children: [parseId(`${id}-label`), ...(badge ? [parseId(`${id}-badge`)] : [])] }), semantic_role: role };
  return {
    id: parseId(id),
    name: `Button/${VALUES[at]}`,
    root_node_id: parseId(`${id}-root`),
    nodes: [
      root,
      makeNode(`${id}-label`, "text", `${id}-root`, { name: "Label" }),
      ...(badge ? [makeNode(`${id}-badge`, "text", `${id}-root`, { name: "Badge" })] : []),
    ],
    overrides_whitelist: [],
  };
};

function buttonSet(components: Component[], values: readonly string[] = VALUES): HarnessApi {
  const document: Document = {
    manifest: {
      format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "States",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", active_branch: null, revision: 1,
      pages: [{ id: parseId("page"), name: "Page", nodes: [], ordered_root_ids: [] }],
    },
    tokens: [],
    components,
    component_sets: [{
      id: parseId("buttons"), name: "Button",
      axes: [
        { name: "State", values: [...values] },
        { name: "Size", values: ["Small"] },
      ],
      members: values.map((value, at) => ({ component_id: parseId(`v${at}`), values: [value, "Small"] })),
    }],
  };
  return createApi(document);
}

const panel = (api: HarnessApi, componentId = "v0") =>
  render(
    <StoreHarness api={api}>
      {(p) => <ComponentSetPanel document={p.document} componentId={componentId} onCommand={p.onCommand} onOpen={() => {}} report={() => {}} />}
    </StoreHarness>,
  );

const axisOf = (api: HarnessApi) => api.store.getDocument().component_sets![0]!.axes[0]!;
const roots = (api: HarnessApi) => api.store.getDocument().components.map((item) => item.nodes.find((node) => node.id.value === item.root_node_id.value)!.semantic_role);

describe("the state axis of a control in the set panel", () => {
  it("turns the axis on by name, writes the states and the role in one step", () => {
    const api = buttonSet(VALUES.map((_, at) => component(at)));
    panel(api);
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })[0]!);
    expect(axisOf(api).states).toEqual({ hover: "Hover", focus: "Focus", pressed: "Down", disabled: "Off" });
    expect(roots(api)).toEqual(["button", "button", "button", "button", "button"]);
    // One undo step takes both back.
    expect(api.store.undo().ok).toBe(true);
    expect(axisOf(api).states).toBeUndefined();
    expect(roots(api)).toEqual([null, null, null, null, null]);
  });

  it("locks the first variant to At rest and moves a look between values", () => {
    const api = buttonSet(VALUES.map((_, at) => component(at)));
    panel(api);
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })[0]!);
    const rest = screen.getByLabelText("Wygląd Default") as HTMLSelectElement;
    expect(rest.disabled).toBe(true);
    expect(rest.value).toBe("rest");
    fireEvent.change(screen.getByLabelText("Wygląd Focus"), { target: { value: "hover" } });
    expect(axisOf(api).states).toEqual({ hover: "Focus", pressed: "Down", disabled: "Off" });
    fireEvent.change(screen.getByLabelText("Wygląd Focus"), { target: { value: "nothing" } });
    expect(axisOf(api).states).toEqual({ pressed: "Down", disabled: "Off" });
  });

  it("says on the other axes that the state is elsewhere", () => {
    const api = buttonSet(VALUES.map((_, at) => component(at)));
    panel(api);
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })[0]!);
    expect(screen.getByText("Stan kontrolki jest na osi „State”.")).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })).toHaveLength(1);
  });

  it("changes the role of the roots, and keeps a private root", () => {
    const api = buttonSet(VALUES.map((_, at) => component(at, at === 1 ? "private" : null)));
    panel(api);
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })[0]!);
    expect(roots(api)).toEqual(["button", "private", "button", "button", "button"]);
    expect(screen.getByText("Warianty, które zachowują własną rolę, bo ich górna warstwa jest prywatna lub poufna: 1.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("To jest"), { target: { value: "link" } });
    expect(roots(api)).toEqual(["link", "private", "link", "link", "link"]);
  });

  it("lists layers a state member has that match none at rest", () => {
    const api = buttonSet(VALUES.map((_, at) => component(at, null, at === 1)));
    panel(api);
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })[0]!);
    expect(screen.getByText("Pokazuje się jako osobna warstwa — W wariancie Hover")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Badge (text)" })).toBeInTheDocument();
  });

  it("keeps a role the roots already share", () => {
    const links = buttonSet(VALUES.map((_, at) => component(at, "link")));
    panel(links);
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })[0]!);
    expect(roots(links)).toEqual(["link", "link", "link", "link", "link"]);
    expect((screen.getByLabelText("To jest") as HTMLSelectElement).value).toBe("link");
  });

  it("writes no role when the roots do not share one", () => {
    const mixed = buttonSet(VALUES.map((_, at) => component(at, at === 0 ? "button" : at === 1 ? "link" : null)));
    panel(mixed);
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })[0]!);
    expect(roots(mixed)).toEqual(["button", "link", null, null, null]);
    expect((screen.getByLabelText("To jest") as HTMLSelectElement).value).toBe("");
  });

  it("taking the last look away is one undo step and the panel stays open", () => {
    const api = buttonSet(VALUES.map((_, at) => component(at)));
    panel(api);
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })[0]!);
    fireEvent.change(screen.getByLabelText("Wygląd Hover"), { target: { value: "nothing" } });
    fireEvent.change(screen.getByLabelText("Wygląd Focus"), { target: { value: "nothing" } });
    fireEvent.change(screen.getByLabelText("Wygląd Down"), { target: { value: "nothing" } });
    fireEvent.change(screen.getByLabelText("Wygląd Off"), { target: { value: "nothing" } });
    expect(axisOf(api).states).toBeUndefined();
    expect(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })[0]).toBeChecked();
    expect(screen.getByLabelText("Wygląd Hover")).toBeInTheDocument();
    expect(api.store.undo().ok).toBe(true);
    expect(axisOf(api).states).toEqual({ disabled: "Off" });
  });

  it("says under the first variant why its list is locked, and points the list at it", () => {
    const api = buttonSet(VALUES.map((_, at) => component(at)));
    panel(api);
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })[0]!);
    const rest = screen.getByLabelText("Wygląd Default") as HTMLSelectElement;
    const hint = screen.getByText("„Default” to pierwszy wariant, więc jest wyglądem w spoczynku.");
    expect(rest.getAttribute("aria-describedby")).toBe(hint.id);
  });

  it("sends no batch when the role is already what the roots have", () => {
    const api = buttonSet(VALUES.map((_, at) => component(at)));
    panel(api);
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })[0]!);
    const revision = api.store.getDocument().manifest.revision;
    fireEvent.change(screen.getByLabelText("To jest"), { target: { value: "button" } });
    expect(api.store.getDocument().manifest.revision).toBe(revision);
  });

  it("stays on the screen when no look is guessed, until the first look is chosen", () => {
    const values = ["Calm", "Bright", "Dim", "Quiet", "Muted"];
    const api = buttonSet(VALUES.map((_, at) => component(at)), values);
    panel(api);
    fireEvent.click(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })[0]!);
    // No look was guessed: nothing is written, but the choice stands.
    expect(axisOf(api).states).toBeUndefined();
    expect(roots(api)).toEqual([null, null, null, null, null]);
    expect(screen.getAllByRole("checkbox", { name: "Ta oś to stan kontrolki" })[0]).toBeChecked();
    fireEvent.change(screen.getByLabelText("Wygląd Bright"), { target: { value: "hover" } });
    expect(axisOf(api).states).toEqual({ hover: "Bright" });
    expect(roots(api)).toEqual(["button", "button", "button", "button", "button"]);
  });
});
