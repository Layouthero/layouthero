// 0.3.6: the history word for a push uses the same Polish as the button.
import { describe, expect, it } from "vitest";
import { en, pl } from "./index.ts";

describe("history word for a push", () => {
  it("says Przekaż do komponentu in Polish", () => {
    expect(pl["history.op.PushOverrides"]).toBe("Przekaż do komponentu");
    expect(en["history.op.PushOverrides"]).toBe("Push to component");
  });
});
