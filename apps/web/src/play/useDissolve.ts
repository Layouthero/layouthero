// The dissolve of the prototype preview: a static copy of the leaving state lies above the screen
// and fades out, so the real screen below is at its end state (and usable) from the start. A new
// action removes the copy at once. With reduced motion no copy is made.
import * as React from "react";
import type { PrototypeTransition } from "@layouthero/core";

interface Ghost {
  element: HTMLElement;
  transition: PrototypeTransition;
  /** Null until the new state is drawn. */
  animation: Animation | null;
}

export interface Dissolve {
  /**
   * Call before the state changes. Finishes a running transition, then keeps a copy of the screen
   * when `transition` is set. A copy that has not started fading stays: it is what the user sees.
   */
  begin: (transition: PrototypeTransition | null) => void;
  /** Start fading once nothing on the screen is marked `data-pending`. Safe to call at any time. */
  settle: () => void;
  /** Jump to the end state. */
  cancel: () => void;
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** A copy that only paints: nothing in it can be focused, found by queries or read aloud. */
function copyOf(screen: HTMLElement): HTMLElement {
  const ghost = window.document.createElement("div");
  ghost.className = "lh-play-ghost";
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("inert", "");
  for (const child of screen.children) ghost.append(child.cloneNode(true));
  const originals = screen.querySelectorAll<HTMLCanvasElement>("canvas.lh-play-motion");
  ghost.querySelectorAll<HTMLCanvasElement>("canvas.lh-play-motion").forEach((copy, index) => {
    const original = originals[index];
    if (original && !original.hidden) copy.getContext("2d")?.drawImage(original, 0, 0);
  });
  for (const node of ghost.querySelectorAll("button, .lh-play-hotspots")) node.remove();
  for (const node of ghost.querySelectorAll("*")) {
    for (const name of ["id", "data-testid", "data-overlay-depth", "data-frame-id", "data-pending", "tabindex"]) {
      node.removeAttribute(name);
    }
  }
  ghost.style.left = `${screen.offsetLeft}px`;
  ghost.style.top = `${screen.offsetTop}px`;
  ghost.style.width = `${screen.offsetWidth}px`;
  ghost.style.height = `${screen.offsetHeight}px`;
  ghost.dataset.testid = "play-ghost";
  return ghost;
}

export function useDissolve(
  screenRef: React.RefObject<HTMLElement | null>,
  hostRef: React.RefObject<HTMLElement | null>,
): Dissolve {
  const ghostRef = React.useRef<Ghost | null>(null);
  const [api] = React.useState<Dissolve>(() => {
    const cancel = () => {
      const ghost = ghostRef.current;
      ghostRef.current = null;
      ghost?.animation?.cancel();
      ghost?.element.remove();
    };
    return {
      cancel,
      begin(transition) {
        if (ghostRef.current?.animation) cancel();
        if (!transition || prefersReducedMotion()) return cancel();
        const waiting = ghostRef.current;
        if (waiting) {
          waiting.transition = transition;
          return;
        }
        const screen = screenRef.current;
        const host = hostRef.current;
        if (!screen || !host) return;
        const element = copyOf(screen);
        host.append(element);
        ghostRef.current = { element, transition, animation: null };
      },
      settle() {
        const ghost = ghostRef.current;
        if (!ghost || ghost.animation || screenRef.current?.querySelector("[data-pending]")) return;
        if (typeof ghost.element.animate !== "function") return cancel();
        const { duration_ms: duration, easing } = ghost.transition;
        ghost.animation = ghost.element.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration,
          easing: easing === "linear" ? "linear" : "ease-in-out",
          fill: "forwards",
        });
        ghost.animation.onfinish = () => {
          if (ghostRef.current === ghost) cancel();
        };
      },
    };
  });
  React.useEffect(() => api.cancel, [api]);
  return api;
}
