// P1-B-14: `init` makes a project the other commands and the app can open, and never touches a file that is there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { unpackArchiveBytes, validateStrict, type Document } from "@layouthero/core";
import { main } from "./index";

let dir: string;
let out: string[];
let errors: string[];
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lh-init-")));
  out = [];
  errors = [];
  vi.spyOn(console, "log").mockImplementation((line) => void out.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line) => void errors.push(String(line)));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});
const read = async (file: string): Promise<Document> => {
  const { archive, errors: problems } = await unpackArchiveBytes(new Uint8Array(fs.readFileSync(file)));
  expect(problems).toEqual([]);
  return archive!.document as Document;
};

describe("init", () => {
  it("writes a blank project that opens again", async () => {
    const folder = path.join(dir, "new", "My shop");
    expect(await main(["init", folder])).toBe(0);
    const [name, ...more] = fs.readdirSync(folder);
    expect(more).toEqual([]);
    expect(name).toBe("My shop.lhproj");
    const file = path.join(folder, name!);
    expect(out.join("\n")).toContain(file);
    const document = await read(file);
    expect(validateStrict(document).ok).toBe(true);
    expect(document.manifest).toMatchObject({ title: "My shop", revision: 1, pages: [{ name: "Page 1", nodes: [], ordered_root_ids: [] }] });

    out.length = 0;
    expect(await main(["inspect", file])).toBe(0);
    expect(JSON.parse(out.join("\n"))).toMatchObject({ title: "My shop", pageCount: 1 });
    expect(await main(["export", file, "--target", "html", "--out", path.join(dir, "site")]), errors.join("\n")).toBe(0);
    const site = fs.readdirSync(path.join(dir, "site"));
    expect(site.some((name) => name.endsWith(".html"))).toBe(true);
    expect(site).not.toContain("manifest.json");
    expect(site.some((name) => name.endsWith(".tsx") || name.startsWith("handoff-"))).toBe(false);

    // Two projects never share an id.
    await main(["init", path.join(dir, "second")]);
    const second = await read(path.join(dir, "second", "second.lhproj"));
    const ids = ({ manifest }: Document) => [manifest.document_id.value, manifest.project_id.value, manifest.pages[0]!.id.value];
    expect(new Set([...ids(document), ...ids(second)]).size).toBe(6);
  });

  it("never overwrites: not a project, not a link, not a file in the place of the folder", async () => {
    const folder = path.join(dir, "shop");
    expect(await main(["init", folder])).toBe(0);
    const file = path.join(folder, "shop.lhproj");
    const before = fs.readFileSync(file);
    fs.writeFileSync(path.join(folder, "notes.txt"), "mine");
    expect(await main(["init", folder])).toBe(1);
    expect(errors.join("\n")).toMatch(/shop\.lhproj already exists; nothing was written/);
    expect(fs.readFileSync(file).equals(before)).toBe(true);
    expect(fs.readdirSync(folder).sort()).toEqual(["notes.txt", "shop.lhproj"]);

    const linked = path.join(dir, "linked");
    fs.mkdirSync(linked);
    const elsewhere = path.join(dir, "elsewhere.txt");
    fs.symlinkSync(elsewhere, path.join(linked, "linked.lhproj"));
    expect(await main(["init", linked])).toBe(1);
    expect(fs.existsSync(elsewhere)).toBe(false);

    errors.length = 0;
    const plain = path.join(dir, "plain");
    fs.writeFileSync(plain, "a file");
    expect(await main(["init", plain])).toBe(1);
    expect(errors.join("\n")).toMatch(/not a folder/);
    expect(fs.readFileSync(plain, "utf-8")).toBe("a file");
    expect(await main(["init", "--help"])).toBe(0);
    expect(fs.existsSync("--help")).toBe(false);
  });

  it("a folder with other files gets the project beside them", async () => {
    const folder = path.join(dir, "Existing");
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, "readme.md"), "mine");
    expect(await main(["init", folder])).toBe(0);
    expect(fs.readdirSync(folder).sort()).toEqual(["Existing.lhproj", "readme.md"]);
  });
});
