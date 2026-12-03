import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SevolveEngine, type SevolveMutationExecutor, type SevolveTelemetrySnapshot } from "../packages/sevolve";

function baseSnapshot(overrides: Partial<SevolveTelemetrySnapshot> = {}): SevolveTelemetrySnapshot {
  return {
    collectedAt: "2026-12-03T05:00:00Z",
    goldenEvalPassRatePct: 96,
    goldenEvalTotalCases: 12,
    tsConfig: {
      sessionBootstrapMode: "collapsed",
      enforceAllowedTools: true,
      outputClaimVerification: "local_decision_check",
      recordImpressions: true,
      customerFilteredCatalog: true,
    },
    senergy: {
      enforcementMode: "enforce",
      requestsToday: 24,
      tokensToday: 42_000,
      deniedToday: 0,
      warnedToday: 0,
      hotSubjects: [],
    },
    tsOutcomes: [],
    smass: { virtualModelCount: 4, driftedModels: [] },
    sphoton: { publishedLayouts: 3, unrecordedImpressionTurns: 0 },
    ...overrides,
  };
}

test("sevolve architecture boundary: packages/sevolve has zero apps/web, apps/server, or react imports", () => {
  const dir = join(process.cwd(), "packages/sevolve");
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
  assert.ok(files.length >= 2);
  for (const file of files) {
    const src = readFileSync(join(dir, file), "utf8");
    assert.equal(/apps\/web|apps\/server|react/.test(src), false, `Disallowed import in packages/sevolve/${file}`);
  }
});

test("sevolve auto-applies low-risk optimizations when Golden Eval Gate passes and holds medium-risk for HITL", async () => {
  const engine = new SevolveEngine();
  const appliedIds: string[] = [];
  const rolledBackIds: string[] = [];
  const executor: SevolveMutationExecutor = {
    async apply(p) {
      appliedIds.push(p.actionKind);
      return { rollbackSnapshot: { prior: p.actionKind } };
    },
    async rollback(p) {
      rolledBackIds.push(p.actionKind);
      return { restored: true };
    },
  };

  const snap = baseSnapshot({
    tsConfig: {
      sessionBootstrapMode: "individual", // low risk -> auto_applied
      enforceAllowedTools: false,         // low risk -> auto_applied
      outputClaimVerification: "off",     // low risk -> auto_applied
      recordImpressions: true,
      customerFilteredCatalog: true,
    },
    senergy: {
      enforcementMode: "enforce",
      requestsToday: 55,
      tokensToday: 130_000,
      deniedToday: 1,
      warnedToday: 2,
      hotSubjects: [
        {
          subjectKey: "DEMO-MID-1001",
          userId: "demo-learner",
          mid: "DEMO-MID-1001",
          tenantId: "brokerage",
          requestsToday: 105,
          maxRequestsPerDay: 120,
          tokensToday: 250_000,
          maxTokensPerDay: 300_000,
          maxTokensPerMonth: 5_000_000,
          maxUsdPerMonth: 50,
          utilizationPct: 87.5,
        },
      ],
    },
  });

  const { cycle, generated } = await engine.runCycle(snap, "manual", executor);
  assert.equal(generated.length, 4);
  assert.equal(cycle.autoApplied, 3);
  assert.equal(cycle.pendingApproval, 1);
  assert.equal(appliedIds.includes("senergy_enable_collapsed_bootstrap"), true);
  assert.equal(appliedIds.includes("senergy_enable_tool_narrowing"), true);
  assert.equal(appliedIds.includes("sfield_enable_output_verification"), true);

  // Medium-risk budget rebalance is held for HITL approval
  const budgetProp = generated.find((p) => p.actionKind === "senergy_rebalance_subject_budget")!;
  assert.equal(budgetProp.status, "proposed");

  // Approve & apply, then rollback (self-heal)
  const applied = await engine.applyProposal(budgetProp.id, "operator-1", executor);
  assert.equal(applied.status, "applied");
  const rolled = await engine.rollbackProposal(budgetProp.id, "operator-1", executor);
  assert.equal(rolled.status, "rolled_back");
  assert.equal(rolledBackIds.includes("senergy_rebalance_subject_budget"), true);
});

test("sevolve immune system blocks auto-apply when Golden Eval pass rate falls below threshold", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sevolve-gate-"));
  const file = join(dir, "sevolve.json");
  try {
    const engine = new SevolveEngine({ storagePath: file });
    let appliedCount = 0;
    const executor: SevolveMutationExecutor = {
      async apply() {
        appliedCount += 1;
        return { rollbackSnapshot: {} };
      },
      async rollback() {
        return { restored: true };
      },
    };

    const degradedSnap = baseSnapshot({
      goldenEvalPassRatePct: 72, // below default 85% floor!
      tsConfig: {
        sessionBootstrapMode: "individual",
        enforceAllowedTools: true,
        outputClaimVerification: "local_decision_check",
        recordImpressions: true,
        customerFilteredCatalog: true,
      },
    });

    const { cycle, generated } = await engine.runCycle(degradedSnap, "scheduled", executor);
    assert.equal(generated.length, 1);
    assert.equal(cycle.autoApplied, 0);
    assert.equal(appliedCount, 0);
    assert.equal(generated[0]!.shadowEval.passed, false);
    assert.equal(generated[0]!.status, "proposed");

    // Persists across restart
    const reloaded = new SevolveEngine({ storagePath: file });
    const state = reloaded.getState(degradedSnap);
    assert.equal(state.proposals.length, 1);
    assert.equal(state.cycles.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
