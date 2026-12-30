// The room of strokes (`layout.space.1`) in CSS. The exported strokes are shadows and outlines, which take no
// room, so the room the engine gives them is written as padding on the frame and as margin on the item, added
// to what these already hold. A width that is a variable stays one, so it follows the mode of the page.
import { innerShare, roomStrokes, STROKE_SIDES, type Node, type StrokeSide } from "@layouthero/core";
import { isFlowChild, isFlowLayout, type FlowLayout } from "./layoutCss";
import type { VariableStroke } from "./surface";

const num = (value: number): string => String(Number(value.toFixed(4)));

/** What one side asks for: the widest width as a number, and the widths that are variables. */
interface Room {
  px: number;
  variables: string[];
}

function roomOf(node: Node, side: StrokeSide, part: "inner" | "outer"): Room {
  const room: Room = { px: 0, variables: [] };
  for (const stroke of roomStrokes<VariableStroke>(node)) {
    if (stroke.sides && !stroke.sides.includes(side)) continue;
    const share = part === "inner" ? innerShare(stroke.align) : 1 - innerShare(stroke.align);
    if (share === 0) continue;
    const variable = stroke.widthVariable;
    if (!variable) room.px = Math.max(room.px, stroke.thickness * share);
    else {
      const value = `var(${variable.name})`;
      const term = variable.unitless ? `calc(${value} * ${num(share)}px)` : share === 1 ? value : `calc(${value} * ${num(share)})`;
      if (!room.variables.includes(term)) room.variables.push(term);
    }
  }
  return room;
}

/** `value` with `room` added to it; `value` itself when there is none. */
function add(value: string, room: Room): string {
  if (room.variables.length === 0 && room.px === 0) return value;
  const terms = room.px > 0 ? [`${num(room.px)}px`, ...room.variables] : room.variables;
  const more = terms.length === 1 ? terms[0]! : `max(${terms.join(", ")})`;
  const number = /^(-?[\d.]+)(px)?$/.exec(value);
  if (!number) return `calc(${value} + ${more})`;
  const base = Number(number[1]);
  if (room.variables.length === 0) return `${num(base + room.px)}px`;
  return base === 0 ? more : `calc(${value} + ${more})`;
}

/**
 * The whole room of `axis` that the margins of an item of `layout` leave, and the strokes outside of it where the
 * layout takes them for space.
 */
export function roomBeside(node: Node, layout: FlowLayout, axis: "width" | "height"): string {
  let taken = 0;
  const variables: string[] = [];
  for (const side of axis === "width" ? (["left", "right"] as const) : (["top", "bottom"] as const)) {
    taken += node.margin?.[side] ?? 0;
    if (layout.strokes_take_space !== true) continue;
    const room = roomOf(node, side, "outer");
    if (room.variables.length === 0) taken += room.px;
    else variables.push(add("0px", room));
  }
  const value = taken === 0 ? "" : ` ${taken > 0 ? "-" : "+"} ${num(Math.abs(taken))}px`;
  return value || variables.length > 0 ? `calc(100%${value}${variables.map((width) => ` - ${width}`).join("")})` : "100%";
}

/** The parts of a CSS value, split at the spaces outside of parentheses. */
function partsOf(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let part = "";
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === " " && depth === 0) {
      if (part) parts.push(part);
      part = "";
    } else part += char;
  }
  if (part) parts.push(part);
  return parts;
}

/** The four sides of a `padding` or `margin` shorthand. */
function sidesOf(value: string): Record<StrokeSide, string> {
  const [top = "0", right = top, bottom = top, left = right] = partsOf(value);
  return { top, right, bottom, left };
}

/** A declaration of a rule; `property` in either writing of CSS (`marginTop`, `margin-top`). */
interface Declaration {
  property: string;
  value: string;
}

const margin = /^margin-?(top|right|bottom|left)?$/i;

/**
 * `lines` of the rule of `node`, with the room of the strokes added to its padding, where it takes its own,
 * and to its margin, where `parent` takes it. Without any, `lines` themselves.
 */
export function withStrokeRoom<T extends Declaration>(lines: T[], node: Node, parent: Node | null): T[] {
  const inner = isFlowLayout(node.layout) && node.layout.strokes_take_space === true;
  const outer = isFlowChild(node, parent) && parent !== null && isFlowLayout(parent.layout) && parent.layout.strokes_take_space === true;
  let out = lines;
  if (inner) {
    const rooms = new Map(STROKE_SIDES.map((side) => [side, roomOf(node, side, "inner")]));
    out = out.map((line) => {
      if (line.property !== "padding") return line;
      const sides = sidesOf(line.value);
      const next = STROKE_SIDES.map((side) => add(sides[side], rooms.get(side)!));
      return next.every((value, i) => value === sides[STROKE_SIDES[i]!]) ? line : { ...line, value: next.join(" ") };
    });
  }
  if (outer) {
    const rooms = new Map(STROKE_SIDES.map((side) => [side, roomOf(node, side, "outer")]));
    if ([...rooms.values()].some((room) => room.px > 0 || room.variables.length > 0)) {
      // What the margins of the rule say now, a longhand over the shorthand before it.
      let sides: Record<StrokeSide, string> = { top: "0", right: "0", bottom: "0", left: "0" };
      for (const line of out) {
        const found = margin.exec(line.property);
        if (!found) continue;
        const side = found[1]?.toLowerCase() as StrokeSide | undefined;
        if (side) sides = { ...sides, [side]: line.value };
        else sides = sidesOf(line.value);
      }
      const value = STROKE_SIDES.map((side) => add(sides[side], rooms.get(side)!)).join(" ");
      let written = false;
      out = out.flatMap((line) => {
        const found = margin.exec(line.property);
        if (!found) return [line];
        if (found[1] || written) return [];
        written = true;
        return [{ ...line, value }];
      });
    }
  }
  return out;
}
