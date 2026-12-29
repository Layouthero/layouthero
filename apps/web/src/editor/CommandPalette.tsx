import * as React from "react";
import { Search } from "lucide-react";
import {
  COMMAND_GROUP_ORDER, commandGroup, formatShortcut, namedCommands, searchCommands, type CommandGroupId, type EditorCommand,
} from "./commands.ts";
import { CommandIcon } from "./commandIcons.tsx";
import { EditorDialog } from "./EditorDialog.tsx";
import { useI18n } from "../i18n/index.ts";

export interface CommandPaletteProps {
  open: boolean;
  commands: readonly EditorCommand[];
  /** How many layers are selected: with some, the commands for them come first. */
  selected?: number;
  /** The components that the words find, as commands that insert them; asked only when there are words. */
  findComponents?: ((query: string) => readonly EditorCommand[]) | undefined;
  onClose: () => void;
}

const GROUP_KEYS = {
  best: "command.group.best",
  recent: "command.group.recent",
  selection: "command.group.selection",
  tools: "command.group.tools",
  edit: "command.group.edit",
  project: "command.group.project",
  view: "command.group.view",
  panels: "command.group.panels",
  components: "command.group.components",
} as const;

interface PaletteGroup {
  id: CommandGroupId | "best" | "recent" | "selection" | "components";
  commands: EditorCommand[];
}

/** What people do with chosen layers, most used first. */
const FOR_SELECTION = ["update-component", "edit-component", "auto-layout", "create-component", "group", "frame-selection", "duplicate", "move-to-page", "copy-style", "fit-selection"];
/** The tools have their buttons and letters in sight all the time, so in the palette they come last. */
const GROUP_ORDER = [...COMMAND_GROUP_ORDER.filter((id) => id !== "tools"), "tools" as const];
const RECENT_COUNT = 4;
/** Commands run from the palette, the last one first. Kept while the app is open. */
let recentIds: readonly string[] = [];

function groupCommands(
  commands: readonly EditorCommand[],
  first: { best: readonly string[]; recent: readonly string[]; selection: boolean },
  components: readonly EditorCommand[],
): PaletteGroup[] {
  const taken = new Set<string>();
  const pick = (ids: readonly string[], most: number) => {
    const found = ids.flatMap((id) => commands.find((command) => command.id === id && command.available && !taken.has(id)) ?? []).slice(0, most);
    for (const { id } of found) taken.add(id);
    return found;
  };
  const top: PaletteGroup[] = [
    { id: "best", commands: pick(first.best, first.best.length) },
    { id: "recent", commands: pick(first.recent, RECENT_COUNT) },
    { id: "selection", commands: first.selection ? pick(FOR_SELECTION, FOR_SELECTION.length) : [] },
    // After what the words name exactly: a person who types the name of a component wants it.
    { id: "components", commands: [...components] },
  ];
  // In a group, what can be done now comes before what cannot.
  return [
    ...top,
    ...GROUP_ORDER.map((id) => ({
      id,
      commands: commands.filter((command) => commandGroup(command.id) === id && !taken.has(command.id)).sort((a, b) => Number(b.available) - Number(a.available)),
    })),
  ].filter((group) => group.commands.length > 0);
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, commands, selected = 0, findComponents, onClose }) => {
  const [query, setQuery] = React.useState("");
  const { t } = useI18n();
  /** The place the arrow keys or the mouse chose; null: nobody has yet. */
  const [active, setActive] = React.useState<number | null>(null);
  const listId = React.useId();
  // A search shows every match in its own group, so that the same words always give the same list. What it names comes first.
  const groups = groupCommands(
    searchCommands(commands, query),
    query.trim() === "" ? { best: [], recent: recentIds, selection: selected > 0 } : { best: namedCommands(commands, query).map(({ id }) => id), recent: [], selection: false },
    open && query.trim() !== "" ? (findComponents?.(query) ?? []) : [],
  );
  // Arrow keys follow the visual order (grouped), not the registry order.
  const ordered = groups.flatMap((group) => group.commands);
  // Enter begins at a command that can be run, also when one that cannot stands above it.
  const bounded = Math.max(0, active === null ? ordered.findIndex((command) => command.available) : Math.min(active, ordered.length - 1));
  const activeOption = ordered[bounded];
  const activeOptionId = activeOption ? `${listId}-${activeOption.id}` : undefined;

  React.useEffect(() => {
    if (!open) {
      setQuery("");
      setActive(null);
    }
  }, [open]);

  React.useEffect(() => {
    if (!open || !activeOptionId) return;
    document.getElementById(activeOptionId)?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeOptionId]);

  const execute = (command: EditorCommand | undefined) => {
    if (!command || !command.available) return;
    command.run();
    if (command.id !== "palette") {
      recentIds = [command.id, ...recentIds.filter((id) => id !== command.id)].slice(0, RECENT_COUNT);
      onClose();
    }
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (ordered.length > 0) setActive((bounded + 1) % ordered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (ordered.length > 0) setActive((bounded - 1 + ordered.length) % ordered.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      execute(ordered[bounded]);
    }
  };

  return (
    <EditorDialog open={open} title={t("command.palette")} onClose={onClose} onKeyDown={onKeyDown} className="lh-editor-dialog--palette">
      <div className="lh-command-palette">
        <h2>{t("command.palette")}</h2>
        <Search className="lh-command-search-icon" size={16} aria-hidden="true" />
        <input
          data-autofocus
          className="lh-command-search"
          role="searchbox"
          aria-label={t("command.searchAria")}
          placeholder={t("command.searchAria")}
          aria-controls={listId}
          aria-activedescendant={activeOptionId}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(null);
          }}
        />
        {ordered.length === 0 ? (
          <p role="status" className="lh-command-empty">{t("command.noResults", { query: query.trim() })}</p>
        ) : (
          <ul id={listId} className="lh-command-list lh-palette-list" role="listbox" aria-label={t("command.palette")}>
            {groups.map((group) => {
              const headingId = `${listId}-group-${group.id}`;
              return (
                <li key={group.id} role="presentation" className="lh-palette-group">
                  <div id={headingId} className="lh-palette-group-title" role="presentation">
                    {t(GROUP_KEYS[group.id])}
                  </div>
                  <ul role="group" aria-labelledby={headingId} className="lh-palette-group-list">
                    {group.commands.map((command) => {
                      const optionId = `${listId}-${command.id}`;
                      const reasonId = `${optionId}-reason`;
                      const shortcut = formatShortcut(command.shortcut ?? command.keyHint ?? null);
                      const reason = !command.available
                        ? command.unavailableReason
                        : command.shortcutConflict
                          ? t("command.shortcutConflictShort")
                          : null;
                      return (
                        <li key={command.id} role="presentation">
                          <div
                            id={optionId}
                            role="option"
                            aria-label={command.label}
                            aria-selected={ordered[bounded] === command}
                            aria-disabled={command.available ? undefined : true}
                            aria-describedby={reason ? reasonId : undefined}
                            className="lh-command-option"
                            onClick={() => execute(command)}
                            onMouseMove={() => setActive(ordered.indexOf(command))}
                          >
                            <i className="lh-command-icon" aria-hidden="true">
                              <CommandIcon id={command.id} />
                            </i>
                            <span className="lh-command-label">{command.label}</span>
                            {reason ? (
                              <span id={reasonId} className="lh-command-reason">
                                {reason}
                              </span>
                            ) : null}
                            {shortcut ? <kbd className="lh-keycap">{shortcut}</kbd> : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}
        {ordered.length === 0 ? null : (
          <p className="lh-palette-foot">
            <span>{t("command.found", { count: ordered.length })}</span>
            <span className="lh-palette-keys" aria-hidden="true">
              <kbd className="lh-keycap">↑</kbd>
              <kbd className="lh-keycap">↓</kbd>
              <kbd className="lh-keycap">↵</kbd>
            </span>
          </p>
        )}
      </div>
    </EditorDialog>
  );
};
