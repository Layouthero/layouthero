import { afterEach, expect, it } from "vitest";
import { followBrowserLanguage, getLocaleSnapshot, localeOfBrowser, LOCALE_STORAGE_KEY, resetLocaleCacheForTests, setLocale } from "./index.ts";

afterEach(() => { localStorage.clear(); resetLocaleCacheForTests(); });

it("takes the first language of the browser that the app has, otherwise English", () => {
  expect(localeOfBrowser(["pl-PL", "pl", "en-US"])).toBe("pl");
  expect(localeOfBrowser(["en-GB", "pl"])).toBe("en");
  expect(localeOfBrowser(["cs-CZ", "pl", "en"])).toBe("pl");
  expect(localeOfBrowser(["de-DE", "fr"])).toBe("en");
  expect(localeOfBrowser([])).toBe("en");
});

it("keeps the language a person chose, whatever the browser says, and stores nothing by itself", () => {
  followBrowserLanguage(["de-DE"]);
  expect(getLocaleSnapshot()).toBe("en");
  expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
  setLocale("pl");
  followBrowserLanguage(["en-US"]);
  expect(getLocaleSnapshot()).toBe("pl");
});
