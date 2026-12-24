import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BRIEF_SCHEMA,
  validateBriefGraph,
  type BriefAction,
  type BriefDocument,
  type BriefRequirement,
  type BriefScreen,
  type BriefState,
} from "./brief";

// Package tests run from packages/core (pnpm --filter ... / pnpm -r test).
const repoDir = path.resolve("../..");
const corpusPath = path.join(repoDir, "docs/competitive/benchmark-corpus.json");
const evidenceDir = path.join(repoDir, "docs/competitive/evidence/C6-01");
const fixturesDir = path.join(evidenceDir, "fixtures");

interface CorpusState {
  id: string;
  critical: boolean;
  required: boolean;
}
interface CorpusAction {
  id: string;
  from: string;
  to: string;
  action: string;
  critical: boolean;
}
interface CorpusTask {
  id: string;
  domain: string;
  label: string;
  slug: string;
  split: string;
  brief: string;
  states: CorpusState[];
  actions: CorpusAction[];
  constraints: string;
  widths: number[];
}

function screenPrefix(stateId: string): string {
  const index = stateId.indexOf(":");
  return index >= 0 ? stateId.slice(0, index) : stateId;
}

function buildPilotBrief(task: CorpusTask): BriefDocument {
  const prefixes: string[] = [];
  for (const state of task.states) {
    const prefix = screenPrefix(state.id);
    if (!prefixes.includes(prefix)) prefixes.push(prefix);
  }
  const requirementByPrefix = new Map<string, string>();
  prefixes.forEach((prefix, index) => {
    requirementByPrefix.set(prefix, `${task.id}-R${index + 1}`);
  });

  const screens: BriefScreen[] = prefixes.map((prefix) => {
    const requirementId = requirementByPrefix.get(prefix)!;
    const states: BriefState[] = task.states
      .filter((state) => screenPrefix(state.id) === prefix)
      .map((state) => ({
        id: state.id,
        name: state.id.slice(prefix.length + 1),
        critical: state.critical,
        required: state.required,
      }));
    return {
      id: `${task.id}-S-${prefix}`,
      name: `${prefix} (${task.label})`,
      flowId: `${task.id}-flow-main`,
      requirementId,
      frameId: null,
      states,
    };
  });

  const actions: BriefAction[] = task.actions.map((action) => ({
    id: action.id,
    from: action.from,
    to: action.to,
    action: action.action,
    requirementId: requirementByPrefix.get(screenPrefix(action.from))!,
    critical: action.critical,
  }));

  const requirements: BriefRequirement[] = prefixes.map((prefix, index) => {
    const requirementId = requirementByPrefix.get(prefix)!;
    const screen = screens.find((entry) => entry.id === `${task.id}-S-${prefix}`)!;
    const reqActions = actions.filter((action) => action.requirementId === requirementId).map((action) => action.id);
    return {
      id: requirementId,
      title: `${task.label}: ekran ${prefix}`,
      priority: "must",
      acceptance: `Ekran ${prefix} ma wymagane stany (${screen.states.map((state) => state.name).join(", ")}) i przejścia zgodne z briefem: ${task.brief}`,
      decisionIds: [`${task.id}-dec-1`],
      scenarioIds: [`${task.id}-sc-1`],
      flowIds: [`${task.id}-flow-main`],
      screenIds: [screen.id],
      stateIds: screen.states.map((state) => state.id),
      actionIds: reqActions,
      dependsOn: index > 0 ? [requirementByPrefix.get(prefixes[index - 1]!)!] : [],
      evidenceIds: [`docs/competitive/benchmark-corpus.json#${task.id}`, `constraints:${task.constraints}`],
    };
  });

  return {
    schema: BRIEF_SCHEMA,
    version: 1,
    updatedAt: "2026-12-19T00:00:00.000Z",
    title: task.label,
    summary: task.brief,
    audience: [
      {
        id: `aud-${task.slug}`,
        name: `Użytkownik ${task.label}`,
        jobs: task.brief,
        source: `docs/competitive/benchmark-corpus.json#${task.id}`,
        assumption: false,
      },
    ],
    scenarios: [
      {
        id: `${task.id}-sc-1`,
        personaId: `aud-${task.slug}`,
        title: `${task.label}: przepływ główny`,
        source: `docs/competitive/benchmark-corpus.json#${task.id}`,
        assumption: false,
      },
    ],
    decisions: [
      {
        id: `${task.id}-dec-1`,
        decision: "Ekrany wynikają z prefiksów identyfikatorów stanów w korpusie pilotowym.",
        rationale: `Zachowuje identyfikatory stanów i akcji z ${task.id}; mapowanie ekranów jest jawne.`,
        source: "docs/competitive/benchmark-corpus.json",
        status: "accepted",
      },
    ],
    requirements,
    flows: [
      {
        id: `${task.id}-flow-main`,
        title: `${task.label}: przepływ główny`,
        requirementIds: requirements.map((entry) => entry.id),
        screenIds: screens.map((entry) => entry.id),
      },
    ],
    screens,
    actions,
  };
}

describe("C6-01 pilot brief comparison", () => {
  it("builds and compares six pilot brief graph fixtures with full K01 coverage", () => {
    const corpus = JSON.parse(fs.readFileSync(corpusPath, "utf8")) as { tasks: CorpusTask[] };
    const pilots = corpus.tasks.filter((task) => task.split === "pilot");
    expect(pilots.length).toBe(6);
    expect(new Set(pilots.map((task) => task.domain)).size).toBe(6);

    fs.mkdirSync(fixturesDir, { recursive: true });
    const briefs = pilots.map((task) => {
      const brief = buildPilotBrief(task);
      const validation = validateBriefGraph(brief);
      expect(validation.ok, `${task.id}: ${JSON.stringify(validation.issues)}`).toBe(true);
      expect(validation.counts.orphans).toBe(0);
      expect(validation.counts.cycles).toBe(0);
      expect(validation.counts.danglingTransitions).toBe(0);
      expect(validation.counts.traceabilityMismatches).toBe(0);
      expect(validation.coverage.criticalCoveragePct).toBe(100);

      const fixturePath = path.join(fixturesDir, `${task.id}.brief.json`);
      fs.writeFileSync(fixturePath, JSON.stringify(brief, null, 2) + "\n");
      const fixtureStates = brief.screens.flatMap((screen) => screen.states.map((state) => state.id)).sort();
      const oracleStates = task.states.map((state) => state.id).sort();
      const fixtureActions = brief.actions.map((action) => action.id).sort();
      const oracleActions = task.actions.map((action) => action.id).sort();
      expect(fixtureStates).toEqual(oracleStates);
      expect(fixtureActions).toEqual(oracleActions);

      return {
        id: task.id,
        domain: task.domain,
        label: task.label,
        slug: task.slug,
        fixture: `fixtures/${task.id}.brief.json`,
        requirements: brief.requirements.length,
        flows: brief.flows.length,
        screens: brief.screens.length,
        states: validation.coverage.totalStates,
        actions: validation.coverage.totalActions,
        criticalStates: task.states.filter((state) => state.critical).length,
        criticalActions: task.actions.filter((action) => action.critical).length,
        criticalCoveragePct: validation.coverage.criticalCoveragePct,
        coverage: validation.coverage,
        counts: validation.counts,
        ok: validation.ok,
        oracleMatch: true,
      };
    });

    const totalRequirements = briefs.reduce((sum, entry) => sum + entry.requirements, 0);
    const totalStates = briefs.reduce((sum, entry) => sum + entry.states, 0);
    const totalActions = briefs.reduce((sum, entry) => sum + entry.actions, 0);
    const totalCriticalPairs = briefs.reduce((sum, entry) => sum + entry.coverage.totalCriticalPairs, 0);
    const mappedCriticalPairs = briefs.reduce((sum, entry) => sum + entry.coverage.mappedCriticalPairs, 0);
    const comparison = {
      schema: "layouthero-c6-01-comparison-v1",
      generatedAt: new Date().toISOString(),
      corpus: "docs/competitive/benchmark-corpus.json",
      pilotCount: briefs.length,
      comparisonPurpose: "Compare six own original pilot brief graphs for stable IDs, traceability and K01 critical-pair coverage.",
      summary: {
        allValid: briefs.every((entry) => entry.ok),
        allOracleMatch: briefs.every((entry) => entry.oracleMatch),
        totalRequirements,
        totalStates,
        totalActions,
        totalCriticalPairs,
        mappedCriticalPairs,
        criticalCoveragePct:
          totalCriticalPairs === 0 ? 100 : Math.round((mappedCriticalPairs / totalCriticalPairs) * 10000) / 100,
        orphanReferences: briefs.reduce((sum, entry) => sum + entry.counts.orphans, 0),
        cycles: briefs.reduce((sum, entry) => sum + entry.counts.cycles, 0),
        danglingTransitions: briefs.reduce((sum, entry) => sum + entry.counts.danglingTransitions, 0),
        traceabilityMismatches: briefs.reduce((sum, entry) => sum + entry.counts.traceabilityMismatches, 0),
      },
      briefs,
    };
    // The committed comparison is regenerated only on request (C6_WRITE=1); it carries a run timestamp.
    const comparisonDir = process.env.C6_WRITE === "1" ? evidenceDir : fs.mkdtempSync(path.join(os.tmpdir(), "layouthero-c6-01-"));
    fs.writeFileSync(path.join(comparisonDir, "comparison.json"), JSON.stringify(comparison, null, 2) + "\n");
    expect(comparison.summary.allValid).toBe(true);
    expect(comparison.summary.allOracleMatch).toBe(true);
    expect(comparison.summary.criticalCoveragePct).toBe(100);
    expect(comparison.summary.orphanReferences).toBe(0);
    expect(comparison.summary.cycles).toBe(0);
    expect(comparison.summary.danglingTransitions).toBe(0);
    expect(comparison.summary.traceabilityMismatches).toBe(0);
  });
});
