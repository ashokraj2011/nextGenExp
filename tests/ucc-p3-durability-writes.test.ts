import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { defineGraph, GRAPH_END, ToolError, type JsonObject } from "@sfield/core";
import {
  evaluatePublicationGate,
  type CompositionIR,
  type EvidenceRecord,
} from "../packages/composition";
import { createUccRuntime, GOAL_READINESS_COMPOSITE_IR } from "../apps/server/ucc-runtime";

const OPERATOR_PRINCIPAL = {
  tenantId: "pzn-demo",
  subjectId: "ucc-p3-operator",
  roles: ["operator", "ucc-runner"],
  attributes: {},
};

test("P3 G1 & §8.2: approval-gated write pauses durably, enforces payloadDigest binding, survives full server restart, and resumes without re-running reads", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ucc-p3-durable-"));
  try {
    const rt1 = await createUccRuntime({ dataDir: dir });

    // 1. Run write composite -> executes 3 reads, pauses at waiting_approval before the write!
    const paused = await rt1.runComposite(
      "finance.goal_boost_plan@1.0.0",
      { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001", boostCents: 25_000 },
      OPERATOR_PRINCIPAL,
    );
    assert.equal(paused.status, "waiting_approval");
    assert.equal(paused.toolCallsUsed, 3, "Only the 3 read tools should have executed before approval pause");
    assert.ok(paused.interrupt?.reason === "approval_required");
    const approvedDigest = String(paused.interrupt?.payload?.payloadDigest ?? "");
    assert.ok(approvedDigest.startsWith("sha256:"), "Approval interrupt must bind exact payloadDigest");

    // 2. Simulate full server restart: brand-new UccRuntime instance reading from same dataDir!
    const rt2 = await createUccRuntime({ dataDir: dir });
    const restored = rt2.getRun(paused.runId);
    assert.ok(restored, "G1: Persisted graph run must be hydrated after restart");
    assert.equal(restored.status, "waiting_approval");

    // 3. Resuming with a tampered payloadDigest MUST fail without executing the write!
    const tampered = await rt2.resumeRun(
      paused.runId,
      { approved: true, approvedBy: "mallory", payloadDigest: "sha256:tampered_digest_000000" },
      OPERATOR_PRINCIPAL,
    );
    assert.equal(tampered.status, "failed");
    assert.match(tampered.error ?? "", /payload digest mismatch/i);

    // 4. Start a fresh run, restart, and resume with the exact bound payloadDigest -> succeeds!
    const paused2 = await rt2.runComposite(
      "finance.goal_boost_plan@1.0.0",
      { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001", boostCents: 30_000 },
      OPERATOR_PRINCIPAL,
    );
    assert.equal(paused2.status, "waiting_approval");
    const digest2 = String(paused2.interrupt?.payload?.payloadDigest ?? "");

    const rt3 = await createUccRuntime({ dataDir: dir });
    const completed = await rt3.resumeRun(
      paused2.runId,
      { approved: true, approvedBy: "operator-alice", payloadDigest: digest2 },
      OPERATOR_PRINCIPAL,
    );
    assert.equal(completed.status, "completed");
    assert.equal(completed.llmCalls, 0);
    assert.equal(completed.toolCallsUsed, 4, "3 prior reads + 1 newly approved write (committed reads were NOT re-run!)");
    const receipt = completed.outputs?.receipt as Record<string, unknown>;
    assert.equal(receipt.boostCents, 30_000);
    assert.equal(receipt.status, "applied");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("P3 G6: forkAndReplay succeeds on read-only runs and blocks unsafe replay across write checkpoints", async () => {
  const rt = await createUccRuntime();

  // 1. Read-only run can be forked & replayed cleanly
  const readRun = await rt.runComposite(
    "finance.goal_readiness@1.0.0",
    { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001" },
    OPERATOR_PRINCIPAL,
  );
  assert.equal(readRun.status, "completed");
  const forkedRead = await rt.sf.graphs.forkAndReplay({
    runId: readRun.runId,
    checkpointId: readRun.checkpoints[0]!.checkpointId,
    principal: OPERATOR_PRINCIPAL,
  });
  assert.equal(forkedRead.status, "completed");
  assert.equal(forkedRead.parentRunId, readRun.runId);

  // 2. Write run CANNOT be forked/replayed across a checkpoint that executed a write tool!
  const paused = await rt.runComposite(
    "finance.goal_boost_plan@1.0.0",
    { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001", boostCents: 15_000 },
    OPERATOR_PRINCIPAL,
  );
  const completedWrite = await rt.resumeRun(
    paused.runId,
    { approved: true, payloadDigest: String(paused.interrupt?.payload?.payloadDigest ?? "") },
    OPERATOR_PRINCIPAL,
  );
  assert.equal(completedWrite.status, "completed");

  await assert.rejects(
    () => rt.sf.graphs.forkAndReplay({
      runId: completedWrite.runId,
      checkpointId: completedWrite.checkpoints[0]!.checkpointId,
      principal: OPERATOR_PRINCIPAL,
    }),
    /write or destructive effects/i,
    "G6: forkAndReplay must block replay across write checkpoints unless dryRun=true",
  );
});

test("P3 G7 & UCC-011: tool returning outcome_unknown immediately halts graph in reconciliation_required without running downstream nodes", async () => {
  const rt = await createUccRuntime();

  let downstreamRan = false;
  rt.sf.registerTool({
    id: "test.uncertain.write",
    version: "1.0.0",
    description: "Write tool simulating network crash after dispatch (effect: unknown)",
    inputs: { type: "object", additionalProperties: false, properties: { amount: { type: "integer" } } },
    outputs: { type: "object", additionalProperties: false, properties: { ok: { type: "boolean" } } },
    policy: { effect: "write", action: "test.uncertain.write", classification: "confidential", maxAttempts: 1, retrySafety: "never" },
    resource: { type: "account", id: { literal: "acct_1" } },
    handler: async () => {
      throw new ToolError("TIMEOUT_AFTER_DISPATCH", "Connection reset after remote write dispatch", {
        effect: "unknown",
        retryable: false,
      });
    },
  });

  const graph = defineGraph<{ step2?: boolean }>({
    id: "test.reconcile.graph",
    version: "1.0.0",
    entry: "mutating_step",
    nodes: {
      mutating_step: {
        kind: "fn",
        preset: "bounded_auto",
        handler: async (_s, ctx) => {
          await ctx.callTool("test.uncertain.write@1.0.0", { amount: 5000 } as JsonObject, "bounded_auto");
          return {};
        },
      },
      downstream_step: {
        kind: "fn",
        preset: "read_only",
        handler: async () => {
          downstreamRan = true;
          return { step2: true };
        },
      },
    },
    edges: { mutating_step: "downstream_step", downstream_step: GRAPH_END },
  });

  const run = await rt.sf.graphs.run({
    graph,
    principal: OPERATOR_PRINCIPAL,
    preset: "bounded_auto",
    initialState: {},
  });

  assert.equal(run.status, "reconciliation_required");
  assert.equal(downstreamRan, false, "Downstream node MUST NOT execute after outcome_unknown");
  assert.equal(run.reconciliation?.toolRef, "test.uncertain.write@1.0.0");
  assert.equal(run.reconciliation?.nodeId, "mutating_step");
});

test("P3 UCC-008 & UCC-016: clause-level publication gate blocks missing, skipped, stale, or failed hard-security evidence and persists verified composites", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ucc-p3-verify-"));
  try {
    const rt = await createUccRuntime({ dataDir: dir });

    const candidateIr: CompositionIR = {
      ...GOAL_READINESS_COMPOSITE_IR,
      id: "finance.goal_readiness_verified",
      version: "1.0.0",
      obligations: ["GR-001", "GR-002", "GR-003", "SEC-ISO-001"],
    };
    const compiled = rt.compileDraft(candidateIr);
    assert.equal(compiled.ok, true);
    if (!compiled.ok) throw new Error("unreachable");

    const now = new Date().toISOString();
    const lockDigest = compiled.lock.canonicalDigest;

    // 1. Skipped obligation -> blocked (UCC-008)
    const skippedGate = evaluatePublicationGate(compiled, [
      { obligationId: "GR-001", status: "passed", hardSecurity: false, lockDigest, testIdentity: "t1", verifiedAt: now },
      { obligationId: "GR-002", status: "skipped", hardSecurity: false, lockDigest, testIdentity: "t2", verifiedAt: now },
      { obligationId: "GR-003", status: "passed", hardSecurity: true, lockDigest, testIdentity: "t3", verifiedAt: now },
      { obligationId: "SEC-ISO-001", status: "passed", hardSecurity: true, lockDigest, testIdentity: "t4", verifiedAt: now },
    ]);
    assert.equal(skippedGate.allowed, false);
    assert.ok(skippedGate.diagnostics.some((d) => d.code === "UCC_STALE_EVIDENCE"));

    // 2. Stale lockDigest -> blocked (UCC-008)
    const staleGate = evaluatePublicationGate(compiled, [
      { obligationId: "GR-001", status: "passed", hardSecurity: false, lockDigest: "sha256:old_stale_digest_0000", testIdentity: "t1", verifiedAt: now },
      { obligationId: "GR-002", status: "passed", hardSecurity: false, lockDigest, testIdentity: "t2", verifiedAt: now },
      { obligationId: "GR-003", status: "passed", hardSecurity: true, lockDigest, testIdentity: "t3", verifiedAt: now },
      { obligationId: "SEC-ISO-001", status: "passed", hardSecurity: true, lockDigest, testIdentity: "t4", verifiedAt: now },
    ]);
    assert.equal(staleGate.allowed, false);

    // 3. Hard security failure CANNOT be masked by 75%+ aggregate score (UCC-016)!
    const secFailGate = evaluatePublicationGate(compiled, [
      { obligationId: "GR-001", status: "passed", hardSecurity: false, lockDigest, testIdentity: "t1", verifiedAt: now },
      { obligationId: "GR-002", status: "passed", hardSecurity: false, lockDigest, testIdentity: "t2", verifiedAt: now },
      { obligationId: "GR-003", status: "passed", hardSecurity: false, lockDigest, testIdentity: "t3", verifiedAt: now },
      { obligationId: "SEC-ISO-001", status: "failed", hardSecurity: true, lockDigest, testIdentity: "t4", verifiedAt: now },
    ], ["SEC-ISO-001"]);
    assert.equal(secFailGate.allowed, false);
    assert.equal(secFailGate.aggregatePassRatePct, 75);
    assert.deepEqual(secFailGate.hardSecurityFailures, ["SEC-ISO-001"]);

    // 4. All obligations passing with exact lockDigest -> allowed & persisted across restart!
    const fullEvidence: EvidenceRecord[] = [
      { obligationId: "GR-001", status: "passed", hardSecurity: false, lockDigest, testIdentity: "t1", verifiedAt: now },
      { obligationId: "GR-002", status: "passed", hardSecurity: false, lockDigest, testIdentity: "t2", verifiedAt: now },
      { obligationId: "GR-003", status: "passed", hardSecurity: true, lockDigest, testIdentity: "t3", verifiedAt: now },
      { obligationId: "SEC-ISO-001", status: "passed", hardSecurity: true, lockDigest, testIdentity: "t4", verifiedAt: now },
    ];
    const pub = rt.publishVerified(candidateIr, fullEvidence, ["GR-003", "SEC-ISO-001"]);
    assert.equal(pub.ok, true);

    // Reload runtime from same dataDir -> published composite is restored automatically!
    const rtReloaded = await createUccRuntime({ dataDir: dir });
    assert.ok(rtReloaded.catalog.get("finance.goal_readiness_verified@1.0.0"), "Published composite must survive restart");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
