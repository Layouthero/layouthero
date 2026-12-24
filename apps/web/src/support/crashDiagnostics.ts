// SE07 — the app side of the consent-gated crash report (packages/provider/src/crashReport.ts).
// Nothing is sent: there is no intake address. A report leaves the app only as a file the person
// saves. What is kept after consent lives in localStorage under one key (data-flow record
// "diagnostics"); withdrawing consent removes it.
import { createCrashReportBuilder, redactCrashText, type CrashReport } from "@layouthero/provider";
import { currentBuildVersion } from "../product/buildIdentity";
import { readAppVersion } from "../offline/version";
import { createCheckpointRepository } from "../storage/index";
import type { ViewScope } from "../components/viewSafeMode";

export const CRASH_REPORTS_STORAGE_KEY = "layouthero:crash-reports-v1";
export const MAX_KEPT_CRASH_REPORTS = 5;
const MAX_MESSAGE = 300;
const MAX_FRAMES = 30;
/** Keys whose values are written by people; any string with a space counts too. */
const CONTENT_KEY = /^(name|title|text|content|label|alt|value|description|goal|audience|notes|summary|body|placeholder)$/i;

export interface CrashReportFile {
  format: "layouthero-crash-report";
  formatVersion: 1;
  sent: false;
  id: string;
  capturedAt: string;
  appVersion: string;
  view: ViewScope;
  errorName: string;
  message: string;
  stack: string;
}

export interface CrashReportDraft {
  report: CrashReportFile;
  /** Exactly what is shown and exactly what is saved. */
  text: string;
  fileName: string;
}

const openContent = new Map<string, () => unknown>();

/** Lets reports and the support form remove the open project's names and texts. */
export function rememberProjectContent(projectId: string, read: () => unknown): void {
  openContent.set(projectId, read);
}

export function forgetRememberedContent(): void {
  openContent.clear();
}

function collectStrings(value: unknown, key: string, out: Set<string>, seen: Set<object>): void {
  if (typeof value === "string") {
    const text = value.trim();
    if (text.length >= 3 && (CONTENT_KEY.test(key) || /\s/.test(text))) out.add(text);
    return;
  }
  if (!value || typeof value !== "object" || seen.has(value) || ArrayBuffer.isView(value)) return;
  seen.add(value);
  const entries: Iterable<[unknown, unknown]> =
    value instanceof Map ? value.entries() : value instanceof Set ? Array.from(value, (item) => ["", item]) : Object.entries(value);
  for (const [childKey, child] of entries) {
    collectStrings(child, Array.isArray(value) ? key : String(childKey), out, seen);
  }
}

/** Every project title on this device plus the content of the projects opened in this tab, longest first. */
export async function sensitiveNames(): Promise<{ names: string[]; complete: boolean }> {
  const out = new Set<string>();
  let complete = true;
  for (const read of openContent.values()) {
    try {
      collectStrings(read(), "", out, new Set());
    } catch {
      complete = false;
    }
  }
  let repository: ReturnType<typeof createCheckpointRepository> | null = null;
  try {
    repository = createCheckpointRepository();
    const listed = await repository.list();
    if (!listed.ok) complete = false;
    else for (const project of listed.value) if (project.title.trim().length >= 3) out.add(project.title.trim());
  } catch {
    complete = false;
  } finally {
    await repository?.close();
  }
  return { names: [...out].sort((a, b) => b.length - a.length), complete };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Text a person typed: known names, secrets and paths go; their own quoting and links stay. */
export function redactTyped(value: string, names: readonly string[]): string {
  let out = value;
  for (const name of names) out = out.replace(new RegExp(escapeRegExp(name), "gi"), "[REDACTED_NAME]");
  // The shared patterns know the usual roots; this takes any other absolute path (not part of a URL).
  return redactCrashText(out, names).replace(/(?<![\w.:/\]])\/(?:[\w.@-]+\/)+[\w.@-]*/g, "[REDACTED_PATH]");
}

/** Free text of an error: quoted passages and addresses go as well, because they often carry content. */
export function scrubText(value: string, names: readonly string[]): string {
  let out = value;
  for (const name of names) out = out.replace(new RegExp(escapeRegExp(name), "gi"), "[REDACTED_NAME]");
  out = out
    .replace(/"[^"\n]*"|“[^”\n]*”|„[^”“\n]*[”“]|«[^»\n]*»|`[^`\n]*`|(?<![\p{L}\p{N}])'[^'\n]*'(?![\p{L}\p{N}])/gu, "[REDACTED_TEXT]")
    .replace(/\b(?:https?|file|blob|data):[^\s)]*/gi, "[REDACTED_URL]");
  return redactTyped(out, names);
}

/** Only call sites survive from a stack: function name, script file name, line and column. */
export function scrubStack(stack: string): string {
  const frames: string[] = [];
  for (const line of stack.split("\n")) {
    const match = /^\s*(?:at\s+)?(?:async\s+)?(?:([\w$.<>[\] ]*?)\s*(?:\(|@))?((?:https?|file|blob|webpack-internal):[^\s()]*|\/[^\s()]*|[A-Za-z]:\\[^\s()]*):(\d+):(\d+)\)?\s*$/.exec(line);
    if (!match) continue;
    const file = match[2]!.split(/[?#]/)[0]!.split(/[/\\]/).pop() || "script";
    frames.push(`at ${match[1]?.trim() || "(anonymous)"} (${file}:${match[3]}:${match[4]})`);
    if (frames.length === MAX_FRAMES) break;
  }
  return frames.join("\n");
}

function readKept(): CrashReportFile[] {
  try {
    const raw = localStorage.getItem(CRASH_REPORTS_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as { reports?: CrashReportFile[] }) : null;
    return Array.isArray(parsed?.reports) ? parsed.reports : [];
  } catch {
    return [];
  }
}

export function keptCrashReports(): CrashReportFile[] {
  return readKept();
}

const builder = createCrashReportBuilder({
  appVersion: `${currentBuildVersion()} (${readAppVersion()})`,
  idFactory: () => `crash-${crypto.randomUUID().slice(0, 8)}`,
});

/** Builds the report a person is about to read. Nothing is stored yet. */
export async function draftCrashReport(error: Error, view: ViewScope): Promise<CrashReportDraft> {
  const { names, complete } = await sensitiveNames();
  // If the names could not be read, the free text cannot be checked, so it is left out.
  const captured: CrashReport = builder.capture(
    {
      name: scrubText(error.name || "Error", names),
      message: complete ? scrubText(error.message, names).slice(0, MAX_MESSAGE) : "[OMITTED]",
      stack: scrubStack(error.stack ?? ""),
    },
    { sensitiveNames: names },
  );
  const report: CrashReportFile = {
    format: "layouthero-crash-report",
    formatVersion: 1,
    sent: false,
    id: captured.id,
    capturedAt: captured.capturedAt,
    appVersion: captured.appVersion,
    view,
    errorName: captured.errorName,
    message: captured.message,
    stack: captured.stack,
  };
  return { report, text: `${JSON.stringify(report, null, 2)}\n`, fileName: `layouthero-${report.id}.json` };
}

/** The person has read the content and agreed: keep it on this device. False if storage refused. */
export function keepCrashReport(draft: CrashReportDraft): boolean {
  builder.grantConsent();
  builder.approveSend(draft.report.id);
  try {
    const reports = [...readKept().filter((entry) => entry.id !== draft.report.id), draft.report];
    localStorage.setItem(CRASH_REPORTS_STORAGE_KEY, JSON.stringify({ reports: reports.slice(-MAX_KEPT_CRASH_REPORTS) }));
    return true;
  } catch {
    return false;
  }
}

/** Closing the preview without agreeing drops the draft. */
export function discardCrashDraft(id: string): void {
  builder.cancelSend(id);
}

/** Withdraws consent and deletes what was kept. False if the stored copy could not be removed. */
export function withdrawCrashConsent(): boolean {
  builder.withdrawConsent();
  try {
    localStorage.removeItem(CRASH_REPORTS_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}
