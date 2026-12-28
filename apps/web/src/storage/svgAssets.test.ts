import { describe, expect, it } from "vitest";
import { prepareProjectAsset } from "./assets.ts";

const FILES = {
  "a declaration and a comment first": '<?xml version="1.0" encoding="UTF-8"?>\n<!-- Created with Inkscape -->\n<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h4"/></svg>\n',
  "a comment first": '<!-- Generator: a drawing program -->\n<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h4"/></svg>',
  "elements with a prefix": '<svg xmlns="http://www.w3.org/2000/svg" xmlns:rdf="r"><metadata><rdf:RDF><rdf:li>a</rdf:li></rdf:RDF></metadata><path d="M0 0h4"/></svg>',
};

describe("an SVG image as a drawing program saves it", () => {
  for (const [name, file] of Object.entries(FILES)) {
    it(`is kept with the project: ${name}`, async () => {
      const kept = await prepareProjectAsset("project-1", { bytes: new TextEncoder().encode(file), mimeType: "image/svg+xml" });
      expect(kept.ok).toBe(true);
    });
  }
});
