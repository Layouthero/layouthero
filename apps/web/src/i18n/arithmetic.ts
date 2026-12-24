/**
 * P2-B-02: a number field takes a sum such as `10*4+2` or `(1440 - 2*24) / 3`. Only + - * / and parentheses, read
 * by this parser: nothing that is typed is ever run as code. The numbers in it are read the way the field reads
 * one number, so the decimal mark of the language stays.
 */
import type { ParsedNumber } from "./format.ts";

const MAX_LENGTH = 200;
const NUMBER = /^[0-9.,]+(?:[\u00a0\u202f ]+[0-9.,]+)*/;
const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/** One number as before, or the result of a sum. */
export function parseArithmetic(raw: string, parseNumber: (text: string) => ParsedNumber): ParsedNumber {
  const text = raw.trim().replace(/[×✕]/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
  // A sign in front belongs to the number itself.
  if (!/[-+*/()]/.test(text.slice(1)) && !text.startsWith("(")) return parseNumber(raw);
  if (text.length > MAX_LENGTH) return { ok: false, reason: "invalid" };

  let at = 0;
  let fault: ParsedNumber | null = null;
  const fail = (reason: "invalid" | "ambiguous" = "invalid"): number => {
    fault ??= { ok: false, reason };
    at = text.length;
    return NaN;
  };
  const peek = (): string => {
    while (/\s/.test(text[at] ?? "")) at += 1;
    return text[at] ?? "";
  };
  const factor = (): number => {
    const next = peek();
    if (next === "-" || next === "+") {
      at += 1;
      return next === "-" ? -factor() : factor();
    }
    if (next === "(") {
      at += 1;
      const value = sum();
      if (peek() !== ")") return fail();
      at += 1;
      return value;
    }
    const digits = NUMBER.exec(text.slice(at))?.[0];
    if (!digits) return fail();
    at += digits.length;
    const parsed = parseNumber(digits);
    return parsed.ok ? parsed.value : fail(parsed.reason);
  };
  const product = (): number => {
    let value = factor();
    for (let next = peek(); next === "*" || next === "/"; next = peek()) {
      at += 1;
      const other = factor();
      value = next === "*" ? value * other : value / other;
    }
    return value;
  };
  const sum = (): number => {
    let value = product();
    for (let next = peek(); next === "+" || next === "-"; next = peek()) {
      at += 1;
      const other = product();
      value = next === "+" ? value + other : value - other;
    }
    return value;
  };
  const value = sum();
  if (peek() !== "") fail();
  if (fault) return fault;
  return Number.isFinite(value) ? { ok: true, value: round6(value) } : { ok: false, reason: "invalid" };
}
