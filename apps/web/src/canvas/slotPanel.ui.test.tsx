import * as React from "react";
import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { canonicalJson, resolveInstanceSlots, validateStrict, type Component, type ComponentSlot, type Document } from "@layouthero/core";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";
import { requestSlotAdd } from "./slotAddRequest.ts";
import { StoreHarness, buttonComponent, cardComponent, createApi, linkComponent, makeDsDoc, makeNode, type HarnessApi } from "./dsUi.fixture.tsx";

const BODY: Partial<ComponentSlot> = {
  id: "body",
  description: "Actions of the card",
  allowed_kinds: ["frame", "text", "rect", "instance"],
  allowed_components: [{ value: "comp-btn" }, { value: "comp-link" }],
  preferred: [{ value: "comp-link" }],
  min: 1,
  max: 3,
};

/** The card of the design-system fixture, with a slot of release 0.3.5. */
function slotDoc(slot: Partial<ComponentSlot> = {}): Document {
  const card: Component = cardComponent();
  card.slots = [{ ...card.slots![0]!, ...BODY, ...slot }];
  const doc = makeDsDoc({ components: [buttonComponent(), linkComponent(), card] });
  return { ...doc, required_features: ["components.slots.2"] };
}

function twoSlotDoc(): Document {
  const card: Component = cardComponent();
  card.nodes[0]!.children.push({ value: "card-foot" });
  card.nodes.push(makeNode("card-foot", "frame", "card-root"));
  card.slots = [
    { id: "body", name: "content", node_id: { value: "card-body" }, allowed_kinds: ["rect"] },
    { id: "foot", name: "footer", node_id: { value: "card-foot" }, allowed_kinds: ["text", "rect"] },
  ];
  const doc = makeDsDoc({ components: [buttonComponent(), card] });
  return { ...doc, required_features: ["components.slots.2"] };
}

/** The instance with layers already in its first slot, named after their kind and place. */
function withContent(doc: Document, kinds: Array<"rect" | "frame" | "text">): Document {
  const page = doc.manifest.pages[0]!;
  const card = page.nodes.find((n) => n.id.value === "inst-card-1")!;
  kinds.forEach((kind, index) => {
    const id = `content-${index + 1}`;
    page.nodes.push(makeNode(id, kind, card.id.value, { name: `${kind} ${index + 1}` }));
    card.children.push({ value: id });
  });
  return doc;
}

function mount(api: HarnessApi) {
  return render(
    <StoreHarness api={api}>
      {(p) => (
        <ComponentInstanceInspector
          document={p.document}
          pageId="page-1"
          node={p.document.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-1")!}
          disabled={false}
          onCommand={p.onCommand}
          onPreview={p.onPreview}
          onError={p.onError}
          onInfo={p.onInfo}
        />
      )}
    </StoreHarness>,
  );
}

const instance = (api: HarnessApi) => api.store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "inst-card-1")!;
const slotAt = (api: HarnessApi, index = 0) => resolveInstanceSlots(api.store.getDocument(), instance(api)).slots[index]!;
const namesIn = (api: HarnessApi, index = 0) => {
  const page = api.store.getDocument().manifest.pages[0]!;
  return slotAt(api, index).fill_node_ids.map((id) => page.nodes.find((n) => n.id.value === id.value)!.name);
};
const block = (name: string) => within(screen.getByTestId("instance-slots").querySelector(`[data-slot-name="${name}"]`) as HTMLElement);
const addOf = (name: string, value: string) => {
  fireEvent.change(block(name).getByLabelText(`Typ treści slotu ${name}`), { target: { value } });
  fireEvent.click(block(name).getByRole("button", { name: `Dodaj do slotu ${name}` }));
};

describe("C060, C063, C066: the slot block of an instance", () => {
  it("says what the slot is for and how full it is, and offers the preferred components first", () => {
    const api = createApi(slotDoc());
    mount(api);
    expect(block("content").getByText("Actions of the card")).toBeInTheDocument();
    expect(screen.getByTestId("slot-state-content")).toHaveTextContent("treść zastępcza (przykład)");
    const select = block("content").getByLabelText("Typ treści slotu content") as HTMLSelectElement;
    expect(select.value).toBe("comp:comp-link");
    expect([...select.options][0]!.textContent).toBe("Instancja: Link (preferowane)");

    addOf("content", "comp:comp-link");
    expect(screen.getByTestId("slot-state-content")).toHaveTextContent("1 z 1–3");
    addOf("content", "kind:rect");
    expect(screen.getByTestId("slot-state-content")).toHaveTextContent("2 z 1–3");
    expect(validateStrict(api.store.getDocument()).ok).toBe(true);
    expect(api.errors).toEqual([]);
  });

  it("adds into the slot whose block the button is in", () => {
    const api = createApi(twoSlotDoc());
    mount(api);
    addOf("footer", "kind:text");
    addOf("content", "kind:rect");
    addOf("footer", "kind:rect");
    expect(slotAt(api, 0).fill_node_ids).toHaveLength(1);
    expect(slotAt(api, 1).fill_node_ids).toHaveLength(2);
    expect(api.errors).toEqual([]);
  });
});

describe("C062: limits", () => {
  it("switches Add off at the maximum and says why", () => {
    const api = createApi(slotDoc({ max: 1 }));
    mount(api);
    addOf("content", "kind:rect");
    const add = block("content").getByRole("button", { name: "Dodaj do slotu content" });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription(/Limit slotu osiągnięty \(1\)/);
  });

  it("marks content that is over the maximum, of a kind the slot does not take, or short of the minimum", () => {
    const narrow = createApi(withContent(slotDoc({ max: 1, allowed_kinds: ["text", "instance"] }), ["rect", "frame"]));
    const shown = mount(narrow);
    const state = screen.getByTestId("slot-state-content");
    expect(state).toHaveTextContent("2 z 1–1");
    expect(state).toHaveTextContent("o 1 za dużo");
    expect(state).toHaveTextContent("slot tego nie przyjmuje: rect 1, frame 2");
    shown.unmount();

    mount(createApi(slotDoc({ min: 3 })));
    expect(screen.getByTestId("slot-state-content")).toHaveTextContent("brakuje 1");
  });
});

describe("C066: from the canvas to Add", () => {
  it("goes to the choice of the panel on screen, not of a hidden one", async () => {
    const api = createApi(slotDoc());
    mount(api);
    mount(api);
    const [hidden, shown] = screen.getAllByTestId("instance-slots");
    hidden!.checkVisibility = () => false;
    shown!.checkVisibility = () => true;
    requestSlotAdd("inst-card-1", "body");
    const choice = within(shown!).getByLabelText("Typ treści slotu content");
    await waitFor(() => expect(document.activeElement).toBe(choice));
  });
});

describe("C065: order", () => {
  it("moves a layer up and down among the content of its slot, and keeps the focus on its row", () => {
    const api = createApi(slotDoc());
    mount(api);
    addOf("content", "comp:comp-link");
    addOf("content", "kind:rect");
    addOf("content", "kind:frame");
    const [first, second, third] = namesIn(api);
    const rows = () => block("content").getAllByRole("listitem").map((row) => row.querySelector("span")!.textContent);
    expect(rows()).toEqual([first, second, third]);

    expect(block("content").getByRole("button", { name: `Przenieś ${first} w górę` })).toBeDisabled();
    expect(block("content").getByRole("button", { name: `Przenieś ${third} w dół` })).toBeDisabled();

    const up = block("content").getByRole("button", { name: `Przenieś ${third} w górę` });
    up.focus();
    act(() => void fireEvent.click(up));
    expect(namesIn(api)).toEqual([first, third, second]);
    expect(rows()).toEqual([first, third, second]);
    expect(document.activeElement).toBe(block("content").getByRole("button", { name: `Przenieś ${third} w górę` }));

    act(() => void fireEvent.click(block("content").getByRole("button", { name: `Przenieś ${third} w górę` })));
    expect(namesIn(api)).toEqual([third, first, second]);
    // At the top the button is off, so the focus stays on the row, on the other direction.
    expect(document.activeElement).toBe(block("content").getByRole("button", { name: `Przenieś ${third} w dół` }));

    api.store.undo();
    expect(namesIn(api)).toEqual([first, third, second]);
    expect(api.errors).toEqual([]);
    expect(canonicalJson(api.store.getDocument())).toContain("components.slots.2");
  });
});
