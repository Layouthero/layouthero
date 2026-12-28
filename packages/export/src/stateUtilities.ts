// 0.3.8: the rules of the looks as Tailwind variants. A layer takes all of its rules as classes or none: a plain
// rule of the style sheet wins over every class, so one left there would hide the others.
import type { StateRule } from "./stateRules";
import type { ExportControl } from "./controlStates";
import type { ExportContext } from "./types";

const VARIANT = { hover: "hover", focus: "focus-visible", pressed: "active", disabled: "disabled" } as const;

export interface StateUtilities {
  /** The classes of one layer for the looks; `plain` names the properties its own rule of the style sheet sets. */
  classes: (id: string, plain: ReadonlySet<string>, context: ExportContext, utility: (property: string, value: string) => string | null) => string[];
  /** The rules that no class holds. */
  left: (rules: readonly StateRule[]) => StateRule[];
}

/** Whether a rule of the style sheet for `plain` sets what `property` sets, or a part of it. */
const meets = (plain: ReadonlySet<string>, property: string): boolean =>
  [...plain].some((other) => other === property || other.startsWith(`${property}-`) || property.startsWith(`${other}-`));

export function stateUtilities(): StateUtilities {
  const taken = new Set<StateRule>();
  const groups = new Map<string, string>();
  const group = (control: ExportControl): string => {
    let name = groups.get(control.id);
    if (!name) groups.set(control.id, (name = `lh-g${groups.size + 1}`));
    return name;
  };

  return {
    left: (rules) => rules.filter((rule) => !taken.has(rule)),
    classes: (id, plain, context, utility) => {
      const looks = context.looks;
      if (!looks) return [];
      // A control whose layers change with it is what their `group-*` variants look up to.
      const control = looks.controls.get(id);
      const held = control && looks.rules.some((rule) => rule.element !== id && rule.when.some((item) => item.control.id === id));
      const out = held ? [`group/${group(control)}`] : [];

      const own = looks.rules.filter((rule) => rule.element === id && rule.suffix === "");
      if (own.length === 0 || context.ranged?.(id)) return out;
      const written: string[] = [];
      for (const rule of own) {
        const [only, more] = rule.when;
        // One control in one state, at every width: what a variant can say.
        if (!only || more || rule.range || only.state === "rest") return out;
        const native = looks.native(only.control);
        const off = native ? "disabled" : "aria-disabled";
        const state = only.state === "disabled" ? off : VARIANT[only.state];
        // A control without a disabled look must still not answer the pointer once it is disabled.
        const guarded = only.state !== "disabled" && !only.control.states.includes("disabled");
        const prefix =
          only.control.id === id
            ? `${guarded ? `not-${off}:` : ""}${state}:`
            : `${guarded ? `group-not-${off}/${group(only.control)}:` : ""}group-${state}/${group(only.control)}:`;
        for (const [property, value] of rule.lines) {
          // A variable of a token stands in the style sheet, and a name with `_` would be read as a space.
          if (meets(plain, property) || property.includes("_") || value.includes("var(")) return out;
          const name = utility(property, value);
          if (!name) return out;
          written.push(`${prefix}${name}`);
        }
      }
      for (const rule of own) taken.add(rule);
      return [...out, ...written];
    },
  };
}
