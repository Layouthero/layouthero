/**
 * Conditions of use, measured on a page in a real browser (package 6): what is cut or lies on
 * something else, contrast, names of controls, the mark of focus, size of touch targets.
 * Every function runs inside the page, so each one holds all it needs.
 */
import type { Page } from "playwright";

export interface Fault {
  kind: "sideways" | "cut" | "outside" | "overlap" | "contrast" | "edge" | "name" | "touch" | "focus";
  what: string;
}

/** How many things were looked at: a check that found nothing to look at proves nothing. */
export interface Measured {
  faults: Fault[];
  texts: number;
  controls: number;
  /** Texts over a picture: no one number can be given for them. */
  overPicture: number;
}

export async function measurePage(page: Page, options: { touch?: boolean } = {}): Promise<Measured> {
  return page.evaluate(({ touch }) => {
    const faults: Array<{ kind: "sideways" | "cut" | "outside" | "overlap" | "contrast" | "edge" | "name" | "touch" | "focus"; what: string }> = [];
    const seen = new Set<string>();
    const add = (kind: (typeof faults)[number]["kind"], what: string) => {
      if (seen.has(`${kind}${what}`)) return;
      seen.add(`${kind}${what}`);
      faults.push({ kind, what });
    };
    const root = document.documentElement;
    const over = root.scrollWidth - root.clientWidth;
    if (over > 1) add("sideways", `page scrolls sideways by ${over}px`);
    // The content scrolls inside main, so main is the page for the person who reads it.
    const main = document.querySelector("main");
    const mainOver = main && /auto|scroll/.test(getComputedStyle(main).overflowX) ? main.scrollWidth - main.clientWidth : 0;
    if (mainOver > 1) add("sideways", `main scrolls sideways by ${mainOver}px`);
    // A panel is read downwards: what is wider than it stands with its end under the edge of the panel.
    for (const panel of document.querySelectorAll("aside, aside *, [role=dialog], [role=dialog] *")) {
      const wider = panel.scrollWidth - panel.clientWidth;
      const style = getComputedStyle(panel);
      if (wider < 2 || panel.clientWidth < 60 || !/auto|scroll/.test(style.overflowY) || !/auto|scroll/.test(style.overflowX)) continue;
      if (/^(PRE|TEXTAREA)$/.test(panel.tagName) || panel.querySelector(":scope > table, :scope > pre")) continue;
      add("sideways", `${panel.tagName.toLowerCase()}.${String(panel.className).split(" ")[0]} is ${wider}px narrower than what it holds`);
    }
    const down = root.scrollHeight - root.clientHeight;
    if (down > 1 && main && /auto|scroll|hidden/.test(getComputedStyle(main).overflowY)) add("outside", `the window itself scrolls down by ${down}px, under its own bars`);

    const short = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, 48);
    const label = (el: Element) => {
      const cls = typeof el.className === "string" ? el.className.split(" ").filter(Boolean).slice(0, 2).join(".") : "";
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}[${short(el.getAttribute("aria-label") || el.textContent || el.getAttribute("name") || el.id || (el as HTMLInputElement).labels?.[0]?.textContent || el.getAttribute("type"))}]`;
    };
    const shown = (el: Element) => {
      if (el.closest("[hidden], [inert], .lh-sr-only, .lh-skip-link")) return false;
      const holder = el.closest("summary") ? el.closest("summary")!.parentElement!.parentElement : el;
      if (holder?.closest("details:not([open])")) return false;
      for (let at: Element | null = el; at; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.display === "none" || style.opacity === "0") return false;
        if (at === el && style.visibility !== "visible") return false;
        // Hidden for the eye only: a box of one point, or one that is clipped away.
        if (style.position === "absolute" && (style.clipPath === "inset(50%)" || style.clip === "rect(0px, 0px, 0px, 0px)")) return false;
      }
      return true;
    };

    // --- colours
    const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
    const colours = new Map<string, number[]>();
    const rgba = (css: string): number[] => {
      let value = colours.get(css);
      if (!value) {
        pen.clearRect(0, 0, 1, 1);
        pen.fillStyle = "#000";
        pen.fillStyle = css;
        pen.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
        value = [r!, g!, b!, a! / 255];
        colours.set(css, value);
      }
      return value;
    };
    const on = (top: number[], alpha: number, under: number[]) => under.map((v, i) => (i === 3 ? 1 : top[i]! * alpha + v * (1 - alpha)));
    const light = (c: number[]) => {
      const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: number[], b: number[]) => {
      const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    const opacity = (el: Element) => {
      let value = 1;
      for (let at: Element | null = el; at; at = at.parentElement) value *= Number(getComputedStyle(at).opacity);
      return value;
    };
    /** The colour under an element, or null when a picture or a gradient lies there. */
    const under = (el: Element, x: number, y: number, self: boolean): number[] | null => {
      const stack = document.elementsFromPoint(x, y);
      let list: Element[] = stack.slice(stack.indexOf(el));
      if (!stack.includes(el)) {
        list = [];
        for (let at: Element | null = el; at; at = at.parentElement) list.push(at);
      }
      if (!self) list = list.slice(1);
      const layers: Array<[number[], number]> = [];
      for (const at of list) {
        if (/^(IMG|CANVAS|VIDEO|IFRAME)$/.test(at.tagName)) return null;
        const style = getComputedStyle(at);
        const colour = rgba(style.backgroundColor);
        if (style.backgroundImage !== "none" && at.tagName !== "SELECT" && at.tagName !== "INPUT") return null;
        const alpha = colour[3]! * opacity(at);
        if (alpha > 0) layers.push([colour, alpha]);
        if (alpha > 0.995) break;
      }
      return layers.reverse().reduce((below, [colour, alpha]) => on(colour, alpha, below), [255, 255, 255, 1]);
    };

    // --- texts
    const texts: Array<{ el: Element; boxes: DOMRect[]; fixed: boolean }> = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const byParent = new Map<Element, Text[]>();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || !node.textContent?.trim() || /^(SCRIPT|STYLE|OPTION|OPTGROUP|TITLE|DESC|NOSCRIPT|TEXTAREA)$/i.test(parent.tagName)) continue;
      byParent.set(parent, [...(byParent.get(parent) ?? []), node as Text]);
    }
    let overPicture = 0;
    for (const [el, nodes] of byParent) {
      if (!shown(el)) continue;
      const disabled = !!el.closest(":disabled, [aria-disabled=true]");
      el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" as ScrollBehavior });
      const boxes = nodes.flatMap((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()].filter((box) => box.width > 1 && box.height > 1);
      });
      if (!boxes.length) continue;
      const style = getComputedStyle(el);
      const told = el.closest("[title]") || el.closest("button, a, [role=tab], [role=menuitem]")?.getAttribute("aria-label");
      let fixed = false;
      let visible = boxes;
      let cut = "";
      let above = "";
      for (let at: Element | null = el; at && at !== root; at = at.parentElement) {
        const s = getComputedStyle(at);
        if (s.position === "fixed" || s.position === "sticky") fixed = true;
        // What lies fixed over the window is cut by its own box, not by the parents it was written in.
        const loose = above === "fixed" && s.transform === "none" && s.filter === "none" && s.contain === "none";
        if (!loose) above = s.position;
        if (loose || (s.overflowX === "visible" && s.overflowY === "visible")) continue;
        if (at === document.body) continue;
        const clip = at.getBoundingClientRect();
        const scrolls = (value: string) => value === "auto" || value === "scroll";
        for (const box of visible) {
          const wide = Math.max(clip.left - box.left, box.right - clip.right);
          const tall = s.overflowY === "visible" ? 0 : Math.max(clip.top - box.top - 2, box.bottom - clip.bottom - 2);
          if (!cut && !scrolls(s.overflowX) && wide > 1.5) cut = `${label(el)} is cut by ${Math.round(wide)}px at the side`;
          if (!cut && !scrolls(s.overflowY) && tall > 1.5) cut = `${label(el)} is cut by ${Math.round(tall)}px at the top or bottom`;
        }
        visible = visible
          .map((box) => {
            const left = Math.max(box.left, clip.left);
            const top = Math.max(box.top, clip.top);
            return new DOMRect(left, top, Math.min(box.right, clip.right) - left, Math.min(box.bottom, clip.bottom) - top);
          })
          .filter((box) => box.width > 1 && box.height > 1);
      }
      if (cut && !told) add("cut", cut);
      if (!visible.length) continue;
      for (const box of visible) if (box.left < -1 || box.right > root.clientWidth + 1) add("outside", `${label(el)} leaves the screen (${Math.round(box.left)}..${Math.round(box.right)})`);
      const holder = el.closest("button, .lh-button, .lh-tag, .lh-chip, th, td");
      if (holder && holder !== el.closest(".lh-sr-only")) {
        const outer = holder.getBoundingClientRect();
        for (const box of visible) if (box.left < outer.left - 1.5 || box.right > outer.right + 1.5 || box.top < outer.top - 3 || box.bottom > outer.bottom + 3) add("outside", `${label(el)} leaves its ${label(holder)}`);
      }
      const page = visible.map((box) => new DOMRect(box.x + scrollX, box.y + scrollY, box.width, box.height));
      texts.push({ el, boxes: page, fixed });
      // A sample shows how two colors of the project look together; the verdict stands beside it in words.
      if (disabled || el.closest(".lh-contrast-sample")) continue;
      const first = visible[0]!;
      const x = first.left + first.width / 2;
      const y = first.top + first.height / 2;
      const below = under(el, x, y, true);
      if (!below) {
        overPicture += 1;
        continue;
      }
      const colour = rgba(style.color);
      const got = ratio(on(colour, colour[3]! * opacity(el), below), below);
      const size = Number.parseFloat(style.fontSize);
      const need = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
      if (got < need - 0.005) add("contrast", `${label(el)} ${got.toFixed(2)} of ${need}`);
    }

    // --- texts on texts: measured again in one state of the page, so scrolling does not move them apart
    window.scrollTo(0, 0);
    const still = texts.filter((text) => !text.fixed).map((text) => {
      const boxes: DOMRect[] = [];
      for (const node of byParent.get(text.el)!) {
        const range = document.createRange();
        range.selectNodeContents(node);
        boxes.push(...range.getClientRects());
      }
      let clip = { left: -1e9, top: -1e9, right: 1e9, bottom: 1e9 };
      for (let at: Element | null = text.el; at && at !== document.body && at !== main; at = at.parentElement) {
        const s = getComputedStyle(at);
        if (s.overflowX === "visible" && s.overflowY === "visible") continue;
        const box = at.getBoundingClientRect();
        clip = { left: Math.max(clip.left, box.left), top: Math.max(clip.top, box.top), right: Math.min(clip.right, box.right), bottom: Math.min(clip.bottom, box.bottom) };
      }
      return { el: text.el, boxes: boxes.map((b) => ({ left: Math.max(b.left, clip.left), top: Math.max(b.top, clip.top), right: Math.min(b.right, clip.right), bottom: Math.min(b.bottom, clip.bottom) })).filter((b) => b.right - b.left > 1 && b.bottom - b.top > 1) };
    });
    for (let i = 0; i < still.length; i += 1) {
      for (let j = i + 1; j < still.length; j += 1) {
        const [a, b] = [still[i]!, still[j]!];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        // A window or a menu lies over the page on purpose.
        const layer = (el: Element) => {
          for (let at: Element | null = el; at && at !== document.body; at = at.parentElement) {
            const s = getComputedStyle(at);
            if (at.matches("[role=dialog], [role=menu], [popover], dialog") || (/absolute|fixed/.test(s.position) && s.zIndex !== "auto" && rgba(s.backgroundColor)[3]! > 0.99)) return at;
          }
          return null;
        };
        if (layer(a.el) !== layer(b.el)) continue;
        // What main holds may lie past its edge, under the bars around it.
        if (!!main?.contains(a.el) !== !!main?.contains(b.el)) continue;
        for (const p of a.boxes) for (const q of b.boxes) {
          const w = Math.min(p.right, q.right) - Math.max(p.left, q.left);
          const h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
          if (w > 3 && h > 5) add("overlap", `${label(a.el)} on ${label(b.el)} (${Math.round(w)}×${Math.round(h)}px)`);
        }
      }
    }

    // --- controls
    const controls = [...document.querySelectorAll<HTMLElement>("button, a[href], input:not([type=hidden]), select, textarea, summary, [role=tab], [role=menuitem], [role=button], [role=slider], [role=switch], [contenteditable=true]")].filter(shown);
    const nameOf = (el: HTMLElement): string => {
      const by = el.getAttribute("aria-labelledby");
      if (by) return by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
      const own = el.getAttribute("aria-label")?.trim();
      if (own) return own;
      const labels = (el as HTMLInputElement).labels;
      if (labels?.length) return [...labels].map((l) => l.textContent).join(" ").trim();
      const inner = [el.matches("input, select, textarea") ? "" : el.textContent, ...[...el.querySelectorAll("img[alt], [aria-label]")].map((at) => at.getAttribute("alt") ?? at.getAttribute("aria-label"))].join(" ").trim();
      return inner || el.title.trim();
    };
    const measure = document.createElement("canvas").getContext("2d")!;
    let counted = 0;
    for (const el of controls) {
      el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" as ScrollBehavior });
      const box = el.getBoundingClientRect();
      if (!nameOf(el)) add("name", `${label(el)} has no name`);
      const native = el as HTMLInputElement;
      const boxLabel = native.labels?.[0] ?? null;
      if (box.width <= 2 || box.height <= 2) continue;
      counted += 1;
      const style = getComputedStyle(el);
      // What a list shows, and what a field asks for, fits in it.
      if (el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && el.placeholder && !el.value)) {
        const text = el instanceof HTMLSelectElement ? (el.selectedOptions[0]?.textContent ?? "") : el.placeholder;
        measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const room = el.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
        const wide = measure.measureText(text.trim()).width;
        if (wide > room + 2 && !el.title) add("cut", `${label(el)} shows “${short(text)}” ${Math.round(wide)}px wide in ${Math.round(room)}px`);
      }
      // The edge of a field to write in is its only sign, so it needs 3:1.
      if (el.matches("input:not([type=range]):not([type=color]):not([type=file]), textarea") && !el.matches(":disabled") && style.appearance === "none" && Number.parseFloat(style.borderTopWidth) > 0) {
        const outside = under(el, box.left + box.width / 2, box.top + box.height / 2, false);
        const edge = rgba(style.borderTopColor);
        if (outside && edge[3]! > 0) {
          const got = ratio(on(edge, edge[3]! * opacity(el), outside), outside);
          if (got < 2.995) add("edge", `${label(el)} edge ${got.toFixed(2)} of 3`);
        }
      }
      if (!touch || el.matches(":disabled, [aria-disabled=true]")) continue;
      // A link inside a sentence keeps the height of its line.
      if (el.tagName === "A" && style.display === "inline" && short(el.parentElement?.textContent) !== short(el.textContent)) continue;
      const target = boxLabel && boxLabel.getBoundingClientRect().height > box.height ? boxLabel.getBoundingClientRect() : box;
      if (target.width >= 43.5 && target.height >= 43.5) continue;
      const mine = (x: number, y: number) => {
        const hit = document.elementFromPoint(x, y);
        return !!hit && (el.contains(hit) || hit.closest("label")?.control === el);
      };
      const cx = target.left + target.width / 2;
      const cy = target.top + target.height / 2;
      const wide = target.width >= 43.5 || (mine(cx - 21, cy) && mine(cx + 21, cy));
      const tall = target.height >= 43.5 || (mine(cx, cy - 21) && mine(cx, cy + 21));
      if (!wide || !tall) add("touch", `${label(el)} ${Math.round(target.width)}×${Math.round(target.height)}`);
    }
    for (const img of document.querySelectorAll("img:not([alt])")) if (shown(img)) add("name", `${label(img)} picture without alt`);
    window.scrollTo(0, 0);
    return { faults, texts: texts.length, controls: counted, overPicture };
  }, options);
}

/** Walks the page with Tab: every stop has to be on the screen, uncovered, and marked so that it can be seen. */
export async function measureFocus(page: Page, limit = 220): Promise<{ faults: Fault[]; stops: number }> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    window.scrollTo(0, 0);
    const look = (el: Element) => [null, "::before", "::after"].map((part) => {
      const s = getComputedStyle(el, part);
      return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderTopColor, s.borderTopWidth, s.backgroundColor].join("|");
    });
    const before = new Map<Element, string[]>();
    for (const el of document.querySelectorAll("body *")) before.set(el, look(el));
    Object.assign(window, { lhFocus: { look, before, met: new Set<Element>() } });
  });
  const faults: Fault[] = [];
  let stops = 0;
  let outOfPage = 0;
  for (let i = 0; i < limit; i += 1) {
    await page.keyboard.press("Tab");
    const result = await page.evaluate(() => {
      const kept = (window as unknown as { lhFocus: { look: (el: Element) => string[]; before: Map<Element, string[]>; met: Set<Element> } }).lhFocus;
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return { end: false, out: true, fault: "" };
      if (kept.met.has(el)) return { end: true, fault: "" };
      kept.met.add(el);
      const cls = typeof el.className === "string" ? el.className.split(" ").filter(Boolean).slice(0, 2).join(".") : "";
      const label = `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}[${(el.getAttribute("aria-label") || el.textContent || el.getAttribute("name") || el.id).replace(/\s+/g, " ").trim().slice(0, 48)}]`;
      const holders: Element[] = [el];
      // A hidden radio or checkbox shows its focus on the label or on the mark next to it.
      for (let at = el.parentElement, n = 0; at && n < 3; at = at.parentElement, n += 1) holders.push(at);
      if (el.nextElementSibling) holders.push(el.nextElementSibling);
      const marked = holders.some((at) => {
        const was = kept.before.get(at);
        const now = kept.look(at);
        return now.some((value, part) => {
          const [style, width] = value.split("|");
          if (was && value === was[part]) return false;
          if (!was) return style !== "none" && Number.parseFloat(width!) >= 1.5;
          const [a, b] = [value.split("|"), was[part]!.split("|")];
          const outline = a[0] !== "none" && Number.parseFloat(a[1]!) >= 1.5 && !/, 0\)$|transparent/.test(a[2]!);
          return outline || a[3] !== b[3] || a[4] !== b[4] || a[5] !== b[5];
        });
      });
      // A tree or a list keeps the focus and shows it on its active row: that row has a ring the other rows do not have.
      const active = document.getElementById(el.getAttribute("aria-activedescendant") ?? "");
      const ring = (at: Element) => kept.look(at)[0]!.split("|").slice(0, 4).join("|");
      const activeMarked = !!active && [...active.parentElement!.children].some((row) => row !== active && row.getAttribute("role") === active.getAttribute("role") && ring(row) !== ring(active));
      if (!marked && !activeMarked) return { end: false, fault: `${label} shows no focus` };
      const holder = active ?? (el.getBoundingClientRect().width > 2 ? el : el.parentElement!);
      const box = holder.getBoundingClientRect();
      if (box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) return { end: false, fault: `${label} has focus off the screen` };
      // A control is looked at in its middle; of a place as large as the canvas, a part in sight is enough.
      const large = box.width > 200 && box.height > 200;
      const covers = [[0.5, 0.5], ...(large ? [[0.02, 0.02], [0.98, 0.02], [0.02, 0.98], [0.98, 0.98], [0.5, 0.2]] : [])].map(([x, y]) => {
        const hit = document.elementFromPoint(Math.min(Math.max(box.left + box.width * x!, 1), innerWidth - 1), Math.min(Math.max(box.top + box.height * y!, 1), innerHeight - 1));
        return hit && !holder.contains(hit) && !hit.contains(holder) && hit.closest("label")?.control !== el ? hit : null;
      });
      const hit = covers[0];
      if (hit && covers.every(Boolean)) return { end: false, fault: `${label} has focus under ${hit.tagName.toLowerCase()}.${String(hit.className).slice(0, 40)}` };
      return { end: false, fault: "" };
    });
    // Tab leaves the page after its last stop and comes back at the first one.
    if ("out" in result && (outOfPage += 1) < 3) continue;
    if (result.end || outOfPage >= 3) break;
    stops += 1;
    if (result.fault) faults.push({ kind: "focus", what: result.fault });
  }
  return { faults, stops };
}
