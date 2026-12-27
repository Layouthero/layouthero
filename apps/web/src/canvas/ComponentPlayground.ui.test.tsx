// V5-F10 (0.3.7, C072): the playground draws the chosen variant and property values, and
// “Insert this” hands the choices on once. Nothing is stored by playing.
import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { parseId, PINNED_FONT_ID, type Component, type Document, type Node } from "@layouthero/core";
import { ComponentPlayground } from "./ComponentPlayground.tsx";
import { buttonComponent, cardComponent, makeDsDoc, makeNode, textCard } from "./dsUi.fixture.tsx";

const drawn: Array<{ document: Document; width: number; height: number }> = [];
const fakeRenderer = {
  projectShapes: (document: Document, width: number, height: number) => {
    drawn.push({ document, width, height });
    return { png: new Uint8Array([1, 2, 3]), rgba: new Uint8Array(0), nodes: [], width, height, diagnostics: [] };
  },
  dispose: () => undefined,
};
const drawnInstance = () => drawn[drawn.length - 1]!.document.manifest.pages[0]!.nodes[0]! as Node & { overrides: Record<string, unknown>; component_ref?: { value: string } };

function renderPlayground(onInsert = vi.fn().mockReturnValue(null), component = buttonComponent()) {
  const document = makeDsDoc();
  render(
    <ComponentPlayground
      document={document}
      component={component}
      onInsert={onInsert}
      loadRenderer={async () => fakeRenderer as never}
      assetUrls={{}}
    />,
  );
  return { onInsert };
}

describe("ComponentPlayground", () => {
  it("draws the chosen variant and property values", async () => {
    const user = userEvent.setup();
    renderPlayground();
    await user.selectOptions(within(screen.getByTestId("playground-axis-tone")).getByRole("combobox"), "secondary");
    await user.type(screen.getByLabelText(/^label\b/i), "Save");
    await user.keyboard("{Enter}");
    await vi.waitFor(() => expect(screen.getByTestId("playground-picture").querySelector("img")).not.toBeNull());
  });

  it("inserts with the variant and values chosen", async () => {
    const user = userEvent.setup();
    const { onInsert } = renderPlayground();
    await user.selectOptions(within(screen.getByTestId("playground-axis-state")).getByRole("combobox"), "disabled");
    await user.click(screen.getByTestId("playground-insert"));
    expect(onInsert).toHaveBeenCalledTimes(1);
    const [component, combination, values] = onInsert.mock.calls[0]!;
    expect(component.name).toBe("Button");
    expect(combination).toEqual({ tone: "primary", state: "disabled" });
    expect(values).toEqual({});
  });

  it("shows a slot in words, with no select that changes nothing", async () => {
    const card = cardComponent();
    const withSlot = {
      ...card,
      slots: [
        {
          name: "content",
          node_id: card.slots![0]!.node_id,
          allowed_kinds: ["frame", "text", "instance"] as const,
          allowed_components: [parseId("comp-btn")],
          description: "Anything the card shows",
          preferred: [parseId("comp-btn")],
        },
      ],
    };
    renderPlayground(vi.fn().mockReturnValue(null), withSlot);
    expect(screen.queryByTestId("playground-slot-content")).not.toBeInTheDocument();
    expect(screen.getByText(/Anything the card shows/)).toBeInTheDocument();
    expect(screen.getByText(/Button/)).toBeInTheDocument();
  });

  it("says so in words when the long text does not exist", async () => {
    const user = userEvent.setup();
    renderPlayground(vi.fn().mockReturnValue(null), textCard("plain", "Plain", "Hi"));
    await user.click(screen.getByTestId("playground-long"));
    await waitFor(() => expect(screen.getByText("Ten komponent nie ma długiego tekstu.")).toBeInTheDocument());
  });

  it("resets the choices", async () => {
    const user = userEvent.setup();
    renderPlayground();
    await user.selectOptions(within(screen.getByTestId("playground-axis-tone")).getByRole("combobox"), "secondary");
    await user.click(screen.getByTestId("playground-reset"));
    expect(within(screen.getByTestId("playground-axis-tone")).getByRole("combobox")).toHaveValue("primary");
  });

  it("keeps the picture ground on the chosen theme and rows like the inspector", async () => {
    const user = userEvent.setup();
    renderPlayground();
    expect(screen.getByTestId("playground-picture")).toHaveAttribute("data-ground", "light");
    await user.click(screen.getByTestId("playground-theme-dark"));
    expect(screen.getByTestId("playground-picture")).toHaveAttribute("data-ground", "dark");
    expect(screen.getByTestId("playground-axis-tone")).toHaveClass("lh-inspector-row");
  });

  it("keeps dark and long text together", async () => {
    const user = userEvent.setup();
    drawn.length = 0;
    renderPlayground();
    await user.click(screen.getByTestId("playground-theme-dark"));
    await user.click(screen.getByTestId("playground-long"));
    expect(screen.getByTestId("playground-theme-dark")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("playground-long")).toBeChecked();
    await waitFor(() => expect(drawn.length).toBeGreaterThan(0));
    const last = drawn[drawn.length - 1]!;
    expect(last.document.manifest.artwork_theme).toBe("dark");
    expect(drawnInstance().overrides["label"]).toBe("Potwierdź i wyślij formularz do zespołu");
  });

  it("marks a property that is not the default, and resets it like the instance panel", async () => {
    const user = userEvent.setup();
    renderPlayground();
    await user.type(screen.getByLabelText(/^label\b/i), "Save");
    await user.keyboard("{Enter}");
    const row = screen.getByLabelText(/^label\b/i).closest(".lh-override-row")!;
    expect(row).toHaveAttribute("data-overridden", "true");
    await user.click(row.querySelector(".lh-override-reset")!);
    expect(row).not.toHaveAttribute("data-overridden");
  });
});

function captionComponent(): Component {
  return {
    id: parseId("comp-caption"),
    name: "Caption",
    root_node_id: parseId("cap-root"),
    nodes: [
      makeNode("cap-root", "frame", null, { children: [parseId("cap-a"), parseId("cap-b")] }),
      makeNode("cap-a", "text", "cap-root", { name: "A", text: { characters: "One", font_size: 14, font_id: PINNED_FONT_ID } }),
      makeNode("cap-b", "text", "cap-root", { name: "B", text: { characters: "Two", font_size: 14, font_id: PINNED_FONT_ID } }),
    ] as Node[],
    overrides_whitelist: [],
    properties: [
      { id: "caption", name: "Caption", type: "text", default: "Hi", targets: ["cap-a.text.characters", "cap-b.text.characters"] },
    ],
  };
}

describe("ComponentPlayground with properties.2 shapes", () => {
  it("draws a property with an id and two targets, keyed by the id", async () => {
    const user = userEvent.setup();
    drawn.length = 0;
    render(
      <ComponentPlayground document={makeDsDoc()} component={captionComponent()} onInsert={vi.fn().mockReturnValue(null)} loadRenderer={async () => fakeRenderer as never} assetUrls={{}} />,
    );
    await user.clear(screen.getByLabelText(/^Caption\b/i));
    await user.type(screen.getByLabelText(/^Caption\b/i), "Yo");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(drawn.length).toBeGreaterThan(0));
    expect(drawnInstance().overrides).toEqual({ caption: "Yo" });
  });
});

function setMembers(): { document: Document; small: Component } {
  const small: Component = {
    id: parseId("comp-size-small"),
    name: "Size small",
    root_node_id: parseId("size-small-root"),
    nodes: [makeNode("size-small-root", "frame", null, { geometry: { x: 0, y: 0, width: 80, height: 32, rotation: 0 } })],
    overrides_whitelist: [],
  };
  const large: Component = {
    id: parseId("comp-size-large"),
    name: "Size large",
    root_node_id: parseId("size-large-root"),
    nodes: [makeNode("size-large-root", "frame", null, { geometry: { x: 0, y: 0, width: 160, height: 48, rotation: 0 } })],
    overrides_whitelist: [],
  };
  const document = {
    ...makeDsDoc({ components: [small, large] }),
    component_sets: [
      {
        id: parseId("set-size"),
        name: "Size",
        axes: [{ name: "size", values: ["small", "large"] }],
        members: [
          { component_id: parseId("comp-size-small"), values: ["small"] },
          { component_id: parseId("comp-size-large"), values: ["large"] },
        ],
      },
    ],
  };
  return { document, small };
}

describe("ComponentPlayground for a component of a set", () => {
  it("shows the set axes, says which member they lead to, and inserts that member", async () => {
    const user = userEvent.setup();
    const { document, small } = setMembers();
    const onInsert = vi.fn().mockReturnValue(null);
    render(
      <ComponentPlayground document={document} component={small} onInsert={onInsert} loadRenderer={async () => fakeRenderer as never} assetUrls={{}} />,
    );
    const axis = within(screen.getByTestId("playground-set-axis-size")).getByRole("combobox");
    expect(axis).toHaveValue("small");
    await user.selectOptions(axis, "large");
    expect(screen.getByText(/Size large/)).toBeInTheDocument();
    await user.click(screen.getByTestId("playground-insert"));
    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(onInsert.mock.calls[0]![0].name).toBe("Size large");
  });
});
