import * as React from "react";

/** A click on the outline of an empty slot, on its way to the Add of that slot in the inspector. */
interface SlotAddRequest {
  instanceId: string;
  slotId: string;
  until: number;
}

/** A request that no panel on screen took is forgotten, so that it does not move the focus much later. */
const KEPT_MS = 2000;

let pending: SlotAddRequest | null = null;
const listeners = new Set<() => void>();

export function requestSlotAdd(instanceId: string, slotId: string): void {
  pending = { instanceId, slotId, until: Date.now() + KEPT_MS };
  for (const listener of listeners) listener();
}

/**
 * Calls `open` for a request for this instance, also one made before the panel was there. On a narrow window there
 * are two inspectors, one of them hidden: `open` answers false there, and the request waits for the other.
 */
export function useSlotAddRequest(instanceId: string, open: (slotId: string) => boolean): void {
  const latest = React.useRef(open);
  latest.current = open;
  React.useEffect(() => {
    let frame = 0;
    const take = () => {
      if (pending?.instanceId !== instanceId) return;
      // After whatever else takes the focus when the panel is shown.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (pending?.instanceId !== instanceId || Date.now() > pending.until) return;
          if (latest.current(pending.slotId)) pending = null;
        });
      });
    };
    listeners.add(take);
    take();
    return () => {
      listeners.delete(take);
      cancelAnimationFrame(frame);
    };
  }, [instanceId]);
}
