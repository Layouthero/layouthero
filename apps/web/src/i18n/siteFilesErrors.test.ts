import { afterEach, describe, expect, it } from "vitest";
import { commandErrorText } from "./commandErrors.ts";
import { en } from "./en.ts";
import { pl } from "./pl.ts";
import { resetLocaleCacheForTests, setLocale } from "./index.ts";
import { labelForOperations } from "../editor/history.ts";

describe("site files labels and refusals in EN and PL", () => {
  afterEach(() => {
    resetLocaleCacheForTests();
  });

  it("translates history labels and command errors cleanly without raw core messages", () => {
    setLocale("en");
    expect(labelForOperations([{ kind: "PutSiteFile" }])).toBe("Site file");
    expect(labelForOperations([{ kind: "DeleteSiteFile" }])).toBe("Delete site file");
    expect(labelForOperations([{ kind: "DeleteSiteFile" }, { kind: "PutSiteFile" }])).toBe("Site file");
    expect(commandErrorText({ code: "VALIDATION", message: "manifest.site.files path 'about.html' is used by page About" })).toBe(
      "The file “about.html” cannot be saved because page “About” uses that file name.",
    );
    expect(commandErrorText({ code: "VALIDATION", message: "manifest.site.files 'missing.txt' not found" })).toBe(
      "There is no site file named “missing.txt”.",
    );

    const clash = { code: "VALIDATION", message: "manifest.site.files paths 'keys' and 'keys/one.txt' need one name as a file and as a folder" };
    expect(commandErrorText(clash)).toBe("“keys” and “keys/one.txt” cannot both be there: one name would be a file and a folder.");

    setLocale("pl");
    expect(commandErrorText(clash)).toBe("Pliki „keys” i „keys/one.txt” nie mogą istnieć razem: jedna nazwa byłaby plikiem i folderem.");
    expect(labelForOperations([{ kind: "PutSiteFile" }])).toBe("Plik witryny");
    expect(labelForOperations([{ kind: "DeleteSiteFile" }])).toBe("Usunięcie pliku witryny");
    expect(labelForOperations([{ kind: "DeleteSiteFile" }, { kind: "PutSiteFile" }])).toBe("Plik witryny");
    expect(commandErrorText({ code: "VALIDATION", message: "manifest.site.files path 'about.html' is used by page About" })).toBe(
      "Nie można zapisać pliku „about.html”, ponieważ strona „About” używa tej nazwy pliku.",
    );
    expect(commandErrorText({ code: "VALIDATION", message: "manifest.site.files 'missing.txt' not found" })).toBe(
      "Nie ma pliku witryny o nazwie „missing.txt”.",
    );
    expect(en["ai.op.siteFile.before"]).toBe("Before:");
    expect(pl["ai.op.siteFile.before"]).toBe("Przed zmianą:");
  });
});
