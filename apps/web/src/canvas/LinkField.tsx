// The link field: Address, Page, or Place on a page, shared by a layer and by the chosen
// part of a text. One commit per change; the picker is a portal in `document.body`.
import * as React from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Unlink } from "lucide-react";
import { parseLinkTarget, type Document, type LayerLink } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { layerLabel, pageLabel } from "../i18n/shownName.ts";
import { Fieldset } from "../components/Fieldset.tsx";
import { useStateOf } from "../components/useStateOf.ts";
import { useMediaQuery } from "../components/useMediaQuery.ts";
import { addressRefusalKey, describeLinkTarget, filterPlaceTargets, isBrokenTarget, kindOfTarget, nestedRefusal, normalizeLinkAddress, placeTargets, type LinkKind, type PlaceTarget } from "./linkFieldLogic.ts";

export type { LinkKind };

/** A row for a pointer and one for a finger. */
const ROW = 32;
const TOUCH_ROW = 44;
const ROWS_SHOWN = 7;
/** What stands around the rows: the padding of the window, and the search field with its gap. */
const AROUND = 14;
const SEARCH = 40;
/** A pause this long in the page list starts the typed beginning again. */
const TYPE_AHEAD_MS = 500;

export const LinkField: React.FC<{
  document: Document;
  /** The link as it is now: `undefined` when the layer or the part has none. */
  value: LayerLink | null | undefined;
  disabled?: boolean;
  /** The layer this link belongs to, for nesting refusals. */
  nodeId?: string;
  /** True when the layer is inside a component: it may not link to a layer. */
  inComponent?: boolean;
  onCommit: (value: LayerLink | null) => void;
}> = ({ document, value, disabled = false, nodeId, inComponent = false, onCommit }) => {
  const { t } = useI18n();
  const [mode, setMode] = React.useState<LinkKind>(() => kindOfTarget(value?.to ?? "") ?? "address");
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const [picker, setPicker] = React.useState<"page" | "place" | null>(null);
  const [newTab, setNewTab] = React.useState(value?.new_tab === true);
  // Only an address is written here. A page or a place is stored as an internal target, which no one typed
  // and no visitor sees: the field stays empty under its hint, and nothing is stored until something is typed.
  const kind = value ? kindOfTarget(value.to) : null;
  const addressText = mode === "address" && value && kind !== "page" && kind !== "node" ? value.to : "";
  const [addressDraft, setAddressDraft] = useStateOf(addressText, addressText);
  const [anchor, setAnchor] = React.useState<{ top?: number; bottom?: number; left: number; width: number } | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const rowRef = React.useRef<HTMLDivElement | null>(null);
  const touch = useMediaQuery("(pointer: coarse)", false);
  const rowHeight = touch ? TOUCH_ROW : ROW;
  const listboxRef = React.useRef<HTMLDivElement | null>(null);
  const searchRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    const kind = kindOfTarget(value?.to ?? "");
    if (kind) setMode(kind);
    setNewTab(value?.new_tab === true);
    // A refusal is about what was typed over the link as it was.
    setRefusal(null);
  }, [value?.to, value?.new_tab]);

  React.useEffect(() => {
    if (picker === "page") listboxRef.current?.focus();
    if (picker === "place") searchRef.current?.focus();
  }, [picker]);

  const closePicker = React.useCallback(() => {
    setPicker(null);
    triggerRef.current?.focus();
  }, []);

  React.useEffect(() => {
    if (!picker) return;
    const outside = (event: PointerEvent) => {
      if (!(event.target as Element).closest("[data-link-picker]")) setPicker(null);
    };
    window.document.addEventListener("pointerdown", outside, true);
    return () => window.document.removeEventListener("pointerdown", outside, true);
  }, [picker]);

  /** Said before the press, when a link around or inside another link or button is already set up. */
  const nestedMessage = (nested: ReturnType<typeof nestedRefusal>): string =>
    !nested
      ? ""
      : nested.holder === "linkOrButton"
        ? t("link.refused.linkOrButton", { name: nested.otherName })
        : t(nested.role === "outer" ? "link.refused.nestedOuter" : "link.refused.nestedInner", { name: nested.otherName });
  const prePressRefusal = nodeId ? nestedRefusal(document, nodeId) : null;

  const guard = (to: string): boolean => {
    const kind = kindOfTarget(to);
    if (kind === "node" && inComponent) {
      setRefusal(t("link.refused.inComponent"));
      return false;
    }
    if (nodeId) {
      const nested = nestedRefusal(document, nodeId);
      if (nested) {
        setRefusal(nestedMessage(nested));
        return false;
      }
    }
    return true;
  };

  const commitTarget = (to: string, extra: Partial<LayerLink> = {}): void => {
    if (!guard(to)) return;
    setRefusal(null);
    onCommit({ to, ...extra });
  };

  const commitAddress = (): void => {
    // What stands in the field is judged anew: the saved address put back is not refused.
    setRefusal(null);
    if (addressDraft === addressText) return;
    const typed = addressDraft;
    const normalized = normalizeLinkAddress(typed);
    if (normalized === value?.to && value?.new_tab === (newTab ? true : undefined)) { setAddressDraft(addressText); return; }
    const parsed = parseLinkTarget(normalized);
    if (!parsed.ok) {
      setRefusal(t(`link.refused.${addressRefusalKey(parsed.error)}`));
      return;
    }
    if (parsed.kind !== "address") {
      commitTarget(parsed.value);
      return;
    }
    if (value?.to === normalized && value?.new_tab === (newTab ? true : undefined)) return;
    if (!guard(normalized)) return;
    setRefusal(null);
    onCommit({ to: normalized, ...(newTab ? { new_tab: true as const } : {}) });
  };

  const toggleNewTab = (): void => {
    if (!value || kindOfTarget(value.to) !== "address") return;
    const next = !newTab;
    setNewTab(next);
    onCommit({ to: value.to, ...(next ? { new_tab: true as const } : {}) });
  };

  const openPicker = (kind: "page" | "place", trigger: HTMLButtonElement): void => {
    setMode(kind === "place" ? "node" : "page");
    if (kind === "place" && inComponent) {
      setRefusal(t("link.refused.inComponent"));
      return;
    }
    triggerRef.current = trigger;
    setPicker(kind);
  };

  // The list stands under the field it fills, or above it where there is no room below.
  React.useLayoutEffect(() => {
    if (!picker || !rowRef.current) return;
    const rect = rowRef.current.getBoundingClientRect();
    const width = Math.min(Math.max(rect.width, picker === "place" ? 280 : 200), window.innerWidth - 16);
    const count = picker === "place" ? placeTargets(document).filter((entry) => entry.id !== nodeId).length : document.manifest.pages.length;
    const rows = Math.min(Math.max(count, 1), ROWS_SHOWN);
    const height = rows * rowHeight + AROUND + (picker === "place" ? SEARCH : 0);
    // Above the field it is held by its lower edge, so that it stays there while a search makes it shorter.
    const place = rect.bottom + 4 + height <= window.innerHeight - 8
      ? { top: rect.bottom + 4 }
      : rect.top - 4 - height >= 8 ? { bottom: window.innerHeight - rect.top + 4 } : { top: Math.max(8, window.innerHeight - height - 8) };
    setAnchor({ ...place, left: Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8), width });
  }, [picker, document, nodeId, rowHeight]);

  // A link that may not be made cannot be typed or chosen either; one that is there can be changed and taken away.
  const barred = disabled || (prePressRefusal !== null && !value);
  const kindButtons = (["address", "page", "place"] as const).map((kind) => (
    <button
      key={kind}
      type="button"
      {...(kind === "place" ? { "aria-label": t("link.kind.place") } : {})}
      aria-pressed={mode === (kind === "place" ? "node" : kind)}
      disabled={barred}
      onClick={(event) => {
        setRefusal(null);
        if (kind === "address") setMode("address");
        else openPicker(kind, event.currentTarget);
      }}
    >
      {t(kind === "place" ? "link.kind.placeShort" : `link.kind.${kind}`)}
    </button>
  ));
  const described = value ? describeLinkTarget(document, value.to) : null;
  /** The page or the place the link leads to, in the words of the field; null when it leads elsewhere or nowhere. */
  const chosen =
    described?.kind === "page" && mode === "page" && !described.broken
      ? pageLabel(described.name)
      : described?.kind === "node" && mode === "node" && !described.broken
        ? t("link.placeOnPage", { name: described.name, page: described.pageName })
        : null;
  const elsewhere = described && kindOfTarget(value!.to) !== mode
    ? described.kind === "page" && !described.broken
      ? t("link.currentPage", { name: described.name })
      : described.kind === "node" && !described.broken
        ? t("link.currentPlace", { name: described.name, page: described.pageName })
        : described.kind === "address"
          ? t("link.current", { target: described.url })
          : null
    : null;

  const pickerPortal = picker && typeof window !== "undefined" ? createPortal(
    <div
      data-link-picker
      className="lh-link-picker"
      style={anchor ?? undefined}
    >
      {picker === "page" ? (
        <PickerListbox
          ref={listboxRef}
          label={t("link.pickPage")}
          items={document.manifest.pages.map((page) => ({ id: page.id.value, name: pageLabel(page.name) }))}
          current={value?.to.startsWith("page:") ? value.to.slice(5) : undefined}
          rowHeight={rowHeight}
          onPick={(id) => { closePicker(); commitTarget(`page:${id}`); }}
          onClose={closePicker}
        />
      ) : (
        <PlacePicker
          document={document}
          excludeId={nodeId}
          searchRef={searchRef}
          listboxRef={listboxRef}
          rowHeight={rowHeight}
          onPick={(target) => { closePicker(); commitTarget(`node:${target.id}`); }}
          onClose={closePicker}
          onBackToSearch={() => searchRef.current?.focus()}
        />
      )}
    </div>,
    window.document.body,
  ) : null;

  return (
    <Fieldset className="lh-link-field" data-testid="link-field" disabled={disabled}>
      <legend className="lh-sr-only">{t("link.title")}</legend>
      <div className="lh-segmented lh-link-kinds" role="group" aria-label={t("link.title")}>
        {kindButtons}
      </div>
      <div className="lh-link-row" ref={rowRef}>
      {mode === "address" ? (
        <label className="lh-link-address">
          <span className="lh-sr-only">{t("link.address.label")}</span>
          <input
            type="text"
            className="lh-inspector-input"
            data-testid="link-address"
            aria-label={t("link.address.label")}
            placeholder={t("link.address.placeholder")}
            value={addressDraft}
            disabled={barred}
            aria-invalid={refusal !== null || undefined}
            onChange={(event) => setAddressDraft(event.currentTarget.value)}
            onBlur={commitAddress}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              commitAddress();
            }}
          />
        </label>
      ) : (
        <button
          type="button"
          className="lh-inspector-input lh-link-choice"
          data-testid="link-choice"
          data-empty={chosen === null || undefined}
          aria-haspopup="listbox"
          aria-expanded={picker !== null}
          title={chosen ?? undefined}
          disabled={barred}
          onClick={(event) => { setRefusal(null); openPicker(mode === "page" ? "page" : "place", event.currentTarget); }}
        >
          <span>{chosen ?? t(mode === "page" ? "link.pickPage" : "link.pickPlace")}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      )}
        {value ? (
          <button type="button" className="lh-inspector-button lh-inspector-button--icon lh-surface-tool" data-testid="link-remove" aria-label={t("link.remove")} title={t("link.remove")} disabled={disabled} onClick={() => { setRefusal(null); onCommit(null); }}>
            <Unlink size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {elsewhere ? <p className="lh-inspector-hint">{elsewhere}</p> : null}
      {mode === "address" && value && kindOfTarget(value.to) === "address" ? (
        <div className="lh-inspector-toggle">
          <label>
            <input type="checkbox" role="switch" data-testid="link-new-tab" checked={newTab} disabled={disabled} onChange={toggleNewTab} />
            {t("link.newTab")}
          </label>
        </div>
      ) : null}
      {value && isBrokenTarget(document, value.to) ? <p className="lh-field-error" role="status">{`${t("link.broken")} ${t("link.brokenBody")}`}</p> : null}
      {prePressRefusal ? <p className="lh-inspector-hint" role="status">{nestedMessage(prePressRefusal)}</p> : null}
      {refusal ? <p className="lh-field-error" role="status">{refusal}</p> : null}
      {pickerPortal}
    </Fieldset>
  );
};

const PickerListbox = React.forwardRef<HTMLDivElement, {
  label: string;
  items: readonly { id: string; name: string }[];
  /** The page the link leads to now. */
  current?: string | undefined;
  rowHeight: number;
  onPick: (id: string) => void;
  onClose: () => void;
}>(({ label, items, current, rowHeight, onPick, onClose }, ref) => {
  const [active, setActive] = React.useState(() => Math.max(0, items.findIndex((item) => item.id === current)));
  const id = React.useId();
  const activeId = items[active] ? `${id}-${active}` : undefined;
  React.useEffect(() => {
    if (activeId) window.document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);
  const typed = React.useRef({ text: "", timer: 0 });
  React.useEffect(() => () => window.clearTimeout(typed.current.timer), []);
  /** Marks the page whose name begins with what was typed; one letter pressed again goes to the next such page. */
  const typeAhead = (letter: string) => {
    window.clearTimeout(typed.current.timer);
    const text = typed.current.text + letter.toLocaleLowerCase();
    typed.current = { text, timer: window.setTimeout(() => { typed.current.text = ""; }, TYPE_AHEAD_MS) };
    const letters = [...text];
    const repeated = letters.every((entry) => entry === letters[0]);
    const wanted = repeated ? letters[0]! : text;
    const from = repeated ? active + 1 : active;
    for (let step = 0; step < items.length; step += 1) {
      const index = (from + step) % items.length;
      if (items[index]!.name.trim().toLocaleLowerCase().startsWith(wanted)) {
        setActive(index);
        return;
      }
    }
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    // A typed letter, also one made with Option or AltGr; not a space before the first letter.
    const letter = [...event.key].length === 1 && !event.metaKey && (!event.ctrlKey || event.altKey) && (event.key !== " " || typed.current.text !== "");

    if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => Math.min(index + 1, items.length - 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
    else if (event.key === "Enter") { event.preventDefault(); const item = items[active]; if (item) onPick(item.id); }
    else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
    // The letters belong to the list: they do not choose a tool behind it.
    else if (letter) { event.preventDefault(); event.stopPropagation(); typeAhead(event.key); }
  };
  return (
    <div ref={ref} tabIndex={0} role="listbox" aria-label={label} aria-activedescendant={activeId} className="lh-link-listbox" style={{ maxHeight: ROWS_SHOWN * rowHeight }} onKeyDown={onKeyDown}>
      {items.map((item, index) => (
        <div
          key={item.id}
          id={`${id}-${index}`}
          role="option"
          aria-selected={item.id === current}
          className="lh-link-option"
          style={{ height: rowHeight }}
          data-active={index === active || undefined}
          onMouseEnter={() => setActive(index)}
          // Keep the focus in the list; only the click picks, so a touch tap lands on the choice.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPick(item.id)}
        >
          <span>{item.name}</span>
        </div>
      ))}
    </div>
  );
});

const PlacePicker: React.FC<{
  document: Document;
  excludeId?: string;
  rowHeight: number;
  searchRef: React.RefObject<HTMLInputElement | null>;
  listboxRef: React.RefObject<HTMLDivElement | null>;
  onPick: (target: PlaceTarget) => void;
  onClose: () => void;
  onBackToSearch: () => void;
}> = ({ document, excludeId, rowHeight, searchRef, listboxRef, onPick, onClose, onBackToSearch }) => {
  const { t } = useI18n();
  const listHeight = ROWS_SHOWN * rowHeight;
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const [scrollTop, setScrollTop] = React.useState(0);
  const targets = React.useMemo(
    () => filterPlaceTargets(placeTargets(document).filter((entry) => entry.id !== excludeId), query),
    [document, excludeId, query],
  );
  const shown = targets.slice(Math.max(0, Math.floor(scrollTop / rowHeight) - 2), Math.floor(scrollTop / rowHeight) + Math.ceil(listHeight / rowHeight) + 3);
  const scrollTo = (index: number) => {
    const top = index * rowHeight;
    setScrollTop((current) => {
      const next = top < current || top + rowHeight > current + listHeight ? Math.max(0, top - listHeight / 2 + rowHeight) : current;
      if (listboxRef.current) listboxRef.current.scrollTop = next;
      return next;
    });
  };
  const move = (delta: number) => {
    const next = Math.min(Math.max(active + delta, 0), Math.max(targets.length - 1, 0));
    setActive(next);
    scrollTo(next);
  };
  return (
    <>
      <input
        ref={searchRef}
        type="text"
        role="combobox"
        aria-expanded={targets.length > 0}
        aria-controls="lh-link-place-list"
        aria-activedescendant={targets.length > 0 ? `lh-link-place-option-${active}` : undefined}
        className="lh-inspector-input lh-link-search"
        aria-label={t("link.search")}
        placeholder={t("link.search")}
        value={query}
        onChange={(event) => { setQuery(event.currentTarget.value); setActive(0); setScrollTop(0); }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") { event.preventDefault(); move(1); }
          else if (event.key === "ArrowUp") { event.preventDefault(); move(-1); }
          else if (event.key === "Enter") { event.preventDefault(); const target = targets[active]; if (target) onPick(target); }
          else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
        }}
      />
      <div
        ref={listboxRef}
        id="lh-link-place-list"
        tabIndex={0}
        role="listbox"
        aria-label={t("link.pickPlace")}
        className="lh-link-listbox lh-link-listbox--virtual"
        style={{ height: Math.min(listHeight, Math.max(targets.length, 1) * rowHeight) }}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") { event.preventDefault(); const next = Math.min(active + 1, targets.length - 1); setActive(next); scrollTo(next); }
          else if (event.key === "ArrowUp") { event.preventDefault(); const next = Math.max(active - 1, 0); setActive(next); scrollTo(next); }
          else if (event.key === "Enter") { event.preventDefault(); const target = targets[active]; if (target) onPick(target); }
          else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onBackToSearch(); }
        }}
      >
        {targets.length === 0 ? <p className="lh-link-none">{t("link.noResults")}</p> : null}
        <div style={{ height: targets.length * rowHeight, position: "relative" }}>
          {shown.map((target) => {
            const index = targets.indexOf(target);
            return (
              <div
                key={target.id}
                id={`lh-link-place-option-${index}`}
                role="option"
                aria-selected={index === active}
                className="lh-link-option lh-link-option--place"
                data-active={index === active || undefined}
                style={{ position: "absolute", top: index * rowHeight, left: 0, right: 0, height: rowHeight }}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onPick(target)}
              >
                <span>{layerLabel(target.name)}</span>
                <span className="lh-link-option-page">{pageLabel(target.pageName)}</span>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
};
