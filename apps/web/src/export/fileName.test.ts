import { describe, expect, it } from "vitest";
import { projectFileName } from "./fileName.ts";

describe("projectFileName", () => {
  it("keeps the letters of the title and joins the words with a hyphen", () => {
    expect(projectFileName("Forma Studio")).toBe("Forma-Studio");
    expect(projectFileName("Northstar — płatności")).toBe("Northstar-płatności");
    expect(projectFileName("Zażółć  gęślą, jaźń v2.1")).toBe("Zażółć-gęślą-jaźń-v2.1");
    expect(projectFileName("設計 2027")).toBe("設計-2027");
  });

  it("leaves nothing a file system or a path could misread", () => {
    expect(projectFileName("../../etc/passwd")).toBe("etc-passwd");
    expect(projectFileName('a\\b:c*d?"e<f>g|h\u0000i')).toBe("a-b-c-d-e-f-g-h-i");
    expect(projectFileName(".ukryty.")).toBe("ukryty");
  });

  it("is never empty and never too long", () => {
    expect(projectFileName(" — ")).toBe("project");
    const long = projectFileName("ż".repeat(300));
    expect(Array.from(long)).toHaveLength(80);
    expect(new TextEncoder().encode(`${long}-react-project.zip`).byteLength).toBeLessThan(255);
  });
});
