// K07 stage 4: retention picks the oldest checkpoints from their keys alone.
import { describe, expect, it } from "vitest";
import { oldestCheckpointKeys } from "./indexedDbRepository.ts";

describe("oldestCheckpointKeys", () => {
  it("orders by revision number, not by text, and ignores the order the index returns", () => {
    const keys = ["p:10", "p:2", "p:9", "p:1", "p:100"];
    expect(oldestCheckpointKeys(keys, "p", 2)).toEqual(["p:1", "p:2"]);
    expect(oldestCheckpointKeys(keys, "p", 5)).toEqual(["p:1", "p:2", "p:9", "p:10", "p:100"]);
  });
  it("handles a project id that contains a colon", () => {
    expect(oldestCheckpointKeys(["a:b:3", "a:b:1", "a:b:2"], "a:b", 1)).toEqual(["a:b:1"]);
  });
  it("gives up (null) on any key it cannot read, so the caller reads the records", () => {
    expect(oldestCheckpointKeys(["p:1", "q:2"], "p", 1)).toBeNull();
    expect(oldestCheckpointKeys(["p:1", "p:x"], "p", 1)).toBeNull();
    expect(oldestCheckpointKeys(["p:1", 7 as unknown as string], "p", 1)).toBeNull();
  });
});
