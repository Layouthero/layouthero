import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "../i18n/index.ts";
import type { AiContextResult } from "./aiContext.ts";
import { AiContextNotice } from "./AiRequestContext.tsx";

const layers = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `l${i}`, name: `Warstwa ${i}` }));
const context = (omissions: Partial<AiContextResult["summary"]["omissions"]>, frames = 2) =>
  ({ summary: { frameIds: Array.from({ length: frames }, (_, i) => `f${i}`), omissions: { layersOmitted: [], layersShortened: [], textsOmitted: [], textsShortened: [], tokensOmitted: [], ...omissions }, budget: { ownLimit: false, limit: 9000, answerReserve: 1000 } } }) as unknown as AiContextResult;
const sentence = (of: AiContextResult, asked = true) => {
  cleanup();
  render(<AiContextNotice context={of} asked={asked} />);
  return screen.queryByTestId("ai-context-omitted")?.querySelector("summary")?.textContent?.trim() ?? null;
};

afterEach(() => {
  cleanup();
  setLocale("pl");
});

describe("what does not fit in a request", () => {
  it("is one sentence with a number, the word that fits it, and what to do; nothing before there is a command", () => {
    expect(sentence(context({ layersOmitted: layers(17) }), false)).toBeNull();
    expect(sentence(context({ layersOmitted: layers(17) }))).toBe("17 warstw nie zmieści się w całości w zapytaniu do modelu. Wybierz mniej ramek.");
    expect(sentence(context({ layersShortened: layers(1) }))).toBe("1 warstwa nie zmieści się w całości w zapytaniu do modelu. Wybierz mniej ramek.");
    expect(sentence(context({ layersOmitted: layers(3) }, 1))).toBe("3 warstwy nie zmieszczą się w całości w zapytaniu do modelu. Zwiększ limit modelu w Połączeniach albo podziel ramkę.");
    setLocale("en");
    expect(sentence(context({ layersOmitted: layers(1) }))).toBe("1 layer does not fit in full in the request to the model. Choose fewer frames.");
    expect(sentence(context({ tokensOmitted: ["a", "b"] }))).toBe("2 design tokens do not fit in the request to the model. Choose fewer frames.");
  });

  it("a layer short of its look and of its text counts once, and all names are under the sentence", () => {
    expect(sentence(context({ layersShortened: layers(2), textsOmitted: layers(3) }))).toMatch(/^3 warstwy /);
    expect(screen.getByTestId("ai-context-omitted")).toHaveTextContent(/Warstwa 0, Warstwa 1, Warstwa 2/);
    expect(screen.getByTestId("ai-context-omitted")).toHaveTextContent(/Limit to około 8000 tokenów/);
  });

  it("a text that only loses its end is not blamed on the limit, and fewer frames would not help", () => {
    expect(sentence(context({ textsShortened: layers(5) }))).toBe("5 długich tekstów trafi do modelu bez końcówek.");
    expect(screen.getByTestId("ai-context-omitted")).not.toHaveTextContent(/Limit/);
  });
});
