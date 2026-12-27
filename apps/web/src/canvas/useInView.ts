import * as React from "react";

/**
 * Which of the watched elements a person can see, or nearly, by id. Where the browser cannot tell, `seen` is undefined:
 * everything counts as seen.
 */
export function useInView(): { seen: ReadonlySet<string> | undefined; watch: (id: string) => (element: Element | null) => (() => void) | undefined } {
  const supported = typeof IntersectionObserver !== "undefined";
  const [seen, setSeen] = React.useState<ReadonlySet<string>>(() => new Set());
  const [observing] = React.useState(() => {
    const ids = new Map<Element, string>();
    const refs = new Map<string, (element: Element | null) => (() => void) | undefined>();
    let observer: IntersectionObserver | null = null;
    const start = () =>
      (observer ??= new IntersectionObserver(
        (entries) =>
          setSeen((before) => {
            const next = new Set(before);
            for (const entry of entries) {
              const id = ids.get(entry.target);
              if (id === undefined) continue;
              if (entry.isIntersecting) next.add(id);
              else next.delete(id);
            }
            return next.size === before.size && [...next].every((id) => before.has(id)) ? before : next;
          }),
        { rootMargin: "200px" },
      ));
    const watch = (id: string) => {
      let ref = refs.get(id);
      if (!ref) {
        refs.set(
          id,
          (ref = (element) => {
            if (!element || typeof IntersectionObserver === "undefined") return undefined;
            ids.set(element, id);
            start().observe(element);
            return () => {
              ids.delete(element);
              observer?.unobserve(element);
              setSeen((before) => {
                if (!before.has(id)) return before;
                const next = new Set(before);
                next.delete(id);
                return next;
              });
            };
          }),
        );
      }
      return ref;
    };
    return { watch };
  });
  return { seen: supported ? seen : undefined, watch: observing.watch };
}
