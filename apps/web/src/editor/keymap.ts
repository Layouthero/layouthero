/**
 * UX09: key combo model shared by the editor key dispatcher, the command registry and the
 * keymap settings. Pure module (no React, no storage) so preferences.ts can validate with it.
 *
 * Combo grammar: `[Mod+][Alt+][Shift+]Key`. `Mod` is Ctrl or Cmd. Letters are upper case,
 * Backspace is normalised to `Delete`, `=` to `+`, `_` to `-`. A shifted symbol keeps no
 * `Shift` (the character already encodes it); Shift+digit keeps it (layout independent).
 */

/**
 * `default` = LayoutHero Default. `figma` / `sketch` = built-in profiles modelled on common design
 * tools (descriptive names only). `custom` = Default plus user overrides (kept for stored data).
 * Built-in profiles may also carry overrides.
 */
export type KeymapProfile = "default" | "custom" | "figma" | "sketch";
export type BuiltInKeymapProfile = "figma" | "sketch";
export const SELECTABLE_PROFILES = ["default", "figma", "sketch"] as const;
export type SelectableKeymapProfile = (typeof SELECTABLE_PROFILES)[number];

/**
 * Built-in profile tables: only the commands that differ from LayoutHero Default
 * (commandId -> combo, null = unbound in that profile). Tested to stay conflict free.
 * Both move Frame to A, so F is free in them.
 */
export const PROFILE_BINDINGS: Readonly<Record<BuiltInKeymapProfile, Readonly<Record<string, string | null>>>> = {
  figma: {
    frame: "A",
    palette: "Mod+/",
    outline: "Mod+Shift+Y",
    "pixel-snap": "Mod+'",
    "toggle-left-panel": "Alt+1",
    "toggle-right-panel": "Alt+2",
  },
  sketch: {
    frame: "A",
    palette: "Mod+Shift+E",
    outline: "Mod+Alt+O",
    "pixel-snap": "Mod+Alt+P",
    "fit-page": "Shift+0",
    "zoom-100": "Mod+0",
    "fit-selection": "Mod+Alt+0",
  },
};

export function isBuiltInProfile(profile: KeymapProfile): profile is BuiltInKeymapProfile {
  return profile === "figma" || profile === "sketch";
}

/** Binding of a command in the profile's own table, before user overrides. */
export function profileBinding(profile: KeymapProfile, id: string, defaultShortcut: string | null): string | null {
  if (isBuiltInProfile(profile) && Object.prototype.hasOwnProperty.call(PROFILE_BINDINGS[profile], id)) {
    return PROFILE_BINDINGS[profile][id] ?? null;
  }
  return defaultShortcut;
}

export interface KeymapPreference {
  profile: KeymapProfile;
  /** commandId -> combo, or null when the user removed the binding. Used only when profile is custom. */
  overrides: Record<string, string | null>;
}

export const DEFAULT_KEYMAP: KeymapPreference = { profile: "default", overrides: {} };

const MODIFIER_KEYS = new Set(["Control", "Meta", "Shift", "Alt", "AltGraph", "OS", "CapsLock", "Dead", "Unidentified", "Process"]);

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Canonical combo for a keyboard event, or null for a bare modifier / dead key. */
export function eventToCombo(event: KeyEventLike): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  let key = event.key;
  let shift = event.shiftKey;
  if (key === " ") key = "Space";
  else if (key === "Backspace") key = "Delete";
  else if (key.length === 1) {
    if (event.altKey && event.code?.startsWith("Key")) {
      // Option/Alt+letter yields another letter or a sign ("√", "∑", "©") on macOS; the physical key is the stable name.
      key = event.code.slice(3).toUpperCase();
    } else if (/\p{L}/u.test(key)) {
      key = key.toUpperCase();
    } else if (/\d/.test(key)) {
      // digit stays
    } else {
      if (event.shiftKey && event.code?.startsWith("Digit")) {
        key = event.code.slice(5);
      } else {
        if (key === "=") key = "+";
        else if (key === "_") key = "-";
        shift = false;
      }
    }
  }
  if (event.altKey && event.code?.startsWith("Digit")) key = event.code.slice(5);
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push("Mod");
  if (event.altKey) parts.push("Alt");
  if (shift) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}

export function splitCombo(combo: string): { mod: boolean; alt: boolean; shift: boolean; key: string } | null {
  let rest = combo;
  const flags = { mod: false, alt: false, shift: false };
  for (const [name, prop] of [["Mod+", "mod"], ["Alt+", "alt"], ["Shift+", "shift"]] as const) {
    if (rest.startsWith(name) && rest.length > name.length) {
      flags[prop] = true;
      rest = rest.slice(name.length);
    }
  }
  if (rest.length === 0 || rest.length > 12 || /\s/.test(rest)) return null;
  return { ...flags, key: rest };
}

export function isValidCombo(value: unknown): value is string {
  return typeof value === "string" && splitCombo(value) !== null;
}

export type ReservedKind = "browser" | "accessibility" | "pen";

const BROWSER_RESERVED = new Set([
  "Mod+W",
  "Mod+T",
  "Mod+N",
  "Mod+Q",
  "Mod+L",
  "Mod+R",
  "Mod+P",
  "Mod+Shift+R",
  "Mod+Shift+T",
  "Mod+Shift+N",
  "Mod+Shift+W",
  "Mod+Shift+Q",
  "Mod+Alt+I",
  "Mod+Shift+I",
  "Alt+ArrowLeft",
  "Alt+ArrowRight",
  "Alt+F4",
]);
const BROWSER_RESERVED_KEYS = new Set(["F1", "F3", "F5", "F6", "F10", "F11", "F12", "Tab"]);
/** Keys that keep focus, dismissal and activation working for keyboard-only users. */
const ACCESSIBILITY_KEYS = new Set(["Escape", "Enter", "Space"]);

/** Combos that cannot be bound: browser/OS shortcuts, focus/dismiss keys, and bare P (reserved for Pen). */
export function reservedKind(combo: string): ReservedKind | null {
  if (combo === "P") return "pen";
  if (BROWSER_RESERVED.has(combo)) return "browser";
  const parts = splitCombo(combo);
  if (!parts) return null;
  if (BROWSER_RESERVED_KEYS.has(parts.key)) return "browser";
  if (ACCESSIBILITY_KEYS.has(parts.key) && !parts.mod) return "accessibility";
  return null;
}

/** Normalise untrusted stored data. Unknown shapes fall back to the default keymap. */
export function sanitizeKeymap(raw: unknown): KeymapPreference {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return DEFAULT_KEYMAP;
  const record = raw as Record<string, unknown>;
  const profile = record.profile;
  if (profile !== "custom" && profile !== "figma" && profile !== "sketch") return DEFAULT_KEYMAP;
  const overrides: Record<string, string | null> = {};
  const source = record.overrides;
  if (typeof source === "object" && source !== null && !Array.isArray(source)) {
    for (const [id, value] of Object.entries(source as Record<string, unknown>)) {
      if (id.length === 0 || id.length > 64) continue;
      if (value === null) overrides[id] = null;
      else if (isValidCombo(value) && reservedKind(value) === null) overrides[id] = value;
    }
  }
  if (profile !== "custom") return { profile, overrides };
  return { profile: "custom", overrides };
}

/** The commands a person has given this combo to, themselves. */
export function ownCommandsFor(combo: string, keymap: KeymapPreference): string[] {
  if (keymap.profile === "default") return [];
  return Object.keys(keymap.overrides).filter((id) => keymap.overrides[id] === combo);
}

/** Active binding for a command under a keymap. */
export function resolveBinding(id: string, defaultShortcut: string | null, keymap: KeymapPreference): string | null {
  if (keymap.profile !== "default" && Object.prototype.hasOwnProperty.call(keymap.overrides, id)) {
    return keymap.overrides[id] ?? null;
  }
  const binding = profileBinding(keymap.profile, id, defaultShortcut);
  // A key that came after people had chosen their own gives way to theirs, or neither command would run.
  if (binding !== null && keymap.profile !== "default" && TAKEN_LATER.test(id) && Object.values(keymap.overrides).includes(binding)) return null;
  return binding;
}

/** The commands whose default key came with a later release. */
const TAKEN_LATER = /^(slice|toggle-grids|tidy-up|pack-layers|zoom-tool|next-frame|previous-frame|resize-.+|select-(?!all$).+|show-only)$/;

/** Keys the layer tree and other composite widgets consume themselves. */
const WIDGET_LOCAL_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "Enter", " ", "l", "L", "h", "H"]);
const WIDGET_SELECTOR = '[role="tree"], [role="slider"], [role="radio"], [role="radiogroup"], [role="tab"], [role="tablist"], [role="listbox"], [role="menu"], [role="menubar"], [role="spinbutton"], [role="combobox"]';
const DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"], dialog, [aria-modal="true"]';

/** A dialog owns the keyboard while it is open anywhere in the document. */
export function isDialogContext(target: EventTarget | null, doc: Document | null = typeof document !== "undefined" ? document : null): boolean {
  // The colour picker belongs to the panel beside it: undo works while it is open (inputGuard keeps its bare keys).
  if (target instanceof Element && !target.closest("[data-editor-popover]") && target.closest(DIALOG_SELECTOR)) return true;
  if (!doc) return false;
  return doc.querySelector('dialog[open], [aria-modal="true"]') !== null;
}

/** Layer tree (and similar composite widgets) keep their own navigation and toggle keys. */
export function isWidgetLocalKey(event: { target: EventTarget | null; key: string; ctrlKey: boolean; metaKey: boolean }): boolean {
  if (event.ctrlKey || event.metaKey) return false;
  if (!(event.target instanceof Element) || !event.target.closest(WIDGET_SELECTOR)) return false;
  return WIDGET_LOCAL_KEYS.has(event.key);
}

/** Keymap for a freshly selected profile. Overrides are dropped: they were made against another base. */
export function selectProfile(profile: SelectableKeymapProfile): KeymapPreference {
  return profile === "default" ? DEFAULT_KEYMAP : { profile, overrides: {} };
}

/**
 * Keymap after binding `combo` (null = unbound) to `id`. `defaultShortcut` is the binding in the
 * active profile's own table (see profileBinding); a value equal to it drops the override. No
 * overrides left means the plain profile again (Custom collapses to LayoutHero Default).
 */
export function withOverride(
  keymap: KeymapPreference,
  id: string,
  defaultShortcut: string | null,
  combo: string | null,
): KeymapPreference {
  const overrides: Record<string, string | null> = keymap.profile !== "default" ? { ...keymap.overrides } : {};
  if (combo === defaultShortcut) delete overrides[id];
  else overrides[id] = combo;
  const base = keymap.profile === "custom" ? "default" : keymap.profile;
  if (Object.keys(overrides).length === 0) return base === "default" ? DEFAULT_KEYMAP : { profile: base, overrides: {} };
  return { profile: base === "default" ? "custom" : base, overrides };
}
