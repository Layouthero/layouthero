import { describe, expect, it } from "vitest";
import { exampleDocument } from "../kits/examples.ts";
import { buildExportBundle } from "./exportBundle.ts";

describe("what Deliver says of the files", () => {
  it("a ready example with layouts per width has them in the website for different widths, and says so as information", async () => {
    for (const id of ["example-landing", "example-dashboard"] as const) {
      const built = await buildExportBundle(exampleDocument(id, "en"), {});
      if (!built.ok) throw new Error(built.error);
      const rules = built.value.diagnostics.map((entry) => entry.ruleId);
      expect(rules).toContain("WIDTH_RANGES_IN_WEBSITE");
      expect(rules).not.toContain("WIDTH_OVERRIDES_ROOT_NOT_FILL");
      expect(built.value.files.some((file) => file.role === "web-fit")).toBe(true);
      expect(built.value.fitted.pages[0]!.html).toContain("@media (640px <= width < 1200px) {");
    }
  });

  it("the state is the worst remark of the list beside it", async () => {
    const built = await buildExportBundle(exampleDocument("example-landing", "en"), {});
    if (!built.ok) throw new Error(built.error);
    const { diagnostics, handoffStatus } = built.value;
    const has = (severity: string) => diagnostics.some((entry) => entry.severity === severity);
    expect(handoffStatus).toBe(has("error") ? "blocked" : has("warning") ? "partial" : "complete");
  });
});
