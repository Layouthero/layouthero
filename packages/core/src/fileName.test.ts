import { expect, it } from "vitest";
import { fileNamePart } from "./index";

it("keeps ordinary ids and makes every other text one safe part of a file name", () => {
  for (const id of ["doc-1", "0b7c1a52-4b1e-4c0c-8a1f-2f6f5d0a9b11", "page_2", "v1.2"]) expect(fileNamePart(id)).toBe(id);
  const odd = ["a/b", "a\\b", "a_b/", "..", ".", ".hidden", "a..b", "a.", "a:b", "a\0b", "zażółć", "x".repeat(128), ""];
  const names = odd.map(fileNamePart);
  for (const name of names) expect(name).toMatch(/^(?!.*\.\.)[A-Za-z0-9_-][A-Za-z0-9_.-]{0,108}$/);
  expect(new Set(names).size).toBe(odd.length);
  expect(fileNamePart("a/b")).not.toBe(fileNamePart("a_b"));
});
