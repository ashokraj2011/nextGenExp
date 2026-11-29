import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SelfServicePznStore } from "../apps/server/self-service-pzn-store";
import { gatewayFromEnv } from "../apps/server/gateway";
import type { IncomingHttpHeaders } from "node:http";
import host from "../fixtures/host.json";
import { startApp } from "./operator-fixture";
import type { Bootstrap, TurnAccepted, TurnView, ConversationView } from "../packages/contracts/api";
import type { TreatmentRun, TurnPayloads } from "../packages/contracts/inspector";
import {
  defaultAgentFundingWorkflow, defaultFundingWorkflow, fundingChoiceQuestion, fundingPreviewWorkflow, fundingToolRef, treatmentDecisionSchema,
} from "../packages/contracts/funding-workflow";
import { beneficiaryReviewWorkflow } from "../packages/contracts/customer-workflows";
import type { GlossaryCondition } from "../packages/contracts/rule-glossary";
import { demoExperiencesQuestion, formatUnsupportedReply, leavingWorkQuestion, portfolioSummaryQuestion, retirementQuestion } from "../packages/contracts/routing-intents";
import {
  defaultToolSetup, type MockCcreRule, type ToolSetup, type ToolSetupView, type TreatmentPreview, type TreatmentPreviewInput,
} from "../packages/contracts/tool-setup";
import { formEnvelope } from "../apps/web/agentic-experience";
import { actionFor, testClient, testProject } from "./client";
import { startFixtureGateway, type TestInterceptor } from "./gateway-fixture";
import { mockRuleGlossary } from "../packages/rule-glossary";
import { fixturePortfolioSnapshotProvider, type PortfolioSnapshotProvider } from "../packages/portfolio-snapshot";
import { fixtureGoalProgressProvider, type GoalProgressProvider } from "../packages/goal-progress";
import { detectChatGovernedEdit, parseTargetUsdAmountCents } from "../apps/server/chat-governed-edit";
import { ApprovalStore } from "../apps/server/approval-store";
import { decideGovernedApproval } from "../apps/server/capability-lineage";

async function fixture(intercept?: TestInterceptor, opts: {
  noGateway?: boolean;
  inspectorEnabled?: boolean;
  preserve?: boolean;
  gatewayEnv?: NodeJS.ProcessEnv;
  authorize?: (headers: IncomingHttpHeaders) => boolean;
  portfolioSnapshots?: PortfolioSnapshotProvider;
  goalProgressProvider?: GoalProgressProvider;
  openAiProfile?: boolean;
} = {}) {
  const dir = await mkdtemp(join(tmpdir(), "pzn-host-test-"));
  const gateway = await startFixtureGateway(intercept, opts.authorize);
  const settings = opts.gatewayEnv ? gatewayFromEnv({
    LLM_BASE_URL: gateway.settings.baseUrl, LLM_MODEL: gateway.settings.model,
    LLM_API_KEY: gateway.settings.apiKey, ...opts.gatewayEnv,
  }) : gateway.settings;
  const options = {
    projectRoot: fileURLToPath(testProject), dataDir: dir,
    gateway: opts.noGateway || !settings ? null
      : opts.openAiProfile && settings.profile !== "copilot_acp" ? { ...settings, profile: "openai" as const } : settings,
    selectionMode: opts.preserve ? "preserve_ts_rank" : "semantic_rerank",
    inspectorEnabled: opts.inspectorEnabled,
    portfolioSnapshots: opts.portfolioSnapshots,
    goalProgressProvider: opts.goalProgressProvider,
  } as const;
  let app = await startApp(options);
  const client = await testClient(app.url);
  return {
    gateway, client, dataDir: dir,
    async restart(prepare?: (dir: string) => void, overrides: { inspectorEnabled?: boolean } = {}) {
      await app.close();
      prepare?.(dir);
      app = await startApp({ ...options, ...overrides });
      return testClient(app.url, client.cookie);
    },
    async close() {
      await app.close();
      await gateway.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test("balance chat works with published underscore topic IDs in an existing catalog", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const topicId = "wealth_retirement_planning";
  const client = await f.restart((dir) => {
    const catalog = new SelfServicePznStore(dir);
    try {
      catalog.upsertContext({ contextId: topicId, displayName: "Retirement planning", description: "Retirement questions", channel: "chat", contextRuleIds: [],
        attachments: [{ contentId: "beneficiary_reminder_text", rank: 1, ruleIds: [], ruleMatchMode: "all" }] });
      catalog.publishContext(topicId, "Planner");
    } finally { catalog.close(); }
  });
  const chat = await client.conversation();
  const { turn, trace } = await client.ask(chat.id, "Compare available and current balances.");
  assert.ok(trace.catalog?.contexts.some(({ contextId }) => contextId === topicId));
  assert.ok(turn.experience?.blocks.some(({ component }) => component === "PznComparison"));
});

test("tool setup previews built-in and configured Treatment Selector responses without a gateway", async (t) => {
  const f = await fixture(undefined, { noGateway: true });
  t.after(() => f.close());
  const { client } = f;
  const settings = await client.request<ToolSetupView>("/api/admin/tools");
  assert.deepEqual(settings.setup, defaultToolSetup);
  assert.ok(!JSON.stringify(settings).includes("DEMO-MID"));
  const previewPath = "/api/admin/treatment-preview";
  const input: TreatmentPreviewInput = {
    scenarioId: "cross-turn-change", contextId: "app-home", personaId: "demo-returning", ordinal: 2, enabled: true, output: null,
  };
  assert.deepEqual(await client.request(previewPath, input), {
    status: "ranked", source: "fixture", contentIds: ["portfolio_explanation"],
  });
  assert.deepEqual(await client.request(previewPath, { ...input, output: { mode: "empty" } }), {
    status: "empty", source: "override", contentIds: [],
  });
  assert.deepEqual(await client.request(previewPath, { ...input, output: { mode: "timeout" } }), {
    status: "timeout", source: "override",
  });
  assert.deepEqual(await client.request(previewPath, { ...input, enabled: false }), { status: "disabled" });
  await client.request(previewPath, { ...input, contextId: "archived-help" }, 400);
  await client.request(previewPath, { ...input, personaId: "demo-learner" }, 400);
  const invalid: ToolSetup = {
    ...defaultToolSetup,
    treatmentOverrides: [{
      scenarioId: "normal", contextId: "balance", output: { mode: "ranked", contentIds: ["withdrawn_education"] },
    }],
  };
  await client.request("/api/admin/tools", invalid, 400);
  await client.request("/api/admin/tools", { ...invalid, treatmentOverrides: [invalid.treatmentOverrides[0], invalid.treatmentOverrides[0]] }, 400);
  assert.equal((await client.response("/api/admin/tools", defaultToolSetup, { Origin: "https://outside.invalid" })).status, 403);
  assert.deepEqual((await client.request<ToolSetupView>("/api/admin/tools")).setup, defaultToolSetup);
});

test("published tool settings reach other browsers and take effect on subsequent sfield turns", async (t) => {
  const f = await fixture(({ envelope }) => envelope.inputType === "PznContextRoutingInput" ? { delayMs: 240 } : undefined);
  t.after(() => f.close());
  const { client } = f;
  const path = "/api/admin/tools";
  const conversation = await client.conversation();
  const message = "Compare available and current balance.";
  const contentIds = ["balance_current_definition", "balance_available_definition"];
  const rank: ToolSetup = {
    enabled: { ...defaultToolSetup.enabled, propensity: false },
    treatmentOverrides: [{ scenarioId: "normal", contextId: "balance", output: { mode: "ranked", contentIds } }],
  };
  await client.publish(path, rank);
  const accepted = await client.submit(conversation.id, message);
  const timeout: ToolSetup = {
    ...rank, treatmentOverrides: [{ scenarioId: "normal", contextId: "balance", output: { mode: "timeout" } }],
  };
  await client.publish(path, timeout);
  const ranked = await client.wait(accepted);
  assert.equal(ranked.turn.status, "completed");
  assert.equal(ranked.trace.propensity?.status, "unavailable");
  const rankedPayloads = await client.request<TurnPayloads>("/api/debug/payloads/" + ranked.turn.id);
  assert.equal(rankedPayloads.topicScores, null);
  assert.equal(ranked.trace.ts?.source, "override");
  assert.deepEqual(ranked.trace.ts?.baseline, contentIds);
  assert.ok(ranked.trace.tsScopeId);

  const unrelated = await client.ask(conversation.id, "Explain the fictional portfolio view.");
  assert.equal(unrelated.trace.ts?.source, "fixture");
  const failed = await client.ask(conversation.id, message);
  assert.equal(failed.turn.failureCode, "ts_unavailable");
  assert.ok(failed.trace.failures.some(({ code }) => code === "TS_TIMEOUT"));
  const failedPayloads = await client.request<TurnPayloads>("/api/debug/payloads/" + failed.turn.id);
  assert.deepEqual(failedPayloads.treatment?.mockInput?.data, { mid: "DEMO-MID-1001", context: "balance" });
  assert.match(JSON.stringify(failedPayloads.treatment?.error?.data), /TS_TIMEOUT/);
  assert.equal(failedPayloads.composer, null);

  const restored = await f.restart();
  assert.deepEqual((await restored.request<ToolSetupView>(path)).setup, timeout);
  const other = await restored.response(path, undefined, { Cookie: "" });
  assert.deepEqual((await other.json() as ToolSetupView).setup, timeout);
  await restored.publish(path, rank);
  const retried = await restored.request<TurnAccepted>("/api/turns/" + failed.turn.id + "/retry", { clientRequestId: randomUUID() }, 202);
  assert.deepEqual((await restored.wait(retried)).trace.ts?.baseline, contentIds);

  await restored.publish(path, { ...defaultToolSetup, enabled: { ...defaultToolSetup.enabled, selection: false } });
  const disabled = await restored.ask(conversation.id, message);
  assert.equal(disabled.turn.failureCode, "ts_unavailable");
  assert.ok(disabled.trace.failures.some(({ code }) => code === "TOOL_DISABLED"));

  await restored.publish(path, { ...defaultToolSetup, enabled: { ...defaultToolSetup.enabled, balances: false } });
  const metric = await restored.ask(conversation.id, "Show my synthetic demo balance summary.");
  assert.equal(metric.turn.failureCode, "metric_unavailable");
  assert.equal(metric.trace.metricReadSucceeded, false);

  await restored.publish(path, { ...defaultToolSetup, enabled: { ...defaultToolSetup.enabled, catalog: false } });
  const missing = await restored.ask(conversation.id, message);
  assert.equal(missing.turn.failureCode, "catalog_unavailable");
});

test("CCRE mock rules filter ranked treatments the same way in preview and chat", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;
  const contentIds = ["balance_current_definition", "balance_available_definition"];
  const rule: MockCcreRule = {
    scenarioId: "normal", contextId: "balance", contentId: contentIds[1], name: "Available definition for learners",
    source: "Opaque CCRE source kept for integration.",
    condition: { kind: "persona_is", personaId: "demo-learner" },
  };
  const output = { mode: "ranked", contentIds } as const;
  const input: TreatmentPreviewInput = {
    scenarioId: "normal", contextId: "balance", personaId: "demo-learner", ordinal: 1, enabled: true, output, ccreRules: [rule],
  };
  const preview = "/api/admin/treatment-preview";
  const matched = await client.request<TreatmentPreview>(preview, input);
  assert.ok(matched.status === "ranked");
  assert.deepEqual(matched.contentIds, contentIds);
  assert.equal(matched.ccre?.results[0].outcome, "matched");

  const excluded = await client.request<TreatmentPreview>(preview, { ...input, personaId: "demo-returning" });
  assert.ok(excluded.status === "ranked");
  assert.deepEqual(excluded.contentIds, [contentIds[0]]);
  assert.deepEqual(excluded.ccre, {
    beforeRules: contentIds,
    results: [{ contentId: rule.contentId, name: rule.name, outcome: "excluded" }],
  });
  const outsideList = await client.request<TreatmentPreview>(preview, {
    ...input, output: { mode: "ranked", contentIds: [contentIds[0]] },
  });
  assert.ok(outsideList.status === "ranked");
  assert.deepEqual(outsideList.contentIds, [contentIds[0]]);
  assert.equal(outsideList.ccre?.results[0].outcome, "outside_list");

  const secondTurnRule: MockCcreRule = { ...rule, condition: { kind: "from_turn", ordinal: 2 } };
  for (const ordinal of [1, 2]) {
    const response = await client.request<TreatmentPreview>(preview, { ...input, ordinal, ccreRules: [secondTurnRule] });
    assert.ok(response.status === "ranked");
    assert.equal(response.contentIds.includes(rule.contentId), ordinal === 2);
  }

  const path = "/api/admin/tools";
  const setup: ToolSetup = { ...defaultToolSetup, treatmentOverrides: [{ scenarioId: "normal", contextId: "balance", output }], ccreRules: [rule] };
  await client.request(path, { ...setup, ccreRules: [rule, rule] }, 400);
  await client.request(path, { ...setup, ccreRules: [{ ...rule, contentId: "promotion_blocked" }] }, 400);
  await client.request(path, { ...setup, ccreRules: [{ ...rule, scenarioId: "cross-turn-change" }] }, 400);
  await client.request(preview, { ...input, ccreRules: [{ ...rule, contextId: "portsum" }] }, 400);
  assert.deepEqual(await client.publish<ToolSetup>(path, setup), setup);

  const message = "Compare available and current balance.";
  const learner = await client.conversation("normal", "demo-learner");
  const passing = await client.ask(learner.id, message);
  assert.equal(passing.turn.experience?.blocks[0].component, "PznComparison");
  assert.deepEqual(passing.trace.ts?.baseline, contentIds);

  const returning = await client.conversation("normal", "demo-returning");
  const failing = await client.ask(returning.id, message);
  assert.equal(failing.turn.experience?.outcome, "no_match");
  assert.deepEqual(failing.trace.ts?.baseline, excluded.contentIds);
  assert.ok(failing.trace.ts?.rejections.some(({ contentId, reasonCode }) => contentId === rule.contentId && reasonCode === "RULE_FALSE"));
  const payloads = await client.request<TurnPayloads>("/api/debug/payloads/" + failing.turn.id);
  assert.deepEqual(payloads.treatment?.comparison?.legacy.data, excluded.contentIds);
  assert.deepEqual(payloads.treatment?.ccre?.data, excluded.ccre);
  assert.ok(!JSON.stringify(payloads).includes(rule.source!));
  const composer = f.gateway.calls.at(-1)?.envelope.eligible;
  assert.deepEqual(composer?.candidates.map(({ title }) => title), ["Current balance"]);

  const restarted = await f.restart();
  assert.deepEqual((await restarted.request<ToolSetupView>(path)).setup.ccreRules, [rule]);
  const restored = await restarted.request<TurnPayloads>("/api/debug/payloads/" + failing.turn.id);
  assert.deepEqual(restored.treatment?.ccre?.data, excluded.ccre);
});

test("the inspector setting also closes the tool setup page, API, and chat editor", async (t) => {
  const f = await fixture(undefined, { inspectorEnabled: false });
  t.after(() => f.close());
  const { client, gateway } = f;
  assert.equal((await client.response("/admin")).status, 404);
  assert.equal((await client.response("/admin/logs")).status, 404);
  assert.equal((await client.response("/admin/chat")).status, 404);
  assert.equal((await client.response("/api/admin/bootstrap")).status, 404);
  assert.equal((await client.response("/api/admin/tools")).status, 404);
  assert.equal((await client.response("/api/admin/tools", defaultToolSetup)).status, 404);
  assert.equal((await client.response("/api/admin/treatment-preview", {})).status, 404);
  assert.equal((await client.response("/api/admin/ccre-rules", {})).status, 404);
  const conversation = await client.conversation();
  const accepted = await client.submit(conversation.id, "Create rule");
  await (await client.response(accepted.eventsUrl)).text();
  assert.equal((await client.turn(accepted.turnId)).experience?.outcome, "no_match");
  assert.equal(gateway.calls[0].envelope.canCreateRule, false);
});

test("customer chat keeps rule authoring separate when administration is enabled", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const conversation = await f.client.conversation();
  const response = await f.client.ask(conversation.id, "Create a rule");
  assert.equal(f.gateway.calls[0].envelope.canCreateRule, false);
  assert.equal(response.turn.experience?.blocks.some(({ component }) => component === "PznRuleCreation"), false);
  const payloads = await f.client.request<TurnPayloads>("/api/admin/logs/" + response.turn.id);
  assert.equal(payloads.glossary, null);
  const trace = await f.client.request<{ turnId: string }>("/api/admin/inspector/" + response.turn.id);
  assert.equal(trace.turnId, response.turn.id);
});

test("create rule reads the sfield glossary and uses its attributes for preview and treatment selection", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client, gateway } = f;
  const conversation = await client.request<ConversationView>("/api/admin/conversations", { personaId: "demo-returning", scenarioId: "normal" }, 201);
  const customer = await client.request<Bootstrap>("/api/bootstrap");
  assert.equal(customer.conversations.some(({ id }) => id === conversation.id), false);
  const administration = await client.request<Bootstrap>("/api/admin/bootstrap");
  assert.equal(administration.conversations.find(({ id }) => id === conversation.id)?.audience, "admin");
  const toolsPath = "/api/admin/tools";
  const output = { mode: "ranked" as const, contentIds: ["balance_current_definition", "balance_available_definition"] };
  const { glossary: _glossary, ...oldEnabledSettings } = defaultToolSetup.enabled;
  const setup: ToolSetup = { enabled: oldEnabledSettings, treatmentOverrides: [{ scenarioId: "normal", contextId: "balance", output }] };
  await client.publish(toolsPath, setup);

  const { turn, trace, events } = await client.ask(conversation.id, "Create rule");
  assert.equal(turn.experience?.outcome, "create_rule");
  const block = { component: "PznRuleCreation", props: { scenarioId: "normal", personaId: "demo-returning", glossary: mockRuleGlossary } };
  assert.deepEqual(turn.experience?.blocks, [block]);
  assert.deepEqual(turn.experience?.messages[0].createSurface.components?.[1], {
    id: "block_1", component: block.component, ...block.props,
  });
  assert.match(events, /event: experience\.ready/);
  assert.match(events, /"progress":"glossary"/);
  assert.equal(trace.routeOutcome, "create_rule");
  assert.deepEqual(trace.components, ["PznRuleCreation"]);
  assert.ok(trace.glossaryScopeId && trace.glossaryScopeId !== trace.catalogScopeId);
  assert.equal(trace.glossaryVersion, mockRuleGlossary.version);
  assert.equal(trace.tsScopeId, null);
  assert.equal(trace.composerRunId, null);
  assert.equal(gateway.calls.length, 1);
  assert.equal(gateway.calls[0].envelope.canCreateRule, true);
  const payloads = await client.request<TurnPayloads>("/api/debug/payloads/" + turn.id);
  assert.match(JSON.stringify(payloads.router?.attempts[0].exchange?.response?.data), /create_rule/);
  assert.equal(payloads.glossary?.tool, "ccre.glossary.get@1.0.0");
  assert.equal(payloads.glossary?.status, "succeeded");
  assert.deepEqual(payloads.glossary?.registryInput.data, { turnRef: turn.id, routerRunId: trace.routerRunId });
  assert.deepEqual(payloads.glossary?.result?.data, mockRuleGlossary);
  assert.equal(payloads.treatment, null);
  assert.equal(payloads.composer, null);

  const before = await client.response(toolsPath);
  const revision = before.headers.get("etag");
  assert.ok(revision);
  assert.deepEqual((await before.json()).setup, setup);
  const rulesPath = "/api/admin/ccre-rules";
  const condition: GlossaryCondition = {
    kind: "attribute", glossaryVersion: mockRuleGlossary.version, namespaceId: "customer", attributeId: "persona",
    operator: "eq", value: "demo-learner",
  };
  const rule: MockCcreRule = {
    scenarioId: "normal", contextId: "balance", contentId: output.contentIds[1], name: "Available balance for learners",
    condition,
  };
  const preview: TreatmentPreviewInput = {
    scenarioId: rule.scenarioId, contextId: rule.contextId, output, personaId: "demo-returning", enabled: true, ordinal: 1,
    ccreRules: [rule],
  };
  const previewPath = "/api/admin/treatment-preview";
  const returningPreview = await client.request<TreatmentPreview>(previewPath, preview);
  assert.ok(returningPreview.status === "ranked");
  assert.equal(returningPreview.ccre?.results[0].outcome, "excluded");
  const onSecondTurn = { ...condition, namespaceId: "conversation", attributeId: "turn_number", operator: "gte" as const, value: 2 };
  for (const ordinal of [1, 2]) {
    const response = await client.request<TreatmentPreview>(previewPath, { ...preview, ordinal, ccreRules: [{ ...rule, condition: onSecondTurn }] });
    assert.ok(response.status === "ranked");
    assert.equal(response.contentIds.includes(rule.contentId), ordinal === 2);
  }
  const returningCondition = { ...condition, attributeId: "is_returning", value: true };
  const returningResult = await client.request<TreatmentPreview>(previewPath, { ...preview, ccreRules: [{ ...rule, condition: returningCondition }] });
  assert.ok(returningResult.status === "ranked");
  assert.equal(returningResult.ccre?.results[0].outcome, "matched");

  await client.request(rulesPath, { ...rule, contextId: "archived-help" }, 400);
  await client.request(rulesPath, { ...rule, condition: { ...condition, attributeId: "unlisted" } }, 400);
  await client.request(rulesPath, { ...rule, condition: { ...condition, operator: "gte" } }, 400);
  await client.request(rulesPath, { ...rule, condition: { ...condition, value: true } }, 400);
  await client.request(rulesPath, { ...rule, condition: { ...condition, glossaryVersion: "stale" } }, 400);
  assert.deepEqual((await client.publish<ToolSetup>(rulesPath, rule)).ccreRules, [rule]);
  assert.deepEqual(await client.request(rulesPath, rule), rule);
  await client.request(rulesPath, { ...rule, name: "Overwriting the rule" }, 409);
  assert.equal((await client.response(toolsPath, { ...setup, treatmentOverrides: [] }, { "If-Match": revision })).status, 412);
  assert.deepEqual((await client.request<ToolSetupView>(toolsPath)).setup, { ...setup, ccreRules: [rule] });

  const after = await client.ask(conversation.id, "Compare available and current balance.");
  assert.deepEqual(after.trace.ts?.baseline, returningPreview.contentIds);
  assert.equal(after.turn.experience?.outcome, "no_match");
  const afterPayloads = await client.request<TurnPayloads>("/api/debug/payloads/" + after.turn.id);
  assert.equal(afterPayloads.glossary, null);

  const restored = await f.restart();
  const savedPayloads = await restored.request<TurnPayloads>("/api/debug/payloads/" + turn.id);
  assert.deepEqual(savedPayloads.glossary, payloads.glossary);
  await restored.publish(toolsPath, { ...setup, enabled: { ...setup.enabled, glossary: false }, ccreRules: [rule] });
  const unavailable = await restored.ask(conversation.id, "Create rule");
  assert.equal(unavailable.turn.failureCode, "glossary_unavailable");
  assert.equal(unavailable.turn.experience, undefined);
  assert.equal(unavailable.trace.composerRunId, null);
  const failedPayloads = await restored.request<TurnPayloads>("/api/debug/payloads/" + unavailable.turn.id);
  assert.equal(failedPayloads.glossary?.status, "failed");
});

test("two-stage completion persists source-rich comparison, scopes, SSE replay, and a rerouted follow-up", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client, gateway } = f;
  const original = await client.conversation("conflicting-propensity");
  const response = await client.ask(original.id, "Compare available and current balance.");
  const { turn, trace, events } = response;
  assert.equal(turn.status, "completed");
  assert.equal(gateway.calls.length, 2);
  assert.equal(trace.selectedContextId, "balance");
  assert.equal(trace.propensity?.scores.find(({ contextId }) => contextId === "portsum")?.score, 0.97);
  assert.equal(new Set([trace.catalogScopeId, trace.routerRunId, trace.tsScopeId, trace.composerRunId]).size, 4);
  assert.equal(trace.routeRun?.tokensReported, true);
  assert.equal(gateway.calls.at(0)?.body.response_format.json_schema?.strict, true);
  assert.equal(gateway.calls.at(0)?.body.tools, undefined);
  assert.equal(gateway.calls.at(1)?.body.tools?.length, 1);
  assert.match(events, /event: experience\.ready/);
  assert.doesNotMatch(events, /Deterministic test intent|DEMO-MID|text_delta|routeDecisionId/);
  const payloadPath = "/api/debug/payloads/" + turn.id;
  const payloads = await client.request<TurnPayloads>(payloadPath);
  const router = payloads.router?.attempts[0].exchange;
  const composer = payloads.composer?.attempts[0].exchange;
  assert.equal(router?.source, "recorded");
  assert.equal(composer?.source, "recorded");
  assert.deepEqual(router?.request.data, gateway.calls[0].body);
  assert.deepEqual(composer?.request.data, gateway.calls[1].body);
  assert.match(JSON.stringify(router?.response?.data), /balance/);
  assert.match(JSON.stringify(composer?.response?.data), /PznComparison/);
  assert.deepEqual(payloads.treatment?.mockInput?.data, { mid: "DEMO-MID-1001", context: "balance" });
  assert.deepEqual(payloads.treatment?.registryInput.data, { turnRef: turn.id, routeDecisionId: trace.routeDecisionId });
  assert.deepEqual(payloads.treatment?.comparison?.legacy.data, trace.ts?.baseline);
  assert.equal((await client.response(payloadPath, undefined, { Cookie: "" })).status, 404);
  const exp = turn.experience!;
  assert.equal(exp.messages[0].version, "1.0");
  const [block] = exp.blocks;
  assert.equal(block.component, "PznComparison");
  assert.equal(block.props.sources.length, 2);
  assert.deepEqual(block.props.disclosures, ["For illustration."]);
  const seq = events.match(/id: (\d+)\nevent: turn\.accepted/)![1];
  const replay = await (await client.response("/api/turns/" + turn.id + "/events", undefined, { "Last-Event-ID": seq })).text();
  assert.doesNotMatch(replay, /event: turn\.accepted/);
  assert.match(replay, /event: experience\.ready/);
  assert.match(await (await client.response("/api/turns/" + turn.id + "/events?after=9999999")).text(), /event: gap/);

  const portfolio = await client.ask(original.id, "Explain the fictional portfolio view.");
  assert.equal(portfolio.trace.selectedContextId, "portsum");
  assert.notEqual(portfolio.trace.routeDecisionId, trace.routeDecisionId);
  const stale = await client.response("/api/experiences/" + exp.experienceId + "/actions", {
    clientRequestId: randomUUID(), envelope: actionFor(exp),
  });
  assert.equal(stale.status, 409);

  const picked = portfolio.turn.experience!;
  const envelope = actionFor(picked);
  envelope.action.userMessage = "Use forged user text.";
  const path = "/api/experiences/" + picked.experienceId + "/actions";
  const forgedSource = await client.response(path, { clientRequestId: randomUUID(), envelope: {
    ...envelope, action: { ...envelope.action, sourceComponentId: "forged" },
  } });
  assert.equal(forgedSource.status, 400);
  const request = { clientRequestId: randomUUID(), envelope };
  const accepted = await client.request<TurnAccepted>(path, request, 202);
  const fed = await client.wait(accepted);
  assert.equal(fed.trace.selectedContextId, "balance");
  assert.match(fed.turn.message, /available-balance term/);
  assert.equal((await client.request<TurnAccepted>(path, request, 202)).turnId, accepted.turnId);
  const restoredClient = await f.restart();
  const restored = await restoredClient.request<ConversationView>("/api/conversations/" + original.id);
  assert.deepEqual(restored.turns.map((entry) => entry.experience?.experienceId), [exp.experienceId, picked.experienceId, fed.turn.experience?.experienceId]);
  assert.deepEqual(await restoredClient.request<TurnPayloads>(payloadPath), payloads);
});

test("older comparison payloads are verified from the saved run without reissuing either model call", async (t) => {
  const f = await fixture(undefined, { inspectorEnabled: false });
  t.after(() => f.close());
  const conversation = await f.client.conversation();
  const accepted = await f.client.submit(conversation.id, "Compare available and current balance.");
  await (await f.client.response(accepted.eventsUrl)).text();
  assert.equal((await f.client.turn(accepted.turnId)).status, "completed");
  const path = "/api/debug/payloads/" + accepted.turnId;
  assert.equal((await f.client.response(path)).status, 404);
  const client = await f.restart(undefined, { inspectorEnabled: true });
  const payloads = await client.request<TurnPayloads>(path);
  const router = payloads.router?.attempts[0].exchange;
  const composer = payloads.composer?.attempts[0].exchange;
  assert.equal(router?.source, "verified");
  assert.equal(composer?.source, "verified");
  assert.equal(f.gateway.calls.length, 2);
  assert.deepEqual(router?.request.data, f.gateway.calls[0].body);
  assert.deepEqual(composer?.request.data, f.gateway.calls[1].body);
  assert.deepEqual(payloads.treatment?.mockInput?.data, { mid: "DEMO-MID-1001", context: "balance" });
});

test("scenario outcomes distinguish intent-only routing, empty eligibility, partial resolution, and outages", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const cases = [
    { scenario: "normal", message: "Can you help me?", expected: "clarify", route: null },
    { scenario: "normal", message: "Give me the weather forecast.", expected: "no_match", route: null },
    { scenario: "missing-propensity", message: "Explain the balance labels.", expected: "ready", route: "balance" },
    { scenario: "propensity-unavailable", message: "Explain portfolio allocation.", expected: "ready", route: "portsum" },
    { scenario: "empty", message: "Explain balances.", expected: "eligible_empty", route: "balance" },
    { scenario: "ts-unavailable", message: "Explain balances.", expected: "ts_unavailable", route: "balance" },
    { scenario: "catalog-unavailable", message: "Explain balances.", expected: "catalog_unavailable", route: null },
    { scenario: "relevant-blocked", message: "Show the transfer offer.", expected: "ready", route: "app-home" },
  ];
  for (const scenario of cases) {
    const conv = await f.client.conversation(scenario.scenario);
    const result = await f.client.ask(conv.id, scenario.message);
    assert.equal(result.turn.experience?.outcome ?? result.turn.failureCode, scenario.expected);
    assert.equal(result.trace.selectedContextId, scenario.route);
    if (!scenario.route) assert.equal(result.trace.tsScopeId, null);
    if (scenario.scenario === "missing-propensity") {
      assert.equal(result.trace.propensity?.scores.find(({ contextId }) => contextId === "balance")?.score, null);
      assert.equal(result.trace.propensity?.scores.find(({ contextId }) => contextId === "app-home")?.score, 0);
    }
    if (scenario.scenario === "propensity-unavailable") assert.equal(result.trace.propensity?.status, "unavailable");
    if (scenario.scenario === "relevant-blocked") {
      const input = JSON.stringify(f.gateway.calls.at(-1)?.envelope);
      assert.doesNotMatch(input, /promotion_blocked|RULE_FALSE|restricted transfer recommendation/);
      assert.match(JSON.stringify(result.trace.ts?.rejections), /promotion_blocked/);
      assert.doesNotMatch(JSON.stringify(result.turn.experience), /promotion_blocked|RULE_FALSE/);
    }
  }

  const resolution = await f.client.conversation("catalog-resolution");
  const partial = await f.client.ask(resolution.id, "Explain demo balances.");
  assert.equal(partial.turn.experience?.partial, true);
  assert.equal(partial.trace.ts?.rejections.length, 2);
  const missing = await f.client.ask(resolution.id, "Explain balance labels again.");
  assert.equal(missing.turn.failureCode, "content_unavailable");
  const retry = await f.client.request<TurnAccepted>("/api/turns/" + missing.turn.id + "/retry", { clientRequestId: randomUUID() }, 202);
  const retried = await f.client.wait(retry);
  assert.equal(retried.trace.ordinal, 2);
  assert.equal(retried.turn.failureCode, "content_unavailable");

  const change = await f.client.conversation("cross-turn-change", "demo-returning");
  const first = await f.client.ask(change.id, "Walk me through the demo transfer steps.");
  const second = await f.client.ask(change.id, "Show that transfer guide again.");
  assert.equal(first.turn.experience?.blocks[0]?.component, "PznStepList");
  assert.equal(second.turn.experience?.status, "no_match");
  assert.match(second.turn.experience?.intro ?? "", /What would you like to look at next/);
  assert.notEqual(second.trace.contentDecisionId, first.trace.contentDecisionId);
  assert.ok(second.trace.ts?.baseline.every((id) => !id.startsWith("transfer")));
});

test("an empty eligibility result keeps a plain model reply in chat history and falls back when the model fails", async (t) => {
  const comparison = "Compare available and current balance.";
  const unavailable = "Explain balances when the chat reply is unavailable.";
  let needsRepair = true;
  const { client, gateway, close } = await fixture(({ envelope }) => {
    if (envelope.inputType !== "PznExperienceCompositionInput") return;
    if (envelope.request === unavailable) return { status: 403 };
    if (envelope.request === comparison && needsRepair) {
      needsRepair = false;
      return { json: {
        schemaVersion: "1.0", decisionId: envelope.eligible!.decisionId, status: "no_match", intent: envelope.intent,
        introKey: "no_match", clarificationQuestion: null, replyText: null, blocks: [], followUpIds: [],
      } };
    }
  });
  t.after(close);
  const conversation = await client.conversation("empty");
  await client.ask(conversation.id, "Hi");
  const reply = await client.ask(conversation.id, comparison);
  const display = reply.turn.experience!;
  assert.equal(reply.turn.status, "completed");
  assert.equal(display.outcome, "eligible_empty");
  assert.match(display.intro, /the total recorded in the ledger/);
  assert.deepEqual(display.blocks, []);
  assert.deepEqual(display.actions, []);
  assert.equal(reply.trace.composeRun?.modelCalls, 2);
  assert.ok(reply.trace.failures.some(({ code }) => code === "EMPTY_ELIGIBILITY_REPLY_REQUIRED"));
  assert.equal(reply.trace.metricReadSucceeded, false);
  const { envelope } = gateway.calls.at(-1)!;
  assert.deepEqual(envelope.eligible?.candidates, []);
  assert.equal(envelope.recent?.at(-1)?.request, "Hi");
  const payloads = await client.request<TurnPayloads>("/api/debug/payloads/" + reply.turn.id);
  assert.deepEqual(payloads.treatment?.comparison?.legacy.data, []);
  assert.ok(payloads.composer?.attempts.at(-1)?.exchange?.response?.data);

  const continued = await client.ask(conversation.id, "What did you just say?");
  assert.equal(continued.turn.experience?.outcome, "reply");
  assert.equal(continued.turn.experience?.intro, display.intro);
  assert.equal(gateway.calls.at(-1)?.envelope.recent?.at(-1)?.assistantReply, display.intro);

  const fallback = await client.ask(conversation.id, unavailable);
  assert.equal(fallback.turn.status, "completed");
  assert.equal(fallback.turn.experience?.outcome, "eligible_empty");
  assert.equal(fallback.turn.experience?.intro, host.introCopy.no_match);
  assert.deepEqual(fallback.turn.experience?.actions, []);
  assert.ok(fallback.trace.failures.some(({ stage }) => stage === "compose"));
});

test("synthetic metrics require a successful real sfield tool call before display", async (t) => {
  const f = await fixture((call) => ({ omitUsage: call.body.messages.some((message) => message.role === "tool") }));
  t.after(() => f.close());
  const conv = await f.client.conversation();
  const result = await f.client.ask(conv.id, "Show my synthetic demo balance summary.");
  assert.equal(result.turn.status, "completed", JSON.stringify(result.trace));
  assert.equal(result.trace.metricReadSucceeded, true);
  const block = result.turn.experience!.blocks[0];
  assert.equal(block.component, "PznMetricSummary");
  assert.deepEqual(block.props.values.map((item) => item.displayValue), ["1250.00", "1500.00"]);
  assert.equal(f.gateway.calls.length, 3);
  assert.ok(f.gateway.calls.at(-1)?.body.messages.some((message) => message.role === "tool"));
  assert.equal(result.trace.composeRun?.tokensReported, false);
  assert.doesNotMatch(result.events, /invocation|proofType|modelCalls/);
  const payloads = await f.client.request<TurnPayloads>("/api/debug/payloads/" + result.turn.id);
  const attempts = payloads.composer?.attempts ?? [];
  assert.equal(attempts.length, 2);
  assert.match(JSON.stringify(attempts[0].exchange?.response?.data), /toolCalls/);
  assert.deepEqual(attempts[1].exchange?.request.data, f.gateway.calls[2].body);
  assert.match(JSON.stringify(attempts[1].exchange?.response?.data), /PznMetricSummary/);
});

test("portfolio summaries combine the scoped snapshot with the cash treatment only when eligible", async (t) => {
  const reads: string[] = [];
  const f = await fixture(undefined, { portfolioSnapshots: {
    async read(mid, signal) {
      reads.push(mid);
      return fixturePortfolioSnapshotProvider.read(mid, signal);
    },
  } });
  t.after(() => f.close());
  const { client, gateway } = f;
  const question = "Let me know my portfolio summary.";
  const offer = "portfolio_cash_investing";

  const { personas } = await client.request<Bootstrap>("/api/bootstrap");
  assert.doesNotMatch(JSON.stringify(personas), /DEMO-MID/);
  assert.deepEqual(personas.map(({ displayName, profile }) => ({
    displayName, cashCents: profile?.cashCents, beneficiaries: profile?.beneficiaryStatus,
  })), [
    { displayName: "Alice Morgan", cashCents: 1_250_000, beneficiaries: "missing" },
    { displayName: "Jordan Lee", cashCents: 1_000_000, beneficiaries: "on_file" },
    { displayName: "Marcus Reed", cashCents: 0, beneficiaries: "on_file" },
  ]);

  for (const [personaId, mid, cashCents, matched] of [
    ["demo-learner", "DEMO-MID-1001", 1_250_000, true],
    ["demo-returning", "DEMO-MID-1002", 1_000_000, false],
  ] as const) {
    const conversation = await client.conversation("normal", personaId);
    const { turn, trace } = await client.ask(conversation.id, question);
    assert.equal(turn.status, "completed", JSON.stringify(trace));
    assert.equal(trace.selectedContextId, "portsum");
    assert.equal(trace.portfolioReadSucceeded, true);
    assert.deepEqual(trace.components, matched ? ["PznPortfolioSnapshot", "PznContentCard"] : ["PznPortfolioSnapshot"]);
    const [snapshot, recommendation] = turn.experience!.blocks;
    const events = await (await client.response(`/api/turns/${turn.id}/events`)).text();
    const published = [...events.matchAll(/^data: (.+)$/gm)].map((match) => JSON.parse(match[1]))
      .filter((event) => event.type.startsWith("experience."));
    assert.deepEqual(published.map((event) => event.type), ["experience.preview", "experience.ready"]);
    const early = published[0].payload.experience;
    assert.equal(early.experienceId, turn.experience!.experienceId);
    assert.equal(early.messageId, turn.experience!.messageId);
    assert.deepEqual(early.blocks, [snapshot]);
    assert.deepEqual(early.actions, []);
    assert.equal(turn.previewExperience, undefined);
    assert.equal(snapshot.component, "PznPortfolioSnapshot");
    assert.equal(snapshot.props.cashCents, cashCents);
    if (matched) {
      assert.equal(recommendation.component, "PznContentCard");
      assert.match(recommendation.props.body, /You have \$12,500 in cash/);
    }
    const payloads = await client.request<TurnPayloads>("/api/debug/payloads/" + turn.id);
    assert.deepEqual(payloads.treatment?.mockInput?.data, { mid, context: "portsum" });
    assert.deepEqual(payloads.treatment?.comparison?.legacy.data, matched ? ["portfolio_explanation", offer] : ["portfolio_explanation"]);
    assert.match(JSON.stringify(payloads.treatment?.ccre?.data), matched ? /"outcome":"matched"/ : /"outcome":"excluded"/);
    assert.equal(payloads.portfolio?.tool, "portfolio.snapshot.read@1.0.0");
    assert.equal(payloads.portfolio?.status, "succeeded");
    assert.deepEqual(payloads.portfolio?.registryInput.data, { turnRef: turn.id, routeDecisionId: trace.routeDecisionId });
    assert.deepEqual(payloads.portfolio?.result?.data, snapshot.props);
    const timing = payloads.timing!;
    assert.ok(timing.snapshotReadyAt! <= payloads.treatment!.timing!.startedAt);
    assert.ok(timing.snapshotReadyAt! <= timing.finishedAt!);
    assert.deepEqual(timing.calls.filter((call) => ["Context Router", "Portfolio Snapshot", "Treatment Selector", "Experience Composer"].includes(call.label))
      .map((call) => call.label), ["Context Router", "Portfolio Snapshot", "Treatment Selector", ...(matched ? ["Experience Composer"] : [])]);
    assert.ok(timing.calls.every((call) => Number.isFinite(call.durationMs) && call.durationMs >= 0));
    if (matched) {
      const composer = gateway.calls.at(-1)?.envelope;
      assert.equal(composer?.portfolioSnapshotIncluded, true);
      assert.deepEqual(composer?.eligible?.candidates.map((candidate) => candidate.title), ["Explore investing options"]);
      assert.doesNotMatch(JSON.stringify(composer), /cashCents|1250000|DEMO-MID/);
    } else {
      assert.equal(trace.composerRunId, null);
    }
  }
  assert.deepEqual(reads, ["DEMO-MID-1001", "DEMO-MID-1002"]);

  const empty = await client.conversation("empty");
  const summary = await client.ask(empty.id, question);
  assert.deepEqual(summary.trace.components, ["PznPortfolioSnapshot"]);
  assert.equal(summary.trace.composerRunId, null);
  assert.equal(summary.turn.experience?.status, "ready");

  await client.publish("/api/admin/tools", { ...defaultToolSetup, enabled: { ...defaultToolSetup.enabled, selection: false } });
  const unavailable = await client.ask(empty.id, question);
  assert.equal(unavailable.turn.status, "completed");
  assert.deepEqual(unavailable.trace.components, ["PznPortfolioSnapshot"]);
  assert.equal(unavailable.turn.experience?.partial, true);
  assert.equal(unavailable.trace.composerRunId, null);

  await client.publish("/api/admin/tools", { ...defaultToolSetup, enabled: { ...defaultToolSetup.enabled, portfolio: false } });
  const missing = await client.ask(empty.id, question);
  assert.equal(missing.turn.failureCode, "portfolio_unavailable");
  assert.equal(missing.turn.experience, undefined);
});

test("first-model requests use the saved tenant and domain catalog for the customer and keep the evidence after edits", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const tenant = "/api/admin/routing-flows?scope=tenant";
  const wealth = "/api/admin/routing-flows?scope=wealth";
  const oldRevision = (await f.client.response(wealth)).headers.get("etag")!;
  const description = "Account services, including changes to the customer’s mailing address.";
  const example = "Please change where my statements are mailed.";
  await f.client.publish(tenant, { stock_trade: { enabled: false }, verified_experience: { description } });
  await f.client.request(wealth, {}, 412, { "If-Match": oldRevision });
  await f.client.request(wealth, { ops_incident: { enabled: false } }, 400);
  await f.client.request(wealth, { unregistered: { enabled: true } }, 400);
  const inherited = await f.client.request<import("../packages/contracts/routing-flows").FlowCatalogSetup>(wealth);
  assert.equal(inherited.inherited.find((flow) => flow.id === "verified_experience")?.description, description);
  await f.client.publish(wealth, {
    stock_holdings: { enabled: false }, stock_trade: { enabled: true }, verified_experience: { examples: [example] },
  });
  const chat = await f.client.conversation("normal", "demo-new-account");
  const { turn, trace } = await f.client.ask(chat.id, "i want to update the address");
  assert.equal(trace.intentId, "update_address");
  const logsPath = "/api/admin/logs/" + turn.id;
  const logs = await f.client.request<TurnPayloads>(logsPath);
  const ids = ["verified_experience", "custom_dynamic_ui"];
  assert.deepEqual(logs.sentFlowList, { tenantId: chat.tenantId, domainId: "wealth", audience: "customer", flowIds: ids });
  const wire = f.gateway.flowCalls.at(-1)!.request;
  assert.deepEqual(logs.handoffs?.flowRouting?.request.data, wire);
  const system = wire.messages[0].content!;
  assert.deepEqual([...system.matchAll(/^- (\w+) \(/gm)].map((match) => match[1]), ids);
  assert.ok(system.includes(description) && system.includes(example));
  assert.doesNotMatch(system, /stock_trade|stock_holdings|ops_incident|sales_deal_desk|external_connector|hitl_approvals/);
  await f.client.publish(wealth, { verified_experience: { enabled: false }, stock_holdings: { enabled: false }, custom_dynamic_ui: { enabled: false } });
  const client = await f.restart();
  assert.deepEqual((await client.request<TurnPayloads>(logsPath)).sentFlowList, logs.sentFlowList);
  assert.deepEqual((await client.request<TurnPayloads>(logsPath)).handoffs?.flowRouting, logs.handoffs?.flowRouting);
  const count = f.gateway.flowCalls.length;
  const disabled = (await client.ask(chat.id, "i want to update the address")).turn;
  assert.match(disabled.experience!.intro, /no chat flows available/i);
  assert.equal(f.gateway.flowCalls.length, count);
  assert.equal((await client.request<TurnPayloads>("/api/admin/logs/" + disabled.id)).sentFlowList, undefined);
});

test("the address guide can launch the funding workflow only when Treatment Selector recommends it", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client, gateway } = f;
  await client.publish("/api/admin/tools", { ...defaultToolSetup, fundingWorkflow: defaultFundingWorkflow });
  const prompt = "I moved and need to update my address.";
  const contextId = "address-update";
  const guide = "address_update_guide";
  const suggestion = "fund_account";
  const { personas } = await client.request<Bootstrap>("/api/bootstrap");
  assert.equal(personas.find(({ personaId }) => personaId === "demo-new-account")?.profile?.accountFundingStatus, "unfunded");

  for (const [personaId, mid, matched] of [
    ["demo-new-account", "DEMO-MID-1003", true],
    ["demo-returning", "DEMO-MID-1002", false],
  ] as const) {
    const chat = await client.conversation("normal", personaId);
    const { turn, trace } = await client.ask(chat.id, prompt);
    const experience = turn.experience!;
    assert.equal(turn.status, "completed", JSON.stringify(trace.failures));
    assert.equal(trace.intentId, "update_address");
    assert.equal(trace.selectedContextId, contextId);
    const expected = matched ? [guide, suggestion] : [guide];
    assert.deepEqual(trace.finalOrder, expected);
    const [primary, funding] = experience.blocks;
    assert.equal(primary.component, "PznStepList");
    assert.equal(primary.props.title, "Update your mailing address");
    if (matched) {
      assert.equal(funding.component, "PznContentCard");
      assert.equal(funding.props.title, "Fund your account");
      assert.equal(funding.props.recommendation, true);
    }
    const ccre = {
      beforeRules: [guide, suggestion],
      results: [{ name: "Account is unfunded", contentId: suggestion, outcome: matched ? "matched" : "excluded" }],
    };
    const logs = await client.request<TurnPayloads>("/api/debug/payloads/" + turn.id);
    assert.deepEqual(logs.catalogLookup?.registryInput.data, { turnRef: turn.id });
    const flowCall = gateway.flowCalls.at(-1)!;
    assert.equal(turn.semanticRoute?.capabilityId, "verified_experience");
    assert.equal(turn.semanticRoute?.method, "llm_semantic");
    assert.deepEqual(logs.verifiedIntent, { intentId: "update_address", contextId });
    assert.deepEqual(logs.handoffs?.flowRouting?.request.data, flowCall.request);
    assert.deepEqual(logs.handoffs?.flowRouting?.response.data, { status: 200, body: flowCall.response });
    assert.deepEqual(logs.router?.attempts[0]?.exchange?.request.data, gateway.calls.at(-2)?.body);
    assert.equal(logs.catalogLookup?.tool, "contexts.list@1.0.0");
    assert.deepEqual(logs.topicScores?.mockInput?.data, {
      mid, contextIds: trace.catalog!.contexts.map(({ contextId: id }) => id),
    });
    assert.deepEqual(logs.topicScores?.result?.data, trace.propensity);
    assert.deepEqual(gateway.calls.at(-2)?.envelope.propensity, trace.propensity);
    assert.equal(trace.propensity?.scores.find(({ contextId: id }) => id === contextId)?.score, matched ? 0.78 : null);
    assert.deepEqual(logs.treatment?.mockInput?.data, { mid, context: contextId });
    assert.equal(logs.treatment?.tool, "treatments.eligible@2.1.0");
    const addressAction = { kind: "action", id: "account.address.prepare", version: "1.0.0" };
    const recommendations = treatmentDecisionSchema.parse(logs.treatment?.result?.data);
    assert.deepEqual(recommendations.recommendations, [
      ...expected.map((id) => ({ kind: "content", id })), addressAction,
      ...(matched ? [{ ...fundingPreviewWorkflow.recommendation, forContentIds: [suggestion] }] : []),
    ]);
    assert.equal(logs.workflow, null);
    assert.deepEqual(logs.treatment?.ccre?.data, ccre);
    assert.deepEqual(gateway.calls.at(-1)?.envelope.eligible?.candidates.map(({ title }) => title),
      ["Update your mailing address"]);
    const preview = await client.request<TreatmentPreview>("/api/admin/treatment-preview", {
      scenarioId: "normal", contextId, personaId, ordinal: 1, enabled: true, output: null,
    } satisfies TreatmentPreviewInput);
    assert.deepEqual(preview, { status: "ranked", source: "fixture", contentIds: expected, ccre, actions: [addressAction],
      ...(matched && { workflows: [{ ...fundingPreviewWorkflow.recommendation, forContentIds: [suggestion] }] }),
    });
    assert.deepEqual(logs.treatment?.comparison?.legacy.data, expected);
    assert.deepEqual(logs.treatment?.comparison?.workflows.data, recommendations);
    assert.equal(logs.treatment?.comparison?.returned, "decisions");
    assert.deepEqual(logs.treatment?.comparison?.contentReasons?.map(({ id, matchingRules }) => [id, matchingRules]),
      matched ? [[guide, []], [suggestion, ["Account is unfunded"]]] : [[guide, []]]);
    assert.deepEqual(logs.treatment?.comparison?.reasons?.map(({ name }) => name),
      matched ? ["Mailing address update requested", "Account is unfunded"] : ["Mailing address update requested"]);
    assert.ok(experience.blocks.some((block) => block.component === "PznCapabilityForm"));

    assert.deepEqual(experience.actions.map(({ label }) => label), matched ? ["Preview funding", "See transfer steps"] : []);
    if (matched) {
      const path = "/api/experiences/" + experience.experienceId + "/actions";
      const envelope = actionFor(experience);
      const modelCalls = gateway.calls.length;
      assert.equal((await client.response(path, {
        clientRequestId: randomUUID(),
        envelope: { ...envelope, action: { ...envelope.action, context: { actionId: "action_forged" } } },
      })).status, 400);
      const request = { clientRequestId: randomUUID(), envelope };
      const funding = await client.request<TurnAccepted>(path, request, 202);
      const fundedPreview = await client.wait(funding);
      assert.equal(fundedPreview.turn.status, "completed");
      assert.equal(fundedPreview.turn.message, "Preview funding");
      const block = fundedPreview.turn.experience?.blocks[0];
      assert.equal(block?.component, "PznFundingPreview");
      assert.equal(block?.props.amountCents, 25_000);
      assert.equal(gateway.calls.length, modelCalls);
      const workflowLogs = await client.request<TurnPayloads>("/api/debug/payloads/" + funding.turnId);
      assert.deepEqual(workflowLogs.workflow?.recommendation, fundingPreviewWorkflow.recommendation);
      assert.equal(workflowLogs.sourceDecision?.turnId, turn.id);
      assert.deepEqual(workflowLogs.sourceDecision?.treatment, logs.treatment);
      const decisionLogs = await client.request<TurnPayloads>("/api/debug/payloads/" + turn.id);
      assert.deepEqual(decisionLogs.workflowClicks, [{ id: funding.turnId, label: "Preview funding" }]);
      assert.equal(workflowLogs.treatment, null);
      const calls = workflowLogs.workflow?.calls ?? [];
      assert.deepEqual(calls.map(({ tool, status }) => [tool, status]), [
        ["funding.options.read@1.0.0", "succeeded"], ["funding.preview.build@1.0.0", "succeeded"],
      ]);
      assert.deepEqual(calls[0].registryInput.data, { turnRef: funding.turnId });
      assert.deepEqual(calls[1].registryInput.data, { turnRef: funding.turnId, methodId: "bank_transfer" });
      assert.deepEqual(calls[1].result?.data, {
        status: "preview", amountCents: 25_000, currency: "USD",
        method: { methodId: "bank_transfer", label: "Bank transfer", from: "Linked bank account", to: "Investment account" },
      });
      assert.equal((await client.request<TurnAccepted>(path, request, 202)).turnId, funding.turnId);
      assert.equal((await client.response(path, { ...request, clientRequestId: randomUUID() })).status, 409);

      const fresh = (await client.ask(chat.id, prompt)).turn.experience!;
      const transfer = await client.request<TurnAccepted>("/api/experiences/" + fresh.experienceId + "/actions", {
        clientRequestId: randomUUID(), envelope: actionFor(fresh, 1),
      }, 202);
      const next = await client.wait(transfer);
      assert.equal(next.trace.intentId, "guide_transfer");
      assert.deepEqual(next.trace.finalOrder, ["transfer_checklist"]);
    }
  }

  await client.publish("/api/admin/tools", {
    ...defaultToolSetup,
    ccreRules: [{ scenarioId: "normal", contextId, contentId: suggestion, name: "Pause first deposit suggestion", condition: { kind: "never" } }],
  } satisfies ToolSetup);
  const chat = await client.conversation("normal", "demo-new-account");
  const excluded = await client.ask(chat.id, prompt);
  assert.deepEqual(excluded.trace.finalOrder, [guide]);
  assert.deepEqual(excluded.turn.experience?.actions, []);
});

test("an address action runs independently of content and both clicks link to the original rules", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;
  const fundingWorkflow = { ...defaultFundingWorkflow, steps: [fundingToolRef("fundingStatus"), ...defaultFundingWorkflow.steps] };
  await client.publish("/api/admin/tools", { ...defaultToolSetup, fundingWorkflow } satisfies ToolSetup);
  const prompt = "I moved and need to update my address.";
  const chat = await client.conversation("normal", "demo-new-account");
  const source = (await client.ask(chat.id, prompt)).turn;
  const display = source.experience!;
  const index = display.blocks.findIndex(({ component }) => component === "PznCapabilityForm");
  const form = display.blocks[index];
  assert.ok(form?.component === "PznCapabilityForm");
  const values = { street: "100 Example Lane", city: "Sample City", region: "MA", postalCode: "02110" };
  const path = "/api/experiences/" + display.experienceId + "/actions";
  const envelope = (fields: typeof values | {}) => formEnvelope(display.experienceId, "block_" + (index + 1), form.props.actionId, fields);
  assert.equal((await client.response(path, { clientRequestId: randomUUID(), envelope: envelope({}) })).status, 400);
  const prepared = (await client.wait(await client.request<TurnAccepted>(path, {
    clientRequestId: randomUUID(), envelope: envelope(values),
  }, 202))).turn;
  const result = prepared.experience!;
  assert.ok(result.blocks.some((b) => b.component === "PznFactSummary" && b.props.title === "Address change prepared"));
  const logs = (id: string) => client.request<TurnPayloads>("/api/debug/payloads/" + id);
  const action = await logs(prepared.id);
  assert.equal(action.sourceDecision?.turnId, source.id);
  assert.deepEqual(action.agentic?.calls.map(({ tool }) => tool), ["treatment.select@3.0.0", "address.update.prepare@1.0.0"]);
  assert.deepEqual(action.agentic?.calls[1].result?.data, { status: "prepared" });
  assert.doesNotMatch(JSON.stringify(action.agentic), /100 Example Lane/);
  const second = result.actions.findIndex((item) => item.label === "Preview funding");
  assert.ok(second >= 0);
  const workflow = await client.wait(await client.request<TurnAccepted>("/api/experiences/" + result.experienceId + "/actions", {
    clientRequestId: randomUUID(), envelope: actionFor(result, second),
  }, 202));
  const workflowLog = await logs(workflow.turn.id);
  assert.equal(workflowLog.sourceDecision?.turnId, source.id);
  assert.deepEqual(workflowLog.workflow?.calls.map(({ tool }) => tool), fundingWorkflow.steps);
  assert.deepEqual((await logs(source.id)).workflowClicks?.map(({ id }) => id), [prepared.id, workflow.turn.id]);

  const runPath = "/api/admin/treatment-runs?personaId=demo-new-account&context=address-update";
  const [run] = await client.request<TreatmentRun[]>(runPath + "&turn=" + source.id);
  assert.deepEqual(run, { threadId: chat.id, turnId: source.id, message: source.message, createdAt: source.createdAt, clicks: [
    { turnId: prepared.id, label: prepared.message, kind: "action", id: "account.address.prepare", version: "1.0.0" },
    { turnId: workflow.turn.id, label: workflow.turn.message, ...fundingPreviewWorkflow.recommendation },
  ] });
  assert.deepEqual(await client.request(runPath + "&turn=" + prepared.id), []);
  const later = (await client.ask(chat.id, prompt)).turn;
  assert.deepEqual((await client.request<TreatmentRun[]>(runPath)).map((r) => [r.turnId, r.clicks.length]), [[later.id, 0], [source.id, 2]]);

  await client.publish("/api/admin/tools", { ...defaultToolSetup, treatmentOverrides: [
    { scenarioId: "normal", contextId: "address-update", output: { mode: "empty" } },
  ] } satisfies ToolSetup);
  const other = await client.conversation("normal", "demo-returning");
  const onlyAction = (await client.ask(other.id, prompt)).turn;
  assert.deepEqual(onlyAction.experience?.blocks.map((b) => b.component), ["PznCapabilityForm"]);
  assert.deepEqual(await client.request(runPath + "&turn=" + onlyAction.id), []);
  const onlyActionLogs = await logs(onlyAction.id);
  assert.deepEqual(onlyActionLogs.treatment?.comparison?.legacy.data, []);
  assert.deepEqual(treatmentDecisionSchema.parse(onlyActionLogs.treatment?.result?.data).recommendations,
    [{ kind: "action", id: "account.address.prepare", version: "1.0.0" }]);
});

test("an open-ended next-step question uses the member's eligible Treatment Selector recommendation", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;
  const marcus = await client.conversation("normal", "demo-new-account");
  const { turn, trace } = await client.ask(marcus.id, "what is next");
  assert.equal(turn.status, "completed");
  assert.equal(trace.intentId, "suggest_next_step");
  assert.equal(trace.selectedContextId, "next-step");
  assert.deepEqual(trace.finalOrder, ["fund_account"]);
  const experience = turn.experience!;
  assert.deepEqual(experience.actions.map(({ label }) => label), ["Preview funding"]);
  const logs = await client.request<TurnPayloads>("/api/debug/payloads/" + turn.id);
  assert.deepEqual(logs.treatment?.mockInput?.data, { mid: "DEMO-MID-1003", context: "next-step" });
  assert.deepEqual(treatmentDecisionSchema.parse(logs.treatment?.result?.data).recommendations, [
    { kind: "content", id: "fund_account" }, { ...fundingPreviewWorkflow.recommendation, forContentIds: ["fund_account"] },
  ]);
  const accepted = await client.request<TurnAccepted>("/api/experiences/" + experience.experienceId + "/actions", {
    clientRequestId: randomUUID(), envelope: actionFor(experience),
  }, 202);
  const preview = await client.wait(accepted);
  assert.equal(preview.turn.experience?.blocks[0]?.component, "PznFundingOptions");
  const choice = await client.ask(marcus.id, "Use my linked bank.");
  assert.equal(choice.turn.experience?.blocks[0]?.component, "PznFundingPreview");

  const jordan = await client.conversation("normal", "demo-returning");
  const funded = await client.ask(jordan.id, "What should I do next?");
  assert.equal(funded.trace.intentId, "suggest_next_step");
  assert.equal(funded.turn.experience?.outcome, "eligible_empty");
  assert.deepEqual(funded.turn.experience?.actions, []);
  const specific = await client.ask(marcus.id, "What's next for my home-buying goal?");
  assert.equal(specific.trace.intentId, "show_home_goal");
});

test("a rule offers its registered workflow only for displayed, matched content and preserves the decision after editing", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;
  const path = "/api/admin/tools";
  const review = beneficiaryReviewWorkflow.recommendation;
  const settings = await client.request<ToolSetupView>(path);
  const rule: MockCcreRule = { ...settings.defaultCcreRules.find((entry) => entry.contextId === "learning")!,
    scenarioId: "normal", workflow: review };
  const save = (rules: MockCcreRule[]) => client.publish(path, { ...defaultToolSetup, ccreRules: rules });
  await client.request(path, { ...defaultToolSetup, ccreRules: [{ ...rule, workflow: { ...review, version: "9.0.0" } }] }, 400);
  await save([rule]);
  const ask = async (persona: string) => {
    const chat = await client.conversation("normal", persona);
    return (await client.ask(chat.id, "I want to learn about retirement.")).turn;
  };
  const source = await ask("demo-learner");
  const experience = source.experience!;
  const index = experience.actions.findIndex((a) => a.label === "Review beneficiary");
  assert.ok(index >= 0);
  const logs = (id: string) => client.request<TurnPayloads>("/api/debug/payloads/" + id);
  const decision = (await logs(source.id)).treatment!;
  assert.equal(decision.tool, "treatments.eligible@2.1.0");
  assert.deepEqual(decision.comparison?.rules, [{ name: rule.name, contentId: rule.contentId, workflowId: review.id }]);
  const accepted = await client.request<TurnAccepted>("/api/experiences/" + experience.experienceId + "/actions",
    { clientRequestId: randomUUID(), envelope: actionFor(experience, index) }, 202);
  const run = await client.wait(accepted);
  assert.equal(run.turn.experience?.blocks[0]?.component, "PznRetirementAccounts", JSON.stringify(run.trace.failures));
  assert.deepEqual((await logs(run.turn.id)).workflow?.calls.map((call) => call.tool), beneficiaryReviewWorkflow.steps);
  const filtered = await ask("demo-returning");
  assert.ok(!filtered.experience?.actions.some((action) => action.label === "Review beneficiary"));
  assert.deepEqual((await logs(filtered.id)).treatment?.comparison?.rules, []);

  await save([{ ...rule, workflow: null }]);
  const detached = await ask("demo-learner");
  assert.ok(!detached.experience?.actions.some((action) => action.label === "Review beneficiary"));
  assert.deepEqual(treatmentDecisionSchema.parse((await logs(detached.id)).treatment?.result?.data).recommendations
    .filter((item) => item.kind === "workflow"), []);
  assert.deepEqual((await logs(source.id)).treatment, decision);
  // A rule can match a ranked card that the composer omits from the rendered comparison.
  await save([{ ...rule, contextId: "balance", contentId: "balance_education", condition: { kind: "always" } }]);
  const balanceChat = await client.conversation();
  const comparison = await client.ask(balanceChat.id, "Compare available and current balances.");
  assert.deepEqual((await logs(comparison.turn.id)).treatment?.comparison?.rules.map((r) => r.contentId), ["balance_education"]);
  assert.ok(!comparison.trace.finalOrder?.includes("balance_education"));
  assert.ok(!comparison.turn.experience?.actions.some((action) => action.label === "Review beneficiary"));

  const standalone = await client.request<TreatmentPreview>("/api/admin/treatment-preview", {
    scenarioId: "normal", contextId: "address-update", personaId: "demo-new-account", ordinal: 1,
    enabled: true, output: { mode: "ranked", contentIds: ["fund_account"] },
  });
  assert.ok(standalone.status === "ranked" && !standalone.workflows?.length);
  const addressRule = settings.defaultCcreRules.find((entry) => entry.contextId === "address-update")!;
  const marcus = await client.conversation("normal", "demo-new-account");
  await save([{ ...addressRule, scenarioId: "normal", workflow: null }]);
  const disabled = (await client.ask(marcus.id, "I moved and need to update my address.")).turn;
  assert.ok(disabled.experience?.blocks.some((b) => b.component === "PznContentCard" && b.props.title === "Fund your account"));
  assert.ok(!disabled.experience?.actions.some((a) => a.label === "Preview funding"));
});

test("the funding workflow uses the saved step order for the Treatment Selector reference", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;
  const chat = await client.conversation("normal", "demo-new-account");
  const source = (await client.ask(chat.id, "I moved and need to update my address.")).turn.experience!;
  const options = fundingToolRef("fundingOptions");
  const status = fundingToolRef("fundingStatus");
  const preview = fundingToolRef("fundingPreview");
  const invalid = await client.response("/api/admin/tools", {
    ...defaultToolSetup, fundingWorkflow: { ...defaultFundingWorkflow, steps: [preview, options] },
  });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).code, "invalid_funding_workflow");
  const unknownVersion = await client.response("/api/admin/tools", {
    ...defaultToolSetup, fundingWorkflow: { ...defaultFundingWorkflow, version: "2.0.0" },
  });
  assert.equal(unknownVersion.status, 400);

  const definition = { ...defaultFundingWorkflow, steps: [options, status, preview] };
  await client.publish("/api/admin/tools", { ...defaultToolSetup, fundingWorkflow: definition });
  const accepted = await client.request<TurnAccepted>("/api/experiences/" + source.experienceId + "/actions", {
    clientRequestId: randomUUID(), envelope: actionFor(source),
  }, 202);
  const result = await client.wait(accepted);
  assert.equal(result.turn.status, "completed");
  const path = "/api/debug/payloads/" + accepted.turnId;
  const { workflow } = await client.request<TurnPayloads>(path);
  assert.deepEqual(workflow?.recommendation, fundingPreviewWorkflow.recommendation);
  assert.deepEqual(workflow?.definition?.data, definition);
  assert.deepEqual(workflow?.calls.map(({ tool }) => tool), definition.steps);
  assert.deepEqual(workflow?.calls[1].result?.data, { accountFundingStatus: "unfunded" });
  await client.publish("/api/admin/tools", defaultToolSetup);
  assert.deepEqual((await client.request<TurnPayloads>(path)).workflow, workflow);
});

test("the funding agent waits for a method and resumes the same run after restart", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;
  const chat = await client.conversation("normal", "demo-new-account");
  await client.ask(chat.id, "I moved and need to update my address.");

  const first = await client.ask(chat.id, "What are my options?");
  const options = first.turn.experience?.blocks[0];
  assert.equal(options?.component, "PznFundingOptions", JSON.stringify(first.trace.failures));
  assert.equal(first.turn.experience?.question, fundingChoiceQuestion);
  assert.deepEqual(options.props.methods.map(({ methodId }) => methodId), ["bank_transfer", "account_transfer"]);
  const path = "/api/debug/payloads/" + first.turn.id;
  const before = (await client.request<TurnPayloads>(path)).workflow;
  assert.equal(before?.agent?.outcome, "waiting_input");
  assert.equal(before.agent.model.attempts.length, 3);
  assert.deepEqual(before.definition?.data, defaultAgentFundingWorkflow);
  assert.deepEqual(before.calls.map(({ tool, status }) => [tool, status]), [
    [fundingToolRef("fundingStatus"), "succeeded"], [fundingToolRef("fundingOptions"), "succeeded"], ["ask_user@1.0.0", "waiting_input"],
  ]);

  const restarted = await f.restart();
  const requestId = randomUUID();
  const selection = await restarted.submit(chat.id, "Use the cash management account.", requestId);
  const resumed = await restarted.wait(selection);
  const preview = resumed.turn.experience?.blocks[0];
  assert.equal(preview?.component, "PznFundingPreview", JSON.stringify(resumed.trace.failures));
  assert.equal(preview.props.method.methodId, "account_transfer");
  const after = (await restarted.request<TurnPayloads>("/api/debug/payloads/" + resumed.turn.id)).workflow;
  assert.equal(after?.agent?.runId, before.agent.runId);
  assert.equal(after?.agent?.outcome, "preview");
  assert.match(JSON.stringify(after?.agent?.answer?.data), /Use the cash management account/);
  assert.deepEqual(after?.calls.map(({ tool }) => tool), [fundingToolRef("fundingPreview")]);
  assert.deepEqual(after?.calls[0].registryInput.data, { turnRef: first.turn.id, methodId: "account_transfer" });
  assert.equal((await restarted.submit(chat.id, "Use the cash management account.", requestId)).turnId, selection.turnId);
  assert.deepEqual((await restarted.request<TurnPayloads>(path)).workflow, before);
});

test("the funding agent previews a named eligible method directly and releases a new topic back to chat", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const chat = await f.client.conversation("normal", "demo-new-account");
  const address = "I moved and need to update my address.";
  await f.client.ask(chat.id, address);
  const first = await f.client.ask(chat.id, "Preview funding from my linked bank.");
  const preview = first.turn.experience?.blocks[0];
  assert.equal(preview?.component, "PznFundingPreview", JSON.stringify(first.trace.failures));
  assert.equal(preview.props.method.methodId, "bank_transfer");
  const workflow = (await f.client.request<TurnPayloads>("/api/debug/payloads/" + first.turn.id)).workflow;
  assert.deepEqual(workflow?.calls.map(({ tool }) => tool), defaultAgentFundingWorkflow.steps);

  await f.client.ask(chat.id, address);
  const pending = await f.client.ask(chat.id, "Show me my funding options.");
  assert.equal(pending.turn.experience?.question, fundingChoiceQuestion);
  const changed = await f.client.ask(chat.id, "Compare available and current balances.");
  assert.equal(changed.turn.experience?.blocks[0]?.component, "PznComparison");
  assert.equal(changed.trace.intentId, "compare_balances");
});

test("a funding preview requires a successful scoped tool result", async (t) => {
  const f = await fixture(({ envelope }) => envelope.inputType === "PznFundingInput" ? {
    json: { outcome: "preview", methodId: "bank_transfer" },
  } : undefined);
  t.after(() => f.close());
  const chat = await f.client.conversation("normal", "demo-new-account");
  await f.client.ask(chat.id, "I moved and need to update my address.");
  const { turn } = await f.client.ask(chat.id, "Preview funding from my linked bank.");
  const { workflow } = await f.client.request<TurnPayloads>("/api/debug/payloads/" + turn.id);
  assert.equal(workflow?.agent?.outcome, "unavailable");
  assert.deepEqual(workflow?.calls, []);
  assert.deepEqual(turn.experience?.blocks, []);
});

test("home-buying progress reads the eligible member's target and history through sfield", async (t) => {
  const reads: string[] = [];
  const f = await fixture(undefined, { goalProgressProvider: {
    async read(mid, signal) {
      reads.push(mid);
      return fixtureGoalProgressProvider.read(mid, signal);
    },
  } });
  t.after(() => f.close());
  const { client, gateway } = f;

  for (const [persona, mid, target, saved, message] of [
    ["demo-learner", "DEMO-MID-1001", 5_000_000, 2_600_000, "Show my home-buying goal and savings progress."],
    ["demo-returning", "DEMO-MID-1002", 6_000_000, 3_360_000, "How close am I to buying a house?"],
  ] as const) {
    const chat = await client.conversation("normal", persona);
    const { turn, trace } = await client.ask(chat.id, message);
    assert.equal(turn.status, "completed", JSON.stringify(trace));
    assert.equal(trace.intentId, "show_home_goal");
    assert.equal(trace.selectedContextId, "goals");
    assert.equal(trace.goalReadSucceeded, true);
    assert.deepEqual(trace.finalOrder, ["home_down_payment_progress"]);
    const block = turn.experience?.blocks[0];
    assert.equal(block?.component, "PznGoalProgress");
    assert.equal(block.props.goal.targetCents, target);
    assert.equal(block.props.goal.history.length, 6);
    assert.equal(block.props.goal.history.at(-1)?.savedCents, saved);

    const logs = await client.request<TurnPayloads>("/api/debug/payloads/" + turn.id);
    assert.deepEqual(logs.treatment?.mockInput?.data, { context: "goals", mid });
    assert.deepEqual(logs.treatment?.comparison?.legacy.data, ["home_down_payment_progress"]);
    assert.equal(logs.goal?.tool, "goal.progress.read@1.0.0");
    assert.deepEqual(logs.goal?.registryInput.data, { turnRef: turn.id, routeDecisionId: trace.routeDecisionId });
    assert.deepEqual(logs.goal?.result?.data, block.props.goal);
    const composer = gateway.calls.at(-1)?.envelope;
    assert.equal(composer?.goalProgressIncluded, true);
    assert.doesNotMatch(JSON.stringify(composer), /targetCents|savedCents|DEMO-MID/);
  }

  const empty = await client.conversation("empty");
  const excluded = await client.ask(empty.id, "Show my mortgage goal.");
  assert.equal(excluded.turn.experience?.outcome, "eligible_empty");
  assert.equal(excluded.trace.goalScopeId, null);

  await client.publish("/api/admin/tools", { ...defaultToolSetup, enabled: { ...defaultToolSetup.enabled, goal: false } });
  const chat = await client.conversation();
  const disabled = await client.ask(chat.id, "Show my mortgage goal.");
  assert.equal(disabled.turn.failureCode, "goal_unavailable");
  assert.equal(disabled.turn.experience, undefined);
  assert.deepEqual(reads, ["DEMO-MID-1001", "DEMO-MID-1002"]);
});

test("goal shorthand and a misspelled status request open the home down payment goal", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;
  const chat = await client.conversation();

  for (const message of ["goals", "what happend to goals", "Can I see my goals?"]) {
    const { turn, trace } = await client.ask(chat.id, message);
    assert.equal(trace.intentId, "show_home_goal");
    assert.equal(trace.selectedContextId, "goals");
    assert.equal(turn.experience?.blocks[0]?.component, "PznGoalProgress");
  }

  const specific = await client.ask(chat.id, "I want to learn about retirement goals.");
  assert.equal(specific.trace.intentId, "retirement_learning");
  const unclear = await client.ask(chat.id, "Show me something.");
  assert.equal(unclear.trace.routeOutcome, "clarify");
  assert.equal(unclear.turn.experience?.question, demoExperiencesQuestion);
  assert.equal(unclear.trace.goalScopeId, null);
});

test("vague and unsupported questions show the available demo experiences", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;
  const chat = await client.conversation();
  const goal = await client.ask(chat.id, "Show my home-buying goal and savings progress.");
  assert.equal(goal.turn.experience?.blocks[0]?.component, "PznGoalProgress");
  const vague = await client.ask(chat.id, "how can i improve this");
  assert.equal(vague.trace.routeOutcome, "clarify");
  assert.equal(vague.turn.experience?.question, demoExperiencesQuestion);
  assert.equal(vague.trace.tsScopeId, null);

  const unsupported = await client.ask(chat.id, "What is the weather tomorrow?");
  assert.equal(unsupported.trace.routeOutcome, "no_match");
  assert.equal(unsupported.turn.experience?.intro, formatUnsupportedReply("What is the weather tomorrow?"));
  assert.match(unsupported.turn.experience?.intro ?? "", /can’t .*here are the things we can chat about/i);
  assert.equal(unsupported.trace.tsScopeId, null);

  assert.match(
    formatUnsupportedReply("i want to setup another goal"),
    /can’t set up a new goal right now.*here are the things we can chat about/i,
  );
});

test("a misspelled retirement request reaches Learning and shows the beneficiary action only when eligible", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;
  const question = "i want to know about retierment";

  for (const [personaId, mid, missing] of [
    ["demo-learner", "DEMO-MID-1001", true],
    ["demo-returning", "DEMO-MID-1002", false],
  ] as const) {
    const conversation = await client.conversation("normal", personaId);
    const { turn, trace } = await client.ask(conversation.id, question);
    assert.equal(turn.status, "completed", JSON.stringify(trace));
    assert.equal(trace.selectedContextId, "learning");
    const ids = missing ? ["retirement_learning", "beneficiary_update"] : ["retirement_learning"];
    assert.deepEqual(trace.finalOrder, ids);
    const experience = turn.experience!;
    const titles = experience.blocks.map((block) => {
      assert.equal(block.component, "PznContentCard");
      return block.props.title;
    });
    assert.deepEqual(titles, missing
      ? ["Retirement planning basics", "Update your beneficiaries"] : ["Retirement planning basics"]);
    assert.deepEqual(experience.actions.map(({ label }) => label), missing ? ["See beneficiary update steps"] : []);

    const payloads = await client.request<TurnPayloads>("/api/debug/payloads/" + turn.id);
    assert.deepEqual(payloads.treatment?.mockInput?.data, { mid, context: "learning" });
    assert.deepEqual(payloads.treatment?.comparison?.legacy.data, ids);
    const expectedCcre = {
      beforeRules: ["retirement_learning", "beneficiary_update"],
      results: [{ name: "Beneficiary details are missing", contentId: "beneficiary_update", outcome: missing ? "matched" : "excluded" }],
    };
    assert.deepEqual(payloads.treatment?.ccre?.data, expectedCcre);
    const preview = await client.request<TreatmentPreview>("/api/admin/treatment-preview", {
      personaId, scenarioId: "normal", contextId: "learning", enabled: true, output: null, ordinal: 1,
    } satisfies TreatmentPreviewInput);
    assert.deepEqual(preview, { status: "ranked", source: "fixture", contentIds: ids, ccre: expectedCcre });

    if (missing) {
      const next = await client.request<TurnAccepted>("/api/experiences/" + experience.experienceId + "/actions", {
        clientRequestId: randomUUID(), envelope: actionFor(experience),
      }, 202);
      const steps = await client.wait(next);
      assert.equal(steps.turn.status, "completed", JSON.stringify(steps.trace));
      assert.equal(steps.trace.selectedContextId, "learning");
      assert.deepEqual(steps.trace.components, ["PznStepList"]);
      assert.deepEqual(steps.trace.finalOrder, ["beneficiary_update"]);
      assert.deepEqual(steps.turn.experience?.actions, []);
    }
  }
});

test("a summary request uses the established portfolio topic or asks for confirmation", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;
  const chat = await client.conversation();
  const message = "show me the summary";
  await client.ask(chat.id, "Hi");

  const clarification = await client.ask(chat.id, message);
  assert.equal(clarification.turn.experience?.question, portfolioSummaryQuestion);
  assert.equal(clarification.trace.routeOutcome, "clarify");
  assert.equal(clarification.trace.intentId, null);
  assert.equal(clarification.trace.possibleIntentId, "show_portfolio");
  const logs = await client.request<TurnPayloads>("/api/debug/payloads/" + clarification.turn.id);
  assert.equal(logs.treatment, null);
  assert.equal(logs.portfolio, null);
  assert.equal(logs.composer, null);

  for (const followUp of ["yes", message]) {
    const summary = await client.ask(chat.id, followUp);
    assert.equal(summary.trace.intentId, "show_portfolio");
    assert.equal(summary.trace.selectedContextId, "portsum");
    assert.equal(summary.turn.experience?.blocks[0]?.component, "PznPortfolioSnapshot");
  }

  const otherChat = await client.conversation();
  assert.equal((await client.ask(otherChat.id, message)).turn.experience?.question, portfolioSummaryQuestion);
  const balances = await client.ask(otherChat.id, "No, show my balance summary.");
  assert.equal(balances.trace.intentId, "show_balance");
  assert.equal(balances.trace.selectedContextId, "balance");
  assert.equal(balances.turn.experience?.blocks[0]?.component, "PznMetricSummary");
});

test("a balance summary follow-up keeps the verified topic when the model asks about the portfolio", async (t) => {
  const message = "show me the summary";
  const f = await fixture(({ envelope }) => {
    if (envelope.inputType !== "PznContextRoutingInput" || envelope.request !== message) return;
    return { json: {
      schemaVersion: "1.1", catalogSnapshotId: envelope.catalogSnapshotId!, catalogVersion: envelope.catalog!.catalogVersion,
      status: "clarify", intentId: "show_portfolio", clarificationQuestion: portfolioSummaryQuestion,
      replyText: null, summary: "The model proposed a portfolio clarification.",
    } };
  });
  t.after(() => f.close());
  const { client, gateway } = f;
  const chat = await client.conversation();
  const comparison = await client.ask(chat.id, "Compare available and current balance.");
  assert.equal(comparison.trace.intentId, "compare_balances");
  assert.equal(comparison.turn.experience?.blocks[0]?.component, "PznComparison");

  const summary = await client.ask(chat.id, message);
  assert.equal(summary.trace.intentId, "show_balance");
  assert.equal(summary.trace.selectedContextId, "balance");
  assert.ok(summary.trace.markers.summaryReferenceApplied !== undefined);
  assert.equal(summary.trace.metricReadSucceeded, true);
  const block = summary.turn.experience?.blocks[0];
  assert.equal(block?.component, "PznMetricSummary");
  assert.deepEqual(block.props.values.map(({ displayValue }) => displayValue), ["1250.00", "1500.00"]);
  const routing = gateway.calls.find(({ envelope }) => envelope.inputType === "PznContextRoutingInput" && envelope.request === message)?.envelope;
  assert.equal(routing?.recent?.at(-1)?.intentId, "compare_balances");
  assert.equal(routing?.summaryFollowUpIntentId, "show_balance");
  assert.equal(gateway.calls.at(-1)?.envelope.selectedIntentId, "show_balance");

  const paraphrase = await client.ask(chat.id, "Could I see that summary, please?");
  assert.equal(paraphrase.trace.intentId, "show_balance");
  assert.equal(paraphrase.trace.metricReadSucceeded, true);

  const portfolio = await client.ask(chat.id, "Show me my portfolio summary.");
  assert.equal(portfolio.trace.intentId, "show_portfolio");
  assert.equal(portfolio.turn.experience?.blocks[0]?.component, "PznPortfolioSnapshot");

  const ambiguous = await client.ask(chat.id, "Show my balance and walk me through a transfer.");
  assert.equal(ambiguous.trace.routeOutcome, "clarify");
  const clarification = await client.ask(chat.id, message);
  assert.equal(clarification.trace.routeOutcome, "clarify");
  assert.equal(clarification.trace.tsScopeId, null);
  assert.equal(gateway.calls.at(-1)?.envelope.summaryFollowUpIntentId, undefined);
});

test("recent retirement clues prompt for clarification until the user confirms the goal", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client, gateway } = f;
  const chat = await client.conversation();
  const age = "i will be 62";
  const lastDay = "last day of job is next week";

  for (const [message, question] of [[age, retirementQuestion], [lastDay, leavingWorkQuestion]]) {
    const { turn, trace } = await client.ask(chat.id, message);
    assert.equal(turn.experience?.outcome, "clarify");
    assert.equal(turn.experience?.question, question);
    assert.equal(trace.intentId, null);
    assert.equal(trace.possibleIntentId, "retirement_learning");
    assert.equal(trace.tsScopeId, null);
    assert.equal(trace.composerRunId, null);
  }
  const { turn, trace } = await client.ask(chat.id, "yes");
  assert.equal(turn.experience?.outcome, "ready");
  assert.equal(trace.intentId, "retirement_learning");
  assert.equal(trace.selectedContextId, "learning");
  assert.deepEqual(trace.finalOrder, ["retirement_learning", "beneficiary_update"]);
  const routing = gateway.calls.find(({ envelope }) => envelope.inputType === "PznContextRoutingInput" && envelope.request === "yes")!.envelope;
  assert.deepEqual(routing.recent, [
    { request: age, contextId: null, intentId: null, clarificationQuestion: retirementQuestion },
    { request: lastDay, contextId: null, intentId: null, clarificationQuestion: leavingWorkQuestion },
  ]);
  assert.ok(routing.intentCatalog?.some(({ intentId, contextId }) => intentId === "retirement_learning" && contextId === "learning"));
  assert.equal(gateway.calls.at(-1)?.envelope.selectedIntentId, "retirement_learning");
  assert.deepEqual(gateway.calls.at(-1)?.envelope.eligible?.candidates.map(({ title }) => title), ["Retirement planning basics"]);

  const otherGoal = await client.ask(chat.id, "No, I'm looking for a new job.");
  assert.equal(otherGoal.trace.routeOutcome, "no_match");
  assert.equal(otherGoal.trace.tsScopeId, null);
  const newChat = await client.conversation();
  const outsideDemo = await client.ask(newChat.id, "I'm looking for a new job.");
  await client.ask(newChat.id, lastDay);
  assert.deepEqual(gateway.calls.at(-1)?.envelope.recent, [
    {
      request: "I'm looking for a new job.", contextId: null, intentId: null, clarificationQuestion: null,
      assistantReply: outsideDemo.turn.experience?.intro,
    },
  ]);
});

test("the router's conversational reply is shown as chat text and carried into the next turn", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client, gateway } = f;
  const chat = await client.conversation();
  const clarification = await client.ask(chat.id, "i will be 62");
  assert.equal(clarification.turn.experience?.outcome, "clarify");
  const retirement = await client.ask(chat.id, "yes");
  assert.equal(retirement.trace.intentId, "retirement_learning");
  assert.deepEqual(retirement.trace.finalOrder, ["retirement_learning", "beneficiary_update"]);

  const { turn, trace } = await client.ask(chat.id, "thats nice");
  assert.equal(turn.experience?.outcome, "reply");
  assert.equal(turn.experience?.status, "ready");
  assert.deepEqual(turn.experience?.blocks, []);
  assert.deepEqual(turn.experience?.actions, []);
  assert.equal(trace.tsScopeId, null);
  assert.equal(trace.composerRunId, null);
  assert.deepEqual(gateway.calls.at(-1)?.envelope.recent?.at(-1)?.displayedContent, [
    "Retirement planning basics", "Update your beneficiaries",
  ]);
  const logs = await client.request<TurnPayloads>("/api/debug/payloads/" + turn.id);
  const output = logs.router?.attempts[0].exchange?.response?.data as { message: { content: string } };
  const modelReply = JSON.parse(output.message.content).replyText;
  assert.equal(turn.experience?.intro, modelReply);
  assert.deepEqual(turn.experience?.messages[0].createSurface.dataModel, { intro: modelReply });
  assert.equal(logs.treatment, null);
  assert.equal(logs.composer, null);

  const followUp = await client.ask(chat.id, "what did you just say?");
  assert.equal(followUp.turn.experience?.intro, modelReply);
  assert.equal(gateway.calls.at(-1)?.envelope.recent?.at(-1)?.assistantReply, modelReply);
});

test("unmapped conversational turns surface Customer 360 pending items and past interactions for continuity", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;

  // Create a prior substantive conversation for the default persona (Alice Morgan)
  const priorChat = await client.conversation();
  await client.ask(priorChat.id, "Show my retirement accounts.");

  // Start a new conversation and send small talk / unmapped prompt
  const freshChat = await client.conversation();
  const { turn } = await client.ask(freshChat.id, "thats nice");
  assert.equal(turn.experience?.outcome, "reply");
  assert.deepEqual(turn.experience?.blocks, []);
  assert.ok(turn.contextualContinuity, "expected contextualContinuity on unmapped conversational reply");
  assert.match(turn.contextualContinuity.headline, /continue a recent topic.*pending items.*something else/i);
  assert.ok(
    turn.contextualContinuity.recentTopics.some((item) => item.conversationId === priorChat.id),
    `expected prior conversation ${priorChat.id} in recentTopics, got ${JSON.stringify(turn.contextualContinuity.recentTopics)}`,
  );
  assert.ok(
    turn.contextualContinuity.pendingItems.length > 0,
    "expected verified Customer 360 pending items to be surfaced",
  );
  assert.ok(
    turn.contextualContinuity.somethingElse.length > 0,
    "expected 'something else' options to be surfaced",
  );

  // Verify persistence across conversation reload
  const reloaded = await client.request<ConversationView>(`/api/conversations/${freshChat.id}`);
  const reloadedTurn = reloaded.turns.find((item) => item.id === turn.id);
  assert.deepEqual(reloadedTurn?.contextualContinuity, turn.contextualContinuity);
});

test("chat-driven governed edits execute updatable fields via approval engine and block read-only balances", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;

  const chat = await client.conversation();

  // 1. Read-only balance edit is blocked gracefully with alternatives
  const blocked = await client.ask(chat.id, "Change my cash balance to $99,000");
  assert.equal(blocked.turn.governedEdit?.status, "read_only_blocked");
  assert.equal(blocked.turn.governedEdit?.fieldKey, "cashCents");
  assert.ok((blocked.turn.governedEdit?.alternatives?.length ?? 0) >= 2);
  assert.match(blocked.turn.experience?.intro ?? "", /read-only/i);

  // 2. Updatable home goal monthly contribution routes cleanly through governed update / approval loop AND actually persists!
  const updated = await client.ask(chat.id, "Update my monthly savings contribution to $1,200");
  assert.ok(updated.turn.governedEdit, "expected governedEdit result on conversational update");
  assert.equal(updated.turn.governedEdit.status, "executed");
  assert.equal(updated.turn.governedEdit.fieldKey, "monthlyContributionCents");
  assert.equal(updated.turn.governedEdit.requestedValueLabel, "$1,200/mo");

  // P1 verification: goal changes actually persist in /api/goals AND /api/bootstrap overview.homeGoal!
  const goalsRes = await client.request<{ goals: Array<{ id: string; monthlyContributionCents: number; targetCents: number }> }>(
    "/api/goals?personaId=demo-learner",
  );
  const homeGoal = goalsRes.goals.find((g) => g.id === "builtin-home-demo-learner");
  assert.equal(homeGoal?.monthlyContributionCents, 120_000, "expected persisted monthly contribution to be $1,200 (120000 cents)");
  const bootAfter = await client.request<Bootstrap>("/api/bootstrap");
  const aliceAfter = bootAfter.personas.find((p) => p.personaId === "demo-learner");
  assert.equal(aliceAfter?.overview?.homeGoal?.monthlyContributionCents, 120_000, "expected goalProgressProvider to reflect saved $1,200/mo");

  // P1 verification: "from $500 to $750" parses $750 (never $500) and what-if questions never trigger an update!
  assert.equal(parseTargetUsdAmountCents("change my contribution from $500 to $750"), 75_000);
  assert.equal(parseTargetUsdAmountCents("change my contribution from $500"), null);
  assert.equal(detectChatGovernedEdit("What if I change my monthly contribution to $1,200?"), null);
  assert.equal(detectChatGovernedEdit("What if I change my monthly contribution?"), null);
  assert.equal(detectChatGovernedEdit("Should I increase my monthly savings to $1,500?"), null);
  const fromToDetected = detectChatGovernedEdit("change my contribution from $500 to $750");
  assert.equal(fromToDetected?.kind, "updatable");
  assert.equal(fromToDetected.kind === "updatable" ? fromToDetected.amountCents : null, 75_000);

  const fromToTurn = await client.ask(chat.id, "Change my contribution from $1,200 to $750");
  assert.equal(fromToTurn.turn.governedEdit?.status, "executed");
  assert.equal(fromToTurn.turn.governedEdit?.requestedValueLabel, "$750/mo");
  const goalsAfter750 = await client.request<{ goals: Array<{ id: string; monthlyContributionCents: number }> }>(
    "/api/goals?personaId=demo-learner",
  );
  assert.equal(goalsAfter750.goals.find((g) => g.id === "builtin-home-demo-learner")?.monthlyContributionCents, 75_000);
});

test("P1 security & P2 integrity: sketch-to-ui verifies conversation scope before reading data and separates unverified sketch figures", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";

  // Create a conversation belonging to Alice (demo-learner) in wealth
  const aliceConv = await client.conversation("normal", "demo-learner");

  // Mismatched personaId on Alice's conversation MUST fail with 403 before reading Marcus's data!
  await client.request(
    "/api/sketch-to-ui",
    {
      conversationId: aliceConv.id,
      domainId: "wealth",
      personaId: "demo-marcus",
      imageDataUrl: png,
      prompt: "show portfolio",
    },
    403,
  );

  // Mismatched domainId on Alice's conversation MUST fail with 403!
  await client.request(
    "/api/sketch-to-ui",
    {
      conversationId: aliceConv.id,
      domainId: "it_ops",
      imageDataUrl: png,
      prompt: "show incidents",
    },
    403,
  );

  // Unknown / foreign conversationId MUST fail with 404 (never silently create a new conversation with untrusted personaId)!
  await client.request(
    "/api/sketch-to-ui",
    {
      conversationId: "conv_does_not_exist",
      domainId: "wealth",
      personaId: "demo-marcus",
      imageDataUrl: png,
      prompt: "show portfolio",
    },
    404,
  );

  // P2 verification: unverified sketch/model example metrics NEVER appear inside the verified metrics block
  const res = await client.request<{
    experience: { blocks: Array<{ component: string; props: { nodes?: Array<{ type: string; items?: Array<{ label: string; value: string }> }> } }> };
  }>(
    "/api/sketch-to-ui",
    {
      conversationId: aliceConv.id,
      domainId: "wealth",
      personaId: "demo-learner",
      imageDataUrl: png,
      prompt: "portfolio dashboard",
    },
    201,
  );
  const canvas = res.experience.blocks.find((b) => b.component === "PznDynamicCanvas");
  const metricsNode = canvas?.props.nodes?.find((n) => n.type === "metrics");
  assert.ok(metricsNode?.items?.length, "expected verified live metrics");
  const allowedVerifiedLabels = new Set(["Total Portfolio", "Invested Equities", "Cash Available", "Home Goal Progress", "Top Sector"]);
  for (const item of metricsNode.items) {
    assert.ok(
      allowedVerifiedLabels.has(item.label),
      `unverified sketch metric "${item.label}" (${item.value}) leaked into verified metrics strip`,
    );
  }
});

test("P1 security: 'What is demo mode?' never disables auth checks and approvals record the actual deciding operator", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;

  // Mint a Workforce SSO tenant_admin token before enabling Enterprise Enforced mode
  const adminSim = await client.request<{ token: string }>("/api/admin/identity-simulate", {
    plane: "workforce_sso",
    subject: "emp_admin",
    displayName: "Platform Admin",
    groups: ["okta:platform-admins"],
  }, 200);
  const authHeaders = { "X-CEP-Identity-Token": adminSim.token };

  // Put auth into Enterprise Enforced mode
  await client.request("/api/admin/identity-mode", { mode: "enforced" }, 200, authHeaders);
  const before = await client.request<{ pocDemoActive: boolean; authMode: string }>("/api/admin/identity-security", undefined, 200, authHeaders);
  assert.equal(before.pocDemoActive, false);
  assert.equal(before.authMode, "enforced");

  // Asking a help question about demo mode MUST NOT switch off access checks!
  const helpReply = await client.request<{ reply: string }>("/api/admin/system-copilot", {
    message: "What is demo mode?",
  }, 200, authHeaders);
  assert.match(helpReply.reply, /no settings were changed/i);
  const afterHelp = await client.request<{ pocDemoActive: boolean; authMode: string }>("/api/admin/identity-security", undefined, 200, authHeaders);
  assert.equal(afterHelp.pocDemoActive, false, "'What is demo mode?' must NOT enable POC demo mode");
  assert.equal(afterHelp.authMode, "enforced");

  const statusReply = await client.request<{ reply: string }>("/api/admin/system-copilot", {
    message: "Is demo mode enabled?",
  }, 200, authHeaders);
  assert.match(statusReply.reply, /Enterprise Enforced/i);
  const afterStatus = await client.request<{ pocDemoActive: boolean }>("/api/admin/identity-security", undefined, 200, authHeaders);
  assert.equal(afterStatus.pocDemoActive, false);

  // P1 approval reviewer attribution & dual-control self-approval check
  const dir = await mkdtemp(join(tmpdir(), "pzn-apr-actor-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const approvalStore = new ApprovalStore(dir);
  const created = approvalStore.createPending({
    targetKind: "domain_write",
    sfieldToolRef: "sales.deal.update@1.0.0",
    domain: "sales_deal",
    recordId: "DEAL-904",
    action: "approve_discount",
    title: "Discount approval test",
    summary: "Routed to Priya Nair",
    riskLevel: "high",
    dualControl: true,
    requester: "Alice Ops",
    details: [{ label: "Discount", value: "20%" }],
    payload: {
      discountPct: 20,
      _domainId: "sales_revops",
      _resolvedApprover: { id: "apr_priya", name: "Priya Nair", role: "VP Sales", team: "RevOps", channel: "slack", slaMinutes: 15 },
    },
  });

  // Same requester trying to self-approve MUST be blocked (NOT spoofed as Priya Nair!)
  const selfAttempt = decideGovernedApproval(
    { approvalId: created.id, decision: "approve", actor: "Priya Nair" },
    { approvalStore },
    "Alice Ops",
  );
  assert.equal(selfAttempt.ok, false);
  if (!selfAttempt.ok) {
    assert.equal(selfAttempt.code, "dual_control_violation");
  }

  // Different authenticated operator ("Jordan Ops") approving MUST record "Jordan Ops" (NOT assigned reviewer "Priya Nair"!)
  const otherOperator = decideGovernedApproval(
    { approvalId: created.id, decision: "approve", actor: "Priya Nair" },
    { approvalStore },
    "Jordan Ops",
  );
  assert.equal(otherOperator.ok, true);
  if (otherOperator.ok) {
    assert.equal(otherOperator.approval.decidedBy, "Jordan Ops");
  }
});

test("sketch-to-ui converts a hand-drawn wireframe + industry holdings note into a valid live dashboard", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client } = f;

  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
  const res = await client.request<{
    conversation: ConversationView;
    experience: { blocks: Array<{ component: string; props: { nodes?: Array<{ type: string; items?: unknown[]; slices?: unknown[] }> } }> };
  }>("/api/sketch-to-ui", {
    domainId: "wealth",
    personaId: "demo-learner",
    imageDataUrl: png,
    imageName: "hand-drawn-ui.png",
    prompt: "give industry wise holdings",
  }, 201);

  const canvasBlock = res.experience.blocks.find((b) => b.component === "PznDynamicCanvas");
  assert.ok(canvasBlock, "expected PznDynamicCanvas block");
  const nodes = canvasBlock.props.nodes ?? [];
  assert.ok(nodes.length >= 1 && nodes.length <= 6, `expected 1..6 nodes, got ${nodes.length}`);
  const metricsNode = nodes.find((n) => n.type === "metrics");
  assert.ok(metricsNode && (metricsNode.items?.length ?? 0) <= 4, "metrics must stay within schema cap of 4");
  const pieNode = nodes.find((n) => n.type === "piechart");
  assert.ok(pieNode && (pieNode.slices?.length ?? 0) >= 2, "expected verified industry/sector piechart");
  assert.ok(nodes.some((n) => n.type === "table"), "expected verified industry breakdown table");
});

test("retirement is inferred for age and job-transition follow-ups to an established retirement goal", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { client, gateway } = f;
  const chat = await client.conversation();
  const messages = ["i want to know about retierment", "am old", "i am going to loose my job", "i will be 62", "last day of job is next week"];
  for (const message of messages) {
    const { turn, trace } = await client.ask(chat.id, message);
    if (message === "i am going to loose my job") {
      assert.equal(turn.experience?.question, leavingWorkQuestion);
      assert.equal(trace.tsScopeId, null);
      continue;
    }
    assert.equal(turn.experience?.outcome, "ready");
    assert.equal(trace.intentId, "retirement_learning");
    assert.equal(trace.selectedContextId, "learning");
  }
  assert.deepEqual(gateway.calls.at(-2)?.envelope.recent?.map(({ request }) => request), messages.slice(0, -1));
  const change = await client.ask(chat.id, "Show my synthetic demo balance summary.");
  assert.equal(change.trace.intentId, "show_balance");
  assert.equal(change.trace.selectedContextId, "balance");
});

test("admission rejects invalid routing proposals, tampered input, duplicate payload changes, and foreign principals", async (t) => {
  const f = await fixture(({ envelope }) => envelope.inputType === "PznContextRoutingInput" ? {
    json: {
      schemaVersion: "1.1", catalogSnapshotId: envelope.catalogSnapshotId, catalogVersion: envelope.catalog?.catalogVersion,
      status: "no_match", intentId: "explain_balance", clarificationQuestion: null, replyText: null, summary: "Invalid test route.",
    },
  } : undefined);
  t.after(() => f.close());
  const { client } = f;
  const conv = await client.conversation();
  const path = "/api/conversations/" + conv.id + "/turns";
  const tampered = await client.response(path, { message: "Explain balances.", clientRequestId: randomUUID(), mid: "FORGED", context: "portsum" });
  assert.equal(tampered.status, 400);
  assert.equal((await client.response(path, { message: "Explain balances.", clientRequestId: randomUUID() }, { Origin: "https://outside.invalid" })).status, 403);
  const requestId = randomUUID();
  const accepted = await client.submit(conv.id, "Explain balances.", requestId);
  assert.equal((await client.submit(conv.id, "Explain balances.", requestId)).turnId, accepted.turnId);
  assert.equal((await client.response(path, { message: "Different message.", clientRequestId: requestId })).status, 409);
  const result = await client.wait(accepted);
  assert.equal(result.turn.failureCode, "route_rejected");
  assert.equal(result.trace.tsScopeId, null);
  assert.equal(result.trace.failures[0].code, "ROUTE_STATUS_SHAPE_INVALID");
  assert.equal(f.gateway.calls.length, 2);
  const foreign = await client.response("/api/turns/" + accepted.turnId, undefined, { Cookie: "" });
  assert.equal(foreign.status, 404);
});

test("cancelling an active router releases no late answer and permits a new turn", async (t) => {
  let routingStarted!: () => void;
  const started = new Promise<void>((resolve) => { routingStarted = resolve; });
  const f = await fixture(({ envelope }) => {
    if (envelope.request === "Stop this balance request.") { routingStarted(); return { delayMs: 4000 }; }
  });
  t.after(() => f.close());
  const conv = await f.client.conversation();
  const accepted = await f.client.submit(conv.id, "Stop this balance request.");
  await started;
  const cancel = await f.client.request<TurnView>("/api/turns/" + accepted.turnId + "/cancel", {});
  assert.equal(cancel.status, "cancelled");
  const result = await f.client.wait(accepted);
  assert.equal(result.turn.status, "cancelled");
  assert.equal(result.trace.tsScopeId, null);
  assert.doesNotMatch(result.events, /experience\.ready/);
  const fresh = await f.client.ask(conv.id, "Explain demo balances.");
  assert.equal(fresh.turn.status, "completed");
});

test("composer repair cannot publish drafts, old candidates, or text from a failed gateway", async (t) => {
  let oldCandidate: string | undefined;
  const f = await fixture(({ envelope }) => {
    if (envelope.inputType !== "PznExperienceCompositionInput") return;
    if (envelope.request === "Explain balances.") oldCandidate = envelope.eligible!.candidates[0].candidateId;
    if (envelope.request === "Explain balances again.") return { json: {
      schemaVersion: "1.0", decisionId: envelope.eligible!.decisionId, status: "ready", intent: envelope.intent,
      introKey: "explanation", clarificationQuestion: null, replyText: null,
      blocks: [{ blockId: "old", component: "PznContentCard", candidateIds: [oldCandidate], variant: "expanded" }], followUpIds: [],
    } };
    if (envelope.request === "A balance draft test.") return { draft: "DO NOT EXPOSE THIS UNVERIFIED DRAFT" };
    if (envelope.request === "Explain balance during the gateway outage.") return { status: 503 };
  });
  t.after(() => f.close());
  const conv = await f.client.conversation();
  const first = await f.client.ask(conv.id, "Explain balances.");
  assert.equal(first.turn.status, "completed");
  const second = await f.client.ask(conv.id, "Explain balances again.");
  assert.equal(second.turn.failureCode, "verification_failed");
  assert.ok(second.trace.failures.some(({ code }) => code === "CANDIDATE_NOT_ELIGIBLE"));
  assert.doesNotMatch(second.events, /experience\.ready/);
  const invalid = await f.client.ask(conv.id, "A balance draft test.");
  assert.equal(invalid.turn.failureCode, "verification_failed");
  assert.doesNotMatch(invalid.events, /DRAFT|experience\.ready/);
  const unavailable = await f.client.ask(conv.id, "Explain balance during the gateway outage.");
  assert.equal(unavailable.turn.failureCode, "gateway_unavailable");
  assert.doesNotMatch(unavailable.events, /experience\.ready/);
});

test("missing gateway has a controlled failure with no fixture or public model fallback", async (t) => {
  const f = await fixture(undefined, { noGateway: true });
  t.after(() => f.close());
  const conv = await f.client.conversation();
  assert.equal((await f.client.ask(conv.id, "Explain balances.")).turn.failureCode, "gateway_unavailable");
  assert.equal(f.gateway.calls.length, 0);
});

test("restart finalizes a completed unpublished composer run without repeating either decision", async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const conv = await f.client.conversation();
  const completed = await f.client.ask(conv.id, "Compare available and current balance.");
  const id = completed.turn.id;
  const client = await f.restart((dir) => {
    const db = new DatabaseSync(join(dir, "app.sqlite"));
    try {
      const row = db.prepare("SELECT record FROM turns WHERE id = ?").get(id) as { record: string };
      const record = JSON.parse(row.record);
      record.public.status = "working";
      record.public.progress = "verifying";
      delete record.public.experience;
      delete record.trace.markers.terminal;
      delete record.trace.markers.compiled;
      db.exec("BEGIN IMMEDIATE");
      db.prepare("DELETE FROM experiences WHERE turn_id = ?").run(id);
      db.prepare("DELETE FROM public_events WHERE turn_id = ? AND type = 'experience.ready'").run(id);
      db.prepare("UPDATE turns SET status = 'working', record = ? WHERE id = ?").run(JSON.stringify(record), id);
      db.exec("COMMIT");
    } finally { db.close(); }
  });
  const recovered = await client.wait({ turnId: id, eventsUrl: "/api/turns/" + id + "/events" });
  assert.equal(recovered.turn.status, "completed");
  assert.equal(recovered.turn.experience?.blocks[0]?.component, "PznComparison");
  assert.equal(recovered.trace.composerRunId, completed.trace.composerRunId);
  assert.equal(recovered.trace.routerRunId, completed.trace.routerRunId);
  assert.equal(f.gateway.calls.length, 2);
  assert.equal(recovered.events.match(/event: experience\.ready/g)?.length, 1);
  assert.equal((await client.request<TurnView>("/api/turns/" + id + "/cancel", {})).status, "completed");
});

test("stop after route commitment prevents treatment dispatch and composer admission", async (t) => {
  const { Store } = await import("../apps/server/store");
  const { Runtime } = await import("../apps/server/runtime");
  const { ExperienceService } = await import("../apps/server/service");
  const dir = await mkdtemp(join(tmpdir(), "pzn-stage-boundary-"));
  const gateway = await startFixtureGateway();
  const store = new Store(join(dir, "app.sqlite"));
  const runtime = await Runtime.open(store, join(dir, "sfield.sqlite"), gateway.settings, Date.now);
  const service = new ExperienceService(store, runtime, "semantic_rerank", Date.now, true);
  t.after(async () => {
    await service.close();
    await gateway.close();
    await rm(dir, { recursive: true, force: true });
  });

  let selectionReached!: () => void;
  let continueSelection!: () => void;
  const reached = new Promise<void>((resolve) => { selectionReached = resolve; });
  const gate = new Promise<void>((resolve) => { continueSelection = resolve; });
  const registry = runtime.registry.bind(runtime);
  runtime.registry = async (turn, boundary, budget, signal, use) => {
    if (boundary === "tsScopeId") {
      selectionReached();
      await gate;
    }
    return registry(turn, boundary, budget, signal, use);
  };

  const conversation = service.createConversation(store.session().id, "demo-learner", "normal");
  const admitted = service.submit(conversation, "Explain demo balances.", randomUUID());
  await reached;
  try {
    const stopped = store.ownTurn(admitted.turnId, conversation.principalId);
    assert.equal(stopped.route?.contextId, "balance");
    assert.equal(stopped.tsScopeId, undefined);
    assert.equal(service.cancel(stopped).status, "cancelled");
  } finally { continueSelection(); }
  await new Promise<void>((resolve) => setImmediate(resolve));
  const state = store.ownTurn(admitted.turnId, conversation.principalId);
  assert.equal(state.tsScopeId, undefined);
  assert.equal(state.attempts.compose, undefined);
  assert.equal(gateway.calls.length, 1);
});

test("custom gateway headers and body fields reach every request, including tool calls", async (t) => {
  const key = "pzn-header-only-test-key";
  const context = { client: "pzn-lab", tier: "demo" };
  const fields = { metadata: { purpose: "pzn-lab" }, region: "demo-east" };
  const f = await fixture(undefined, {
    gatewayEnv: {
      LLM_API_KEY: "",
      LLM_GATEWAY_HEADERS_JSON: JSON.stringify({ "X-Api-Key": key, "X-Gateway-Context": context }),
      LLM_GATEWAY_BODY_JSON: JSON.stringify(fields),
    },
    authorize: (headers) => headers["x-api-key"] === key && headers.authorization === undefined,
  });
  t.after(() => f.close());
  const conversation = await f.client.conversation();
  const result = await f.client.ask(conversation.id, "Show my synthetic demo balance summary.");
  assert.equal(result.turn.status, "completed", JSON.stringify(result.trace));
  assert.equal(result.trace.metricReadSucceeded, true);
  assert.equal(f.gateway.calls.length, 3);
  for (const call of f.gateway.calls) {
    assert.equal(call.headers["x-gateway-context"], JSON.stringify(context));
    assert.equal(call.headers["content-type"], "application/json");
    assert.equal(call.body.stream, true);
    assert.equal(call.body.response_format.type, "json_schema");
    assert.ok(Reflect.get(call.body, "max_tokens") > 0);
    assert.deepEqual(Object.fromEntries(Object.keys(fields).map((key) => [key, Reflect.get(call.body, key)])), fields);
  }
  assert.ok(!result.events.includes(key));
  const payloads = await f.client.request<TurnPayloads>("/api/debug/payloads/" + result.turn.id);
  const body = payloads.router?.attempts[0].exchange?.request.data;
  assert.deepEqual(body, { ...f.gateway.calls[0].body, metadata: "[REDACTED]", region: "[REDACTED]" });
  assert.deepEqual(payloads.handoffs?.flowRouting?.request.data, { ...f.gateway.flowCalls[0].request, metadata: "[REDACTED]", region: "[REDACTED]" });
  assert.doesNotMatch(JSON.stringify(payloads), /pzn-header-only-test-key|demo-east|x-gateway-context/i);
});

test("direct OpenAI and office gateway use their own credentials and request settings", () => {
  const env = {
    OPENAI_API_KEY: "openai-example-key",
    OPENAI_MODEL: "gpt-4.1-mini",
    OPENAI_MAX_OUTPUT_TOKENS: "2048",
    LLM_BASE_URL: "https://office.example.invalid/api",
    LLM_MODEL: "office-model",
    LLM_API_KEY: "office-example-key",
    LLM_GATEWAY_HEADERS_JSON: '{"X-Office-Context":{"project":"demo"}}',
    LLM_GATEWAY_BODY_JSON: '{"region":"office"}',
  };
  const direct = gatewayFromEnv(env, "openai");
  assert.deepEqual(direct, {
    profile: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini", apiKey: "openai-example-key",
    contextWindow: 16384, maxOutputTokens: 2048,
  });
  const office = gatewayFromEnv(env);
  assert.ok(office && office.profile !== "copilot_acp");
  assert.equal(office?.baseUrl, env.LLM_BASE_URL);
  assert.equal(office?.apiKey, env.LLM_API_KEY);
  assert.equal(office?.model, env.LLM_MODEL);
  assert.deepEqual(office?.headers, { "x-office-context": '{"project":"demo"}' });
  assert.deepEqual(office?.bodyFields, { region: "office" });
  assert.throws(() => gatewayFromEnv({ ...env, OPENAI_API_KEY: "" }, "openai"), /Set OPENAI_API_KEY/);
  assert.equal(gatewayFromEnv({ OPENAI_API_KEY: env.OPENAI_API_KEY })?.profile, "copilot_acp");
});

test("the direct profile uses OpenAI completion parameters and a separate browser session", async (t) => {
  const f = await fixture(undefined, { openAiProfile: true });
  t.after(() => f.close());
  const { client, gateway } = f;
  assert.match(client.cookie, /^pzn_openai_session=/);
  const boot = await client.request<{ openAiModel: string }>("/api/bootstrap");
  assert.equal(boot.openAiModel, gateway.settings.model);
  const conversation = await client.conversation();
  const result = await client.ask(conversation.id, "Compare available and current balance.");
  assert.equal(result.turn.experience?.blocks[0]?.component, "PznComparison");
  assert.equal(gateway.calls.length, 2);
  for (const { body } of gateway.calls) {
    assert.ok(Reflect.get(body, "max_completion_tokens") > 0);
    assert.equal(Reflect.has(body, "max_tokens"), false);
  }
  assert.doesNotMatch(JSON.stringify(gateway.calls[1].body.response_format), /"uniqueItems"/);
});

test("gateway configuration rejects ambiguous auth and attempts to replace adapter fields", () => {
  const env = {
    LLM_BASE_URL: "https://gateway.example.com/v1",
    LLM_MODEL: "pzn-demo-model",
    LLM_API_KEY: "gateway-test-bearer-token",
  };
  assert.throws(() => gatewayFromEnv({ ...env, LLM_GATEWAY_HEADERS_JSON: "[]" }), /must be a JSON object/);
  assert.throws(() => gatewayFromEnv({
    ...env, LLM_GATEWAY_HEADERS_JSON: JSON.stringify({ Authorization: "Basic example" }),
  }), /Set Authorization/);
  assert.throws(() => gatewayFromEnv({
    ...env, LLM_GATEWAY_HEADERS_JSON: JSON.stringify({ "X-Client": "a\r\nX-Extra: b" }),
  }), /invalid or duplicate header/);
  assert.throws(() => gatewayFromEnv({
    ...env, LLM_GATEWAY_BODY_JSON: JSON.stringify({ tools: [] }),
  }), /cannot set fields controlled/);
});

test("gateway error reflection redacts credentials from a JSON-valued header", async (t) => {
  const reflected = "pzn-json-token-never-persist";
  const f = await fixture(
    () => ({ status: 401, errorMessage: "Unknown credential " + reflected }),
    { gatewayEnv: { LLM_GATEWAY_HEADERS_JSON: JSON.stringify({ "X-Gateway-Context": { token: reflected } }) } },
  );
  t.after(() => f.close());
  const conversation = await f.client.conversation();
  const result = await f.client.ask(conversation.id, "Explain demo balances.");
  assert.equal(result.turn.failureCode, "gateway_unavailable");
  assert.ok(!result.events.includes(reflected));
  const payloads = await f.client.request<TurnPayloads>("/api/debug/payloads/" + result.turn.id);
  const failed = payloads.router?.attempts[0];
  assert.equal(failed?.status, "failed");
  assert.match(JSON.stringify(failed?.exchange?.response?.data), /\[REDACTED\]/);
  assert.ok(!JSON.stringify(payloads).includes(reflected));
  assert.equal(payloads.treatment, null);
  assert.equal(payloads.composer, null);
  const database = new DatabaseSync(join(f.dataDir, "sfield.sqlite"), { readOnly: true });
  try {
    const attempts = database.prepare("SELECT body FROM model_attempts WHERE run_id = ?").all(result.trace.routerRunId!);
    assert.ok(attempts.length);
    const stored = JSON.stringify(attempts);
    assert.ok(stored.includes("[REDACTED]"));
    assert.ok(!stored.includes(reflected));
  } finally {
    database.close();
  }
});
