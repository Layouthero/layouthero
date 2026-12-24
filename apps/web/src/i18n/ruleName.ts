import { pl, type MessageKey } from "./pl.ts";

/** What a check is called for a person. The code of a check without a name (a newer engine) is shown as it is. */
export function ruleName(t: (key: MessageKey) => string, ruleId: string): string {
  const key = `rule.${ruleId}`;
  return key in pl ? t(key as MessageKey) : ruleId;
}
