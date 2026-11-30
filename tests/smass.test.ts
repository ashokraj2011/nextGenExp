import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { LOCAL_DEV_PRINCIPAL, SField } from "@sfield/core";
import {
  createSmassRegistry,
  createTurnSnapshotCache,
  defineStoreBackedModel,
  defineToolBackedModel,
  evaluateSmassComputedExpression,
  SmassSnapshotValidationError,
  type SmassModelSummary,
} from "../packages/smass";
import { dynamicCanvasSchema } from "../packages/contracts/dynamic-canvas";
import { testClient } from "./client";
import { startTestPreview } from "./preview";

test("smass architecture boundary: packages/smass has zero UI, sphoton, contract, or server imports", () => {
  const smassDir = join(process.cwd(), "packages/smass");
  for (const file of readdirSync(smassDir).filter((name) => name.endsWith(".ts"))) {
    const imports = readFileSync(join(smassDir, file), "utf8")
      .split("\n")
      .filter((line) => /^\s*(?:import|export)\b/.test(line))
      .join("\n");
    assert.equal(
      /\.\.\/sphoton|\.\.\/contracts\/|\.\.\/experience\/|apps\/server|apps\/web/.test(imports),
      false,
      `Unexpected UI/host import in packages/smass/${file}`,
    );
  }
});

test("smass compiles store-backed models into live closed-schema @sfield/core tools and validates tool-backed models", async () => {
  const tickets = new Map<string, { id: string; title: string; priority: string; slaMinutes: number }>([
    ["TKT-101", { id: "TKT-101", title: "Checkout timeout", priority: "P1", slaMinutes: 15 }],
  ]);

  const TicketModel = defineStoreBackedModel({
    id: "support.ticket",
    version: "1.0.0",
    domain: "support",
    label: "Support Ticket",
    primaryKey: "id",
    fields: {
      id: { type: "string", label: "Ticket ID", required: true },
      title: { type: "string", label: "Ticket title", required: true },
      priority: { type: "string", label: "Priority", required: true },
      slaMinutes: { type: "integer", label: "SLA remaining (min)", format: "number", required: true },
    },
    source: {
      read(inputs) {
        const key = typeof inputs.id === "string" ? inputs.id : "TKT-101";
        return tickets.get(key) ?? null;
      },
    },
    actions: [
      {
        id: "escalate-preview",
        toolRef: "support.ticket.escalate.preview@1.0.0",
        label: "Preview escalation",
        effect: "read",
        inputs: { id: { type: "string", required: true }, tier: { type: "string", required: true } },
        outputs: { id: { type: "string", required: true }, nextTier: { type: "string", required: true } },
        fixedInputFields: { tier: "string" },
        handler(inputs) {
          return { id: String(inputs.id), nextTier: `Escalated to ${String(inputs.tier)}` };
        },
      },
    ],
  });

  const ToolBackedSummary = defineToolBackedModel({
    id: "support.ticket_view",
    version: "1.0.0",
    domain: "support",
    label: "Ticket Summary",
    sources: {
      ticket: { toolRef: "support.ticket.read@1.0.0" },
    },
    fields: {
      title: { from: "ticket.title", label: "Subject" },
      missingPath: { from: "ticket.nonExistentField", label: "Broken" },
    },
  });

  const registry = createSmassRegistry([TicketModel, ToolBackedSummary]);
  const generatedTools = registry.toSfieldTools("support");
  assert.equal(generatedTools.length, 2);

  // Execute the smass-generated tools inside a real headless SField runtime
  const sf = await SField.create({
    config: { version: 1, models: {}, agents: {} },
    preset: "memory",
    tools: generatedTools,
  });
  try {
    const scope = await sf.executions.open({ principal: LOCAL_DEV_PRINCIPAL, preset: "read_only", purpose: "smass-test" });
    try {
      const readRes = await scope.registry.execute("support.ticket.read@1.0.0", { id: "TKT-101" });
      assert.equal(readRes.status, "succeeded");
      assert.deepEqual(readRes.output, { id: "TKT-101", title: "Checkout timeout", priority: "P1", slaMinutes: 15 });

      // Closed schema rejects undeclared input properties automatically
      await assert.rejects(
        () => scope.registry.execute("support.ticket.read@1.0.0", { id: "TKT-101", injected: true }),
        (err: { code?: string; message?: string }) => err.code === "INVALID_INPUT" && /injected/.test(err.message ?? ""),
      );

      // Generated action tool executes through sfield cleanly
      const actionRes = await scope.registry.execute("support.ticket.escalate.preview@1.0.0", { id: "TKT-101", tier: "L3" });
      assert.equal(actionRes.status, "succeeded");
      assert.deepEqual(actionRes.output, { id: "TKT-101", nextTier: "Escalated to L3" });
    } finally {
      await scope.close();
    }
  } finally {
    await sf.close();
  }

  // Tool-backed model validation catches broken field paths against generated schemas
  const descriptors = new Map(registry.describeGeneratedTools("support").map((d) => [d.ref, d]));
  const issues = registry.validateAgainstTools(descriptors);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].field, "missingPath");

  // Data model graph compiles Mermaid ER + Draft 2020-12 JSON Schema and validates relations/lifecycles
  const brokenRegistry = createSmassRegistry([
    defineStoreBackedModel({
      id: "broken.entity",
      version: "1.0.0",
      domain: "broken",
      label: "Broken Entity",
      primaryKey: "id",
      fields: {
        id: { type: "string", label: "ID", primaryKey: true, required: true },
        parentId: { type: "string", label: "Parent", foreignKey: { modelId: "missing.parent", field: "id" } },
        total: { type: "integer", label: "Total", computed: { expression: "a + b", dependsOn: ["missingField"] } },
      },
      relations: [
        { name: "belongs_to", targetModelId: "missing.parent", cardinality: "many_to_one", localField: "parentId", foreignField: "id" },
      ],
      lifecycle: {
        stateField: "missingState",
        states: ["open", "closed"],
        transitions: [{ from: "open", to: "invalid_state", actionId: "unknown_action" }],
      },
      source: { read: (): Record<string, unknown> | null => null },
    }),
  ]);
  const graphIssues = brokenRegistry.validateAgainstTools(new Map());
  assert.ok(graphIssues.some((i) => /unknown target model "missing\.parent"/.test(i.message)));
  assert.ok(graphIssues.some((i) => /Foreign key on "parentId"/.test(i.message)));
  assert.ok(graphIssues.some((i) => /undeclared field "missingField"/.test(i.message)));
  assert.ok(graphIssues.some((i) => /Lifecycle stateField "missingState"/.test(i.message)));
  assert.ok(graphIssues.some((i) => /unknown action "unknown_action"/.test(i.message)));
});

test("CEP /api/admin/domain-models exposes tool-backed Wealth models, store-backed IT Ops & Sales models, and live schema evolution", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  interface DomainWorkbenchResponse {
    domainId: string;
    models: SmassModelSummary[];
    dataModel: {
      domain: string;
      entities: SmassModelSummary[];
      relations: Array<{ sourceModelId: string; targetModelId: string; name: string; cardinality: string; localField: string; foreignField: string }>;
      mermaidEr: string;
      jsonSchema: { $schema: string; $id: string; $defs: Record<string, Record<string, unknown>> };
    };
    tools: {
      toolRef: string;
      role: "read" | "action";
      contractFingerprint: string;
      outputFields: { path: string; type: string; exposed: boolean; label: string }[];
    }[];
    catalog: {
      catalogFingerprint: string;
      fields: { toolRef: string; outputPath: string; label: string }[];
    };
  }

  const wealth = await client.request<DomainWorkbenchResponse>("/api/admin/domain-models?domain=wealth");
  assert.equal(wealth.domainId, "wealth");
  const goalModel = wealth.models.find((m) => m.id === "wealth.home_goal");
  assert.ok(goalModel);
  assert.equal(goalModel.mode, "tool_backed");
  assert.equal(goalModel.primaryKey, "goalId");
  assert.ok(goalModel.toolRefs.includes("goal.progress.read@1.0.0"));
  assert.ok(goalModel.toolRefs.includes("goal.savings.preview@1.0.0"));
  assert.ok(goalModel.fields.some((f) => f.outputPath === "targetCents" && f.type === "integer"));
  assert.ok(goalModel.fields.some((f) => f.key === "history" && f.items?.month?.type === "string" && f.items?.savedCents?.type === "integer"));

  // Canonical dataModel graph represents entities, PK/FK relations, Mermaid ER, and Draft 2020-12 JSON Schema
  assert.ok(wealth.dataModel.entities.some((e) => e.id === "wealth.customer" && e.primaryKey === "customerId"));
  assert.ok(wealth.dataModel.relations.some((r) => r.sourceModelId === "wealth.customer" && r.targetModelId === "wealth.home_goal" && r.cardinality === "one_to_many"));
  assert.match(wealth.dataModel.mermaidEr, /erDiagram/);
  assert.match(wealth.dataModel.mermaidEr, /WEALTH_CUSTOMER \|\|--o\{ WEALTH_HOME_GOAL/);
  assert.equal(wealth.dataModel.jsonSchema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.ok(wealth.dataModel.jsonSchema.$defs["wealth.home_goal"]);

  // Tool workbench exposes closed output schema fields including unexposed ones
  const goalTool = wealth.tools.find((tool) => tool.toolRef === "goal.progress.read@1.0.0");
  assert.ok(goalTool);
  const currencyBefore = goalTool.outputFields.find((f) => f.path === "currency");
  assert.ok(currencyBefore);
  assert.equal(currencyBefore.exposed, false);

  // Evolving an unexposed schema field immediately updates tools, smass dataModel (JSON Schema + ER), and sphoton catalog
  await client.request("/api/admin/ui-binding-catalog?domain=wealth", {
    toolRef: "goal.progress.read@1.0.0",
    outputPath: "currency",
    label: "Goal currency",
    exposed: true,
  });
  const wealthAfter = await client.request<DomainWorkbenchResponse>("/api/admin/domain-models?domain=wealth");
  const goalToolAfter = wealthAfter.tools.find((tool) => tool.toolRef === "goal.progress.read@1.0.0");
  assert.equal(goalToolAfter?.outputFields.find((f) => f.path === "currency")?.exposed, true);
  const goalModelAfter = wealthAfter.models.find((m) => m.id === "wealth.home_goal");
  assert.ok(goalModelAfter?.fields.some((f) => f.outputPath === "currency" && f.exposed && f.label === "Goal currency"));
  assert.ok(wealthAfter.catalog.fields.some((f) => f.toolRef === "goal.progress.read@1.0.0" && f.outputPath === "currency"));
  assert.match(wealthAfter.dataModel.mermaidEr, /string currency/);

  const ops = await client.request<DomainWorkbenchResponse>("/api/admin/domain-models?domain=it_ops");
  assert.equal(ops.domainId, "it_ops");
  const incidentModel = ops.models.find((m) => m.id === "ops.incident");
  assert.ok(incidentModel);
  assert.equal(incidentModel.mode, "store_backed");
  assert.ok(incidentModel.lifecycle && incidentModel.lifecycle.stateField === "rollbackStatus");
  assert.ok(ops.dataModel.relations.some((r) => r.sourceModelId === "ops.service" && r.targetModelId === "ops.incident" && r.cardinality === "one_to_many"));
  assert.ok(incidentModel.toolRefs.includes("ops.incident.read@1.0.0"));
  assert.ok(incidentModel.toolRefs.includes("ops.incident.rollback.preview@1.0.0"));
  assert.ok(ops.tools.some((tool) => tool.toolRef === "ops.incident.read@1.0.0" && tool.outputFields.length > 0));

  const sales = await client.request<DomainWorkbenchResponse>("/api/admin/domain-models?domain=sales_revops");
  assert.equal(sales.domainId, "sales_revops");
  const dealModel = sales.models.find((m) => m.id === "sales.deal");
  assert.ok(dealModel && dealModel.mode === "store_backed");
  assert.ok(dealModel.fields.some((f) => f.key === "netArrCents" && f.computed?.expression.includes("discountPct")));
  assert.ok(dealModel.lifecycle && dealModel.lifecycle.stateField === "discountStatus");
  assert.ok(sales.dataModel.relations.some((r) => r.sourceModelId === "sales.account" && r.targetModelId === "sales.deal" && r.cardinality === "one_to_many"));
  assert.ok(sales.tools.some((tool) => tool.toolRef === "sales.deal.read@1.0.0" && tool.outputFields.length > 0));
});

test("smass Virtual Data Model runtime: projection pushdown, computed fields, 1x turn cache, PII redaction, and minVersions guard", async () => {
  const customer360 = defineToolBackedModel({
    id: "wealth.customer_360",
    version: "1.0.0",
    domain: "wealth",
    label: "Customer 360 (Virtual)",
    primaryKey: "mid",
    sources: {
      account: { toolRef: "account.summary.read@1.0.0" },
      portfolio: { toolRef: "portfolio.summary.read@1.0.0" },
      retirement: { toolRef: "retirement.plan.read@1.0.0" },
    },
    fields: {
      mid: { type: "string", principalKey: "mid", primaryKey: true, label: "Member ID", required: true },
      email: { type: "string", from: "account.email", label: "Email", classification: "pii", required: true },
      fundingStatus: {
        type: "string",
        from: "account.fundingStatus",
        label: "Funding status",
        enumValues: ["unfunded", "pending", "funded"],
        required: true,
      },
      portfolioCashCents: { type: "integer", from: "portfolio.cashCents", label: "Portfolio cash", required: true },
      reserveTargetCents: { type: "integer", from: "portfolio.reserveTargetCents", label: "Reserve target", required: true },
      excessCashCents: {
        type: "integer",
        label: "Excess investable cash",
        computed: {
          expression: "max(0, portfolioCashCents - reserveTargetCents)",
          dependsOn: ["portfolioCashCents", "reserveTargetCents"],
        },
      },
      matchGapCents: { type: "integer", from: "retirement.matchGapCents", label: "401(k) match gap" },
    },
  });

  const salesDeal = defineStoreBackedModel({
    id: "sales.deal_vdm",
    version: "1.0.0",
    domain: "sales_revops",
    label: "Sales Deal",
    primaryKey: "dealId",
    fields: {
      dealId: { type: "string", label: "Deal ID", primaryKey: true, required: true },
      stage: { type: "string", label: "Stage", enumValues: ["discovery", "proposal", "closed_won"], required: true },
      arrCents: { type: "integer", label: "Gross ARR", required: true },
      discountPct: { type: "number", label: "Discount %", required: true },
      netArrCents: {
        type: "integer",
        label: "Net ARR",
        computed: {
          expression: "arrCents * (1 - discountPct / 100)",
          dependsOn: ["arrCents", "discountPct"],
        },
      },
    },
    source: {
      read(inputs) {
        if (inputs.badEnum) {
          return { dealId: "DEAL-9", stage: "bogus_stage", arrCents: 10000, discountPct: 10, version: 1 };
        }
        return { dealId: "DEAL-1", stage: "proposal", arrCents: 25_000_000, discountPct: 15, dealVersion: 3 };
      },
    },
  });

  const registry = createSmassRegistry([customer360, salesDeal]);
  const ctx = { tenantId: "t1", domainId: "wealth", principalId: "DEMO-MID-1003", customerId: "DEMO-MID-1003" };

  let accountVersion = 41;
  let fundingStatus = "unfunded";
  const toolCalls: string[] = [];

  const executeTool = async (toolRef: string): Promise<Record<string, unknown>> => {
    toolCalls.push(toolRef);
    if (toolRef === "account.summary.read@1.0.0") {
      return { email: "marcus@example.com", fundingStatus, accountVersion };
    }
    if (toolRef === "portfolio.summary.read@1.0.0") {
      return { cashCents: 1_250_000, reserveTargetCents: 250_000, balanceVersion: "bal_17" };
    }
    if (toolRef === "retirement.plan.read@1.0.0") {
      return { matchGapCents: 360_000, retirementVersion: 5 };
    }
    throw new Error(`Unexpected tool ${toolRef}`);
  };

  // 1. Projection pushdown: requesting fundingStatus + excessCashCents skips retirement source completely
  const projected = await registry.materializeSnapshot({
    modelId: "wealth.customer_360",
    ctx,
    requestedFields: ["fundingStatus", "excessCashCents"],
    executeTool,
  });
  assert.equal(projected.status, "ok");
  assert.deepEqual(projected.sourcesQueried, ["account", "portfolio"]);
  assert.deepEqual(projected.sourcesSkipped, ["retirement"]);
  assert.equal(projected.sourceCalls, 2);
  assert.equal(projected.data.fundingStatus, "unfunded");
  assert.equal(projected.data.excessCashCents, 1_000_000);
  assert.equal(projected.dataVersions.accountVersion, 41);
  assert.equal(projected.dataVersions.balanceVersion, "bal_17");
  assert.equal(toolCalls.includes("retirement.plan.read@1.0.0"), false);

  // 2. 1x turn-scoped snapshot cache: CCRE + Treatment Resolver + PII-scrubbed LLM share 1 physical fetch
  toolCalls.length = 0;
  const turnCache = createTurnSnapshotCache();
  const ccreSnap = await registry.materializeSnapshot({
    modelId: "wealth.customer_360",
    ctx,
    cache: turnCache,
    executeTool,
  });
  assert.equal(ccreSnap.status, "ok");
  assert.equal(ccreSnap.sourceCalls, 3);
  assert.equal(ccreSnap.cacheHit, false);

  const resolverSnap = await registry.materializeSnapshot({
    modelId: "wealth.customer_360",
    ctx,
    requestedFields: ["mid", "fundingStatus", "excessCashCents"],
    cache: turnCache,
    executeTool,
  });
  assert.equal(resolverSnap.status, "ok");
  assert.equal(resolverSnap.cacheHit, true);
  assert.equal(resolverSnap.sourceCalls, 0);
  assert.equal(resolverSnap.snapshotId, ccreSnap.snapshotId);
  assert.equal(toolCalls.length, 3); // Zero additional physical calls

  const llmSnap = await registry.materializeSnapshot({
    modelId: "wealth.customer_360",
    ctx,
    redactClassifications: ["pii"],
    cache: turnCache,
    executeTool,
  });
  assert.equal(llmSnap.status, "ok");
  assert.equal(llmSnap.cacheHit, true);
  assert.equal(llmSnap.sourceCalls, 0);
  assert.equal("email" in llmSnap.data, false);
  assert.deepEqual(llmSnap.redactedFields, ["email"]);

  // 3. minVersions freshness guard: stale backend returns stale_version_retry; updated backend refreshes live
  const stale = await registry.materializeSnapshot({
    modelId: "wealth.customer_360",
    ctx,
    requestedFields: ["fundingStatus"],
    minVersions: { accountVersion: 42 },
    cache: turnCache,
    executeTool,
  });
  assert.equal(stale.status, "stale_version_retry");
  assert.equal(stale.observedVersions.accountVersion, 41);
  assert.equal(stale.requiredVersions.accountVersion, 42);

  accountVersion = 42;
  fundingStatus = "funded";
  const fresh = await registry.materializeSnapshot({
    modelId: "wealth.customer_360",
    ctx,
    requestedFields: ["fundingStatus"],
    minVersions: { accountVersion: 42 },
    cache: turnCache,
    executeTool,
  });
  assert.equal(fresh.status, "ok");
  assert.equal(fresh.cacheHit, false);
  assert.equal(fresh.data.fundingStatus, "funded");
  assert.equal(fresh.dataVersions.accountVersion, 42);

  // 4. Store-backed VDM computed expression & strict enum runtime validation
  const dealSnap = await registry.materializeSnapshot({
    modelId: "sales.deal_vdm",
    ctx: { tenantId: "t1", domainId: "sales_revops", principalId: "rep_1" },
  });
  assert.equal(dealSnap.status, "ok");
  assert.equal(dealSnap.data.netArrCents, 21_250_000);
  assert.equal(dealSnap.dataVersions.dealVersion, 3);

  await assert.rejects(
    () =>
      registry.materializeSnapshot({
        modelId: "sales.deal_vdm",
        ctx: { tenantId: "t1", domainId: "sales_revops", principalId: "rep_1" },
        inputs: { badEnum: true },
      }),
    (err: unknown) => err instanceof SmassSnapshotValidationError && err.issues.some((i) => i.field === "stage"),
  );

  // Direct expression evaluator sanity check (zero eval, rejects unsupported chars)
  assert.equal(evaluateSmassComputedExpression("a + b * (2 - 1)", { a: 10, b: 5 }), 15);
  assert.throws(() => evaluateSmassComputedExpression("process.exit(1)", {}), /Unsupported function/);
});

test("CEP /api/admin/domain-models supports creating, testing live 1x snapshots, and deleting custom virtual models from tool JSON Schemas", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // Create a federated virtual model spanning two Wealth read tools + a computed field
  const created = await client.request<{
    customModelIds: string[];
    models: SmassModelSummary[];
    dataModel: {
      mermaidEr: string;
      jsonSchema: { $defs: Record<string, Record<string, unknown>> };
    };
  }>("/api/admin/domain-models?domain=wealth", {
    id: "wealth.advisor_brief",
    version: "1.0.0",
    label: "Advisor Brief",
    description: "Federated cash view composed via drag-and-drop from tool JSON Schemas.",
    principalKey: "mid",
    primaryKey: "mid",
    fields: [
      {
        kind: "mapped",
        key: "targetCents",
        label: "Down payment target",
        toolRef: "goal.progress.read@1.0.0",
        outputPath: "targetCents",
        format: "currency_cents",
        classification: "confidential",
        required: true,
        exposed: true,
      },
      {
        kind: "mapped",
        key: "cashCents",
        label: "Portfolio cash",
        toolRef: "portfolio.snapshot.read@1.0.0",
        outputPath: "cashCents",
        format: "currency_cents",
        classification: "confidential",
        required: true,
        exposed: true,
      },
      {
        kind: "computed",
        key: "remainingGapCents",
        label: "Remaining goal gap",
        expression: "max(0, targetCents - cashCents)",
        dependsOn: ["targetCents", "cashCents"],
        type: "integer",
        format: "currency_cents",
        classification: "confidential",
        exposed: true,
      },
    ],
  });

  assert.ok(created.customModelIds.includes("wealth.advisor_brief"));
  assert.ok(created.models.some((m) => m.id === "wealth.advisor_brief" && m.mode === "tool_backed"));
  assert.ok(created.dataModel.jsonSchema.$defs["wealth.advisor_brief"]);
  assert.match(created.dataModel.mermaidEr, /WEALTH_ADVISOR_BRIEF/);

  // Test live 1x virtual snapshot materialization across both real Wealth tools
  const snapRes = await client.request<{
    snapshot: {
      status: string;
      snapshotId: string;
      sourceCalls: number;
      sourcesQueried: string[];
      sourcesSkipped: string[];
      data: Record<string, unknown>;
    };
  }>("/api/admin/domain-models-test?domain=wealth", {
    modelId: "wealth.advisor_brief",
    customerId: "demo-learner",
  });
  assert.equal(snapRes.snapshot.status, "ok");
  assert.equal(snapRes.snapshot.sourceCalls, 2);
  assert.equal(snapRes.snapshot.sourcesQueried.length, 2);
  const target = Number(snapRes.snapshot.data.targetCents);
  const cash = Number(snapRes.snapshot.data.cashCents);
  assert.ok(target > 0 && cash > 0);
  assert.equal(snapRes.snapshot.data.remainingGapCents, Math.max(0, target - cash));

  // Projection pushdown: requesting only targetCents skips portfolio.snapshot.read@1.0.0
  const projectedRes = await client.request<{
    snapshot: {
      status: string;
      sourceCalls: number;
      sourcesQueried: string[];
      sourcesSkipped: string[];
      data: Record<string, unknown>;
    };
  }>("/api/admin/domain-models-test?domain=wealth", {
    modelId: "wealth.advisor_brief",
    customerId: "demo-learner",
    requestedFields: ["targetCents"],
  });
  assert.equal(projectedRes.snapshot.status, "ok");
  assert.equal(projectedRes.snapshot.sourceCalls, 1);
  assert.equal(projectedRes.snapshot.sourcesSkipped.length, 1);

  // Invalid tool schema path is rejected at save time
  await assert.rejects(
    () =>
      client.request("/api/admin/domain-models?domain=wealth", {
        id: "wealth.broken_vdm",
        label: "Broken",
        fields: [
          {
            kind: "mapped",
            key: "bogus",
            label: "Bogus",
            toolRef: "goal.progress.read@1.0.0",
            outputPath: "doesNotExist",
          },
        ],
      }),
    /doesNotExist|400|invalid/i,
  );

  // Delete custom virtual model cleanly
  const afterDelete = await client.request<{ customModelIds: string[]; models: SmassModelSummary[] }>(
    "/api/admin/domain-models-delete?domain=wealth",
    { modelId: "wealth.advisor_brief" },
  );
  assert.equal(afterDelete.customModelIds.includes("wealth.advisor_brief"), false);
  assert.equal(afterDelete.models.some((m) => m.id === "wealth.advisor_brief"), false);
});

test("smass VDM supports array & multi-column aggregates, derived columns over aggregates, and renaming virtual models", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // Create a virtual model with:
  // - renamed mapped columns (goalTargetCents <- targetCents, savingsHistory <- history, portfolioCashCents <- cashCents, equityHoldingsCents <- equityCents)
  // - array aggregates: count(savingsHistory), last(savingsHistory.savedCents), avg(savingsHistory.savedCents)
  // - multi-column aggregate: sum(portfolioCashCents, equityHoldingsCents)
  // - derived column referencing an aggregate: remainingGoalGapCents = max(0, goalTargetCents - latestSavedCents)
  const created = await client.request<{
    customModelIds: string[];
    dataModel: { mermaidEr: string; jsonSchema: { $defs: Record<string, Record<string, unknown>> } };
  }>("/api/admin/domain-models?domain=wealth", {
    id: "wealth.goal_analytics_v1",
    label: "Goal Analytics v1",
    principalKey: "mid",
    primaryKey: "mid",
    fields: [
      { kind: "mapped", key: "goalTargetCents", label: "Home Goal Target", toolRef: "goal.progress.read@1.0.0", outputPath: "targetCents", format: "currency_cents", required: true, exposed: true },
      { kind: "mapped", key: "savingsHistory", label: "Monthly History", toolRef: "goal.progress.read@1.0.0", outputPath: "history", format: "series", required: true, exposed: false },
      { kind: "mapped", key: "portfolioCashCents", label: "Cash", toolRef: "portfolio.snapshot.read@1.0.0", outputPath: "cashCents", format: "currency_cents", required: true, exposed: true },
      { kind: "mapped", key: "equityHoldingsCents", label: "Equities", toolRef: "portfolio.snapshot.read@1.0.0", outputPath: "equityCents", format: "currency_cents", required: true, exposed: true },
      { kind: "aggregate", key: "monthsTracked", label: "Months Tracked", op: "count", sourceField: "savingsHistory", type: "integer", exposed: true },
      { kind: "aggregate", key: "latestSavedCents", label: "Latest Saved", op: "last", sourceField: "savingsHistory", itemField: "savedCents", type: "integer", format: "currency_cents", exposed: true },
      { kind: "aggregate", key: "avgSavedCents", label: "Average Saved", op: "avg", sourceField: "savingsHistory", itemField: "savedCents", type: "integer", format: "currency_cents", exposed: true },
      { kind: "aggregate", key: "cashPlusEquityCents", label: "Cash + Equities", op: "sum", sourceFields: ["portfolioCashCents", "equityHoldingsCents"], type: "integer", format: "currency_cents", exposed: true },
      { kind: "computed", key: "remainingGoalGapCents", label: "Remaining Goal Gap", expression: "max(0, goalTargetCents - latestSavedCents)", dependsOn: ["goalTargetCents", "latestSavedCents"], type: "integer", format: "currency_cents", exposed: true },
    ],
  });

  assert.ok(created.customModelIds.includes("wealth.goal_analytics_v1"));
  assert.match(created.dataModel.mermaidEr, /agg: last\(savingsHistory\.savedCents\)/);
  assert.match(created.dataModel.mermaidEr, /agg: sum\(portfolioCashCents, equityHoldingsCents\)/);

  // Live 1x snapshot verifies array aggregates, multi-column aggregate, and derived column over aggregate
  const snap = await client.request<{
    snapshot: { status: string; sourceCalls: number; sourcesSkipped: string[]; data: Record<string, unknown> };
  }>("/api/admin/domain-models-test?domain=wealth", {
    modelId: "wealth.goal_analytics_v1",
    customerId: "demo-learner",
  });
  assert.equal(snap.snapshot.status, "ok");
  assert.equal(snap.snapshot.sourceCalls, 2);
  assert.ok(Number(snap.snapshot.data.monthsTracked) >= 3);
  const target = Number(snap.snapshot.data.goalTargetCents);
  const latestSaved = Number(snap.snapshot.data.latestSavedCents);
  const avgSaved = Number(snap.snapshot.data.avgSavedCents);
  const cash = Number(snap.snapshot.data.portfolioCashCents);
  const equities = Number(snap.snapshot.data.equityHoldingsCents);
  assert.ok(latestSaved > 0 && avgSaved > 0);
  assert.equal(snap.snapshot.data.cashPlusEquityCents, cash + equities);
  assert.equal(snap.snapshot.data.remainingGoalGapCents, Math.max(0, target - latestSaved));

  // Projection pushdown on an aggregate column skips the unused portfolio tool!
  const aggOnly = await client.request<{
    snapshot: { status: string; sourceCalls: number; sourcesSkipped: string[]; data: Record<string, unknown> };
  }>("/api/admin/domain-models-test?domain=wealth", {
    modelId: "wealth.goal_analytics_v1",
    customerId: "demo-learner",
    requestedFields: ["latestSavedCents"],
  });
  assert.equal(aggOnly.snapshot.status, "ok");
  assert.equal(aggOnly.snapshot.sourceCalls, 1);
  assert.equal(aggOnly.snapshot.sourcesSkipped.length, 1);
  assert.equal(aggOnly.snapshot.data.latestSavedCents, latestSaved);

  // Rename model ID cleanly via previousId (old ID unregistered, no duplicate)
  const renamed = await client.request<{ customModelIds: string[]; models: SmassModelSummary[] }>(
    "/api/admin/domain-models?domain=wealth",
    {
      id: "wealth.goal_analytics_renamed",
      previousId: "wealth.goal_analytics_v1",
      label: "Goal Analytics Renamed",
      principalKey: "mid",
      primaryKey: "mid",
      fields: [
        { kind: "mapped", key: "goalTargetCents", label: "Home Goal Target", toolRef: "goal.progress.read@1.0.0", outputPath: "targetCents", format: "currency_cents", required: true, exposed: true },
      ],
    },
  );
  assert.equal(renamed.customModelIds.includes("wealth.goal_analytics_v1"), false);
  assert.equal(renamed.customModelIds.includes("wealth.goal_analytics_renamed"), true);
  assert.equal(renamed.models.some((m) => m.id === "wealth.goal_analytics_v1"), false);
  assert.equal(renamed.models.some((m) => m.id === "wealth.goal_analytics_renamed"), true);

  await client.request("/api/admin/domain-models-delete?domain=wealth", { modelId: "wealth.goal_analytics_renamed" });
});

test("smass VDM handles hierarchical JSON via both Flatten (nested objects + array indexing) and Relational Normalization (1:N unnest rows)", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // 1. Option A: Flatten array-indexed paths (`values[0].displayValue`, `history[-1].*`) into flat scalar columns
  const flatModel = await client.request<{
    customModelIds: string[];
    catalog: { fields: Array<{ toolRef: string; outputPath: string; label: string }> };
  }>("/api/admin/domain-models?domain=wealth", {
    id: "wealth.flat_hierarchy",
    label: "Flattened Summary",
    principalKey: "mid",
    primaryKey: "mid",
    fields: [
      { kind: "mapped", key: "firstBalanceMetric", label: "First Balance Metric", toolRef: "demo.balance.read@1.0.0", outputPath: "values[0].metricKey", required: true, exposed: true },
      { kind: "mapped", key: "firstBalanceValue", label: "First Balance Value", toolRef: "demo.balance.read@1.0.0", outputPath: "values[0].displayValue", required: true, exposed: true },
      { kind: "mapped", key: "latestMonth", label: "Latest Month", toolRef: "goal.progress.read@1.0.0", outputPath: "history[-1].month", required: true, exposed: true },
      { kind: "mapped", key: "latestSavedCents", label: "Latest Saved", toolRef: "goal.progress.read@1.0.0", outputPath: "history[-1].savedCents", format: "currency_cents", required: true, exposed: true },
    ],
  });
  assert.ok(flatModel.customModelIds.includes("wealth.flat_hierarchy"));
  // Flattened array-indexed fields are immediately bindable in sphoton UI catalog
  assert.ok(flatModel.catalog.fields.some((f) => f.toolRef === "goal.progress.read@1.0.0" && f.outputPath === "history[-1].savedCents"));

  const flatSnap = await client.request<{
    snapshot: { status: string; data: Record<string, unknown> };
  }>("/api/admin/domain-models-test?domain=wealth", {
    modelId: "wealth.flat_hierarchy",
    customerId: "demo-learner",
  });
  assert.equal(flatSnap.snapshot.status, "ok");
  assert.ok(typeof flatSnap.snapshot.data.firstBalanceMetric === "string" && flatSnap.snapshot.data.firstBalanceMetric.length > 0);
  assert.ok(typeof flatSnap.snapshot.data.firstBalanceValue === "string" && flatSnap.snapshot.data.firstBalanceValue.length > 0);
  assert.ok(typeof flatSnap.snapshot.data.latestMonth === "string" && /\d{4}-\d{2}/.test(flatSnap.snapshot.data.latestMonth));
  assert.ok(Number(flatSnap.snapshot.data.latestSavedCents) > 0);

  // Also verify nested object flattening directly in smass VDM (`profile.address.city`, `profile.tier`)
  const nestedObjModel = defineToolBackedModel({
    id: "crm.customer_flat",
    version: "1.0.0",
    domain: "crm",
    label: "Flattened Customer",
    primaryKey: "mid",
    sources: { crm: { toolRef: "crm.profile.read@1.0.0" } },
    fields: {
      mid: { type: "string", principalKey: "mid", primaryKey: true, label: "MID", required: true },
      city: { type: "string", from: "crm.profile.address.city", label: "City", required: true },
      tier: { type: "string", from: "crm.profile.tier", label: "Tier", required: true },
    },
  });
  const nestedReg = createSmassRegistry([nestedObjModel]);
  const nestedSnap = await nestedReg.materializeSnapshot({
    modelId: "crm.customer_flat",
    ctx: { tenantId: "t1", domainId: "crm", principalId: "MID-1" },
    executeTool: async () => ({ profile: { tier: "Private", address: { city: "Seattle", zip: "98101" } }, version: 7 }),
  });
  assert.equal(nestedSnap.status, "ok");
  assert.equal(nestedSnap.data.city, "Seattle");
  assert.equal(nestedSnap.data.tier, "Private");

  // 2. Option B: Normalize nested 1:N array (`history[]`) into a relational child entity with PK, FK, ER relation & per-row derived column
  const childModel = await client.request<{
    customModelIds: string[];
    dataModel: { mermaidEr: string; jsonSchema: { $defs: Record<string, Record<string, unknown>> } };
  }>("/api/admin/domain-models?domain=wealth", {
    id: "wealth.goal_history_items",
    label: "Goal History Records",
    primaryKey: "rowIndex",
    principalKey: "mid",
    unnest: {
      toolRef: "goal.progress.read@1.0.0",
      path: "history",
      parentModelId: "wealth.home_goal",
      parentJoinField: "customerId",
      indexField: "rowIndex",
    },
    fields: [
      { kind: "mapped", key: "month", label: "Month", toolRef: "goal.progress.read@1.0.0", outputPath: "history[].month", format: "month", required: true, exposed: true },
      { kind: "mapped", key: "savedCents", label: "Saved (cents)", toolRef: "goal.progress.read@1.0.0", outputPath: "history[].savedCents", format: "currency_cents", required: true, exposed: true },
      { kind: "computed", key: "savedDollars", label: "Saved (USD)", expression: "savedCents / 100", dependsOn: ["savedCents"], type: "number", exposed: true },
    ],
    relations: [
      { name: "belongs_to_home_goal", targetModelId: "wealth.home_goal", cardinality: "many_to_one", localField: "mid", foreignField: "customerId" },
    ],
  });

  assert.ok(childModel.customModelIds.includes("wealth.goal_history_items"));
  assert.match(childModel.dataModel.mermaidEr, /WEALTH_GOAL_HISTORY_ITEMS \}o--\|\| WEALTH_HOME_GOAL : "belongs_to_home_goal"/);
  assert.ok(childModel.dataModel.jsonSchema.$defs["wealth.goal_history_items"]?.["x-smass-unnest"]);

  const relSnap = await client.request<{
    snapshot: { status: string; rowCount?: number; rows?: Array<Record<string, unknown>> };
  }>("/api/admin/domain-models-test?domain=wealth", {
    modelId: "wealth.goal_history_items",
    customerId: "demo-learner",
  });
  assert.equal(relSnap.snapshot.status, "ok");
  assert.ok((relSnap.snapshot.rowCount ?? 0) >= 3);
  assert.ok(Array.isArray(relSnap.snapshot.rows) && relSnap.snapshot.rows.length === relSnap.snapshot.rowCount);
  const firstRow = relSnap.snapshot.rows[0]!;
  assert.equal(firstRow.rowIndex, 0);
  assert.equal(firstRow.mid, "demo-learner");
  assert.equal(firstRow.savedDollars, Number(firstRow.savedCents) / 100);

  await client.request("/api/admin/domain-models-delete?domain=wealth", { modelId: "wealth.flat_hierarchy" });
  await client.request("/api/admin/domain-models-delete?domain=wealth", { modelId: "wealth.goal_history_items" });

  // 3. Persist and remove a custom ER relationship between any two entities (manual or auto-detected on ER Canvas)
  const linked = await client.request<{
    customRelations: Array<{ sourceModelId: string; targetModelId: string; name: string }>;
    dataModel: { mermaidEr: string; relations: Array<{ sourceModelId: string; targetModelId: string; name: string }> };
  }>("/api/admin/domain-models-relation?domain=wealth", {
    sourceModelId: "wealth.portfolio",
    targetModelId: "wealth.home_goal",
    name: "funds_goal",
    cardinality: "one_to_many",
    localField: "customerId",
    foreignField: "customerId",
  });
  assert.ok(linked.customRelations.some((r) => r.name === "funds_goal"));
  assert.ok(linked.dataModel.relations.some((r) => r.sourceModelId === "wealth.portfolio" && r.targetModelId === "wealth.home_goal" && r.name === "funds_goal"));
  assert.match(linked.dataModel.mermaidEr, /WEALTH_PORTFOLIO \|\|--o\{ WEALTH_HOME_GOAL : "funds_goal"/);

  const unlinked = await client.request<{
    customRelations: Array<{ name: string }>;
  }>("/api/admin/domain-models-relation-delete?domain=wealth", {
    sourceModelId: "wealth.portfolio",
    targetModelId: "wealth.home_goal",
    name: "funds_goal",
  });
  assert.equal(unlinked.customRelations.some((r) => r.name === "funds_goal"), false);
});

test("smass rich derived expressions (IF, COALESCE, CONCAT, UPPER/LOWER/LEN, ternary), WHERE aggregates, and cross-entity rollups", async () => {
  // 1. Rich expression evaluator (zero eval)
  assert.equal(
    evaluateSmassComputedExpression('IF(cashCents >= 1000000, "high_cash", "standard")', { cashCents: 1_500_000 }),
    "high_cash",
  );
  assert.equal(
    evaluateSmassComputedExpression('IF(cashCents >= 1000000, "high_cash", "standard")', { cashCents: 250_000 }),
    "standard",
  );
  assert.equal(evaluateSmassComputedExpression("COALESCE(nickname, firstName, 'Guest')", { nickname: null, firstName: "Alice" }), "Alice");
  assert.equal(evaluateSmassComputedExpression("COALESCE(missingVal, 42)", {}), 42);
  assert.equal(evaluateSmassComputedExpression('CONCAT(UPPER(tier), " - ", LOWER(status))', { tier: "private", status: "ACTIVE" }), "PRIVATE - active");
  assert.equal(evaluateSmassComputedExpression('LEN(tier)', { tier: "private" }), 7);
  assert.equal(evaluateSmassComputedExpression("a > 10 && b != 0 ? a + b : 0", { a: 20, b: 5 }), 25);
  assert.equal(evaluateSmassComputedExpression("!(a > 10) || b == 5", { a: 20, b: 5 }), true);
  assert.throws(() => evaluateSmassComputedExpression("eval('1+1')", {}), /Unsupported function/);

  // 2. Cross-entity rollup + WHERE filter sharing a single 1x turn cache
  const childOrders = defineToolBackedModel({
    id: "crm.order_items",
    version: "1.0.0",
    domain: "crm",
    label: "Order Items",
    primaryKey: "rowIndex",
    unnest: { slot: "orders", path: "items", indexField: "rowIndex" },
    sources: { orders: { toolRef: "crm.orders.read@1.0.0" } },
    fields: {
      rowIndex: { type: "integer", label: "Row #", primaryKey: true },
      status: { type: "string", from: "orders.items[].status", label: "Status" },
      amountCents: { type: "integer", from: "orders.items[].amountCents", label: "Amount" },
    },
  });

  const parentSummary = defineToolBackedModel({
    id: "crm.customer_rollup",
    version: "1.0.0",
    domain: "crm",
    label: "Customer Rollup",
    primaryKey: "mid",
    exposeAsTool: true,
    sources: { orders: { toolRef: "crm.orders.read@1.0.0" } },
    fields: {
      mid: { type: "string", principalKey: "mid", primaryKey: true, label: "MID" },
      items: { type: "array", from: "orders.items", label: "Items", exposed: false },
      paidItemsCount: {
        type: "integer",
        label: "Paid Items (WHERE)",
        aggregate: { op: "count", sourceField: "items", where: { field: "status", op: "==", value: "paid" } },
      },
      paidRollupTotalCents: {
        type: "integer",
        label: "Paid Rollup Total",
        aggregate: {
          op: "sum",
          targetModelId: "crm.order_items",
          itemField: "amountCents",
          where: { field: "status", op: "==", value: "paid" },
        },
      },
      tierLabel: {
        type: "string",
        label: "Customer Tier",
        computed: {
          expression: 'IF(paidRollupTotalCents >= 50000, "VIP", "STANDARD")',
          dependsOn: ["paidRollupTotalCents"],
        },
      },
    },
  });

  const reg = createSmassRegistry([childOrders, parentSummary]);
  let toolExecCount = 0;
  const cache = createTurnSnapshotCache();
  const snap = await reg.materializeSnapshot({
    modelId: "crm.customer_rollup",
    ctx: { tenantId: "t1", domainId: "crm", principalId: "C-1" },
    cache,
    executeTool: async () => {
      toolExecCount += 1;
      return {
        items: [
          { status: "paid", amountCents: 30_000 },
          { status: "pending", amountCents: 99_000 },
          { status: "paid", amountCents: 25_000 },
        ],
        ordersVersion: 2,
      };
    },
  });

  assert.equal(snap.status, "ok");
  assert.equal(snap.data.paidItemsCount, 2);
  assert.equal(snap.data.paidRollupTotalCents, 55_000);
  assert.equal(snap.data.tierLabel, "VIP");
  // Both parent and child entity used the same underlying tool; cache guarantees only 2 or fewer executions (1 for parent, 1 for child model)
  assert.ok(toolExecCount <= 2);
});

test("smass published virtual models compile into live sfield read tools, respect Draft/Published governance, and report lineage & drift", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // Create a published virtual model with IF() derived column + WHERE-filtered aggregate
  const created = await client.request<{
    customModelIds: string[];
    models: SmassModelSummary[];
    virtualTools: Array<{ toolRef: string; outputFields: Array<{ path: string; type: string }> }>;
    driftIssues: Array<{ modelId: string; message: string }>;
    lineage: Record<string, { uiLayouts: string[]; widgets: string[]; ccreRules: string[]; childModels: string[] }>;
    catalog: { fields: Array<{ toolRef: string; outputPath: string; label: string }> };
  }>("/api/admin/domain-models?domain=wealth", {
    id: "wealth.executive_tier",
    version: "1.0.0",
    status: "published",
    label: "Executive Tier View",
    principalKey: "mid",
    primaryKey: "mid",
    fields: [
      { kind: "mapped", key: "cashCents", label: "Cash", toolRef: "portfolio.snapshot.read@1.0.0", outputPath: "cashCents", format: "currency_cents", required: true, exposed: true },
      { kind: "mapped", key: "history", label: "History", toolRef: "goal.progress.read@1.0.0", outputPath: "history", format: "series", required: true, exposed: false },
      {
        kind: "aggregate",
        key: "strongMonths",
        label: "Strong Savings Months",
        op: "count",
        sourceField: "history",
        where: { field: "savedCents", op: ">=", value: 1_000_000 },
        type: "integer",
        exposed: true,
      },
      {
        kind: "computed",
        key: "cashTier",
        label: "Cash Tier",
        expression: 'IF(cashCents >= 1000000, "high_cash", "standard")',
        dependsOn: ["cashCents"],
        type: "string",
        exposed: true,
      },
    ],
  });

  const expectedToolRef = "smass.wealth.executive_tier.read@1.0.0";
  const modelSummary = created.models.find((m) => m.id === "wealth.executive_tier");
  assert.ok(modelSummary);
  assert.equal(modelSummary.status, "published");
  assert.equal(modelSummary.virtualReadToolRef, expectedToolRef);

  // Compiled live sfield virtual read tool is listed & its derived/aggregate columns are bindable in sphoton catalog!
  assert.ok(created.virtualTools.some((vt) => vt.toolRef === expectedToolRef));
  assert.ok(created.catalog.fields.some((f) => f.toolRef === expectedToolRef && f.outputPath === "cashTier"));
  assert.ok(created.catalog.fields.some((f) => f.toolRef === expectedToolRef && f.outputPath === "strongMonths"));
  assert.ok(Array.isArray(created.driftIssues));
  assert.ok(created.lineage["wealth.executive_tier"]);

  // Test live 1x snapshot across two Wealth personas
  const aliceSnap = await client.request<{ snapshot: { status: string; data: Record<string, unknown> } }>(
    "/api/admin/domain-models-test?domain=wealth",
    { modelId: "wealth.executive_tier", customerId: "demo-learner" },
  );
  assert.equal(aliceSnap.snapshot.status, "ok");
  assert.ok(aliceSnap.snapshot.data.cashTier === "high_cash" || aliceSnap.snapshot.data.cashTier === "standard");
  assert.equal(typeof aliceSnap.snapshot.data.strongMonths, "number");

  // Toggle status to Draft -> hides virtual tool & fields from sphoton catalog while remaining testable in Studio
  const drafted = await client.request<{
    models: SmassModelSummary[];
    virtualTools: Array<{ toolRef: string }>;
    catalog: { fields: Array<{ toolRef: string; outputPath: string }> };
  }>("/api/admin/domain-models-status?domain=wealth", {
    modelId: "wealth.executive_tier",
    status: "draft",
  });
  assert.equal(drafted.models.find((m) => m.id === "wealth.executive_tier")?.status, "draft");
  assert.equal(drafted.virtualTools.some((vt) => vt.toolRef === expectedToolRef), false);
  assert.equal(drafted.catalog.fields.some((f) => f.toolRef === expectedToolRef), false);

  // Draft model is still testable in Studio!
  const draftSnap = await client.request<{ snapshot: { status: string } }>(
    "/api/admin/domain-models-test?domain=wealth",
    { modelId: "wealth.executive_tier", customerId: "demo-learner" },
  );
  assert.equal(draftSnap.snapshot.status, "ok");

  // Re-publish -> restores live virtual tool & sphoton bindings
  const republished = await client.request<{
    virtualTools: Array<{ toolRef: string }>;
    catalog: { fields: Array<{ toolRef: string; outputPath: string }> };
  }>("/api/admin/domain-models-status?domain=wealth", {
    modelId: "wealth.executive_tier",
    status: "published",
  });
  assert.equal(republished.virtualTools.some((vt) => vt.toolRef === expectedToolRef), true);
  assert.equal(republished.catalog.fields.some((f) => f.toolRef === expectedToolRef && f.outputPath === "cashTier"), true);

  // Clean up
  await client.request("/api/admin/domain-models-delete?domain=wealth", { modelId: "wealth.executive_tier" });
});

test("full cross-layer cohesion: 0 Wealth drift, MCP/A2A live virtual tools, dynamic smass CCRE glossary & evaluation, and sphoton preview/chat binding", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // 1. Wealth canonical models start with ZERO schema drift (wealth.portfolio.totalCents is computed cleanly)
  const initial = await client.request<{
    driftIssues: Array<{ modelId: string; message: string }>;
  }>("/api/admin/domain-models?domain=wealth");
  assert.deepEqual(initial.driftIssues, []);

  // 2. Publish a custom virtual model with an IF() derived column + WHERE-filtered aggregate
  await client.request("/api/admin/domain-models?domain=wealth", {
    id: "wealth.cohesion_vdm",
    version: "1.0.0",
    status: "published",
    label: "Cohesion VDM",
    principalKey: "mid",
    primaryKey: "mid",
    fields: [
      { kind: "mapped", key: "cashCents", label: "Cash", toolRef: "portfolio.snapshot.read@1.0.0", outputPath: "cashCents", format: "currency_cents", required: true, exposed: true },
      { kind: "mapped", key: "history", label: "History", toolRef: "goal.progress.read@1.0.0", outputPath: "history", format: "series", required: true, exposed: false },
      { kind: "aggregate", key: "strongMonths", label: "Strong Months", op: "count", sourceField: "history", where: { field: "savedCents", op: ">=", value: 1_000_000 }, type: "integer", exposed: true },
      { kind: "computed", key: "cashTier", label: "Cash Tier", expression: 'IF(cashCents >= 1000000, "high_cash", "standard")', dependsOn: ["cashCents"], type: "string", exposed: true },
    ],
  });

  const vdmToolRef = "smass.wealth.cohesion_vdm.read@1.0.0";

  // 3. Seam 3: CEP MCP Server (/api/mcp) exposes & executes smass.<id>.read@1.0.0 + cep://smass/models resource, and A2A Agent Card advertises it
  const mcpList = await client.request<{
    result: { tools: Array<{ name: string }> };
  }>("/api/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
  assert.ok(mcpList.result.tools.some((tool) => tool.name === vdmToolRef));

  const mcpCall = await client.request<{
    result: { structuredContent: Record<string, unknown>; isError?: boolean };
  }>("/api/mcp", {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name: vdmToolRef, arguments: { customerId: "demo-learner" } },
  });
  assert.equal(Boolean(mcpCall.result.isError), false);
  assert.equal(mcpCall.result.structuredContent.cashTier, "high_cash");
  assert.equal(typeof mcpCall.result.structuredContent.strongMonths, "number");

  const mcpRes = await client.request<{
    result: { contents: Array<{ uri: string; text: string }> };
  }>("/api/mcp", {
    jsonrpc: "2.0",
    id: 3,
    method: "resources/read",
    params: { uri: "cep://smass/models" },
  });
  assert.match(mcpRes.result.contents[0]!.text, /wealth\.cohesion_vdm/);

  const agentCard = await client.request<{ skills: Array<{ id: string }> }>("/.well-known/agent.json");
  assert.ok(agentCard.skills.some((s) => s.id === vdmToolRef));

  // 4. Seam 4: CCRE / PZN Rule Glossary projects smass_cohesion_vdm attributes & evaluates them live!
  const toolSetup = await client.request<{
    defaultScenarioId: string;
    glossary: { version: string; namespaces: Array<{ id: string; attributes: Array<{ id: string; valueType: string }> }> };
  }>("/api/admin/tools?domain=wealth");
  const smassNs = toolSetup.glossary.namespaces.find((ns) => ns.id === "smass_cohesion_vdm");
  assert.ok(smassNs, "Expected smass_cohesion_vdm namespace in CCRE rule glossary");
  assert.ok(smassNs.attributes.some((a) => a.id === "cash_tier" && a.valueType === "string"));
  assert.ok(smassNs.attributes.some((a) => a.id === "strong_months" && a.valueType === "integer"));

  // Evaluate CCRE rule on smass_cohesion_vdm.cash_tier == "high_cash" across Alice (high cash) vs Marcus (zero cash)
  const smassRule = {
    scenarioId: toolSetup.defaultScenarioId,
    contextId: "balance",
    name: "High cash via smass VDM",
    contentId: "balance_education",
    condition: {
      kind: "attribute",
      glossaryVersion: toolSetup.glossary.version,
      namespaceId: "smass_cohesion_vdm",
      attributeId: "cash_tier",
      operator: "eq",
      value: "high_cash",
    },
  };
  const alicePreview = await client.request<{
    status: string;
    contentIds: string[];
    ccre?: { results: Array<{ name: string; outcome: string }> };
  }>("/api/admin/treatment-preview", {
    scenarioId: toolSetup.defaultScenarioId,
    contextId: "balance",
    personaId: "demo-learner",
    ordinal: 1,
    enabled: true,
    output: null,
    ccreRules: [smassRule],
  });
  assert.equal(alicePreview.status, "ranked");
  assert.equal(alicePreview.ccre?.results.find((r) => r.name === "High cash via smass VDM")?.outcome, "matched");

  const marcusPreview = await client.request<{
    status: string;
    contentIds: string[];
    ccre?: { results: Array<{ name: string; outcome: string }> };
  }>("/api/admin/treatment-preview", {
    scenarioId: toolSetup.defaultScenarioId,
    contextId: "balance",
    personaId: "demo-new-account",
    ordinal: 1,
    enabled: true,
    output: null,
    ccreRules: [smassRule],
  });
  assert.equal(marcusPreview.ccre?.results.find((r) => r.name === "High cash via smass VDM")?.outcome, "excluded");

  // 5. Seam 2: sphoton UI layout bound to smass.wealth.cohesion_vdm.read@1.0.0 previews live with derived value
  const preview = await client.request<{
    blocks: Array<{ component: string; props: Record<string, unknown> }>;
  }>("/api/admin/ui-layout-preview?domain=wealth", {
    personaId: "demo-learner",
    design: {
      name: "Cohesion VDM Card",
      description: "Live widget bound to smass virtual read tool",
      layout: "stack",
      targets: [{ kind: "intent", id: "show_balance" }],
      slots: [
        {
          kind: "widget",
          id: "vdm-tier-widget",
          title: "Cash Tier Status",
          badge: "smass VDM",
          body: "Derived via smass virtual data model",
          accentTop: true,
          metrics: [{ id: "m1", label: "Cash", binding: "portfolio.cash", staticValue: "", subtext: "live", tone: "default" }],
          toolBinding: {
            component: "PznBoundWidget",
            sources: {
              vdm: { toolRef: vdmToolRef, read: "alwaysInvoke" },
            },
            bindings: [
              { field: "cashTier", from: "vdm.data.cashTier", format: "text", label: "Cash Tier" },
              { field: "strongMonths", from: "vdm.data.strongMonths", format: "number", label: "Strong Months" },
            ],
          },
        },
      ],
    },
  });
  const boundBlock = preview.blocks.find((b) => b.component === "PznBoundWidget");
  assert.ok(boundBlock, "Expected PznBoundWidget block compiled from smass virtual read tool");
  const serializedBlock = JSON.stringify(boundBlock.props);
  assert.match(serializedBlock, /high_cash/);

  // Clean up
  await client.request("/api/admin/domain-models-delete?domain=wealth", { modelId: "wealth.cohesion_vdm" });
});

test("unified system DB schema persists smass/sphoton/integrations/MCP configs with revision history, atomic rollback, tenant bundle export/import, and chat copilot", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // 1. Unified system_entities table already holds bootstrapped integrations, task contracts, and MCP exposure
  const initialSys = await client.request<{
    tenantId: string;
    totalEntities: number;
    totalRevisions: number;
    countsByKind: Record<string, number>;
    schema: { tables: Array<{ name: string }>; mermaidEr: string };
  }>("/api/admin/system-config");
  assert.ok(initialSys.totalEntities >= 5);
  assert.ok((initialSys.countsByKind.integration ?? 0) >= 2);
  assert.ok((initialSys.countsByKind.task_contract ?? 0) >= 3);
  assert.equal(initialSys.countsByKind.mcp_exposure, 1);
  assert.match(initialSys.schema.mermaidEr, /SYSTEM_ENTITIES \|\|--o\{ SYSTEM_ENTITY_REVISIONS/);

  // 2. Create a smass virtual model (rev #1), then toggle to Draft (rev #2), then Rollback to rev #1 via /api/admin/system-config-rollback
  await client.request("/api/admin/domain-models?domain=wealth", {
    id: "wealth.sys_db_model",
    version: "1.0.0",
    status: "published",
    label: "System DB Test Model",
    principalKey: "mid",
    primaryKey: "mid",
    fields: [
      { kind: "mapped", key: "cashCents", label: "Cash", toolRef: "portfolio.snapshot.read@1.0.0", outputPath: "cashCents", format: "currency_cents", required: true, exposed: true },
    ],
  });
  await client.request("/api/admin/domain-models-status?domain=wealth", {
    modelId: "wealth.sys_db_model",
    status: "draft",
  });

  const hist = await client.request<{ revisions: Array<{ revision: number; status: string }> }>(
    "/api/admin/system-config-history?domain=wealth&kind=smass_virtual_model&entityId=wealth.sys_db_model",
  );
  assert.equal(hist.revisions.length, 2);
  assert.equal(hist.revisions[0]!.revision, 2);
  assert.equal(hist.revisions[0]!.status, "draft");
  assert.equal(hist.revisions[1]!.revision, 1);
  assert.equal(hist.revisions[1]!.status, "published");

  // Roll back to revision #1 -> creates revision #3 with status "published" and hot-reloads smass!
  const rolled = await client.request<{ entity: { revision: number; status: string } }>(
    "/api/admin/system-config-rollback",
    { domainId: "wealth", kind: "smass_virtual_model", entityId: "wealth.sys_db_model", targetRevision: 1 },
  );
  assert.equal(rolled.entity.revision, 3);
  assert.equal(rolled.entity.status, "published");

  const afterRollback = await client.request<{ models: SmassModelSummary[] }>("/api/admin/domain-models?domain=wealth");
  assert.equal(afterRollback.models.find((m) => m.id === "wealth.sys_db_model")?.status, "published");

  // 3. Export signed tenant config bundle, delete the model, then Import bundle -> model is restored & hot-reloaded!
  const bundle = await client.request<{
    format: string;
    tenantId: string;
    bundleDigest: string;
    entities: Array<{ kind: string; entityId: string }>;
  }>("/api/admin/system-config-export");
  assert.equal(bundle.format, "cep.system.bundle@1.0.0");
  assert.ok(bundle.entities.some((e) => e.kind === "smass_virtual_model" && e.entityId === "wealth.sys_db_model"));

  // Tampered digest is rejected
  await client.request("/api/admin/system-config-import", { ...bundle, bundleDigest: "0".repeat(64) }, 400);

  await client.request("/api/admin/domain-models-delete?domain=wealth", { modelId: "wealth.sys_db_model" });
  const afterDel = await client.request<{ customModelIds: string[] }>("/api/admin/domain-models?domain=wealth");
  assert.equal(afterDel.customModelIds.includes("wealth.sys_db_model"), false);

  const imported = await client.request<{ importedCount: number }>("/api/admin/system-config-import", bundle);
  assert.ok(imported.importedCount >= 5);
  const afterImport = await client.request<{ customModelIds: string[] }>("/api/admin/domain-models?domain=wealth");
  assert.equal(afterImport.customModelIds.includes("wealth.sys_db_model"), true);

  // 4. Conversational System Config Copilot (/api/admin/system-copilot)
  const chatSchema = await client.request<{ cards: Array<{ kind: string }> }>("/api/admin/system-copilot", { message: "Show system DB schema" });
  assert.equal(chatSchema.cards[0]?.kind, "system_schema");

  const chatHealth = await client.request<{ cards: Array<{ kind: string; driftCount?: number }> }>("/api/admin/system-copilot", { message: "Show health & drift" });
  assert.equal(chatHealth.cards[0]?.kind, "system_health");
  assert.equal(chatHealth.cards[0]?.driftCount, 0);

  // Clean up
  await client.request("/api/admin/domain-models-delete?domain=wealth", { modelId: "wealth.sys_db_model" });
});

test("UX -> Data Model -> Tools lineage distinguishes SELECT vs UPDATE, feeds Dynamic UI LLM mutability context, and runs tool-driven Approval Loop", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // 1. Unified UX -> Data Model -> Tools lineage across all domains & integrations
  const lineage = await client.request<{
    approverResolverToolRef: string;
    summary: {
      totalModels: number;
      totalSelectTools: number;
      totalUpdateTools: number;
      readOnlyFields: number;
      updatableFields: number;
      approvalGatedTools: number;
    };
    entries: Array<{
      domainId: string;
      modelId: string;
      uxSurfaces: Array<{ name: string }>;
      fields: Array<{ key: string; access: "read_only" | "updatable"; updateToolRef?: string; requiresApproval: boolean }>;
      selectTools: Array<{ toolRef: string; operation: string }>;
      updateTools: Array<{ toolRef: string; operation: string; requiresApproval: boolean; approvalResolverToolRef?: string }>;
    }>;
    llmManifest: {
      approverResolverToolRef: string;
      promptBlock: string;
      entities: Array<{ modelId: string; readOnlyFields: unknown[]; updatableFields: unknown[] }>;
    };
  }>("/api/admin/capability-lineage");

  assert.equal(lineage.approverResolverToolRef, "approval.resolver.resolve@1.0.0");
  assert.ok(lineage.summary.totalModels >= 5);
  assert.ok(lineage.summary.totalSelectTools >= 5);
  assert.ok(lineage.summary.totalUpdateTools >= 5);
  assert.ok(lineage.summary.readOnlyFields > 0);
  assert.ok(lineage.summary.updatableFields > 0);
  assert.ok(lineage.summary.approvalGatedTools >= 4);

  const dealEntry = lineage.entries.find((e) => e.modelId === "sales.deal");
  assert.ok(dealEntry);
  assert.ok(dealEntry.selectTools.every((s) => s.operation === "select"));
  assert.ok(dealEntry.updateTools.some((u) => u.toolRef === "sales.deal.update@1.0.0" && u.operation === "update" && u.requiresApproval));
  assert.ok(dealEntry.fields.some((f) => f.key === "discountPct" && f.access === "updatable" && f.requiresApproval));
  assert.ok(dealEntry.fields.some((f) => f.access === "read_only"));

  // 2. Dynamic UI LLM capability context includes READ_ONLY vs UPDATABLE + approval.resolver.resolve@1.0.0
  assert.ok(lineage.llmManifest.promptBlock.includes("READ_ONLY Fields:"));
  assert.ok(lineage.llmManifest.promptBlock.includes("UPDATABLE Fields:"));
  assert.ok(lineage.llmManifest.promptBlock.includes("approval.resolver.resolve@1.0.0"));

  const generatedUi = await client.request<{
    design: { name: string };
    llmCapabilityContext?: { approverResolverToolRef: string; promptBlock: string };
  }>("/api/admin/ui-layout-generate?domain=wealth", {
    prompt: "Create a wealth portfolio and goal progress summary card with funding action",
  });
  assert.ok(generatedUi.design.name.length > 0);
  assert.equal(generatedUi.llmCapabilityContext?.approverResolverToolRef, "approval.resolver.resolve@1.0.0");
  assert.ok(generatedUi.llmCapabilityContext?.promptBlock.includes("UPDATABLE"));

  // 3. Approver Resolver Tool call with context + metadata (mockable)
  const lowRisk = await client.request<{
    resolverToolRef: string;
    requiresApproval: boolean;
    approver: { role: string };
  }>("/api/admin/approval-resolver-test", {
    domainId: "sales_revops",
    toolRef: "sales.deal.update@1.0.0",
    entityId: "sales.deal",
    recordId: "DEAL-904",
    action: "add_note",
    payload: { discountPct: 10, note: "Standard discount within AE limit" },
    metadata: { channel: "web_chat" },
  });
  assert.equal(lowRisk.resolverToolRef, "approval.resolver.resolve@1.0.0");
  assert.equal(lowRisk.requiresApproval, false);

  const highRisk = await client.request<{
    requiresApproval: boolean;
    riskLevel: string;
    approver: { name: string; role: string };
    policyRef: string;
  }>("/api/admin/approval-resolver-test", {
    domainId: "sales_revops",
    toolRef: "sales.deal.update@1.0.0",
    entityId: "sales.deal",
    recordId: "DEAL-904",
    action: "approve_discount",
    payload: { discountPct: 24, note: "Enterprise multi-year deal" },
    metadata: { channel: "dynamic_ui_chat", customerTier: "enterprise" },
  });
  assert.equal(highRisk.requiresApproval, true);
  assert.equal(highRisk.approver.name, "Priya Nair");
  assert.equal(highRisk.approver.role, "VP Deal Desk");

  const mockedOverride = await client.request<{
    requiresApproval: boolean;
    approver: { name: string; role: string };
  }>("/api/admin/approval-resolver-test", {
    domainId: "wealth",
    toolRef: "customer.profile.update@1.0.0",
    entityId: "wealth.balances",
    recordId: "cust_alice",
    action: "update",
    payload: { preferredChannel: "sms" },
    metadata: { mockApproverName: "Custom Regional Approver", mockApproverRole: "Branch Manager" },
  });
  assert.equal(mockedOverride.requiresApproval, true);
  assert.equal(mockedOverride.approver.name, "Custom Regional Approver");
  assert.equal(mockedOverride.approver.role, "Branch Manager");

  // 4. Full Approval Loop: direct execution for low-risk, pause -> approve & execute for high-risk, deny without mutation
  const directUpdate = await client.request<{
    status: string;
    executionResult?: { sfieldRunId: string; summary: string };
  }>("/api/admin/capability-update", {
    domainId: "sales_revops",
    toolRef: "sales.deal.update@1.0.0",
    entityId: "sales.deal",
    recordId: "DEAL-904",
    action: "add_note",
    payload: { discountPct: 8, note: "Auto-approved note" },
    metadata: { channel: "lineage_test" },
  });
  assert.equal(directUpdate.status, "executed");
  assert.ok(directUpdate.executionResult?.sfieldRunId.startsWith("run_upd_"));

  const gatedUpdate = await client.request<{
    status: string;
    resolverTrace: { approver: { name: string; role: string } };
    approval: { id: string; status: string; resolvedApprover?: { name: string } };
  }>(
    "/api/admin/capability-update",
    {
      domainId: "sales_revops",
      toolRef: "sales.deal.update@1.0.0",
      entityId: "sales.deal",
      recordId: "DEAL-904",
      action: "approve_discount",
      payload: { discountPct: 22, note: "Needs Deal Desk VP sign-off" },
      metadata: { channel: "dynamic_ui_chat", reason: "Strategic enterprise renewal" },
    },
    202,
  );
  assert.equal(gatedUpdate.status, "pending_approval");
  assert.equal(gatedUpdate.approval.status, "pending");
  assert.equal(gatedUpdate.approval.resolvedApprover?.name, "Priya Nair");

  const approved = await client.request<{
    ok: true;
    approval: { id: string; status: string; decidedBy?: string; executionResult?: { sfieldRunId: string; summary: string } };
  }>("/api/admin/capability-approval-decide", {
    approvalId: gatedUpdate.approval.id,
    decision: "approve",
    actor: "Priya Nair",
    comment: "Approved for 3-year term",
  });
  assert.equal(approved.ok, true);
  assert.equal(approved.approval.status, "executed");
  // Audit trail must record the actual authenticated operator who decided ("Author A"), not spoofed body actor / assigned reviewer
  assert.equal(approved.approval.decidedBy, "Author A");
  assert.ok(approved.approval.executionResult?.sfieldRunId.startsWith("run_upd_"));

  // Stage a second gated update (Wealth transfer) and Deny it
  const gatedWealth = await client.request<{
    status: string;
    approval: { id: string; resolvedApprover?: { name: string } };
  }>(
    "/api/admin/capability-update",
    {
      domainId: "wealth",
      toolRef: "funding.transfer.execute@1.0.0",
      entityId: "wealth.portfolio",
      recordId: "cust_alice",
      action: "funding_transfer",
      payload: { amountCents: 1_500_000, fundingMethod: "ach_checking" },
      metadata: { channel: "web_chat" },
    },
    202,
  );
  assert.equal(gatedWealth.approval.resolvedApprover?.name, "Elena Vance");

  const denied = await client.request<{ ok: true; approval: { status: string; executionResult?: unknown } }>(
    "/api/admin/capability-approval-decide",
    {
      approvalId: gatedWealth.approval.id,
      decision: "deny",
      actor: "Elena Vance",
      comment: "Requires source-of-funds verification first",
    },
  );
  assert.equal(denied.approval.status, "denied");
  assert.equal(denied.approval.executionResult, undefined);

  // 5. System Config Copilot chat surfaces both lineage and approval loop cards
  const chatLineage = await client.request<{ cards: Array<{ kind: string }> }>("/api/admin/system-copilot", {
    message: "Show UX to data model to tools lineage",
  });
  assert.equal(chatLineage.cards[0]?.kind, "capability_lineage");

  const chatApprovals = await client.request<{ cards: Array<{ kind: string }> }>("/api/admin/system-copilot", {
    message: "Show approval loop",
  });
  assert.equal(chatApprovals.cards[0]?.kind, "approval_loop");
});

test("end-to-end #1 + #3 + #4: compound System Config Copilot approval rules, Customer Chat governed inline edit, SLA escalation, HMAC-signed callback, and live SSE stream", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // #4: Compound multi-step System Config Copilot creates a custom approval_resolver rule AND exports a tenant bundle
  const compound = await client.request<{
    reply: string;
    cards: Array<{ kind: string; entities?: Array<{ kind: string; entityId: string }>; bundle?: { entities: Array<{ kind: string; entityId: string }> } }>;
  }>("/api/admin/system-copilot", {
    message: "Add an approval rule for funding.transfer.execute@1.0.0 above $5,000 routing to Maya Patel (Risk Lead) with 10m SLA escalating to Jordan Lee (CRO), then export tenant bundle",
  });
  assert.ok(compound.reply.includes("2-step"));
  assert.equal(compound.cards[0]?.kind, "system_catalog");
  assert.equal(compound.cards[1]?.kind, "system_bundle");
  assert.ok(compound.cards[1]?.bundle?.entities.some((e) => e.kind === "approval_resolver" && e.entityId === "funding.transfer.execute@1.0.0"));

  // #1: Customer Chat queries editable capabilities for wealth domain
  const caps = await client.request<{
    domainId: string;
    entries: Array<{ modelId: string; fields: Array<{ key: string; access: string }> }>;
  }>("/api/chat-capabilities?domain=wealth");
  assert.equal(caps.domainId, "wealth");
  const portfolioCap = caps.entries.find((e) => e.modelId === "wealth.portfolio");
  assert.ok(portfolioCap?.fields.some((f) => f.key === "cashCents" && f.access === "read_only"));
  assert.ok(portfolioCap?.fields.some((f) => f.key === "transferAmountCents" && f.access === "updatable"));
  assert.ok(portfolioCap?.fields.some((f) => f.key === "totalCents" && f.access === "read_only"));

  // #1 + #4: Customer submits inline edit for $6,000 (below old $10k built-in threshold, ABOVE new $5k custom rule!)
  const updateRes = await client.request<{
    status: string;
    resolverTrace: { approver: { name: string; role: string }; policyRef: string };
    approval: {
      id: string;
      status: string;
      resolvedApprover?: { name: string; role: string };
      outboundDeliveries?: Array<{ channel: string; status: string; signedApproveUrl: string; signedDenyUrl: string }>;
    };
  }>(
    "/api/chat-governed-update",
    {
      domainId: "wealth",
      toolRef: "funding.transfer.execute@1.0.0",
      entityId: "wealth.portfolio",
      recordId: "cust_alice",
      action: "funding_transfer",
      payload: { amountCents: 600_000, fundingMethod: "ach_checking" },
      metadata: { channel: "customer_chat_inline_edit" },
    },
    202,
  );
  assert.equal(updateRes.status, "pending_approval");
  assert.equal(updateRes.resolverTrace.approver.name, "Maya Patel");
  assert.equal(updateRes.resolverTrace.approver.role, "Risk Lead");
  assert.ok(updateRes.resolverTrace.policyRef.includes("system_entities:approval_resolver:funding.transfer.execute@1.0.0"));
  assert.ok((updateRes.approval.outboundDeliveries?.length ?? 0) >= 1);

  // Open live SSE stream for Customer Chat card!
  const sseAbort = new AbortController();
  const sseRes = await fetch(`${app.url}/api/chat-approvals-stream?approvalId=${encodeURIComponent(updateRes.approval.id)}`, {
    signal: sseAbort.signal,
  });
  assert.equal(sseRes.status, 200);
  const reader = sseRes.body!.getReader();
  const decoder = new TextDecoder();
  const events: Array<{ eventType: string; status: string; resolvedApprover?: { name: string }; decidedBy?: string }> = [];
  let sseBuffer = "";
  const readUntil = async (predicate: () => boolean, timeoutMs = 4000) => {
    const deadline = Date.now() + timeoutMs;
    while (!predicate() && Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = sseBuffer.indexOf("\n\n")) >= 0) {
        const chunk = sseBuffer.slice(0, idx);
        sseBuffer = sseBuffer.slice(idx + 2);
        const dataLine = chunk.split("\n").find((l) => l.startsWith("data: "));
        if (dataLine) events.push(JSON.parse(dataLine.slice(6)) as (typeof events)[number]);
      }
    }
  };

  // Receive initial pending SSE snapshot
  await readUntil(() => events.length >= 1);
  assert.equal(events[0]?.status, "pending");
  assert.equal(events[0]?.resolvedApprover?.name, "Maya Patel");

  // #3: Trigger SLA Escalation -> promotes Maya Patel -> Jordan Lee (CRO) & broadcasts live SSE event!
  const escalated = await client.request<{
    ok: true;
    escalation: { fromApprover: string; toApprover: string; toRole: string };
    deliveries: Array<{ signedApproveUrl: string }>;
  }>("/api/admin/capability-approval-escalate", {
    approvalId: updateRes.approval.id,
    reason: "10m SLA elapsed",
  });
  assert.equal(escalated.escalation.toApprover, "Jordan Lee");
  assert.equal(escalated.escalation.toRole, "CRO");
  await readUntil(() => events.some((e) => e.eventType === "escalated"));
  assert.equal(events.find((e) => e.eventType === "escalated")?.resolvedApprover?.name, "Jordan Lee");

  // #3: Tampered HMAC callback token is rejected (401)
  const badCallback = await fetch(`${app.url}/api/approvals/callback?token=tampered.signature`);
  assert.equal(badCallback.status, 401);

  // #3 + #1: Click the real HMAC-signed 1-click approve callback URL -> executes & pushes live SSE approved_executed!
  const signedUrl = escalated.deliveries[0]!.signedApproveUrl;
  const cbRes = await fetch(signedUrl, { headers: { Accept: "application/json" } });
  assert.equal(cbRes.status, 200);
  const cbJson = (await cbRes.json()) as { ok: true; via: string; approval: { status: string; decidedBy?: string; executionResult?: { sfieldRunId: string } } };
  assert.equal(cbJson.via, "signed_callback");
  assert.equal(cbJson.approval.status, "executed");
  assert.equal(cbJson.approval.decidedBy, "Jordan Lee");
  assert.ok(cbJson.approval.executionResult?.sfieldRunId.startsWith("run_upd_"));

  await readUntil(() => events.some((e) => e.eventType === "approved_executed"));
  const finalEv = events.find((e) => e.eventType === "approved_executed");
  assert.equal(finalEv?.status, "executed");
  assert.equal(finalEv?.decidedBy, "Jordan Lee");

  sseAbort.abort();

  // Clean up custom rule via compound chat
  const cleanup = await client.request<{ reply: string }>("/api/admin/system-copilot", {
    message: "Delete approval rule for funding.transfer.execute@1.0.0 and show system catalog",
  });
  assert.ok(cleanup.reply.includes("Deleted custom"));
});

test("Dual-Plane Identity (Workforce SSO + Customer CIAM), RBAC isolation, AES-256-GCM Secret Vault, and 1-click POC Demo switch", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // 1. Starts in POC Demo Mode (all enterprise auth & RBAC switched OFF for frictionless demos)
  const initial = await client.request<{
    authMode: string;
    pocDemoActive: boolean;
    workforceIdp: { plane: string; provider: string };
    customerIdp: { plane: string; forbidControlPlane: boolean; forbidSelfApproval: boolean };
    rbacPolicy: { groupMappings: Array<{ idpGroup: string; roles: string[] }> };
  }>("/api/admin/identity-security");
  assert.equal(initial.authMode, "poc_demo");
  assert.equal(initial.pocDemoActive, true);
  assert.equal(initial.workforceIdp.plane, "workforce_sso");
  assert.equal(initial.customerIdp.plane, "customer_idp");
  assert.equal(initial.customerIdp.forbidControlPlane, true);
  assert.equal(initial.customerIdp.forbidSelfApproval, true);

  // 2. Store AES-256-GCM encrypted secret in Vault -> never leaks plaintext in API or tenant bundle export!
  const stored = await client.request<{
    secret: { secretKey: string; secretUri: string; maskedPreview: string; keyVersion: number };
  }>("/api/admin/vault-secrets", {
    secretKey: "stripe_demo_key",
    label: "Stripe API Key",
    plaintextValue: "sk_live_SUPER_SECRET_VALUE_9876",
  });
  assert.equal(stored.secret.secretUri, "secret://vault/stripe_demo_key");
  assert.equal(stored.secret.keyVersion, 1);
  assert.ok(!stored.secret.maskedPreview.includes("SUPER_SECRET"));

  const exportedBundle = await client.request<Record<string, unknown>>("/api/admin/system-config-export");
  assert.equal(JSON.stringify(exportedBundle).includes("SUPER_SECRET_VALUE"), false);
  assert.equal(JSON.stringify(exportedBundle).includes("secret://vault/stripe_demo_key"), true);

  // 3. Mint signed tokens for 3 distinct personas (Employee Builder+Chat, External Customer, Compliance Approver)
  const employeeBuilderSim = await client.request<{
    token: string;
    principal: { plane: string; roles: string[] };
    evaluations: Array<{ permission: string; allowedUnderEnforced: boolean }>;
  }>("/api/admin/identity-simulate", {
    plane: "workforce_sso",
    subject: "emp_rachel",
    displayName: "Rachel Green",
    groups: ["okta:pzn-builders"],
    domainId: "wealth",
  });
  assert.equal(employeeBuilderSim.principal.plane, "workforce_sso");
  assert.ok(employeeBuilderSim.principal.roles.includes("domain_builder"));
  assert.ok(employeeBuilderSim.principal.roles.includes("workspace_user"));
  assert.equal(employeeBuilderSim.evaluations.find((e) => e.permission === "admin:models_write")?.allowedUnderEnforced, true);
  assert.equal(employeeBuilderSim.evaluations.find((e) => e.permission === "chat:internal_workspace")?.allowedUnderEnforced, true);
  assert.equal(employeeBuilderSim.evaluations.find((e) => e.permission === "approvals:decide")?.allowedUnderEnforced, false);

  const customerSim = await client.request<{
    token: string;
    principal: { plane: string; roles: string[] };
    evaluations: Array<{ permission: string; allowedUnderEnforced: boolean }>;
  }>("/api/admin/identity-simulate", {
    plane: "customer_idp",
    subject: "cust_alice",
    displayName: "Alice Morgan",
    identifiers: { mid: "MID-ALICE" },
    domainId: "wealth",
  });
  assert.equal(customerSim.principal.plane, "customer_idp");
  assert.deepEqual(customerSim.principal.roles, ["customer"]);
  assert.equal(customerSim.evaluations.find((e) => e.permission === "chat:customer_experience")?.allowedUnderEnforced, true);
  assert.equal(customerSim.evaluations.find((e) => e.permission === "admin:system_config")?.allowedUnderEnforced, false);
  assert.equal(customerSim.evaluations.find((e) => e.permission === "approvals:decide")?.allowedUnderEnforced, false);

  const approverSim = await client.request<{ token: string }>("/api/admin/identity-simulate", {
    plane: "workforce_sso",
    subject: "emp_elena",
    displayName: "Elena Vance",
    groups: ["okta:wealth-compliance"],
    domainId: "wealth",
  });

  // 4. Switch ON Enterprise Auth enforcement -> unauthenticated admin & cross-plane Customer admin calls are blocked!
  const enforced = await client.request<{ authMode: string; pocDemoActive: boolean }>("/api/admin/identity-mode", { mode: "enforced" });
  assert.equal(enforced.authMode, "enforced");
  assert.equal(enforced.pocDemoActive, false);

  // Unauthenticated admin request -> 401
  const noTokenRes = await fetch(`${app.url}/api/admin/system-config`);
  assert.equal(noTokenRes.status, 401);

  // External Customer (Plane B) trying to hit Control Plane -> 403 Forbidden!
  const custAdminRes = await fetch(`${app.url}/api/admin/system-config`, {
    headers: { "X-CEP-Identity-Token": customerSim.token },
  });
  assert.equal(custAdminRes.status, 403);

  // External Customer (Plane B) submits Wealth transfer -> 202 Pending Approval!
  const custUpdateRes = await fetch(`${app.url}/api/chat-governed-update`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CEP-Identity-Token": customerSim.token,
    },
    body: JSON.stringify({
      domainId: "wealth",
      toolRef: "funding.transfer.execute@1.0.0",
      entityId: "wealth.portfolio",
      recordId: "cust_alice",
      action: "funding_transfer",
      payload: { amountCents: 1_500_000, fundingMethod: "ach_checking" },
      metadata: { channel: "wealth_embed_sdk" },
    }),
  });
  assert.equal(custUpdateRes.status, 202);
  const custUpdateJson = (await custUpdateRes.json()) as { approval: { id: string } };

  // External Customer (Plane B) trying to self-approve -> 403 Forbidden!
  const custSelfApprove = await fetch(`${app.url}/api/admin/capability-approval-decide`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CEP-Identity-Token": customerSim.token },
    body: JSON.stringify({ approvalId: custUpdateJson.approval.id, decision: "approve" }),
  });
  assert.equal(custSelfApprove.status, 403);

  // Workforce Compliance Approver (Plane A) approves the customer's gated update -> 200 Executed!
  const workforceApprove = await fetch(`${app.url}/api/admin/capability-approval-decide`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CEP-Identity-Token": approverSim.token },
    body: JSON.stringify({ approvalId: custUpdateJson.approval.id, decision: "approve", actor: "Elena Vance" }),
  });
  assert.equal(workforceApprove.status, 200);
  const approvedJson = (await workforceApprove.json()) as { ok: true; approval: { status: string } };
  assert.equal(approvedJson.approval.status, "executed");

  // 5. 1-click switch OFF back to POC Demo Mode -> open access (no Bearer JWT needed) immediately restored!
  const backToDemo = await client.request<{ authMode: string; pocDemoActive: boolean }>("/api/admin/identity-mode", { mode: "poc_demo" });
  assert.equal(backToDemo.authMode, "poc_demo");
  assert.equal(backToDemo.pocDemoActive, true);
  const openAgain = await client.request<{ tenantId: string }>("/api/admin/system-config");
  assert.ok(openAgain.tenantId.length > 0);

  // Clean up test vault secret
  await client.request("/api/admin/vault-secrets-delete", { secretKey: "stripe_demo_key" });
});

test("100% chat-configurable control plane: SSO/CIAM, RBAC, Vault, cURL import, smass VDM, sphoton exposure, MCP, and live approval decisions via /api/admin/system-copilot", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // 1. Help command guide
  const helpRes = await client.request<{ cards: Array<{ kind: string; categories?: unknown[] }> }>("/api/admin/system-copilot", {
    message: "Help",
  });
  assert.equal(helpRes.cards[0]?.kind, "system_command_guide");
  assert.ok((helpRes.cards[0]?.categories?.length ?? 0) >= 5);

  // 2. Compound configure Workforce SSO + Customer CIAM via chat
  const idpRes = await client.request<{ reply: string }>("/api/admin/system-copilot", {
    message: "Configure workforce SSO provider entra_id issuer https://login.microsoftonline.com/acme/v2.0 clientId cep-chat-client, then configure customer CIAM provider auth0 issuer https://wealth.us.auth0.com claim mid",
  });
  assert.ok(idpRes.reply.includes("2-step"));
  const secAfterIdp = await client.request<{
    workforceIdp: { provider: string; clientId: string };
    customerIdp: { provider: string; issuer: string };
  }>("/api/admin/identity-security");
  assert.equal(secAfterIdp.workforceIdp.provider, "entra_id");
  assert.equal(secAfterIdp.workforceIdp.clientId, "cep-chat-client");
  assert.equal(secAfterIdp.customerIdp.provider, "auth0");

  // 3. Map & remove RBAC SSO group via chat
  await client.request("/api/admin/system-copilot", {
    message: "Map SSO group okta:risk-chat to approver, workspace_user for wealth",
  });
  const secAfterMap = await client.request<{ rbacPolicy: { groupMappings: Array<{ idpGroup: string; roles: string[] }> } }>("/api/admin/identity-security");
  const mapped = secAfterMap.rbacPolicy.groupMappings.find((g) => g.idpGroup === "okta:risk-chat");
  assert.ok(mapped);
  assert.ok(mapped.roles.includes("approver"));
  await client.request("/api/admin/system-copilot", { message: "Remove SSO group okta:risk-chat" });

  // 4. Store & delete encrypted Vault secret via chat (reply must NEVER echo plaintext!)
  const secretRes = await client.request<{ reply: string }>("/api/admin/system-copilot", {
    message: "Store secret chat_billing_key = sk_live_CHAT_SECRET_4455 label Chat Billing Key",
  });
  assert.ok(secretRes.reply.includes("secret://vault/chat_billing_key"));
  assert.equal(secretRes.reply.includes("CHAT_SECRET_4455"), false);
  await client.request("/api/admin/system-copilot", { message: "Delete secret chat_billing_key" });

  // 5. Paste a cURL command directly into System Config chat -> creates integration + task_contract
  const curlRes = await client.request<{ reply: string }>("/api/admin/system-copilot", {
    message: 'curl -X GET https://api.example.com/v1/accounts/42 -H "Accept: application/json"',
  });
  assert.ok(curlRes.reply.includes("Imported cURL endpoint"));

  // 6. Create & delete smass Virtual Data Model + expose sphoton field + enable MCP tool via chat
  const vdmRes = await client.request<{ reply: string }>("/api/admin/system-copilot", {
    message: "Create virtual model wealth.chat_cash_vdm from portfolio.snapshot.read@1.0.0 with fields cashCents, equityCents",
  });
  assert.ok(vdmRes.reply.includes("smass.wealth.chat_cash_vdm.read@1.0.0"));
  const modelsView = await client.request<{ customModelIds: string[] }>("/api/admin/domain-models?domain=wealth");
  assert.ok(modelsView.customModelIds.includes("wealth.chat_cash_vdm"));
  await client.request("/api/admin/system-copilot", { message: "Delete virtual model wealth.chat_cash_vdm" });

  const expRes = await client.request<{ reply: string }>("/api/admin/system-copilot", {
    message: "Expose field portfolio.snapshot.read@1.0.0 cashCents as Chat Exposed Cash in wealth",
  });
  assert.ok(expRes.reply.includes("Exposed"));

  const mcpRes = await client.request<{ reply: string }>("/api/admin/system-copilot", {
    message: "Enable MCP tool cep.customer360.read@1.0.0",
  });
  assert.ok(mcpRes.reply.includes("Enabled MCP tool"));

  // 7. Approve a live pending approval directly via chat
  const pending = await client.request<{ approval: { id: string } }>(
    "/api/chat-governed-update",
    {
      domainId: "wealth",
      toolRef: "funding.transfer.execute@1.0.0",
      entityId: "wealth.portfolio",
      recordId: "cust_alice",
      action: "funding_transfer",
      payload: { amountCents: 1_500_000, fundingMethod: "ach_checking" },
      metadata: { channel: "chat_config_test" },
    },
    202,
  );
  const approveChat = await client.request<{ reply: string }>("/api/admin/system-copilot", {
    message: `Approve ${pending.approval.id} comment Approved directly in System Config chat`,
  });
  assert.ok(approveChat.reply.includes("Approved"));
  assert.ok(approveChat.reply.includes("executed"));
});

test("Tool Onboarding Hub: pre-built REST APIs, Postgres/DynamoDB/Snowflake, Salesforce 360, Segment CDP, and Adobe AEM with Vault, SQL guard, retries, rate-limits, and chat onboarding", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // 1. Verify all 5 requested pre-built connector families (+ MCP & Custom) exist in catalog
  const initial = await client.request<{
    templates: Array<{ templateId: string; category: string; name: string; defaultTools: Array<{ toolRef: string }> }>;
    connectors: unknown[];
  }>("/api/admin/tool-onboarding");
  const tplIds = new Set(initial.templates.map((item) => item.templateId));
  for (const required of [
    "tpl_rest_api",
    "tpl_db_postgres",
    "tpl_db_dynamodb",
    "tpl_db_snowflake",
    "tpl_salesforce_360",
    "tpl_segment_cdp",
    "tpl_adobe_aem",
    "tpl_mcp_server",
    "tpl_custom",
  ]) {
    assert.ok(tplIds.has(required), `missing pre-built template ${required}`);
  }

  // 2. Parse OpenAPI 3.x JSON into REST API tool contracts
  const parsedOpenApi = await client.request<{
    draft: { name: string; tools: Array<{ toolRef: string; effect: string }> };
  }>("/api/admin/tool-onboarding-parse", {
    sourceKind: "openapi",
    domainId: "wealth",
    rawInput: JSON.stringify({
      openapi: "3.0.3",
      info: { title: "Custodian Core API", version: "1.0.0" },
      servers: [{ url: "https://api.custodian.example/v1" }],
      paths: {
        "/accounts/{id}": { get: { operationId: "getAccount", summary: "Read account" } },
        "/transfers": { post: { operationId: "createTransfer", summary: "Submit transfer" } },
      },
    }),
  });
  assert.equal(parsedOpenApi.draft.name, "Custodian Core API");
  assert.equal(parsedOpenApi.draft.tools.length, 2);
  assert.equal(parsedOpenApi.draft.tools[0]!.effect, "read");
  assert.equal(parsedOpenApi.draft.tools[1]!.effect, "write");

  // 3. Onboard Salesforce 360 with encrypted Vault secret (plaintext must never leak into connector payload)
  const sfTpl = initial.templates.find((item) => item.templateId === "tpl_salesforce_360")! as Record<string, unknown>;
  const onboardedSf = await client.request<{
    connector: { id: string; auth: { vaultSecretId?: string }; sphotonExposedCount: number; tools: unknown[] };
  }>(
    "/api/admin/tool-onboarding-onboard",
    {
      templateId: "tpl_salesforce_360",
      category: "salesforce_360",
      domainId: "sales_revops",
      name: "Salesforce 360 Prod",
      baseUrl: "https://acme.my.salesforce.com/services/data/v61.0",
      sandboxMode: true,
      auth: sfTpl.defaultAuth,
      newSecretKey: "sf360_prod_oauth",
      newSecretValue: "super-secret-oauth-client-secret-999",
      resilience: sfTpl.defaultResilience,
      tools: sfTpl.defaultTools,
      autoPublishSmassModel: true,
      autoExposeSphotonFields: true,
    },
    201,
  );
  assert.equal(onboardedSf.connector.auth.vaultSecretId, "sf360_prod_oauth");
  assert.ok(!JSON.stringify(onboardedSf).includes("super-secret-oauth-client-secret-999"), "plaintext secret must never be echoed");
  assert.ok(onboardedSf.connector.sphotonExposedCount >= 4, "verified fields should auto-expose to sphoton");

  // 4. Test resilience: transient 503 auto-retry recovery & 429 rate-limit enforcement
  const retryTest = await client.request<{
    result: { ok: boolean; httpStatus: number; attempts: number; retriesUsed: number; circuitState: string };
  }>("/api/admin/tool-onboarding-test", {
    connectorId: onboardedSf.connector.id,
    simulateTransient5xx: true,
  });
  assert.equal(retryTest.result.ok, true);
  assert.equal(retryTest.result.httpStatus, 200);
  assert.equal(retryTest.result.attempts, 2);
  assert.equal(retryTest.result.retriesUsed, 1);

  const rateLimitTest = await client.request<{
    result: { ok: boolean; httpStatus: number; rateLimitState: { allowed: boolean } };
  }>("/api/admin/tool-onboarding-test", {
    connectorId: onboardedSf.connector.id,
    simulateRateLimit: true,
  });
  assert.equal(rateLimitTest.result.ok, false);
  assert.equal(rateLimitTest.result.httpStatus, 429);
  assert.equal(rateLimitTest.result.rateLimitState.allowed, false);

  // 5. SQL injection guardrail: destructive SQL on read-only Postgres connector is rejected with 400
  const pgTpl = initial.templates.find((item) => item.templateId === "tpl_db_postgres")! as Record<string, unknown>;
  const badPgTool = {
    ...(pgTpl.defaultTools as Array<Record<string, unknown>>)[0]!,
    sqlTemplate: "SELECT * FROM users; DROP TABLE users;",
  };
  await client.request(
    "/api/admin/tool-onboarding-onboard",
    {
      templateId: "tpl_db_postgres",
      category: "database",
      domainId: "wealth",
      name: "Unsafe Postgres",
      baseUrl: "postgresql://db.local:5432/wealth",
      sandboxMode: true,
      auth: pgTpl.defaultAuth,
      resilience: pgTpl.defaultResilience,
      database: pgTpl.defaultDatabase,
      tools: [badPgTool],
    },
    400,
  );

  // 6. Onboard Segment CDP, Adobe AEM, and Snowflake directly via System Config Chat!
  for (const prompt of ["Connect Segment CDP", "Connect Adobe AEM for contents", "Connect Snowflake database", "Connect DynamoDB"]) {
    const chatRes = await client.request<{ reply: string }>("/api/admin/system-copilot", { message: prompt });
    assert.match(chatRes.reply, /Onboarded/i, `expected chat onboarding reply for "${prompt}"`);
  }

  const finalView = await client.request<{
    connectors: Array<{ id: string; category: string }>;
    summary: { onboardedConnectors: number; liveTools: number; approvalGatedTools: number };
  }>("/api/admin/tool-onboarding");
  assert.equal(finalView.summary.onboardedConnectors, 5);
  assert.ok(finalView.summary.liveTools >= 7);
  assert.ok(finalView.summary.approvalGatedTools >= 2);
});


test("Saved @Agents Studio & Chat @mention routing: starter specialists, RBAC visibility, read-only write guard, custom agent creation, and System Config Chat commands", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // 1. Admin Studio exposes all 8 domain-scoped starter agents; wealth customer catalog shows ONLY wealth customer-facing specialists
  const studio = await client.request<{
    agents: Array<{ id: string; handle: string; domainId: string; audiences: string[] }>;
    summary: { totalAgents: number; customerFacingAgents: number };
  }>("/api/admin/agents");
  assert.equal(studio.summary.totalAgents, 9);
  const handles = new Set(studio.agents.map((a) => a.handle));
  for (const h of ["wealth-coach", "portfolio-analyst", "recommendations", "retirement-guide", "sql-analyst", "aem-content", "crm-advisor", "ops-triage"]) {
    assert.ok(handles.has(h), `missing starter agent @${h}`);
  }

  const wealthCatalog = await client.request<{ agents: Array<{ handle: string; domainId: string }> }>("/api/agents?audience=customer&domain=wealth");
  const wealthHandles = new Set(wealthCatalog.agents.map((a) => a.handle));
  for (const expected of ["wealth-coach", "portfolio-analyst", "recommendations", "retirement-guide"]) {
    assert.ok(wealthHandles.has(expected), `wealth customer should see @${expected}`);
  }
  assert.equal(wealthHandles.has("crm-advisor"), false, "sales_revops @crm-advisor must not leak into wealth customer chat");
  assert.equal(wealthHandles.has("ops-triage"), false, "it_ops @ops-triage must not leak into wealth customer chat");
  assert.equal(wealthHandles.has("sql-analyst"), false, "operator-only @sql-analyst must be hidden from retail customers");
  assert.equal(wealthHandles.has("aem-content"), false, "operator-only @aem-content must be hidden from retail customers");

  const revopsCatalog = await client.request<{ agents: Array<{ handle: string }> }>("/api/agents?audience=customer&domain=sales_revops");
  assert.ok(revopsCatalog.agents.some((a) => a.handle === "crm-advisor"));
  assert.equal(revopsCatalog.agents.some((a) => a.handle === "wealth-coach"), false);

  // 2. Create a custom saved @agent via Admin API
  const created = await client.request<{
    agent: { id: string; handle: string; name: string; version: number };
    view: { summary: { totalAgents: number } };
  }>(
    "/api/admin/agents-save",
    {
      handle: "sector-scout",
      name: "Sector Exposure Scout",
      tagline: "Read-only industry sector breakdown specialist",
      domainId: "wealth",
      iconKey: "analytics",
      tone: "teal",
      instructions: "Report verified sector weights and top holdings only.",
      audiences: ["customer", "advisor", "operator"],
      governanceMode: "read_only",
      toolRefs: ["portfolio.snapshot.read@1.0.0", "holdings.sectors.read@1.0.0"],
      starterPrompts: ["@sector-scout Break down my sector allocation"],
      enabled: true,
    },
    201,
  );
  assert.equal(created.agent.handle, "sector-scout");
  assert.equal(created.view.summary.totalAgents, 10);

  // 3. Test @portfolio-analyst read query + read-only write guardrail via /api/admin/agents-test
  const readTest = await client.request<{
    ok: boolean;
    replyText: string;
    invokedAgent: { handle: string; toolsUsed: string[]; verifiedFacts: Array<{ label: string; value: string }> };
  }>("/api/admin/agents-test", {
    agentId: "portfolio-analyst",
    prompt: "Break down my portfolio and sector exposure",
    personaId: "demo-learner",
    audience: "customer",
  });
  assert.equal(readTest.ok, true);
  assert.equal(readTest.invokedAgent.handle, "portfolio-analyst");
  assert.ok(readTest.invokedAgent.toolsUsed.includes("portfolio.snapshot.read@1.0.0"));
  assert.ok(readTest.invokedAgent.verifiedFacts.length >= 3);

  // Test @recommendations specialist returns verified priority recommendations
  const recTest = await client.request<{
    ok: boolean;
    invokedAgent: { handle: string; toolsUsed: string[]; verifiedFacts: Array<{ label: string; value: string }> };
  }>("/api/admin/agents-test", {
    agentId: "recommendations",
    prompt: "What are my top recommended actions right now?",
    personaId: "demo-learner",
    audience: "customer",
  });
  assert.equal(recTest.ok, true);
  assert.ok(recTest.invokedAgent.toolsUsed.includes("recommendation.evaluate.read@1.0.0"));

  const blockedWriteTest = await client.request<{
    ok: boolean;
    invokedAgent: { handle: string; blockedWriteNotice?: string };
  }>("/api/admin/agents-test", {
    agentId: "portfolio-analyst",
    prompt: "Change my monthly savings to $2,500",
    personaId: "demo-learner",
    audience: "customer",
  });
  assert.ok(blockedWriteTest.invokedAgent.blockedWriteNotice, "read-only agent must block write attempts");

  // 4. RBAC check: customer invoking operator-only @sql-analyst is denied cleanly
  const deniedRbac = await client.request<{
    ok: boolean;
    invokedAgent: { accessDeniedNotice?: string };
  }>("/api/admin/agents-test", {
    agentId: "sql-analyst",
    prompt: "Query holdings table",
    personaId: "demo-learner",
    audience: "customer",
  });
  assert.equal(deniedRbac.ok, false);
  assert.ok(deniedRbac.invokedAgent.accessDeniedNotice);

  // 5. Invoke @sector-scout in an actual live Customer Chat turn!
  const boot = await client.request<{ defaultPersonaId: string; defaultScenarioId: string }>("/api/bootstrap");
  const conv = await client.request<{ id: string }>("/api/conversations", {
    personaId: boot.defaultPersonaId,
    scenarioId: boot.defaultScenarioId,
  }, 201);
  const turnRes = await client.request<{ turnId: string; turn: { id: string } }>(
    `/api/conversations/${conv.id}/turns`,
    { message: "@sector-scout Show my portfolio and industry sector breakdown", clientRequestId: "req-agent-mention-1" },
    202,
  );
  // Poll conversation until the @agent turn completes
  let completedTurn: { status: string; invokedAgent?: { handle: string; verifiedFacts: unknown[] } } | undefined;
  for (let i = 0; i < 40; i++) {
    const view = await client.request<{ turns: Array<{ id: string; status: string; invokedAgent?: { handle: string; verifiedFacts: unknown[] } }> }>(
      `/api/conversations/${conv.id}`,
    );
    const found = view.turns.find((tr) => tr.id === (turnRes.turn?.id ?? turnRes.turnId));
    if (found && found.status === "completed") {
      completedTurn = found;
      break;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.ok(completedTurn, "expected @sector-scout chat turn to complete");
  assert.equal(completedTurn?.invokedAgent?.handle, "sector-scout");
  assert.ok((completedTurn?.invokedAgent?.verifiedFacts.length ?? 0) >= 3);

  // 6. Create, list, and delete an agent directly via System Config Chat Copilot
  const chatCreate = await client.request<{ reply: string }>("/api/admin/system-copilot", {
    message: "Create agent @tax-helper name Tax Helper read-only for wealth",
  });
  assert.match(chatCreate.reply, /@tax-helper/);
  const chatList = await client.request<{ reply: string }>("/api/admin/system-copilot", { message: "List agents" });
  assert.match(chatList.reply, /@tax-helper/);
  const chatDelete = await client.request<{ reply: string }>("/api/admin/system-copilot", {
    message: "Delete agent @tax-helper",
  });
  assert.match(chatDelete.reply, /Deleted saved agent/i);
});

test("domain-agnostic animated_timeseries, multi-agent handoffs (@a -> @b), and zero-code vertical pack @Agent auto-provisioning", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // 1. Validate animated_timeseries schema inside DynamicCanvas contract
  const canvas = dynamicCanvasSchema.parse({
    title: "Edge Latency Telemetry",
    badge: "IT Ops",
    generatedBy: "synthesizer",
    disclaimer: "Verified telemetry from checkout cluster.",
    nodes: [
      {
        type: "animated_timeseries",
        title: "Edge p95 Latency vs 200ms SLO",
        subtitle: "Multi-series live playback",
        unit: "ms",
        autoPlay: true,
        series: [
          {
            id: "p95",
            label: "Edge p95",
            color: "rose",
            points: [
              { label: "09:00", value: 142 },
              { label: "09:15", value: 318, annotation: "Canary deploy" },
              { label: "09:30", value: 168 },
            ],
          },
          {
            id: "slo",
            label: "SLO Budget",
            color: "emerald",
            dashed: true,
            points: [
              { label: "09:00", value: 200 },
              { label: "09:15", value: 200 },
              { label: "09:30", value: 200 },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(canvas.nodes[0]?.type, "animated_timeseries");

  // 2. Multi-agent handoff: @wealth-coach automatically delegates recommendation requests to @recommendations
  const handoffRes = await client.request<{
    ok: boolean;
    invokedAgent: {
      handle: string;
      toolsUsed: string[];
      verifiedFacts: Array<{ label: string; value: string }>;
      handoffTrace?: Array<{ fromHandle: string; toHandle: string; reason: string; toolsUsed: string[] }>;
      animatedChart?: { type: string; series: Array<{ id: string; points: unknown[] }> };
    };
  }>("/api/admin/agents-test", {
    agentId: "wealth-coach",
    prompt: "Show my portfolio growth vs target and what do you recommend next?",
    personaId: "demo-learner",
    audience: "customer",
  });
  assert.equal(handoffRes.ok, true);
  assert.equal(handoffRes.invokedAgent.handle, "wealth-coach");
  assert.ok(handoffRes.invokedAgent.handoffTrace && handoffRes.invokedAgent.handoffTrace.length >= 1, "expected multi-agent handoffTrace");
  assert.equal(handoffRes.invokedAgent.handoffTrace[0]?.fromHandle, "wealth-coach");
  assert.equal(handoffRes.invokedAgent.handoffTrace[0]?.toHandle, "recommendations");
  assert.ok(handoffRes.invokedAgent.animatedChart, "expected Wealth animatedChart");
  assert.equal(handoffRes.invokedAgent.animatedChart?.type, "animated_timeseries");
  assert.ok((handoffRes.invokedAgent.animatedChart?.series.length ?? 0) >= 2);

  // 3. Domain-agnostic playable animated_timeseries across IT Ops and Sales RevOps
  const opsChartRes = await client.request<{
    ok: boolean;
    invokedAgent: { animatedChart?: { type: string; title: string; unit: string; series: Array<{ id: string }> } };
  }>("/api/admin/agents-test", {
    agentId: "ops-triage",
    prompt: "Show checkout latency trend vs SLO over time",
    personaId: "demo-learner",
    audience: "operator",
  });
  assert.equal(opsChartRes.ok, true);
  assert.equal(opsChartRes.invokedAgent.animatedChart?.type, "animated_timeseries");
  assert.equal(opsChartRes.invokedAgent.animatedChart?.unit, "ms");
  assert.equal(opsChartRes.invokedAgent.animatedChart?.series.length, 2);

  const salesChartRes = await client.request<{
    ok: boolean;
    invokedAgent: { animatedChart?: { type: string; title: string; unit: string; series: Array<{ id: string }> } };
  }>("/api/admin/agents-test", {
    agentId: "crm-advisor",
    prompt: "Show cumulative ARR pipeline growth vs quota this quarter",
    personaId: "demo-learner",
    audience: "advisor",
  });
  assert.equal(salesChartRes.ok, true);
  assert.equal(salesChartRes.invokedAgent.animatedChart?.type, "animated_timeseries");
  assert.equal(salesChartRes.invokedAgent.animatedChart?.unit, "usd");
  assert.equal(salesChartRes.invokedAgent.animatedChart?.series.length, 2);

  // 4. Zero-code Vertical Pack publish automatically provisions a saved @Agent in CustomAgentService
  const pendingPack = await client.request<{
    approval: { id: string; payload: { candidate: { blueprint: { id: string; brandTitle: string } } } };
  }>(
    "/api/admin/vertical-packs-generate",
    { prompt: "Build a healthcare clinical prior-authorization review portal." },
    202,
  );
  await client.request(`/api/approvals/${pendingPack.approval.id}/decide`, { decision: "approve" });
  const agentsAfterPack = await client.request<{
    agents: Array<{ handle: string; name: string; updatedBy: string }>;
  }>("/api/admin/agents");
  const expectedHandle = pendingPack.approval.payload.candidate.blueprint.id
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z]+/, "v-")
    .slice(0, 32);
  const provisioned = agentsAfterPack.agents.find((a) => a.handle === expectedHandle);
  assert.ok(provisioned, `expected auto-provisioned @${expectedHandle} agent after publishing vertical pack`);
  assert.equal(provisioned.updatedBy, "vertical-factory");
});
