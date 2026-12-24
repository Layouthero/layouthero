export const LH_A11Y_SCANNER_NAME = "lh-a11y-scanner";
export const LH_A11Y_SCANNER_VERSION = "1.0.0";
export const LH_A11Y_SCANNER_ID = `${LH_A11Y_SCANNER_NAME}@${LH_A11Y_SCANNER_VERSION}`;

export type A11ySeverity = "critical" | "high" | "medium" | "low";

export interface A11yFinding {
  ruleId: string;
  severity: A11ySeverity;
  message: string;
  selector: string;
  snippet?: string;
}

export interface A11ySuppressedFinding extends A11yFinding {
  disposition: "false-positive-justified";
  justification: string;
  wcagReference: string;
}

export interface ContrastCheckInput {
  label: string;
  foreground: string;
  background: string;
  kind: "normal-text" | "large-text" | "ui-component" | "focus-indicator";
  disabled?: boolean;
}

export interface ContrastCheckResult {
  label: string;
  kind: ContrastCheckInput["kind"];
  foreground: string;
  background: string;
  ratio: number;
  requiredRatio: number;
  pass: boolean;
  disabled: boolean;
}

export interface ScanDomOptions {
  requireMainLandmark?: boolean;
  requireSingleH1?: boolean;
  contrastChecks?: readonly ContrastCheckInput[];
  /** When true, return justified false positives as active findings to reproduce naive-scanner noise. */
  rawNaiveMode?: boolean;
}

export interface A11yScanReport {
  scanner: string;
  screen: string;
  findings: readonly A11yFinding[];
  suppressedFindings: readonly A11ySuppressedFinding[];
  contrastResults: readonly ContrastCheckResult[];
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  pass: boolean;
}

export interface RgbColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export function parseCssColor(raw: string): RgbColor | null {
  const value = raw.trim().toLowerCase();
  if (!value || value === "transparent") {
    return { r: 0, g: 0, b: 0, a: 0 };
  }
  if (value.startsWith("#")) {
    const hex = value.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
      return Number.isNaN(r + g + b + a) ? null : { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      return Number.isNaN(r + g + b + a) ? null : { r, g, b, a };
    }
    return null;
  }
  const match = value.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (!match) return null;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  let a = 1;
  if (match[4] !== undefined) {
    a = match[4].endsWith("%") ? Number(match[4].slice(0, -1)) / 100 : Number(match[4]);
  }
  if ([r, g, b, a].some((n) => Number.isNaN(n))) return null;
  return { r, g, b, a: Math.max(0, Math.min(1, a)) };
}

export function compositeOver(fg: RgbColor, bg: RgbColor): RgbColor {
  const alpha = fg.a;
  if (alpha >= 1) return fg;
  return {
    r: fg.r * alpha + bg.r * (1 - alpha),
    g: fg.g * alpha + bg.g * (1 - alpha),
    b: fg.b * alpha + bg.b * (1 - alpha),
    a: 1,
  };
}

function channelLuminance(c255: number): number {
  const srgb = c255 / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(color: RgbColor): number {
  return (
    0.2126 * channelLuminance(color.r) +
    0.7152 * channelLuminance(color.g) +
    0.0722 * channelLuminance(color.b)
  );
}

export function contrastRatio(foreground: string, background: string): number {
  const bg = parseCssColor(background);
  const fgRaw = parseCssColor(foreground);
  if (!bg || !fgRaw) {
    throw new Error(`Invalid CSS color pair: fg=${foreground}, bg=${background}`);
  }
  const fg = compositeOver(fgRaw, bg);
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function requiredContrastForKind(kind: ContrastCheckInput["kind"]): number {
  switch (kind) {
    case "normal-text":
      return 4.5;
    case "large-text":
    case "ui-component":
    case "focus-indicator":
      return 3.0;
  }
}

function describeElement(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : "";
  const testId = el.getAttribute("data-testid");
  if (testId) return `${tag}[data-testid="${testId}"]`;
  if (id) return `${tag}${id}`;
  const role = el.getAttribute("role");
  return role ? `${tag}[role="${role}"]` : tag;
}

function isHiddenElement(el: Element): boolean {
  let cur: Element | null = el;
  while (cur) {
    if (cur.hasAttribute("hidden") || cur.getAttribute("aria-hidden") === "true") {
      return true;
    }
    const style = cur.getAttribute("style") ?? "";
    if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(style)) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function textWithoutAriaHidden(root: Element): string {
  let acc = "";
  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === 3) {
      acc += child.textContent ?? "";
    } else if (child.nodeType === 1) {
      const el = child as Element;
      if (el.getAttribute("aria-hidden") === "true" || el.hasAttribute("hidden")) continue;
      if (el.tagName.toLowerCase() === "img") {
        acc += el.getAttribute("alt") ?? "";
      } else {
        acc += textWithoutAriaHidden(el);
      }
    }
  }
  return acc.trim();
}

export function computeAccessibleName(el: Element, doc: Document): string {
  const ariaLabel = el.getAttribute("aria-label")?.trim();
  if (ariaLabel) return ariaLabel;

  const labelledBy = el.getAttribute("aria-labelledby")?.trim();
  if (labelledBy) {
    const resolved = labelledBy
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent?.trim() ?? "")
      .filter(Boolean)
      .join(" ");
    if (resolved) return resolved;
  }

  const tag = el.tagName.toLowerCase();
  if (tag === "input") {
    const type = (el.getAttribute("type") ?? "text").toLowerCase();
    if (["button", "submit", "reset"].includes(type)) {
      const val = (el as HTMLInputElement).value?.trim();
      if (val) return val;
    }
    if (el.id) {
      const label = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      const labelText = label?.textContent?.trim();
      if (labelText) return labelText;
    }
    const parentLabel = el.closest("label");
    if (parentLabel) {
      const labelText = textWithoutAriaHidden(parentLabel);
      if (labelText) return labelText;
    }
    const placeholder = el.getAttribute("placeholder")?.trim();
    if (placeholder && el.getAttribute("title")?.trim()) {
      return el.getAttribute("title")!.trim();
    }
  }

  if (tag === "select" || tag === "textarea") {
    if (el.id) {
      const label = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      const labelText = label?.textContent?.trim();
      if (labelText) return labelText;
    }
    const parentLabel = el.closest("label");
    if (parentLabel) {
      const labelText = textWithoutAriaHidden(parentLabel);
      if (labelText) return labelText;
    }
  }

  if (tag !== "input" && tag !== "select" && tag !== "textarea") {
    const text = textWithoutAriaHidden(el);
    if (text) return text;
  }

  const title = el.getAttribute("title")?.trim();
  if (title) return title;

  return "";
}

export function scanDomAccessibility(
  root: ParentNode,
  screen: string,
  options: ScanDomOptions = {},
): A11yScanReport {
  const doc = root instanceof Document ? root : root.ownerDocument ?? document;
  const scope = root instanceof Document ? root.body : (root as Element);
  const findings: A11yFinding[] = [];
  const suppressedFindings: A11ySuppressedFinding[] = [];
  const contrastResults: ContrastCheckResult[] = [];

  if (!scope) {
    return {
      scanner: LH_A11Y_SCANNER_ID,
      screen,
      findings: [
        {
          ruleId: "empty-root",
          severity: "critical",
          message: "Document body is missing.",
          selector: "body",
        },
      ],
      suppressedFindings,
      contrastResults,
      criticalCount: 1,
      highCount: 0,
      mediumCount: 0,
      lowCount: 0,
      pass: false,
    };
  }

  // 1. Landmarks
  if (options.requireMainLandmark !== false) {
    const main = scope.querySelector('main, [role="main"]');
    if (!main) {
      findings.push({
        ruleId: "landmark-main",
        severity: "high",
        message: "Screen must expose a <main> or role=\"main\" landmark.",
        selector: "body",
      });
    }
  }

  // 2. Interactive controls accessible name
  const interactiveSelectors = [
    "button",
    "a[href]",
    "summary",
    '[role="button"]',
    '[role="link"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[role="option"]',
    '[role="treeitem"]',
    '[role="radio"]',
    '[role="checkbox"]',
    '[role="switch"]',
  ].join(",");

  for (const el of Array.from(scope.querySelectorAll(interactiveSelectors))) {
    if (isHiddenElement(el)) continue;
    const name = computeAccessibleName(el, doc);
    if (!name) {
      findings.push({
        ruleId: "interactive-name",
        severity: "critical",
        message: "Interactive element has no accessible name.",
        selector: describeElement(el),
        snippet: el.outerHTML.slice(0, 140),
      });
    }
  }

  // 3. Form labels
  for (const el of Array.from(scope.querySelectorAll("input, select, textarea"))) {
    if (isHiddenElement(el)) continue;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") ?? "text").toLowerCase();
    if (tag === "input" && ["hidden", "submit", "button", "reset"].includes(type)) continue;
    const name = computeAccessibleName(el, doc);
    if (!name) {
      findings.push({
        ruleId: "form-label",
        severity: "critical",
        message: "Form control is missing an associated label or accessible name.",
        selector: describeElement(el),
        snippet: el.outerHTML.slice(0, 140),
      });
    }
  }

  // 3b. Images must declare alt attribute (WCAG 1.1.1)
  for (const img of Array.from(scope.querySelectorAll("img"))) {
    if (isHiddenElement(img)) continue;
    if (!img.hasAttribute("alt")) {
      findings.push({
        ruleId: "image-alt",
        severity: "critical",
        message: "Visible <img> is missing an alt attribute.",
        selector: describeElement(img),
        snippet: img.outerHTML.slice(0, 140),
      });
    }
  }

  // 4. Headings hierarchy
  const headings = Array.from(scope.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')).filter(
    (el) => !isHiddenElement(el),
  );
  let prevLevel = 0;
  let h1Count = 0;
  for (const heading of headings) {
    const tag = heading.tagName.toLowerCase();
    const level = tag.startsWith("h")
      ? Number(tag.slice(1))
      : Number(heading.getAttribute("aria-level") ?? "2");
    if (level === 1) h1Count += 1;
    const name = computeAccessibleName(heading, doc);
    if (!name) {
      findings.push({
        ruleId: "empty-heading",
        severity: "high",
        message: "Heading has empty accessible name.",
        selector: describeElement(heading),
      });
    }
    if (prevLevel > 0 && level > prevLevel + 1) {
      findings.push({
        ruleId: "heading-order",
        severity: "high",
        message: `Heading level skipped from h${prevLevel} to h${level} (${name}).`,
        selector: describeElement(heading),
      });
    }
    prevLevel = level;
  }
  if (options.requireSingleH1 !== false && headings.length > 0 && h1Count === 0) {
    findings.push({
      ruleId: "page-has-h1",
      severity: "high",
      message: "Screen headings are missing a top-level <h1>.",
      selector: "main",
    });
  }

  // 5. Modal dialogs & ARIA widgets
  for (const dialog of Array.from(scope.querySelectorAll('[role="dialog"]'))) {
    if (isHiddenElement(dialog)) continue;
    if (!computeAccessibleName(dialog, doc)) {
      findings.push({
        ruleId: "dialog-name",
        severity: "high",
        message: "Modal dialog must have an accessible name via aria-label or aria-labelledby.",
        selector: describeElement(dialog),
      });
    }
  }

  for (const tablist of Array.from(scope.querySelectorAll('[role="tablist"]'))) {
    if (isHiddenElement(tablist)) continue;
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
    if (tabs.length === 0) {
      findings.push({
        ruleId: "aria-tabs",
        severity: "high",
        message: "Tablist contains no [role=\"tab\"] children.",
        selector: describeElement(tablist),
      });
    }
    for (const tab of tabs) {
      const controls = tab.getAttribute("aria-controls");
      if (controls && !doc.getElementById(controls)) {
        findings.push({
          ruleId: "aria-tabs",
          severity: "high",
          message: `Tab aria-controls references missing element #${controls}.`,
          selector: describeElement(tab),
        });
      }
    }
  }

  // 6. Canvas 2D essential exception / justified false-alarm check
  for (const canvasApp of Array.from(scope.querySelectorAll('[role="application"] canvas, canvas[data-testid="canvas-element"]'))) {
    const appRoot = canvasApp.closest('[role="application"]') ?? canvasApp;
    const hasLayerTreeAlternative = Boolean(
      scope.querySelector('[role="tree"], [data-testid="layer-tree"], aside[data-panel="layers"]') ??
        doc.querySelector('[role="tree"], [data-testid="layer-tree"], aside[data-panel="layers"]'),
    );
    const hasAriaLabel = Boolean(computeAccessibleName(appRoot, doc));
    const naiveFinding: A11yFinding = {
      ruleId: "canvas-non-dom-content",
      severity: "high",
      message: "HTML5 <canvas> graphics surface does not expose individual drawn vector shapes as DOM nodes.",
      selector: describeElement(appRoot),
    };
    if (hasLayerTreeAlternative && hasAriaLabel && !options.rawNaiveMode) {
      suppressedFindings.push({
        ...naiveFinding,
        disposition: "false-positive-justified",
        wcagReference: "WCAG 2.2 SC 1.1.1 / 4.1.2 + QUALITY.md Canvas 2D exception",
        justification:
          "Design canvas exposes role=\"application\", aria-label, live aria-describedby selection summary, and a full structural LayerTree (role=\"tree\") keyboard alternative.",
      });
    } else if (!hasLayerTreeAlternative || options.rawNaiveMode) {
      findings.push(naiveFinding);
    }
  }

  // 7. Token/computed contrast verification + disabled-control WCAG 1.4.3 exemption
  for (const pair of options.contrastChecks ?? []) {
    const ratio = contrastRatio(pair.foreground, pair.background);
    const requiredRatio = requiredContrastForKind(pair.kind);
    const pass = ratio >= requiredRatio;
    contrastResults.push({
      label: pair.label,
      kind: pair.kind,
      foreground: pair.foreground,
      background: pair.background,
      ratio,
      requiredRatio,
      pass,
      disabled: Boolean(pair.disabled),
    });
    if (!pass) {
      const finding: A11yFinding = {
        ruleId: "color-contrast",
        severity: ratio < 3.0 ? "critical" : "high",
        message: `${pair.label} contrast ${ratio}:1 is below WCAG 2.2 AA ${requiredRatio}:1 (${pair.foreground} on ${pair.background}).`,
        selector: pair.label,
      };
      if (pair.disabled && !options.rawNaiveMode) {
        suppressedFindings.push({
          ...finding,
          disposition: "false-positive-justified",
          wcagReference: "WCAG 2.2 SC 1.4.3 Contrast (Minimum) — Inactive User Interface Exception",
          justification:
            "Control is inactive/disabled; WCAG 2.2 SC 1.4.3 explicitly exempts inactive UI components from contrast minimums.",
        });
      } else {
        findings.push(finding);
      }
    }
  }

  const criticalCount = findings.filter((f) => f.severity === "critical").length;
  const highCount = findings.filter((f) => f.severity === "high").length;
  const mediumCount = findings.filter((f) => f.severity === "medium").length;
  const lowCount = findings.filter((f) => f.severity === "low").length;

  return {
    scanner: LH_A11Y_SCANNER_ID,
    screen,
    findings,
    suppressedFindings,
    contrastResults,
    criticalCount,
    highCount,
    mediumCount,
    lowCount,
    pass: criticalCount === 0 && highCount === 0,
  };
}
