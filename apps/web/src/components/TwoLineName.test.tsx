import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { middleCut, nameEnd, shortenMiddle, TwoLineName } from "./TwoLineName.tsx";

describe("TwoLineName", () => {
  it("the end is made of whole words when they fit, otherwise of whole characters", () => {
    expect(nameEnd("Kampania świąteczna dla trzech rynków i dwóch języków 11")).toBe("języków 11");
    expect(nameEnd("Kampania świąteczna, wersja na telefon")).toBe("na telefon");
    expect(nameEnd("NieprzerwanaNazwaBezSpacji5")).toBe("azwaBezSpacji5");
    expect(nameEnd("Rodzina 👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧")).toBe("👨‍👩‍👧".repeat(14));
    expect(nameEnd("Żółć")).toBe("Żółć");
  });

  it("the whole name stays readable once, and the shortened one is hidden from screen readers", () => {
    const { container } = render(<a href="/p/1"><TwoLineName name="Kampania świąteczna dla trzech rynków 11" testId="name" /></a>);
    expect(screen.getByRole("link", { name: "Kampania świąteczna dla trzech rynków 11" })).toBeTruthy();
    expect(container.textContent).toBe("Kampania świąteczna dla trzech rynków 11");
    expect(container.querySelector(".lh-two-lines-short")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("the middle is left out as late as the place allows, and the end always stays", () => {
    const name = "Kampania świąteczna dla trzech rynków i dwóch języków 11";
    expect(shortenMiddle(name, (text) => text.length <= 40)).toBe("Kampania świąteczna dla trzec…języków 11");
    expect(shortenMiddle(name, () => false)).toBe("…języków 11");
  });

  it("a name for one line keeps its beginning and its end, and a short one is not touched", () => {
    expect(middleCut("document-strona-glowna-sklepu.react.css", 20)).toBe("document-s…react.css");
    expect(middleCut("Żółć", 4)).toBe("Żółć");
  });
});
