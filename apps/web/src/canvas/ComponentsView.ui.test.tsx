// V5-F10 (0.3.7, C013): the components view shows every component as a card, grouped as in the
// library, with the same search as the insert list. It changes no document.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ComponentsView } from "./ComponentsView.tsx";
import { makeDsDoc, textCard, instanceOf } from "./dsUi.fixture.tsx";

function viewDoc() {
  return makeDsDoc({
    components: [
      textCard("badge", "Badge", "New", { group: "Overlays", description: "A small label." }),
      textCard("button", "Button", "Go", { group: "Actions" }),
      textCard("star", "Star", "*", {}),
    ],
    nodes: [instanceOf("i1", "badge"), instanceOf("i2", "badge"), instanceOf("i3", "star")],
  });
}

function renderView(doc: ReturnType<typeof viewDoc>, overrides: Partial<Parameters<typeof ComponentsView>[0]> = {}) {
  const onClose = vi.fn();
  const onInsert = vi.fn().mockReturnValue(null);
  const onOpenSource = vi.fn();
  render(<ComponentsView document={doc} onClose={onClose} onInsertWithValues={onInsert} onOpenSource={onOpenSource} {...overrides} />);
  return { onClose, onInsert, onOpenSource };
}

describe("ComponentsView", () => {
  it("shows every component as a card, grouped, with its usage count", () => {
    const { doc } = { doc: viewDoc() };
    renderView(doc);
    expect(screen.getByTestId("component-card-badge")).toBeInTheDocument();
    expect(screen.getByTestId("component-card-button")).toBeInTheDocument();
    expect(screen.getByTestId("component-card-star")).toBeInTheDocument();
    expect(screen.getByText("Actions")).toBeInTheDocument();
    expect(screen.getByText("Overlays")).toBeInTheDocument();
    expect(screen.getByText("A small label.")).toBeInTheDocument();
    // Two instances of Badge on the page.
    expect(screen.getByText("2 użycia")).toBeInTheDocument();
  });

  it("searches with the insert list's own ranking", async () => {
    const user = userEvent.setup();
    renderView(viewDoc());
    await user.type(screen.getByRole("searchbox"), "badg");
    expect(screen.getByTestId("component-card-badge")).toBeInTheDocument();
    expect(screen.queryByTestId("component-card-star")).toBeNull();
    await user.clear(screen.getByRole("searchbox"));
    await user.type(screen.getByRole("searchbox"), "zzz-no-match");
    expect(screen.getByText("Żaden komponent nie pasuje do „zzz-no-match”.")).toBeInTheDocument();
  });

  it("opens the details of a card, and inserts what the picture shows from them", async () => {
    const user = userEvent.setup();
    const { onInsert } = renderView(viewDoc());
    await user.click(screen.getByTestId("component-card-badge"));
    expect(screen.getByTestId("components-view-details")).toHaveTextContent("Badge");
    await user.click(screen.getByTestId("playground-insert"));
    expect(onInsert).toHaveBeenCalledOnce();
    // No source page for a component made in the document: no way back to one.
    expect(screen.queryByTestId("components-view-source")).toBeNull();
  });

  it("leaves by the back button and by Escape", async () => {
    const user = userEvent.setup();
    const { onClose } = renderView(viewDoc());
    await user.click(screen.getByTestId("components-view-back"));
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
