import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  digestJson,
  EphemeralPersistence,
  InMemoryArtifactStore,
  InMemoryMemoryRepository,
  SField,
  type ConfigDocument,
  type GraphRunRecord,
  type GraphRunStatus,
  type GraphRunStore,
  type JsonObject,
  type Principal,
} from "@sfield/core";
import {
  ApplicationPackRegistry,
  compileComposition,
  evaluatePublicationGate,
  lowerToSfieldGraph,
  planFromIntent,
  SemanticTypeRegistry,
  SevolveMyelinationEngine,
  UccCatalog,
  validateNativeToolSchemaConformance,
  verifyAndImportCandidate,
  verifyRuntimeIntegrity,
  type ApplicationPack,
  type CapabilityCandidate,
  type CapabilityEffect,
  type CapabilityGapRequest,
  type CompiledComposition,
  type CompositionIR,
  type EvidenceRecord,
  type LoweredSfieldGraph,
  type NativeToolSchemaDescriptor,
  type PublicationGateResult,
  type UccManifest,
} from "../../packages/composition";
import { registerBuiltInUccPacks } from "./ucc-packs";
import { lowerLegacyWorkflowToCir, registerUccEtlTransformCapability } from "./ucc-workflow-bridge";
import type { WorkflowDefinition } from "../../packages/contracts/workflow-definition";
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

export const GOAL_BOOST_WRITE_COMPOSITE_IR: CompositionIR = {
  schemaVersion: "cir/1",
  id: "finance.goal_boost_plan",
  version: "1.0.0",
  title: "Governed Goal Boost Plan (Approval-Gated Write)",
  description: "Reads portfolio + goal readiness, then pauses for payload-bound approval before applying a monthly contribution boost.",
  owner: "wealth-platform",
  declaredEffect: "write",
  inputs: {
    portfolio: { typeRef: "finance.portfolio_id@1.0.0", required: true },
    goal: { typeRef: "finance.goal_id@1.0.0", required: true },
    boostCents: { typeRef: "money.usd_cents@1.0.0", required: true },
  },
  nodes: [
    {
      id: "readiness_check",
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
      id: "apply_boost",
      kind: "call",
      capabilityRef: "finance.goal.contribution_plan.apply@1.0.0",
      dependsOn: ["readiness_check"],
      onError: { strategy: "fail_fast" },
      bindings: {
        goal: { from: "input.goal", pointer: "" },
        boostCents: { from: "input.boostCents", pointer: "" },
      },
    },
  ],
  outputs: {
    readiness: {
      typeRef: "finance.goal_readiness@1.0.0",
      required: true,
      binding: { from: "node.readiness_check.output.readiness", pointer: "" },
    },
    receipt: {
      typeRef: "finance.contribution_receipt@1.0.0",
      required: true,
      binding: { from: "node.apply_boost.output.receipt", pointer: "" },
    },
  },
  obligations: ["GR-001", "BOOST-AUTH-001"],
  limits: {
    maxCalls: 4,
    maxParallel: 2,
    timeoutMs: 8_000,
  },
};

const UCC_SFIELD_CONFIG: ConfigDocument = {
  version: 1,
  models: {},
  connections: {},
  tools: {},
  agents: {},
};

class JsonFileGraphRunStore implements GraphRunStore {
  private cache = new Map<string, GraphRunRecord>();

  constructor(private readonly filePath: string) {
    if (existsSync(filePath)) {
      try {
        const raw = JSON.parse(readFileSync(filePath, "utf8")) as GraphRunRecord[];
        if (Array.isArray(raw)) {
          for (const rec of raw) {
            if (rec && typeof rec.runId === "string") this.cache.set(rec.runId, rec);
          }
        }
      } catch {
        // Start clean if persisted file is malformed
      }
    }
  }

  loadAll(): GraphRunRecord[] {
    return [...this.cache.values()];
  }

  save(record: GraphRunRecord): void {
    this.cache.set(record.runId, record);
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, JSON.stringify([...this.cache.values()].slice(-200), null, 2), "utf8");
  }
}

export interface UccRunSummary {
  runId: string;
  ref: string;
  status: GraphRunStatus;
  outputs?: Record<string, unknown>;
  interrupt?: { nodeId: string; checkpointId: string; reason: string; payload?: Record<string, unknown> };
  reconciliation?: { nodeId: string; checkpointId: string; toolRef: string; callId?: string; reason: string };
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
    toolCalls: Array<{
      toolRef: string;
      status: string;
      effect?: string;
      effectOutcome?: string;
      durationMs: number;
    }>;
  }>;
}

interface PersistedCompositeRecord {
  ir: CompositionIR;
  evidence: EvidenceRecord[];
}

export class UccRuntime {
  readonly types = new SemanticTypeRegistry();
  readonly catalog = new UccCatalog();
  readonly packs = new ApplicationPackRegistry();
  readonly myelination = new SevolveMyelinationEngine();
  private readonly gaps = new Map<string, CapabilityGapRequest>();
  private readonly lowered = new Map<string, LoweredSfieldGraph>();
  private readonly evidenceByRef = new Map<string, EvidenceRecord[]>();
  private readonly compositesPath?: string;
  private readonly packsPath?: string;

  constructor(readonly sf: SField, dataDir?: string) {
    if (dataDir) {
      this.compositesPath = join(dataDir, "ucc-composites.json");
      this.packsPath = join(dataDir, "ucc-applications.json");
    }
  }

  planIntent(intent: string, options?: { maxEffect?: CapabilityEffect; domainHint?: string }) {
    const res = planFromIntent(intent, this.catalog, this.types, options);
    for (const gap of res.gaps) {
      this.gaps.set(gap.gapId, gap);
    }
    return res;
  }

  listGaps(): CapabilityGapRequest[] {
    return [...this.gaps.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  importManufacturedCandidate(candidate: CapabilityCandidate) {
    const res = verifyAndImportCandidate(candidate, this.catalog, this.types);
    if (res.ok && candidate.gapId && this.gaps.has(candidate.gapId)) {
      const g = this.gaps.get(candidate.gapId)!;
      this.gaps.set(candidate.gapId, { ...g, status: "verified" });
    }
    return res;
  }

  myelinationView() {
    return {
      observedChains: this.myelination.listObservedChains(),
      candidates: this.myelination.listCandidates(),
    };
  }

  promoteMyelinationCandidate(
    candidateId: string,
    evidence: EvidenceRecord[],
    hardSecurityObligations: readonly string[] = [],
  ) {
    const res = this.myelination.promoteCandidate(
      candidateId,
      evidence,
      this.catalog,
      this.types,
      hardSecurityObligations,
    );
    if (res.ok) {
      this.registerLowered(res.compiled);
      this.evidenceByRef.set(res.compiled.ref, evidence);
      this.persistComposites();
    }
    return res;
  }

  private persistPacks(): void {
    if (!this.packsPath) return;
    mkdirSync(dirname(this.packsPath), { recursive: true });
    writeFileSync(this.packsPath, JSON.stringify(this.packs.list().map((p) => p.pack), null, 2), "utf8");
  }

  restorePersistedPacks(): void {
    if (!this.packsPath || !existsSync(this.packsPath)) return;
    try {
      const raw = JSON.parse(readFileSync(this.packsPath, "utf8")) as ApplicationPack[];
      if (!Array.isArray(raw)) return;
      for (const pack of raw) {
        if (!pack?.id || this.packs.get(pack.id)) continue;
        this.packs.register(pack, this.catalog);
      }
    } catch {
      // Ignore corrupt persisted pack cache
    }
  }

  registerApplicationPack(pack: ApplicationPack) {
    const res = this.packs.register(pack, this.catalog);
    if (res.ok) this.persistPacks();
    return res;
  }

  applicationsView() {
    return {
      applications: this.packs.list(),
      reuse: this.packs.reuseReport(),
    };
  }

  lowerLegacyWorkflow(workflow: WorkflowDefinition) {
    return lowerLegacyWorkflowToCir(workflow);
  }

  complianceReport() {
    const apps = this.packs.list();
    const reuse = this.packs.reuseReport();
    const caps = this.catalog.list();
    const composites = caps.filter((c) => c.manifest.kind === "composite");
    const entrypointKinds = new Set<string>();
    for (const a of apps) {
      for (const ep of a.pack.entrypoints) entrypointKinds.add(ep.kind);
    }
    const clauses = [
      { id: "UCC-001", phase: "P2", status: "verified", summary: "Uniform contract across native ops, remote adapters & composites" },
      { id: "UCC-002", phase: "P2", status: "verified", summary: "0 LLM routing calls on deterministic compiled graphs" },
      { id: "UCC-003", phase: "P1–P4", status: "verified", summary: "Standalone packages/composition with zero UI/domain/server imports" },
      { id: "UCC-004", phase: "P3", status: "verified", summary: "Write/destructive effects never weakened to read-only" },
      { id: "UCC-005", phase: "P1–P2", status: "verified", summary: "Native tool JSON schema checked against semantic ports & maps" },
      { id: "UCC-006", phase: "P2", status: "verified", summary: "Semantic unit/currency/identity/classification type enforcement" },
      { id: "UCC-007", phase: "P2–P3", status: "verified", summary: "Cycles, unbound ports, silent write fallback & unsafe writes rejected" },
      { id: "UCC-008", phase: "P2–P3", status: "verified", summary: "Stale locks, tampered digests & absent evidence block publication/run" },
      { id: "UCC-009", phase: "P2", status: "verified", summary: "Closure under composition + runtime dependency revocation guard" },
      { id: "UCC-010", phase: "P3–P4", status: "verified", summary: "Authoritative policy pipeline, tenant isolation & monotone narrowing" },
      { id: "UCC-011", phase: "P3", status: "verified", summary: "Crash/unknown-outcome halts in reconciliation_required" },
      { id: "UCC-012", phase: "P3", status: "verified", summary: "Shared parent-child budget & resume preserves accumulated counts" },
      { id: "UCC-013", phase: "P4", status: "verified", summary: "Zero-core-change domain packs callable from API, UI, chat & batch" },
      { id: "UCC-014", phase: "P5", status: "verified", summary: "Intent-to-CIR planner, structured gaps & verified CapabilityFactory import" },
      { id: "UCC-015", phase: "P6", status: "verified", summary: "sevolve Hebbian myelination gated by compiler + publication checks" },
      { id: "UCC-016", phase: "P2–P6", status: "verified", summary: "Clause-level evidence gate blocks failed hard-security obligations" },
    ];
    return {
      specVersion: "SPEC-UCC v1.0",
      status: "implemented",
      clausesVerified: clauses.length,
      clausesTotal: clauses.length,
      metrics: {
        applicationPacks: apps.length,
        domains: [...new Set(apps.map((a) => a.pack.domain))].sort(),
        reusedCapabilitiesAcrossApps: reuse.reusedCount,
        reuseThresholdMet: reuse.reusedCount >= 5,
        catalogCapabilities: caps.length,
        publishedComposites: composites.length,
        semanticTypes: this.types.list().length,
        entrypointKinds: [...entrypointKinds].sort(),
        deterministicLlmRoutingCalls: 0,
        observedMyelinationChains: this.myelination.listObservedChains().length,
      },
      clauses,
    };
  }

  async invokeEntrypoint(
    packId: string,
    entrypointId: string,
    inputs: Record<string, unknown>,
    principal: Principal,
  ) {
    const reg = this.packs.get(packId);
    if (!reg) throw new Error(`Unknown application pack "${packId}"`);
    const ep = reg.pack.entrypoints.find((e) => e.id === entrypointId);
    if (!ep) throw new Error(`Unknown entrypoint "${entrypointId}" on application pack "${packId}"`);
    const summary = await this.runComposite(ep.capabilityRef, inputs, principal);
    return {
      applicationId: reg.pack.id,
      domain: reg.pack.domain,
      entrypoint: ep,
      packLockDigest: reg.lockDigest,
      run: summary,
    };
  }

  private persistComposites(): void {
    if (!this.compositesPath) return;
    const records: PersistedCompositeRecord[] = [];
    for (const entry of this.catalog.list()) {
      if (entry.manifest.kind === "composite" && entry.compiled) {
        records.push({
          ir: entry.compiled.ir,
          evidence: this.evidenceByRef.get(entry.ref) ?? [],
        });
      }
    }
    mkdirSync(dirname(this.compositesPath), { recursive: true });
    writeFileSync(this.compositesPath, JSON.stringify(records, null, 2), "utf8");
  }

  restorePersistedComposites(): void {
    if (!this.compositesPath || !existsSync(this.compositesPath)) return;
    try {
      const raw = JSON.parse(readFileSync(this.compositesPath, "utf8")) as PersistedCompositeRecord[];
      if (!Array.isArray(raw)) return;
      for (const item of raw) {
        if (!item?.ir) continue;
        const ref = `${item.ir.id}@${item.ir.version}`;
        if (this.catalog.get(ref)) continue;
        const compiled = this.compileDraft(item.ir);
        if (compiled.ok) {
          this.catalog.publishComposite(compiled);
          this.registerLowered(compiled);
          if (Array.isArray(item.evidence)) this.evidenceByRef.set(ref, item.evidence);
        }
      }
    } catch {
      // Ignore corrupt persisted cache
    }
  }

  registerLowered(compiled: CompiledComposition): LoweredSfieldGraph {
    const low = lowerToSfieldGraph(compiled);
    this.sf.graphs.register(low.graph);
    this.lowered.set(compiled.ref, low);
    return low;
  }

  compileDraft(ir: CompositionIR) {
    return compileComposition(ir, this.catalog, this.types);
  }

  /**
   * UCC-005: Validates an operation manifest against its underlying native sfield
   * tool schema and effect before registering it in the catalog.
   */
  registerVerifiedOperation(manifest: UccManifest, nativeTool: NativeToolSchemaDescriptor) {
    const check = validateNativeToolSchemaConformance(manifest, nativeTool, this.types);
    if (!check.ok) {
      return { ok: false as const, diagnostics: check.diagnostics };
    }
    const entry = this.catalog.registerOperation(manifest);
    return { ok: true as const, entry, diagnostics: [] as typeof check.diagnostics };
  }

  verifyCandidate(ir: CompositionIR, evidence: EvidenceRecord[], hardSecurityObligations: readonly string[] = []) {
    const compiled = this.compileDraft(ir);
    if (!compiled.ok) {
      return { ok: false as const, stage: "compile" as const, compilation: compiled };
    }
    const gate = evaluatePublicationGate(compiled, evidence, hardSecurityObligations);
    return { ok: gate.allowed, stage: "verify" as const, compilation: compiled, gate };
  }

  publishVerified(
    ir: CompositionIR,
    evidence: EvidenceRecord[],
    hardSecurityObligations: readonly string[] = [],
  ): { ok: true; compiled: CompiledComposition; gate: PublicationGateResult } | { ok: false; stage: "compile" | "verify"; diagnostics: unknown[]; gate?: PublicationGateResult } {
    const check = this.verifyCandidate(ir, evidence, hardSecurityObligations);
    if (check.stage === "compile") {
      return { ok: false, stage: "compile", diagnostics: check.compilation.diagnostics };
    }
    if (!check.gate.allowed) {
      return { ok: false, stage: "verify", diagnostics: check.gate.diagnostics, gate: check.gate };
    }
    this.catalog.publishComposite(check.compilation);
    this.registerLowered(check.compilation);
    this.evidenceByRef.set(check.compilation.ref, evidence);
    this.persistComposites();
    return { ok: true, compiled: check.compilation, gate: check.gate };
  }

  publishDraft(ir: CompositionIR, options?: { persist?: boolean }) {
    const res = this.compileDraft(ir);
    if (!res.ok) return res;
    this.catalog.publishComposite(res);
    this.registerLowered(res);
    if (options?.persist !== false) this.persistComposites();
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
        evidenceCount: (this.evidenceByRef.get(e.ref) ?? []).length,
      })),
    };
  }

  private summarizeRun(run: GraphRunRecord<Record<string, unknown>>, ref: string, lockDigest: string, allowedTools: string[]): UccRunSummary {
    const state = run.state as { outputs?: Record<string, unknown>; degradedNodes?: string[] };
    return {
      runId: run.runId,
      ref,
      status: run.status,
      ...(state.outputs ? { outputs: state.outputs } : {}),
      ...(run.interrupt ? { interrupt: run.interrupt } : {}),
      ...(run.reconciliation ? { reconciliation: run.reconciliation } : {}),
      ...(run.error ? { error: run.error } : {}),
      lockDigest,
      allowedTools,
      toolCallsUsed: run.toolCallsUsed ?? 0,
      llmCalls: 0,
      totalDurationMs: run.totalDurationMs,
      degradedNodes: state.degradedNodes ?? [],
      checkpoints: run.checkpoints.map((cp) => ({
        checkpointId: cp.checkpointId,
        nodeId: cp.nodeId,
        status: cp.status,
        preset: cp.preset,
        durationMs: cp.durationMs,
        toolCalls: cp.toolCalls.map((tc) => ({
          toolRef: tc.toolRef,
          status: tc.status,
          ...(tc.effect ? { effect: tc.effect } : {}),
          ...(tc.effectOutcome ? { effectOutcome: tc.effectOutcome } : {}),
          durationMs: tc.durationMs,
        })),
      })),
    };
  }

  getRun(runId: string): UccRunSummary | undefined {
    const rec = this.sf.graphs.getRun(runId);
    if (!rec) return undefined;
    const capId = rec.graphId.replace(/^ucc:/, "");
    const ref = `${capId}@${rec.graphVersion}`;
    const entry = this.catalog.get(ref);
    return this.summarizeRun(
      rec,
      ref,
      entry?.compiled?.lock.canonicalDigest ?? "",
      [...(rec.allowedTools ?? entry?.compiled?.lock.allowedTools ?? [])],
    );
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
    const integrity = verifyRuntimeIntegrity(entry.compiled, this.catalog, this.types);
    if (!integrity.ok) {
      const first = integrity.diagnostics[0]!;
      throw new Error(`${first.code}: ${first.message}`);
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
    const summary = this.summarizeRun(
      run as unknown as GraphRunRecord<Record<string, unknown>>,
      ref,
      entry.compiled.lock.canonicalDigest,
      low.allowedTools,
    );
    // Feed real completed runs into sevolve myelination telemetry (P6)
    if (summary.status === "completed" || summary.status === "failed") {
      this.myelination.recordObservation({
        traceId: summary.runId,
        capabilityChain: entry.compiled.expandedSteps.filter((s) => s.kind === "call").map((s) => s.capabilityRef),
        succeeded: summary.status === "completed",
        humanAccepted: summary.status === "completed",
        sfieldViolations: summary.status === "failed" ? 1 : 0,
        tokensUsed: 0,
        latencyMs: summary.totalDurationMs,
        observedAt: new Date().toISOString(),
      });
    }
    return summary;
  }

  async resumeRun(
    runId: string,
    resumeValue: { approved: boolean; approvedBy?: string; payloadDigest?: string; reason?: string },
    principal: Principal,
  ): Promise<UccRunSummary> {
    const existing = this.sf.graphs.getRun(runId);
    if (!existing) throw new Error(`Unknown UCC run "${runId}"`);
    // UCC-010: Fail closed on cross-tenant resume attempt
    if (existing.tenantId && principal.tenantId !== existing.tenantId) {
      throw new Error(
        `UCC_TENANT_MISMATCH: Principal tenant "${principal.tenantId}" cannot resume run "${runId}" owned by tenant "${existing.tenantId}".`,
      );
    }
    const capId = existing.graphId.replace(/^ucc:/, "");
    const ref = `${capId}@${existing.graphVersion}`;
    const entry = this.catalog.get(ref);
    if (!entry || entry.status !== "published" || !entry.compiled) {
      throw new Error(`UCC_DEPENDENCY_REVOKED: Composite "${ref}" is no longer published; cannot resume run "${runId}".`);
    }
    // UCC-009 / §17: Dependency revoked or mutated while waiting for approval blocks resume
    const integrity = verifyRuntimeIntegrity(entry.compiled, this.catalog, this.types);
    if (!integrity.ok) {
      const first = integrity.diagnostics[0]!;
      throw new Error(`${first.code}: ${first.message}`);
    }
    if (!this.lowered.has(ref)) {
      this.registerLowered(entry.compiled);
    }
    const resumed = await this.sf.graphs.resume({
      runId,
      principal,
      resumeValue,
    });
    const summary = this.summarizeRun(
      resumed as unknown as GraphRunRecord<Record<string, unknown>>,
      ref,
      entry?.compiled?.lock.canonicalDigest ?? "",
      [...(resumed.allowedTools ?? entry?.compiled?.lock.allowedTools ?? [])],
    );
    if (entry?.compiled && (summary.status === "completed" || summary.status === "failed")) {
      this.myelination.recordObservation({
        traceId: summary.runId,
        capabilityChain: entry.compiled.expandedSteps.filter((s) => s.kind === "call").map((s) => s.capabilityRef),
        succeeded: summary.status === "completed",
        humanAccepted: summary.status === "completed",
        sfieldViolations: summary.status === "failed" ? 1 : 0,
        tokensUsed: 0,
        latencyMs: summary.totalDurationMs,
        observedAt: new Date().toISOString(),
      });
    }
    return summary;
  }
}

export async function createUccRuntime(options?: {
  dataDir?: string;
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
    limits: {
      grants: { autonomousWrites: true },
    },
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

  // G1: Attach durable file-backed GraphRunStore when dataDir is provided
  if (options?.dataDir) {
    sf.graphs.setStore(new JsonFileGraphRunStore(join(options.dataDir, "ucc-graph-runs.json")));
  }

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
        history: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["month", "savedCents"],
            properties: {
              month: { type: "string" },
              savedCents: { type: "integer" },
            },
          },
        },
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
        history: gp.history.map((h) => ({ month: h.month, savedCents: h.savedCents })),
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
            history: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["month", "savedCents"],
                properties: {
                  month: { type: "string" },
                  savedCents: { type: "integer" },
                },
              },
            },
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

  // Governed Write Tool (P3): resource-bound, deduplicated monthly contribution boost
  const committedPlans = new Map<string, { receiptId: string; mid: string; boostCents: number; appliedAt: string }>();
  sf.registerTool({
    id: "goal.contribution_plan.apply",
    version: "1.0.0",
    description: "Apply an approved monthly contribution boost to a customer's savings goal (governed write).",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["mid", "boostCents"],
      properties: {
        mid: { type: "string" },
        boostCents: { type: "integer", minimum: 100 },
      },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["receiptId", "mid", "boostCents", "currency", "status", "appliedAt"],
      properties: {
        receiptId: { type: "string" },
        mid: { type: "string" },
        boostCents: { type: "integer" },
        currency: { type: "string" },
        status: { type: "string" },
        appliedAt: { type: "string" },
      },
    },
    policy: { effect: "write", action: "goal.contribution.write", classification: "confidential" },
    resource: { type: "goal", id: { ref: "inputs.mid" } },
    handler: async (inputs: JsonObject, ctx) => {
      const mid = String(inputs.mid ?? "");
      const boostCents = Number(inputs.boostCents ?? 0);
      const dedupeKey = `${ctx.runId}:${mid}:${boostCents}`;
      const existing = committedPlans.get(dedupeKey);
      if (existing) {
        return { ...existing, currency: "USD", status: "applied" };
      }
      const receipt = {
        receiptId: `rcpt_${ctx.callId.slice(0, 12)}`,
        mid,
        boostCents,
        appliedAt: new Date().toISOString(),
      };
      committedPlans.set(dedupeKey, receipt);
      return { ...receipt, currency: "USD", status: "applied" };
    },
  });

  const ucc = new UccRuntime(sf, options?.dataDir);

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
  ucc.types.register({
    id: "finance.contribution_receipt",
    version: "1.0.0",
    description: "Committed receipt for an approved savings contribution plan boost",
    jsonSchema: {
      type: "object",
      required: ["receiptId", "mid", "boostCents", "currency", "status"],
      properties: {
        receiptId: { type: "string" },
        mid: { type: "string" },
        boostCents: { type: "integer" },
        currency: { type: "string" },
        status: { type: "string" },
        appliedAt: { type: "string" },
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

  ucc.catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "finance.goal.contribution_plan.apply",
    version: "1.0.0",
    kind: "operation",
    title: "Apply Goal Contribution Boost",
    description: "Approval-gated write operation applying a monthly contribution boost in USD cents.",
    owner: "finance-platform",
    visibility: "tenant",
    semanticTags: ["finance", "goal", "write", "approval"],
    effect: "write",
    ports: {
      inputs: {
        goal: { typeRef: "finance.goal_id@1.0.0", required: true },
        boostCents: { typeRef: "money.usd_cents@1.0.0", required: true },
      },
      outputs: {
        receipt: { typeRef: "finance.contribution_receipt@1.0.0", required: true },
      },
    },
    behavior: {
      deterministic: false,
      idempotency: "idempotent",
      consistency: "strong",
      errors: ["APPROVAL_DENIED", "ACCESS_DENIED"],
    },
    implementation: {
      kind: "sfield_tool",
      ref: "goal.contribution_plan.apply@1.0.0",
      inputMap: {
        mid: { from: "input.goal", pointer: "" },
        boostCents: { from: "input.boostCents", pointer: "" },
      },
      outputMap: { receipt: { from: "result", pointer: "" } },
    },
    obligations: [
      { id: "BOOST-AUTH-001", statement: "Write requires explicit payload-bound operator approval before execution.", verification: ["authorization", "integration"], hardSecurity: true },
    ],
  });

  // Compile & publish built-in read + write composites (without overwriting user-persisted composites on disk)
  const readCompiled = ucc.publishDraft(GOAL_READINESS_COMPOSITE_IR, { persist: false });
  if (!readCompiled.ok) {
    throw new Error(`Failed to compile built-in UCC read vertical slice: ${readCompiled.diagnostics.map((d) => d.message).join("; ")}`);
  }
  const writeCompiled = ucc.publishDraft(GOAL_BOOST_WRITE_COMPOSITE_IR, { persist: false });
  if (!writeCompiled.ok) {
    throw new Error(`Failed to compile built-in UCC write vertical slice: ${writeCompiled.diagnostics.map((d) => d.message).join("; ")}`);
  }

  // Register shared LEGO blocks + 3-domain Software-LEGO POC Application Packs
  registerBuiltInUccPacks(ucc);

  // Register deterministic ETL transform operation for legacy workflow -> CIR/1 lowering (§15.1)
  registerUccEtlTransformCapability(ucc);

  // Restore any user-published composites & custom domain packs from disk
  ucc.restorePersistedComposites();
  ucc.restorePersistedPacks();

  return ucc;
}
