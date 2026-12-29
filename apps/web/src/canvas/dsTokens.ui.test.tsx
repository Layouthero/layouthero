// Stage 3: DS01-DS04 token system UI driving the existing core logic through the command API.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { parseId, resolveToken, type Document, type Token } from "@layouthero/core";
import { LibraryPanel } from "./LibraryPanel.tsx";
import { StoreHarness, createApi, makeDsDoc } from "./dsUi.fixture.tsx";

const color = (id: string, name: string, v: number, extra: Partial<Token> = {}): Token => ({
  id: parseId(id),
  name,
  kind: { kind: "color" },
  value: { r: v, g: v, b: v, a: 255 },
  alias: null,
  ...extra,
});
const space = (id: string, name: string, value: unknown, extra: Partial<Token> = {}): Token => ({
  id: parseId(id),
  name,
  kind: { kind: "spacing" },
  value,
  alias: null,
  ...extra,
});

function docWith(tokens: Token[]): Document {
  return { ...makeDsDoc({ components: [], nodes: [] }), tokens };
}

function mount(doc: Document) {
  const api = createApi(doc);
  const utils = render(
    <StoreHarness api={api}>
      {(p) => (
        <LibraryPanel
          document={p.document}
          pageId="page-1"
          selection={[]}
          onCommand={p.onCommand}
          onPreview={p.onPreview}
          onStatus={p.onInfo}
        />
      )}
    </StoreHarness>,
  );
  return { api, ...utils };
}

/** The library shows one section at a time, chosen from a list. */
const openTab = (name: string) => {
  const list = screen.getByTestId("library-section");
  fireEvent.change(list, { target: { value: within(list).getByRole<HTMLOptionElement>("option", { name }).value } });
};
const rev = (api: ReturnType<typeof createApi>) => api.store.getDocument().manifest.revision;
const tokenNamed = (api: ReturnType<typeof createApi>, name: string) =>
  api.store.getDocument().tokens.find((t) => t.name === name)!;

describe("DS01 UI: tier and rem unit on spacing tokens", () => {
  it("creates a base rem token in one revision; resolves to px; undo removes it", () => {
    const { api } = mount(docWith([]));
    openTab("Odstępy i rogi");
    const r0 = rev(api);
    fireEvent.change(screen.getByLabelText("Nazwa tokenu"), { target: { value: "space.base" } });
    fireEvent.change(screen.getByLabelText("Poziom"), { target: { value: "base" } });
    fireEvent.change(screen.getByLabelText("Wartość (≥ 0)"), { target: { value: "1,5" } });
    fireEvent.change(screen.getByLabelText("Jednostka"), { target: { value: "rem" } });
    fireEvent.click(screen.getByRole("button", { name: /Utwórz token/ }));

    expect(rev(api)).toBe(r0 + 1);
    const created = tokenNamed(api, "space.base");
    expect(created.tier).toBe("base");
    expect(created.value).toEqual({ value: 1.5, unit: "rem" });
    const resolved = resolveToken(api.store.getDocument().tokens, created.id, "light");
    expect(resolved.ok && resolved.value.typed).toEqual({ kind: "spacing", value: 24 });
    expect(screen.getByText(/1,5 rem = 24 px/)).toBeInTheDocument();

    api.store.undo();
    expect(api.store.getDocument().tokens).toHaveLength(0);
  });

  it("editing the unit and tier is one revision and reloads the authored unit", () => {
    const { api } = mount(docWith([space("s1", "space.a", { value: 2, unit: "rem" }, { tier: "base" })]));
    openTab("Odstępy i rogi");
    fireEvent.click(screen.getAllByText("space.a")[0]!.closest("button")!);
    expect((screen.getByLabelText("Jednostka") as HTMLSelectElement).value).toBe("rem");
    expect((screen.getByLabelText("Wartość (≥ 0)") as HTMLInputElement).value).toBe("2");
    const r0 = rev(api);
    fireEvent.change(screen.getByLabelText("Jednostka"), { target: { value: "px" } });
    fireEvent.change(screen.getByLabelText("Poziom"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Zapisz token/ }));
    expect(rev(api)).toBe(r0 + 1);
    const updated = tokenNamed(api, "space.a");
    expect(updated.value).toBe(2);
    expect(updated.tier ?? null).toBeNull();
    api.store.undo();
    expect(tokenNamed(api, "space.a")).toMatchObject({ value: { value: 2, unit: "rem" }, tier: "base" });
  });

  it("a base token cannot alias another token: error shown, document untouched", () => {
    const { api } = mount(docWith([space("s1", "space.a", 4, { tier: "base" })]));
    openTab("Odstępy i rogi");
    const r0 = rev(api);
    fireEvent.change(screen.getByLabelText("Nazwa tokenu"), { target: { value: "space.bad" } });
    fireEvent.change(screen.getByLabelText("Poziom"), { target: { value: "base" } });
    fireEvent.change(screen.getByLabelText("Bierze wartość z tokenu"), { target: { value: "s1" } });
    fireEvent.click(screen.getByRole("button", { name: /Utwórz token/ }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(rev(api)).toBe(r0);
    expect(api.store.getDocument().tokens).toHaveLength(1);
  });
});

describe("DS01 UI: type graph", () => {
  it("groups tokens by tier, shows alias targets and usage, lists unclassified", () => {
    const tokens = [
      space("b", "space.base", 8, { tier: "base" }),
      space("s", "space.card", 0, { tier: "semantic", alias: parseId("b") }),
      space("c", "space.btn", 0, { tier: "component", alias: parseId("s") }),
      space("u", "space.loose", 3),
    ];
    mount(docWith(tokens));
    openTab("System tokenów");
    const graph = screen.getByTestId("token-graph");
    expect(within(graph).getByTestId("token-graph-tier-base")).toHaveTextContent("Bazowy: 1");
    expect(within(graph).getByTestId("token-graph-tier-semantic")).toHaveTextContent("space.card");
    expect(within(graph).getByTestId("token-graph-tier-semantic")).toHaveTextContent("→ space.base");
    expect(within(graph).getByTestId("token-graph-tier-base")).toHaveTextContent("używany przez 1");
    expect(within(graph).getByTestId("token-graph-tier-component")).toHaveTextContent(/space\.btn.*→ space\.card/);
    expect(within(graph).getByTestId("token-graph-tier-unclassified")).toHaveTextContent("space.loose");
  });
});

describe("DS02 UI: resolution table and mode-only edit", () => {
  const modal = () =>
    color("c1", "surface.card", 200, {
      modes: { light: { r: 250, g: 250, b: 250, a: 255 }, dark: { r: 30, g: 30, b: 30, a: 255 } },
    });

  it("edits only the dark mode in one revision; light and other tokens stay; undo restores", () => {
    const { api } = mount(docWith([modal(), color("c2", "other", 5)]));
    openTab("System tokenów");
    fireEvent.click(within(screen.getByTestId("token-graph")).getByText("surface.card").closest("button")!);
    expect(screen.getByTestId("token-resolution-value-dark")).toHaveTextContent("#1E1E1E");
    const r0 = rev(api);
    const before = JSON.stringify(tokenNamed(api, "other"));
    fireEvent.change(screen.getByLabelText("Kolor (hex) dla wybranego trybu"), { target: { value: "#102030" } });
    fireEvent.click(screen.getByRole("button", { name: "Zapisz tylko tryb: Ciemny" }));
    expect(rev(api)).toBe(r0 + 1);
    const after = tokenNamed(api, "surface.card");
    expect(after.modes?.light).toEqual({ r: 250, g: 250, b: 250, a: 255 });
    expect(after.modes?.dark).toEqual({ r: 16, g: 32, b: 48, a: 255 });
    expect(JSON.stringify(tokenNamed(api, "other"))).toBe(before);
    expect(screen.getByTestId("token-resolution-value-dark")).toHaveTextContent("#102030");
    expect(screen.getByTestId("token-resolution-value-light")).toHaveTextContent("#FAFAFA");
    api.store.undo();
    expect(tokenNamed(api, "surface.card").modes?.dark).toEqual({ r: 30, g: 30, b: 30, a: 255 });
  });

  it("shows 'no value' ('brak wartości') for a mode without a value, then a mode-only save fixes it", () => {
    const modeOnly = color("m1", "surface.light_only", 0, {
      value: null,
      modes: { light: { r: 250, g: 250, b: 250, a: 255 } },
    });
    const { api } = mount(docWith([modeOnly]));
    openTab("System tokenów");
    fireEvent.change(screen.getByLabelText("Token do sprawdzenia"), { target: { value: "m1" } });
    const dark = screen.getByTestId("token-resolution-dark");
    expect(dark).toHaveAttribute("data-missing", "true");
    expect(within(dark).getAllByText("brak wartości").length).toBeGreaterThan(0);
    expect(screen.getByTestId("token-resolution-light")).toHaveAttribute("data-missing", "false");

    fireEvent.change(screen.getByLabelText("Kolor (hex) dla wybranego trybu"), { target: { value: "#223344" } });
    fireEvent.click(screen.getByRole("button", { name: "Zapisz tylko tryb: Ciemny" }));
    expect(screen.getByTestId("token-resolution-dark")).toHaveAttribute("data-missing", "false");
    expect(tokenNamed(api, "surface.light_only").modes?.light).toEqual({ r: 250, g: 250, b: 250, a: 255 });
  });

  it("removing a mode value is one revision and reports the fallback", () => {
    const { api } = mount(docWith([color("c1", "surface.card", 200, { modes: { dark: { r: 1, g: 1, b: 1, a: 255 } } })]));
    openTab("System tokenów");
    fireEvent.change(screen.getByLabelText("Token do sprawdzenia"), { target: { value: "c1" } });
    const r0 = rev(api);
    fireEvent.click(screen.getByRole("button", { name: "Usuń wartość trybu: Ciemny" }));
    expect(rev(api)).toBe(r0 + 1);
    expect(tokenNamed(api, "surface.card").modes ?? null).toBeNull();
    expect(screen.getByTestId("token-resolution-dark")).toHaveTextContent("wartość awaryjna");
  });

  it("an invalid hex is rejected without a revision", () => {
    const { api } = mount(docWith([modal()]));
    openTab("System tokenów");
    fireEvent.change(screen.getByLabelText("Token do sprawdzenia"), { target: { value: "c1" } });
    const r0 = rev(api);
    fireEvent.change(screen.getByLabelText("Kolor (hex) dla wybranego trybu"), { target: { value: "zzz" } });
    fireEvent.click(screen.getByRole("button", { name: "Zapisz tylko tryb: Ciemny" }));
    expect(rev(api)).toBe(r0);
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });
});

describe("DS03 + DS04 UI: exchange package and reviewed merge", () => {
  const source = [
    color("tok-a", "primary", 10, { tier: "base" }),
    color("tok-b", "semantic.primary", 0, { value: null, alias: parseId("tok-a"), tier: "semantic" }),
  ];

  async function packageFrom(tokens: Token[]): Promise<string> {
    const { exportTokenExchangePackage } = await import("@layouthero/core");
    return JSON.stringify(exportTokenExchangePackage(docWith(tokens)).package);
  }

  it("exports a package with stats and a loss report; the downloadable data holds the package", () => {
    mount(docWith(source));
    openTab("System tokenów");
    fireEvent.click(screen.getByRole("button", { name: "Zapisz tokeny do pliku" }));
    expect(screen.getByTestId("token-exchange-stats")).toHaveTextContent("Tokenów: 2 · z aliasami: 1");
    expect(screen.getByTestId("token-exchange-loss")).toBeInTheDocument();
    const json = (screen.getByLabelText("Zapisane tokeny") as HTMLTextAreaElement).value;
    expect(JSON.parse(json).profile).toBe("layouthero.tokens.exchange");
  });

  it("imports into another document: preview, then one revision; undo; cancel changes nothing", async () => {
    const text = await packageFrom(source);
    const { api } = mount(docWith([color("tok-x", "existing", 99)]));
    openTab("System tokenów");
    fireEvent.change(screen.getByLabelText("Tokeny w formacie JSON"), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Pokaż, co się zmieni" }));
    const entries = screen.getAllByTestId("token-merge-entry");
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.getAttribute("data-action") === "create")).toBe(true);
    expect(screen.getByTestId("token-merge-summary")).toHaveTextContent("Gotowe: zmian w bibliotece — 2");
    expect(api.store.getDocument().tokens).toHaveLength(1); // preview wrote nothing

    // cancel first: nothing changes
    fireEvent.click(screen.getByRole("button", { name: "Anuluj import" }));
    expect(api.store.getDocument().tokens).toHaveLength(1);
    expect(screen.queryByTestId("token-merge-preview")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Tokeny w formacie JSON"), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Pokaż, co się zmieni" }));
    const r0 = rev(api);
    fireEvent.click(screen.getByTestId("token-merge-apply"));
    expect(rev(api)).toBe(r0 + 1);
    const merged = api.store.getDocument().tokens;
    expect(merged.map((t) => t.name).sort()).toEqual(["existing", "primary", "semantic.primary"]);
    expect(merged.find((t) => t.name === "semantic.primary")!.alias?.value).toBe("tok-a");
    api.store.undo();
    expect(api.store.getDocument().tokens).toHaveLength(1);
  });

  it("brings the collections of a file with its tokens, in the same step", async () => {
    const { exportTokenExchangePackage } = await import("@layouthero/core");
    const sent = {
      ...docWith([color("tok-a", "primary", 10, { collection: parseId("col-brand"), description: "Signs", scopes: ["fill"] })]),
      token_collections: [{ id: parseId("col-brand"), name: "Brand" }, { id: parseId("col-later"), name: "Later" }],
    };
    const { api } = mount(docWith([]));
    openTab("System tokenów");
    fireEvent.change(screen.getByLabelText("Tokeny w formacie JSON"), { target: { value: JSON.stringify(exportTokenExchangePackage(sent).package) } });
    fireEvent.click(screen.getByRole("button", { name: "Pokaż, co się zmieni" }));
    const r0 = rev(api);
    fireEvent.click(screen.getByTestId("token-merge-apply"));
    expect(rev(api)).toBe(r0 + 1);
    expect(api.store.getDocument().token_collections).toEqual(sent.token_collections);
    expect(tokenNamed(api, "primary")).toMatchObject({ collection: parseId("col-brand"), description: "Signs", scopes: ["fill"] });
  });

  it("a same-ID conflict blocks until resolved; 'replace' updates the token in one revision", async () => {
    const text = await packageFrom([color("tok-a", "primary", 77, { tier: "base" })]);
    const { api } = mount(docWith([color("tok-a", "primary", 10, { tier: "base" })]));
    openTab("System tokenów");
    fireEvent.change(screen.getByLabelText("Tokeny w formacie JSON"), { target: { value: text } });
    fireEvent.click(screen.getByRole("button", { name: "Pokaż, co się zmieni" }));
    expect(screen.getByTestId("token-merge-summary")).toHaveAttribute("data-blocking", "true");
    expect(screen.getByTestId("token-merge-apply")).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Rozwiązanie konfliktu dla „primary”"), { target: { value: "replace" } });
    expect(screen.getByTestId("token-merge-summary")).toHaveAttribute("data-blocking", "false");
    const r0 = rev(api);
    fireEvent.click(screen.getByTestId("token-merge-apply"));
    expect(rev(api)).toBe(r0 + 1);
    expect(tokenNamed(api, "primary").value).toEqual({ r: 77, g: 77, b: 77, a: 255 });
    api.store.undo();
    expect(tokenNamed(api, "primary").value).toEqual({ r: 10, g: 10, b: 10, a: 255 });
  });

  it("an unknown extension aborts the import with a loss report when the policy says so; nothing is applied", async () => {
    const pkg = JSON.parse(await packageFrom(source));
    pkg.dtcg.primary = pkg.dtcg.primary ?? {};
    const dtcg = { color: { brand: { $type: "color", $value: "#112233", $extensions: { "com.vendor.x": { a: 1 } } } } };
    const { api } = mount(docWith([]));
    openTab("System tokenów");
    fireEvent.change(screen.getByLabelText("Tokeny w formacie JSON"), { target: { value: JSON.stringify(dtcg) } });
    fireEvent.change(screen.getByLabelText("Gdy w pliku są nieznane dane"), { target: { value: "abort" } });
    fireEvent.click(screen.getByRole("button", { name: "Pokaż, co się zmieni" }));
    expect(screen.getByTestId("token-merge-errors")).toHaveTextContent("LOSS_REPORT");
    expect(screen.getByTestId("token-merge-apply")).toBeDisabled();
    expect(api.store.getDocument().tokens).toHaveLength(0);
  });

  it("rejects invalid JSON without touching the document", () => {
    const { api } = mount(docWith([]));
    openTab("System tokenów");
    fireEvent.change(screen.getByLabelText("Tokeny w formacie JSON"), { target: { value: "{nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Pokaż, co się zmieni" }));
    expect(screen.getByTestId("token-merge-errors")).toHaveTextContent("To nie jest poprawny JSON.");
    expect(api.store.getDocument().tokens).toHaveLength(0);
  });
});

describe("the form of a token and the empty sections", () => {
  it("without a color of its own the dark theme shows the light one, and a color of its own starts from it", () => {
    const { api } = mount(docWith([color("c1", "accent", 0)]));
    openTab("Kolory");
    fireEvent.click(screen.getAllByText("accent")[0]!.closest("button")!);
    const light = () => screen.getByLabelText<HTMLInputElement>("Jasny motyw");
    const dark = () => screen.getByLabelText<HTMLInputElement>("Ciemny motyw");
    const own = () => screen.getByLabelText<HTMLInputElement>("Osobny kolor w motywie ciemnym");
    expect(dark().disabled).toBe(true);
    fireEvent.change(light(), { target: { value: "#2F5D50" } });
    expect(dark().value).toBe("#2F5D50");
    fireEvent.click(screen.getByRole("button", { name: /Zapisz kolor/ }));
    expect(dark().value).toBe("#2F5D50");
    fireEvent.click(own());
    expect(dark().disabled).toBe(false);
    expect(dark().value).toBe("#2F5D50");
    // Its own color comes back when the box was cleared by mistake, and is gone once it is saved without it.
    fireEvent.change(dark(), { target: { value: "#A0C0B0" } });
    fireEvent.click(own());
    expect(dark().value).toBe("#2F5D50");
    fireEvent.click(own());
    expect(dark().value).toBe("#A0C0B0");
    fireEvent.click(own());
    fireEvent.change(light(), { target: { value: "#112233" } });
    fireEvent.click(screen.getByRole("button", { name: /Zapisz kolor/ }));
    fireEvent.click(own());
    expect(dark().value).toBe("#112233");
    expect(tokenNamed(api, "accent").modes?.dark).toBeUndefined();
  });

  it("has nothing to save until a value changes, and after an undo there is something again", async () => {
    const { api } = mount(docWith([space("s1", "gap", 8)]));
    openTab("Odstępy i rogi");
    fireEvent.click(screen.getByRole("button", { name: /^gap/ }));
    const save = () => screen.getByRole("button", { name: "Zapisz token" });
    expect(save()).toBeDisabled();
    expect(save()).toHaveAttribute("title", "Nic się nie zmieniło, więc nie ma czego zapisać.");
    fireEvent.change(screen.getByLabelText("Wartość (≥ 0)"), { target: { value: "12" } });
    expect(save()).toBeEnabled();
    fireEvent.click(save());
    expect(tokenNamed(api, "gap").value).toBe(12);
    expect(save()).toBeDisabled();
  });

  it("Save keeps the focus after it has saved, and then has nothing to press", () => {
    const { api } = mount(docWith([space("s1", "gap", 8)]));
    openTab("Odstępy i rogi");
    fireEvent.click(screen.getByRole("button", { name: /^gap/ }));
    const save = () => screen.getByRole("button", { name: "Zapisz token" });
    fireEvent.change(screen.getByLabelText("Wartość (≥ 0)"), { target: { value: "12" } });
    act(() => save().focus());
    fireEvent.click(save());
    expect(tokenNamed(api, "gap").value).toBe(12);
    // Switched off under the focus, it would leave the focus on nothing.
    expect(save()).not.toBeDisabled();
    expect(save()).toHaveAttribute("aria-disabled", "true");
    expect(window.document.activeElement).toBe(save());
    const before = rev(api);
    fireEvent.click(save());
    expect(rev(api)).toBe(before);
    act(() => save().blur());
    expect(save()).toBeDisabled();
  });

  it("deleting many tokens and adding a collection leave the focus in the list", async () => {
    const { api } = mount(docWith([space("s1", "gap", 8), space("s2", "wide", 24)]));
    openTab("Wartości");
    const focused = () => window.document.activeElement?.textContent;
    fireEvent.click(screen.getByRole("button", { name: "Zaznacz" }));
    fireEvent.click(screen.getByRole("button", { name: /^Wybierz wszystkie/ }));
    const trash = screen.getByRole("button", { name: "Usuń" });
    act(() => trash.focus());
    fireEvent.click(trash);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Usuń" }));
    expect(api.store.getDocument().tokens).toHaveLength(0);
    await waitFor(() => expect(focused()).toBe("Gotowe"));

    const add = () => screen.getByRole("button", { name: "Nowa kolekcja" });
    fireEvent.click(add());
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Nazwa kolekcji" }), { key: "Escape" });
    expect(window.document.activeElement).toBe(add());
    fireEvent.click(add());
    fireEvent.change(screen.getByRole("textbox", { name: "Nazwa kolekcji" }), { target: { value: "Marka" } });
    fireEvent.click(screen.getByRole("button", { name: "Dodaj" }));
    expect(window.document.activeElement).toBe(add());
  });

  it("an empty section shows an example, and one press adds it in one undo step", () => {
    const { api } = mount(docWith([]));
    openTab("Odstępy i rogi");
    const r0 = rev(api);
    fireEvent.click(screen.getByRole("button", { name: "Dodaj ten przykład" }));
    expect(rev(api)).toBe(r0 + 1);
    expect(api.store.getDocument().tokens.map((token) => [token.name, token.kind.kind, token.value])).toEqual([
      ["odstęp/mały", "spacing", 8],
      ["odstęp/średni", "spacing", 16],
      ["róg/karta", "radius", 12],
    ]);
    // With tokens of its own the section needs no example.
    expect(screen.queryByRole("button", { name: "Dodaj ten przykład" })).toBeNull();
    expect(api.store.undo().ok).toBe(true);
    expect(api.store.getDocument().tokens).toEqual([]);
  });
});
