import assert from "node:assert/strict";
import test from "node:test";
import type { PznTsEvaluationResult } from "../packages/contracts/self-service-pzn";
import type { GoldenEvalRunReport, GoldenEvalView } from "../apps/server/golden-eval-store";
import type { AgentTriggerRecord, AgentTriggerRunRecord, AgentTriggersView } from "../apps/server/agent-trigger-store";
import { testClient } from "./client";
import { startTestPreview } from "./preview";

test("#1 Treatment Map evaluates subcontext-scoped Context / Subcontext + Content <-> Rule mappings", async () => {
  const preview = await startTestPreview();
  try {
    const client = await testClient(preview.url);

    const aliceCash = await client.request<PznTsEvaluationResult>(
      "/api/pzn/ts/evaluate",
      {
        mid: "DEMO-MID-1001",
        contextId: "wealth-next-best-offers",
        subcontextId: "cash_optimization",
        useDraft: true,
      },
      200,
    );
    assert.equal(aliceCash.subcontextId, "cash_optimization");
    assert.ok(aliceCash.eligibleContents.some((c) => c.contentId === "cash_yield_sweep_offer"));
    assert.ok(!aliceCash.eligibleContents.some((c) => c.contentId === "first_deposit_welcome_text"));

    const marcusOnboarding = await client.request<PznTsEvaluationResult>(
      "/api/pzn/ts/evaluate",
      {
        mid: "DEMO-MID-1003",
        contextId: "wealth-next-best-offers",
        subcontextId: "onboarding_funding",
        useDraft: true,
      },
      200,
    );
    assert.equal(marcusOnboarding.subcontextId, "onboarding_funding");
    assert.ok(marcusOnboarding.eligibleContents.some((c) => c.contentId === "first_deposit_welcome_text"));
  } finally {
    await preview.close();
  }
});

test("#3 Golden Turn Evaluation & Regression Runner pins cases, replays Treatment Map & Agent Guardrails, and tracks pass rate", async () => {
  const preview = await startTestPreview();
  try {
    const client = await testClient(preview.url);

    const initial = await client.request<GoldenEvalView>("/api/admin/golden-evals", undefined, 200);
    assert.ok(initial.cases.length >= 4);

    // Pin a custom Treatment Map Golden Case
    const saved = await client.request<{ evalCase: { id: string; name: string }; cases: unknown[] }>(
      "/api/admin/golden-evals",
      {
        name: "Custom Home Savings Subcontext Check",
        domainId: "wealth",
        kind: "treatment_map",
        mid: "DEMO-MID-1001",
        contextId: "wealth-next-best-offers",
        subcontextId: "home_savings",
        expectedContentIds: ["home_goal_accelerator_text"],
      },
      200,
    );
    assert.ok(saved.evalCase.id);

    // Run full Golden Eval regression suite
    const runRes = await client.request<{ report: GoldenEvalRunReport; view: GoldenEvalView }>(
      "/api/admin/golden-evals-run",
      {},
      200,
    );
    assert.equal(runRes.report.totalCases, saved.cases.length);
    assert.equal(runRes.report.failedCases, 0, JSON.stringify(runRes.report.results, null, 2));
    assert.equal(runRes.report.passRatePct, 100);
    assert.equal(runRes.view.latest?.runId, runRes.report.runId);

    // Delete custom case
    const deleted = await client.request<{ cases: Array<{ id: string }> }>(
      "/api/admin/golden-evals-delete",
      { id: saved.evalCase.id },
      200,
    );
    assert.ok(!deleted.cases.some((c) => c.id === saved.evalCase.id));
  } finally {
    await preview.close();
  }
});

test("#4 Proactive Triggers & Scheduled @Agents fire via inbound webhook and push live SSE alerts", async () => {
  const preview = await startTestPreview();
  try {
    const client = await testClient(preview.url);

    const initial = await client.request<AgentTriggersView>("/api/admin/agent-triggers", undefined, 200);
    assert.ok(initial.triggers.length >= 3);

    // Create a custom webhook trigger
    const created = await client.request<{ trigger: AgentTriggerRecord; view: AgentTriggersView }>(
      "/api/admin/agent-triggers",
      {
        name: "Portfolio Drift Webhook Test",
        kind: "webhook",
        agentHandle: "wealth-coach",
        domainId: "wealth",
        eventKey: "test.portfolio_drift",
        promptTemplate: "Inspect verified portfolio balance and home goal progress for drift event.",
        delivery: "inbox_alert",
        enabled: true,
      },
      200,
    );
    assert.equal(created.trigger.eventKey, "test.portfolio_drift");

    // Fire the live inbound webhook endpoint
    const webhookRes = await client.request<{ run: AgentTriggerRunRecord; view: AgentTriggersView }>(
      "/api/triggers/webhook/test.portfolio_drift",
      { summary: "Equity allocation drifted +6.2% above target band" },
      200,
    );
    assert.equal(webhookRes.run.status, "alert_pushed");
    assert.equal(webhookRes.run.agentHandle, "wealth-coach");
    assert.ok(webhookRes.run.proactiveAlertId);
    assert.ok(webhookRes.run.verifiedFacts.length > 0);

    // Also test manual 1-click run on a scheduled trigger
    const schedRun = await client.request<{ run: AgentTriggerRunRecord; view: AgentTriggersView }>(
      "/api/admin/agent-triggers-run",
      { id: "trig_wealth_daily_digest" },
      200,
    );
    assert.equal(schedRun.run.status, "alert_pushed");
    assert.ok(schedRun.view.runs.length >= 2);
  } finally {
    await preview.close();
  }
});
