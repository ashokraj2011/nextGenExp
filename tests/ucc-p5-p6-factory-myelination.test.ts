import assert from "node:assert/strict";
import test from "node:test";
import type { CapabilityCandidate, CompositionIR, EvidenceRecord } from "../packages/composition";
import { createUccRuntime, GOAL_READINESS_COMPOSITE_IR } from "../apps/server/ucc-runtime";

const OPERATOR_PRINCIPAL = {
  tenantId: "pzn-demo",
  subjectId: "ucc-p5-p6-operator",
  roles: ["operator", "ucc-runner"],
  attributes: {},
};

test("P5 UCC-014: Intent-to-CIR planner plans existing matches, emits structured gaps for missing behavior, rejects unverified candidates, and accepts verified CapabilityFactory output", async () => {
  const ucc = await createUccRuntime();

  // 1. Existing capability match -> deterministic CIR/1 compilation preview
  const matched = ucc.planIntent("Check goal readiness and audit status");
  assert.equal(matched.status, "planned");
  assert.equal(matched.gaps.length, 0);
  assert.ok(matched.compilationPreview?.lock.canonicalDigest.startsWith("sha256:"));

  // 2. Missing capability -> structured CapabilityGapRequest (never fabricates nonexistent refs!)
  const missing = ucc.planIntent("Calculate maritime customs duty tariff for cargo");
  assert.equal(missing.status, "gaps_detected");
  assert.equal(missing.proposedIr, undefined);
  assert.equal(missing.gaps.length, 1);
  assert.equal(missing.gaps[0]!.kind, "missing_capability");
  const gapId = missing.gaps[0]!.gapId;

  // 3. Unverified candidate from SFlow/CI (missing evidence or mismatched digest) MUST be rejected!
  const unverifiedCandidate: CapabilityCandidate = {
    candidateId: "cand_customs_v1",
    gapId,
    artifactDigest: "sha256:customs_build_12345678",
    manifest: {
      schemaVersion: "ucc/1",
      id: "customs.tariff.calculate",
      version: "1.0.0",
      kind: "operation",
      title: "Calculate Customs Tariff",
      description: "Calculates import duty tariff.",
      owner: "trade-ops",
      visibility: "tenant",
      semanticTags: ["customs", "tariff", "maritime"],
      effect: "read",
      ports: {
        inputs: { cargoCode: { typeRef: "shared.text_label@1.0.0", required: true } },
        outputs: { card: { typeRef: "shared.status_card@1.0.0", required: true } },
      },
      behavior: { deterministic: true, idempotency: "read_only", consistency: "strong", errors: [] },
      implementation: {
        kind: "sfield_tool",
        ref: "shared.status.project@1.0.0",
        inputMap: {},
        outputMap: { card: { from: "result", pointer: "" } },
      },
      obligations: [
        { id: "TARIFF-001", statement: "Duty rate matches harmonized schedule.", verification: ["contract"], hardSecurity: false },
        { id: "TARIFF-SEC-001", statement: "No cross-tenant manifest leakage.", verification: ["authorization"], hardSecurity: true },
      ],
    },
    evidence: [
      {
        obligationId: "TARIFF-001",
        status: "passed",
        hardSecurity: false,
        lockDigest: "sha256:customs_build_12345678",
        testIdentity: "customs.contract.test",
        verifiedAt: new Date().toISOString(),
      },
      // Missing TARIFF-SEC-001!
    ],
    provenance: {
      factoryId: "sflow-factory",
      jobId: "job_901",
      buildDigest: "sha256:customs_build_12345678",
      createdAt: new Date().toISOString(),
    },
  };

  const rejected = ucc.importManufacturedCandidate(unverifiedCandidate);
  assert.equal(rejected.ok, false);
  assert.ok(rejected.diagnostics.some((d) => d.code === "UCC_STALE_EVIDENCE"));
  assert.equal(ucc.catalog.get("customs.tariff.calculate@1.0.0"), undefined, "Unverified candidate must NOT enter catalog");

  // 4. Verified candidate with complete matching evidence -> accepted & gap marked verified!
  const verifiedCandidate: CapabilityCandidate = {
    ...unverifiedCandidate,
    evidence: [
      ...unverifiedCandidate.evidence,
      {
        obligationId: "TARIFF-SEC-001",
        status: "passed",
        hardSecurity: true,
        lockDigest: "sha256:customs_build_12345678",
        testIdentity: "customs.auth.test",
        verifiedAt: new Date().toISOString(),
      },
    ],
  };

  const accepted = ucc.importManufacturedCandidate(verifiedCandidate);
  assert.equal(accepted.ok, true);
  assert.equal(accepted.ref, "customs.tariff.calculate@1.0.0");
  assert.ok(ucc.catalog.get("customs.tariff.calculate@1.0.0"));
  assert.equal(ucc.listGaps().find((g) => g.gapId === gapId)?.status, "verified");
});

test("P6 UCC-015: sevolve observes repeated runs, collapses unsafe chains, blocks promotion on failed shadow/security gate, and publishes verified myelinated composites", async () => {
  const ucc = await createUccRuntime();

  // 1. Run finance.goal_readiness@1.0.0 multiple times -> real runs strengthen Hebbian weight automatically!
  for (let i = 0; i < 5; i++) {
    const r = await ucc.runComposite(
      "finance.goal_readiness@1.0.0",
      { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001" },
      OPERATOR_PRINCIPAL,
    );
    assert.equal(r.status, "completed");
  }

  const chains = ucc.myelination.listObservedChains();
  assert.ok(chains.length >= 1);
  const topChain = chains[0]!;
  assert.ok(topChain.synapticWeight >= 0.72, `Expected strengthened weight >= 0.72, got ${topChain.synapticWeight}`);
  assert.equal(topChain.eligibleForMyelination, true);

  // 2. Safety violation immediately collapses weight and blocks eligibility!
  const toxicRes = ucc.myelination.recordObservation({
    traceId: "tr_toxic_1",
    capabilityChain: ["rogue.a@1.0.0", "rogue.b@1.0.0"],
    succeeded: false,
    humanAccepted: false,
    sfieldViolations: 1,
    tokensUsed: 900,
    latencyMs: 300,
    observedAt: new Date().toISOString(),
  });
  assert.ok(toxicRes.weight < 0.25);
  assert.equal(toxicRes.eligibleForMyelination, false);

  // 3. Propose a myelinated composite from the strong observed chain
  const myelIr: CompositionIR = {
    ...GOAL_READINESS_COMPOSITE_IR,
    id: "finance.goal_readiness_myelinated",
    version: "1.0.0",
    title: "Myelinated Goal Readiness Macro",
    obligations: ["GR-001", "MYEL-SEC-001"],
  };
  const cand = ucc.myelination.proposeMyelination(topChain.chainKey, myelIr, ucc.catalog, ucc.types);
  assert.equal(cand.status, "proposed");
  assert.ok(cand.lockDigest);

  // 4. UCC-015: sevolve CANNOT promote when a shadow/security clause fails!
  const failedGate = ucc.promoteMyelinationCandidate(
    cand.candidateId,
    [
      { obligationId: "GR-001", status: "passed", hardSecurity: false, lockDigest: cand.lockDigest!, testIdentity: "shadow_eq", verifiedAt: new Date().toISOString() },
      { obligationId: "MYEL-SEC-001", status: "failed", hardSecurity: true, lockDigest: cand.lockDigest!, testIdentity: "shadow_sec", verifiedAt: new Date().toISOString() },
    ],
    ["MYEL-SEC-001"],
  );
  assert.equal(failedGate.ok, false);
  assert.equal(ucc.catalog.get("finance.goal_readiness_myelinated@1.0.0"), undefined);

  // 5. Once all clauses pass with matching lockDigest -> publishes cleanly and runs with 0 LLM calls!
  const passingEvidence: EvidenceRecord[] = [
    { obligationId: "GR-001", status: "passed", hardSecurity: false, lockDigest: cand.lockDigest!, testIdentity: "shadow_eq", verifiedAt: new Date().toISOString() },
    { obligationId: "MYEL-SEC-001", status: "passed", hardSecurity: true, lockDigest: cand.lockDigest!, testIdentity: "shadow_sec", verifiedAt: new Date().toISOString() },
  ];
  const promoted = ucc.promoteMyelinationCandidate(cand.candidateId, passingEvidence, ["MYEL-SEC-001"]);
  assert.equal(promoted.ok, true);

  const myelRun = await ucc.runComposite(
    "finance.goal_readiness_myelinated@1.0.0",
    { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001" },
    OPERATOR_PRINCIPAL,
  );
  assert.equal(myelRun.status, "completed");
  assert.equal(myelRun.llmCalls, 0);

  // 6. Quarantine immediately revokes the myelinated composite from execution!
  assert.equal(ucc.myelination.quarantineCandidate(cand.candidateId, ucc.catalog), true);
  await assert.rejects(
    () => ucc.runComposite("finance.goal_readiness_myelinated@1.0.0", { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001" }, OPERATOR_PRINCIPAL),
    /not found/i,
  );
});
