import * as React from "react";

/**
 * Lazy gallery rendering: reports an element id once it is within `margin` of the viewport and never
 * reports it again (a monotonic set, so a rendered thumbnail is never discarded by scrolling away).
 * Without IntersectionObserver (jsdom, very old browsers) every registered id counts as near at once.
 */
export function useNearViewport(margin = "240px") {
  const [near, setNear] = React.useState<ReadonlySet<string>>(() => new Set());
  const observerRef = React.useRef<IntersectionObserver | null>(null);
  const idByElement = React.useRef(new WeakMap<Element, string>());
  /** Elements mounted before the observer exists (refs attach before effects run). */
  const live = React.useRef(new Map<string, Element>());

  const markNear = React.useCallback((ids: readonly string[]) => {
    setNear((current) => {
      if (ids.every((id) => current.has(id))) return current;
      const next = new Set(current);
      for (const id of ids) next.add(id);
      return next;
    });
  }, []);

  React.useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const ids: string[] = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = idByElement.current.get(entry.target);
          if (id !== undefined) {
            ids.push(id);
            observer.unobserve(entry.target);
          }
        }
        if (ids.length > 0) markNear(ids);
      },
      { rootMargin: margin },
    );
    observerRef.current = observer;
    for (const element of live.current.values()) observer.observe(element);
    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [margin, markNear]);

  /** Callback ref factory: `ref={observe(id)}`. Stable per id so React does not re-attach on each render. */
  const refs = React.useRef(new Map<string, (element: Element | null) => void>());
  const observe = React.useCallback(
    (id: string) => {
      let ref = refs.current.get(id);
      if (!ref) {
        let current: Element | null = null;
        ref = (element: Element | null) => {
          if (current) observerRef.current?.unobserve(current);
          current = element;
          if (!element) {
            live.current.delete(id);
            return;
          }
          live.current.set(id, element);
          if (typeof IntersectionObserver === "undefined") {
            markNear([id]);
            return;
          }
          idByElement.current.set(element, id);
          observerRef.current?.observe(element);
        };
        refs.current.set(id, ref);
      }
      return ref;
    },
    [markNear],
  );

  return { near, observe };
}
