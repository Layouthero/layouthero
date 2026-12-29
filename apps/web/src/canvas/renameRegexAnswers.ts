// The pure work of the rename window's worker, apart so that the worker loads no page code.
import { RenameGaveUp, renameRule, type RenameRule } from "@layouthero/core";

/** What the expression gives for each name, in the order given. */
export interface RegexAnswers {
  names: string[];
  /** The pattern matches only nothing there, so the name stays and the person is told why. */
  nothing: boolean[];
}

/** "slow": the browser gave up on the expression by itself. */
export function regexAnswers(rule: RenameRule, names: readonly string[]): RegexAnswers | "slow" {
  const name = renameRule(rule);
  try {
    return { names: names.map((value) => name(value, 0)), nothing: names.map((value) => name.matchesOnlyNothing?.(value) === true) };
  } catch (error) {
    if (error instanceof RenameGaveUp) return "slow";
    throw error;
  }
}
