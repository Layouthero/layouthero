import { describe, expect, it } from "vitest";
import { pl } from "./pl";

describe("Polish selection and text style wording", () => {
  it("uses the inspector term for padding", () => {
    expect(pl["selectionValues.kind.padding"]).toBe("Padding");
  });

  it("writes the unset text style value as one word", () => {
    expect(pl["reset.valueNone"]).toBe("nieustawiona");
  });
});
