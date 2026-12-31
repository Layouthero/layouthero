// @vitest-environment jsdom
// What a person reads before accepting a proposal that writes words for a screen reader (`export.reading.1`).
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Operation } from "@layouthero/core";
import { setLocale } from "../i18n/index.ts";
import { AiOperationText } from "./AiOperationText.tsx";

beforeAll(() => setLocale("en"));
afterEach(cleanup);

const detail = (operation: Operation): string | undefined => {
  const { container } = render(<AiOperationText operation={operation} names={new Map([["photo", "Photo"]])} />);
  const text = container.querySelector(".lh-op-detail")?.textContent ?? undefined;
  cleanup();
  return text;
};
const update = (patch: object): Operation => ({ kind: "UpdateNode", id: { value: "photo" }, patch }) as Operation;

describe("a proposal for a screen reader", () => {
  it("shows the words themselves", () => {
    expect(detail(update({ accessibility: { alt: "Anna at her desk" } }))).toBe("“Anna at her desk”");
    expect(detail(update({ accessibility: { label: "Close", selected: true } }))).toBe("“Close”");
    expect(detail(update({ accessibility: { decorative: true } }))).toBe("decorative");
    expect(detail(update({ accessibility: null }))).toBe("not set");
    expect(detail(update({ accessibility: { alt: "x".repeat(90) } }))).toBe(`“${"x".repeat(60)}…”`);
  });

  it("says when a language is taken away", () => {
    expect(detail({ kind: "SetLanguage", language: null })).toBe("not set");
    expect(detail({ kind: "SetLanguage", language: "pl" })).toBe("pl");
  });
});
