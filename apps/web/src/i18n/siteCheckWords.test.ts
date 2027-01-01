// Every finding of the site checks is said in words: each rule has its title and its sentence, and each tag its word.
import { describe, expect, it } from "vitest";
import { CONTAINER_TAGS, TEXT_TAGS } from "@layouthero/core";
import { SITE_CHECK_RULES } from "@layouthero/export";
import { en } from "./en.ts";
import { pl } from "./pl.ts";

describe("the words of the site checks", () => {
  it.each([["en", en], ["pl", pl]] as const)("%s has a title and a sentence for every rule and a word for every tag", (_locale, catalog) => {
    const wanted = [
      ...SITE_CHECK_RULES.flatMap((rule) => [`siteChecks.check.${rule}`, `siteChecks.sentence.${rule}`]),
      ...[...new Set<string>([...TEXT_TAGS, ...CONTAINER_TAGS])].map((tag) => `siteChecks.tag.${tag}`),
    ];
    expect(SITE_CHECK_RULES.length).toBeGreaterThan(10);
    expect(wanted.filter((key) => !(key in catalog))).toEqual([]);
  });
});
