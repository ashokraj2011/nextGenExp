import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  sevolveConfigSchema,
  sevolveCycleRunSchema,
  sevolveProposalSchema,
  type SevolveConfig,
  type SevolveCycleRun,
  type SevolveMutationExecutor,
  type SevolvePillarHealth,
  type SevolveProposal,
  type SevolveStateView,
  type SevolveTelemetrySnapshot,
} from "./contracts";

interface PersistedSevolveState {
  version: 1;
  config: SevolveConfig;
  proposals: SevolveProposal[];
  cycles: SevolveCycleRun[];
}

export interface SevolveEngineOptions {
  storagePath?: string;
  now?: () => number;
}

/**
 * sevolve — Autonomous Homeostasis & Self-Evolution Engine across
 * smass (Matter), sfield (Forces & Immune System), sphoton (Light & UX), and senergy (Metabolism).
 *
 * Zero UI or server imports. Every mutation passes through a Golden Eval Shadow Gate,
 * low-risk improvements can auto-promote under policy, medium/high-risk mutations queue
 * for HITL sign-off, and every applied change retains an atomic rollback snapshot.
 */
export class SevolveEngine {
  private config: SevolveConfig;
  private proposals: SevolveProposal[];
  private cycles: SevolveCycleRun[];
  private readonly storagePath?: string;
  private readonly now: () => number;

  constructor(options: SevolveEngineOptions = {}) {
    this.storagePath = options.storagePath;
    this.now = options.now ?? (() => Date.now());
    this.config = { mode: "autonomous_low_risk", intervalSeconds: 120, minGoldenPassRatePct: 85 };
    this.proposals = [];
    this.cycles = [];
    this.load();
  }

  private load(): void {
    if (!this.storagePath || !existsSync(this.storagePath)) return;
    try {
      const raw = JSON.parse(readFileSync(this.storagePath, "utf8")) as Partial<PersistedSevolveState>;
      if (raw.config) {
        const parsed = sevolveConfigSchema.safeParse(raw.config);
        if (parsed.success) this.config = parsed.data;
      }
      if (Array.isArray(raw.proposals)) {
        this.proposals = raw.proposals
          .map((p) => sevolveProposalSchema.safeParse(p))
          .filter((r) => r.success)
          .map((r) => r.data)
          .slice(0, 100);
      }
      if (Array.isArray(raw.cycles)) {
        this.cycles = raw.cycles
          .map((c) => sevolveCycleRunSchema.safeParse(c))
          .filter((r) => r.success)
          .map((r) => r.data)
          .slice(0, 50);
      }
    } catch {
      // Fall back cleanly if state file is malformed.
    }
  }

  private persist(): void {
    if (!this.storagePath) return;
    try {
      mkdirSync(dirname(this.storagePath), { recursive: true });
      const payload: PersistedSevolveState = {
        version: 1,
        config: this.config,
        proposals: this.proposals.slice(0, 100),
        cycles: this.cycles.slice(0, 50),
      };
      writeFileSync(this.storagePath, JSON.stringify(payload, null, 2), "utf8");
    } catch {
      // Never break host on persistence failure.
    }
  }

  getConfig(): SevolveConfig {
    return { ...this.config };
  }

  updateConfig(patch: Partial<SevolveConfig>): SevolveConfig {
    this.config = sevolveConfigSchema.parse({
      mode: patch.mode ?? this.config.mode,
      intervalSeconds: patch.intervalSeconds ?? this.config.intervalSeconds,
      minGoldenPassRatePct: patch.minGoldenPassRatePct ?? this.config.minGoldenPassRatePct,
    });
    this.persist();
    return this.getConfig();
  }

  computePillarHealth(snapshot: SevolveTelemetrySnapshot): { healthScore: number; pillars: SevolvePillarHealth[] } {
    const smassScore = Math.max(55, 100 - snapshot.smass.driftedModels.length * 15);
    const sfieldScore = Math.max(
      45,
      Math.round(
        (snapshot.goldenEvalPassRatePct * 0.7)
        + (snapshot.tsConfig.outputClaimVerification === "off" ? 12 : 20)
        + (snapshot.tsConfig.enforceAllowedTools ? 10 : 3),
      ),
    );
    const sphotonScore = Math.max(
      60,
      100 - (snapshot.tsConfig.recordImpressions ? 0 : 14) - Math.min(20, snapshot.sphoton.unrecordedImpressionTurns * 4),
    );
    const senergyScore = Math.max(
      50,
      100
      - (snapshot.tsConfig.sessionBootstrapMode === "individual" ? 12 : 0)
      - Math.min(20, snapshot.senergy.hotSubjects.length * 10)
      - Math.min(15, snapshot.senergy.deniedToday * 5),
    );

    const statusFor = (s: number): SevolvePillarHealth["status"] =>
      s >= 90 ? "healthy" : s >= 75 ? "adapting" : "attention";

    const pillars: SevolvePillarHealth[] = [
      {
        pillar: "smass",
        label: "smass · Matter",
        role: "Virtual Schemas & Drift",
        score: Math.min(100, smassScore),
        status: statusFor(smassScore),
        signalSummary: snapshot.smass.driftedModels.length > 0
          ? `${snapshot.smass.driftedModels.length} model(s) showing schema drift`
          : `${snapshot.smass.virtualModelCount} virtual models synced · 0 drift`,
      },
      {
        pillar: "sfield",
        label: "sfield · Immune System",
        role: "Grants, Claims & Golden Evals",
        score: Math.min(100, sfieldScore),
        status: statusFor(sfieldScore),
        signalSummary: `Golden Evals ${snapshot.goldenEvalPassRatePct}% · Claim Check: ${snapshot.tsConfig.outputClaimVerification}`,
      },
      {
        pillar: "sphoton",
        label: "sphoton · Senses",
        role: "A2UI Surfaces & Impressions",
        score: Math.min(100, sphotonScore),
        status: statusFor(sphotonScore),
        signalSummary: `${snapshot.sphoton.publishedLayouts} published surfaces · Impressions ${snapshot.tsConfig.recordImpressions ? "active" : "paused"}`,
      },
      {
        pillar: "senergy",
        label: "senergy · Metabolism",
        role: "Tokens, Quotas & Bootstrap",
        score: Math.min(100, senergyScore),
        status: statusFor(senergyScore),
        signalSummary: `${snapshot.senergy.requestsToday} req / ${snapshot.senergy.tokensToday.toLocaleString()} tok today · Bootstrap: ${snapshot.tsConfig.sessionBootstrapMode}`,
      },
    ];
    const healthScore = Math.round(pillars.reduce((acc, p) => acc + p.score, 0) / pillars.length);
    return { healthScore, pillars };
  }

  private hasActiveProposal(fingerprint: string): boolean {
    return this.proposals.some(
      (p) => p.fingerprint === fingerprint && (p.status === "proposed" || p.status === "applied" || p.status === "auto_applied"),
    );
  }

  private makeShadowEval(snapshot: SevolveTelemetrySnapshot, nowIso: string) {
    const passed = snapshot.goldenEvalPassRatePct >= this.config.minGoldenPassRatePct;
    return {
      passed,
      goldenScorePct: snapshot.goldenEvalPassRatePct,
      regressionCount: passed ? 0 : 1,
      note: passed
        ? `Shadow Gate PASS: Golden Eval score ${snapshot.goldenEvalPassRatePct}% >= ${this.config.minGoldenPassRatePct}% floor.`
        : `Shadow Gate HOLD: Golden Eval score ${snapshot.goldenEvalPassRatePct}% below ${this.config.minGoldenPassRatePct}% floor.`,
      evaluatedAt: nowIso,
    };
  }

  /**
   * Run one full Evolution Cycle:
   * Sense live signals across all 4 pillars -> Hypothesize mutations -> Shadow-Eval Gate ->
   * Auto-apply low-risk mutations (if autonomous_low_risk) or hold medium/high-risk for HITL.
   */
  async runCycle(
    snapshot: SevolveTelemetrySnapshot,
    trigger: SevolveCycleRun["trigger"] = "manual",
    executor?: SevolveMutationExecutor,
  ): Promise<{ cycle: SevolveCycleRun; generated: SevolveProposal[]; state: SevolveStateView }> {
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const { healthScore } = this.computePillarHealth(snapshot);
    const candidates: Omit<SevolveProposal, "id" | "shadowEval" | "status" | "createdAt" | "updatedAt">[] = [];
    let signalsInspected = 5;

    // Signal 1 (senergy + sfield): Individual 3-call login bootstrap -> collapse to 1 call
    if (snapshot.tsConfig.sessionBootstrapMode === "individual") {
      candidates.push({
        fingerprint: "senergy:enable_collapsed_bootstrap",
        pillar: "senergy",
        actionKind: "senergy_enable_collapsed_bootstrap",
        title: "Collapse login TS calls into 1-call /session/bootstrap",
        hypothesis: "Steps 4–6 are running as 3 separate round-trips per login. Collapsing them saves latency and reduces bootstrap overhead.",
        evidence: `sessionBootstrapMode="individual" detected across ${snapshot.senergy.requestsToday} daily requests.`,
        riskTier: "low",
        estimatedImpact: { latencySavingsMs: 180, tokenSavingsPct: 8, safetyGain: "Preserves MID-filtered catalog & impressions" },
        payload: { sessionBootstrapMode: "collapsed" },
      });
    }

    // Signal 2 (senergy + sfield): allowedTools narrowing disabled -> enable strict intersection
    if (!snapshot.tsConfig.enforceAllowedTools) {
      candidates.push({
        fingerprint: "senergy:enable_tool_narrowing",
        pillar: "senergy",
        actionKind: "senergy_enable_tool_narrowing",
        title: "Enable TS allowedTools narrowing for LLM composer",
        hypothesis: "Intersecting LLM-visible tools with TS allowedTools shrinks prompt schemas and cuts input tokens without weakening RBAC.",
        evidence: "tsConfig.enforceAllowedTools is currently false.",
        riskTier: "low",
        estimatedImpact: { tokenSavingsPct: 18, safetyGain: "Strict rbacTools ∩ ts.allowedTools boundary" },
        payload: { enforceAllowedTools: true },
      });
    }

    // Signal 3 (sfield): Output claim verification off -> enable <1ms local decision check
    if (snapshot.tsConfig.outputClaimVerification === "off") {
      candidates.push({
        fingerprint: "sfield:enable_output_verification",
        pillar: "sfield",
        actionKind: "sfield_enable_output_verification",
        title: "Enable <1ms post-generation product claim verification",
        hypothesis: "Enabling local_decision_check catches unauthorized product mentions (e.g. margin lending / ineligible cash sweep) at zero LLM cost.",
        evidence: "tsConfig.outputClaimVerification is currently set to off.",
        riskTier: "low",
        estimatedImpact: { latencySavingsMs: 0, safetyGain: "Blocks ineligible product claims in generated text" },
        payload: { outputClaimVerification: "local_decision_check" },
      });
    }

    // Signal 4 (sphoton): Impression sensing disabled -> re-enable closed-loop feedback
    if (!snapshot.tsConfig.recordImpressions) {
      candidates.push({
        fingerprint: "sphoton:enable_impression_sensing",
        pillar: "sphoton",
        actionKind: "sphoton_enable_impression_sensing",
        title: "Re-enable automatic A2UI card impression sensing",
        hypothesis: "Closed-loop impression tracking feeds TS attribution and fatigue models so cards adapt automatically.",
        evidence: "tsConfig.recordImpressions is disabled.",
        riskTier: "low",
        estimatedImpact: { safetyGain: "Restores full closed-loop sphoton -> TS telemetry" },
        payload: { recordImpressions: true },
      });
    }

    // Signal 5 (senergy): Hot user/MID hitting >= 80% of daily quota -> propose +25% budget rebalance (MEDIUM risk -> HITL)
    for (const hot of snapshot.senergy.hotSubjects) {
      signalsInspected += 1;
      candidates.push({
        fingerprint: `senergy:rebalance:${hot.subjectKey}:${hot.maxRequestsPerDay}`,
        pillar: "senergy",
        actionKind: "senergy_rebalance_subject_budget",
        title: `Rebalance daily energy allocation for ${hot.subjectKey} (+25%)`,
        hypothesis: `${hot.subjectKey} reached ${hot.utilizationPct}% of daily allocation (${hot.requestsToday}/${hot.maxRequestsPerDay} req). Proposing a +25% allocation bump to prevent legitimate user throttling.`,
        evidence: `Live senergy meter: ${hot.requestsToday}/${hot.maxRequestsPerDay} req/day, ${hot.tokensToday.toLocaleString()}/${hot.maxTokensPerDay.toLocaleString()} tok/day.`,
        riskTier: "medium",
        estimatedImpact: { safetyGain: "Prevents false-positive 429 throttling for active member" },
        payload: {
          subjectKey: hot.subjectKey,
          userId: hot.userId,
          mid: hot.mid,
          nextMaxRequestsPerDay: Math.max(hot.maxRequestsPerDay + 10, Math.round(hot.maxRequestsPerDay * 1.25)),
          nextMaxTokensPerDay: Math.max(hot.maxTokensPerDay + 25_000, Math.round(hot.maxTokensPerDay * 1.25)),
          nextMaxTokensPerMonth: hot.maxTokensPerMonth,
          nextMaxUsdPerMonth: hot.maxUsdPerMonth,
        },
      });
    }

    // Signal 6 (sfield + TS): Repeated dismissals on a treatment -> propose cross-context suppression (MEDIUM risk -> HITL)
    const dismissalCounts = new Map<string, { mid: string; treatmentId: string; count: number }>();
    for (const out of snapshot.tsOutcomes) {
      signalsInspected += 1;
      if (out.event === "dismissed") {
        const key = `${out.mid}::${out.treatmentId}`;
        const prev = dismissalCounts.get(key) ?? { mid: out.mid, treatmentId: out.treatmentId, count: 0 };
        prev.count += 1;
        dismissalCounts.set(key, prev);
      }
    }
    for (const item of dismissalCounts.values()) {
      if (item.count >= 2) {
        candidates.push({
          fingerprint: `sfield:suppress:${item.mid}:${item.treatmentId}`,
          pillar: "sfield",
          actionKind: "sfield_suppress_high_dismissal",
          title: `Suppress fatigued treatment "${item.treatmentId}" for ${item.mid}`,
          hypothesis: `Customer ${item.mid} dismissed "${item.treatmentId}" ${item.count} times. Cross-context suppression prevents offer fatigue.`,
          evidence: `${item.count} dismissal outcome events observed in TS outcome ledger.`,
          riskTier: "medium",
          estimatedImpact: { tokenSavingsPct: 6, safetyGain: "Eliminates repetitive dismissed offers across all contexts" },
          payload: { mid: item.mid, treatmentId: item.treatmentId },
        });
      }
    }

    // Signal 7 (smass): Drifted virtual models -> propose schema sync (MEDIUM risk -> HITL)
    for (const modelName of snapshot.smass.driftedModels) {
      signalsInspected += 1;
      candidates.push({
        fingerprint: `smass:drift:${modelName}`,
        pillar: "smass",
        actionKind: "smass_heal_schema_drift",
        title: `Heal smass schema drift on "${modelName}"`,
        hypothesis: `Upstream tool payload evolved relative to published virtual model "${modelName}". Syncing keeps sphoton bindings & TS attributes consistent.`,
        evidence: `smass drift detector flagged "${modelName}".`,
        riskTier: "medium",
        estimatedImpact: { safetyGain: "Restores zero-drift contract parity across smass -> sphoton" },
        payload: { modelName },
      });
    }

    const generated: SevolveProposal[] = [];
    let autoApplied = 0;

    if (this.config.mode !== "off") {
      for (const c of candidates) {
        if (this.hasActiveProposal(c.fingerprint)) continue;
        const shadowEval = this.makeShadowEval(snapshot, nowIso);
        const proposal: SevolveProposal = {
          ...c,
          id: `sevo_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          shadowEval,
          status: "proposed",
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        if (
          this.config.mode === "autonomous_low_risk"
          && proposal.riskTier === "low"
          && shadowEval.passed
          && executor
        ) {
          try {
            const applied = await executor.apply(proposal);
            proposal.status = "auto_applied";
            proposal.appliedAt = nowIso;
            proposal.appliedBy = "sevolve_autonomous";
            proposal.rollbackSnapshot = applied.rollbackSnapshot;
            autoApplied += 1;
          } catch {
            proposal.status = "proposed";
          }
        }

        this.proposals.unshift(proposal);
        generated.push(proposal);
      }
    }

    const pendingApproval = this.proposals.filter((p) => p.status === "proposed").length;
    const cycle: SevolveCycleRun = {
      id: `cyc_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      ranAt: nowIso,
      trigger,
      healthScore,
      signalsInspected,
      proposalsGenerated: generated.length,
      autoApplied,
      pendingApproval,
    };
    this.cycles.unshift(cycle);
    if (this.cycles.length > 50) this.cycles.length = 50;
    if (this.proposals.length > 100) this.proposals.length = 100;
    this.persist();

    return { cycle, generated, state: this.getState(snapshot) };
  }

  async applyProposal(
    id: string,
    actor: string,
    executor: SevolveMutationExecutor,
  ): Promise<SevolveProposal> {
    const proposal = this.proposals.find((p) => p.id === id);
    if (!proposal) throw new Error("PROPOSAL_NOT_FOUND");
    if (proposal.status !== "proposed") throw new Error(`PROPOSAL_NOT_APPLICABLE:${proposal.status}`);
    const res = await executor.apply(proposal);
    const nowIso = new Date(this.now()).toISOString();
    proposal.status = "applied";
    proposal.appliedAt = nowIso;
    proposal.updatedAt = nowIso;
    proposal.appliedBy = actor;
    proposal.rollbackSnapshot = res.rollbackSnapshot;
    this.persist();
    return { ...proposal };
  }

  async rollbackProposal(
    id: string,
    actor: string,
    executor: SevolveMutationExecutor,
  ): Promise<SevolveProposal> {
    const proposal = this.proposals.find((p) => p.id === id);
    if (!proposal) throw new Error("PROPOSAL_NOT_FOUND");
    if (proposal.status !== "applied" && proposal.status !== "auto_applied") {
      throw new Error(`PROPOSAL_NOT_ROLLBACKABLE:${proposal.status}`);
    }
    await executor.rollback(proposal);
    const nowIso = new Date(this.now()).toISOString();
    proposal.status = "rolled_back";
    proposal.updatedAt = nowIso;
    proposal.appliedBy = `${actor} (rolled back)`;
    this.persist();
    return { ...proposal };
  }

  rejectProposal(id: string, actor: string): SevolveProposal {
    const proposal = this.proposals.find((p) => p.id === id);
    if (!proposal) throw new Error("PROPOSAL_NOT_FOUND");
    const nowIso = new Date(this.now()).toISOString();
    proposal.status = "rejected";
    proposal.updatedAt = nowIso;
    proposal.appliedBy = actor;
    this.persist();
    return { ...proposal };
  }

  getState(snapshot: SevolveTelemetrySnapshot): SevolveStateView {
    const { healthScore, pillars } = this.computePillarHealth(snapshot);
    return {
      asOf: new Date(this.now()).toISOString(),
      config: this.getConfig(),
      healthScore,
      pillars,
      proposals: this.proposals.map((p) => ({ ...p })),
      cycles: this.cycles.map((c) => ({ ...c })),
      counts: {
        proposed: this.proposals.filter((p) => p.status === "proposed").length,
        autoApplied: this.proposals.filter((p) => p.status === "auto_applied").length,
        applied: this.proposals.filter((p) => p.status === "applied").length,
        rolledBack: this.proposals.filter((p) => p.status === "rolled_back").length,
        rejected: this.proposals.filter((p) => p.status === "rejected").length,
      },
    };
  }
}
