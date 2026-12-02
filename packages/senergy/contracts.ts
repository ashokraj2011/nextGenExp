import { z } from "zod";

export const senergyEnforcementModeSchema = z.enum(["enforce", "warn_only", "off"]);
export type SenergyEnforcementMode = z.infer<typeof senergyEnforcementModeSchema>;

export const senergyScopeSchema = z.enum(["default", "tenant", "user", "mid"]);
export type SenergyScope = z.infer<typeof senergyScopeSchema>;

export const senergyStageSchema = z.enum([
  "route",
  "compose",
  "empathy",
  "pzn_copilot",
  "workflow",
  "chat",
  "other",
]);
export type SenergyStage = z.infer<typeof senergyStageSchema>;

export const senergyBudgetPolicySchema = z.object({
  id: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(120),
  scope: senergyScopeSchema,
  /** Target identifier: "default", tenantId ("brokerage" | "recommendations"), userId, or MID (e.g. "DEMO-MID-1001"). */
  subjectId: z.string().trim().min(1).max(120),
  enabled: z.boolean().default(true),
  maxRequestsPerDay: z.number().int().min(1).max(1_000_000),
  maxTokensPerDay: z.number().int().min(100).max(500_000_000),
  maxTokensPerMonth: z.number().int().min(100).max(5_000_000_000),
  maxTokensPerRequest: z.number().int().min(100).max(2_000_000).default(32_000),
  maxUsdPerMonth: z.number().min(0.01).max(1_000_000),
  burstRequestsPerMinute: z.number().int().min(1).max(10_000).default(20),
  alertThresholdPct: z.number().int().min(10).max(100).default(80),
  enforcementMode: senergyEnforcementModeSchema.optional(),
}).strict();
export type SenergyBudgetPolicy = z.infer<typeof senergyBudgetPolicySchema>;

export const senergyModelRateSchema = z.object({
  inputPer1kUsd: z.number().min(0).max(10),
  outputPer1kUsd: z.number().min(0).max(10),
}).strict();
export type SenergyModelRate = z.infer<typeof senergyModelRateSchema>;

export const senergyConfigSchema = z.object({
  enforcementMode: senergyEnforcementModeSchema.default("enforce"),
  modelRates: z.record(z.string(), senergyModelRateSchema).default({}),
}).strict();
export type SenergyConfig = z.infer<typeof senergyConfigSchema>;

export const senergyUsageEventSchema = z.object({
  id: z.string().trim().min(1).max(120),
  at: z.number().int().positive(),
  dayKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  monthKey: z.string().regex(/^\d{4}-\d{2}$/),
  tenantId: z.string().trim().min(1).max(64),
  userId: z.string().trim().min(1).max(120),
  mid: z.string().trim().max(80).optional(),
  provider: z.string().trim().min(1).max(80),
  model: z.string().trim().min(1).max(120),
  stage: senergyStageSchema.default("chat"),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  estimatedCostUsd: z.number().min(0),
  requests: z.number().int().min(1).default(1),
  outcome: z.enum(["allowed", "warned", "denied"]).default("allowed"),
}).strict();
export type SenergyUsageEvent = z.infer<typeof senergyUsageEventSchema>;

export type SenergyBreachedLimit =
  | "maxRequestsPerDay"
  | "maxTokensPerDay"
  | "maxTokensPerMonth"
  | "maxTokensPerRequest"
  | "maxUsdPerMonth"
  | "burstRequestsPerMinute";

export interface SenergyQuotaCheckInput {
  tenantId: string;
  userId: string;
  mid?: string;
  estimatedTokens?: number;
  model?: string;
}

export interface SenergyQuotaCheckResult {
  allowed: boolean;
  action: "allow" | "warn" | "deny";
  reason?: string;
  appliedPolicyId?: string;
  appliedPolicyLabel?: string;
  breachedLimit?: SenergyBreachedLimit;
  remaining: {
    requestsToday: number;
    tokensToday: number;
    tokensThisMonth: number;
    usdThisMonth: number;
    burstThisMinute: number;
  };
  utilizationPct: {
    requestsToday: number;
    tokensToday: number;
    tokensThisMonth: number;
    usdThisMonth: number;
  };
}

export interface SenergyRecordUsageInput {
  tenantId: string;
  userId: string;
  mid?: string;
  provider?: string;
  model?: string;
  stage?: SenergyStage;
  inputTokens: number;
  outputTokens: number;
  requests?: number;
  outcome?: "allowed" | "warned" | "denied";
}

export interface SenergySubjectBreakdown {
  subjectKey: string;
  userId: string;
  mid?: string;
  tenantId: string;
  requestsToday: number;
  tokensToday: number;
  tokensThisMonth: number;
  estimatedCostUsdMonth: number;
  policyId: string;
  policyLabel: string;
  maxRequestsPerDay: number;
  maxTokensPerDay: number;
  maxTokensPerMonth: number;
  maxUsdPerMonth: number;
  utilizationPct: {
    requestsToday: number;
    tokensToday: number;
    tokensThisMonth: number;
    usdThisMonth: number;
  };
  status: "ok" | "warning" | "exceeded";
}

export interface SenergyTenantBreakdown {
  tenantId: string;
  requestsToday: number;
  tokensToday: number;
  tokensThisMonth: number;
  estimatedCostUsdMonth: number;
  policy?: SenergyBudgetPolicy;
}

export interface SenergySummary {
  asOf: string;
  dayKey: string;
  monthKey: string;
  config: SenergyConfig;
  totals: {
    requestsToday: number;
    tokensToday: number;
    tokensThisMonth: number;
    estimatedCostUsdMonth: number;
    deniedToday: number;
    warnedToday: number;
    activePolicies: number;
  };
  policies: SenergyBudgetPolicy[];
  bySubject: SenergySubjectBreakdown[];
  byTenant: SenergyTenantBreakdown[];
  byModel: Array<{
    model: string;
    requests: number;
    totalTokens: number;
    estimatedCostUsd: number;
  }>;
  recentEvents: SenergyUsageEvent[];
}

export const DEFAULT_MODEL_RATES: Record<string, SenergyModelRate> = {
  "copilot-acp/auto": { inputPer1kUsd: 0.0025, outputPer1kUsd: 0.01 },
  "gpt-4o": { inputPer1kUsd: 0.0025, outputPer1kUsd: 0.01 },
  "gpt-4o-mini": { inputPer1kUsd: 0.00015, outputPer1kUsd: 0.0006 },
  "claude-sonnet": { inputPer1kUsd: 0.003, outputPer1kUsd: 0.015 },
  "gemini-2.5-pro": { inputPer1kUsd: 0.00125, outputPer1kUsd: 0.01 },
  "gemini-2.5-flash": { inputPer1kUsd: 0.00015, outputPer1kUsd: 0.0006 },
  default: { inputPer1kUsd: 0.002, outputPer1kUsd: 0.008 },
};

export const DEFAULT_SENERGY_POLICIES: readonly SenergyBudgetPolicy[] = [
  {
    id: "pol_default_user",
    label: "Default Per-User Energy Allocation",
    scope: "default",
    subjectId: "default",
    enabled: true,
    maxRequestsPerDay: 60,
    maxTokensPerDay: 150_000,
    maxTokensPerMonth: 2_500_000,
    maxTokensPerRequest: 32_000,
    maxUsdPerMonth: 25,
    burstRequestsPerMinute: 15,
    alertThresholdPct: 80,
  },
  {
    id: "pol_tenant_brokerage",
    label: "Tenant 1 · Brokerage Pool",
    scope: "tenant",
    subjectId: "brokerage",
    enabled: true,
    maxRequestsPerDay: 1_000,
    maxTokensPerDay: 2_500_000,
    maxTokensPerMonth: 40_000_000,
    maxTokensPerRequest: 64_000,
    maxUsdPerMonth: 400,
    burstRequestsPerMinute: 120,
    alertThresholdPct: 80,
  },
  {
    id: "pol_tenant_recommendations",
    label: "Tenant 2 · PZN / TS Self-Service Pool",
    scope: "tenant",
    subjectId: "recommendations",
    enabled: true,
    maxRequestsPerDay: 500,
    maxTokensPerDay: 1_500_000,
    maxTokensPerMonth: 20_000_000,
    maxTokensPerRequest: 64_000,
    maxUsdPerMonth: 200,
    burstRequestsPerMinute: 60,
    alertThresholdPct: 80,
  },
  {
    id: "pol_mid_alice",
    label: "Alice Morgan (DEMO-MID-1001 · Premier Tier)",
    scope: "mid",
    subjectId: "DEMO-MID-1001",
    enabled: true,
    maxRequestsPerDay: 120,
    maxTokensPerDay: 300_000,
    maxTokensPerMonth: 5_000_000,
    maxTokensPerRequest: 48_000,
    maxUsdPerMonth: 50,
    burstRequestsPerMinute: 25,
    alertThresholdPct: 80,
  },
];
