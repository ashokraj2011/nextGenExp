import {
  digestJson,
  EphemeralPersistence,
  InMemoryArtifactStore,
  InMemoryMemoryRepository,
  SField,
  type ConfigDocument,
  type JsonObject,
  type Principal,
} from "@sfield/core";
import {
  compileComposition,
  lowerToSfieldGraph,
  SemanticTypeRegistry,
  UccCatalog,
  type CompiledComposition,
  type CompositionIR,
  type LoweredSfieldGraph,
} from "../../packages/composition";
import { fixtureGoalProgressProvider, type GoalProgressProvider } from "../../packages/goal-progress";
import { fixturePortfolioSnapshotProvider, type PortfolioSnapshotProvider } from "../../packages/portfolio-snapshot";

export const GOAL_READINESS_COMPOSITE_IR: CompositionIR = {
  schemaVersion: "cir/1",
  id: "finance.goal_readiness",
  version: "1.0.0",
  title: "Goal Readiness Composite",
  description: "Reads portfolio holdings and goal progress in parallel, then deterministically computes goal readiness with 0 LLM calls.",
  owner: "wealth-platform",
  declaredEffect: "read",
  inputs: {
    portfolio: { typeRef: "finance.portfolio_id@1.0.0", required: true },
    goal: { typeRef: "finance.goal_id@1.0.0", required: true },
  },
  nodes: [
    {
      id: "holdings",
      kind: "call",
      capabilityRef: "finance.portfolio.read@1.0.0",
      dependsOn: [],
      onError: { strategy: "fail_fast" },
      bindings: {
        portfolio: { from: "input.portfolio", pointer: "" },
      },
    },
    {
      id: "target",
      kind: "call",
      capabilityRef: "finance.goal.read@1.0.0",
      dependsOn: [],
      onError: { strategy: "fail_fast" },
      bindings: {
        goal: { from: "input.goal", pointer: "" },
      },
    },
    {
      id: "evaluate",
      kind: "call",
      capabilityRef: "finance.goal.evaluate@1.0.0",
      dependsOn: ["holdings", "target"],
      onError: { strategy: "fail_fast" },
      bindings: {
        snapshot: { from: "node.holdings.output.snapshot", pointer: "" },
        goal: { from: "node.target.output.goal", pointer: "" },
      },
    },
  ],
  outputs: {
    readiness: {
      typeRef: "finance.goal_readiness@1.0.0",
      required: true,
      binding: { from: "node.evaluate.output.readiness", pointer: "" },
    },
  },
  obligations: ["GR-001", "GR-002", "GR-003"],
  limits: {
    maxCalls: 3,
    maxParallel: 2,
    timeoutMs: 5_000,
  },
};

const UCC_SFIELD_CONFIG: ConfigDocument = {
  version: 1,
  models: {},
  connections: {},
  tools: {},
  agents: {},
};

export interface UccRunSummary {
  runId: string;
  ref: string;
  status: "completed" | "interrupted" | "failed";
  outputs?: Record<string, unknown>;
  error?: string;
  lockDigest: string;
  allowedTools: string[];
  toolCallsUsed: number;
  llmCalls: 0;
  totalDurationMs: number;
  degradedNodes: string[];
  checkpoints: Array<{
    checkpointId: string;
    nodeId: string;
    status: string;
    preset: string;
    durationMs: number;
    toolCalls: Array<{ toolRef: string; status: string; durationMs: number }>;
  }>;
}

export class UccRuntime {
  readonly types = new SemanticTypeRegistry();
  readonly catalog = new UccCatalog();
  private readonly lowered = new Map<string, LoweredSfieldGraph>();

  constructor(readonly sf: SField) {}

  registerLowered(compiled: CompiledComposition): LoweredSfieldGraph {
    const low = lowerToSfieldGraph(compiled);
    this.sf.graphs.register(low.graph);
    this.lowered.set(compiled.ref, low);
    return low;
  }

  compileDraft(ir: CompositionIR) {
    return compileComposition(ir, this.catalog, this.types);
  }

  publishDraft(ir: CompositionIR) {
    const res = this.compileDraft(ir);
    if (!res.ok) return res;
    this.catalog.publishComposite(res);
    this.registerLowered(res);
    return res;
  }

  catalogView() {
    return {
      semanticTypes: this.types.list().map((t) => ({
        ref: `${t.id}@${t.version}`,
        id: t.id,
        version: t.version,
        description: t.description,
        unit: t.unit,
        currency: t.currency,
        identityNamespace: t.identityNamespace,
        classification: t.classification,
      })),
      capabilities: this.catalog.list().map((e) => ({
        ref: e.ref,
        kind: e.manifest.kind,
        title: e.manifest.title,
        description: e.manifest.description,
        effect: e.manifest.effect,
        status: e.status,
        digest: e.digest,
        inputs: e.manifest.ports.inputs,
        outputs: e.manifest.ports.outputs,
        lock: e.compiled?.lock,
      })),
    };
  }

  async runComposite(
    ref: string,
    inputs: Record<string, unknown>,
    principal: Principal,
  ): Promise<UccRunSummary> {
    const entry = this.catalog.get(ref);
    if (!entry || entry.status !== "published" || !entry.compiled) {
      throw new Error(`Published composite "${ref}" not found in UCC catalog`);
    }
    const low = this.lowered.get(ref) ?? this.registerLowered(entry.compiled);
    const run = await this.sf.graphs.run({
      graph: low.graph,
      principal,
      preset: low.preset,
      budget: low.budget,
      allowedTools: low.allowedTools,
      initialState: {
        inputs,
        nodeOutputs: {},
      },
    });
    return {
      runId: run.runId,
      ref,
      status: run.status,
      ...(run.state.outputs ? { outputs: run.state.outputs } : {}),
      ...(run.error ? { error: run.error } : {}),
      lockDigest: entry.compiled.lock.canonicalDigest,
      allowedTools: low.allowedTools,
      toolCallsUsed: run.toolCallsUsed ?? 0,
      llmCalls: 0,
      totalDurationMs: run.totalDurationMs,
      degradedNodes: run.state.degradedNodes ?? [],
      checkpoints: run.checkpoints.map((cp) => ({
        checkpointId: cp.checkpointId,
        nodeId: cp.nodeId,
        status: cp.status,
        preset: cp.preset,
        durationMs: cp.durationMs,
        toolCalls: cp.toolCalls.map((tc) => ({
          toolRef: tc.toolRef,
          status: tc.status,
          durationMs: tc.durationMs,
        })),
      })),
    };
  }
}

export async function createUccRuntime(options?: {
  portfolios?: PortfolioSnapshotProvider;
  goals?: GoalProgressProvider;
}): Promise<UccRuntime> {
  const portfolios = options?.portfolios ?? fixturePortfolioSnapshotProvider;
  const goals = options?.goals ?? fixtureGoalProgressProvider;

  const artifacts = new InMemoryArtifactStore();
  const memory = new InMemoryMemoryRepository();
  const persistence = new EphemeralPersistence({ artifacts, memory });

  const sf = await SField.create({
    deployment: "ephemeral",
    config: UCC_SFIELD_CONFIG,
    persistence,
    artifacts,
    memory,
    authorizer: {
      async authorize({ principal, action, effect, resource, argumentsDigest, runId }) {
        const hasRunnerRole = principal.roles.includes("ucc-runner") || principal.roles.includes("operator");
        const allowed = hasRunnerRole && (effect === "read" || principal.roles.includes("operator"));
        if (!allowed) {
          return {
            decision: "deny",
            code: "UCC_ACCESS_DENIED",
            reason: `Principal "${principal.subjectId}" lacks required UCC role for ${effect} action "${action}".`,
          };
        }
        return {
          decision: "allow",
          evidenceId: "ucc_auth_" + digestJson({
            runId,
            tenantId: principal.tenantId,
            subjectId: principal.subjectId,
            action,
            effect,
            resourceType: resource.type,
            resourceId: String(resource.id),
            argumentsDigest,
          } as JsonObject).replace(/^sha256:/, "").slice(0, 24),
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        };
      },
    },
  });

  // Register real governed sfield tools backing the UCC vertical slice
  sf.registerTool({
    id: "portfolio.snapshot.read",
    version: "1.0.0",
    description: "Read verified portfolio cash, equity, and fixed-income balances in USD cents.",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["mid"],
      properties: { mid: { type: "string" } },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["currency", "cashCents", "equityCents", "fixedIncomeCents"],
      properties: {
        currency: { type: "string" },
        asOf: { type: "string" },
        cashCents: { type: "integer" },
        equityCents: { type: "integer" },
        fixedIncomeCents: { type: "integer" },
      },
    },
    policy: { effect: "read", action: "portfolio.read", classification: "confidential" },
    handler: async (inputs: JsonObject) => {
      const mid = String(inputs.mid ?? "");
      const snap = await portfolios.read(mid);
      if (!snap) throw new Error(`Portfolio snapshot not found for MID "${mid}"`);
      return {
        currency: snap.currency,
        asOf: snap.asOf,
        cashCents: snap.cashCents,
        equityCents: snap.equityCents,
        fixedIncomeCents: snap.fixedIncomeCents,
      };
    },
  });

  sf.registerTool({
    id: "goal.progress.read",
    version: "1.0.0",
    description: "Read verified home savings goal target and saved balance in USD cents.",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["mid"],
      properties: { mid: { type: "string" } },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["goalId", "currency", "targetCents", "savedCents"],
      properties: {
        goalId: { type: "string" },
        currency: { type: "string" },
        targetCents: { type: "integer" },
        savedCents: { type: "integer" },
        monthlyContributionCents: { type: "integer" },
      },
    },
    policy: { effect: "read", action: "goal.read", classification: "confidential" },
    handler: async (inputs: JsonObject) => {
      const mid = String(inputs.mid ?? "");
      const gp = await goals.read(mid);
      if (!gp) throw new Error(`Goal progress not found for MID "${mid}"`);
      const latestSaved = gp.history.at(-1)?.savedCents ?? 0;
      return {
        goalId: gp.goalId,
        currency: gp.currency,
        targetCents: gp.targetCents,
        savedCents: latestSaved,
        monthlyContributionCents: gp.monthlyContributionCents ?? 0,
      };
    },
  });

  sf.registerTool({
    id: "goal.readiness.evaluate",
    version: "1.0.0",
    description: "Deterministically evaluate goal gap (GR-001), readiness percentage, and cash coverage in USD cents.",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["snapshot", "goal"],
      properties: {
        snapshot: {
          type: "object",
          additionalProperties: false,
          required: ["currency", "cashCents", "equityCents", "fixedIncomeCents"],
          properties: {
            currency: { type: "string" },
            asOf: { type: "string" },
            cashCents: { type: "integer" },
            equityCents: { type: "integer" },
            fixedIncomeCents: { type: "integer" },
          },
        },
        goal: {
          type: "object",
          additionalProperties: false,
          required: ["goalId", "currency", "targetCents", "savedCents"],
          properties: {
            goalId: { type: "string" },
            currency: { type: "string" },
            targetCents: { type: "integer" },
            savedCents: { type: "integer" },
            monthlyContributionCents: { type: "integer" },
          },
        },
      },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["currency", "targetCents", "savedCents", "gapCents", "readinessPct", "totalPortfolioCents", "cashCoveragePct", "status"],
      properties: {
        currency: { type: "string" },
        targetCents: { type: "integer" },
        savedCents: { type: "integer" },
        gapCents: { type: "integer" },
        readinessPct: { type: "number" },
        totalPortfolioCents: { type: "integer" },
        cashCoveragePct: { type: "number" },
        status: { type: "string" },
      },
    },
    policy: { effect: "read", action: "goal.evaluate", classification: "confidential" },
    handler: async (inputs: JsonObject) => {
      const snap = (inputs.snapshot ?? {}) as Record<string, number | string>;
      const goal = (inputs.goal ?? {}) as Record<string, number | string>;
      const targetCents = Number(goal.targetCents ?? 0);
      const savedCents = Number(goal.savedCents ?? 0);
      const cashCents = Number(snap.cashCents ?? 0);
      const equityCents = Number(snap.equityCents ?? 0);
      const fixedIncomeCents = Number(snap.fixedIncomeCents ?? 0);
      const totalPortfolioCents = cashCents + equityCents + fixedIncomeCents;
      const gapCents = Math.max(0, targetCents - savedCents);
      const readinessPct = targetCents > 0 ? Math.min(100, Math.round((savedCents / targetCents) * 1000) / 10) : 100;
      const cashCoveragePct = gapCents > 0 ? Math.min(100, Math.round((cashCents / gapCents) * 1000) / 10) : 100;
      const status = gapCents === 0 ? "funded" : readinessPct >= 60 ? "on_track" : "needs_boost";
      return {
        currency: String(goal.currency ?? snap.currency ?? "USD"),
        targetCents,
        savedCents,
        gapCents,
        readinessPct,
        totalPortfolioCents,
        cashCoveragePct,
        status,
      };
    },
  });

  const ucc = new UccRuntime(sf);

  // Register canonical semantic types (smass-aligned LEGO connectors)
  ucc.types.register({
    id: "finance.portfolio_id",
    version: "1.0.0",
    description: "Synthetic customer portfolio identifier (MID)",
    jsonSchema: { type: "string" },
    identityNamespace: "finance.portfolio",
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  ucc.types.register({
    id: "finance.goal_id",
    version: "1.0.0",
    description: "Synthetic customer goal lookup identifier (MID)",
    jsonSchema: { type: "string" },
    identityNamespace: "finance.goal",
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  ucc.types.register({
    id: "finance.portfolio_snapshot",
    version: "1.0.0",
    description: "Verified portfolio snapshot balances in USD cents",
    jsonSchema: {
      type: "object",
      required: ["currency", "cashCents", "equityCents", "fixedIncomeCents"],
      properties: {
        currency: { type: "string" },
        asOf: { type: "string" },
        cashCents: { type: "integer" },
        equityCents: { type: "integer" },
        fixedIncomeCents: { type: "integer" },
      },
    },
    currency: "USD",
    unit: "cents",
    classification: "confidential",
    compatibleFrom: [],
    adapters: [],
  });
  ucc.types.register({
    id: "finance.goal_progress",
    version: "1.0.0",
    description: "Verified savings goal progress in USD cents",
    jsonSchema: {
      type: "object",
      required: ["goalId", "currency", "targetCents", "savedCents"],
      properties: {
        goalId: { type: "string" },
        currency: { type: "string" },
        targetCents: { type: "integer" },
        savedCents: { type: "integer" },
        monthlyContributionCents: { type: "integer" },
      },
    },
    currency: "USD",
    unit: "cents",
    classification: "confidential",
    compatibleFrom: [],
    adapters: [],
  });
  ucc.types.register({
    id: "finance.goal_readiness",
    version: "1.0.0",
    description: "Computed goal readiness summary in USD cents",
    jsonSchema: {
      type: "object",
      required: ["currency", "targetCents", "savedCents", "gapCents", "readinessPct", "status"],
      properties: {
        currency: { type: "string" },
        targetCents: { type: "integer" },
        savedCents: { type: "integer" },
        gapCents: { type: "integer" },
        readinessPct: { type: "number" },
        totalPortfolioCents: { type: "integer" },
        cashCoveragePct: { type: "number" },
        status: { type: "string" },
      },
    },
    currency: "USD",
    unit: "cents",
    classification: "confidential",
    compatibleFrom: [],
    adapters: [],
  });

  // Register UCC/1 atomic operation manifests
  ucc.catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "finance.portfolio.read",
    version: "1.0.0",
    kind: "operation",
    title: "Read Portfolio Snapshot",
    description: "Retrieve verified holdings and available cash in USD cents for an authorized portfolio.",
    owner: "finance-platform",
    visibility: "tenant",
    semanticTags: ["finance", "portfolio", "holdings", "cash"],
    effect: "read",
    ports: {
      inputs: { portfolio: { typeRef: "finance.portfolio_id@1.0.0", required: true } },
      outputs: { snapshot: { typeRef: "finance.portfolio_snapshot@1.0.0", required: true } },
    },
    behavior: {
      deterministic: false,
      idempotency: "read_only",
      consistency: "source_defined",
      errors: ["NOT_FOUND", "ACCESS_DENIED"],
    },
    implementation: {
      kind: "sfield_tool",
      ref: "portfolio.snapshot.read@1.0.0",
      inputMap: { mid: { from: "input.portfolio", pointer: "" } },
      outputMap: { snapshot: { from: "result", pointer: "" } },
    },
    obligations: [
      { id: "PORT-001", statement: "Result belongs to the authorized portfolio.", verification: ["contract", "authorization"], hardSecurity: true },
      { id: "PORT-002", statement: "Monetary values retain declared USD cents units.", verification: ["contract", "property"], hardSecurity: false },
    ],
  });

  ucc.catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "finance.goal.read",
    version: "1.0.0",
    kind: "operation",
    title: "Read Goal Progress",
    description: "Retrieve verified savings goal target and saved amount in USD cents.",
    owner: "finance-platform",
    visibility: "tenant",
    semanticTags: ["finance", "goal", "savings"],
    effect: "read",
    ports: {
      inputs: { goal: { typeRef: "finance.goal_id@1.0.0", required: true } },
      outputs: { goal: { typeRef: "finance.goal_progress@1.0.0", required: true } },
    },
    behavior: {
      deterministic: false,
      idempotency: "read_only",
      consistency: "source_defined",
      errors: ["NOT_FOUND", "ACCESS_DENIED"],
    },
    implementation: {
      kind: "sfield_tool",
      ref: "goal.progress.read@1.0.0",
      inputMap: { mid: { from: "input.goal", pointer: "" } },
      outputMap: { goal: { from: "result", pointer: "" } },
    },
    obligations: [
      { id: "GOAL-001", statement: "Saved balance reflects verified goal history.", verification: ["contract"], hardSecurity: false },
    ],
  });

  ucc.catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "finance.goal.evaluate",
    version: "1.0.0",
    kind: "operation",
    title: "Evaluate Goal Readiness",
    description: "Pure deterministic calculation of goal gap (max(0, target - saved)), readiness %, and cash coverage.",
    owner: "finance-platform",
    visibility: "tenant",
    semanticTags: ["finance", "goal", "readiness", "pure"],
    effect: "read",
    ports: {
      inputs: {
        snapshot: { typeRef: "finance.portfolio_snapshot@1.0.0", required: true },
        goal: { typeRef: "finance.goal_progress@1.0.0", required: true },
      },
      outputs: {
        readiness: { typeRef: "finance.goal_readiness@1.0.0", required: true },
      },
    },
    behavior: {
      deterministic: true,
      idempotency: "read_only",
      consistency: "strong",
      errors: [],
    },
    implementation: {
      kind: "sfield_tool",
      ref: "goal.readiness.evaluate@1.0.0",
      inputMap: {
        snapshot: { from: "input.snapshot", pointer: "" },
        goal: { from: "input.goal", pointer: "" },
      },
      outputMap: { readiness: { from: "result", pointer: "" } },
    },
    obligations: [
      { id: "GR-001", statement: "Goal gap equals max(0, target minus verified saved amount) in USD cents.", verification: ["contract", "property"], hardSecurity: false },
      { id: "GR-003", statement: "Read-only readiness evaluation never initiates funding.", verification: ["authorization"], hardSecurity: true },
    ],
  });

  // Compile & publish the P1-P2 Vertical Slice composite (`finance.goal_readiness@1.0.0`)
  const compiled = ucc.publishDraft(GOAL_READINESS_COMPOSITE_IR);
  if (!compiled.ok) {
    throw new Error(`Failed to compile built-in UCC vertical slice: ${compiled.diagnostics.map((d) => d.message).join("; ")}`);
  }

  return ucc;
}
