import * as React from "react";

/**
 * State that belongs to a value from outside, such as the letters typed over it: another value starts it again.
 * It is told apart while rendering, not in an effect. The effect of a field that has just appeared can run after the
 * first letters are in it, and would take them away.
 */
export function useStateOf<S>(value: unknown, start: S): [S, (next: S | ((before: S) => S)) => void] {
  const [held, setHeld] = React.useState({ of: value, state: start });
  const same = Object.is(held.of, value);
  if (!same) setHeld({ of: value, state: start });
  return [
    same ? held.state : start,
    (next) =>
      setHeld((before) => ({
        of: value,
        state: typeof next === "function" ? (next as (before: S) => S)(Object.is(before.of, value) ? before.state : start) : next,
      })),
  ];
}
