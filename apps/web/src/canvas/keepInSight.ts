/**
 * Scrolls the boxes around a row just enough to show it. `scrollIntoView` does the same, but the browser then also
 * begins the next Tab at that row, so on a page that nobody touched yet the first Tab would miss the skip links.
 */
export function keepInSight(row: HTMLElement | null): void {
  for (let box = row?.parentElement ?? null; row && box; box = box.parentElement) {
    const style = window.getComputedStyle(box);
    if (!/auto|scroll/.test(style.overflowY)) continue;
    // A layer list that scrolls on its own stands below the open page outline: what is around it stays where it is.
    const ownList = box.classList.contains("lh-layer-tree-wrap");
    if (box.scrollHeight <= box.clientHeight) {
      if (ownList) return;
      continue;
    }
    const line = row.getBoundingClientRect();
    const edge = box.getBoundingClientRect().top + box.clientTop;
    // What stands fixed over the ends of the box has its place in the padding of the scroll.
    const top = edge + (parseFloat(style.scrollPaddingTop) || 0);
    const bottom = edge + box.clientHeight - (parseFloat(style.scrollPaddingBottom) || 0);
    if (line.top < top) box.scrollTop -= top - line.top;
    else if (line.bottom > bottom) box.scrollTop += Math.min(line.bottom - bottom, line.top - top);
    if (ownList) return;
  }
}
