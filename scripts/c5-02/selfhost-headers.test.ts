// A9: in nginx one `add_header` inside a location switches off every header of the server around it.
// Without Docker: reads docker/nginx.conf. The served headers are checked by selfhost-drill.mjs on Linux.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const config = readFileSync(path.resolve(import.meta.dirname, "../../docker/nginx.conf"), "utf8").replace(/^\s*#.*$/gm, "");
const headersIn = (text: string) => new Map([...text.matchAll(/add_header\s+(\S+)\s+("[^"]*"[^;]*);/g)].map((match) => [match[1]!, match[2]!]));
const locations = [...config.matchAll(/location\s+([^{]+?)\s*\{([^}]*)\}/g)].map((match) => ({ name: match[1]!, own: headersIn(match[2]!) }));
const ofServer = headersIn(config.replace(/location\s+[^{]+\{[^}]*\}/g, ""));

describe("A9: security headers of the self-hosted app", () => {
  it("sends them with every page", () => {
    expect(Object.fromEntries(ofServer)).toEqual({ "X-Content-Type-Options": '"nosniff" always', "X-Frame-Options": '"DENY" always', "Referrer-Policy": '"no-referrer" always' });
  });

  it("repeats them in every location that adds a header of its own", () => {
    const own = locations.filter((location) => location.own.size > 0);
    expect(own.map((location) => location.name)).toEqual(["= /sw.js", "/assets/", "/fonts/"]);
    for (const location of own) expect(Object.fromEntries(location.own), location.name).toMatchObject(Object.fromEntries(ofServer));
  });
});
