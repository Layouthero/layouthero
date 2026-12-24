/**
 * PF24 — separate scroll, pinch and browser zoom.
 *
 * A wheel and a gesturechange that describe the same pinch must zoom once.
 * Browser zoom shortcuts are left untouched.
 */
export type PlatformName = "macos" | "windows" | "linux" | "other";

export interface PlatformPointer {
  platform: PlatformName;
  source: "wheel" | "gesturechange";
  deltaX: number;
  deltaY: number;
  ctrlKey: boolean;
  metaKey: boolean;
  timeMs: number;
}

export interface GestureStamp {
  kind: "pinch";
  source: PlatformPointer["source"];
  timeMs: number;
}

export type PlatformGesture =
  | { kind: "pan"; dx: number; dy: number; stamp: null }
  | { kind: "pinch"; factor: number; stamp: GestureStamp }
  | { kind: "ignore-duplicate"; stamp: GestureStamp };

export function detectPlatform(userAgent: string): PlatformName {
  if (/Mac OS X|Macintosh/.test(userAgent)) return "macos";
  if (/Windows/.test(userAgent)) return "windows";
  if (/Linux/.test(userAgent)) return "linux";
  return "other";
}

export function browserZoomShortcut(key: string, ctrlKey: boolean, metaKey: boolean): boolean {
  return (ctrlKey || metaKey) && (key === "+" || key === "=" || key === "-" || key === "_" || key === "0");
}

export function resolvePlatformWheel(
  input: PlatformPointer,
  previous: GestureStamp | null,
  unit = 1,
): PlatformGesture {
  const pinch =
    input.source === "gesturechange" || input.ctrlKey || input.metaKey;
  if (
    pinch &&
    previous &&
    previous.timeMs === input.timeMs &&
    previous.source !== input.source
  ) {
    return { kind: "ignore-duplicate", stamp: previous };
  }
  if (!pinch) {
    return { kind: "pan", dx: input.deltaX * unit, dy: input.deltaY * unit, stamp: null };
  }
  const dy = input.deltaY * unit;
  const clamped = Math.max(-240, Math.min(240, dy));
  return {
    kind: "pinch",
    factor: dy === 0 ? 1 : Math.exp(-clamped * 0.0025),
    stamp: { kind: "pinch", source: input.source, timeMs: input.timeMs },
  };
}
