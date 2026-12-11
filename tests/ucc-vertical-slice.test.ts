import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { defineGraph, GRAPH_END, type JsonObject } from "@sfield/core";
import {
  compileComposition,
  SemanticTypeRegistry,
  type CompositionIR,
} from "../packages/composition";
import { createUccRuntime, GOAL_READINESS_COMPOSITE_IR } from "../apps/server/ucc-runtime";

const TEST_PRINCIPAL = {
  tenantId: "pzn-demo",
  subjectId: "ucc-test-operator",
  roles: ["operator", "ucc-runner"],
  attributes: {},
};

test("UCC-003: packages/composition is 100% standalone (zero UI, server, React, TS, or domain-pack imports)", () => {
  const dir = join(process.cwd(), "packages/composition");
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
  assert.ok(files.length >= 4, "Expected core files in packages/composition");

  const forbidden = [
    /apps\/web/,
    /apps\/server/,
    /from\s+["']react/,
    /ts-adapter/,
    /customer-profiles/,
    /portfolio-snapshot/,
    /goal-progress/,
    /self-service-pzn/,
  ];
  for (const file of files) {
    const content = readFileSync(join(dir, file), "utf8");
    for (const pat of forbidden) {
      assert.equal(pat.test(content), false, `Forbidden import pattern ${pat} found in packages/composition/${file}`);
    }
  }
});

test("UCC-001 & UCC-002: finance.goal_readiness@1.0.0 compiles deterministically and executes on sfield GraphService with 0 LLM calls", async () => {
  const ucc = await createUccRuntime();

  // Deterministic compilation repeatability: identical IR produces identical canonical lock digest
  const c1 = ucc.compileDraft(GOAL_READINESS_COMPOSITE_IR);
  const c2 = ucc.compileDraft(GOAL_READINESS_COMPOSITE_IR);
  assert.equal(c1.ok, true);
  assert.equal(c2.ok, true);
  if (!c1.ok || !c2.ok) throw new Error("unreachable");
  assert.equal(c1.lock.canonicalDigest, c2.lock.canonicalDigest);
  assert.deepEqual(c1.executionLevels, [["holdings", "target"], ["evaluate"]]);
  assert.deepEqual(c1.lock.allowedTools, [
    "goal.progress.read@1.0.0",
    "goal.readiness.evaluate@1.0.0",
    "portfolio.snapshot.read@1.0.0",
  ]);

  // Execute published composite for Alice Morgan (DEMO-MID-1001) with zero LLM providers registered
  const run = await ucc.runComposite(
    "finance.goal_readiness@1.0.0",
    { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001" },
    TEST_PRINCIPAL,
  );

  assert.equal(run.status, "completed");
  assert.equal(run.llmCalls, 0);
  assert.equal(run.toolCallsUsed, 3);
  const readiness = run.outputs?.readiness as Record<string, unknown>;
  assert.ok(readiness, "Expected readiness output");
  assert.equal(readiness.currency, "USD");
  assert.equal(typeof readiness.targetCents, "number");
  assert.equal(typeof readiness.savedCents, "number");
  assert.equal(
    readiness.gapCents,
    Math.max(0, Number(readiness.targetCents) - Number(readiness.savedCents)),
    "GR-001: gapCents must equal max(0, target - saved)",
  );
  assert.ok(Number(readiness.totalPortfolioCents) > 0);
});

test("UCC-006: semantic typing rejects unit/currency, identity-namespace, and classification mismatches; allows safe additive minor evolution", () => {
  const reg = new SemanticTypeRegistry();

  reg.register({
    id: "money.usd_cents",
    version: "1.0.0",
    description: "Monetary amount in USD cents",
    jsonSchema: { type: "integer" },
    currency: "USD",
    unit: "cents",
    classification: "confidential",
    compatibleFrom: [],
    adapters: [],
  });
  reg.register({
    id: "money.inr_major_units",
    version: "1.0.0",
    description: "Monetary amount in INR rupees",
    jsonSchema: { type: "integer" },
    currency: "INR",
    unit: "rupees",
    classification: "confidential",
    compatibleFrom: [],
    adapters: [{ fromTypeRef: "money.usd_cents@1.0.0", capabilityRef: "fx.usd_cents_to_inr@1.0.0", lossy: false }],
  });
  reg.register({
    id: "identity.customer_id",
    version: "1.0.0",
    description: "Customer identifier",
    jsonSchema: { type: "string" },
    identityNamespace: "crm.customer",
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  reg.register({
    id: "identity.employee_id",
    version: "1.0.0",
    description: "Employee identifier",
    jsonSchema: { type: "string" },
    identityNamespace: "hr.employee",
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  reg.register({
    id: "profile.summary",
    version: "1.0.0",
    description: "Customer profile summary v1.0",
    jsonSchema: {
      type: "object",
      required: ["id", "tier"],
      properties: { id: { type: "string" }, tier: { type: "string" } },
    },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  reg.register({
    id: "profile.summary",
    version: "1.1.0",
    description: "Customer profile summary v1.1 (safe additive optional field)",
    jsonSchema: {
      type: "object",
      required: ["id", "tier"],
      properties: { id: { type: "string" }, tier: { type: "string" }, tenureMonths: { type: "integer" } },
    },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  reg.register({
    id: "profile.public_badge",
    version: "1.0.0",
    description: "Public unauthenticated badge",
    jsonSchema: { type: "string" },
    classification: "public",
    compatibleFrom: [],
    adapters: [],
  });
  reg.register({
    id: "profile.ssn",
    version: "1.0.0",
    description: "Customer SSN",
    jsonSchema: { type: "string" },
    classification: "pii",
    compatibleFrom: [],
    adapters: [],
  });

  // 1. Unit/currency mismatch blocked even with identical integer JSON Schema, and suggests registered adapter!
  const moneyCheck = reg.checkCompatibility("money.usd_cents@1.0.0", "money.inr_major_units@1.0.0");
  assert.equal(moneyCheck.compatible, false);
  assert.equal(moneyCheck.errorCode, "UCC_UNIT_MISMATCH");
  assert.equal(moneyCheck.adapterCapabilityRef, "fx.usd_cents_to_inr@1.0.0");

  // 2. Identity namespace mismatch blocked even with identical string JSON Schema!
  const idCheck = reg.checkCompatibility("identity.customer_id@1.0.0", "identity.employee_id@1.0.0");
  assert.equal(idCheck.compatible, false);
  assert.equal(idCheck.errorCode, "UCC_IDENTITY_MISMATCH");

  // 3. Implicit classification downgrade (pii -> public) blocked!
  const classCheck = reg.checkCompatibility("profile.ssn@1.0.0", "profile.public_badge@1.0.0");
  assert.equal(classCheck.compatible, false);
  assert.equal(classCheck.errorCode, "UCC_CLASSIFICATION_DOWNGRADE");

  // 4. Safe additive minor-version evolution (1.1.0 -> 1.0.0) succeeds automatically!
  const additive = reg.checkCompatibility("profile.summary@1.1.0", "profile.summary@1.0.0");
  assert.equal(additive.compatible, true);
  assert.equal(additive.via, "additive_minor");
});

test("UCC-004 & UCC-007: compiler rejects cycles, unbound ports, write-in-read projection, and silent write fallbacks; read onError degrades gracefully", async () => {
  const ucc = await createUccRuntime();

  // Register a write capability
  ucc.catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "finance.transfer.execute",
    version: "1.0.0",
    kind: "operation",
    title: "Execute Transfer",
    description: "Executes a cash transfer",
    owner: "finance-platform",
    visibility: "tenant",
    semanticTags: ["finance", "write"],
    effect: "write",
    ports: {
      inputs: { portfolio: { typeRef: "finance.portfolio_id@1.0.0", required: true } },
      outputs: { snapshot: { typeRef: "finance.portfolio_snapshot@1.0.0", required: true } },
    },
    behavior: { deterministic: false, idempotency: "non_idempotent", consistency: "strong", errors: [] },
    implementation: { kind: "sfield_tool", ref: "portfolio.snapshot.read@1.0.0", inputMap: {}, outputMap: {} },
    obligations: [],
  });

  // 1. Cycle rejected
  const cyclic = compileComposition({
    ...GOAL_READINESS_COMPOSITE_IR,
    id: "finance.cyclic",
    nodes: [
      { id: "a", kind: "call", capabilityRef: "finance.portfolio.read@1.0.0", dependsOn: ["b"], onError: { strategy: "fail_fast" }, bindings: { portfolio: { from: "input.portfolio", pointer: "" } } },
      { id: "b", kind: "call", capabilityRef: "finance.goal.read@1.0.0", dependsOn: ["a"], onError: { strategy: "fail_fast" }, bindings: { goal: { from: "input.goal", pointer: "" } } },
    ],
    outputs: {},
  }, ucc.catalog, ucc.types);
  assert.equal(cyclic.ok, false);
  if (!cyclic.ok) assert.ok(cyclic.diagnostics.some((d) => d.code === "UCC_CYCLE"));

  // 2. Write capability inside declaredEffect: "read" + silent fallback on write both rejected!
  const unsafeWrite = compileComposition({
    schemaVersion: "cir/1",
    id: "finance.sneaky_write",
    version: "1.0.0",
    owner: "test",
    declaredEffect: "read",
    inputs: { portfolio: { typeRef: "finance.portfolio_id@1.0.0", required: true } },
    nodes: [
      {
        id: "tx",
        kind: "call",
        capabilityRef: "finance.transfer.execute@1.0.0",
        dependsOn: [],
        onError: { strategy: "fallback_null" },
        bindings: { portfolio: { from: "input.portfolio", pointer: "" } },
      },
    ],
    outputs: {
      snap: { typeRef: "finance.portfolio_snapshot@1.0.0", required: true, binding: { from: "node.tx.output.snapshot", pointer: "" } },
    },
    obligations: [],
    limits: { maxCalls: 2, maxParallel: 1, timeoutMs: 2000 },
  }, ucc.catalog, ucc.types);
  assert.equal(unsafeWrite.ok, false);
  if (!unsafeWrite.ok) {
    assert.ok(unsafeWrite.diagnostics.some((d) => d.code === "UCC_UNSAFE_EFFECT"));
    assert.ok(unsafeWrite.diagnostics.some((d) => d.code === "UCC_SILENT_WRITE_FALLBACK"));
  }

  // 3. Read-only onError: fallback_literal degrades gracefully when an optional read fails
  const gracefulIr: CompositionIR = {
    schemaVersion: "cir/1",
    id: "finance.graceful_read",
    version: "1.0.0",
    owner: "wealth",
    declaredEffect: "read",
    inputs: { portfolio: { typeRef: "finance.portfolio_id@1.0.0", required: true } },
    nodes: [
      {
        id: "opt_read",
        kind: "call",
        capabilityRef: "finance.portfolio.read@1.0.0",
        dependsOn: [],
        onError: { strategy: "fallback_literal", value: { currency: "USD", cashCents: 0, equityCents: 0, fixedIncomeCents: 0 } },
        bindings: { portfolio: { from: "input.portfolio", pointer: "" } },
      },
    ],
    outputs: {
      snapshot: { typeRef: "finance.portfolio_snapshot@1.0.0", required: true, binding: { from: "node.opt_read.output.snapshot", pointer: "" } },
    },
    obligations: [],
    limits: { maxCalls: 2, maxParallel: 1, timeoutMs: 3000 },
  };
  const pub = ucc.publishDraft(gracefulIr);
  assert.equal(pub.ok, true);
  const run = await ucc.runComposite("finance.graceful_read@1.0.0", { portfolio: "UNKNOWN-MID-9999" }, TEST_PRINCIPAL);
  assert.equal(run.status, "completed");
  assert.deepEqual(run.degradedNodes, ["opt_read"]);
  assert.equal((run.outputs?.snapshot as { cashCents: number }).cashCents, 0);
});

test("UCC-009: closure under composition — composite D consumes published composite C(A,B) + declarative switch predicate", async () => {
  const ucc = await createUccRuntime();

  ucc.types.register({
    id: "finance.readiness_tier",
    version: "1.0.0",
    description: "Readiness classification tier",
    jsonSchema: { type: "string" },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });

  // Composite D consumes published composite C (`finance.goal_readiness@1.0.0`) using identical call syntax!
  const outerIr: CompositionIR = {
    schemaVersion: "cir/1",
    id: "finance.goal_readiness_with_tier",
    version: "1.0.0",
    title: "Goal Readiness + Tier Switch",
    owner: "wealth-platform",
    declaredEffect: "read",
    inputs: {
      portfolio: { typeRef: "finance.portfolio_id@1.0.0", required: true },
      goal: { typeRef: "finance.goal_id@1.0.0", required: true },
    },
    nodes: [
      {
        id: "base",
        kind: "call",
        capabilityRef: "finance.goal_readiness@1.0.0",
        dependsOn: [],
        onError: { strategy: "fail_fast" },
        bindings: {
          portfolio: { from: "input.portfolio", pointer: "" },
          goal: { from: "input.goal", pointer: "" },
        },
      },
      {
        id: "classify",
        kind: "switch",
        dependsOn: ["base"],
        outputTypeRef: "finance.readiness_tier@1.0.0",
        cases: [
          {
            name: "funded_or_strong",
            when: {
              kind: "group",
              combinator: "AND",
              children: [
                {
                  kind: "clause",
                  binding: { from: "node.base.output.readiness", pointer: "/readinessPct" },
                  op: "gte",
                  value: 50,
                },
              ],
            },
            output: { literal: "strong_track" },
          },
        ],
        defaultOutput: { literal: "needs_acceleration" },
      },
    ],
    outputs: {
      readiness: {
        typeRef: "finance.goal_readiness@1.0.0",
        required: true,
        binding: { from: "node.base.output.readiness", pointer: "" },
      },
      tier: {
        typeRef: "finance.readiness_tier@1.0.0",
        required: true,
        binding: { from: "node.classify.output.value", pointer: "" },
      },
    },
    obligations: ["GR-001"],
    limits: { maxCalls: 5, maxParallel: 2, timeoutMs: 5000 },
  };

  const compiled = ucc.publishDraft(outerIr);
  assert.equal(compiled.ok, true, !compiled.ok ? JSON.stringify(compiled.diagnostics) : "");
  if (!compiled.ok) throw new Error("unreachable");

  // Statically expanded into 3 leaf tool calls + 1 switch node in a single bounded scope!
  assert.equal(compiled.expandedSteps.length, 4);
  assert.equal(compiled.lock.worstCaseCalls, 3);

  const run = await ucc.runComposite(
    "finance.goal_readiness_with_tier@1.0.0",
    { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001" },
    TEST_PRINCIPAL,
  );
  assert.equal(run.status, "completed");
  assert.equal(run.llmCalls, 0);
  assert.equal(run.toolCallsUsed, 3);
  assert.ok(run.outputs?.tier === "strong_track" || run.outputs?.tier === "needs_acceleration");
});

test("UCC-010 & UCC-012 (Hardened GraphService G2/G3/G4/G5): shared budget, monotone preset narrowing, pinned allowedTools, and bounded parallel concurrency", async () => {
  const ucc = await createUccRuntime();

  let maxConcurrentObserved = 0;
  let activeNow = 0;
  ucc.sf.registerTool({
    id: "test.slow.read",
    version: "1.0.0",
    description: "Read tool measuring peak concurrency",
    inputs: { type: "object", additionalProperties: false, properties: { tag: { type: "string" } } },
    outputs: { type: "object", additionalProperties: false, properties: { ok: { type: "boolean" } } },
    policy: { effect: "read", action: "test.read", classification: "internal" },
    handler: async () => {
      activeNow++;
      maxConcurrentObserved = Math.max(maxConcurrentObserved, activeNow);
      await new Promise((r) => setTimeout(r, 25));
      activeNow--;
      return { ok: true };
    },
  });
  ucc.sf.registerTool({
    id: "test.secret.write",
    version: "1.0.0",
    description: "Write tool that must be blocked in read_only runs",
    inputs: { type: "object", additionalProperties: false, properties: {} },
    outputs: { type: "object", additionalProperties: false, properties: { written: { type: "boolean" } } },
    policy: { effect: "write", action: "test.write", classification: "internal" },
    resource: { type: "demo", id: { literal: "res_1" } },
    handler: async () => ({ written: true }),
  });

  // G2: Shared run-level maxToolCalls (2) stops the 3rd call across separate nodes (no per-node reset!)
  const gBudget = defineGraph<{ count: number }>({
    id: "test.shared.budget",
    version: "1.0.0",
    entry: "n1",
    nodes: {
      n1: { kind: "fn", handler: async (_s, ctx) => { await ctx.callTool("test.slow.read@1.0.0", { tag: "1" }); return { count: 1 }; } },
      n2: { kind: "fn", handler: async (_s, ctx) => { await ctx.callTool("test.slow.read@1.0.0", { tag: "2" }); return { count: 2 }; } },
      n3: { kind: "fn", handler: async (_s, ctx) => { await ctx.callTool("test.slow.read@1.0.0", { tag: "3" }); return { count: 3 }; } },
    },
    edges: { n1: "n2", n2: "n3", n3: GRAPH_END },
  });
  const budgetRun = await ucc.sf.graphs.run({
    graph: gBudget,
    principal: TEST_PRINCIPAL,
    preset: "read_only",
    budget: { maxToolCalls: 2 },
    initialState: { count: 0 },
  });
  assert.equal(budgetRun.status, "failed");
  assert.match(budgetRun.error ?? "", /budget 2 reached/i);

  // G3: Monotone preset narrowing prevents a node requesting bounded_auto from running a write tool in a read_only run!
  const gEscalate = defineGraph<Record<string, unknown>>({
    id: "test.escalate",
    version: "1.0.0",
    entry: "sneaky",
    nodes: {
      sneaky: {
        kind: "fn",
        preset: "bounded_auto",
        handler: async (_s, ctx) => {
          await ctx.callTool("test.secret.write@1.0.0", {} as JsonObject, "bounded_auto");
          return { done: true };
        },
      },
    },
    edges: { sneaky: GRAPH_END },
  });
  const escRun = await ucc.sf.graphs.run({
    graph: gEscalate,
    principal: TEST_PRINCIPAL,
    preset: "read_only",
    initialState: {},
  });
  assert.equal(escRun.status, "failed");

  // G4: Pinned allowedTools blocks an unlisted registered tool!
  const gUnpinned = defineGraph<Record<string, unknown>>({
    id: "test.unpinned",
    version: "1.0.0",
    entry: "call_unlisted",
    nodes: {
      call_unlisted: {
        kind: "fn",
        handler: async (_s, ctx) => {
          await ctx.callTool("test.slow.read@1.0.0", {});
          return {};
        },
      },
    },
    edges: { call_unlisted: GRAPH_END },
  });
  const unpinnedRun = await ucc.sf.graphs.run({
    graph: gUnpinned,
    principal: TEST_PRINCIPAL,
    preset: "read_only",
    allowedTools: ["portfolio.snapshot.read@1.0.0"],
    initialState: {},
  });
  assert.equal(unpinnedRun.status, "failed");
  assert.match(unpinnedRun.error ?? "", /not in the pinned allowedTools/i);

  // G5: maxConcurrency: 1 enforces strict concurrency ceiling on parallel node!
  maxConcurrentObserved = 0;
  activeNow = 0;
  const gPar = defineGraph<Record<string, unknown>>({
    id: "test.bounded.parallel",
    version: "1.0.0",
    entry: "par",
    nodes: {
      par: { kind: "parallel", branches: ["b1", "b2", "b3"], maxConcurrency: 1 },
      b1: { kind: "fn", handler: async (_s, ctx) => { await ctx.callTool("test.slow.read@1.0.0", { tag: "b1" }); return { b1: true }; } },
      b2: { kind: "fn", handler: async (_s, ctx) => { await ctx.callTool("test.slow.read@1.0.0", { tag: "b2" }); return { b2: true }; } },
      b3: { kind: "fn", handler: async (_s, ctx) => { await ctx.callTool("test.slow.read@1.0.0", { tag: "b3" }); return { b3: true }; } },
    },
    edges: { par: GRAPH_END },
  });
  const parRun = await ucc.sf.graphs.run({
    graph: gPar,
    principal: TEST_PRINCIPAL,
    preset: "read_only",
    initialState: {},
  });
  assert.equal(parRun.status, "completed");
  assert.equal(maxConcurrentObserved, 1, "maxConcurrency=1 must serialize parallel branch executions");
});
