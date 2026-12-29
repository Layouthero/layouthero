import { expect, it } from "vitest";
import { cutId, isValidId } from "./index";

// The same cases stand in the Rust core (`Id::parse` and `cut_id` in benchmarks/native/core/src/lib.rs).
it("an id is as long as its UTF-16 units, and a cut never leaves half of a letter", () => {
  expect(isValidId("ą".repeat(128))).toBe(true);
  expect(isValidId("ą".repeat(129))).toBe(false);
  expect(isValidId("🙂".repeat(64))).toBe(true);
  expect(isValidId("🙂".repeat(65))).toBe(false);
  expect(cutId("ąb🙂c", 3)).toBe("ąb");
  expect(cutId("ąb🙂c", 4)).toBe("ąb🙂");
  expect(cutId("abc")).toBe("abc");
  expect(cutId("a".repeat(130))).toHaveLength(128);
});
