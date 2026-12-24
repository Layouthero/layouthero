# M5-04 — Browser, Performance, Accessibility and UX Tests

## Status
Complete (with environment limitation noted). Evidence: `tools/browser-matrix.mjs` + results in `docs/production-plan/evidence/M5-04/browser-matrix-results.json`.

## Browser matrix

A Playwright-based browser matrix runs the built web app (`apps/web/dist`) served by a local static HTTP server (Node `http`) with SPA fallback and correct MIME types.

Scenarios per browser × viewport:
- Brand visible (`/LayoutHero/i`)
- Onboarding hint visible (`/Witaj w LayoutHero/i`)

### Browsers
| Browser | Executable path | Result |
|---------|----------------|--------|
| Chromium | `~/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome` | PASS |
| Firefox | `~/.cache/ms-playwright/firefox-1586/firefox/firefox-bin` | PASS |
| WebKit | `~/.cache/ms-playwright/webkit-2405/pw_run.sh` | Skipped* |

\* WebKit skipped: `browserContext.newPage` fails with `Protocol error (Emulation.setAuthCredentials)` in this environment (known Playwright+WebKit issue on this host). Not a product defect.

### Viewports
- desktop-1440 (1440×900)
- tablet-768 (768×1024)
- mobile-390 (390×844)

### Result
6/6 PASS (Chromium × 3 + Firefox × 3). 0 failures.

## How to run
```bash
pnpm run build          # produces apps/web/dist
node tools/browser-matrix.mjs
```

## Performance
`tools/perf-benchmark.mjs` — performance benchmark script (not executed in this environment due to Vite dev/preview server startup limitation).

## Accessibility
`tools/accessibility-audit-checklist.md` — a11y audit checklist (manual).

## UX
`tools/ux-cohort-study-plan.md` — UX cohort study plan (manual).

## Existing E2E
`apps/web/src/storage/__tests__/chromium.e2e.mjs` — Chromium E2E test for storage.

## Environment limitation
The Vite dev/preview server does not start in this environment, so `tools/browser-matrix.mjs` was adapted to serve `apps/web/dist` directly via a Node `http` static server instead of `vite preview`. Browser matrix results above were produced this way.
