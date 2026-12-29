import * as React from "react";
import { RotateCcw, Search, X } from "lucide-react";
import { Button } from "../components/Button.tsx";
import { useI18n } from "../i18n/index.ts";
import { setKeymap, useKeymap, useNudge } from "../preferences.ts";
import {
  KEYMAP_ENTRIES,
  checkRebind,
  formatShortcut,
  needsNoSelection,
  stripBindingHint,
} from "./commands.ts";
import {
  SELECTABLE_PROFILES,
  eventToCombo,
  profileBinding,
  resolveBinding,
  selectProfile,
  withOverride,
  type SelectableKeymapProfile,
} from "./keymap.ts";
import { NudgeSettings } from "./NudgeSettings.tsx";
import { keymapGroup, type KeymapGroup } from "./keymapGroups.ts";

type Notice = { kind: "ok" | "error"; text: string };

/** The two columns of the list, about equally long. A group is never split between them. */
const KEYMAP_COLUMNS: ReadonlyArray<readonly KeymapGroup[]> = [["tools", "layers", "arrows"], ["view", "edit"]];

/** UX09: device-level keymap settings (profile LayoutHero Default + Custom overrides). */
export const KeymapSettings: React.FC = () => {
  const { t } = useI18n();
  const keymap = useKeymap();
  // The labels of the arrow keys name the chosen steps.
  useNudge();
  const [capturing, setCapturing] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<Notice | null>(null);
  const [query, setQuery] = React.useState("");
  /** Over fifty keys: every group says how many it holds and opens on demand. A search opens what it finds. */
  const [openGroups, setOpenGroups] = React.useState<ReadonlySet<KeymapGroup>>(new Set());
  const headingId = React.useId();

  const rows = KEYMAP_ENTRIES.map((entry) => {
    const binding = resolveBinding(entry.id, entry.defaultShortcut, keymap);
    const label = stripBindingHint(t(entry.label, entry.labelParams?.()));
    return {
      ...entry,
      /** Binding in the active profile's own table; overrides are measured against it. */
      defaultShortcut: profileBinding(keymap.profile, entry.id, entry.defaultShortcut),
      name: needsNoSelection(entry.id, binding) ? t("help.keys.nothingSelected", { name: label }) : label,
      binding,
    };
  });
  const profileLabel = (id: "default" | "figma" | "sketch" | "custom") =>
    t(id === "figma" ? "prefs.keys.profileFigma" : id === "sketch" ? "prefs.keys.profileSketch" : "prefs.keys.profileDefault");
  const rowsRef = React.useRef(rows);
  rowsRef.current = rows;
  const keymapRef = React.useRef(keymap);
  keymapRef.current = keymap;

  React.useEffect(() => {
    if (capturing === null) return;
    const id = capturing;
    const onKey = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setCapturing(null);
        return;
      }
      const combo = eventToCombo(event);
      if (!combo) return;
      const current = rowsRef.current;
      const row = current.find((item) => item.id === id);
      if (!row) return;
      const shown = formatShortcut(combo) ?? combo;
      const check = checkRebind(id, combo, current.map((item) => ({ id: item.id, shortcut: item.binding })));
      if (!check.ok) {
        setCapturing(null);
        if (check.reason === "conflict") {
          const other = check.otherIds.map((otherId) => current.find((item) => item.id === otherId)?.name ?? otherId).join(", ");
          setNotice({ kind: "error", text: t("prefs.keys.conflict", { shortcut: shown, other }) });
        } else {
          const key =
            check.kind === "pen"
              ? "prefs.keys.reservedPen"
              : check.kind === "accessibility"
                ? "prefs.keys.reservedAccessibility"
                : "prefs.keys.reservedBrowser";
          setNotice({ kind: "error", text: t(key, { shortcut: shown }) });
        }
        return;
      }
      setKeymap(withOverride(keymapRef.current, id, row.defaultShortcut, combo));
      setCapturing(null);
      setNotice({ kind: "ok", text: t("prefs.keys.saved", { shortcut: shown, name: row.name }) });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [capturing, t]);

  // The keys give way to a sentence while a new combination is awaited; afterwards the keyboard is back on them.
  const listRef = React.useRef<HTMLDivElement>(null);
  const captured = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (capturing === null && captured.current !== null) {
      listRef.current?.querySelector<HTMLElement>(`[data-command-id="${CSS.escape(captured.current)}"] .lh-keymap-key`)?.focus();
    }
    captured.current = capturing;
  }, [capturing]);

  const untouched = Object.keys(keymap.overrides).length === 0;
  const custom = keymap.profile === "custom" || Object.keys(keymap.overrides).length > 0;
  const wanted = query.trim().toLocaleLowerCase();
  const shown = wanted === ""
    ? rows
    : rows.filter((row) => `${row.name} ${row.binding ? formatShortcut(row.binding) : ""}`.toLocaleLowerCase().includes(wanted));
  const columns = KEYMAP_COLUMNS
    .map((column) => column.map((group) => ({ group, rows: shown.filter((row) => keymapGroup(row.id) === group) })).filter((entry) => entry.rows.length > 0))
    .filter((column) => column.length > 0);

  // A command can be without its key because the person gave that key to another one: only what they set is a change.
  const isChanged = (row: (typeof rows)[number]) => keymap.profile !== "default" && Object.prototype.hasOwnProperty.call(keymap.overrides, row.id);
  const changedIn = (list: typeof rows) => list.filter(isChanged).length;

  return (
    <article className="lh-setting-card" data-testid="keymap-settings">
      <h2 className="lh-settings-section-title">{t("prefs.keys.title")}</h2>
      <p>{t("prefs.keys.body")}</p>
      <div className="lh-keymap-bar">
        <label className="lh-keymap-search">
          <span className="lh-sr-only">{t("prefs.keys.search")}</span>
          <Search size={14} aria-hidden="true" />
          <input type="search" value={query} placeholder={t("prefs.keys.search")} autoComplete="off" data-testid="keymap-search" onChange={(event) => setQuery(event.target.value)} />
        </label>
        <label className="lh-keymap-profile">
          <span>{t("prefs.keys.profileSelect")}</span>
          <select
            id="keymap-profile-select"
            data-testid="keymap-profile-select"
            value={keymap.profile === "custom" ? "default" : keymap.profile}
            onChange={(event) => {
              const next = event.target.value as SelectableKeymapProfile;
              setKeymap(selectProfile(next));
              setNotice({ kind: "ok", text: t("prefs.keys.profileSwitched", { profile: profileLabel(next) }) });
            }}
          >
            {SELECTABLE_PROFILES.map((id) => (
              <option key={id} value={id}>
                {profileLabel(id)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {/* The list above names the profile; the sentence is worth seeing only when the person changed something. */}
      <p className={custom ? "lh-hint" : "lh-sr-only"} data-testid="keymap-profile">
        {t("prefs.keys.profile", {
          profile: keymap.profile === "custom" ? t("prefs.keys.profileCustom") : profileLabel(keymap.profile),
        })}
        {keymap.profile === "figma" || keymap.profile === "sketch"
          ? Object.keys(keymap.overrides).length > 0
            ? ` ${t("prefs.keys.profileWithChanges")}`
            : ""
          : ""}
      </p>
      {notice ? (
        <p
          className={notice.kind === "error" ? "lh-projects-banner lh-editor-alert" : "lh-editor-note"}
          role={notice.kind === "error" ? "alert" : "status"}
          data-testid="keymap-notice"
        >
          {notice.text}
        </p>
      ) : null}
      {columns.length === 0 ? <p className="lh-hint" role="status">{t("prefs.keys.none", { query: query.trim() })}</p> : null}
      <div ref={listRef} className="lh-keymap-groups" role="group" aria-label={t("prefs.keys.listAria")}>
        {columns.map((column) => (
          <div key={column[0]!.group}>
            {column.map(({ group, rows: list }) => (
              <details
                key={group}
                aria-label={t(`prefs.keys.group.${group}`)}
                open={wanted !== "" || openGroups.has(group)}
                onToggle={(event) => {
                  const { open } = event.currentTarget;
                  if (wanted === "" && open !== openGroups.has(group)) setOpenGroups((before) => new Set(open ? [...before, group] : [...before].filter((item) => item !== group)));
                }}
              >
                <summary>
                  <h3>{t(`prefs.keys.group.${group}`)}</h3>
                  <span className="lh-keymap-count">
                    {changedIn(list) > 0 ? t("prefs.keys.changed", { count: changedIn(list) }) : list.length}
                  </span>
                </summary>
                {group === "arrows" ? <NudgeSettings /> : null}
                <ul>
                  {list.map((row) => {
                    const isCapturing = capturing === row.id;
                    const changed = isChanged(row);
                    return (
                      <li key={row.id} data-command-id={row.id} data-changed={changed || undefined}>
                        <span className="lh-keymap-name">{row.name}</span>
                        {isCapturing ? (
                          <>
                            <span role="status" className="lh-keymap-capture">{t("prefs.keys.capture", { name: row.name })}</span>
                            <Button variant="ghost" size="compact" onClick={() => setCapturing(null)}>
                              {t("prefs.keys.cancel")}
                            </Button>
                          </>
                        ) : (
                          <>
                            {changed ? (
                              <Button
                                variant="ghost"
                                size="compact"
                                className="lh-project-tool"
                                aria-label={t("prefs.keys.resetAria", { name: row.name })}
                                title={t("prefs.keys.reset")}
                                onClick={() => {
                                  setKeymap(withOverride(keymap, row.id, row.defaultShortcut, row.defaultShortcut));
                                  setNotice({ kind: "ok", text: t("prefs.keys.resetOne", { name: row.name }) });
                                }}
                              >
                                <RotateCcw size={14} aria-hidden="true" />
                              </Button>
                            ) : null}
                            {row.binding !== null ? (
                              <Button
                                variant="ghost"
                                size="compact"
                                className="lh-project-tool lh-keymap-clear"
                                aria-label={t("prefs.keys.clearAria", { name: row.name })}
                                title={t("prefs.keys.clear")}
                                onClick={() => {
                                  setKeymap(withOverride(keymap, row.id, row.defaultShortcut, null));
                                  setNotice({ kind: "ok", text: t("prefs.keys.cleared", { name: row.name }) });
                                }}
                              >
                                <X size={14} aria-hidden="true" />
                              </Button>
                            ) : null}
                            <button
                              type="button"
                              className="lh-keymap-key"
                              aria-label={t("prefs.keys.rebindAria", { name: row.name })}
                              aria-describedby={`${headingId}-${row.id}`}
                              title={t("prefs.keys.rebind")}
                              onClick={() => {
                                setNotice(null);
                                setCapturing(row.id);
                              }}
                            >
                              {row.binding ? (
                                <kbd id={`${headingId}-${row.id}`} data-testid={`keymap-binding-${row.id}`}>{formatShortcut(row.binding)}</kbd>
                              ) : (
                                <span id={`${headingId}-${row.id}`} data-testid={`keymap-binding-${row.id}`}>{t("prefs.keys.unbound")}</span>
                              )}
                            </button>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </details>
            ))}
          </div>
        ))}
      </div>
      <div className="lh-setting-row lh-keymap-foot">
        <div className="lh-setting-row-text">
          <h3>{t("prefs.keys.resetTitle")}</h3>
          <p>{t(untouched ? "prefs.keys.resetNothing" : "prefs.keys.resetBody")}</p>
        </div>
        <div className="lh-setting-row-control">
          <Button
            variant="ghost"
            size="comfortable"
            disabled={untouched}
            title={untouched ? t("prefs.keys.resetNothing") : undefined}
            onClick={() => {
              setKeymap(selectProfile(keymap.profile === "custom" ? "default" : keymap.profile));
              setNotice({ kind: "ok", text: t("prefs.keys.resetAllDone") });
            }}
          >
            {t("prefs.keys.resetAll")}
          </Button>
        </div>
      </div>
    </article>
  );
};
