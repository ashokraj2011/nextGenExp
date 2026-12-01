import assert from "node:assert/strict";
import test from "node:test";
import { testClient } from "./client";
import { startTestPreview } from "./preview";

test("sfield Workflow Studio executes data extraction/transformation pipelines and exposes them directly as live smass VDM sources", async () => {
  const preview = await startTestPreview();
  try {
    const client = await testClient(preview.url);

    // 1. Discover available sfield read sources & exposed workflow tools
    const sourcesRes = await client.request<{
      sources: Array<{ ref: string }>;
      exposedWorkflowTools: Array<{ ref: string; outputs: { properties?: Record<string, unknown> } }>;
    }>("/api/admin/workflow-sources", undefined, 200);
    assert.ok(sourcesRes.sources.some((s) => s.ref === "portfolio.snapshot.read@1.0.0"));
    assert.ok(sourcesRes.exposedWorkflowTools.some((t) => t.ref === "workflow.wealth_goal_etl_pipeline@1.0.0"));
    assert.ok(sourcesRes.exposedWorkflowTools.some((t) => t.ref === "workflow.ops_incident_health_etl@1.0.0"));

    // 2. Execute the sfield Wealth ETL pipeline live for Alice Morgan (demo-learner)
    const runRes = await client.request<{
      run: { status: string; steps: Array<{ status: string; outputPreview?: Record<string, unknown> }> };
      output: Record<string, unknown>;
      toolRef: string;
    }>(
      "/api/admin/workflow-pipeline-run",
      { workflowId: "wealth_goal_etl_pipeline", domainId: "wealth", personaId: "demo-learner" },
      200,
    );
    assert.equal(runRes.run.status, "completed");
    assert.equal(runRes.toolRef, "workflow.wealth_goal_etl_pipeline@1.0.0");
    assert.equal(runRes.output.totalPortfolioUsd, 50000);
    assert.equal(runRes.output.cashReserveUsd, 12500);
    assert.equal(runRes.output.cashAllocationPct, 25);
    assert.equal(runRes.output.homeGoalSavedUsd, 26000);
    assert.equal(runRes.output.homeGoalTargetUsd, 50000);
    assert.equal(runRes.output.homeGoalGapUsd, 24000);
    assert.equal(runRes.output.goalFundedPct, 52);

    // 3. Verify smass Data Models discovers workflow.wealth_goal_etl_pipeline@1.0.0 as a native source tool
    const smassView = await client.request<{
      tools: Array<{ toolRef: string }>;
    }>("/api/admin/domain-models?domain=wealth", undefined, 200);
    assert.ok(
      smassView.tools.some((t) => t.toolRef === "workflow.wealth_goal_etl_pipeline@1.0.0"),
      "Expected smass domain workbench to discover sfield workflow ETL tool",
    );

    // 4. Create a smass Virtual Data Model directly mapped from the sfield workflow tool
    await client.request(
      "/api/admin/domain-models?domain=wealth",
      {
        id: "wealth.etl_readiness_vdm",
        label: "ETL Goal Readiness VDM",
        description: "Virtual Data Model backed directly by sfield workflow.wealth_goal_etl_pipeline@1.0.0",
        status: "published",
        fields: [
          {
            kind: "mapped",
            key: "homeGoalGapUsd",
            label: "Remaining Home Gap ($)",
            toolRef: "workflow.wealth_goal_etl_pipeline@1.0.0",
            outputPath: "homeGoalGapUsd",
          },
          {
            kind: "mapped",
            key: "goalFundedPct",
            label: "Goal Funded %",
            toolRef: "workflow.wealth_goal_etl_pipeline@1.0.0",
            outputPath: "goalFundedPct",
          },
          {
            kind: "computed",
            key: "remainingPct",
            label: "Remaining %",
            type: "number",
            expression: "100 - goalFundedPct",
            dependsOn: ["goalFundedPct"],
          },
        ],
      },
      200,
    );

    // 5. Materialize the smass VDM live -> smass executes the sfield workflow to extract & transform data!
    const snap = await client.request<{
      snapshot: { status: string; data: Record<string, unknown> };
    }>(
      "/api/admin/domain-models-test?domain=wealth",
      { modelId: "wealth.etl_readiness_vdm", customerId: "demo-learner" },
      200,
    );
    assert.equal(snap.snapshot.status, "ok");
    assert.equal(snap.snapshot.data.homeGoalGapUsd, 24000);
    assert.equal(snap.snapshot.data.goalFundedPct, 52);
    assert.equal(snap.snapshot.data.remainingPct, 48);

    // 6. Verify SRE ETL pipeline also executes cleanly
    const opsRun = await client.request<{
      run: { status: string };
      output: Record<string, unknown>;
    }>(
      "/api/admin/workflow-pipeline-run",
      { workflowId: "ops_incident_health_etl", domainId: "it_ops" },
      200,
    );
    assert.equal(opsRun.run.status, "completed");
    assert.ok(typeof opsRun.output.incidentId === "string" && opsRun.output.incidentId.length > 0);
  } finally {
    await preview.close();
  }
});

test("sfield Workflow Studio exposes formal sfield.workflow.v1 JSON Grammar and conversational Workflow Copilot", async () => {
  const preview = await startTestPreview();
  try {
    const client = await testClient(preview.url);

    // 1. Fetch formal JSON Grammar schema
    const grammar = await client.request<{
      grammarVersion: string;
      schema: { $schema?: string; properties?: Record<string, unknown> };
    }>("/api/admin/workflow-grammar", undefined, 200);
    assert.equal(grammar.grammarVersion, "sfield.workflow.v1");
    assert.equal(grammar.schema.$schema, "https://json-schema.org/draft/2020-12/schema");
    assert.ok(grammar.schema.properties && "steps" in grammar.schema.properties);

    // 2. Design an ETL Data Pipeline conversationally for smass
    const etlDraft = await client.request<{
      reply: string;
      grammarVersion: string;
      grammarValid: boolean;
      smassOutputFields: string[];
      workflow: {
        id: string;
        mode?: string;
        exposeToSmass?: boolean;
        steps: Array<{ type: string; mappings?: Array<{ targetKey: string }> }>;
      };
    }>(
      "/api/admin/workflow-copilot",
      {
        message: "Build a Wealth Portfolio & Goal ETL data pipeline exposed to smass",
        modeHint: "data_pipeline",
      },
      200,
    );
    assert.equal(etlDraft.grammarVersion, "sfield.workflow.v1");
    assert.equal(etlDraft.grammarValid, true);
    assert.equal(etlDraft.workflow.mode, "data_pipeline");
    assert.equal(etlDraft.workflow.exposeToSmass, true);
    assert.ok(etlDraft.workflow.steps.some((s) => s.type === "extract_source"));
    assert.ok(etlDraft.workflow.steps.some((s) => s.type === "transform_data"));

    // 3. Iteratively refine the pipeline in chat to add a computed field
    const refined = await client.request<{
      grammarValid: boolean;
      smassOutputFields: string[];
      workflow: {
        id: string;
        steps: Array<{ type: string; mappings?: Array<{ targetKey: string }> }>;
      };
    }>(
      "/api/admin/workflow-copilot",
      {
        message: "Add equityAllocationPct computed field to this pipeline",
        currentWorkflow: etlDraft.workflow,
        modeHint: "data_pipeline",
      },
      200,
    );
    assert.equal(refined.grammarValid, true);
    assert.ok(
      refined.smassOutputFields.includes("equityAllocationPct"),
      `Expected equityAllocationPct in smassOutputFields, got: ${refined.smassOutputFields.join(", ")}`,
    );

    // 4. Design an Interactive HITL Workflow with 4-Eyes Dual-Control threshold via chat
    const hitlDraft = await client.request<{
      grammarVersion: string;
      grammarValid: boolean;
      workflow: {
        id: string;
        mode?: string;
        steps: Array<{ type: string; dualControl?: boolean; when?: { field: string; op: string; value: number | string | boolean } }>;
      };
    }>(
      "/api/admin/workflow-copilot",
      {
        message: "Build an Insurance Claim Payout interactive workflow with 4-eyes dual-control HITL above $2500",
        modeHint: "interactive",
      },
      200,
    );
    assert.equal(hitlDraft.grammarValid, true);
    assert.equal(hitlDraft.workflow.mode, "interactive");
    const gate = hitlDraft.workflow.steps.find((s) => s.type === "hitl_approval");
    assert.ok(gate, "Expected a hitl_approval step in synthesized HITL workflow");
    assert.equal(gate.dualControl, true);
    assert.equal(gate.when?.value, 2500);
  } finally {
    await preview.close();
  }
});
