// V5-F05 (0.3.2): reading several token files as modes, and a Tokens Studio file, in the token panel.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { DocumentStore, parseId, type Document } from "@layouthero/core";
import { TokenSystemPanel } from "./TokenSystemPanel.tsx";
import type { TokenCommandResult } from "./tokenCommand.ts";

function base(): DocumentStore {
  return new DocumentStore({
    document: {
      manifest: {
        format_version: 1, document_id: parseId("doc"), project_id: parseId("project"), title: "Import",
        created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z", revision: 0, active_branch: null,
        pages: [{ id: parseId("page-1"), name: "Page", ordered_root_ids: [], nodes: [] }],
      },
      tokens: [],
      components: [],
    } as unknown as Document,
  });
}

function open(store: DocumentStore) {
  function Harness() {
    const [document, setDocument] = React.useState(() => store.getDocument());
    const run = (result: TokenCommandResult) => {
      if (!result.ok) return false;
      const applied = store.applyBatch(result.batch);
      if (applied.ok) setDocument(store.getDocument());
      return applied.ok;
    };
    return <TokenSystemPanel document={document} panelId="p" labelledById="l" run={run} report={() => {}} />;
  }
  return render(<Harness />);
}

/** jsdom's File has no `text()` in every version; the panel only asks for that and the name. */
const file = (name: string, content: unknown) => {
  const text = JSON.stringify(content);
  return Object.assign(new File([text], name, { type: "application/json" }), { text: async () => text });
};
const colour = (value: string) => ({ $type: "color", $value: value });

describe("token import in the panel", () => {
  it("reads several files as the modes of one collection", async () => {
    const store = base();
    const view = open(store);
    const input = view.container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [file("north.json", { brand: { ink: colour("#111111") } }), file("south.tokens.json", { brand: { ink: colour("#222222") } })] } });
    await waitFor(() => expect(view.getByRole("group", { name: "Jeden tryb na każdy plik" })).toBeInTheDocument());
    fireEvent.change(view.getByLabelText("Nazwa kolekcji"), { target: { value: "Brand" } });
    fireEvent.click(view.getByRole("button", { name: "Pokaż, co się zmieni" }));
    fireEvent.click(view.getByTestId("token-merge-apply"));
    const document = store.getDocument();
    expect(document.token_collections![0]).toMatchObject({ name: "Brand" });
    expect(document.token_collections![0]!.modes!.map((mode) => mode.name)).toEqual(["north", "south"]);
    expect(document.tokens).toHaveLength(1);
    expect(Object.keys(document.tokens[0]!.mode_values ?? {})).toHaveLength(1);
  });

  it("reads a Tokens Studio file with the set named as the dark theme", async () => {
    const store = base();
    const view = open(store);
    const studio = {
      light: { ink: { type: "color", value: "#111111" } },
      night: { ink: { type: "color", value: "#eeeeee" } },
      $metadata: { tokenSetOrder: ["light", "night"] },
    };
    fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [file("studio.json", studio)] } });
    await waitFor(() => expect(view.container.querySelector('[data-import-theme="dark"]')).not.toBeNull());
    fireEvent.change(view.container.querySelector('[data-import-theme="light"]')!, { target: { value: "light" } });
    fireEvent.change(view.container.querySelector('[data-import-theme="dark"]')!, { target: { value: "night" } });
    fireEvent.click(view.getByRole("button", { name: "Pokaż, co się zmieni" }));
    fireEvent.click(view.getByTestId("token-merge-apply"));
    const token = store.getDocument().tokens.find((item) => item.name === "ink")!;
    expect(token.modes?.dark).toEqual({ r: 238, g: 238, b: 238, a: 255 });
  });
});
