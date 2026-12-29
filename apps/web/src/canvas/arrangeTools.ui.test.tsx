// V5-F08, 0.4.7: tidy up, spacing and "align to" in the inspector of several layers.
import * as React from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { parseId, type Node } from "@layouthero/core";
import { InspectorPanel } from "./InspectorPanel.tsx";
import type { ArrangeAction } from "./arrange.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { setLocale } from "../i18n/index.ts";

const rect = (id: string, x: number, y: number): Node =>
  boxNode(id, null, [], { kind: "rect", geometry: { x, y, width: 100, height: 60, rotation: 0 } });

let done: ArrangeAction[];
let chosen: string | null;

function open(nodes: Node[], selection = nodes.map((node) => node.id.value)) {
  const document = boxDocument(nodes);
  document.manifest.pages[0]!.ordered_root_ids = nodes.map((node) => parseId(node.id.value));
  function Harness() {
    const [to, setTo] = React.useState<string | null>(null);
    chosen = to;
    return (
      <InspectorPanel
        document={document}
        pageId={document.manifest.pages[0]!.id.value}
        selection={selection}
        onSelectionChange={() => {}}
        onCommand={() => ({ ok: false, error: new Error("unused") as never })}
        onArrange={(action) => (done.push(action), { ok: true, message: "done" })}
        alignTo={to}
        onAlignToChange={setTo}
      />
    );
  }
  return render(<Harness />);
}

const spacing = () => screen.queryByLabelText("Spacing") as HTMLInputElement | null;

beforeEach(() => {
  setLocale("en");
  done = [];
});

describe("the arrange tools of several layers", () => {
  it("show the common spacing of a row, set it, and pack", () => {
    open([rect("a", 0, 0), rect("b", 112, 0), rect("c", 224, 0)]);
    expect(spacing()!.value).toBe("12");
    fireEvent.change(spacing()!, { target: { value: "20" } });
    fireEvent.keyDown(spacing()!, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Pack" }));
    fireEvent.click(screen.getByRole("button", { name: "Tidy up" }));
    expect(done).toEqual([{ kind: "space", gap: 20 }, { kind: "space", gap: 0 }, { kind: "tidy" }]);
  });

  it("say that the gaps differ", () => {
    open([rect("a", 0, 0), rect("b", 0, 80), rect("c", 0, 200)]);
    expect(spacing()!.value).toBe("");
    expect(spacing()!.placeholder).toBe("Mixed");
  });

  it("have no spacing for layers in rows and columns, and still tidy them up", () => {
    open([rect("a", 0, 0), rect("b", 300, 0), rect("c", 0, 300)]);
    expect(spacing()).toBeNull();
    expect(screen.queryByRole("button", { name: "Pack" })).toBeNull();
    expect(screen.getByRole("button", { name: "Tidy up" })).toBeTruthy();
  });

  it("choose the layer to align to, or the selection again", () => {
    open([rect("a", 0, 0), rect("b", 300, 0)]);
    const list = screen.getByLabelText("Align to") as HTMLSelectElement;
    expect([...list.options].map((option) => option.textContent)).toEqual(["Selection", "a", "b"]);
    fireEvent.change(list, { target: { value: "b" } });
    expect(chosen).toBe("b");
    fireEvent.change(list, { target: { value: "" } });
    expect(chosen).toBeNull();
  });
});
