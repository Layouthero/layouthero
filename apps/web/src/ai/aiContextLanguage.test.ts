// The assistant replaces the whole text of a layer, so what it is sent has to name the language of the letters:
// a field it does not see it leaves out, and the field is gone.
import { describe, expect, it } from "vitest";
import { type Node } from "@layouthero/core";
import { buildAiContext } from "./aiContext.ts";
import { buildOpenAiSystemPrompt } from "./aiSystemPrompt.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";

describe("what the assistant sends about the language of a text", () => {
  it("is with the text, so writing the text back keeps it", async () => {
    const said = words("日本", 16) as Partial<Node>;
    const text = layer("text", "Greeting", [8, 8, 100, 40], { ...said, text: { ...said.text!, language: "ko" } });
    const context = await buildAiContext(documentOf("Language", [[text]]), []);
    expect(context.text).toContain('"language":"ko"');
  });

  it("is one of the fields the instructions name", () => {
    expect(buildOpenAiSystemPrompt()).toContain('language ("zh-Hans", "zh-Hant", "ja" or "ko")');
  });
});
