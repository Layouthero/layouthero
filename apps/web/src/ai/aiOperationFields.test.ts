// V5-F07: a proposal names the shape of a layer in the reader's words.
import { describe, expect, it } from "vitest";
import { translate, type MessageKey, type MessageParams } from "../i18n/index.ts";
import { fieldNames } from "./AiOperationText.tsx";

describe.each(["en", "pl"] as const)("field names of a proposal (%s)", (locale) => {
  const t = (key: MessageKey, params?: MessageParams) => translate(locale, key, params);
  it("has a name for shape", () => {
    expect(fieldNames(t, ["shape"])).toBe(t("ai.field.shape" as MessageKey));
    expect(fieldNames(t, ["shape"])).toBe(locale === "en" ? "shape" : "kształt");
  });
});
