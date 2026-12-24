import * as React from "react";

/** Live media query. `fallback` is the answer where the browser (or a test) has no matchMedia. */
export function useMediaQuery(query: string, fallback: boolean): boolean {
  const subscribe = React.useCallback(
    (listener: () => void) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener?.("change", listener);
      return () => list?.removeEventListener?.("change", listener);
    },
    [query],
  );
  return React.useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(query)?.matches ?? fallback,
    () => fallback,
  );
}
