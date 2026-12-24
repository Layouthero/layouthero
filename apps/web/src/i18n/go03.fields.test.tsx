// GO03: every draft number field reads the chosen language's decimal mark; a number that reads two
// ways is explained in that language and nothing is taken from it.
import * as React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import { parseDash, formatDash } from "../canvas/surfaceEdit.ts";
import { en } from "./en.ts";
import { pl } from "./pl.ts";
import { resetLocaleCacheForTests, setLocale } from "./index.ts";

function Harness({ initial }: { initial: string }) {
  const [value, setValue] = React.useState(initial);
  return <LocaleNumberInput aria-label="n" value={value} onChange={setValue} />;
}

describe("GO03 locale number drafts", () => {
  beforeEach(() => {
    localStorage.clear();
    resetLocaleCacheForTests();
  });
  afterEach(cleanup);

  it("reads 12,5 in pl and 12.5 in en; the other mark needs a correction", () => {
    expect(numberDraft("12,5", "pl")).toBe(12.5);
    expect(numberDraft("12.5", "en")).toBe(12.5);
    expect(numberDraft("12.5", "pl")).toBeNaN();
    expect(numberDraft("12,5", "en")).toBeNaN();
  });

  it("explains an ambiguous number in the chosen language and follows a language switch", () => {
    render(<Harness initial="12.5" />);
    expect(screen.getByRole("alert").textContent).toBe(pl["number.ambiguous"]);
    expect(screen.getByRole("textbox").getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "12,5" } });
    expect(screen.queryByRole("alert")).toBeNull();
    act(() => setLocale("en"));
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("12.5");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "abc" } });
    expect(screen.getByRole("alert").textContent).toBe(en["number.invalid"]);
  });

  it("reads a dash pattern with the chosen decimal mark and rejects the ambiguous one", () => {
    expect(parseDash("4 2,5", "pl")).toEqual([4, 2.5]);
    expect(parseDash("4, 2.5", "en")).toEqual([4, 2.5]);
    expect(parseDash("4 2.5", "pl")).toBeNull();
    expect(formatDash([4, 2.5], "pl")).toBe("4 2,5");
  });
});
