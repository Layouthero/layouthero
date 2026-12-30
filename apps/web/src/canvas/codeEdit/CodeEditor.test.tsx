// E075: the editor of a frame's code. The comparison itself is proved in codeEdit.test.ts; here what a person
// sees and presses: preview, findings, the list before applying, a clash, leaving, the Tab key.
import * as React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DocumentStore, type Document } from "@layouthero/core";
import { setLocale } from "../../i18n/index.ts";
import { CodeEditor, type CodeEditorProps } from "./CodeEditor.tsx";
import { cardDocument } from "./cases.fixture.ts";
import { keepDraft, keptFrame } from "./context.ts";

beforeEach(() => setLocale("en"));
afterEach(() => {
  cleanup();
  keepDraft(cardDocument().manifest.document_id.value, "card", null);
});

type Batch = Parameters<CodeEditorProps["onApply"]>[0];

function open(options: { full?: boolean } = {}) {
  const store = new DocumentStore({ document: cardDocument() });
  const seen: { previews: (Document | null)[]; batches: Batch[]; closed: number; change: (batch: Batch["operations"]) => void } = {
    previews: [],
    batches: [],
    closed: 0,
    change: () => {},
  };
  const Harness = () => {
    const [document, setDocument] = React.useState(() => store.getDocument());
    const apply = (batch: Batch) => {
      const result = store.applyBatch(batch);
      if (result.ok) setDocument(store.getDocument());
      return result;
    };
    seen.change = (operations) => expect(apply({ expected_revision: store.getDocument().manifest.revision, operations })).toMatchObject({ ok: true });
    return (
      <CodeEditor
        document={document}
        frameId="card"
        full={options.full ?? false}
        onPreview={(shown) => seen.previews.push(shown)}
        onApply={(batch) => {
          seen.batches.push(batch);
          return apply(batch);
        }}
        onClose={() => void (seen.closed += 1)}
      />
    );
  };
  render(<Harness />);
  const node = (id: string) => store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
  return { store, seen, node };
}

const field = (part: "HTML" | "CSS") => {
  fireEvent.click(screen.getByRole("tab", { name: part }));
  return screen.getByRole("textbox", { name: `${part} of “card”` }) as HTMLTextAreaElement;
};
const edit = (part: "HTML" | "CSS", from: string, to: string) => {
  const area = field(part);
  expect(area.value).toContain(from);
  fireEvent.change(area, { target: { value: area.value.replace(from, to) } });
};
const applyButton = () => screen.getByRole("button", { name: "Apply" });
const shownText = (document: Document | null | undefined, id: string) => document?.manifest.pages[0]!.nodes.find((item) => item.id.value === id)?.text?.characters;

describe("the code editor", () => {
  it("shows the code of the frame and offers nothing to apply while it is unchanged", async () => {
    const { seen } = open();
    expect(field("HTML").value).toContain("Hello world");
    expect(field("CSS").value).toContain("font-size: 24px");
    expect(applyButton()).toHaveProperty("disabled", true);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(seen.previews.filter(Boolean)).toEqual([]);
  });

  it("previews a change without storing it, and applies it as one batch", async () => {
    const { store, seen, node } = open();
    const before = store.getDocument();
    edit("HTML", "Hello world", "Good evening");
    await waitFor(() => expect(shownText(seen.previews.at(-1), "title")).toBe("Good evening"));
    expect(store.getDocument()).toEqual(before);
    expect(seen.batches).toEqual([]);
    // The preview is not a newer document than the stored one.
    expect(seen.previews.at(-1)!.manifest.revision).toBe(before.manifest.revision);
    fireEvent.click(applyButton());
    expect(seen.batches).toHaveLength(1);
    expect(node("title").text!.characters).toBe("Good evening");
    expect(screen.getByRole("status").textContent).toContain("Applied");
    expect(field("HTML").value).toContain("Good evening");
    expect(applyButton()).toHaveProperty("disabled", true);
    await waitFor(() => expect(seen.previews.at(-1)).toBeNull());
  });

  it("takes back what it said once the design moves on", async () => {
    const { seen } = open();
    edit("HTML", "Hello world", "Good evening");
    fireEvent.click(applyButton());
    expect(screen.getByRole("status").textContent).toContain("Applied");
    seen.change([{ kind: "UpdateNode", id: { value: "title" }, patch: { opacity: 0.5 } }]);
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(""));
  });

  it("leaves the keyboard in the editor after applying, also through the list shown before", async () => {
    open();
    edit("HTML", "Hello world", "Good evening");
    applyButton().focus();
    fireEvent.click(applyButton());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("tab", { name: "HTML" })));

    const area = field("HTML");
    fireEvent.change(area, { target: { value: area.value.split("\n").filter((text) => !text.includes("lh-id-chip")).join("\n") } });
    applyButton().focus();
    fireEvent.click(applyButton());
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Check before applying" })).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("tab", { name: "HTML" })));
  });

  it("says that the frame was deleted, and lets the text that was not applied be copied", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } });
    const { seen } = open();
    edit("CSS", "font-size: 24px;", "font-size: 30px;");
    edit("HTML", "Hello world", "Good evening");
    expect(screen.queryByRole("button", { name: "Copy your code" })).toBeNull();
    // The fixture holds a locked layer, which would keep the frame.
    seen.change([{ kind: "UpdateNode", id: { value: "seal" }, patch: { locked: false } }]);
    seen.change([{ kind: "DeleteNode", id: { value: "card" } }]);
    await screen.findByRole("heading", { name: "“card” was deleted" });
    expect(screen.getByRole("alert").textContent).toContain("copy it to keep it");
    expect(field("HTML").value).toContain("Good evening");
    expect(applyButton()).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByRole("button", { name: "Copy your code" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Copied"));
    expect(copied).toHaveLength(1);
    expect(copied[0]).toContain("Good evening");
    expect(copied[0]).toContain("font-size: 30px;");
  });

  it("keeps what was typed when the editor goes away with its page, and asks before a reload", () => {
    const asked = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const { store } = open();
    const page = store.getDocument().manifest.pages[0]!.id.value;
    expect(asked()).toBe(false);
    edit("HTML", "Hello world", "Good evening");
    expect(asked()).toBe(true);
    cleanup();
    expect(keptFrame(store.getDocument(), page)).toBe("card");
    expect(asked()).toBe(true);
    const again = open();
    expect(field("HTML").value).toContain("Good evening");
    fireEvent.click(applyButton());
    expect(again.node("title").text!.characters).toBe("Good evening");
    expect(keptFrame(store.getDocument(), page)).toBeNull();
    expect(asked()).toBe(false);
  });

  it("forgets what was typed once it is discarded", () => {
    const { store, seen } = open();
    edit("HTML", "Hello world", "Good evening");
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Discard" }));
    expect(seen.closed).toBe(1);
    cleanup();
    expect(keptFrame(store.getDocument(), store.getDocument().manifest.pages[0]!.id.value)).toBeNull();
    open();
    expect(field("HTML").value).toContain("Hello world");
  });

  it("names a line it does not read, goes there on a press, and applies the rest", async () => {
    const { node } = open();
    edit("CSS", "font-size: 24px;", "font-size: 30px;\n  float: left;");
    const line = field("CSS").value.split("\n").findIndex((text) => text.includes("float: left")) + 1;
    const finding = await screen.findByRole("button", { name: new RegExp(`CSS, line ${line}: .*float`) });
    fireEvent.click(screen.getByRole("tab", { name: "HTML" }));
    fireEvent.click(finding);
    await waitFor(() => {
      const area = screen.getByRole("textbox", { name: "CSS of “card”" }) as HTMLTextAreaElement;
      expect(document.activeElement).toBe(area);
      expect(area.value.slice(area.selectionStart, area.selectionEnd)).toBe("float: left;");
    });
    fireEvent.click(applyButton());
    expect(node("title").text!.font_size).toBe(30);
    expect(screen.getByTestId("code-left-out").textContent).toContain("float");
  });

  it("asks before a layer goes and names it", async () => {
    const { node } = open();
    const area = field("HTML");
    fireEvent.change(area, { target: { value: area.value.split("\n").filter((text) => !text.includes("lh-id-chip")).join("\n") } });
    fireEvent.click(applyButton());
    const dialog = await screen.findByRole("dialog", { name: "Check before applying" });
    expect(dialog.textContent).toContain("Layers removed");
    expect(within(dialog).getByRole("listitem").textContent).toBe("chip");
    expect(node("chip")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    expect(node("chip")).toBeUndefined();
  });

  it("asks before a value lets go of its variable", async () => {
    const { node } = open();
    const area = field("CSS");
    const rule = area.value.slice(area.value.indexOf(".lh-chip"));
    const colour = /background-color: ([^;]+);/.exec(rule)![1]!;
    fireEvent.change(area, { target: { value: area.value.replace(rule, rule.replace(colour, "#ff0000")) } });
    fireEvent.click(applyButton());
    const dialog = await screen.findByRole("dialog", { name: "Check before applying" });
    expect(dialog.textContent).toContain("lose their token");
    expect(dialog.textContent).toContain("Accent");
    expect(node("chip").token_bindings?.fill?.value).toBe("accent");
  });

  it("shows both values when the design changed the same one, and overwrites nothing without a choice", async () => {
    const { seen, node } = open();
    edit("HTML", "Hello world", "Mine");
    seen.change([{ kind: "UpdateNode", id: { value: "title" }, patch: { text: { ...cardDocument().manifest.pages[0]!.nodes[1]!.text!, characters: "Theirs" } } }]);
    const clash = await screen.findByRole("group", { name: /title/ });
    expect(clash.textContent).toContain("Yours: Mine");
    expect(clash.textContent).toContain("In the design: Theirs");
    expect(applyButton()).toHaveProperty("disabled", true);
    fireEvent.click(within(clash).getByRole("radio", { name: /In the design/ }));
    fireEvent.click(applyButton());
    expect(screen.getByRole("status").textContent).toContain("Nothing to apply");
    expect(node("title").text!.characters).toBe("Theirs");
    fireEvent.click(within(clash).getByRole("radio", { name: /Yours/ }));
    await waitFor(() => expect(applyButton()).toHaveProperty("disabled", false));
    fireEvent.click(applyButton());
    expect(node("title").text!.characters).toBe("Mine");
  });

  it("follows the design while nothing was typed", async () => {
    const { seen } = open();
    seen.change([{ kind: "UpdateNode", id: { value: "title" }, patch: { text: { ...cardDocument().manifest.pages[0]!.nodes[1]!.text!, characters: "Theirs" } } }]);
    await waitFor(() => expect(field("HTML").value).toContain("Theirs"));
  });

  it("leaves at once when nothing was changed, and asks when something was", async () => {
    const first = open();
    fireEvent.keyDown(field("HTML"), { key: "Escape" });
    expect(first.seen.closed).toBe(1);
    cleanup();
    const { seen } = open();
    edit("HTML", "Hello world", "Mine");
    fireEvent.keyDown(field("HTML"), { key: "Escape" });
    const dialog = screen.getByRole("dialog", { name: "Discard your changes to the code?" });
    expect(seen.closed).toBe(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect(field("HTML").value).toContain("Mine");
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Discard your changes to the code?" })).getByRole("button", { name: "Discard" }));
    expect(seen.closed).toBe(1);
  });

  it("still leaves with Escape after the design changed under the list shown before applying", async () => {
    const { seen } = open();
    const area = field("HTML");
    fireEvent.change(area, { target: { value: area.value.split("\n").filter((text) => !text.includes("lh-id-chip")).join("\n") } });
    fireEvent.click(applyButton());
    await screen.findByRole("dialog", { name: "Check before applying" });
    seen.change([{ kind: "UpdateNode", id: { value: "title" }, patch: { opacity: 0.5 } }]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Check before applying" })).toBeNull());
    fireEvent.keyDown(field("HTML"), { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Discard your changes to the code?" })).toBeTruthy();
  });

  it("moves on with Tab until Enter was pressed, then writes two spaces; Shift+Tab always leaves", () => {
    open();
    const area = field("HTML");
    area.focus();
    area.setSelectionRange(0, 0);
    expect(fireEvent.keyDown(area, { key: "Tab" })).toBe(true);
    const length = area.value.length;
    fireEvent.keyDown(area, { key: "Enter" });
    expect(fireEvent.keyDown(area, { key: "Tab" })).toBe(false);
    expect(area.value.length).toBe(length + 2);
    expect(area.value.startsWith("  ")).toBe(true);
    expect(fireEvent.keyDown(area, { key: "Tab", shiftKey: true })).toBe(true);
    fireEvent.blur(area);
    fireEvent.focus(area);
    expect(fireEvent.keyDown(area, { key: "Tab" })).toBe(true);
  });

  it("speaks Polish, with no code of the core", async () => {
    setLocale("pl");
    open();
    fireEvent.click(screen.getByRole("tab", { name: "CSS" }));
    const area = screen.getByRole("textbox", { name: "CSS ramki „card”" }) as HTMLTextAreaElement;
    fireEvent.change(area, { target: { value: area.value.replace("font-size: 24px;", "font-size: 30em;\n  float: left;") } });
    await screen.findByRole("button", { name: /wiersz \d+: .*float/ });
    expect(document.body.textContent).not.toMatch(/codeEdit\.|css_line|\bproperty\b|no_auto_layout/);
    expect(screen.getByRole("button", { name: "Zastosuj" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Odrzuć" })).toBeTruthy();
  });
});
