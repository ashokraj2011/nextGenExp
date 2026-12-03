import { z } from "zod";

export const sevolvePillarSchema = z.enum(["smass", "sfield", "sphoton", "senergy"]);
export type SevolvePillar = z.infer<typeof sevolvePillarSchema>;

export const sevolveRiskTierSchema = z.enum(["low", "medium", "high"]);
export type SevolveRiskTier = z.infer<typeof sevolveRiskTierSchema>;

export const sevolveModeSchema = z.enum(["autonomous_low_risk", "propose_only", "off"]);
export type SevolveMode = z.infer<typeof sevolveModeSchema>;

export const sevolveProposalStatusSchema = z.enum([
  "proposed",
  "auto_applied",
  "applied",
  "rejected",
  "rolled_back",
]);
export type SevolveProposalStatus = z.infer<typeof sevolveProposalStatusSchema>;

export const sevolveActionKindSchema = z.enum([
  "senergy_enable_collapsed_bootstrap",
  "senergy_enable_tool_narrowing",
  "senergy_rebalance_subject_budget",
  "sfield_enable_output_verification",
  "sfield_suppress_high_dismissal",
  "sphoton_enable_impression_sensing",
  "smass_heal_schema_drift",
]);
export type SevolveActionKind = z.infer<typeof sevolveActionKindSchema>;

export const sevolveConfigSchema = z.object({
  mode: sevolveModeSchema.default("autonomous_low_risk"),
  intervalSeconds: z.number().int().min(15).max(86_400).default(120),
  minGoldenPassRatePct: z.number().min(50).max(100).default(85),
}).strict();
export type SevolveConfig = z.infer<typeof sevolveConfigSchema>;

export const sevolveShadowEvalSchema = z.object({
  passed: z.boolean(),
  goldenScorePct: z.number().min(0).max(100),
  regressionCount: z.number().int().min(0),
  note: z.string().max(240),
  evaluatedAt: z.string(),
}).strict();
export type SevolveShadowEval = z.infer<typeof sevolveShadowEvalSchema>;

export const sevolveProposalSchema = z.object({
  id: z.string().trim().min(1).max(100),
  fingerprint: z.string().trim().min(1).max(160),
  pillar: sevolvePillarSchema,
  actionKind: sevolveActionKindSchema,
  title: z.string().trim().min(1).max(160),
  hypothesis: z.string().trim().min(1).max(400),
  evidence: z.string().trim().min(1).max(400),
  riskTier: sevolveRiskTierSchema,
  estimatedImpact: z.object({
    tokenSavingsPct: z.number().min(0).max(100).optional(),
    latencySavingsMs: z.number().min(0).max(30_000).optional(),
    safetyGain: z.string().max(160).optional(),
  }).strict(),
  payload: z.record(z.string(), z.unknown()).default({}),
  shadowEval: sevolveShadowEvalSchema,
  status: sevolveProposalStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  appliedAt: z.string().optional(),
  appliedBy: z.string().max(120).optional(),
  rollbackSnapshot: z.record(z.string(), z.unknown()).optional(),
}).strict();
export type SevolveProposal = z.infer<typeof sevolveProposalSchema>;

export const sevolveCycleRunSchema = z.object({
  id: z.string().trim().min(1).max(100),
  ranAt: z.string(),
  trigger: z.enum(["manual", "scheduled", "signal"]),
  healthScore: z.number().min(0).max(100),
  signalsInspected: z.number().int().min(0),
  proposalsGenerated: z.number().int().min(0),
  autoApplied: z.number().int().min(0),
  pendingApproval: z.number().int().min(0),
}).strict();
export type SevolveCycleRun = z.infer<typeof sevolveCycleRunSchema>;

export interface SevolveTelemetrySnapshot {
  collectedAt: string;
  goldenEvalPassRatePct: number;
  goldenEvalTotalCases: number;
  tsConfig: {
    sessionBootstrapMode: "collapsed" | "individual";
    enforceAllowedTools: boolean;
    outputClaimVerification: "off" | "local_decision_check" | "remote_ts_verify";
    recordImpressions: boolean;
    customerFilteredCatalog: boolean;
  };
  senergy: {
    enforcementMode: "enforce" | "warn_only" | "off";
    requestsToday: number;
    tokensToday: number;
    deniedToday: number;
    warnedToday: number;
    hotSubjects: Array<{
      subjectKey: string;
      userId: string;
      mid?: string;
      tenantId: string;
      requestsToday: number;
      maxRequestsPerDay: number;
      tokensToday: number;
      maxTokensPerDay: number;
      maxTokensPerMonth: number;
      maxUsdPerMonth: number;
      utilizationPct: number;
    }>;
  };
  tsOutcomes: Array<{
    mid: string;
    contextId: string;
    treatmentId: string;
    event: string;
    suppressed: boolean;
  }>;
  smass: {
    virtualModelCount: number;
    driftedModels: string[];
  };
  sphoton: {
    publishedLayouts: number;
    unrecordedImpressionTurns: number;
  };
}

export interface SevolvePillarHealth {
  pillar: SevolvePillar;
  label: string;
  role: string;
  score: number;
  status: "healthy" | "adapting" | "attention";
  signalSummary: string;
}

export interface SevolveMutationExecutor {
  apply(proposal: SevolveProposal): Promise<{ rollbackSnapshot: Record<string, unknown>; note?: string }>;
  rollback(proposal: SevolveProposal): Promise<{ restored: boolean; note?: string }>;
}

export interface SevolveStateView {
  asOf: string;
  config: SevolveConfig;
  healthScore: number;
  pillars: SevolvePillarHealth[];
  proposals: SevolveProposal[];
  cycles: SevolveCycleRun[];
  counts: {
    proposed: number;
    autoApplied: number;
    applied: number;
    rolledBack: number;
    rejected: number;
  };
}
