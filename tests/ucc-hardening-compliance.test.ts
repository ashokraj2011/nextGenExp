import assert from "node:assert/strict";
import test from "node:test";
import type { Principal } from "@sfield/core";
import { validateNativeToolSchemaConformance } from "../packages/composition";
import { createUccRuntime } from "../apps/server/ucc-runtime";
import { lowerLegacyWorkflowToCir } from "../apps/server/ucc-workflow-bridge";
import { defaultWorkflowDefinitions } from "../apps/server/workflow-engine";
import { testClient } from "./client";
import { startTestPreview } from "./preview";

const OPERATOR_PRINCIPAL: Principal = {
  tenantId: "tenant-alpha",
  subjectId: "operator-1",
  roles: ["ucc-runner", "operator"],
  attributes: {},
};

const OTHER_TENANT_PRINCIPAL: Principal = {
  tenantId: "tenant-beta",
  subjectId: "operator-2",
  roles: ["ucc-runner", "operator"],
  attributes: {},
};

test("UCC-005 & UCC-004: validateNativeToolSchemaConformance rejects unmapped inputs, type mismatches, missing outputs, and write-as-read downcasting", async () => {
  const ucc = await createUccRuntime();

  const nativeTool = {
    ref: "billing.invoice.charge@1.0.0",
    effect: "write" as const,
    inputSchema: {
      type: "object",
      required: ["accountId", "amountCents"],
      properties: {
        accountId: { type: "string" },
        amountCents: { type: "integer" },
      },
    },
    outputSchema: {
      type: "object",
      required: ["receiptId", "status"],
      properties: {
        receiptId: { type: "string" },
        status: { type: "string" },
      },
    },
  };

  // 1. Write-as-read weakening + unmapped required field + type mismatch (string port -> integer native input)
  const broken = validateNativeToolSchemaConformance(
    {
      schemaVersion: "ucc/1",
      id: "billing.invoice.charge",
      version: "1.0.0",
      kind: "operation",
      title: "Broken Charge Wrapper",
      description: "Intentionally invalid native schema wrapper.",
      owner: "billing",
      visibility: "tenant",
      semanticTags: ["billing"],
      effect: "read", // Violates UCC-004 against write native tool
      ports: {
        inputs: {
          account: { typeRef: "shared.etl_alias@1.0.0", required: true },
          wrongAmount: { typeRef: "shared.etl_alias@1.0.0", required: true }, // string vs integer!
        },
        outputs: {
          receipt: { typeRef: "finance.contribution_receipt@1.0.0", required: true },
        },
      },
      behavior: { deterministic: false, idempotency: "idempotent", consistency: "strong", errors: [] },
      obligations: [],
      implementation: {
        kind: "sfield_tool",
        ref: "billing.invoice.charge@1.0.0",
        inputMap: {
          // accountId intentionally omitted (missing required native input)
          amountCents: { from: "input.wrongAmount", pointer: "" },
        },
        outputMap: {
          receipt: { from: "result", pointer: "/nonexistent_field" },
        },
      },
    },
    nativeTool,
    ucc.types,
  );
  assert.equal(broken.ok, false);
  assert.ok(broken.diagnostics.some((d) => d.code === "UCC_UNSAFE_EFFECT"));
  assert.ok(broken.diagnostics.some((d) => d.code === "UCC_NATIVE_SCHEMA_MISMATCH" && d.message.includes("accountId")));
  assert.ok(broken.diagnostics.some((d) => d.code === "UCC_NATIVE_SCHEMA_MISMATCH" && d.message.includes("amountCents")));
  assert.ok(broken.diagnostics.some((d) => d.code === "UCC_NATIVE_SCHEMA_MISMATCH" && d.message.includes("nonexistent_field")));

  // 2. Valid schema-conformant wrapper passes registerVerifiedOperation
  ucc.types.register({
    id: "billing.charge_receipt",
    version: "1.0.0",
    description: "Charge receipt object",
    jsonSchema: {
      type: "object",
      required: ["receiptId", "status"],
      properties: {
        receiptId: { type: "string" },
        status: { type: "string" },
      },
    },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });

  const valid = ucc.registerVerifiedOperation(
    {
      schemaVersion: "ucc/1",
      id: "billing.invoice.charge",
      version: "1.0.0",
      kind: "operation",
      title: "Verified Charge Wrapper",
      description: "Conforms strictly to native tool schema and write effect.",
      owner: "billing",
      visibility: "tenant",
      semanticTags: ["billing"],
      effect: "write",
      ports: {
        inputs: {
          account: { typeRef: "shared.etl_alias@1.0.0", required: true },
          amountCents: { typeRef: "money.usd_cents@1.0.0", required: true },
        },
        outputs: {
          receipt: { typeRef: "billing.charge_receipt@1.0.0", required: true },
        },
      },
      behavior: { deterministic: false, idempotency: "idempotent", consistency: "strong", errors: [] },
      obligations: [],
      implementation: {
        kind: "sfield_tool",
        ref: "billing.invoice.charge@1.0.0",
        inputMap: {
          accountId: { from: "input.account", pointer: "" },
          amountCents: { from: "input.amountCents", pointer: "" },
        },
        outputMap: {
          receipt: { from: "result", pointer: "" },
        },
      },
    },
    nativeTool,
  );
  assert.equal(valid.ok, true);
});

test("UCC-008, UCC-009 & UCC-010: runtime revocation, catalog tamper detection, and cross-tenant resume fail closed", async () => {
  const ucc = await createUccRuntime();

  // 1. Pause a governed write run for tenant-alpha
  const paused = await ucc.runComposite(
    "finance.goal_boost_plan@1.0.0",
    { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001", boostCents: 15_000 },
    OPERATOR_PRINCIPAL,
  );
  assert.equal(paused.status, "waiting_approval");

  // 2. UCC-010: Cross-tenant resume attempt MUST fail closed
  await assert.rejects(
    () =>
      ucc.resumeRun(
        paused.runId,
        {
          approved: true,
          approvedBy: "intruder",
          payloadDigest: String(paused.interrupt?.payload?.payloadDigest ?? ""),
        },
        OTHER_TENANT_PRINCIPAL,
      ),
    /UCC_TENANT_MISMATCH/,
  );

  // 3. UCC-009: Revoking a pinned dependency while waiting blocks both resumeRun AND new runComposite calls
  ucc.catalog.quarantine("finance.goal.contribution_plan.apply@1.0.0");

  await assert.rejects(
    () =>
      ucc.resumeRun(
        paused.runId,
        {
          approved: true,
          approvedBy: "operator-1",
          payloadDigest: String(paused.interrupt?.payload?.payloadDigest ?? ""),
        },
        OPERATOR_PRINCIPAL,
      ),
    /UCC_DEPENDENCY_REVOKED/,
  );

  await assert.rejects(
    () =>
      ucc.runComposite(
        "finance.goal_boost_plan@1.0.0",
        { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001", boostCents: 15_000 },
        OPERATOR_PRINCIPAL,
      ),
    /UCC_DEPENDENCY_REVOKED/,
  );

  // 4. UCC-008: Tampering with a pinned dependency manifest in place triggers UCC_CATALOG_TAMPERED
  const portEntry = ucc.catalog.get("finance.portfolio.read@1.0.0");
  assert.ok(portEntry);
  portEntry.manifest.description = "TAMPERED DESCRIPTION WITHOUT RECOMPILE";
  await assert.rejects(
    () =>
      ucc.runComposite(
        "finance.goal_readiness@1.0.0",
        { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001" },
        OPERATOR_PRINCIPAL,
      ),
    /UCC_CATALOG_TAMPERED/,
  );
});

test("SPEC-UCC §15.1 & §16.1: legacy ETL workflow lowers deterministically to CIR/1 with exact differential parity, rejects async_job, and passes 16/16 compliance", async () => {
  const preview = await startTestPreview();
  try {
    const client = await testClient(preview.url);

    // 1. Run legacy wealth_goal_etl_pipeline via legacy workflow-engine.ts
    const legacyRes = await client.request<{
      run: { status: string };
      output: Record<string, unknown>;
    }>(
      "/api/admin/workflow-pipeline-run",
      { workflowId: "wealth_goal_etl_pipeline", domainId: "wealth", personaId: "demo-learner" },
      200,
    );
    assert.equal(legacyRes.run.status, "completed");

    // 2. Lower the exact same WorkflowDefinition to CIR/1, compile, and run on UCC/sfield with 0 LLM calls
    const allBuiltIn = defaultWorkflowDefinitions(new Date().toISOString());
    const etlDef = allBuiltIn.find((w) => w.id === "wealth_goal_etl_pipeline");
    assert.ok(etlDef, "Expected built-in wealth_goal_etl_pipeline");

    const lowered = lowerLegacyWorkflowToCir(etlDef);
    assert.equal(lowered.ok, true);
    if (!lowered.ok) return;

    const ucc = await createUccRuntime();
    const published = ucc.publishDraft(lowered.ir, { persist: false });
    assert.equal(published.ok, true, published.ok ? "" : JSON.stringify(published.diagnostics, null, 2));
    if (!published.ok) return;

    const uccRun = await ucc.runComposite(
      published.ref,
      { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001" },
      OPERATOR_PRINCIPAL,
    );
    assert.equal(uccRun.status, "completed", uccRun.error ?? "");
    assert.equal(uccRun.llmCalls, 0);

    // Exact differential output parity between legacy engine and compiled CIR/1 graph!
    assert.deepEqual(uccRun.outputs?.record, legacyRes.output);

    // 3. Legacy workflow with simulated async_job MUST be explicitly rejected with fallbackReason
    const asyncWf = allBuiltIn.find((w) => w.steps.some((s) => s.type === "async_job"));
    assert.ok(asyncWf, "Expected a built-in workflow containing async_job");
    const rejected = lowerLegacyWorkflowToCir(asyncWf);
    assert.equal(rejected.ok, false);
    if (!rejected.ok) {
      assert.ok(rejected.fallbackReason.includes(asyncWf.id));
      assert.ok(rejected.unsupportedSteps.some((s) => s.type === "async_job"));
    }

    // 4. Verify HTTP lowering endpoints + 16/16 live compliance scorecard
    const httpLowerOk = await client.request<{ ok: boolean; compiled?: { ok: boolean; ref: string } }>(
      "/api/ucc/workflows/lower",
      { workflowId: "wealth_goal_etl_pipeline", compile: true },
      200,
    );
    assert.equal(httpLowerOk.ok, true);
    assert.equal(httpLowerOk.compiled?.ok, true);

    const httpLowerReject = await client.request<{ ok: boolean; fallbackReason: string }>(
      "/api/ucc/workflows/lower",
      { workflowId: asyncWf.id, compile: true },
      422,
    );
    assert.equal(httpLowerReject.ok, false);
    assert.ok(httpLowerReject.fallbackReason.length > 0);

    const compliance = await client.request<{
      specVersion: string;
      status: string;
      clausesVerified: number;
      clausesTotal: number;
      metrics: {
        applicationPacks: number;
        reusedCapabilitiesAcrossApps: number;
        reuseThresholdMet: boolean;
        deterministicLlmRoutingCalls: number;
      };
    }>("/api/ucc/compliance", undefined, 200);
    assert.equal(compliance.clausesVerified, 16);
    assert.equal(compliance.clausesTotal, 16);
    assert.equal(compliance.metrics.reuseThresholdMet, true);
    assert.equal(compliance.metrics.deterministicLlmRoutingCalls, 0);
    assert.ok(compliance.metrics.applicationPacks >= 3);
  } finally {
    await preview.close();
  }
});
