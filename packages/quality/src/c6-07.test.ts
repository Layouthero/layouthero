import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BRIEF_SCHEMA,
  canonicalJson,
  isBriefDocument,
  validateBriefGraph,
  type BriefAction,
  type BriefDocument,
  type BriefRequirement,
  type BriefScreen,
  type BriefState,
} from "@layouthero/core";
import {
  evaluateStateCoverage,
  freezeRouteStateIds,
  hashCanonicalValue,
  prototypeFromBrief,
  validatePrototype,
} from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(here, "../../..");
const corpusPath = path.join(repoDir, "docs/competitive/benchmark-corpus.json");
// Committed C6-07 evidence is regenerated only on request (C6_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C6_WRITE === "1"
    ? path.join(repoDir, "docs/competitive/evidence/C6-07")
    : path.join(os.tmpdir(), "layouthero-c6-07");
const c601FixturesDir = path.join(repoDir, "docs/competitive/evidence/C6-01/fixtures");

const SCHEMA_PREFIX = "layouthero-c6-07";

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
  widths: number[];
  stressWidth: number;
  constraints: string;
  startingAssets: string;
  tasks: string[];
  requiredChecks: string[];
}

interface Corpus {
  status: string;
  freezePolicy: string;
  tasks: CorpusTask[];
}

function sha256Text(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function screenPrefix(stateId: string): string {
  const index = stateId.indexOf(":");
  return index >= 0 ? stateId.slice(0, index) : stateId;
}

// Deterministic corpus-task -> brief graph builder. Mirrors C6-01 pilot fixture
// construction so the same stable IDs and structure are used for all 24 tasks.
function buildBrief(task: CorpusTask): BriefDocument {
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
    const reqActions = actions
      .filter((action) => action.requirementId === requirementId)
      .map((action) => action.id);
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

// Wilson score interval for a binomial proportion. Used only for the objectively
// measured preflight pass rate; no human or competitor metric is imputed.
function wilsonInterval(successes: number, total: number, z = 1.959963984540054) {
  if (total === 0) return null;
  const p = successes / total;
  const denom = 1 + (z * z) / total;
  const centre = p + (z * z) / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
  return {
    method: "wilson-95",
    successes,
    total,
    rate: Math.round(p * 10000) / 10000,
    lower: Math.max(0, Math.round(((centre - margin) / denom) * 10000) / 10000),
    upper: Math.min(1, Math.round(((centre + margin) / denom) * 10000) / 10000),
  };
}

const DEPENDENCY_EVIDENCE = [
  "docs/competitive/evidence/C6-02/diff-report.json",
  "docs/competitive/evidence/C6-03/coverage-report.json",
  "docs/competitive/evidence/C6-03/interaction-report.json",
  "docs/competitive/evidence/C6-04/mapping-manifest.json",
  "docs/competitive/evidence/C6-04/patch-and-ci-proof.json",
  "docs/competitive/evidence/C6-05/concurrency-traces.json",
  "docs/competitive/evidence/C6-05/threat-tests.json",
  "docs/competitive/evidence/C6-05/ADR-collaboration.md",
  "docs/competitive/evidence/C6-06/geometry-report.json",
  "docs/competitive/evidence/C6-06/interaction-report.json",
] as const;

describe("C6-07 blind competitive benchmark and partner trial", () => {
  it("freezes all 24 corpus tasks and records 72 real objective preflight trials with pending human gates", () => {
    fs.mkdirSync(evidenceDir, { recursive: true });
    const corpusRaw = fs.readFileSync(corpusPath, "utf8");
    const corpus = JSON.parse(corpusRaw) as Corpus;
    expect(corpus.tasks.length).toBe(24);

    const pilot = corpus.tasks.filter((task) => task.split === "pilot");
    const holdout = corpus.tasks.filter((task) => task.split === "holdout");
    expect(pilot.length).toBe(6);
    expect(holdout.length).toBe(18);
    expect(new Set(corpus.tasks.map((task) => task.domain)).size).toBe(6);
    for (const task of corpus.tasks) {
      expect(["pilot", "holdout"]).toContain(task.split);
      expect(task.actions.every((action) => task.states.some((state) => state.id === action.from))).toBe(true);
      expect(task.actions.every((action) => task.states.some((state) => state.id === action.to))).toBe(true);
    }

    // Freeze manifest: task content hash, split, oracle counts and declared widths.
    const freeze = {
      schema: `${SCHEMA_PREFIX}-corpus-freeze-v1`,
      generatedAt: new Date().toISOString(),
      corpus: "docs/competitive/benchmark-corpus.json",
      corpusSha256: sha256Text(corpusRaw),
      corpusStatus: corpus.status,
      freezePolicy: corpus.freezePolicy,
      freezeStatus: "brief-oracle-frozen; visual fixture assets not present in repository",
      fixtureAssets: {
        visualAssetsPresent: false,
        reason:
          "Corpus tasks say starting assets are to be prepared; no shared visual fixture assets exist. Trials below cover brief/oracle preflight only.",
      },
      protocol: {
        runsPerTask: 3,
        totalPlannedTrialsPerProduct: 72,
        pilotTasks: 6,
        holdoutTasks: 18,
        primaryOutcomeSplit: "holdout",
        primaryOutcomeTrials: 54,
        raterCount: 3,
        raterBlinding: "blinded to tool identity",
        widths: [390, 768, 1440],
        stressWidth: 320,
        timeCapMinutesFullBrief: 45,
        timeCapMinutesScopedRefinement: 12,
        tokenCapProposed: { input: 40000, output: 12000 },
        costCapUsdProposedPerAttempt: 4,
        bootstrapResamples: 10000,
        bootstrapSeed: 20261219,
        nonInferiorityMargin: 0.25,
        qualityGainTarget: 0.5,
        speedGainTargetPct: 20,
        repairBurdenTargetPct: 25,
      },
      tasks: corpus.tasks.map((task) => ({
        id: task.id,
        domain: task.domain,
        split: task.split,
        slug: task.slug,
        hash: sha256Text(canonicalJson(task)),
        states: task.states.length,
        criticalStates: task.states.filter((state) => state.critical).length,
        requiredStates: task.states.filter((state) => state.required).length,
        actions: task.actions.length,
        criticalActions: task.actions.filter((action) => action.critical).length,
        widths: task.widths,
        stressWidth: task.stressWidth,
        visualFixturesFrozen: false,
      })),
    };
    fs.writeFileSync(path.join(evidenceDir, "corpus-freeze.json"), JSON.stringify(freeze, null, 2) + "\n");

    // Real candidate-lane preflight runs: 24 tasks x 3 independent repeats.
    // Only objective brief/prototype checks are measured here. Human ratings,
    // costs, full artifacts and competitor lanes are explicitly null/pending.
    const rawTrials: Array<Record<string, unknown>> = [];
    const briefHashesByTask = new Map<string, Set<string>>();
    const taskSummaries: Array<Record<string, unknown>> = [];

    for (const task of corpus.tasks) {
      const brief = buildBrief(task);
      expect(isBriefDocument(brief)).toBe(true);
      const hashes = new Set<string>();
      briefHashesByTask.set(task.id, hashes);
      let criticalCoveragePct = 0;
      let totalCoveragePct = 0;
      let briefOk = false;
      let prototypeOk = false;
      let trialCount = 0;

      for (let seed = 1; seed <= 3; seed += 1) {
        const started = performance.now();
        const validation = validateBriefGraph(brief);
        const frozen = freezeRouteStateIds(brief);
        const coverage = evaluateStateCoverage(brief, { frozenIds: frozen });
        const prototype = prototypeFromBrief(brief);
        const prototypeValidation = validatePrototype(prototype);
        const briefHash = sha256Text(canonicalJson(brief));
        const durationMs = Math.round((performance.now() - started) * 1000) / 1000;
        hashes.add(briefHash);

        briefOk = validation.ok && coverage.ok;
        prototypeOk = prototypeValidation.ok;
        criticalCoveragePct = coverage.criticalCoveragePct;
        totalCoveragePct = coverage.totalCoveragePct;
        trialCount += 1;

        rawTrials.push({
          schema: `${SCHEMA_PREFIX}-raw-trial-v1`,
          trialId: `${task.id}-seed-${seed}`,
          taskId: task.id,
          domain: task.domain,
          split: task.split,
          seed,
          lane: "layouthero-candidate",
          trialKind: "objective-preflight-only",
          fullTrialCompleted: false,
          measured: {
            briefHash,
            frozenIdsHash: frozen.hash,
            briefValid: validation.ok,
            orphanReferences: validation.counts.orphans,
            cycles: validation.counts.cycles,
            danglingTransitions: validation.counts.danglingTransitions,
            traceabilityMismatches: validation.counts.traceabilityMismatches,
            totalStates: coverage.states.total,
            coveredStates: coverage.states.covered,
            criticalStates: coverage.states.criticalTotal,
            coveredCriticalStates: coverage.states.criticalCovered,
            criticalCoveragePct: coverage.criticalCoveragePct,
            totalCoveragePct: coverage.totalCoveragePct,
            prototypeValid: prototypeValidation.ok,
            prototypeDanglingEdges: prototypeValidation.counts.danglingEdges,
            prototypeUnreachableStates: prototypeValidation.counts.unreachableStates,
            prototypeHash: hashCanonicalValue(prototype),
            preflightDurationMs: durationMs,
          },
          pendingHumanOrExternalFields: {
            artifactProduced: null,
            buildStatus: null,
            automatedAccessibility: null,
            manualKeyboardAt: null,
            acceptedWithinCap: null,
            wallTimeMinutes: null,
            handsOnMinutes: null,
            repairOperations: null,
            repairMinutes: null,
            observableCostUsd: null,
            tokensInput: null,
            tokensOutput: null,
            blindScores: null,
            raterIds: null,
            competitorProduct: null,
            competitorOutcome: null,
          },
          notes:
            "Objective preflight only. Brief/prototype checks are real; human ratings, build/accessibility checks, time, cost and competitor data were not run.",
        });
      }

      expect(trialCount).toBe(3);
      expect(hashes.size, `${task.id} should be deterministic across seeds`).toBe(1);
      expect(briefOk, `${task.id} brief/coverage preflight`).toBe(true);
      expect(prototypeOk, `${task.id} prototype preflight`).toBe(true);
      expect(criticalCoveragePct).toBe(100);
      expect(totalCoveragePct).toBe(100);
      taskSummaries.push({
        id: task.id,
        domain: task.domain,
        split: task.split,
        runs: 3,
        briefValidAll: true,
        prototypeValidAll: true,
        deterministicAcrossSeeds: true,
        briefHash: [...hashes][0],
        criticalCoveragePct,
        totalCoveragePct,
        pilotFixtureMatchesC601: task.split === "pilot" ? checkPilotFixture(task.id, brief) : null,
      });
    }

    expect(rawTrials.length).toBe(72);
    const holdoutTrials = rawTrials.filter((trial) => trial.split === "holdout");
    const pilotTrials = rawTrials.filter((trial) => trial.split === "pilot");
    expect(holdoutTrials.length).toBe(54);
    expect(pilotTrials.length).toBe(18);

    // Pilot brief hashes must match the frozen C6-01 pilot fixtures.
    for (const summary of taskSummaries.filter((entry) => entry.split === "pilot")) {
      expect(summary.pilotFixtureMatchesC601, `${String(summary.id)} matches C6-01 fixture`).toBe(true);
    }

    const rawSummary = {
      schema: `${SCHEMA_PREFIX}-raw-trials-v1`,
      generatedAt: new Date().toISOString(),
      corpusSha256: freeze.corpusSha256,
      protocol: "docs/competitive/evidence/C6-07/protocol.md",
      status: "PARTIAL — objective preflight complete; human ratings, full artifacts, competitor lanes and partner interviews pending",
      summary: {
        tasks: 24,
        runsPerTask: 3,
        trialsPlanned: 72,
        trialsRecorded: rawTrials.length,
        pilotTrials: pilotTrials.length,
        holdoutTrials: holdoutTrials.length,
        objectivePreflightPassed: rawTrials.filter((trial) => {
          const m = trial.measured as Record<string, unknown>;
          return m.briefValid === true && m.prototypeValid === true && m.criticalCoveragePct === 100;
        }).length,
        fullTrialsCompleted: 0,
        humanRatingsCompleted: 0,
        competitorTrialsCompleted: 0,
        buildTestsCompleted: 0,
        partnerInterviewsCompleted: 0,
      },
      trials: rawTrials,
    };
    fs.writeFileSync(path.join(evidenceDir, "raw-trials.json"), JSON.stringify(rawSummary, null, 2) + "\n");

    // Blinded ratings template — intentionally empty. No rater, score, or
    // agreement value is fabricated; these fields stay null until humans act.
    const ratings = {
      schema: `${SCHEMA_PREFIX}-ratings-v1`,
      generatedAt: new Date().toISOString(),
      status: "PENDING HUMAN — 0 of 3 blinded raters recorded",
      blinding: "Ratings must be made on anonymized normalized artifacts with tool identity removed from evaluator view.",
      rubric: [
        { id: "requirement-state-coverage", label: "Requirement/state coverage", weightPct: 20, scaleMin: 1, scaleMax: 5 },
        { id: "visual-craft-ux", label: "Visual craft and UX hierarchy", weightPct: 20, scaleMin: 1, scaleMax: 5 },
        { id: "responsive-accessible", label: "Responsive & accessible execution", weightPct: 15, scaleMin: 1, scaleMax: 5 },
        { id: "editable-components-tokens", label: "Editable components and tokens", weightPct: 10, scaleMin: 1, scaleMax: 5 },
        { id: "code-build-fidelity", label: "Code/build fidelity & reuse", weightPct: 20, scaleMin: 1, scaleMax: 5 },
        { id: "safe-scoped-edits", label: "Safe scoped edits and recoverability", weightPct: 10, scaleMin: 1, scaleMax: 5 },
        { id: "handoff-clarity", label: "Handoff clarity and traceability", weightPct: 5, scaleMin: 1, scaleMax: 5 },
      ],
      anchors: {
        "1": "missing/unusable",
        "2": "extensive rework",
        "3": "usable after moderate repairs",
        "4": "minor repairs only",
        "5": "accepted with no important repair",
      },
      hardFailureGates: [
        "unapproved edits or data disclosure",
        "corruption/loss or failed restore",
        "any critical requirement/state unmet",
        "critical accessibility or build blocker",
        "silent unsupported import",
        "invalid legal/license/security gate",
      ],
      raters: [1, 2, 3].map((index) => ({
        raterId: `rater-${index}`,
        consentRecorded: false,
        trainingRecorded: false,
        completedAssignments: 0,
        status: "pending",
      })),
      assignments: [] as Array<Record<string, unknown>>,
      completedRatings: 0,
      interRaterAgreement: null,
      notes:
        "No human rater has been recruited or scored any trial. All score fields are absent by design; do not treat missing values as zero.",
    };
    fs.writeFileSync(path.join(evidenceDir, "ratings.json"), JSON.stringify(ratings, null, 2) + "\n");

    // Partner trial / K14 record — empty and pending consent.
    const partnerTrial = {
      schema: `${SCHEMA_PREFIX}-partner-trial-v1`,
      generatedAt: new Date().toISOString(),
      status: "PENDING HUMAN — not started",
      target: {
        consentingDesignPartners: 5,
        weeklyTrials: 4,
        minimumPartnersReturning: 3,
        minimumConcretePaidUseCasePartners: 3,
        k14PassCondition:
          "5 consenting design partners; >=3 return across 4 weekly trials and >=3 express concrete paid use case; no fake traction; pricing hypotheses only",
      },
      recorded: {
        consentingDesignPartners: 0,
        interviewsCompleted: 0,
        partnersReturningAfterWeek1: 0,
        concretePaidUseCasePartners: 0,
      },
      partners: [] as Array<Record<string, unknown>>,
      pricing: {
        status: "hypothesis-only",
        validatedPrice: null,
      },
      k14Status: "pending — target not met (0/5 partners, no consent records)",
      notes:
        "No interview, quote, consent or partner outcome is fabricated. K14 remains open until real consenting participants complete the trial.",
    };
    fs.writeFileSync(path.join(evidenceDir, "partner-trial.json"), JSON.stringify(partnerTrial, null, 2) + "\n");

    const dependencyEvidence = DEPENDENCY_EVIDENCE.map((relativePath) => {
      const absolute = path.join(repoDir, relativePath);
      return {
        path: relativePath,
        present: fs.existsSync(absolute),
        sha256: fs.existsSync(absolute) ? sha256Text(fs.readFileSync(absolute, "utf8")) : null,
      };
    });
    expect(dependencyEvidence.every((entry) => entry.present)).toBe(true);

    const pairedReport = {
      schema: `${SCHEMA_PREFIX}-paired-report-v1`,
      generatedAt: new Date().toISOString(),
      status: "INCONCLUSIVE — NOT EVALUABLE for competitive claims; human ratings, competitor trials, full artifacts and partner interviews pending",
      verdict: {
        competitiveBetaReady: false,
        superiorityClaim: "NONE",
        speedClaim: "NONE",
        qualityClaim: "NONE",
        reason:
          "Only the candidate objective preflight (brief graph, coverage, prototype graph) was run. No full artifacts, no blinded human ratings, no competitor lanes and no partner interviews exist. Missing values are null, not zero.",
      },
      predeclaredProtocol: {
        path: "docs/competitive/evidence/C6-07/protocol.md",
        source: "docs/competitive/BENCHMARKS.md",
        corpus: "docs/competitive/benchmark-corpus.json",
        primaryOutcomeSplit: "holdout",
        holdoutTasks: 18,
        runsPerTask: 3,
        holdoutTrialsPlannedPerProduct: 54,
        pilotTrials: 18,
        totalTrialsPlannedPerProduct: 72,
        raterCount: 3,
        bootstrap: {
          unit: "brief (cluster over 3 repeated seeds)",
          resamples: 10000,
          seed: 20261219,
          outcomeIfIntervalCrossesNoEffect: "inconclusive",
        },
      },
      candidateObjectiveResults: {
        scopeNote:
          "Brief-level requirement/state graph and prototype graph only; does not measure a rendered or built UI artifact.",
        tasks: 24,
        trials: 72,
        trialsBySplit: { pilot: 18, holdout: 54 },
        briefValidTasks: 24,
        prototypeValidTasks: 24,
        deterministicAcrossSeeds: true,
        criticalCoveragePct: 100,
        totalCoveragePct: 100,
        criticalPairsTotal: taskSummaries.reduce((sum, entry) => {
          const task = corpus.tasks.find((t) => t.id === entry.id)!;
          return sum + task.states.filter((s) => s.critical).length + task.actions.filter((a) => a.critical).length;
        }, 0),
        preflightPassRate: wilsonInterval(72, 72),
        perTask: taskSummaries,
      },
      comparativeMetrics: {
        timeToAcceptedOutput: {
          candidateMedianMinutes: null,
          comparatorMediansMinutes: null,
          pairedDifference: null,
          confidenceInterval: null,
          status: "not measured — no full trials or competitor runs",
        },
        blindQualityScore: {
          candidateMean: null,
          comparatorMeans: null,
          pairedDifference: null,
          confidenceInterval: null,
          interRaterAgreement: null,
          status: "not measured — ratings.json has 0 of 3 raters",
        },
        repairBurden: {
          candidateMedianMinutes: null,
          closestComparatorMedianMinutes: null,
          status: "not measured — requires human repair sessions",
        },
        observableCost: {
          candidateMedianUsd: null,
          status: "not measured — no model provider calls or budget authorization",
        },
        acceptanceRate: {
          candidateAccepted: null,
          comparatorAccepted: null,
          status: "not measured — no full trials",
        },
        sampleSufficiency: {
          humanRaters: 0,
          requiredRaters: 3,
          partnerInterviews: 0,
          requiredPartners: 5,
          competitorProducts: 0,
          requiredCompetitorsForClaim: 2,
        },
      },
      kMetricsStatus: [
        { id: "K01", status: "PARTIAL", detail: "100% critical pairs and 100% total coverage on brief/prototype graph for 24 tasks x3; rendered artifact coverage not measured." },
        { id: "K02", status: "NOT EVALUATED", detail: "0 full end-to-end trials; only objective preflight." },
        { id: "K03", status: "NOT EVALUATED", detail: "No wall-time measurement or competitor runs." },
        { id: "K04", status: "NOT EVALUATED", detail: "No blinded human ratings; 0/3 raters." },
        { id: "K05", status: "NOT EVALUATED", detail: "No repair sessions." },
        { id: "K06", status: "NOT EVALUATED", detail: "No provider spend or observable cost measurements." },
        { id: "K07", status: "SEPARATE EVIDENCE (C5-03)", detail: "Measured by the C5-03 alpha performance gate; not re-measured here." },
        { id: "K08", status: "SEPARATE EVIDENCE (C3-04, C6-05)", detail: "Rollback/replay/threat tests exist in their own evidence; not part of this benchmark." },
        { id: "K09", status: "NOT EVALUATED", detail: "No code export/build/test or screenshot fidelity in C6-07 runs; C6-04 mapping tested separately." },
        { id: "K10", status: "PENDING HUMAN", detail: "Manual keyboard/AT acceptance remains open from C5-01; not measured here." },
        { id: "K11", status: "PENDING HUMAN", detail: "12-user local onboarding trial remains open from C5-01/C5-04." },
        { id: "K12", status: "SEPARATE EVIDENCE (C5-03)", detail: "Raw native/web performance measured separately; not re-measured here." },
        { id: "K13", status: "SEPARATE EVIDENCE (C3-04, C6-05)", detail: "Adversarial/threat suites exist in their own evidence; not part of this benchmark." },
        { id: "K14", status: "PENDING HUMAN", detail: "0/5 consenting design partners; no interviews or paid-use-case evidence." },
      ],
      dependencyEvidence,
      openHumanGates: [
        "Recruit and record consent for 3 blinded human raters (training + counterbalanced assignments).",
        "Produce full candidate artifacts (design + export/build) for 24 briefs x3 and record acceptance, builds, accessibility and timing.",
        "Obtain permission/budget for comparator lanes (at least 2 relevant matched products) and run them under the same protocol.",
        "Confirm visual fixture assets and freeze their hashes before any rated run.",
        "Recruit 5 consenting design partners; run 4 weekly trials; record return and concrete paid-use-case outcomes for K14.",
        "Maintainer approval to publish any comparative results or change release labels.",
      ],
    };
    fs.writeFileSync(path.join(evidenceDir, "paired-report.json"), JSON.stringify(pairedReport, null, 2) + "\n");

    // Final gates on what was written: nothing fabricated as complete.
    expect(pairedReport.verdict.competitiveBetaReady).toBe(false);
    expect(pairedReport.verdict.superiorityClaim).toBe("NONE");
    expect(ratings.completedRatings).toBe(0);
    expect(ratings.interRaterAgreement).toBeNull();
    expect(partnerTrial.recorded.consentingDesignPartners).toBe(0);
    expect(pairedReport.comparativeMetrics.blindQualityScore.candidateMean).toBeNull();
  });
});

function checkPilotFixture(taskId: string, brief: BriefDocument): boolean {
  const fixturePath = path.join(c601FixturesDir, `${taskId}.brief.json`);
  if (!fs.existsSync(fixturePath)) return false;
  const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as unknown;
  if (!isBriefDocument(fixture)) return false;
  // Ignore timestamp only; structure and stable IDs must match C6-01 fixtures.
  const strip = (value: BriefDocument) => canonicalJson({ ...value, updatedAt: "" });
  return strip(fixture) === strip(brief);
}
