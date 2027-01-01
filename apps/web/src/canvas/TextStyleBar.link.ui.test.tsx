// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseId, type Document } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { TextStyleBar } from "./TextStyleBar.tsx";

beforeEach(() => setLocale("en"));
afterEach(cleanup);

const document = {
  manifest: {
    format_version: 1, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
    created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
    pages: [
      { id: parseId("p1"), name: "Home", nodes: [], ordered_root_ids: [] },
      { id: parseId("p2"), name: "Pricing", nodes: [], ordered_root_ids: [] },
    ],
    active_branch: null, revision: 1,
  },
  tokens: [], components: [],
} as unknown as Document;

const view = (onFormat = vi.fn()) => render(
  <TextStyleBar
    draft={{ characters: "Hello brave world", runs: [] }}
    selection={{ start: 0, end: 5 }}
    faces={{ text: { font_id: "inter-regular-4.0" }, typography: null }}
    fontSize={20}
    colour="#000000"
    onFormat={onFormat}
    onList={vi.fn()}
    refusal={null}
    onRefuse={vi.fn()}
    onDone={vi.fn()}
    document={document}
  />,
);

describe("the link of the chosen part of a text", () => {
  it("uses the link field: a bare address is normalised and committed", () => {
    const onFormat = vi.fn();
    view(onFormat);
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    const field = screen.getByLabelText("Address");
    fireEvent.change(field, { target: { value: "example.com" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onFormat).toHaveBeenCalledWith({ link: "https://example.com", link_new_tab: null }, undefined);
  });

  it("chooses a page from the link field, not only an address", () => {
    const onFormat = vi.fn();
    view(onFormat);
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    fireEvent.click(screen.getByRole("button", { name: "Page" }));
    fireEvent.click(screen.getByRole("option", { name: /Pricing/ }));
    expect(onFormat).toHaveBeenCalledWith({ link: "page:p2", link_new_tab: null }, undefined);
  });
});
