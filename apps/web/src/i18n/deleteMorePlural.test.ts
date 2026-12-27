import { describe, expect, it } from "vitest";
import { translateCount } from "./index.ts";

// The "and N other places" line of the delete dialog, in Polish: the few form takes the
// nominative plural, many the genitive, other the genitive singular.
describe("delete.more in Polish", () => {
  it.each([
    [1, "i 1 inne miejsce"],
    [2, "i 2 inne miejsca"],
    [3, "i 3 inne miejsca"],
    [5, "i 5 innych miejsc"],
    [14, "i 14 innych miejsc"],
    [22, "i 22 inne miejsca"],
    [1.5, "i 1,5 innego miejsca"],
  ])("count %s reads “%s”", (count, expected) => {
    expect(translateCount("pl", "delete.more", count)).toBe(expected);
  });
});
