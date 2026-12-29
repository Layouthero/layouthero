// A regular expression of the rename window runs here, so that a slow one is stopped by ending the worker.
import type { RenameRule } from "@layouthero/core";
import { regexAnswers, type RegexAnswers } from "./renameRegexAnswers.ts";

const port = self as unknown as {
  onmessage: ((event: MessageEvent<{ rule: RenameRule; names: string[] }>) => void) | null;
  postMessage(answers: RegexAnswers | "slow" | "ready"): void;
};

port.onmessage = ({ data }) => port.postMessage(regexAnswers(data.rule, data.names));
// The window counts the time of the expression from here, not from when it asked for this file.
port.postMessage("ready");
