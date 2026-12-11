import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { makeEdgeId, NeuralMeshEngine } from "../packages/sevolve";
import { BUILT_IN_MESH_NODES } from "../apps/server/sevolve-mesh-bridge";
import { testClient } from "./client";
import { startTestPreview } from "./preview";

test("sevolve v2 Mesh boundary: packages/sevolve is 100% standalone (zero UI, React, or server imports)", () => {
  const dir = join(process.cwd(), "packages", "sevolve");
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
  assert.ok(files.includes("mesh-contracts.ts"));
  assert.ok(files.includes("mesh-engine.ts"));
  assert.ok(files.includes("myelination-compiler.ts"));
  for (const file of files) {
    const src = readFileSync(join(dir, file), "utf8");
    assert.doesNotMatch(src, /from\s+["'][^"']*(apps\/web|apps\/server|react)/i, `${file} must not import UI/server/React`);
  }
});

test("sevolve v2 Mesh: smass auto-wiring, zero-trust privilege narrowing, TTL grant gating, cycle/budget guards, Hebbian LTP/LTD & pruning", () => {
  const mesh = new NeuralMeshEngine();
  for (const node of BUILT_IN_MESH_NODES) {
    mesh.registerNode(node);
  }

  // 1. smass contract matching automatically seeded nascent synapses at w = 0.30
  const e1 = makeEdgeId("node.brokerage.holdings", "sig://wealth.cash.excess@v1", "node.wealth.goal_planner");
  const e2 = makeEdgeId("node.wealth.goal_planner", "sig://wealth.goal.shortfall@v1", "node.pzn.treatment_selector");
  const e3 = makeEdgeId("node.pzn.treatment_selector", "sig://pzn.treatment.decision@v1", "node.funding.portal");
  const e4 = makeEdgeId("node.funding.portal", "sig://funding.transfer.completed@v1", "node.sphoton.verified_ui");
  const ePromo = makeEdgeId("node.brokerage.holdings", "sig://wealth.cash.excess@v1", "node.promo.banner");

  assert.equal(mesh.getEdge(e1)?.weight, 0.30);
  assert.equal(mesh.getEdge(e1)?.state, "nascent");
  assert.equal(mesh.getEdge(e3)?.weight, 0.30);
  assert.equal(mesh.getEdge(ePromo)?.weight, 0.30);

  // 2. Monotone privilege narrowing: decisionAllowedTools omits "funding.transfer" -> Funding Portal blocked
  const narrowed = mesh.propagateSignal(
    {
      traceId: "tr_narrow_1",
      identity: { userId: "u1", mid: "M1", tenantId: "t1" },
      securityContext: {
        effectiveAllowedTools: ["portfolio.read", "goal.read", "ts.decide", "funding.transfer"],
        userRbacTools: ["portfolio.read", "goal.read", "ts.decide", "funding.transfer"],
        decisionAllowedTools: ["portfolio.read", "goal.read", "ts.decide"], // omits funding.transfer!
        activeGrantIds: ["g1"],
      },
      energyBudget: { remainingTokens: 10_000, remainingLatencyMs: 5_000, remainingUsd: 0.25 },
      signalUri: "sig://wealth.cash.excess@v1",
      payload: { mid: "M1", excessUsd: 8000 },
      verifiedProvenance: { emittedByNodeId: "node.brokerage.holdings", sfieldRunId: "sf_1", emittedAt: new Date().toISOString() },
    },
    {
      grants: [{ grantId: "g1", mid: "M1", toolRef: "funding.transfer@1.0.0", expiresAt: new Date(Date.now() + 60_000).toISOString() }],
    },
  );
  assert.ok(narrowed.blockedHops.some((h) => h.targetNodeId === "node.funding.portal" && h.status === "blocked_privilege"));
  assert.ok(!narrowed.firedNodeIds.includes("node.funding.portal"));

  // 3. Expired TTL EligibilityGrant blocks Funding Portal (`blocked_grant`)
  const expiredGrant = mesh.propagateSignal(
    {
      traceId: "tr_exp_grant",
      identity: { userId: "u1", mid: "M1", tenantId: "t1" },
      securityContext: {
        effectiveAllowedTools: ["portfolio.read", "goal.read", "ts.decide", "funding.transfer"],
        activeGrantIds: ["g_old"],
      },
      energyBudget: { remainingTokens: 10_000, remainingLatencyMs: 5_000, remainingUsd: 0.25 },
      signalUri: "sig://wealth.cash.excess@v1",
      payload: { mid: "M1", excessUsd: 8000 },
      verifiedProvenance: { emittedByNodeId: "node.brokerage.holdings", sfieldRunId: "sf_2", emittedAt: new Date().toISOString() },
    },
    {
      grants: [{ grantId: "g_old", mid: "M1", toolRef: "funding.transfer@1.0.0", expiresAt: new Date(Date.now() - 10_000).toISOString() }],
    },
  );
  assert.ok(expiredGrant.blockedHops.some((h) => h.targetNodeId === "node.funding.portal" && h.status === "blocked_grant"));

  // 4. senergy metabolic budget guard stops runaway cascade when remainingTokens is exhausted
  const lowBudget = mesh.propagateSignal({
    traceId: "tr_budget",
    identity: { userId: "u1", mid: "M1", tenantId: "t1" },
    securityContext: { effectiveAllowedTools: ["portfolio.read", "goal.read", "ts.decide"] },
    energyBudget: { remainingTokens: 50, remainingLatencyMs: 5_000, remainingUsd: 0.25 },
    signalUri: "sig://wealth.cash.excess@v1",
    payload: { mid: "M1" },
    verifiedProvenance: { emittedByNodeId: "node.brokerage.holdings", sfieldRunId: "sf_3", emittedAt: new Date().toISOString() },
  });
  assert.ok(lowBudget.blockedHops.some((h) => h.status === "blocked_budget"));

  // 5. Repeated human dismissals prune speculative Promo Banner edge (w < 0.15 -> pruned)
  for (let i = 0; i < 10; i++) {
    mesh.recordTrace({
      traceId: `tr_dismiss_${i}`,
      edgeIds: [ePromo],
      nodeChain: ["node.brokerage.holdings", "node.promo.banner"],
      outcome: "dismissed",
      tokensUsed: 650,
      latencyMs: 190,
      usdCost: 0.002,
      sfieldPassed: true,
      claimCheckPassed: true,
      schemaPassed: true,
    });
  }
  const promoEdge = mesh.getEdge(ePromo)!;
  assert.equal(promoEdge.state, "pruned");
  assert.ok(promoEdge.weight < 0.15);

  // 6. Homeostatic decay gently weakens idle non-myelinated edges
  const beforeDecay = mesh.getEdge(e1)!.weight;
  mesh.applyHomeostaticDecay(10);
  assert.ok(mesh.getEdge(e1)!.weight < beforeDecay);

  // Verify e4 exists for completeness
  assert.ok(mesh.getEdge(e4));
});

test("sevolve v2 Mesh: Hebbian strengthening -> Myelination compilation -> Emergent macro auto-wiring -> smass drift auto-demyelination", () => {
  const mesh = new NeuralMeshEngine();
  for (const node of BUILT_IN_MESH_NODES) {
    mesh.registerNode(node);
  }

  const e1 = makeEdgeId("node.brokerage.holdings", "sig://wealth.cash.excess@v1", "node.wealth.goal_planner");
  const e2 = makeEdgeId("node.wealth.goal_planner", "sig://wealth.goal.shortfall@v1", "node.pzn.treatment_selector");
  const e3 = makeEdgeId("node.pzn.treatment_selector", "sig://pzn.treatment.decision@v1", "node.funding.portal");
  const e4 = makeEdgeId("node.funding.portal", "sig://funding.transfer.completed@v1", "node.sphoton.verified_ui");

  // Simulate 15 verified completed traces along Brokerage -> Goal -> PZN/TS -> Funding -> sphoton
  for (let i = 0; i < 15; i++) {
    mesh.recordTrace({
      traceId: `tr_good_${i}`,
      edgeIds: [e1, e2, e3, e4],
      nodeChain: [
        "node.brokerage.holdings",
        "node.wealth.goal_planner",
        "node.pzn.treatment_selector",
        "node.funding.portal",
        "node.sphoton.verified_ui",
      ],
      outcome: "completed",
      tokensUsed: 620,
      latencyMs: 475,
      usdCost: 0.0021,
      sfieldPassed: true,
      claimCheckPassed: true,
      schemaPassed: true,
    });
  }

  // All 4 edges cross w >= 0.80 & strongMinSuccesses >= 10 -> "strong"
  for (const eid of [e1, e2, e3, e4]) {
    assert.equal(mesh.getEdge(eid)?.state, "strong", `Expected ${eid} to be strong`);
    assert.ok((mesh.getEdge(eid)?.weight ?? 0) >= 0.80);
  }

  // Shadow Golden Eval Gate blocks below 85%
  const blockedScan = mesh.scanAndProposeMyelination({ shadowGoldenScorePct: 72 });
  assert.equal(blockedScan.length, 0);

  // Passing Shadow Golden Eval (98%) proposes a write-tier pathway for HITL approval (NOT auto-promoted!)
  const proposed = mesh.scanAndProposeMyelination({ shadowGoldenScorePct: 98 });
  assert.equal(proposed.length, 1);
  const pw = proposed[0]!;
  assert.equal(pw.status, "proposed");
  assert.equal(pw.riskTier, "high");
  assert.equal(pw.compiledWorkflow.grammarVersion, "sfield.workflow.v1");
  assert.equal(pw.compiledWorkflow.llmRoutingCalls, 0);
  assert.equal(pw.emergentManifest.kind, "myelinated_macro");
  assert.equal(pw.emergentManifest.requiresEligibilityGrant, true);

  // Approve & Myelinate -> constituent edges become "myelinated" and emergent macro joins the live mesh!
  const approved = mesh.approveMyelination(pw.pathwayId);
  assert.equal(approved.ok, true);
  assert.equal(mesh.getPathway(pw.pathwayId)?.status, "active");
  assert.equal(mesh.getEdge(e1)?.state, "myelinated");
  assert.ok(mesh.getNode(pw.emergentManifest.nodeId));

  // Plug in a brand-new independent app ("Analytics Telemetry") receiving ui.surface.rendered@v1 -> auto-wires to emergent macro!
  const reg = mesh.registerNode({
    nodeId: "node.analytics.telemetry",
    version: "1.0.0",
    label: "Outcome Analytics",
    kind: "app",
    effect: "read",
    receives: [{ signalUri: "sig://ui.surface.rendered@v1", requiredFields: ["surfaceId"], description: "Surface telemetry" }],
    gives: [{ signalUri: "sig://analytics.kpi.recorded@v1", requiredFields: ["surfaceId"], description: "Recorded KPI" }],
    requiredPermissions: [],
    requiresEligibilityGrant: false,
    endpointOrToolRef: "analytics.kpi.record@1.0.0",
    status: "active",
  });
  assert.ok(
    reg.seededEdges.some((e) => e.sourceNodeId === pw.emergentManifest.nodeId && e.targetNodeId === "node.analytics.telemetry"),
    "New independent app should auto-wire directly onto the emergent myelinated macro-capability!",
  );

  // smass schema drift on Goal Planner -> quarantines Goal Planner edges AND atomically demyelinates active macro!
  const drift = mesh.reportSchemaDrift("node.wealth.goal_planner", ["gapUsd"]);
  assert.ok(drift.quarantinedEdgeIds.length >= 2);
  assert.deepEqual(drift.demyelinatedPathwayIds, [pw.pathwayId]);
  assert.equal(mesh.getPathway(pw.pathwayId)?.status, "demyelinated");
  assert.equal(mesh.getNode(pw.emergentManifest.nodeId)?.status, "deprecated");
  // Non-drifted constituent edge (e3) cleanly rolled back from "myelinated" to "strong"
  assert.equal(mesh.getEdge(e3)?.state, "strong");
});

test("sevolve v2 Mesh HTTP API: full lifecycle via /api/admin/sevolve/mesh/* endpoints", async () => {
  const preview = await startTestPreview();
  try {
    const client = await testClient(preview.url);

    const initial = await client.request<{ summary: { totalNodes: number; totalEdges: number } }>(
      "/api/admin/sevolve/mesh",
      undefined,
      200,
    );
    assert.ok(initial.summary.totalNodes >= 6);
    assert.ok(initial.summary.totalEdges >= 5);

    // Fire 14 verified runs in one burst -> edges become strong & macro pathway proposed
    const burst = await client.request<{
      runsExecuted: number;
      newPathways: Array<{ pathwayId: string; status: string }>;
      view: { summary: { proposedPathways: number } };
    }>(
      "/api/admin/sevolve/mesh/signal",
      { repeatCount: 14, outcome: "completed", includeValidGrant: true, shadowGoldenScorePct: 98 },
      200,
    );
    assert.equal(burst.runsExecuted, 14);
    assert.ok(burst.newPathways.length >= 1);
    const pathwayId = burst.newPathways[0]!.pathwayId;

    // Approve myelination via /api/admin/sevolve/mesh/myelinate/:pathwayId
    const approved = await client.request<{ ok: boolean; view: { summary: { activePathways: number; macroNodes: number } } }>(
      `/api/admin/sevolve/mesh/myelinate/${encodeURIComponent(pathwayId)}`,
      { action: "approve" },
      200,
    );
    assert.equal(approved.ok, true);
    assert.ok(approved.view.summary.activePathways >= 1);
    assert.ok(approved.view.summary.macroNodes >= 1);

    // Plug in Tax Optimizer dynamically via /api/admin/sevolve/mesh/nodes
    const taxRes = await client.request<{ seededEdges: Array<{ edgeId: string }> }>(
      "/api/admin/sevolve/mesh/nodes",
      {
        nodeId: "node.tax.optimizer",
        version: "1.0.0",
        label: "Tax Optimizer",
        kind: "app",
        effect: "read",
        receives: [{ signalUri: "sig://funding.transfer.completed@v1", requiredFields: ["mid"], description: "Transfer receipt" }],
        gives: [{ signalUri: "sig://tax.lot.optimized@v1", requiredFields: ["mid"], description: "Tax lot summary" }],
        requiredPermissions: [],
        requiresEligibilityGrant: false,
        endpointOrToolRef: "tax.optimizer@1.0.0",
        status: "active",
      },
      200,
    );
    assert.ok(taxRes.seededEdges.length >= 1);

    // Trigger smass schema drift -> auto-demyelinate
    const driftRes = await client.request<{ demyelinatedPathwayIds: string[] }>(
      "/api/admin/sevolve/mesh/drift",
      { nodeId: "node.wealth.goal_planner", driftedFields: ["gapUsd"] },
      200,
    );
    assert.ok(driftRes.demyelinatedPathwayIds.includes(pathwayId));
  } finally {
    await preview.close();
  }
});
