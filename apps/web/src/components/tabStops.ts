const FOCUSABLE = "button, a[href], input, select, textarea, summary, [tabindex]";
/** Safari's Tab passes over buttons, links, switches and lists unless the person asked the system for more. These it never passes over. */
const EVERYWHERE =
  "input:not([type=button], [type=submit], [type=reset], [type=checkbox], [type=radio], [type=range], [type=color], [type=file]), textarea, [tabindex]:not(button, a, input, select, summary)";

/** Inside a folded part only its own summary can take the focus. */
function folded(element: Element): boolean {
  const details = element.closest("details:not([open])");
  return details !== null && !(element.matches("summary") && element.parentElement === details && !details.parentElement?.closest("details:not([open])"));
}

/** An element the style sheet hides takes no focus. jsdom has no layout and shows everything. */
const shown = (element: HTMLElement): boolean => typeof element.checkVisibility !== "function" || element.checkVisibility({ visibilityProperty: true });

/** What Tab can come to inside `root`, in order. */
export function tabStops(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) => element.tabIndex >= 0 && !element.matches(":disabled") && !element.closest("[hidden], [inert]") && !folded(element) && shown(element),
  );
}

/** Tab goes to one radio button of a group: the chosen one. */
function passedOver(item: HTMLElement, active: Element | null): boolean {
  if (!(item instanceof HTMLInputElement) || item.type !== "radio" || !item.name || item.checked) return false;
  const group = Array.from(item.ownerDocument.querySelectorAll<HTMLInputElement>("input[type=radio]")).filter((radio) => radio.name === item.name && radio.form === item.form);
  return group.some((radio) => radio.checked || radio === active);
}

/**
 * Keeps Tab inside `root`. While a stop lies ahead that every browser goes to, the browser moves the focus. Else it
 * could leave (Safari would pass over the last buttons, to the page behind or to its address bar), so the next stop
 * gets the focus here, and after the last one the first.
 */
export function keepTab(event: KeyboardEvent, root: HTMLElement): void {
  if (event.key !== "Tab" || event.defaultPrevented) return;
  const stops = tabStops(root);
  const active = root.ownerDocument.activeElement;
  const inside = active !== null && active !== root && root.contains(active);
  const side = event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  const ahead = inside ? stops.filter((item) => item !== active && active.compareDocumentPosition(item) & side && !passedOver(item, active)) : [];
  if (ahead.some((item) => item.matches(EVERYWHERE))) return;
  event.preventDefault();
  const from = ahead.length > 0 ? ahead : stops;
  ((event.shiftKey ? from[from.length - 1] : from[0]) ?? root).focus();
}
