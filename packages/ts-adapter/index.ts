import type { RuleWorkflowMatch } from "../contracts/customer-workflows";
import { z } from "zod";
import { contextCatalogSchema, type ContextCatalog, type PropensityResult } from "../contracts/domain";
import { actionRecommendationSchema, type TreatmentDecision, type TreatmentRecommendations, type WorkflowCandidate } from "../contracts/funding-workflow";
import { portfolioSnapshotSchema } from "../contracts/portfolio";
import { effectiveCcreRules, mockCcreConditionSchema, mockCcreRuleSchema, normalizedIdsSchema, treatmentOverride, type MockCcreRule, type TreatmentOverride } from "../contracts/tool-setup";
import { pendingActionsContext, type FirstDepositConfirmation } from "../contracts/workspace";
import { formatGlossaryCondition } from "../contracts/rule-glossary";
import type { MockCcreEvaluation } from "../contracts/tool-setup";
import { fixturePortfolioSnapshotProvider, type PortfolioSnapshotProvider } from "../portfolio-snapshot";
import { memberRetirementAccounts } from "../retirement-accounts";
import { findProfileByMid } from "../customer-profiles";
import rawCatalog from "../../fixtures/contexts.json";
import rawScenarios from "../../fixtures/treatment-scenarios.json";
import host from "../../fixtures/host.json";
import { applyMockCcreRules, matchesCondition } from "./mock-ccre";
import { scoreContexts } from "./propensity";
import { normalizeRecommendations, type Recommendation, type TreatmentV3 } from "./recommendations";
import { getActiveSelfServicePznProvider, pznTextContentToCatalogEntry } from "../recommendations/self-service-engine";
import { createTreatmentSelectorProvider } from "../recommendations";
import type {
  ContextCatalogFilterRequest,
  IntentCandidateSignal,
  NormalizedRecommendation,
  OutputClaimFlag,
  OutputClaimVerifyRequest,
  OutputClaimVerifyResult,
  RecommendationEligibilityScope,
  RecommendationProvider,
  SessionBootstrapRequest,
  SessionBootstrapResult,
  TreatmentOutcomeEvent,
  TreatmentOutcomeResult,
  TurnEmpathySignals,
} from "../contracts/recommendation-provider";
import agenticRecommendations from "../../fixtures/agentic-recommendations.json";

const rejectionSchema = z.object({
  contentId: z.string(), stage: z.enum(["simulated_ccre", "catalog_resolution"]), reasonCode: z.string(),
}).strict();
export type Rejection = z.infer<typeof rejectionSchema>;
const fixtureRule = z.object({
  context: z.string(),
  fromTurn: z.number().int().positive(),
  eligible: normalizedIdsSchema.optional(),
  error: z.literal("TS_TIMEOUT").optional(),
  rejections: z.array(rejectionSchema).optional(),
}).strict().refine((rule) => (rule.eligible === undefined) !== (rule.error === undefined));
const catalog = contextCatalogSchema.parse(rawCatalog);
export const tsFixtures = z.object({
  fixtureVersion: z.string(),
  base: z.record(normalizedIdsSchema),
  actionRules: z.array(z.object({
    contextId: z.string().min(1), name: z.string().min(1), condition: mockCcreConditionSchema, action: actionRecommendationSchema,
  }).strict()),
  defaultCcreRules: z.array(mockCcreRuleSchema.omit({ scenarioId: true })),
  scenarios: z.array(z.object({ scenarioId: z.string(), label: z.string(), rules: z.array(fixtureRule) }).strict()),
}).strict().parse(rawScenarios);
export const scenariosById = new Map(tsFixtures.scenarios.map((scenario) => [scenario.scenarioId, scenario]));
export const fixtureEligibleSets = [
  ...Object.values(tsFixtures.base),
  ...tsFixtures.scenarios.flatMap(({ rules }) => rules.flatMap((rule) => rule.eligible ? [rule.eligible] : [])),
];
export const activeContexts = catalog.contexts.filter((context) => context.active);
export const activeContextCatalog: ContextCatalog = { ...catalog, contexts: activeContexts };
export const treatmentContexts = [...activeContexts, { contextId: pendingActionsContext, displayName: "Pending actions" }];
if (new Set(catalog.contexts.map((entry) => entry.contextId)).size !== catalog.contexts.length
  || scenariosById.size !== tsFixtures.scenarios.length
  || treatmentContexts.some(({ contextId }) => !Object.hasOwn(tsFixtures.base, contextId))
  || host.personas.some((persona) => persona.allowedScenarios.some((scenario) => !scenariosById.has(scenario)))) {
  throw new Error("Invalid TS fixture bindings");
}

export type FixtureState = Readonly<{ scenarioId: string; ordinal: number }>;
export type FundingFact = "funded" | "unfunded" | FirstDepositConfirmation;
export type TreatmentRequest = {
  mid: string;
  context: string;
  accountId?: string;
  overrideCashCents?: number;
  candidates?: readonly IntentCandidateSignal[];
  entities?: Record<string, string | number | boolean>;
  signals?: TurnEmpathySignals;
  shownInSession?: readonly string[];
  otherProviderCandidates?: readonly NormalizedRecommendation[];
};
export type ContextScoresRequest = { mid: string; contextIds: string[] };

export const DEFAULT_TS_DECISION_TTL_SECONDS = 300;

export interface TreatmentSelectionResult {
  contentIds: string[];
  ccre?: MockCcreEvaluation;
  portfolio: z.infer<typeof portfolioSnapshotSchema> | null;
  workflowMatches: RuleWorkflowMatch[];
  actionMatches: typeof tsFixtures.actionRules;
  recommendations: TreatmentRecommendations;
  decision: TreatmentDecision;
  renderedEntries?: ReturnType<typeof pznTextContentToCatalogEntry>[];
  /** Step 15: Decision ID & TTL bound to sfield eligibility grants. */
  decisionId?: string;
  ttlSeconds?: number;
  expiresAt?: number;
  /** Step 15 & 17: Advisory tool allowlist intersected with sfield RBAC during LLM composition. */
  allowedTools?: string[];
  /** Step 15: Behavioral / policy / tone directives emitted by TS for the composer. */
  directives?: string[];
  /** Step 14: Cross-provider arbitrated recommendations (TS + other registered providers). */
  arbitratedRecommendations?: NormalizedRecommendation[];
}
export interface TreatmentRecommendationsResult extends TreatmentSelectionResult {
  response: TreatmentV3;
}

export interface TsAdapter {
  listContexts(signal?: AbortSignal, filter?: ContextCatalogFilterRequest): Promise<ContextCatalog>;
  getContextScores(request: ContextScoresRequest, signal?: AbortSignal): Promise<PropensityResult>;
  getRankedEligibleIds(request: TreatmentRequest, signal?: AbortSignal): Promise<string[]>;
  selectEligibleContent(request: TreatmentRequest, signal?: AbortSignal): Promise<TreatmentSelectionResult>;
  selectRecommendations(request: TreatmentRequest, signal?: AbortSignal): Promise<TreatmentRecommendationsResult>;
  recordOutcome(event: TreatmentOutcomeEvent, signal?: AbortSignal): Promise<TreatmentOutcomeResult>;
  bootstrapSession?(request: SessionBootstrapRequest, signal?: AbortSignal): Promise<SessionBootstrapResult>;
  verifyOutputClaims?(request: OutputClaimVerifyRequest, signal?: AbortSignal): Promise<OutputClaimVerifyResult>;
}

const GATED_PRODUCT_PATTERNS: readonly { productKey: string; label: string; requiredContentIds: readonly string[]; pattern: RegExp }[] = [
  {
    productKey: "cash_sweep_offer",
    label: "Cash Sweep / Idle Cash Yield",
    requiredContentIds: ["cash_sweep_offer", "high_yield_cash_sweep"],
    pattern: /\b(cash\s+sweep|treasury\s+ladder|high[- ]yield\s+cash|money[- ]market\s+sweep)\b/i,
  },
  {
    productKey: "fund_account",
    label: "First Deposit / Account Funding Offer",
    requiredContentIds: ["fund_account"],
    pattern: /\b(first\s+deposit\s+bonus|fund\s+your\s+account\s+now)\b/i,
  },
  {
    productKey: "margin_lending",
    label: "Margin Lending",
    requiredContentIds: ["margin_lending_offer"],
    pattern: /\b(margin\s+lending|margin\s+loan|margin\s+borrowing)\b/i,
  },
  {
    productKey: "options_trading",
    label: "Options Trading",
    requiredContentIds: ["options_trading_offer"],
    pattern: /\b(options\s+trading|level\s+[234]\s+options)\b/i,
  },
];

/**
 * Step 18 (Local deterministic verifier): confirms gated product/offer claims in reply text
 * are backed by the eligible content IDs in the active TS decision.
 */
export function verifyOutputClaimsLocal(
  request: OutputClaimVerifyRequest,
  mode: OutputClaimVerifyResult["mode"] = "local_decision_check",
): OutputClaimVerifyResult {
  const checkedAt = new Date().toISOString();
  const eligibleSet = new Set(request.eligibleContentIds);
  if (mode === "off") {
    return {
      verified: true,
      mode: "off",
      decisionId: request.decisionId,
      eligibleProducts: [...eligibleSet],
      flaggedClaims: [],
      checkedAt,
    };
  }
  const flaggedClaims: OutputClaimFlag[] = [];
  const text = request.replyText ?? "";
  for (const rule of GATED_PRODUCT_PATTERNS) {
    const match = text.match(rule.pattern);
    const explicitlyMentioned = request.mentionedProducts?.includes(rule.productKey);
    if (!match && !explicitlyMentioned) continue;
    const isEligible = rule.requiredContentIds.some((id) => eligibleSet.has(id));
    if (!isEligible) {
      flaggedClaims.push({
        claim: match?.[0] ?? rule.label,
        productKey: rule.productKey,
        reason: `Mentioned "${rule.label}" is not eligible in TS decision ${request.decisionId} for MID ${request.mid}.`,
      });
    }
  }
  return {
    verified: flaggedClaims.length === 0,
    mode,
    decisionId: request.decisionId,
    eligibleProducts: [...eligibleSet],
    flaggedClaims,
    checkedAt,
  };
}

/**
 * Step 17: Strict intersection helper — TS allowedTools can only NARROW the tools
 * already permitted by sfield's RBAC/policy boundary, NEVER widen them.
 */
export function intersectAllowedTools(
  rbacAllowedTools: readonly string[],
  tsAllowedTools?: readonly string[],
  enforce = true,
): string[] {
  if (!enforce || !tsAllowedTools || tsAllowedTools.length === 0) {
    return [...rbacAllowedTools];
  }
  const allowed = new Set(tsAllowedTools);
  return rbacAllowedTools.filter((toolRef) => allowed.has(toolRef));
}

function buildDecisionMetadata(
  context: string,
  contentIds: readonly string[],
  workflowMatches: readonly RuleWorkflowMatch[],
  request: TreatmentRequest,
  nowMs = Date.now(),
): Pick<TreatmentSelectionResult, "decisionId" | "ttlSeconds" | "expiresAt" | "allowedTools" | "directives" | "arbitratedRecommendations"> {
  const ttlSeconds = DEFAULT_TS_DECISION_TTL_SECONDS;
  const expiresAt = nowMs + ttlSeconds * 1000;
  const decisionId = `ts_dec_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  const allowed = new Set<string>([
    "contexts.list@1.0.0",
    "propensity.context.score@1.0.0",
    "treatments.eligible@2.1.0",
    "treatments.outcome.record@1.0.0",
    "cep.empathy.assess@1.0.0",
    "ccre.glossary.get@1.0.0",
  ]);
  if (context === "balance" || contentIds.some((id) => id.includes("balance"))) {
    allowed.add("demo.balance.read@1.0.0");
  }
  if (context === "portsum" || contentIds.includes("portfolio_summary")) {
    allowed.add("portfolio.snapshot.read@1.0.0");
  }
  if (context === "goals" || contentIds.includes("home_buying_goal")) {
    allowed.add("goal.progress.read@1.0.0");
    allowed.add("goal.savings.preview@1.0.0");
  }
  if (context === "learning" || contentIds.includes("beneficiary_update") || contentIds.includes("retirement_learning")) {
    allowed.add("retirement.accounts.read@1.0.0");
  }
  const hasFundingWorkflow = workflowMatches.some((w) => w.workflow.id === "account.funding.preview")
    || contentIds.includes("fund_account");
  if (hasFundingWorkflow && !request.signals?.suppressPromotions) {
    allowed.add("account.funding.options.read@1.0.0");
    allowed.add("account.funding.status.read@1.0.0");
    allowed.add("account.funding.preview@1.0.0");
  }

  const directives: string[] = [];
  if (request.signals?.suppressPromotions) {
    directives.push("suppress_promotions_hardship", "lead_with_empathy");
  }
  if (request.candidates && request.candidates.length > 1) {
    directives.push(`multi_candidate_evaluated:${request.candidates.length}`);
  }
  if (request.shownInSession && request.shownInSession.length > 0) {
    directives.push(`session_history_checked:${request.shownInSession.length}`);
  }
  if (workflowMatches.length > 0) {
    directives.push(...workflowMatches.map((m) => `workflow_grant:${m.workflow.id}@${m.workflow.version}`));
  }

  // Step 14: Cross-provider arbitration inside TS (TS items + otherProviderCandidates)
  const arbitrated: NormalizedRecommendation[] = [];
  const seen = new Set<string>();
  contentIds.forEach((id, index) => {
    seen.add(id);
    arbitrated.push({
      id: `ts:${id}`,
      providerId: "treatment-selector",
      providerLabel: "Treatment Selector",
      kind: workflowMatches.some((m) => m.contentId === id) ? "workflow" : "content",
      priority: 100 - index * 5,
      title: id.replace(/_/g, " "),
      contentId: id,
    });
  });
  for (const other of request.otherProviderCandidates ?? []) {
    const key = other.contentId ?? other.id;
    if (seen.has(key)) continue;
    if (request.signals?.suppressPromotions && (other.kind === "nba" || /offer|sweep|promo/i.test(other.title))) {
      continue;
    }
    seen.add(key);
    arbitrated.push(other);
  }
  arbitrated.sort((a, b) => b.priority - a.priority);

  return {
    decisionId,
    ttlSeconds,
    expiresAt,
    allowedTools: [...allowed],
    directives,
    arbitratedRecommendations: arbitrated,
  };
}

const tsOutcomeLedger: TreatmentOutcomeResult[] = [];
const SUPPRESSING_EVENTS = new Set(["dismissed", "workflow_completed"]);

export function recordTsOutcome(
  event: TreatmentOutcomeEvent,
  suppressOnEvents?: readonly string[],
): TreatmentOutcomeResult {
  const suppressSet = suppressOnEvents ? new Set(suppressOnEvents) : SUPPRESSING_EVENTS;
  const entry: TreatmentOutcomeResult = {
    recorded: true,
    outcomeId: `ts_out_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    suppressed: suppressSet.has(event.event),
    mid: event.mid,
    contextId: event.contextId,
    treatmentId: event.treatmentId,
    event: event.event,
    recordedAt: new Date().toISOString(),
  };
  tsOutcomeLedger.unshift(entry);
  if (tsOutcomeLedger.length > 200) tsOutcomeLedger.length = 200;
  return entry;
}

export function listTsOutcomes(mid?: string): TreatmentOutcomeResult[] {
  return mid ? tsOutcomeLedger.filter((o) => o.mid === mid) : [...tsOutcomeLedger];
}

export function clearTsOutcomeLedger(): void {
  tsOutcomeLedger.length = 0;
}

function findSuppressingOutcome(mid: string, contextId: string, treatmentId: string): TreatmentOutcomeResult | undefined {
  return tsOutcomeLedger.find(
    (o) => o.suppressed && o.mid === mid && o.treatmentId === treatmentId && (o.contextId === contextId || o.contextId === "*"),
  );
}

export type TsAdapterContext = {
  state: FixtureState;
  overrides?: readonly TreatmentOverride[];
  ccreRules?: readonly MockCcreRule[];
  portfolios?: PortfolioSnapshotProvider;
  funding?: FundingFact;
  suppressOnEvents?: readonly string[];
  extraAttributeResolver?: (
    personaId: string,
    requestedKeys: readonly string[],
  ) => Promise<Record<string, string | number | boolean>>;
};

/**
 * Shared factory seam for Treatment Selector (categorized as a recommendation_provider tool).
 * Chat, Agentic Execution, Pending Actions, and Admin Tool Setup preview all resolve through
 * the single injected factory so customers receive a consistent decision across every surface.
 */
export type TsAdapterFactory = (ctx: TsAdapterContext) => TsAdapter;

export function createFixtureTsAdapterFactory(): TsAdapterFactory {
  return ({ state, overrides = [], ccreRules = [], portfolios = fixturePortfolioSnapshotProvider, funding, suppressOnEvents, extraAttributeResolver }) =>
    new FixtureTsAdapter(state, overrides, ccreRules, portfolios, funding, extraAttributeResolver, suppressOnEvents);
}

export interface RemoteTsAdapterOptions {
  /** Base URL of the external Treatment Selector HTTP service (e.g. https://ts.internal/v1). */
  endpoint: string;
  /** Optional static headers (e.g. Authorization: Bearer ...). */
  headers?: Record<string, string>;
  /** Per-request timeout in ms (default 5000). */
  timeoutMs?: number;
  /** Optional custom fetch implementation (for testing or mTLS dispatchers). */
  fetchFn?: typeof fetch;
}

/**
 * HTTP-backed Treatment Selector adapter implementing the full TsAdapter contract.
 * Connects Chat, Agentic Execution, Pending Actions, and Tool Setup preview to a real TS endpoint.
 */
export class RemoteTsAdapter implements TsAdapter {
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly ctx: TsAdapterContext;

  constructor(options: RemoteTsAdapterOptions, ctx: TsAdapterContext) {
    this.baseUrl = options.endpoint.replace(/\/+$/, "");
    this.headers = { "Content-Type": "application/json", ...options.headers };
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.fetchFn = options.fetchFn ?? fetch;
    this.ctx = ctx;
  }

  private async requestJson<T>(path: string, init: RequestInit, signal?: AbortSignal): Promise<T> {
    const combinedSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)])
      : AbortSignal.timeout(this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}${path}`, {
        ...init,
        headers: { ...this.headers, ...(init.headers as Record<string, string> | undefined) },
        signal: combinedSignal,
      });
    } catch (err) {
      if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
        throw new TreatmentSelectorTimeout();
      }
      throw err;
    }
    if (!response.ok) {
      if (response.status === 504 || response.status === 408) throw new TreatmentSelectorTimeout();
      throw new Error(`REMOTE_TS_HTTP_${response.status}`);
    }
    return await response.json() as T;
  }

  async listContexts(signal?: AbortSignal, filter?: ContextCatalogFilterRequest): Promise<ContextCatalog> {
    const query = filter?.mid ? `?mid=${encodeURIComponent(filter.mid)}` : "";
    return this.requestJson<ContextCatalog>(`/contexts${query}`, { method: "GET" }, signal);
  }

  async getContextScores(request: ContextScoresRequest, signal?: AbortSignal): Promise<PropensityResult> {
    return this.requestJson<PropensityResult>("/scores", {
      method: "POST",
      body: JSON.stringify({ ...request, scenarioId: this.ctx.state.scenarioId }),
    }, signal);
  }

  async getRankedEligibleIds(request: TreatmentRequest, signal?: AbortSignal): Promise<string[]> {
    return (await this.selectEligibleContent(request, signal)).contentIds;
  }

  async selectEligibleContent(request: TreatmentRequest, signal?: AbortSignal): Promise<TreatmentSelectionResult> {
    const fundingStatus = typeof this.ctx.funding === "object" ? "funded" : this.ctx.funding;
    const raw = await this.requestJson<Partial<TreatmentSelectionResult> & { contentIds: string[] }>("/select", {
      method: "POST",
      body: JSON.stringify({
        ...request,
        scenarioId: this.ctx.state.scenarioId,
        ordinal: this.ctx.state.ordinal,
        ...(fundingStatus ? { fundingStatus } : {}),
      }),
    }, signal);
    const contentIds = Array.isArray(raw.contentIds) ? raw.contentIds : [];
    const recommendations: TreatmentRecommendations = raw.recommendations ?? {
      schemaVersion: "2.0",
      recommendations: contentIds.map((id) => ({ kind: "content" as const, id })),
    };
    const decision: TreatmentDecision = raw.decision ?? {
      schemaVersion: "2.1",
      recommendations: recommendations.recommendations,
    };
    const fallbackMeta = buildDecisionMetadata(request.context, contentIds, raw.workflowMatches ?? [], request);
    return {
      contentIds,
      ccre: raw.ccre,
      portfolio: raw.portfolio ?? null,
      workflowMatches: raw.workflowMatches ?? [],
      actionMatches: raw.actionMatches ?? [],
      recommendations,
      decision,
      renderedEntries: raw.renderedEntries,
      decisionId: raw.decisionId ?? fallbackMeta.decisionId,
      ttlSeconds: raw.ttlSeconds ?? fallbackMeta.ttlSeconds,
      expiresAt: raw.expiresAt ?? fallbackMeta.expiresAt,
      allowedTools: raw.allowedTools ?? fallbackMeta.allowedTools,
      directives: raw.directives ?? fallbackMeta.directives,
      arbitratedRecommendations: raw.arbitratedRecommendations ?? fallbackMeta.arbitratedRecommendations,
    };
  }

  async selectRecommendations(request: TreatmentRequest, signal?: AbortSignal): Promise<TreatmentRecommendationsResult> {
    const selection = await this.selectEligibleContent(request, signal);
    const recommendations = normalizeRecommendations(selection.decision);
    const response: TreatmentV3 = { schemaVersion: "3.0", recommendations };
    return { ...selection, response };
  }

  async recordOutcome(event: TreatmentOutcomeEvent, signal?: AbortSignal): Promise<TreatmentOutcomeResult> {
    return this.requestJson<TreatmentOutcomeResult>("/outcomes", {
      method: "POST",
      body: JSON.stringify(event),
    }, signal);
  }

  async bootstrapSession(request: SessionBootstrapRequest, signal?: AbortSignal): Promise<SessionBootstrapResult> {
    const started = Date.now();
    const fundingStatus = typeof this.ctx.funding === "object" ? "funded" : this.ctx.funding;
    try {
      const remote = await this.requestJson<SessionBootstrapResult>("/session/bootstrap", {
        method: "POST",
        body: JSON.stringify({
          ...request,
          scenarioId: this.ctx.state.scenarioId,
          ...(fundingStatus ? { fundingStatus } : {}),
        }),
      }, signal);
      return { ...remote, collapsed: true, elapsedMs: Date.now() - started };
    } catch (err) {
      if (!(err instanceof Error && err.message === "REMOTE_TS_HTTP_404")) throw err;
      const contexts = await this.listContexts(signal, request.filterCatalogForCustomer ? { mid: request.mid } : undefined);
      const contextIds = contexts.contexts.map((c) => c.contextId);
      const [propensity, pendingActions] = await Promise.all([
        request.includePropensity !== false && contextIds.length > 0
          ? this.getContextScores({ mid: request.mid, contextIds }, signal)
          : Promise.resolve(undefined),
        this.selectEligibleContent({ mid: request.mid, context: pendingActionsContext }, signal),
      ]);
      return {
        mid: request.mid,
        collapsed: false,
        elapsedMs: Date.now() - started,
        decisionId: pendingActions.decisionId ?? `ts_boot_${Date.now().toString(36)}`,
        ttlSeconds: pendingActions.ttlSeconds ?? DEFAULT_TS_DECISION_TTL_SECONDS,
        expiresAt: pendingActions.expiresAt ?? (Date.now() + DEFAULT_TS_DECISION_TTL_SECONDS * 1000),
        contexts,
        ...(propensity ? { propensity } : {}),
        pendingActions,
      };
    }
  }

  async verifyOutputClaims(request: OutputClaimVerifyRequest, signal?: AbortSignal): Promise<OutputClaimVerifyResult> {
    try {
      return await this.requestJson<OutputClaimVerifyResult>("/verify-output", {
        method: "POST",
        body: JSON.stringify(request),
      }, signal);
    } catch (err) {
      if (err instanceof Error && err.message === "REMOTE_TS_HTTP_404") {
        return verifyOutputClaimsLocal(request, "local_decision_check");
      }
      throw err;
    }
  }
}

export function createRemoteTsAdapterFactory(options: RemoteTsAdapterOptions): TsAdapterFactory {
  return (ctx) => new RemoteTsAdapter(options, ctx);
}

/**
 * Returns the default shared TsAdapterFactory:
 * - If `PZN_TS_ENDPOINT` is configured, connects all callers to the real HTTP TS service.
 * - Otherwise, uses the local FixtureTsAdapter mock.
 */
export function createDefaultTsAdapterFactory(env: NodeJS.ProcessEnv = process.env): TsAdapterFactory {
  const endpoint = env.PZN_TS_ENDPOINT?.trim();
  if (endpoint) {
    const apiKey = env.PZN_TS_API_KEY?.trim();
    return createRemoteTsAdapterFactory({
      endpoint,
      ...(apiKey ? { headers: { Authorization: `Bearer ${apiKey}` } } : {}),
    });
  }
  return createFixtureTsAdapterFactory();
}

function scopeToTsContext(scope: RecommendationEligibilityScope): TsAdapterContext {
  return {
    state: {
      scenarioId: scope.scenarioId ?? host.defaultScenarioId,
      ordinal: scope.ordinal ?? 1,
    },
    overrides: scope.overrides as readonly TreatmentOverride[] | undefined,
    ccreRules: scope.ccreRules as readonly MockCcreRule[] | undefined,
    portfolios: scope.portfolios as PortfolioSnapshotProvider | undefined,
    funding: scope.funding as FundingFact | undefined,
    suppressOnEvents: scope.suppressOnEvents,
    extraAttributeResolver: scope.extraAttributeResolver,
  };
}

/**
 * Exposes Treatment Selector (local fixture mock OR remote HTTP endpoint) as a standard,
 * optional RecommendationProvider — one provider among many, never special-cased by CEP.
 */
export function createTreatmentSelectorRecommendationProvider(
  factory: TsAdapterFactory = createDefaultTsAdapterFactory(),
): RecommendationProvider {
  const base = createTreatmentSelectorProvider((mid, contextId, signal) =>
    factory({ state: { scenarioId: host.defaultScenarioId, ordinal: 1 } })
      .selectEligibleContent({ mid, context: contextId }, signal),
  );
  return {
    ...base,
    listContexts: (scope, signal, filter) => factory(scopeToTsContext(scope)).listContexts(signal, filter),
    scoreContexts: (scope, request, signal) => factory(scopeToTsContext(scope)).getContextScores(request, signal),
    selectEligible: (scope, request, signal) => factory(scopeToTsContext(scope)).selectEligibleContent(request, signal),
    selectRecommendations: (scope, request, signal) => factory(scopeToTsContext(scope)).selectRecommendations(request, signal),
    recordOutcome: (scope, event, signal) => factory(scopeToTsContext(scope)).recordOutcome(event, signal),
    bootstrapSession: async (scope, request, signal) => {
      const adapter = factory(scopeToTsContext(scope));
      if (adapter.bootstrapSession) return adapter.bootstrapSession(request, signal);
      const started = Date.now();
      const contexts = await adapter.listContexts(signal, request.filterCatalogForCustomer ? { mid: request.mid } : undefined);
      const contextIds = contexts.contexts.map((c) => c.contextId);
      const [propensity, pendingActions] = await Promise.all([
        request.includePropensity !== false && contextIds.length > 0
          ? adapter.getContextScores({ mid: request.mid, contextIds }, signal)
          : Promise.resolve(undefined),
        adapter.selectEligibleContent({ mid: request.mid, context: pendingActionsContext }, signal),
      ]);
      return {
        mid: request.mid,
        collapsed: false,
        elapsedMs: Date.now() - started,
        decisionId: pendingActions.decisionId ?? `ts_boot_${Date.now().toString(36)}`,
        ttlSeconds: pendingActions.ttlSeconds ?? DEFAULT_TS_DECISION_TTL_SECONDS,
        expiresAt: pendingActions.expiresAt ?? (Date.now() + DEFAULT_TS_DECISION_TTL_SECONDS * 1000),
        contexts,
        ...(propensity ? { propensity } : {}),
        pendingActions,
      };
    },
    verifyOutputClaims: async (scope, request, signal) => {
      const adapter = factory(scopeToTsContext(scope));
      if (adapter.verifyOutputClaims) return adapter.verifyOutputClaims(request, signal);
      return verifyOutputClaimsLocal(request);
    },
  };
}

/**
 * Adapts any optional RecommendationProvider (or `undefined` when no recommendation provider
 * is configured) to the eligibility/discovery contract. When no provider is installed, returns
 * empty contexts/scores/recommendations cleanly without failing.
 */
export function adapterFromRecommendationProvider(
  provider: RecommendationProvider | undefined,
  ctx: TsAdapterContext,
): TsAdapter {
  const scope: RecommendationEligibilityScope = {
    scenarioId: ctx.state.scenarioId,
    ordinal: ctx.state.ordinal,
    overrides: ctx.overrides,
    ccreRules: ctx.ccreRules,
    portfolios: ctx.portfolios,
    funding: ctx.funding,
    suppressOnEvents: ctx.suppressOnEvents,
    extraAttributeResolver: ctx.extraAttributeResolver,
  };
  const emptySelection = (): TreatmentSelectionResult => ({
    contentIds: [],
    portfolio: null,
    workflowMatches: [],
    actionMatches: [],
    recommendations: { schemaVersion: "2.0", recommendations: [] },
    decision: { schemaVersion: "2.1", recommendations: [] },
  });
  return {
    async listContexts(signal, filter) {
      if (provider?.listContexts) return await provider.listContexts(scope, signal, filter) as ContextCatalog;
      return { ...catalog, contexts: [] };
    },
    async getContextScores(request, signal) {
      if (provider?.scoreContexts) return await provider.scoreContexts(scope, request, signal) as PropensityResult;
      return { scores: [] } as unknown as PropensityResult;
    },
    async getRankedEligibleIds(request, signal) {
      return (await this.selectEligibleContent(request, signal)).contentIds;
    },
    async selectEligibleContent(request, signal) {
      if (provider?.selectEligible) {
        return await provider.selectEligible(scope, request, signal) as TreatmentSelectionResult;
      }
      return emptySelection();
    },
    async selectRecommendations(request, signal) {
      if (provider?.selectRecommendations) {
        return await provider.selectRecommendations(scope, request, signal) as TreatmentRecommendationsResult;
      }
      const selection = await this.selectEligibleContent(request, signal);
      return {
        ...selection,
        response: { schemaVersion: "3.0", recommendations: normalizeRecommendations(selection.decision) },
      };
    },
    async recordOutcome(event, signal) {
      if (provider?.recordOutcome) {
        return await provider.recordOutcome(scope, event, signal);
      }
      return recordTsOutcome(event);
    },
    async bootstrapSession(request, signal) {
      if (provider?.bootstrapSession) {
        return await provider.bootstrapSession(scope, request, signal);
      }
      const started = Date.now();
      const contexts = await this.listContexts(signal, request.filterCatalogForCustomer ? { mid: request.mid } : undefined);
      const contextIds = contexts.contexts.map((c) => c.contextId);
      const [propensity, pendingActions] = await Promise.all([
        request.includePropensity !== false && contextIds.length > 0
          ? this.getContextScores({ mid: request.mid, contextIds }, signal)
          : Promise.resolve(undefined),
        this.selectEligibleContent({ mid: request.mid, context: pendingActionsContext }, signal),
      ]);
      return {
        mid: request.mid,
        collapsed: false,
        elapsedMs: Date.now() - started,
        decisionId: pendingActions.decisionId ?? `ts_boot_${Date.now().toString(36)}`,
        ttlSeconds: pendingActions.ttlSeconds ?? DEFAULT_TS_DECISION_TTL_SECONDS,
        expiresAt: pendingActions.expiresAt ?? (Date.now() + DEFAULT_TS_DECISION_TTL_SECONDS * 1000),
        contexts,
        ...(propensity ? { propensity } : {}),
        pendingActions,
      };
    },
    async verifyOutputClaims(request, signal) {
      if (provider?.verifyOutputClaims) {
        return await provider.verifyOutputClaims(scope, request, signal);
      }
      return verifyOutputClaimsLocal(request);
    },
  };
}

function fixtureRuleFor(state: FixtureState, context: string) {
  const scenario = scenariosById.get(state.scenarioId);
  if (!scenario) throw new Error("Unknown TS fixture scenario");
  return scenario.rules
    .filter((rule) => rule.fromTurn <= state.ordinal && (rule.context === context || rule.context === "*"))
    .sort((a, b) => b.fromTurn - a.fromTurn || Number(b.context === context) - Number(a.context === context))[0];
}

export function fixtureRejections(state: FixtureState, context: string): Rejection[] {
  return fixtureRuleFor(state, context)?.rejections ?? [];
}

export class TreatmentSelectorTimeout extends Error {
  constructor() { super("TS_TIMEOUT"); }
}

function recommendationsFor(contentIds: string[], matches: RuleWorkflowMatch[]): TreatmentRecommendations {
  const workflows = new Map<string, WorkflowCandidate & { forContentIds: string[] }>();
  for (const { contentId, workflow } of matches) {
    const key = JSON.stringify([workflow.id, workflow.version]);
    const candidate = workflows.get(key);
    if (!candidate) workflows.set(key, { ...workflow, forContentIds: [contentId] });
    else if (!candidate.forContentIds.includes(contentId)) candidate.forContentIds.push(contentId);
  }
  return { schemaVersion: "2.0", recommendations: [
    ...contentIds.map((id) => ({ kind: "content" as const, id })), ...workflows.values(),
  ] };
}

export class FixtureTsAdapter implements TsAdapter {
  private readonly fundingStatus?: "funded" | "unfunded";
  private readonly confirmation?: FirstDepositConfirmation;
  constructor(
    private readonly state: FixtureState,
    private readonly overrides: readonly TreatmentOverride[] = [],
    private readonly ccreRules: readonly MockCcreRule[] = [],
    private readonly portfolios: PortfolioSnapshotProvider = fixturePortfolioSnapshotProvider,
    funding?: FundingFact,
    private readonly extraAttributeResolver?: (
      personaId: string,
      requestedKeys: readonly string[],
    ) => Promise<Record<string, string | number | boolean>>,
    private readonly suppressOnEvents?: readonly string[],
  ) {
    if (typeof funding === "object") {
      this.confirmation = funding;
      this.fundingStatus = "funded";
    } else this.fundingStatus = funding;
  }

  private personaFor(mid: string) {
    const profile = findProfileByMid(mid);
    if (profile && profile.allowedScenarios.includes(this.state.scenarioId)) {
      return profile;
    }
    const persona = host.personas.find((entry) => (
      entry.syntheticMid === mid && entry.allowedScenarios.includes(this.state.scenarioId)
    ));
    if (!persona) throw new Error("UNCONFIGURED_TS_SCOPE");
    return persona;
  }

  async listContexts(signal?: AbortSignal, filter?: ContextCatalogFilterRequest): Promise<ContextCatalog> {
    signal?.throwIfAborted();
    if (this.state.scenarioId === "catalog-unavailable") throw new Error("TS_CONTEXT_CATALOG_UNAVAILABLE");
    const dynamicContexts = getActiveSelfServicePznProvider()?.listPublishedContextSummaries() ?? [];
    const merged = [...activeContexts];
    for (const ctx of dynamicContexts) {
      if (!merged.some((existing) => existing.contextId === ctx.contextId)) {
        merged.push(ctx);
      }
    }
    if (!filter?.mid) {
      return merged.length === activeContexts.length ? activeContextCatalog : { ...catalog, contexts: merged };
    }
    // Step 4: Filter active topic catalog to contexts this customer MID can be served on.
    const selfServiceProvider = getActiveSelfServicePznProvider();
    const filtered = merged.filter((ctx) => {
      const baseIds = tsFixtures.base[ctx.contextId];
      if (baseIds && baseIds.length > 0) {
        const allSuppressed = baseIds.every((id) => Boolean(findSuppressingOutcome(filter.mid!, ctx.contextId, id)));
        if (allSuppressed) return false;
        return true;
      }
      if (selfServiceProvider) {
        const evaluated = selfServiceProvider.evaluatePublishedForTs(filter.mid!, ctx.contextId);
        if (evaluated && !evaluated.contextGatePassed) return false;
      }
      return true;
    });
    return { ...catalog, contexts: filtered };
  }

  async bootstrapSession(request: SessionBootstrapRequest, signal?: AbortSignal): Promise<SessionBootstrapResult> {
    signal?.throwIfAborted();
    const started = Date.now();
    const contexts = await this.listContexts(
      signal,
      request.filterCatalogForCustomer !== false ? { mid: request.mid, domain: request.domain } : undefined,
    );
    const contextIds = contexts.contexts.map((c) => c.contextId);
    const propensity = request.includePropensity !== false && contextIds.length > 0
      ? await this.getContextScores({ mid: request.mid, contextIds }, signal)
      : undefined;
    const pendingActions = await this.selectEligibleContent({ mid: request.mid, context: pendingActionsContext }, signal);
    return {
      mid: request.mid,
      collapsed: true,
      elapsedMs: Date.now() - started,
      decisionId: pendingActions.decisionId ?? `ts_boot_${Date.now().toString(36)}`,
      ttlSeconds: pendingActions.ttlSeconds ?? DEFAULT_TS_DECISION_TTL_SECONDS,
      expiresAt: pendingActions.expiresAt ?? (Date.now() + DEFAULT_TS_DECISION_TTL_SECONDS * 1000),
      contexts,
      ...(propensity ? { propensity } : {}),
      pendingActions,
    };
  }

  async verifyOutputClaims(request: OutputClaimVerifyRequest, signal?: AbortSignal): Promise<OutputClaimVerifyResult> {
    signal?.throwIfAborted();
    return verifyOutputClaimsLocal(request, "local_decision_check");
  }

  async getContextScores({ mid, contextIds }: ContextScoresRequest, signal?: AbortSignal): Promise<PropensityResult> {
    signal?.throwIfAborted();
    return scoreContexts(this.personaFor(mid).personaId, this.state.scenarioId, contextIds);
  }

  async getRankedEligibleIds(request: TreatmentRequest, signal?: AbortSignal): Promise<string[]> {
    return (await this.selectEligibleContent(request, signal)).contentIds;
  }

  async selectEligibleContent(request: TreatmentRequest, signal?: AbortSignal) {
    const { mid, context, accountId, overrideCashCents } = request;
    signal?.throwIfAborted();
    const persona = this.personaFor(mid);
    const confirmation = this.confirmation;
    if (confirmation && confirmation.mid !== mid) throw new Error("FUNDING_MEMBER_MISMATCH");
    const account = accountId ? memberRetirementAccounts(mid).find((item) => item.id === accountId) : undefined;
    if (accountId && (!account || context !== "learning")) throw new Error("RETIREMENT_ACCOUNT_UNAVAILABLE");
    const activeRules = effectiveCcreRules(this.state.scenarioId, context, tsFixtures.defaultCcreRules, this.ccreRules);
    const scopedActionRules = tsFixtures.actionRules.filter((rule) => rule.contextId === context);
    const evaluate = async (ids: string[], rules: MockCcreRule[], published: RuleWorkflowMatch[] = [], contextAllowed = true) => {
      const needsPortfolio = rules.some(({ contentId, condition }) => (
        ids.includes(contentId) && condition.kind === "attribute" && condition.namespaceId === "portfolio"
      ));
      const needsActionPortfolio = scopedActionRules.some(({ condition }) => condition.kind === "attribute" && condition.namespaceId === "portfolio");
      const reading = (needsPortfolio || needsActionPortfolio) && overrideCashCents === undefined ? await this.portfolios.read(mid, signal) : null;
      signal?.throwIfAborted();
      const portfolio = reading ? portfolioSnapshotSchema.parse(reading) : null;
      const effectiveCashCents = overrideCashCents !== undefined ? overrideCashCents : portfolio?.cashCents;
      const smassAttrKeys = [
        ...new Set(
          rules
            .filter(({ contentId, condition }) => ids.includes(contentId) && condition.kind === "attribute" && condition.namespaceId.startsWith("smass_"))
            .map(({ condition }) => (condition.kind === "attribute" ? `${condition.namespaceId}.${condition.attributeId}` : "")),
        ),
      ].filter(Boolean);
      const extraAttributes =
        smassAttrKeys.length > 0 && this.extraAttributeResolver
          ? await this.extraAttributeResolver(persona.personaId, smassAttrKeys)
          : undefined;
      const input = {
        ...this.state, contextId: context, personaId: persona.personaId, portfolioCashCents: effectiveCashCents, fundingStatus: this.fundingStatus,
        ...(account && { beneficiaryStatus: account.beneficiary === null ? "missing" as const : "on_file" as const }),
        ...(extraAttributes && { extraAttributes }),
      };
      const result = applyMockCcreRules([...ids], rules, input);
      let ccreEval: MockCcreEvaluation | undefined = result.ccre;
      if (request.signals?.suppressPromotions) {
        const promoIds = result.contentIds.filter((id) => /offer|sweep|promo/i.test(id));
        if (promoIds.length > 0) {
          result.contentIds = result.contentIds.filter((id) => !promoIds.includes(id));
          if (!ccreEval) ccreEval = { beforeRules: [...ids], results: [] };
          for (const promoId of promoIds) {
            ccreEval.results.push({
              name: "Empathy & Hardship Guardrail",
              contentId: promoId,
              outcome: "excluded",
              reason: `Suppressed promotional treatment due to empathy signal (${request.signals.sentiment ?? "hardship"}).`,
            });
          }
          result.ccre = ccreEval;
        }
      }
      const fundingRule = rules.find((rule) => rule.contentId === "fund_account");
      const condition = fundingRule?.condition;
      const evaluatedFunding = result.ccre?.results.find((rule) => rule.contentId === "fund_account" && rule.outcome !== "outside_list");
      if (confirmation && result.ccre && evaluatedFunding && condition?.kind === "attribute"
        && condition.namespaceId === "account" && condition.attributeId === "funding_status") {
        result.ccre.fundingCheck = { confirmation, rule: evaluatedFunding.name, condition: formatGlossaryCondition(condition),
          actual: input.fundingStatus!, eligible: evaluatedFunding.outcome === "matched" };
      }
      const actionMatches = contextAllowed ? scopedActionRules.filter(({ condition }) => matchesCondition(condition, input)) : [];
      const workflowMatches = result.contentIds.flatMap((contentId) => {
        const rule = rules.find((r) => r.contentId === contentId);
        const matched = result.ccre?.results.some((r) => r.contentId === contentId && r.outcome === "matched");
        if (rule?.workflow !== undefined) {
          const ready = rule.workflowRequiresContentIds?.every((id) => result.contentIds.includes(id)) ?? true;
          return matched && ready && rule.workflow ? [{ contentId, name: rule.name, workflow: rule.workflow, condition: rule.condition, requiresContentIds: rule.workflowRequiresContentIds }] : [];
        }
        return published.filter((match) => match.contentId === contentId);
      });
      const recommendations = recommendationsFor(result.contentIds, workflowMatches);
      const decision: TreatmentDecision = { schemaVersion: "2.1", recommendations: [
        ...recommendations.recommendations.filter((item) => item.kind === "content"),
        ...actionMatches.map((rule) => rule.action),
        ...recommendations.recommendations.filter((item) => item.kind === "workflow"),
      ] };
      const meta = buildDecisionMetadata(context, result.contentIds, workflowMatches, request);
      return { ...result, portfolio, workflowMatches, actionMatches, recommendations, decision, ...meta };
    };
    const isBuiltInContext = treatmentContexts.some((entry) => entry.contextId === context);
    const selfServiceProvider = getActiveSelfServicePznProvider();
    const selfServicePub = selfServiceProvider?.getPublishedPublication(context);
    if (selfServicePub && (!isBuiltInContext || selfServicePub.version > 1 || selfServicePub.rules.some((rule) => rule.workflow))) {
      const overrides = {
        ...(this.fundingStatus && { "account.funding_status": this.fundingStatus }),
        ...(overrideCashCents !== undefined && { "portfolio.cash_usd": overrideCashCents / 100 }),
        ...(account && { "customer.beneficiary_status": account.beneficiary === null ? "missing" : "on_file" }),
      };
      const evalResult = selfServiceProvider!.evaluatePublishedForTs(mid, context, overrides);
      if (evalResult) {
        const contentIds = evalResult.eligibleContents.map((c) => c.contentId);
        const beforeRules = [
          ...evalResult.eligibleContents.map((c) => c.contentId),
          ...evalResult.filteredOutContents.map((c) => c.contentId),
        ];
        let publishedFundingCheck: MockCcreEvaluation["fundingCheck"];
        const ccreResults = [...evalResult.eligibleContents, ...evalResult.filteredOutContents].map((card) => {
          const rules = [...evalResult.contextRuleResults, ...evalResult.ruleResults.filter((r) => card.attachedRuleIds.includes(r.ruleId))];
          if (confirmation && card.contentId === "fund_account") {
            for (const rule of rules) {
              const check = rule.clauses.find((c) => c.namespaceId === "account" && c.attributeId === "funding_status");
              if (check) {
                publishedFundingCheck = { confirmation, rule: rule.ruleName, condition: check.reason,
                  actual: String(check.actualValue), eligible: card.eligible };
                if (!rule.effectiveAllow) break;
              }
            }
          }
          const rule = rules.length === 1 ? rules[0] : undefined;
          const clause = rule?.effect === "include_when_true" && rule.clauses.length === 1 ? rule.clauses[0] : undefined;
          const cashAboveCents = clause?.namespaceId === "portfolio" && clause.attributeId === "cash_usd" && clause.operator === "gt" && typeof clause.expectedValue === "number" ? Math.round(clause.expectedValue * 100) : undefined;
          return {
            name: rules.map((r) => r.ruleName).join(", ") || card.reason,
            contentId: card.contentId, outcome: card.eligible ? "matched" as const : "excluded" as const,
            reason: [card.reason, ...rules.flatMap((r) => r.clauses.map((c) => c.reason))].join(" "),
            ...(cashAboveCents !== undefined && { cashAboveCents }),
          };
        });
        // Published eligibility is the outer limit. An attached rule can only narrow that set.
        const suppressedFromPublished: MockCcreEvaluation["results"] = [];
        const unsuppressedIds = contentIds.filter((contentId) => {
          const hit = findSuppressingOutcome(mid, context, contentId);
          if (hit) {
            suppressedFromPublished.push({
              name: "TS Closed-Loop Outcome Suppression",
              contentId,
              outcome: "excluded",
              reason: `Suppressed by TS outcome "${hit.event}" (${hit.outcomeId})`,
            });
            return false;
          }
          return true;
        });
        const overlay = activeRules.filter((rule) => this.ccreRules.some((r) =>
          r.scenarioId === rule.scenarioId && r.contextId === context && r.contentId === rule.contentId));
        const evaluated = await evaluate(unsuppressedIds, overlay, evalResult.workflowMatches, evalResult.contextGatePassed);
        return {
          ...evaluated,
          renderedEntries: evalResult.eligibleContents.flatMap((card) => {
            const template = selfServicePub.contents.find((entry) => entry.contentId === card.contentId);
            if (!template || !evaluated.contentIds.includes(card.contentId)) return [];
            const entry = pznTextContentToCatalogEntry({ ...template, headline: card.headline, body: card.renderedBody });
            return [{ ...entry, sourceRef: `${entry.sourceRef}@${context}:v${selfServicePub.version}` }];
          }),
          ccre: { beforeRules, results: [...ccreResults, ...suppressedFromPublished, ...(evaluated.ccre?.results ?? [])],
            fundingCheck: evaluated.ccre?.fundingCheck ?? publishedFundingCheck },
        };
      }
    }
    if (!isBuiltInContext) {
      throw new Error("UNCONFIGURED_TS_SCOPE");
    }

    const override = treatmentOverride(this.overrides, this.state.scenarioId, context)?.output;
    const fixture = override ? undefined : fixtureRuleFor(this.state, context);
    if (override?.mode === "timeout" || fixture?.error) throw new TreatmentSelectorTimeout();
    let ids = override?.mode === "empty" ? [] : (override?.contentIds ?? fixture?.eligible ?? tsFixtures.base[context]);
    if (!override && !fixture && context === "next-step" && this.fundingStatus === "funded") ids = [...ids, "account_first_deposit_complete"];
    const suppressedResults: MockCcreEvaluation["results"] = [];
    ids = ids.filter((contentId) => {
      const hit = findSuppressingOutcome(mid, context, contentId);
      if (hit) {
        suppressedResults.push({
          name: "TS Closed-Loop Outcome Suppression",
          contentId,
          outcome: "excluded",
          reason: `Suppressed by TS outcome "${hit.event}" (${hit.outcomeId})`,
        });
        return false;
      }
      return true;
    });
    const evaluated = await evaluate(ids, activeRules);
    if (suppressedResults.length > 0) {
      return {
        ...evaluated,
        ccre: {
          beforeRules: [...(evaluated.ccre?.beforeRules ?? []), ...suppressedResults.map((r) => r.contentId)],
          results: [...(evaluated.ccre?.results ?? []), ...suppressedResults],
          fundingCheck: evaluated.ccre?.fundingCheck,
        },
        renderedEntries: undefined,
      };
    }
    return { ...evaluated, renderedEntries: undefined };
  }

  async recordOutcome(event: TreatmentOutcomeEvent, signal?: AbortSignal): Promise<TreatmentOutcomeResult> {
    signal?.throwIfAborted();
    return recordTsOutcome(event, this.suppressOnEvents);
  }

  async selectRecommendations(request: TreatmentRequest, signal?: AbortSignal) {
    const selection = await this.selectEligibleContent(request, signal);
    const eligible = new Set(selection.contentIds);
    const recommendations = normalizeRecommendations(selection.decision);
    const funding = recommendations.find((entry) => entry.kind === "workflow" && entry.id === "account.funding.preview");
    const extensions: Omit<Extract<Recommendation, { kind: "capability" | "workflow" }>, "rank">[] = agenticRecommendations
      .filter(({ context, requiresContentIds }) => context === request.context && requiresContentIds.every((id) => eligible.has(id)))
      .map(({ id }) => ({ kind: "capability", id, version: "1.0.0" }));
    if (funding && !this.fundingStatus) extensions.push({ kind: "workflow", id: funding.id, version: "2.0.0" });
    const response: TreatmentV3 = {
      schemaVersion: "3.0", recommendations: [...recommendations, ...extensions.map((entry, index) => (
        { ...entry, rank: recommendations.length + index + 1 }
      ))],
    };
    return { ...selection, response };
  }
}
