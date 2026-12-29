import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeNew } from "./writeFiles";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-write-")); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a new file of picture, export-all, export-assets and code propose", () => {
  it("makes the folders that are missing on the way", () => {
    const file = path.join(dir, "pictures", "2026", "card.png");
    writeNew(file, Buffer.from("card"));
    expect(fs.readFileSync(file, "utf8")).toBe("card");
    expect(fs.readdirSync(path.dirname(file))).toEqual(["card.png"]);
  });

  it("is never written over one that is there", () => {
    const file = path.join(dir, "card.png");
    fs.writeFileSync(file, "mine");
    expect(() => writeNew(file, Buffer.from("card"))).toThrow(`${file} already exists; choose another name`);
    expect(fs.readFileSync(file, "utf8")).toBe("mine");
    expect(fs.readdirSync(dir)).toEqual(["card.png"]);
  });
});
