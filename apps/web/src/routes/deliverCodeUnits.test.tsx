// 0.5.2: the code view's colour and unit choices. They change what is shown
// and copied, the header says which is on, and a CSS file takes only what CSS
// knows. The download files are untouched (see deliverDownloadsUnits.test).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DeliverCodeInspector } from "./DeliverCodeInspector";
import { PREFERENCES_STORAGE_KEY, resetPreferencesCacheForTests, setCodeUnits } from "../preferences";
import type { ExportFileEntry } from "../export/exportBundle";

const files: ExportFileEntry[] = [
  {
    path: "page.html", kind: "html", mimeType: "text/html", size: 0, label: "page.html",
    text: '<div class="lh-node-1" style="width: 120px; color: #ff0080">120px</div>',
  },
  {
    path: "styles.css", kind: "css", mimeType: "text/css", size: 0, label: "styles.css",
    text: ".lh-node-1 {\n  width: 120px;\n  color: var(--brand);\n  background: #ff0080;\n}",
  },
  {
    path: "page.tsx", kind: "tsx", mimeType: "text/tsx", size: 0, label: "page.tsx",
    text: 'const x = React.createElement("div", { className: "lh-node-1", style: {width: "120px", backgroundColor: "#ff0080"} }, "Hello");',
  },
];

const shown = () =>
  Array.from(screen.getByTestId("code-viewer").querySelectorAll(".lh-code-text"))
    .map((row) => (row.textContent ?? "").replace(/\n$/, ""))
    .join("\n");

let copied: string[] = [];
function stubClipboard() {
  copied = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: (text: string) => { copied.push(text); return Promise.resolve(); } },
  });
}

beforeEach(() => {
  localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  resetPreferencesCacheForTests();
  stubClipboard();
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "clipboard");
  localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  resetPreferencesCacheForTests();
  vi.restoreAllMocks();
});

describe("colour and unit choices in the code view", () => {
  it("shows the generated text at the default choice and says nothing extra", () => {
    render(<DeliverCodeInspector files={files} layers={[]} />);
    expect(shown()).toContain("#ff0080");
    expect(shown()).toContain("width: 120px");
    expect(screen.queryByTestId("code-units-showing")).toBeNull();
  });

  it("changes what is shown and copied when the unit is rem", () => {
    render(<DeliverCodeInspector files={files} layers={[]} />);
    fireEvent.click(screen.getByTestId("code-tab-css"));
    fireEvent.change(screen.getByTestId("code-color-select"), { target: { value: "rgb" } });
    fireEvent.change(screen.getByTestId("code-unit-select"), { target: { value: "rem" } });
    expect(shown()).toContain("width: 7.5rem");
    expect(shown()).toContain("background: rgb(255, 0, 128)");
    expect(screen.getByTestId("code-units-showing").textContent).toContain("rem");
    fireEvent.click(screen.getByTestId("code-copy"));
    expect(copied).toEqual([files[1]!.text!.replace("width: 120px", "width: 7.5rem").replace("background: #ff0080", "background: rgb(255, 0, 128)")]);
  });

  it("shows the design scale only for pt and dp, and divides by it", () => {
    render(<DeliverCodeInspector files={files} layers={[]} />);
    fireEvent.click(screen.getByTestId("code-tab-css"));
    expect(screen.queryByTestId("code-scale-select")).toBeNull();
    fireEvent.change(screen.getByTestId("code-unit-select"), { target: { value: "dp" } });
    fireEvent.change(screen.getByTestId("code-scale-select"), { target: { value: "2" } });
    // A CSS file stays in px at 1x; the choice is still said.
    expect(shown()).toContain("width: 120px");
    expect(screen.getByTestId("code-units-showing").textContent).toContain("2×");
  });

  it("keeps a CSS file in HEX and px when the choice is Android and dp, and says so", () => {
    render(<DeliverCodeInspector files={files} layers={[]} />);
    fireEvent.click(screen.getByTestId("code-tab-css"));
    fireEvent.change(screen.getByTestId("code-color-select"), { target: { value: "android" } });
    fireEvent.change(screen.getByTestId("code-unit-select"), { target: { value: "dp" } });
    expect(shown()).toContain("width: 120px");
    expect(shown()).toContain("background: #ff0080");
    expect(shown()).toContain("color: var(--brand)");
    expect(screen.getByTestId("code-css-only").textContent).toBeTruthy();
    fireEvent.click(screen.getByTestId("code-copy"));
    expect(copied).toEqual([files[1]!.text]);
  });

  it("keeps the choice after a remount, from the stored preference", () => {
    setCodeUnits({ color: "flutter", unit: "pt", scale: 1 });
    const first = render(<DeliverCodeInspector files={files} layers={[]} />);
    expect(screen.getByTestId("code-color-select")).toHaveValue("flutter");
    expect(screen.getByTestId("code-unit-select")).toHaveValue("pt");
    first.unmount();
    render(<DeliverCodeInspector files={files} layers={[]} />);
    expect(screen.getByTestId("code-color-select")).toHaveValue("flutter");
    expect(shown()).toContain("width: 120px");
  });

  it("uses the stored choice for a React style object, not for the text", () => {
    setCodeUnits({ color: "rgb", unit: "rem", scale: 1 });
    render(<DeliverCodeInspector files={files} layers={[]} />);
    fireEvent.click(screen.getByTestId("code-tab-tsx"));
    expect(shown()).toContain('width: "7.5rem"');
    expect(shown()).toContain('backgroundColor: "rgb(255, 0, 128)"');
    expect(shown()).toContain('"Hello"');
  });

  it("keeps HTML and React in HEX and px for a SwiftUI and dp choice, and says so above both", () => {
    render(<DeliverCodeInspector files={files} layers={[]} />);
    fireEvent.change(screen.getByTestId("code-color-select"), { target: { value: "swiftui" } });
    fireEvent.change(screen.getByTestId("code-unit-select"), { target: { value: "dp" } });
    expect(shown()).toContain('style="width: 120px; color: #ff0080"');
    expect(shown()).not.toContain("Color(");
    expect(shown()).not.toContain("dp");
    expect(screen.getByTestId("code-css-only").textContent).toBe(
      "CSS zna tylko HEX, RGB, HSL i OKLCH oraz px albo rem, więc kod zostaje w tych zapisach.",
    );
    fireEvent.click(screen.getByTestId("code-tab-tsx"));
    expect(shown()).toContain('width: "120px"');
    expect(shown()).toContain('backgroundColor: "#ff0080"');
    expect(screen.getByTestId("code-css-only").textContent).toBe(
      "CSS zna tylko HEX, RGB, HSL i OKLCH oraz px albo rem, więc kod zostaje w tych zapisach.",
    );
    fireEvent.click(screen.getByTestId("code-copy"));
    expect(copied).toEqual(['const x = React.createElement("div", { className: "lh-node-1", style: {width: "120px",backgroundColor: "#ff0080"} }, "Hello");']);
  });
});
