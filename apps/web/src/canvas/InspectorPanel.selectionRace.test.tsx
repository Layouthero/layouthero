import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as React from "react";
import { DocumentStore, fromJson } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";

const fixturePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json",
);

type Snapshot = { selection: string; domId: string | null; nameValue: string | null };

function setup() {
  const store = new DocumentStore({ document: fromJson(fs.readFileSync(fixturePath, "utf8")) });
  const pageId = store.getDocument().manifest.pages[0]!.id.value;
  const snapshots: Snapshot[] = [];
  let select: (id: string) => void = () => {};
  function Harness() {
    const [doc, setDoc] = React.useState(() => store.getDocument());
    const [sel, setSel] = React.useState("card");
    select = setSel;
    return (
      <React.Profiler
        id="inspector"
        onRender={() => {
          // Runs in the layout phase of every commit: records what the user could interact with at that moment.
          const root = document.querySelector(".lh-inspector");
          const input = document.querySelector<HTMLInputElement>(".lh-inspector input.lh-inspector-input");
          snapshots.push({
            selection: sel,
            domId: root?.getAttribute("data-selection-id") ?? null,
            nameValue: input?.value ?? null,
          });
        }}
      >
        <InspectorPanel
          document={doc}
          pageId={pageId}
          selection={[sel]}
          onCommand={(batch) => {
            const res = applyCanvasCommand(store, batch);
            if (res.ok) setDoc(store.getDocument());
            return res;
          }}
          onSelectionChange={() => {}}
        />
      </React.Profiler>
    );
  }
  render(<Harness />);
  const nameOf = (id: string) =>
    store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === id)!.name;
  return { store, snapshots, nameOf, select: (id: string) => act(() => select(id)) };
}

describe("Inspector selection race", () => {
  it("never shows or targets another layer in any committed render after selection changes", () => {
    const { snapshots, select, nameOf } = setup();
    const cardName = nameOf("card");
    const orbitName = nameOf("orbit");
    snapshots.length = 0;
    select("orbit");
    expect(snapshots.length).toBeGreaterThan(0);
    for (const snap of snapshots) {
      expect(snap.domId).toBe("orbit");
      expect(snap.nameValue).toBe(orbitName);
      expect(snap.nameValue).not.toBe(cardName);
    }
  });

  it("select A, start editing, select B, finish: each layer keeps only its own value", () => {
    const { select, nameOf } = setup();
    const cardName = nameOf("card");
    const orbitName = nameOf("orbit");
    const field = () => screen.getByLabelText("Nazwa", { selector: "input" }) as HTMLInputElement;

    fireEvent.change(field(), { target: { value: "Card edited" } });
    expect(nameOf("card")).toBe("Card edited");
    select("orbit");
    expect(field().value).toBe(orbitName);
    // The first interaction right after the switch must hit B with B's own baseline.
    fireEvent.change(field(), { target: { value: "Orbit edited" } });
    fireEvent.blur(field());
    expect(nameOf("orbit")).toBe("Orbit edited");
    expect(nameOf("card")).toBe("Card edited");

    select("card");
    expect(field().value).toBe("Card edited");
    fireEvent.blur(field());
    expect(nameOf("card")).toBe("Card edited");
    expect(nameOf("orbit")).toBe("Orbit edited");
    expect(cardName).not.toBe("Card edited");
  });

  it("an uncommitted draft for A is dropped on switch and never lands on B", () => {
    const { select, nameOf } = setup();
    const orbitName = nameOf("orbit");
    const cardName = nameOf("card");
    const field = () => screen.getByLabelText("Nazwa", { selector: "input" }) as HTMLInputElement;
    // IME-style pending edit: composition started, never committed.
    fireEvent.compositionStart(field());
    fireEvent.change(field(), { target: { value: "pending-for-card" } });
    select("orbit");
    fireEvent.blur(field());
    expect(field().value).toBe(orbitName);
    expect(nameOf("orbit")).toBe(orbitName);
    expect(nameOf("card")).toBe(cardName);
  });
});
