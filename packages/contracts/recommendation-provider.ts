import { z } from "zod";

export const recommendationArbitrateToolId = "cep.recommendations.arbitrate";
export const recommendationArbitrateToolVersion = "1.0.0";
export const recommendationArbitrateToolRef = `${recommendationArbitrateToolId}@${recommendationArbitrateToolVersion}`;

export const recommendationDomainSchema = z.enum(["wealth", "operations", "sales", "general"]);
export type RecommendationDomain = z.infer<typeof recommendationDomainSchema>;

export const normalizedRecommendationSchema = z.object({
  id: z.string().trim().min(1).max(120),
  providerId: z.string().trim().min(1).max(64),
  providerLabel: z.string().trim().min(1).max(80),
  kind: z.enum(["content", "workflow", "nba", "action"]),
  priority: z.number().int().min(1).max(1000),
  title: z.string().trim().min(1).max(140),
  body: z.string().trim().max(400).optional(),
  ctaLabel: z.string().trim().max(64).optional(),
  ctaPrompt: z.string().trim().max(240).optional(),
  contentId: z.string().trim().max(80).optional(),
  workflow: z.object({
    capabilityId: z.string().trim().min(1).max(80),
    version: z.string().trim().min(1).max(32),
  }).strict().optional(),
  reason: z.string().trim().max(240).optional(),
  badge: z.string().trim().max(48).optional(),
}).strict();

export const providerExecutionTraceSchema = z.object({
  providerId: z.string().trim().min(1).max(64),
  providerLabel: z.string().trim().min(1).max(80),
  status: z.enum(["ok", "skipped", "error"]),
  candidateCount: z.number().int().min(0),
  elapsedMs: z.number().min(0),
  note: z.string().trim().max(200).optional(),
}).strict();

export const recommendationArbitrateInputSchema = z.object({
  turnRef: z.string().trim().min(1).max(128),
  contextId: z.string().trim().min(1).max(80),
  domain: recommendationDomainSchema.default("wealth"),
  excludePromotions: z.boolean().optional(),
  existingBlockTitles: z.array(z.string().trim().max(120)).max(12).optional(),
}).strict();

export const recommendationArbitrateResultSchema = z.object({
  decisionId: z.string().trim().min(1).max(128),
  toolRef: z.string().trim().min(1).max(128),
  providers: z.array(providerExecutionTraceSchema),
  recommendations: z.array(normalizedRecommendationSchema),
  topNba: normalizedRecommendationSchema.optional(),
}).strict();

/** Closed JSON Schema objects matching sfield's strict JsonSchema subset. */
export const recommendationArbitrateInputJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["turnRef", "contextId"],
  properties: {
    turnRef: { type: "string", minLength: 1, maxLength: 128 },
    contextId: { type: "string", minLength: 1, maxLength: 80 },
    domain: { type: "string", enum: ["wealth", "operations", "sales", "general"] },
    excludePromotions: { type: "boolean" },
    existingBlockTitles: {
      type: "array",
      maxItems: 12,
      items: { type: "string", maxLength: 120 },
    },
  },
} as const;

const normalizedRecJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "providerId", "providerLabel", "kind", "priority", "title"],
  properties: {
    id: { type: "string", minLength: 1, maxLength: 120 },
    providerId: { type: "string", minLength: 1, maxLength: 64 },
    providerLabel: { type: "string", minLength: 1, maxLength: 80 },
    kind: { type: "string", enum: ["content", "workflow", "nba", "action"] },
    priority: { type: "integer", minimum: 1, maximum: 1000 },
    title: { type: "string", minLength: 1, maxLength: 140 },
    body: { type: "string", maxLength: 400 },
    ctaLabel: { type: "string", maxLength: 64 },
    ctaPrompt: { type: "string", maxLength: 240 },
    contentId: { type: "string", maxLength: 80 },
    workflow: {
      type: "object",
      additionalProperties: false,
      required: ["capabilityId", "version"],
      properties: {
        capabilityId: { type: "string", minLength: 1, maxLength: 80 },
        version: { type: "string", minLength: 1, maxLength: 32 },
      },
    },
    reason: { type: "string", maxLength: 240 },
    badge: { type: "string", maxLength: 48 },
  },
} as const;

export const recommendationArbitrateResultJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["decisionId", "toolRef", "providers", "recommendations"],
  properties: {
    decisionId: { type: "string", minLength: 1, maxLength: 128 },
    toolRef: { type: "string", minLength: 1, maxLength: 128 },
    providers: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["providerId", "providerLabel", "status", "candidateCount", "elapsedMs"],
        properties: {
          providerId: { type: "string", minLength: 1, maxLength: 64 },
          providerLabel: { type: "string", minLength: 1, maxLength: 80 },
          status: { type: "string", enum: ["ok", "skipped", "error"] },
          candidateCount: { type: "integer", minimum: 0 },
          elapsedMs: { type: "number", minimum: 0 },
          note: { type: "string", maxLength: 200 },
        },
      },
    },
    recommendations: { type: "array", items: normalizedRecJsonSchema },
    topNba: normalizedRecJsonSchema,
  },
} as const;

export type NormalizedRecommendation = z.infer<typeof normalizedRecommendationSchema>;
export type ProviderExecutionTrace = z.infer<typeof providerExecutionTraceSchema>;
export type RecommendationArbitrateInput = z.infer<typeof recommendationArbitrateInputSchema>;
export type RecommendationArbitrateResult = z.infer<typeof recommendationArbitrateResultSchema>;

export interface RecommendationProviderDescriptor {
  id: string;
  label: string;
  category: "recommendation_provider";
  description: string;
  domains: RecommendationDomain[];
  sfieldToolRef: string;
  /** Optional underlying sfield tool reference when the provider is backed by a standalone tool (e.g. treatments.eligible@1.0.0). */
  toolRef?: string;
}

export interface RecommendationProviderContext {
  principalId: string;
  personaId: string;
  syntheticMid: string;
  contextId: string;
  domain: RecommendationDomain;
  fundingStatus: "funded" | "unfunded";
  excludePromotions: boolean;
  existingBlockTitles?: string[];
}

export interface RecommendationEligibilityScope {
  scenarioId?: string;
  ordinal?: number;
  overrides?: readonly unknown[];
  ccreRules?: readonly unknown[];
  portfolios?: unknown;
  funding?: unknown;
  suppressOnEvents?: readonly string[];
  extraAttributeResolver?: (
    personaId: string,
    requestedKeys: readonly string[],
  ) => Promise<Record<string, string | number | boolean>>;
}

export interface ContextCatalogFilterRequest {
  /** Step 4: filter active topic catalog to what this customer MID can be served on. */
  mid?: string;
  domain?: RecommendationDomain;
}

export interface IntentCandidateSignal {
  contextId: string;
  score: number;
}

export interface TurnEmpathySignals {
  sentiment?: string;
  lifeEvent?: string;
  suppressPromotions?: boolean;
  tone?: string;
}

export interface RecommendationEligibilityRequest {
  mid: string;
  context: string;
  accountId?: string;
  overrideCashCents?: number;
  /** Step 13: all intent candidates scored by the router LLM. */
  candidates?: readonly IntentCandidateSignal[];
  /** Step 13: extracted turn entities (e.g., accountType, amount, topic). */
  entities?: Record<string, string | number | boolean>;
  /** Step 13: tone/hardship signals from cep.empathy.assess@1.0.0. */
  signals?: TurnEmpathySignals;
  /** Step 13: content/treatment IDs already displayed in this session. */
  shownInSession?: readonly string[];
  /** Step 14: recommendations from other providers for cross-provider arbitration inside TS. */
  otherProviderCandidates?: readonly NormalizedRecommendation[];
}

export interface SessionBootstrapRequest {
  mid: string;
  domain?: RecommendationDomain;
  includePropensity?: boolean;
  filterCatalogForCustomer?: boolean;
}

export interface SessionBootstrapResult {
  mid: string;
  collapsed: boolean;
  elapsedMs: number;
  decisionId: string;
  ttlSeconds: number;
  expiresAt: number;
  contexts: unknown;
  propensity?: unknown;
  pendingActions: unknown;
}

export const outputClaimFlagSchema = z.object({
  claim: z.string().trim().min(1).max(120),
  productKey: z.string().trim().min(1).max(80),
  reason: z.string().trim().min(1).max(240),
}).strict();
export type OutputClaimFlag = z.infer<typeof outputClaimFlagSchema>;

export interface OutputClaimVerifyRequest {
  mid: string;
  contextId: string;
  decisionId: string;
  replyText: string;
  eligibleContentIds: readonly string[];
  mentionedProducts?: readonly string[];
}

export interface OutputClaimVerifyResult {
  verified: boolean;
  mode: "off" | "local_decision_check" | "remote_ts_verify";
  decisionId: string;
  eligibleProducts: string[];
  flaggedClaims: OutputClaimFlag[];
  checkedAt: string;
}

export const treatmentOutcomeEventTypeSchema = z.enum([
  "impression",
  "click",
  "dismissed",
  "workflow_started",
  "workflow_completed",
]);
export type TreatmentOutcomeEventType = z.infer<typeof treatmentOutcomeEventTypeSchema>;

export const treatmentOutcomeEventSchema = z.object({
  mid: z.string().trim().min(1).max(80),
  contextId: z.string().trim().min(1).max(80),
  treatmentId: z.string().trim().min(1).max(120),
  event: treatmentOutcomeEventTypeSchema,
  channel: z.enum(["chat", "workspace", "proactive", "admin_preview"]).default("chat"),
  note: z.string().trim().max(240).optional(),
}).strict();
export type TreatmentOutcomeEvent = z.infer<typeof treatmentOutcomeEventSchema>;

export const treatmentOutcomeResultSchema = z.object({
  recorded: z.boolean(),
  outcomeId: z.string().trim().min(1).max(120),
  suppressed: z.boolean(),
  mid: z.string(),
  contextId: z.string(),
  treatmentId: z.string(),
  event: treatmentOutcomeEventTypeSchema,
  recordedAt: z.string(),
}).strict();
export type TreatmentOutcomeResult = z.infer<typeof treatmentOutcomeResultSchema>;

export const treatmentOutcomeInputJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["mid", "contextId", "treatmentId", "event"],
  properties: {
    mid: { type: "string", minLength: 1, maxLength: 80 },
    contextId: { type: "string", minLength: 1, maxLength: 80 },
    treatmentId: { type: "string", minLength: 1, maxLength: 120 },
    event: { type: "string", enum: ["impression", "click", "dismissed", "workflow_started", "workflow_completed"] },
    channel: { type: "string", enum: ["chat", "workspace", "proactive", "admin_preview"] },
    note: { type: "string", maxLength: 240 },
  },
} as const;

export const treatmentOutcomeResultJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["recorded", "outcomeId", "suppressed", "mid", "contextId", "treatmentId", "event", "recordedAt"],
  properties: {
    recorded: { type: "boolean" },
    outcomeId: { type: "string" },
    suppressed: { type: "boolean" },
    mid: { type: "string" },
    contextId: { type: "string" },
    treatmentId: { type: "string" },
    event: { type: "string", enum: ["impression", "click", "dismissed", "workflow_started", "workflow_completed"] },
    recordedAt: { type: "string" },
  },
} as const;

export interface RecommendationProvider {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly domains: RecommendationDomain[];
  readonly toolRef?: string;
  evaluate(ctx: RecommendationProviderContext, signal: AbortSignal): Promise<NormalizedRecommendation[]>;
  /** Optional (Step 4): list placement/topic contexts this recommendation provider supports, optionally filtered per customer MID. */
  listContexts?(scope: RecommendationEligibilityScope, signal?: AbortSignal, filter?: ContextCatalogFilterRequest): Promise<unknown>;
  /** Optional (Step 5): score topic/context propensity for a customer identifier. */
  scoreContexts?(scope: RecommendationEligibilityScope, request: { mid: string; contextIds: string[] }, signal?: AbortSignal): Promise<unknown>;
  /** Optional (Steps 13-15): return detailed eligibility, enriched resolution, allowedTools, directives, decisionId/TTL & workflow selection. */
  selectEligible?(scope: RecommendationEligibilityScope, request: RecommendationEligibilityRequest, signal?: AbortSignal): Promise<unknown>;
  /** Optional: return normalized v3 recommendations for multi-step agentic execution. */
  selectRecommendations?(scope: RecommendationEligibilityScope, request: RecommendationEligibilityRequest, signal?: AbortSignal): Promise<unknown>;
  /** Optional (Steps 7, 20, 25): record a closed-loop outcome (impression, click, dismissed, workflow_completed) back to the provider for fatigue/suppression. */
  recordOutcome?(scope: RecommendationEligibilityScope, event: TreatmentOutcomeEvent, signal?: AbortSignal): Promise<TreatmentOutcomeResult>;
  /** Optional (Steps 4-6 collapsed): single-call session bootstrap returning filtered contexts, propensity, and pending actions. */
  bootstrapSession?(scope: RecommendationEligibilityScope, request: SessionBootstrapRequest, signal?: AbortSignal): Promise<SessionBootstrapResult>;
  /** Optional (Step 18): post-generation check confirming products/claims in reply text are eligible for this customer. */
  verifyOutputClaims?(scope: RecommendationEligibilityScope, request: OutputClaimVerifyRequest, signal?: AbortSignal): Promise<OutputClaimVerifyResult>;
}
