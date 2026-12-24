import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FILE_KEPT_MS, saveFile } from "./saveFile.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a file handed to the person", () => {
  it("keeps its address until the browser had time to read it", () => {
    vi.useFakeTimers();
    const revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:one", revokeObjectURL: revoke }));
    const pressed: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      pressed.push(`${this.download} ${this.href}`);
    });
    saveFile("Projekt.lhproj", new Blob(["x"]));
    expect(pressed).toEqual(["Projekt.lhproj blob:one"]);
    vi.advanceTimersByTime(FILE_KEPT_MS - 1);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revoke).toHaveBeenCalledWith("blob:one");
  });

  it("no other part of the app saves files its own way", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const own = (fs.readdirSync(root, { recursive: true }) as string[])
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$|fixture/.test(file))
      .filter((file) => /\.download = /.test(fs.readFileSync(path.join(root, file), "utf8")))
      .map((file) => file.split(path.sep).join("/"));
    expect(own).toEqual(["support/saveFile.ts"]);
  });
});
