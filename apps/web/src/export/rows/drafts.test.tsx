// V5-F14: a field of the export rows shows a new value in the same drawing that brings it, after an undo or another
// person's change. A draft that an effect sets is one drawing late, and can take away letters just typed.
import * as React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { parseId, type ExportPreset } from "@layouthero/core";
import { ExportPresets } from "./ExportPresets.tsx";
import { ExportRows } from "./ExportRows.tsx";

/** The values of the fields at each drawing of the tree. */
function drawn(read: () => string[]) {
  const seen: string[][] = [];
  const Probe = ({ children }: { children: React.ReactNode }) => (
    <React.Profiler id="probe" onRender={(_, phase) => phase !== "mount" && seen.push(read())}>
      {children}
    </React.Profiler>
  );
  return { Probe, seen };
}
const values = (selector: string) => () => [...document.querySelectorAll<HTMLInputElement>(selector)].map((input) => input.value);

describe("fields of the export rows", () => {
  it("show a new suffix and prefix at once", () => {
    const { Probe, seen } = drawn(values(".lh-export-row-text input[type=text]"));
    const view = (suffix: string) => (
      <Probe>
        <ExportRows rows={[{ suffix, prefix: suffix }]} disabled={false} busy={null} onChange={() => {}} onExport={() => {}} />
      </Probe>
    );
    const { rerender } = render(view("-a"));
    rerender(view("-b"));
    expect(seen[0]).toEqual(["-b", "-b"]);
  });

  it("show a new name of a preset at once, and keep what is being typed while nothing changed", () => {
    const { Probe, seen } = drawn(values(".lh-export-preset-manage input"));
    const view = (name: string) => {
      const presets: ExportPreset[] = [{ id: parseId("p"), name, rows: [{}] }];
      return (
        <Probe>
          <ExportPresets presets={presets} rows={[]} replaces={0} disabled={false} onApply={() => {}} onChange={() => {}} />
        </Probe>
      );
    };
    const { rerender } = render(view("Web"));
    fireEvent.change(screen.getByRole("textbox", { hidden: true }), { target: { value: "Webb" } });
    rerender(view("Web"));
    expect(seen.at(-1)).toEqual(["Webb"]);
    seen.length = 0;
    rerender(view("Print"));
    expect(seen[0]).toEqual(["Print"]);
  });
});
