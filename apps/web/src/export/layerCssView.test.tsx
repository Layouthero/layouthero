// The Code tab starts with what is special about a layer; the whole exported rule is one press away, and what is shown is what is copied.
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { exportNodeCss } from "@layouthero/export";
import { makeInspectDocument } from "../test/exportDocFixture";
import { LayerCssView } from "./LayerCssView.tsx";
import { PREFERENCES_STORAGE_KEY, resetPreferencesCacheForTests, setCodeUnits } from "../preferences";

describe("CSS of a layer", () => {
  const document = makeInspectDocument();
  const rules = [...exportNodeCss(document, { width: 1440, includeTokens: true, includeComponents: true, prettyPrint: true, format: "html" }).values()];
  const names = new Map(document.tokens.map((token) => [token.id.value, token.name]));
  const shown = () => screen.getByTestId("inspect-css-code").textContent!;

  it("leaves out only ordinary and replaced values, gives the whole rule on request and copies what is shown", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    for (const rule of rules) {
      const view = render(<LayerCssView entry={rule} label="Layer" tokenNames={names} short />);
      const short = shown();
      const lines = short.split("\n");
      expect(lines[0]).toBe(`${rule.selector} {`);
      expect(lines.at(-1)).toBe("}");
      // Every shown line is a line of the rule, once per property, and with the value that wins.
      const properties = lines.slice(1, -1).map((line) => line.trim().split(":")[0]!);
      expect(new Set(properties).size).toBe(properties.length);
      for (const line of lines.slice(1, -1)) expect(rule.css.split("\n")).toContain(line);
      for (const property of properties) expect(short).toContain(`${property}: ${rule.declarations.filter((line) => line.property === property).at(-1)!.value};`);
      expect(short).not.toMatch(/100000px|box-sizing|min-width: 0px/);
      fireEvent.click(screen.getByTestId("inspect-css-copy"));
      await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(short));
      fireEvent.click(screen.getByTestId("inspect-css-whole"));
      expect(shown()).toBe(rule.css);
      fireEvent.click(screen.getByTestId("inspect-css-copy"));
      await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(rule.css));
      view.unmount();
    }
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("shows the code view choice, keeps var(), and copies what is shown", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
    setCodeUnits({ color: "rgb", unit: "rem", scale: 1 });
    const entry = {
      nodeId: "n1", selector: ".lh-n1",
      declarations: [
        { property: "width", value: "120px", source: "layer" as const },
        { property: "background", value: "#ff0080", source: "layer" as const },
        { property: "color", value: "var(--brand)", source: "token" as const },
      ],
      css: ".lh-n1 {\n  width: 120px;\n  background: #ff0080;\n  color: var(--brand);\n}",
      diagnostics: [],
    };
    render(<LayerCssView entry={entry} label="Layer" />);
    expect(shown()).toBe(".lh-n1 {\n  width: 7.5rem;\n  background: rgb(255, 0, 128);\n  color: var(--brand);\n}");
    expect(screen.getByTestId("inspect-css-showing").textContent).toContain("rem");
    fireEvent.click(screen.getByTestId("inspect-css-copy"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(shown()));
    Reflect.deleteProperty(navigator, "clipboard");
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
  });

  it("lists the layer's values in the chosen colours and units, and copies one", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
    setCodeUnits({ color: "swiftui", unit: "dp", scale: 2 });
    const entry = {
      nodeId: "n1", selector: ".lh-n1",
      declarations: [
        { property: "width", value: "120px", source: "layer" as const },
        { property: "font-size", value: "20px", source: "layer" as const },
        { property: "background", value: "var(--lh-token-x1)", source: "token" as const, tokenId: "x1" },
        { property: "width", value: "120px", source: "layer" as const },
        { property: "height", value: "auto", source: "layer" as const },
        { property: "margin", value: "0", source: "layer" as const },
      ],
      css: ".lh-n1 {\n  width: 120px;\n  font-size: 20px;\n  background: var(--lh-token-x1);\n  height: auto;\n  margin: 0;\n}",
      diagnostics: [],
    };
    render(<LayerCssView entry={entry} label="Layer" tokenNames={new Map([["x1", "accent/primary"]])} short controls />);
    expect(screen.getByTestId("inspect-css-color-select")).toHaveValue("swiftui");
    expect(screen.getByTestId("inspect-css-unit-select")).toHaveValue("dp");
    expect(screen.getByTestId("inspect-css-scale-select")).toHaveValue("2");
    const values = screen.getByTestId("inspect-css-values");
    expect(values.textContent).toContain("60dp");
    expect(values.textContent).toContain("10sp");
    expect(values.textContent).toContain("accent/primary");
    expect(values.textContent).not.toContain("auto");
    fireEvent.click(screen.getByTestId("inspect-css-value-copy-width"));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("60dp"));
    // Choosing px drops the scale, and the list follows.
    fireEvent.change(screen.getByTestId("inspect-css-unit-select"), { target: { value: "px" } });
    expect(screen.queryByTestId("inspect-css-scale-select")).toBeNull();
    expect(screen.getByTestId("inspect-css-value-width").textContent).toContain("120px");
    Reflect.deleteProperty(navigator, "clipboard");
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
  });

  it("names the tokens and colours the code without changing it", () => {
    const rule = { ...rules[0]!, declarations: [{ property: "background-color", value: "var(--lh-token-x1)", source: "token" as const, tokenId: "x1" }], css: "" };
    render(<LayerCssView entry={rule} label="Layer" tokenNames={new Map([["x1", "accent/primary"]])} short />);
    expect(screen.getByTestId("inspect-css-source").textContent).toBe("tokeny: accent/primary");
    expect(shown()).toBe(`${rule.selector} {\n  background-color: var(--lh-token-x1);\n}`);
    expect(screen.getByTestId("inspect-css-code").querySelectorAll("[data-color]").length).toBeGreaterThan(1);
    expect(screen.queryByTestId("inspect-css-whole")).toBeNull();
  });
});
