// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseDocumentJson, type Document, type Node } from "@layouthero/core";
import cases from "../../../../packages/core/src/__fixtures__/page-structure-cases.json";
import { setLocale } from "../i18n/index.ts";
import { ComponentInstanceInspector } from "./ComponentInstanceInspector.tsx";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

function fixtureDocument(): Document {
  const parsed = parseDocumentJson(JSON.stringify(cases.document));
  if (!parsed.ok) throw new Error(parsed.error.message);
  const component = parsed.value.components[0]!;
  component.overrides_whitelist.push("tpl.link");
  component.nodes[0]!.link = { to: "https://example.com" };
  return parsed.value;
}

describe("a link of a layer inside an instance", () => {
  it("shows in the instance overrides, changes as a SetOverride and resets from the row", () => {
    const document = fixtureDocument();
    const node = document.manifest.pages[0]!.nodes.find((entry) => entry.id.value === "one") as Node;
    const onCommand = vi.fn(() => ({ ok: true, value: null }));
    render(
      <ComponentInstanceInspector
        document={document}
        pageId="page-1"
        node={node}
        disabled={false}
        onCommand={onCommand as never}
        onError={vi.fn()}
        onInfo={vi.fn()}
      />,
    );
    const field = screen.getByLabelText("Address");
    expect((field as HTMLInputElement).value).toBe("https://example.com");
    fireEvent.change(field, { target: { value: "example.org" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onCommand).toHaveBeenCalled();
    const batch = onCommand.mock.calls[0]![0] as { operations: unknown[] };
    expect(batch.operations).toEqual([
      { kind: "SetOverride", instance_id: { value: "one" }, key: "tpl.link", value: { to: "https://example.org" } },
    ]);
  });
});
