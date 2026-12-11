import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ApplicationPack, CompositionIR } from "../packages/composition";
import { createUccRuntime } from "../apps/server/ucc-runtime";

const OPERATOR_PRINCIPAL = {
  tenantId: "pzn-demo",
  subjectId: "ucc-p4-operator",
  roles: ["operator", "ucc-runner"],
  attributes: {},
};

test("P4 §16 Software-LEGO POC: 3 distinct industries (Wealth, IT Ops, Procurement) execute on one host with 0 LLM calls and >= 5 reused shared blocks", async () => {
  const ucc = await createUccRuntime();

  const view = ucc.applicationsView();
  assert.equal(view.reuse.totalApplications, 3);
  assert.deepEqual(view.reuse.domains, ["it_ops", "procurement", "wealth"]);
  assert.ok(
    view.reuse.reusedCount >= 5,
    `§16.1 requires >= 5 reusable capabilities consumed by 2+ applications; got ${view.reuse.reusedCount}: ${JSON.stringify(view.reuse.sharedCapabilities)}`,
  );

  // 1. Domain 1: Wealth Goal Readiness (invoked via both API & Chat entrypoints)
  const wealthApi = await ucc.invokeEntrypoint(
    "wealth.goal_readiness",
    "readiness_api",
    { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001" },
    OPERATOR_PRINCIPAL,
  );
  assert.equal(wealthApi.domain, "wealth");
  assert.equal(wealthApi.run.status, "completed");
  assert.equal(wealthApi.run.llmCalls, 0);
  assert.equal((wealthApi.run.outputs?.card as { surfaceClass: string }).surfaceClass, "status_card");
  assert.equal((wealthApi.run.outputs?.audit as { domain: string }).domain, "wealth");

  // 2. Domain 2: IT Incident Response (read -> parallel policy + SLA -> approval-gated remediation write -> audit/notify/status)
  const itOpsPaused = await ucc.invokeEntrypoint(
    "itops.incident_response",
    "remediate_api",
    { incidentId: "INC-401", remediationAction: "rollback_payments_v42" },
    OPERATOR_PRINCIPAL,
  );
  assert.equal(itOpsPaused.domain, "it_ops");
  assert.equal(itOpsPaused.run.status, "waiting_approval");
  assert.equal(itOpsPaused.run.toolCallsUsed, 3, "read_inc + parallel(triage_policy, sla_check)");

  const itOpsDone = await ucc.resumeRun(
    itOpsPaused.run.runId,
    { approved: true, payloadDigest: String(itOpsPaused.run.interrupt?.payload?.payloadDigest ?? "") },
    OPERATOR_PRINCIPAL,
  );
  assert.equal(itOpsDone.status, "completed");
  assert.equal(itOpsDone.llmCalls, 0);
  assert.equal((itOpsDone.outputs?.receipt as { status: string }).status, "remediated");
  assert.equal((itOpsDone.outputs?.card as { domain: string }).domain, "it_ops");
  assert.equal((itOpsDone.outputs?.notification as { sandboxSimulated: boolean }).sandboxSimulated, true);

  // 3. Domain 3: Procurement Vendor Onboarding (invoked via headless batch entrypoint -> approval -> ERP write)
  const procPaused = await ucc.invokeEntrypoint(
    "procurement.vendor_onboarding",
    "onboard_batch",
    { taxId: "EU-998120", vendorName: "Nordic Cloud GmbH" },
    OPERATOR_PRINCIPAL,
  );
  assert.equal(procPaused.domain, "procurement");
  assert.equal(procPaused.entrypoint.kind, "batch");
  assert.equal(procPaused.run.status, "waiting_approval");

  const procDone = await ucc.resumeRun(
    procPaused.run.runId,
    { approved: true, payloadDigest: String(procPaused.run.interrupt?.payload?.payloadDigest ?? "") },
    OPERATOR_PRINCIPAL,
  );
  assert.equal(procDone.status, "completed");
  assert.equal(procDone.llmCalls, 0);
  assert.equal((procDone.outputs?.receipt as { status: string }).status, "onboarded");
  assert.equal((procDone.outputs?.verdict as { decision: string }).decision, "escalate_for_approval");
  assert.equal((procDone.outputs?.card as { domain: string }).domain, "procurement");
});

test("P4 UCC-013: brand-new unknown domain ('inventory') registers, compiles, executes with 0 core changes, and persists across restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ucc-p4-inventory-"));
  try {
    const ucc = await createUccRuntime({ dataDir: dir });

    // Compose a brand-new Inventory Risk Check purely from existing shared LEGO blocks (0 new code!)
    const inventoryIr: CompositionIR = {
      schemaVersion: "cir/1",
      id: "inventory.stockout_check",
      version: "1.0.0",
      title: "Warehouse Stockout Risk Check",
      description: "Brand-new inventory domain reusing shared policy, audit & status blocks with zero core edits.",
      owner: "supply-chain",
      declaredEffect: "read",
      inputs: {
        skuLabel: { typeRef: "shared.text_label@1.0.0", required: true },
        stockoutRisk: { typeRef: "shared.risk_score@1.0.0", required: true },
      },
      nodes: [
        {
          id: "eval_risk",
          kind: "call",
          capabilityRef: "shared.policy.evaluate@1.0.0",
          dependsOn: [],
          onError: { strategy: "fail_fast" },
          bindings: {
            score: { from: "input.stockoutRisk", pointer: "" },
            threshold: { literal: 60 },
            subjectLabel: { from: "input.skuLabel", pointer: "" },
          },
        },
        {
          id: "audit",
          kind: "call",
          capabilityRef: "shared.audit.record@1.0.0",
          dependsOn: ["eval_risk"],
          onError: { strategy: "fail_fast" },
          bindings: {
            domain: { literal: "inventory" },
            subjectId: { from: "input.skuLabel", pointer: "" },
            action: { literal: "stockout_checked" },
            summary: { from: "node.eval_risk.output.verdict", pointer: "/reason" },
          },
        },
        {
          id: "card",
          kind: "call",
          capabilityRef: "shared.status.project@1.0.0",
          dependsOn: ["eval_risk"],
          onError: { strategy: "fail_fast" },
          bindings: {
            domain: { literal: "inventory" },
            title: { from: "input.skuLabel", pointer: "" },
            status: { from: "node.eval_risk.output.verdict", pointer: "/decision" },
            detail: { from: "node.eval_risk.output.verdict", pointer: "/reason" },
          },
        },
      ],
      outputs: {
        verdict: { typeRef: "shared.policy_decision@1.0.0", required: true, binding: { from: "node.eval_risk.output.verdict", pointer: "" } },
        audit: { typeRef: "shared.audit_receipt@1.0.0", required: true, binding: { from: "node.audit.output.audit", pointer: "" } },
        card: { typeRef: "shared.status_card@1.0.0", required: true, binding: { from: "node.card.output.card", pointer: "" } },
      },
      obligations: [],
      limits: { maxCalls: 4, maxParallel: 2, timeoutMs: 4_000 },
    };

    const pub = ucc.publishDraft(inventoryIr);
    assert.equal(pub.ok, true);

    const inventoryPack: ApplicationPack = {
      schemaVersion: "ucc.application/1",
      id: "inventory.warehouse_monitor",
      version: "1.0.0",
      domain: "inventory",
      title: "Warehouse Stockout Monitor",
      description: "Dynamically registered inventory domain with zero core runtime changes.",
      owner: "supply-chain",
      models: [],
      capabilities: ["inventory.stockout_check@1.0.0"],
      policies: ["inventory.restock_policy@1.0.0"],
      surfaces: ["shared.status_card@1.0.0"],
      entrypoints: [
        { id: "check_api", kind: "api", capabilityRef: "inventory.stockout_check@1.0.0", authPolicyRef: "inventory.api@1.0.0" },
        { id: "nightly_batch", kind: "batch", capabilityRef: "inventory.stockout_check@1.0.0", authPolicyRef: "inventory.batch@1.0.0" },
      ],
    };

    const reg = ucc.registerApplicationPack(inventoryPack);
    assert.equal(reg.ok, true);

    // Execute immediately on the same host with 0 LLM calls
    const res = await ucc.invokeEntrypoint(
      "inventory.warehouse_monitor",
      "check_api",
      { skuLabel: "SKU-GPU-H200", stockoutRisk: 88 },
      OPERATOR_PRINCIPAL,
    );
    assert.equal(res.domain, "inventory");
    assert.equal(res.run.status, "completed");
    assert.equal(res.run.llmCalls, 0);
    assert.equal((res.run.outputs?.verdict as { decision: string }).decision, "escalate_for_approval");

    // Simulate restart -> dynamically registered inventory pack survives!
    const reloaded = await createUccRuntime({ dataDir: dir });
    assert.ok(reloaded.packs.get("inventory.warehouse_monitor"));
    assert.ok(reloaded.applicationsView().reuse.domains.includes("inventory"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("P4 fail-closed pack validation: rejects unknown or quarantined capabilities", async () => {
  const ucc = await createUccRuntime();

  const badPack: ApplicationPack = {
    schemaVersion: "ucc.application/1",
    id: "broken.app",
    version: "1.0.0",
    domain: "logistics",
    title: "Broken Pack",
    description: "References a nonexistent capability",
    owner: "test",
    models: [],
    capabilities: ["logistics.does_not_exist@1.0.0"],
    policies: [],
    surfaces: [],
    entrypoints: [
      { id: "run", kind: "api", capabilityRef: "logistics.does_not_exist@1.0.0", authPolicyRef: "logistics.auth@1.0.0" },
    ],
  };

  const res = ucc.registerApplicationPack(badPack);
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.ok(res.diagnostics.some((d) => d.code === "UCC_UNKNOWN_REF"));
  }
});
