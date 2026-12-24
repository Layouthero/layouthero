// M5-01.01: what each real route shows in the six states, or why a state cannot occur there.
// routeStates.browser.test.ts drives the production build into every state and checks `shows`.
import { pl } from "../i18n/pl.ts";

export const STATE_NAMES = ["data", "empty", "loading", "error", "offline", "denied"] as const;
export type StateName = (typeof STATE_NAMES)[number];

/** A CSS selector (on the `part` of the page that an address names) or a visible text of the Polish interface; or the reason the state cannot occur. */
export type StateProof = { selector: string; part?: string } | { text: string } | { cannotOccur: string };

export interface AppRoute {
  id: string;
  path: string;
  states: Record<StateName, StateProof>;
}

const STATIC = "the page is bundled text with no data of its own, so nothing can be empty, loading or refused";
const sel = (selector: string): StateProof => ({ selector });
/** The page's own level-1 heading, so another route left on screen does not count. */
const title = (value: string): StateProof => ({ selector: `main h1:text-is("${value}")` });
const text = (value: string): StateProof => ({ text: value });
const never = (cannotOccur: string): StateProof => ({ cannotOccur });

function projectRoute(id: string, path: string, data: StateProof, empty: StateProof): AppRoute {
  return {
    id,
    path,
    states: {
      data,
      empty,
      loading: text(pl["storage.gate.pendingTitle"]),
      error: text(pl["app.notFound.title"]),
      offline: data,
      denied: text(pl["storage.gate.blockedTitle"]),
    },
  };
}

export const APP_ROUTES: readonly AppRoute[] = [
  {
    id: "projects",
    path: "/projects",
    states: {
      data: sel(".lh-project-card"),
      empty: sel(".lh-projects-empty"),
      loading: text(pl["projects.loading"]),
      error: text(pl["projects.err.bladOdczytuZapisuBazyDanych"]),
      offline: sel(".lh-project-card"),
      denied: text(pl["projects.err.bazaDanychLokalnejNieJest"]),
    },
  },
  {
    id: "new-project",
    path: "/projects/new",
    states: {
      data: title(pl["projects.new.title"]),
      empty: never("a form with bundled starter kits; there is no list that could be empty"),
      loading: text(pl["storage.gate.pendingTitle"]),
      error: text(pl["storage.gate.blockedTitle"]),
      offline: title(pl["projects.new.title"]),
      denied: text(pl["storage.gate.blockedTitle"]),
    },
  },
  projectRoute("plan", "/p/:id/plan", title(pl["plan.title"]), sel("[data-testid=plan-first-step]")),
  projectRoute("explore", "/p/:id/explore", title(pl["explore.title"]), sel("[data-testid=explore-no-provider]")),
  projectRoute("design", "/p/:id/design/:page", sel("[role=application]"), sel("[data-testid=empty-canvas]")),
  projectRoute("play", "/p/:id/play", title(pl["play.title"]), sel("[data-testid=play-empty]")),
  projectRoute("review", "/p/:id/review", sel("[data-testid=quality-audit]"), sel("[data-testid=findings-empty]")),
  projectRoute("deliver", "/p/:id/deliver", title(pl["nav.stage.deliver"]), { selector: "[data-testid=export-area-empty]", part: "deliver-export-areas-heading" }),
  {
    id: "connections",
    path: "/settings/connections",
    states: {
      data: title(pl["review.conn.title"]),
      empty: sel("[data-testid=connection-entry-model][data-tone=none]"),
      loading: never("settings are read synchronously; only the storage check banner is shown above them"),
      error: sel("[data-testid=connection-entry-keys][data-tone=bad]"),
      offline: title(pl["review.conn.title"]),
      denied: sel("[data-testid=connection-entry-keys][data-tone=bad]"),
    },
  },
  {
    id: "preferences",
    path: "/settings/preferences",
    states: {
      data: title(pl["prefs.title"]),
      empty: never("every preference has a default"),
      loading: never("preferences are read synchronously from localStorage"),
      error: never("unreadable localStorage falls back to the defaults (preferences.test.tsx)"),
      offline: title(pl["prefs.title"]),
      denied: never("refused localStorage falls back to the defaults (preferences.test.tsx)"),
    },
  },
  ...[
    ["starter-materials", pl["materials.title"]],
    ["product", pl["product.promise"]],
  ].map(([id, heading]): AppRoute => ({
    id: id!,
    path: `/${id}`,
    states: { data: title(heading!), empty: never(STATIC), loading: never(STATIC), error: never(STATIC), offline: title(heading!), denied: never(STATIC) },
  })),
];
