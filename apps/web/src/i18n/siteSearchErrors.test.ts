import { afterAll, describe, expect, it } from "vitest";
import { commandErrorText } from "./commandErrors.ts";
import { en } from "./en.ts";
import { pl } from "./pl.ts";
import { setLocale } from "./index.ts";

afterAll(() => setLocale("pl"));

describe("site search refusals in words", () => {
  it("says why an address is refused, in the person's language", () => {
    setLocale("en");
    expect(commandErrorText({ code: "VALIDATION", message: "manifest.site.url must start with https://" })).toBe("The address must start with https://. Nothing was changed.");
    expect(commandErrorText({ code: "VALIDATION", message: "manifest.site.url needs a host" })).toBe("The address needs a site name, like example.com. Nothing was changed.");
    expect(commandErrorText({ code: "VALIDATION", message: "web.path 'assets' is a name the export writes itself" })).toBe("That name is written by the export itself, so a page cannot take it. Nothing was changed.");
    expect(commandErrorText({ code: "VALIDATION", message: "web.image.node_id 'x' is not a frame of this document" })).toBe("The social picture must be a frame of this document. Nothing was changed.");
    expect(commandErrorText({ code: "VALIDATION", message: "manifest.site.url cannot have a query or a hash" })).toBe("The address cannot contain “?” or “#”. Nothing was changed.");
    expect(commandErrorText({ code: "VALIDATION", message: "web.path 'about' is already used by page About Us" })).toBe("That file name is already used by page About Us. Nothing was changed.");
    setLocale("pl");
    expect(commandErrorText({ code: "VALIDATION", message: "manifest.site.url must start with https://" })).toBe("Adres musi zaczynać się od https://. Nic nie zmieniono.");
    expect(commandErrorText({ code: "VALIDATION", message: "manifest.site.url cannot have a query or a hash" })).toBe("Adres nie może zawierać „?” ani „#”. Nic nie zmieniono.");
    expect(commandErrorText({ code: "VALIDATION", message: "web.path 'about' is already used by page About Us" })).toBe("Ta nazwa pliku jest już używana przez stronę About Us. Nic nie zmieniono.");
  });

  it("names the site a witryna and a page a strona in the history", () => {
    expect(en["history.op.SetSite"]).toBe("Site settings");
    expect(en["history.op.SetPageWeb"]).toBe("Page settings");
    expect(pl["history.op.SetSite"]).toBe("Ustawienia witryny");
    expect(pl["history.op.SetPageWeb"]).toBe("Ustawienia strony");
    expect(pl["cmdErr.site.image"]).toContain("ramka");
    expect(pl["cmdErr.site.image"]).not.toContain("rama");
    expect(pl["cmdErr.site.image"].toLowerCase()).toContain("obraz do udostępniania");
  });
});
