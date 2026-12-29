// The "Check against the design system" window: one batch links hand-written values to variables,
// and an accepted value is marked in the document, not in the window.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocumentStore, parseDocumentJson, parseId, type Document, type Node } from "@layouthero/core";
import type { DesignPlace } from "@layouthero/quality";
import { RED, BLUE, apply, layer } from "../../../../packages/core/src/colorChange.fixture.ts";

const WHITE = { r: 255, g: 255, b: 255, a: 255 };
import { resetLocaleCacheForTests, setLocale } from "../i18n/index.ts";
import { applyCanvasCommand } from "./connectCanvas.ts";
import { DesignSystemDialog } from "./DesignSystemDialog.tsx";
import { planLinkValues } from "@layouthero/quality";

vi.mock("@layouthero/quality", async (importOriginal) => {
  const real = await importOriginal<typeof import("@layouthero/quality")>();
  return { ...real, planLinkValues: vi.fn(real.planLinkValues) };
});

afterEach(() => {
  cleanup();
  setLocale("pl");
  resetLocaleCacheForTests();
});

const solid = (color: typeof RED) => ({ kind: "solid" as const, ...color });

function empty(): Document {
  const parsed = parseDocumentJson(JSON.stringify({
    manifest: {
      format_version: 1, document_id: "doc", project_id: "project", title: "Design system", revision: 1,
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", active_branch: null,
      pages: [{ id: "page-1", name: "Main", nodes: [], ordered_root_ids: [] }],
    },
    tokens: [],
    components: [],
  }));
  if (!parsed.ok) throw parsed.error;
  return parsed.value;
}

const create = (node: Node) => ({ kind: "CreateNode" as const, page_id: parseId("page-1"), node });
const token = (name: string, kind: "color" | "spacing", value: unknown, modes?: { dark?: unknown }) => ({
  kind: "CreateToken" as const,
  token: { id: parseId(name), name, kind: { kind } as const, value, alias: null, ...(modes ? { modes } : {}) },
});

/** One variable with the red, two red layers and one locked red layer. */
function singleDoc(): Document {
  return apply(empty(), token("Primary", "color", RED),
    create(layer("one", { paint: solid(RED) })),
    create(layer("two", { paint: solid(RED) })),
    create(layer("held", { paint: solid(RED), locked: true })));
}

/** The same red, but the variable shows another color in dark mode. */
function differsDoc(): Document {
  return apply(empty(), token("Primary", "color", RED, { dark: BLUE }),
    create(layer("one", { paint: solid(RED) })),
    create(layer("two", { paint: solid(RED) })));
}

/** A variable for a color nobody wrote by hand, and two red layers. */
function createDoc(): Document {
  return apply(empty(), token("Other", "color", WHITE),
    create(layer("one", { paint: solid(RED) })),
    create(layer("two", { paint: solid(RED) })));
}

/** Red only on a border: no variable can reach it. */
function borderDoc(): Document {
  const stroke = { id: "k1", visible: true, thickness: 2, align: "center" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: RED };
  return apply(empty(), token("Primary", "color", RED), create(layer("bordered", { surface: { strokes: [stroke] } } as never)));
}

function open(document: Document, extra: { initialKey?: string | null; onSelectPlace?: (place: DesignPlace) => void } = {}) {
  const store = new DocumentStore({ document });
  const said = vi.fn();
  const dialog = () => (
    <DesignSystemDialog
      open
      document={store.getDocument()}
      initialKey={extra.initialKey ?? null}
      onCommand={(batch) => applyCanvasCommand(store, batch)}
      onClose={() => {}}
      onStatus={said}
      onSelectPlace={extra.onSelectPlace}
    />
  );
  const view = render(dialog());
  return { store, said, view, dialog };
}

const applyButton = () => screen.getByRole("button", { name: /Połącz|Link/ }) as HTMLButtonElement;

describe("DesignSystemDialog", () => {
  it("links the only variable with the value, ticked at the start, in one batch", () => {
    const { store, said } = open(singleDoc());
    expect(screen.getByText("3 miejsca")).toBeTruthy();
    expect(screen.getByText("2 miejsca zostaną połączone")).toBeTruthy();
    expect(screen.getByText("1 miejsce zostaje bez zmian")).toBeTruthy();
    fireEvent.click(applyButton());
    const nodes = store.getDocument().manifest.pages[0]!.nodes;
    expect(nodes.find((node) => node.name === "one")!.token_bindings?.fill?.value).toBe("Primary");
    expect(nodes.find((node) => node.name === "held")!.token_bindings ?? null).toBeNull();
    expect(said.mock.calls[0]![0]).toContain("2");
    store.undo();
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.name === "one")!.token_bindings ?? null).toBeNull();
  });

  it("starts unticked when the variable looks different in the other mode", () => {
    const { store } = open(differsDoc());
    expect((screen.getByRole("checkbox", { name: "Połącz z Primary" }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("Wygląda inaczej w trybie ciemnym")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Połącz z Primary" }));
    fireEvent.click(applyButton());
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.name === "one")!.token_bindings?.fill?.value).toBe("Primary");
  });

  it("asks which variable when there are several, and links only after a choice", () => {
    const { store } = open(apply(empty(), token("Primary", "color", RED, { dark: BLUE }), token("Alias", "color", RED, { dark: BLUE }),
      create(layer("one", { paint: solid(RED) })), create(layer("two", { paint: solid(RED) }))));
    const select = screen.getByRole("combobox") as HTMLSelectElement;
    expect(select.value).toBe("");
    expect(applyButton().disabled).toBe(true);
    fireEvent.change(select, { target: { value: "Primary" } });
    expect((screen.getByRole("checkbox", { name: "Połącz mimo to" }) as HTMLInputElement).checked).toBe(false);
    expect(applyButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Połącz mimo to" }));
    fireEvent.click(applyButton());
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.name === "one")!.token_bindings?.fill?.value).toBe("Primary");
  });

  it("makes a variable with a proposed name when there is none", () => {
    const { store } = open(createDoc());
    expect((screen.getByRole("checkbox", { name: "Utwórz token" }) as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByLabelText("Nazwa tokenu")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Utwórz token" }));
    expect((screen.getByLabelText("Nazwa tokenu") as HTMLInputElement).value).toBe("Kolor C81E28");
    fireEvent.click(applyButton());
    expect(store.getDocument().tokens.find((item) => item.name === "Kolor C81E28")!.value).toEqual(RED);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.name === "two")!.token_bindings?.fill).toBeTruthy();
  });

  it("offers no control where no variable can reach, and says the reason once", () => {
    open(borderDoc());
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Nie mogą brać wartości z tokenu (1)"));
    expect(applyButton().disabled).toBe(true);
  });

  it("accepts a value as it is and takes it back, without closing the window", () => {
    const { store, view, dialog } = open(singleDoc());
    fireEvent.click(screen.getByRole("button", { name: "Zostaw tak" }));
    view.rerender(dialog());
    expect(store.getDocument().quality_reviews).toHaveLength(1);
    expect(screen.getByText("Zaakceptowane (1)")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Połącz z Primary" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cofnij" }));
    view.rerender(dialog());
    expect(store.getDocument().quality_reviews ?? []).toHaveLength(0);
    expect(screen.getByRole("checkbox", { name: "Połącz z Primary" })).toBeTruthy();
  });

  it("says so when the project has no variables, and when everything takes a variable", () => {
    const noTokens = apply(empty(), create(layer("one", { paint: solid(RED) })));
    const first = open(noTokens);
    expect(screen.getByText("Ten projekt nie ma jeszcze tokenów, więc nie ma z czym porównywać.")).toBeTruthy();
    first.view.unmount();
    const bound = apply(empty(), token("Primary", "color", RED), create(layer("one", { paint: solid(RED) })),
      { kind: "BindToken" as const, node_id: parseId("one"), property: "fill" as const, token_id: parseId("Primary") });
    open(bound);
    expect(screen.getByText("Wszystkie wartości biorą się z tokenów.")).toBeTruthy();
  });

  it("drops picks of values that are gone when the file changes under the open window", () => {
    const document = apply(singleDoc(), token("Blue", "color", BLUE), create(layer("blue-one", { paint: solid(BLUE) })));
    const { store, view, dialog } = open(document);
    expect(screen.getByRole("checkbox", { name: "Połącz z Blue" })).toBeTruthy();
    const repaint = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateNode", id: parseId("blue-one"), patch: { paint: solid({ r: 0, g: 200, b: 0, a: 255 }) } }],
    });
    expect(repaint.ok).toBe(true);
    view.rerender(dialog());
    expect(screen.queryByRole("checkbox", { name: "Połącz z Blue" })).toBeNull();
    expect((screen.getByRole("checkbox", { name: "Połącz z Primary" }) as HTMLInputElement).checked).toBe(true);
  });

  it("opens and ticks quickly with 5,000 layers and 500 colors", () => {
    const painted = (layersOfAColor: number): Document => {
      const nodes: Node[] = [];
      const tokens: Document["tokens"] = [];
      for (let c = 0; c < 500; c += 1) {
        const color = { r: c % 256, g: Math.floor(c / 256) * 128 + 10, b: (c * 31) % 256, a: 255 };
        tokens.push({ id: parseId(`t-${c}`), name: `Color ${c}`, kind: { kind: "color" }, value: color, alias: null });
        for (let i = 0; i < layersOfAColor; i += 1) nodes.push(layer(`layer-${c}-${i}`, { paint: solid(color) }));
      }
      return { ...empty(), tokens, manifest: { ...empty().manifest, pages: [{ id: parseId("page-1"), name: "Main", nodes, ordered_root_ids: nodes.map((node) => node.id) }] } };
    };
    const window_ = (document: Document) => <DesignSystemDialog open document={document} initialKey={null} onCommand={() => { throw new Error("nothing is changed"); }} onClose={() => {}} onStatus={() => {}} />;
    // The best of three openings of each: the first pays for code that has never run, and other tests share the
    // computer. The window with a tenth of the layers draws the same rows, so it is the measure of the machine.
    const opened = { few: [] as number[], many: [] as number[] };
    const documents = { few: painted(1), many: painted(10) };
    for (let round = 0; round < 3; round += 1) {
      for (const size of ["few", "many"] as const) {
        const started = performance.now();
        const view = render(window_(documents[size]));
        opened[size].push(performance.now() - started);
        view.unmount();
      }
    }
    const [few, many] = [Math.min(...opened.few), Math.min(...opened.many)];
    // One second, and where drawing the rows alone takes longer than usual, never four times the small one: ten times the layers.
    expect(many, `${Math.round(few)} ms with 500 layers`).toBeLessThan(Math.max(1000, 4 * few));

    const { view } = open(documents.many);
    // The best of three ticks: a computer that is busy with other tests slows one of them, a scan of the list all.
    const boxes = screen.getAllByRole("checkbox");
    // Not all 500 rows are drawn at once.
    expect(boxes.length).toBeLessThanOrEqual(200);
    const ticks = boxes.slice(0, 3).map((box) => {
      const ticked = performance.now();
      fireEvent.click(box);
      return performance.now() - ticked;
    });
    // jsdom pays a fixed ~70 ms for any tick; what matters is that the tick does not rescan or
    // redraw the list. In the browser this re-renders one row.
    expect(ticks).toHaveLength(3);
    expect(Math.min(...ticks)).toBeLessThan(250);
    view.unmount();
  });

  it("hands a place on another page to the host with its page", () => {
    const document = apply(empty(), token("Primary", "color", RED), create(layer("one", { paint: solid(RED) })));
    document.manifest.pages.push({
      id: parseId("page-2"), name: "Second",
      nodes: [layer("other", { paint: solid(RED) })],
      ordered_root_ids: [parseId("other")],
    });
    const onSelectPlace = vi.fn();
    open(document, { onSelectPlace });
    fireEvent.click(screen.getAllByText("Pokaż miejsca")[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Second / other" }));
    expect(onSelectPlace).toHaveBeenCalledWith(expect.objectContaining({ holderId: "page-2", nodeId: "other" }));
  });

  it("focuses the opened value once, and shows one behind Show all", () => {
    const { store, view, dialog } = open(singleDoc(), { initialKey: "color:#c81e28" });
    expect(globalThis.document.activeElement?.getAttribute("data-design-value-key")).toBe("color:#c81e28");
    applyButton().focus();
    const added = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "CreateNode", page_id: parseId("page-1"), node: layer("blue-one", { paint: solid(BLUE) }) }],
    });
    expect(added.ok).toBe(true);
    view.rerender(dialog());
    expect(globalThis.document.activeElement).toBe(applyButton());
    // 250 values in one group: the last one is beyond the first 200 rows.
    const nodes: Node[] = [];
    const tokens: Document["tokens"] = [];
    for (let c = 0; c < 250; c += 1) {
      const color = { r: c % 256, g: Math.floor(c / 256) * 128 + 10, b: (c * 31) % 256, a: 255 };
      tokens.push({ id: parseId(`t-${c}`), name: `Color ${c}`, kind: { kind: "color" }, value: color, alias: null });
      nodes.push(layer(`layer-${c}`, { paint: solid(color) }));
    }
    const many: Document = { ...empty(), tokens, manifest: { ...empty().manifest, pages: [{ id: parseId("page-1"), name: "Main", nodes, ordered_root_ids: nodes.map((node) => node.id) }] } };
    const last = nodes[249]!.paint as { r: number; g: number; b: number };
    const key = `color:#${[last.r, last.g, last.b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
    view.unmount();
    open(many, { initialKey: key });
    expect(globalThis.document.querySelector(`[data-design-value-key="${key}"]`)).not.toBeNull();
  });

  it("puts the focus on the same button of the next row after accepting, of the row before for the last one, and on the heading of an emptied group", () => {
    const document = apply(singleDoc(), token("Blue", "color", BLUE), create(layer("blue-one", { paint: solid(BLUE) })),
      token("White", "color", WHITE), create(layer("white-one", { paint: solid(WHITE) })));
    const { view, dialog } = open(document);
    const rowOf = () => globalThis.document.activeElement?.closest("[data-design-value-key]")?.getAttribute("data-design-value-key");
    const keys = () => [...globalThis.document.querySelectorAll("[data-design-value-key]")].map((row) => row.getAttribute("data-design-value-key")!);
    // Click and refresh together, as the store subscription does in the app.
    const accept = (index: number) => act(() => { fireEvent.click(screen.getAllByRole("button", { name: "Zostaw tak" })[index]!); view.rerender(dialog()); });
    const [first, second, third] = keys();
    accept(1);
    expect(rowOf()).toBe(third);
    expect(globalThis.document.activeElement?.textContent).toBe("Zostaw tak");
    accept(1);
    expect(second).toBeTruthy();
    expect(rowOf()).toBe(first);
    expect(globalThis.document.activeElement?.textContent).toBe("Zostaw tak");
    accept(0);
    expect(globalThis.document.activeElement?.tagName).toBe("H3");
    expect(globalThis.document.activeElement?.textContent).toBe("Kolory (0)");
  });

  it("offers no token for a text with an automatic line height, and says why", () => {
    const document = apply(empty(),
      { kind: "CreateToken" as const, token: { id: parseId("Body"), name: "Body", kind: { kind: "typography" as const }, value: { font_family: "Inter", font_size: 16, line_height: 24, font_weight: 400 }, alias: null } },
      create(layer("words", { kind: "text", paint: solid(RED), text: { characters: "Words", font_size: 16, font_id: "inter-regular-4.0" } } as never)));
    open(document);
    expect(screen.queryByRole("checkbox", { name: "Utwórz token" })).toBeNull();
    expect(screen.getByText("Token potrzebuje ustalonej wysokości wiersza. Najpierw ustaw ją w tych tekstach albo zostaw wartość bez zmian.")).toBeTruthy();
    expect(applyButton().disabled).toBe(true);
  });

  it("counts for the button only the places the chosen token reaches", () => {
    const document = apply(empty(),
      { kind: "CreateToken" as const, token: { id: parseId("Border"), name: "Border", kind: { kind: "color" as const }, value: RED, alias: null, scopes: ["stroke" as const] } },
      token("Primary", "color", RED),
      create(layer("one", { paint: solid(RED) })), create(layer("two", { paint: solid(RED) })));
    open(document);
    const select = screen.getByRole("combobox");
    fireEvent.change(select, { target: { value: "Border" } });
    expect(applyButton().textContent).toBe("Połącz 0 miejsc");
    expect(applyButton().disabled).toBe(true);
    fireEvent.change(select, { target: { value: "Primary" } });
    expect(applyButton().textContent).toBe("Połącz 2 miejsca");
  });

  it("shows a command that failed beside the buttons, in the words of the app", () => {
    const store = new DocumentStore({ document: singleDoc() });
    render(<DesignSystemDialog open document={store.getDocument()} onClose={() => {}}
      onCommand={() => ({ ok: false, error: { code: "VALIDATION", message: "raw core words" } }) as never} />);
    fireEvent.click(applyButton());
    const alert = screen.getByRole("alert");
    expect(alert.closest(".lh-editor-dialog-actions")).not.toBeNull();
    expect(alert.textContent).not.toContain("raw core words");
    expect(alert.textContent).not.toBe("");
  });

  it("after a part was linked, scrolls to the refused row, unticks it and counts only the rest", () => {
    const scrolled: Array<string | null> = [];
    HTMLElement.prototype.scrollIntoView = function scrollIntoView(this: HTMLElement) { scrolled.push(this.getAttribute("data-design-value-key")); };
    const document = apply(singleDoc(), token("Blue", "color", BLUE), create(layer("blue-one", { paint: solid(BLUE) })));
    const real = vi.mocked(planLinkValues).getMockImplementation()!;
    vi.mocked(planLinkValues).mockImplementationOnce((from, picks, options) => ({
      ...real(from, picks.filter((pick) => pick.key !== "color:#0a3cdc"), options),
      refused: [{ key: "color:#0a3cdc", reason: "no_value" }],
    }));
    const { view, dialog } = open(document);
    expect(applyButton().textContent).toBe("Połącz 3 miejsca");
    act(() => { fireEvent.click(applyButton()); view.rerender(dialog()); });
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Żaden token nie może zapisać tej wartości.");
    expect(alert.closest(".lh-editor-dialog-actions")).not.toBeNull();
    expect(scrolled).toContain("color:#0a3cdc");
    expect((screen.getByRole("checkbox", { name: "Połącz z Blue" }) as HTMLInputElement).checked).toBe(false);
    expect(applyButton().textContent).toBe("Połącz 0 miejsc");
    delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it("forgets ticks, typed names and errors when it closes", () => {
    const store = new DocumentStore({ document: createDoc() });
    const dialog = (open: boolean) => (
      <DesignSystemDialog open={open} document={store.getDocument()} onClose={() => {}}
        onCommand={() => ({ ok: false, error: { code: "VALIDATION", message: "no" } }) as never} />
    );
    const view = render(dialog(true));
    fireEvent.click(screen.getByRole("checkbox", { name: "Utwórz token" }));
    fireEvent.change(screen.getByLabelText("Nazwa tokenu"), { target: { value: "Typed" } });
    fireEvent.click(applyButton());
    expect(screen.getByRole("alert")).toBeTruthy();
    view.rerender(dialog(false));
    view.rerender(dialog(true));
    expect(screen.queryByRole("alert")).toBeNull();
    const box = screen.getByRole("checkbox", { name: "Utwórz token" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect((screen.getByLabelText("Nazwa tokenu") as HTMLInputElement).value).not.toBe("Typed");
  });

  it("leaves one value as it is for a double click", () => {
    const { store, view, dialog } = open(apply(singleDoc(), token("Blue", "color", BLUE), create(layer("blue-one", { paint: solid(BLUE) }))));
    const press = (detail: number) => act(() => { fireEvent.click(screen.getAllByRole("button", { name: "Zostaw tak" })[0]!, { detail }); view.rerender(dialog()); });
    press(1);
    press(2);
    expect(store.getDocument().quality_reviews).toHaveLength(1);
  });

  it.each([
    ["pl", "Utwórz token", "Nazwa tokenu", ["Kolor C81E28", "Tekst Inter 18", "Odstęp 12", "Róg 6"]],
    ["en", "Make a token", "Token name", ["Color C81E28", "Text Inter 18", "Space 12", "Corner 6"]],
  ] as const)("proposes token names in the language of the app (%s)", (locale, make, field, names) => {
    setLocale(locale);
    const document = apply(empty(), token("Other", "color", WHITE), token("Gap", "spacing", 4),
      { kind: "CreateToken" as const, token: { id: parseId("Round"), name: "Round", kind: { kind: "radius" as const }, value: 2, alias: null } },
      { kind: "CreateToken" as const, token: { id: parseId("Body"), name: "Body", kind: { kind: "typography" as const }, value: { font_family: "Inter", font_size: 12, line_height: 16, font_weight: 400 }, alias: null } },
      create(layer("words", { kind: "text", paint: solid(RED), text: { characters: "Words", font_size: 18, line_height: 24, font_id: "inter-regular-4.0" } } as never)),
      create(layer("box", { layout: { kind: "row", gap: 12, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" }, surface: { corners: { radii: [6, 6, 6, 6], smooth: 0, proportion_lock: false } } } as never)));
    open(document);
    for (const box of screen.getAllByRole("checkbox", { name: make })) fireEvent.click(box);
    expect(screen.getAllByLabelText(field).map((input) => (input as HTMLInputElement).value).sort()).toEqual([...names].sort());
  });

  it("says the real reason when a place cannot be linked", () => {
    const locked = apply(empty(), token("Primary", "color", RED), create(layer("held", { paint: solid(RED), locked: true })));
    const first = open(locked);
    const firstRow = globalThis.document.querySelector<HTMLElement>('[data-design-value-key="color:#c81e28"]')!;
    expect(firstRow.querySelector(":scope > p")?.textContent).toBe("zablokowane");
    expect(screen.queryByText("Żaden token nie może sięgać tych miejsc.")).toBeNull();
    first.view.unmount();
    const stroke = { id: "k1", visible: true, thickness: 2, align: "center" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: RED };
    const mixed = apply(empty(), token("Primary", "color", RED),
      create(layer("held", { paint: solid(RED), locked: true })),
      create(layer("bordered", { surface: { strokes: [stroke] } } as never)));
    open(mixed);
    const row = globalThis.document.querySelector<HTMLElement>('[data-design-value-key="color:#c81e28"]')!;
    expect(row.querySelector(":scope > p")?.textContent).toBe("Te miejsca nie mogą zostać połączone:");
    const reasons = row.querySelectorAll(":scope > ul li");
    expect(reasons).toHaveLength(2);
    expect(reasons[0]?.textContent).toBe("zablokowane");
    expect(reasons[1]?.textContent).toBe("żaden token nie sięga tego miejsca");
  });

  it("keeps values that only stand where no variable reaches in a closed list", () => {
    const { view } = open(borderDoc());
    expect(screen.getByText("Wszystko, co może, bierze wartości z tokenów.")).toBeTruthy();
    const summary = screen.getByText("Nie mogą brać wartości z tokenu (1)");
    expect((summary.closest("details") as HTMLDetailsElement).open).toBe(false);
    view.unmount();
  });

  it("shows the variable name field only when making a variable, and the accept button on the first line", () => {
    const created = open(createDoc());
    expect(screen.queryByLabelText("Nazwa tokenu")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Utwórz token" }));
    expect((screen.getByLabelText("Nazwa tokenu") as HTMLInputElement).className).toContain("lh-inspector-input");
    created.view.unmount();
    const first = open(singleDoc());
    const accept = screen.getByRole("button", { name: "Zostaw tak" });
    expect(accept.parentElement?.className).toContain("lh-design-system-head");
    first.view.unmount();
  });

  it("does not show a zero in the places that stay, and counts the done message by number", () => {
    const { said } = open(differsDoc());
    fireEvent.click(screen.getByRole("checkbox", { name: "Połącz z Primary" }));
    expect(screen.queryByText(/0 miejsc zostaje bez zmian/)).toBeNull();
    fireEvent.click(applyButton());
    expect(said.mock.calls[0]![0]).toContain("Połączono 2 miejsca");
  });

  it("lists two places of one layer and one property without losing one", () => {
    const run = (start: number, end: number) => ({ start, end, color: RED });
    const document = apply(empty(), token("Primary", "color", RED),
      create(layer("words", { kind: "text", paint: solid(RED), text: { characters: "Words words", font_size: 16, font_id: "inter-regular-4.0", runs: [run(0, 5), run(6, 11)] } } as never)));
    open(document);
    fireEvent.click(screen.getByText("Pokaż miejsca"));
    expect(screen.getAllByText("Main / words")).toHaveLength(3);
  });

  it("speaks English when the language is English", () => {
    setLocale("en");
    open(singleDoc());
    expect(screen.getByRole("dialog", { name: "Check against the design system" })).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "Link to Primary" }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("3 places")).toBeTruthy();
    expect(applyButton().textContent).toBe("Link 2 places");
  });
});
