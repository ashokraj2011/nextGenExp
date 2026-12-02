import { serverTenantId } from "./tenant";
import { hydrateTenantSlashCommands } from "./slash-commands";
import type { EvaluationRow } from "../../packages/contracts/evaluation";
import { axeBudget, experienceAgentId, type ExecutionBudget } from "../../packages/contracts/agentic";
import { availableFundingOptions, fundingPreviewFrom } from "../../packages/capabilities";
import { AgenticExecution } from "./agentic-execution";
import { axeAgentConfig } from "./agentic-model";
import { axeToolAction, ExperienceAgent } from "./experience-agent";
import { dirname, resolve } from "node:path";
import { ASK_USER, defineTool, digestJson, estimateJsonTokens, estimateTokens, SField, ToolError } from "@sfield/core";
import type { ConfigDocument, DefineToolInput, JsonObject, JsonValue, Principal, RunRecord, RunResult, ToolHandlerContext, Verifier } from "@sfield/core";
import { SqlitePersistence } from "@sfield/store-sqlite";
import host from "../../fixtures/host.json";
import { findProfileById, type PersonaRecord } from "../../packages/customer-profiles";
import { MAX_MESSAGE_LENGTH, metricReadingSchema, TURN_DEADLINE, type BalanceProof, type Scope } from "../../packages/contracts/domain";
import {
  fundingAgentId, fundingAgentToolLimit, fundingOptionsSchema, fundingToolRef, fundingToolVersion,
  treatmentRecommendationsVersion, treatmentDecisionVersion,
} from "../../packages/contracts/funding-workflow";
import { readRetirementView } from "../../packages/retirement-accounts";
import { retirementListIntent, retirementBeneficiaryIntent } from "../../packages/contracts/retirement-accounts";
import { retirementAccountsResultSchema } from "../../packages/contracts/model-schemas";
import { goalProgressSchema, isHomeGoalSummary } from "../../packages/contracts/goal-progress";
import { projectExtraGoalSavings } from "../../packages/capabilities/calculations";
import { goalScenarioSource } from "./goal-scenarios";
import {
  balanceInputSchema, balanceResultSchema, compositionOutputSchema, contextResultSchema, portfolioInputSchema, portfolioResultSchema,
  glossaryInputSchema, glossaryResultSchema, goalProgressInputSchema, goalProgressResultSchema, goalSavingsInputSchema, goalSavingsResultSchema,
  fundingAgentResultSchema, fundingOptionsResultSchema, fundingReadInputSchema, fundingStatusResultSchema, fundingPreviewInputSchema,
  fundingPreviewResultSchema, treatmentRecommendationsResultSchema, treatmentDecisionResultSchema,
  propensityInputSchema, propensityResultSchema, routingOutputSchema,
  treatmentInputSchema, treatmentResultSchema, turnInputSchema,
} from "../../packages/contracts/model";
import { isPortfolioSummary } from "../../packages/contracts/portfolio";
import {
  leavingWorkQuestion, portfolioSummaryQuestion, routingIntents, routingQuestions,
  ROUTING_HISTORY_TURNS, ROUTING_HISTORY_REQUEST_LENGTH, ROUTING_HISTORY_REPLY_LENGTH,
} from "../../packages/contracts/routing-intents";
import { defaultTsPackConfig, sfieldTools, toolKeys, toolVersion, type MockCcreEvaluation, type ToolKey, type ToolSetup } from "../../packages/contracts/tool-setup";
import {
  recommendationArbitrateInputJsonSchema,
  recommendationArbitrateInputSchema,
  recommendationArbitrateResultJsonSchema,
  recommendationArbitrateResultSchema,
  recommendationArbitrateToolId,
  recommendationArbitrateToolRef,
  recommendationArbitrateToolVersion,
  treatmentOutcomeEventSchema,
  treatmentOutcomeInputJsonSchema,
  treatmentOutcomeResultJsonSchema,
  treatmentOutcomeResultSchema,
  type OutputClaimVerifyResult,
  type RecommendationArbitrateResult,
  type RecommendationDomain,
  type RecommendationProvider,
  type RecommendationProviderDescriptor,
  type SessionBootstrapResult,
  type TreatmentOutcomeEvent,
  type TreatmentOutcomeResult,
} from "../../packages/contracts/recommendation-provider";
import {
  emotionalAssessmentJsonSchema,
  emotionalAssessmentSchema,
  empathyAssessInputJsonSchema,
  empathyAssessInputSchema,
  empathyAssessToolId,
  empathyAssessToolRef,
  empathyAssessToolVersion,
  type EmotionalAssessment,
  type EmpathyAssessInput,
} from "../../packages/contracts/empathy";
import { assessEmotionalState, firstNameOf } from "./response-personalizer";
import { customer360ReadToolId, customer360ReadToolRef, customer360ReadToolVersion } from "./mcp-exposure-store";
import {
  createCustomer360NbaProvider,
  createOpsRunbookProvider,
  createSalesDealDeskProvider,
  createTreatmentSelectorProvider,
  RecommendationArbitrator,
  RecommendationProviderRegistry,
} from "../../packages/recommendations";
import type { Customer360Service } from "./customer-360";
import type { OpsIncidentStore } from "./ops-store";
import type { SalesDealStore } from "./sales-store";
import type { ConnectorStore } from "./connector-store";
import type { WriteAuditStore } from "./write-audit";
import type { SelfServicePznStore } from "./self-service-pzn-store";
import { canonicalJson, type ApprovalStore } from "./approval-store";
import { rehydrateObjectStrings, scrubNeutralModelRequest, type PiiFirewallStore } from "./pii-firewall";
import type { CepTelemetry } from "./telemetry";
import { PznApprovalError, splitApprovalId, verifyPznApproval } from "./pzn-approvals";
import { needsApproval, TaskCallExecutor, taskToolId, type IntegrationTaskRuntime, type IntegrationTaskStore } from "./integration-tasks";
import { taskEnvelopeJsonSchema, type Integration, type TaskContract } from "../../packages/contracts/integration-task";
import { SFieldError, sharedValidator, type ExecutionScope } from "@sfield/core";
import {
  pznDataDictionaryToolId,
  pznDataDictionaryToolInputJsonSchema,
  pznGenericToolResultJsonSchema,
  pznRuleMetadataToolId,
  pznRuleMetadataToolInputJsonSchema,
  pznSfieldToolRefs,
  pznSfieldToolVersion,
  pznTreatmentSelectorToolId,
  pznTreatmentSelectorToolInputJsonSchema,
} from "../../packages/contracts/self-service-pzn";
import type { CustomerProfileStore } from "../../packages/customer-profiles";
import type { DomainWriteAuditEntry } from "../../packages/contracts/api";
import { compileComposerInstructions, compileRouterInstructions } from "../../packages/experience/prompt-compiler";

import {
  connectorInvokeToolId,
  connectorInvokeToolRef,
  connectorInvokeToolVersion,
  createPlatformToolPack,
  domainWriteToolId,
  domainWriteToolRef,
  domainWriteToolVersion,
} from "./tool-packs/platform-tools";
import { createSelfServicePznToolPack } from "./tool-packs/self-service-pzn-tools";

export {
  connectorInvokeToolId,
  connectorInvokeToolRef,
  connectorInvokeToolVersion,
  domainWriteToolId,
  domainWriteToolRef,
  domainWriteToolVersion,
};
import {
  activeContextCatalog,
  adapterFromRecommendationProvider,
  createRemoteTsAdapterFactory,
  createTreatmentSelectorRecommendationProvider,
  DEFAULT_TS_DECISION_TTL_SECONDS,
  fixtureEligibleSets,
  intersectAllowedTools,
  listTsOutcomes,
  verifyOutputClaimsLocal,
  type ContextScoresRequest,
  type FixtureState,
  type TreatmentRequest,
} from "../../packages/ts-adapter";
import { EligibilityAuthority } from "./eligibility-authority";
import { nextStepContext, workspaceFundingContext, type WorkspaceNextStep } from "../../packages/contracts/workspace";
import { beneficiaryReviewWorkflow, workflowDefinition } from "../../packages/contracts/customer-workflows";
import { nextStepRecommendation, workflowOfferSource } from "./funding-offer";
import { mockRuleGlossary } from "../../packages/rule-glossary";
import type { RuleGlossary } from "../../packages/contracts/rule-glossary";
import { fixturePortfolioSnapshotProvider, type PortfolioSnapshotProvider } from "../../packages/portfolio-snapshot";
import { fixtureGoalProgressProvider, type GoalProgressProvider } from "../../packages/goal-progress";
import { contentCatalog, lookupContent, modelBundle, readDemoBalance, resolveCandidates } from "../../packages/experience/content";
import { checkFresh, Rejected, requireCheck, verifyContextProposal, verifyExperience, verifyRoute } from "../../packages/experience/verify";
import { makeId } from "../../packages/experience/compile";
import type { GatewayExchange, TimedCall, TurnExchangeStage } from "../../packages/contracts/inspector";
import { configureCopilotAcp } from "./copilot-acp";
import { configureGateway, type GatewaySettings } from "./gateway";
import { FundingAgent, fundingAgentInstructions } from "./funding-agent";
import { ApiError, stageAgent, type ConversationRecord, type Stage, type StageAttempt, type Store, type TurnRecord } from "./store";
import { readTurnPayloads } from "./turn-payloads";

const toolRefs = {
  catalog: `${sfieldTools.catalog.id}@${toolVersion}`,
  propensity: `${sfieldTools.propensity.id}@${toolVersion}`,
  selection: `${sfieldTools.selection.id}@${toolVersion}`,
  outcome: `${sfieldTools.outcome.id}@${toolVersion}`,
  recommendations: `${sfieldTools.selection.id}@${treatmentRecommendationsVersion}`,
  decisions: `${sfieldTools.selection.id}@${treatmentDecisionVersion}`,
  balances: `${sfieldTools.balances.id}@${toolVersion}`,
  glossary: `${sfieldTools.glossary.id}@${toolVersion}`,
  retirementAccounts: `${sfieldTools.retirementAccounts.id}@${toolVersion}`,
  portfolio: `${sfieldTools.portfolio.id}@${toolVersion}`,
  goal: `${sfieldTools.goal.id}@${toolVersion}`,
  goalScenario: `${sfieldTools.goalScenario.id}@${toolVersion}`,
  fundingOptions: fundingToolRef("fundingOptions"),
  fundingStatus: fundingToolRef("fundingStatus"),
  fundingPreview: fundingToolRef("fundingPreview"),
  arbitrateRecommendations: recommendationArbitrateToolRef,
  empathyAssess: empathyAssessToolRef,
  customer360Read: customer360ReadToolRef,
} as const;
const registryPurposes = {
  catalogScopeId: "pzn-context-discovery",
  tsScopeId: "pzn-treatment-selection",
  glossaryScopeId: "pzn-ccre-glossary",
  retirementScopeId: "pzn-retirement-accounts",
  portfolioScopeId: "pzn-portfolio-snapshot",
  goalScopeId: "pzn-goal-progress",
  goalScenarioScopeId: "pzn-goal-savings-preview",
  workflowScopeId: "pzn-customer-workflow",
} as const;
const registryBoundaries = {
  catalog: "catalogScopeId", propensity: "catalogScopeId", selection: "tsScopeId", glossary: "glossaryScopeId", portfolio: "portfolioScopeId",
  retirementAccounts: "retirementScopeId", goal: "goalScopeId", goalScenario: "goalScenarioScopeId",
  fundingOptions: "workflowScopeId", fundingStatus: "workflowScopeId", fundingPreview: "workflowScopeId",
} as const;
export function principalFor(id: string, scope?: Pick<Scope, "userId" | "personaId" | "domainId">): Principal {
  const persona = scope?.personaId ? findProfileById(scope.personaId) : undefined;
  const identifiers: Record<string, string> = {};
  if (persona?.syntheticMid) identifiers.mid = persona.syntheticMid;
  if (scope?.personaId) identifiers.personaId = scope.personaId;
  if (scope?.domainId) identifiers.domainId = scope.domainId;
  return {
    tenantId: serverTenantId,
    subjectId: id,
    kind: "human",
    roles: ["pzn-demo", "pzn-developer"],
    attributes: scope?.domainId ? { domainId: scope.domainId, userId: scope.userId ?? scope.personaId } : {},
    ...(Object.keys(identifiers).length > 0 ? { identifiers } : {}),
  };
}
const actions = new Set<string>([
  ...toolKeys.map((key) => sfieldTools[key].id),
  recommendationArbitrateToolId,
  empathyAssessToolId,
  customer360ReadToolId,
  pznTreatmentSelectorToolId,
]);
export const sfieldNamespace = "pzn-experience-runtime";

function requireToolEnabled(turn: TurnRecord, key: ToolKey) {
  if (turn.toolSetup?.enabled[key] === false) throw new ToolError("TOOL_DISABLED");
}

/** The same capacity rule the runtime applies at startup, for testing a gateway configuration before activating it. */
export function checkGatewayCapacity(settings: GatewaySettings) {
  checkModelCapacity(settings, compileRouterInstructions(), compileComposerInstructions());
}

function checkModelCapacity(settings: GatewaySettings, routerText: string, composerText: string) {
  const usable = Math.min(12_000, settings.contextWindow - settings.maxOutputTokens - 384);
  const questions = estimateJsonTokens(host.clarificationQuestions);
  const message = estimateTokens("X".repeat(MAX_MESSAGE_LENGTH));
  const history = Array.from({ length: ROUTING_HISTORY_TURNS }, () => ({
    request: "X".repeat(ROUTING_HISTORY_REQUEST_LENGTH), contextId: "learning",
    intentId: "beneficiary_update_steps", clarificationQuestion: leavingWorkQuestion,
    assistantReply: "X".repeat(ROUTING_HISTORY_REPLY_LENGTH),
    displayedContent: ["Retirement planning basics", "Update your beneficiaries"],
  }));
  const routing = estimateTokens(routerText) + estimateJsonTokens(activeContextCatalog) + estimateJsonTokens(routingOutputSchema)
    + estimateJsonTokens(routingIntents) + estimateJsonTokens(routingQuestions) + estimateJsonTokens(history) + message + 600;
  const largestBundle = Math.max(...fixtureEligibleSets.map((ids) => estimateJsonTokens(modelBundle({
    decisionId: "decision_capacity_check", scope: { principalId: "", personaId: "", conversationId: "", turnId: "" },
    routeDecisionId: "", contextId: "", catalogVersion: contentCatalog.catalogVersion,
    issuedAt: 0, expiresAt: 0, selectionMode: "preserve_ts_rank", partial: false, composerRunId: null,
    candidates: resolveCandidates(ids).candidates,
  }))));
  const composition = estimateTokens(composerText) + estimateJsonTokens(compositionOutputSchema)
    + Math.max(largestBundle, estimateJsonTokens(history))
    + questions + message + 1_450;
  if (Math.max(routing, composition) * 1.10 > usable) {
    throw new Error("The configured model context window cannot fit the complete demo catalog or candidate bundle.");
  }
}

function runtimeConfig(settings: GatewaySettings, model: JsonObject, budget: ExecutionBudget): ConfigDocument {
  const routerText = compileRouterInstructions();
  const composerText = compileComposerInstructions();
  checkModelCapacity(settings, routerText, composerText);
  const readOnly = { preset: "read_only" };
  const context = { output_reserve_tokens: settings.maxOutputTokens };
  const memory = { conversation: false, preferences: "off", facts: "off" };
  return {
    version: 1,
    models: { default: model },
    agents: {
      [experienceAgentId]: axeAgentConfig(context, memory, budget),
      "context-router": {
        instructions: routerText,
        tools: [], memory, context, policy: readOnly,
        budget: { max_model_calls: 2, max_provider_attempts: 2, max_tool_calls: 0, max_tool_attempts: 0, max_active_seconds: 42, max_elapsed_seconds: 45 },
        output: { stream: false, max_repairs: 1, verifier: "contextSelection", schema: routingOutputSchema },
      },
      "experience-composer": {
        instructions: composerText,
        tools: [toolRefs.balances], memory, context, policy: readOnly,
        budget: { max_model_calls: 4, max_provider_attempts: 4, max_tool_calls: 1, max_tool_attempts: 1, max_active_seconds: 42, max_elapsed_seconds: 45 },
        output: { stream: false, max_repairs: 1, verifier: "experience", schema: compositionOutputSchema },
      },
      [fundingAgentId]: {
        instructions: fundingAgentInstructions,
        tools: [toolRefs.fundingStatus, toolRefs.fundingOptions, toolRefs.fundingPreview],
        memory, context, policy: readOnly,
        budget: {
          max_tool_calls: fundingAgentToolLimit, max_tool_attempts: fundingAgentToolLimit,
          max_model_calls: fundingAgentToolLimit + 2, max_provider_attempts: fundingAgentToolLimit + 3,
          max_active_seconds: 85, max_elapsed_seconds: 345,
        },
        output: { stream: false, max_repairs: 1, verifier: "fundingPreview", schema: fundingAgentResultSchema },
      },
    },
  };
}

export class Runtime implements IntegrationTaskRuntime {
  private sf!: SField;
  private readonly empathyObservers = new Map<string, (timing: TimedCall) => void>();
  readonly funding: FundingAgent;
  readonly experiences: ExperienceAgent;
  readonly eligibility: EligibilityAuthority;
  private constructor(
    private readonly store: Store,
    private readonly now: () => number,
    private readonly inspection: ReturnType<typeof configureGateway>["inspection"],
    private readonly portfolioSnapshots: PortfolioSnapshotProvider,
    private readonly goalProgressProvider: GoalProgressProvider,
    readonly goalBudget: ExecutionBudget,
    private readonly customer360?: Customer360Service,
    private readonly opsStore?: OpsIncidentStore,
    private readonly salesStore?: SalesDealStore,
    private readonly profileStore?: CustomerProfileStore,
    private readonly writeAudit?: WriteAuditStore,
    private readonly connectorStore?: ConnectorStore,
    private readonly selfServicePzn?: SelfServicePznStore,
    private readonly approvalStore?: ApprovalStore,
    private readonly integrationTasks?: IntegrationTaskStore,
    private readonly piiFirewall?: PiiFirewallStore,
    private readonly telemetry?: CepTelemetry,
    private readonly modelMeta?: { provider: string; model: string },
    private readonly gatewaySettings?: GatewaySettings,
    private readonly dataDir?: string,
    private readonly recommendationRegistry: RecommendationProviderRegistry = new RecommendationProviderRegistry([createTreatmentSelectorRecommendationProvider()]),
  ) {
    this.integrationExecutor = new TaskCallExecutor(integrationTasks?.orders, connectorStore);
    this.eligibility = new EligibilityAuthority(store, now);
    this.funding = new FundingAgent(store, () => this.sf, now);
    const execution = new AgenticExecution(store, () => this.sf, now, (turnId) => this.current(turnId), portfolioSnapshots, goalProgressProvider, goalBudget, recommendationRegistry);
    this.experiences = new ExperienceAgent(execution, () => this.sf);
  }

  private smassBridge?: {
    effectiveRuleGlossary: (domainId?: "wealth") => RuleGlossary;
    evaluateSmassCcreAttributes: (
      domainId: "wealth",
      customerId: string,
      requestedKeys: readonly string[],
    ) => Promise<Record<string, string | number | boolean>>;
  };

  setSmassBridge(bridge: {
    effectiveRuleGlossary: (domainId?: "wealth") => RuleGlossary;
    evaluateSmassCcreAttributes: (
      domainId: "wealth",
      customerId: string,
      requestedKeys: readonly string[],
    ) => Promise<Record<string, string | number | boolean>>;
  }) {
    this.smassBridge = bridge;
  }

  /** Exposes the underlying @sfield/core SField runtime (e.g., for mounting @sfield/studio). */
  get sfieldInstance(): SField {
    return this.sf;
  }

  static async open(
    store: Store, path: string, settings: GatewaySettings, now: () => number,
    inspectorEnabled = false, portfolioSnapshots = fixturePortfolioSnapshotProvider, goalProgressProvider = fixtureGoalProgressProvider, goalBudget: ExecutionBudget = axeBudget,
    extraProviders?: {
      customer360?: Customer360Service;
      opsStore?: OpsIncidentStore;
      salesStore?: SalesDealStore;
      profileStore?: CustomerProfileStore;
      writeAudit?: WriteAuditStore;
      connectorStore?: ConnectorStore;
      selfServicePzn?: SelfServicePznStore;
      approvalStore?: ApprovalStore;
      integrationTasks?: IntegrationTaskStore;
      piiFirewall?: PiiFirewallStore;
      telemetry?: CepTelemetry;
      recommendationRegistry?: RecommendationProviderRegistry;
    },
  ) {
    const record = inspectorEnabled ? (id: string, exchange: GatewayExchange) => store.saveGatewayExchange(id, exchange) : undefined;
    const gateway = settings.profile === "copilot_acp"
      ? await configureCopilotAcp(settings, resolve(dirname(path), "copilot-cli"), record)
      : configureGateway(settings, record);
    const runtime = new Runtime(
      store, now, gateway.inspection, portfolioSnapshots, goalProgressProvider, goalBudget,
      extraProviders?.customer360, extraProviders?.opsStore, extraProviders?.salesStore,
      extraProviders?.profileStore, extraProviders?.writeAudit, extraProviders?.connectorStore,
      extraProviders?.selfServicePzn,
      extraProviders?.approvalStore,
      extraProviders?.integrationTasks,
      extraProviders?.piiFirewall,
      extraProviders?.telemetry,
      { provider: settings.profile === "copilot_acp" ? "copilot_acp" : settings.profile === "openai" ? "openai" : "openai_compatible", model: settings.model },
      settings,
      dirname(path),
      extraProviders?.recommendationRegistry,
    );
    const agentTools = [...runtime.experiences.tools(), ...runtime.experiences.execution.tools()];
    const agentActions = new Set(agentTools.map(({ ref }) => axeToolAction(ref)));
    runtime.sf = await SField.create({
      deployment: "durable_single", config: runtimeConfig(settings, gateway.model, goalBudget),
      persistence: new SqlitePersistence({ path }),
      namespace: sfieldNamespace,
      ...(extraProviders?.telemetry ? { telemetry: extraProviders.telemetry } : {}),
      ...gateway.options,
      authorizer: {
        async authorize({ principal, action, effect, agentId, resource, argumentsDigest, runId }) {
          const readAllowed = effect === "read" && (
            actions.has(action) || agentActions.has(action) || action.startsWith("int.")
            || ((agentId === fundingAgentId || agentId === experienceAgentId) && action === ASK_USER.policy.action)
          );
          const writeAllowed = (effect === "write" || effect === "destructive") && !agentId && (
            (effect === "write" && (
              action === domainWriteToolId
              || action === connectorInvokeToolId
              || action === pznDataDictionaryToolId
              || action === pznRuleMetadataToolId
              || action === sfieldTools.outcome.id
            ))
            || action.startsWith("int.")
          );
          return principal.tenantId === serverTenantId && principal.roles.includes("pzn-demo") && (readAllowed || writeAllowed)
            ? {
              decision: "allow",
              // Deterministic per (run, principal, action, resource, arguments): sfield binds approvals to a prepared
              // invocation digest that includes this evidence id, so a random id would invalidate every approval on re-prepare.
              evidenceId: "auth_" + digestJson({ runId, tenantId: principal.tenantId, subjectId: principal.subjectId, action, effect, resourceType: resource.type, resourceId: String(resource.id), argumentsDigest } as JsonObject).replace(/^sha256:/, "").slice(0, 24),
              expiresAt: new Date(now() + axeBudget.activeSeconds * 1000).toISOString() }
            : { decision: "deny", code: "TOOL_DENIED", reason: "The demo permits scoped reads and host-governed domain writes." };
        },
      },
      input: { async request() { /* The chat turn renders the persisted input request. */ } },
      hooks: [
        {
          id: "pzn-funding-model-tools", point: "beforeModelDispatch", timeoutMs: 1_000, onFailure: "fail",
          seesProtectedContent: false, buildIdentity: "pzn-funding-tools-v1",
          async beforeModelDispatch({ request, runId }) {
            return { request: await runtime.experiences.narrow(request, runId) ?? await runtime.funding.narrow(request, runId) };
          },
        },
        {
          id: "cep-pii-egress-firewall", point: "beforeModelDispatch", timeoutMs: 1_000, onFailure: "fail",
          seesProtectedContent: true, buildIdentity: "cep-pii-firewall-v1",
          async beforeModelDispatch({ request, runId }) {
            if (!runtime.piiFirewall || !runtime.piiFirewall.getConfig().enabled) return;
            const knownNames = runtime.profileStore?.list().map((p) => p.displayName) ?? [];
            const scrubbed = scrubNeutralModelRequest(request, knownNames, runtime.piiFirewall, runId);
            if (scrubbed.redactedCount > 0) {
              runtime.rememberRunPiiTokens(runId, scrubbed.tokenMap);
              runtime.telemetry?.recordPiiRedaction(scrubbed.redactedCount, "sfield:beforeModelDispatch", runId);
              return { request: scrubbed.request };
            }
          },
        },
        {
          id: "pzn-funding-tool-input", point: "prepareTool", timeoutMs: 1_000, onFailure: "fail",
          seesProtectedContent: false, buildIdentity: "pzn-funding-input-v1",
          async prepareTool({ toolRef, inputs, runId, principal }) {
            return await runtime.experiences.prepare(toolRef, runId, principal) ?? runtime.funding.prepare(toolRef, inputs, runId);
          },
        },
      ],
      tools: [...runtime.tools(), ...agentTools, ...runtime.integrationTools()],
      verifiers: {
        contextSelection: runtime.verifier("contextSelection", "route"),
        experience: runtime.verifier("experience", "compose"),
        fundingPreview: {
          id: "fundingPreview", kind: "validator",
          async validate(output, { runId }) {
            try {
              await runtime.funding.verify(output, runId);
              return { ok: true };
            } catch (error) {
              return { ok: false, reason: error instanceof Rejected ? error.code : "FUNDING_RESULT_INVALID" };
            }
          },
        },
      },
      limits: {
        requestMaxBytes: 64 * 1024,
        inputExpirySeconds: 300,
        grants: { effects: ["read", "write"], autonomousWrites: true, interactionTools: ["ask_user"] },
      },
    });
    hydrateTenantSlashCommands(runtime.sf.commands, dirname(path), serverTenantId);
    return runtime;
  }

  payloads(turn: TurnRecord, conversation: ConversationRecord) {
    return this.inspection && readTurnPayloads(this.sf, this.store, this.inspection, turn, conversation);
  }

  captureTurnExchange(turnId: string, stage: TurnExchangeStage, operation: string, request: unknown, response: unknown, timing?: TimedCall) {
    const inspection = this.inspection;
    if (!inspection) return;
    try {
      const safe = (value: unknown) => JSON.parse(JSON.stringify(value, (key, item) =>
        key === "principalId" || key === "requestSessionId" ? "[REDACTED]" : item)) as JsonValue;
      const captureRequest = stage === "flowRouting" ? inspection.requestPayload : inspection.payload;
      this.store.saveTurnExchange(turnId, stage, { operation, request: captureRequest(safe(request ?? null)), response: inspection.payload(safe(response)), ...(timing && { timing }) });
    } catch { /* An unavailable trace must not change the chat result. */ }
  }

  async evaluation(principalId: string): Promise<EvaluationRow[]> {
    const turns = this.store.recentCompletedTurns(principalId);
    const items = await Promise.all(turns.map(async (turn) => {
      const ids = new Set([
        turn.agentRunId, ...turn.agentExecutionIds ?? [], ...Object.values(turn.attempts).map(({ runId }) => runId),
        turn.catalogScopeId, turn.tsScopeId, turn.retirementScopeId, turn.portfolioScopeId, turn.goalScopeId, turn.glossaryScopeId,
        turn.workflowScopeId, turn.fundingRun?.id,
      ].filter((id): id is string => Boolean(id)));
      const results = await Promise.all([...ids].map(async (id) => {
        const run = await this.sf.persistence.getRun(id);
        if (run?.subjectId !== principalId || run.tenantId !== serverTenantId) return;
        const calls = await this.sf.persistence.listCalls(id);
        const phases = turn.fundingRun?.id === id ? turn.fundingRun : undefined;
        const modelCalls = phases && phases.through ? phases.through.attempts - phases.after.attempts : run.usage.modelCalls;
        const toolCalls = phases ? calls.slice(phases.after.calls, phases.through?.calls).length : calls.length;
        const tokens = phases ? (await this.sf.persistence.listModelAttempts(id)).slice(phases.after.attempts, phases.through?.attempts)
          .reduce((sum, attempt) => sum + (attempt.usage?.inputTokens ?? 0) + (attempt.usage?.outputTokens ?? 0), 0) : run.usage.totalTokens;
        return { modelCalls, toolCalls, tokens };
      }));
      return {
        path: turn.agentRunId ? "goal" : "fast", completed: turn.public.status === "completed",
        ms: (turn.trace.markers.terminal ?? turn.public.createdAt) - turn.public.createdAt,
        modelCalls: results.reduce((sum, row) => sum + (row?.modelCalls ?? 0), 0),
        toolCalls: results.reduce((sum, row) => sum + (row?.toolCalls ?? 0), 0),
        tokens: results.reduce((sum, row) => sum + (row?.tokens ?? 0), 0),
      };
    }));
    return (["fast", "goal"] as const).map((path) => {
      const rows = items.filter((item) => item.path === path);
      const ordered = rows.map(({ ms }) => ms).sort((a, b) => a - b);
      return { path, turns: rows.length, completed: rows.filter(({ completed }) => completed).length, medianMs: ordered[Math.floor(ordered.length / 2)] ?? null,
        modelCalls: rows.reduce((sum, row) => sum + row.modelCalls, 0), toolCalls: rows.reduce((sum, row) => sum + row.toolCalls, 0),
        tokens: rows.reduce((sum, row) => sum + row.tokens, 0) };
    });
  }

  decisionTrace(turn: TurnRecord) {
    const events = this.store.axe.list("decision_trace_events", turn.scope, turn.public.id);
    const evidence = this.store.axe.list("evidence_records", turn.scope, turn.public.id);
    return this.inspection?.payload(JSON.parse(JSON.stringify({ events, evidence })) as JsonValue).data;
  }

  get chat() {
    return this.sf.chat;
  }

  get compactor() {
    return this.sf.compactor;
  }

  get harness() {
    return this.sf.harness;
  }

  current(id: string): TurnRecord {
    const turn = this.store.turn(id);
    requireCheck(turn?.public.status === "working", "TURN_INACTIVE");
    const deadline = this.experiences.shouldHandle(turn) ? this.goalBudget.activeSeconds * 1000 : TURN_DEADLINE;
    requireCheck(turn.public.createdAt <= this.now() && turn.public.createdAt + deadline > this.now(), "TURN_EXPIRED");
    return turn;
  }

  private scopedRegistryTurn(ref: unknown, ctx: ToolHandlerContext, key: keyof typeof registryBoundaries) {
    ctx.signal.throwIfAborted();
    requireCheck(typeof ref === "string", "TURN_REF_REQUIRED");
    const turn = this.current(ref);
    const boundary = key === "retirementAccounts" && ctx.runId === turn.workflowScopeId ? "workflowScopeId" : registryBoundaries[key];
    requireCheck(turn[boundary] === ctx.runId && ctx.principal.tenantId === serverTenantId
      && turn.scope.principalId === ctx.principal.subjectId && !ctx.agentId, "REGISTRY_SCOPE_MISMATCH");
    const conversation = this.store.conversation(turn.scope.conversationId, turn.scope.principalId);
    requireCheck(conversation.personaId === turn.scope.personaId, "PERSONA_MISMATCH");
    const persona = findProfileById(conversation.personaId);
    requireCheck(persona && persona.allowedScenarios.includes(conversation.scenarioId), "PERSONA_MISMATCH");
    if (boundary === "workflowScopeId") {
      const definition = turn.workflow && workflowDefinition(turn.workflow.recommendation, turn.toolSetup?.fundingWorkflow);
      requireCheck(definition?.steps.some((ref) => ref === toolRefs[key]), "FUNDING_WORKFLOW_STEP_REQUIRED");
    }
    requireToolEnabled(turn, key);
    return { turn, conversation, persona };
  }

  private async scopedFundingTurn(ref: unknown, ctx: ToolHandlerContext, key: "fundingOptions" | "fundingStatus" | "fundingPreview") {
    const turn = await this.funding.scopedTurn(ref, ctx);
    if (!turn) return { ...this.scopedRegistryTurn(ref, ctx, key), agentGuided: false };
    requireToolEnabled(turn, key);
    const persona = findProfileById(turn.scope.personaId);
    requireCheck(persona, "PERSONA_MISMATCH");
    return { persona, agentGuided: true };
  }

  private treatmentAdapter(state: FixtureState, setup: ToolSetup | undefined, scope: Pick<Scope, "principalId" | "personaId">,
    portfolios = this.portfolioSnapshots) {
    const adapterCtx = {
      state,
      overrides: setup?.treatmentOverrides,
      ccreRules: setup?.ccreRules,
      portfolios,
      funding: this.store.axe.fundingFact(scope),
      suppressOnEvents: setup?.tsConfig?.suppressOnEvents,
      ...(this.smassBridge
        ? {
            extraAttributeResolver: (personaId: string, keys: readonly string[]) =>
              this.smassBridge!.evaluateSmassCcreAttributes("wealth", personaId, keys),
          }
        : {}),
    };
    const configuredRemote = setup?.tsConfig?.remoteEndpoint?.trim();
    if (configuredRemote && /^https?:\/\//i.test(configuredRemote)) {
      return createRemoteTsAdapterFactory({ endpoint: configuredRemote })(adapterCtx);
    }
    return adapterFromRecommendationProvider(
      this.recommendationRegistry.primaryEligibilityProvider("wealth"),
      adapterCtx,
    );
  }

  private turnTreatmentAdapter(turn: TurnRecord, conversation: ConversationRecord) {
    const snapshot = turn.portfolioSnapshot;
    const mid = snapshot && findProfileById(conversation.personaId)?.syntheticMid;
    // Mock CCRE evaluates the same account observation that was sent to this chat.
    const portfolios: PortfolioSnapshotProvider = snapshot && mid ? {
      read: async (requestedMid, signal) => {
        signal?.throwIfAborted();
        return requestedMid === mid ? snapshot : this.portfolioSnapshots.read(requestedMid, signal);
      },
    } : this.portfolioSnapshots;
    return this.treatmentAdapter({ scenarioId: conversation.scenarioId, ordinal: turn.ordinal }, turn.toolSetup, turn.scope, portfolios);
  }

  async workspaceNextStep(principalId: string, personaId: string): Promise<WorkspaceNextStep | null> {
    const persona = findProfileById(personaId);
    if (!persona) return null;
    const setup = this.store.toolSetup("wealth");
    if (!setup.enabled.selection) return null;
    const adapter = this.treatmentAdapter({ scenarioId: host.defaultScenarioId, ordinal: 1 }, setup, { principalId, personaId });
    const result = await adapter.selectEligibleContent({ mid: persona.syntheticMid, context: nextStepContext }, AbortSignal.timeout(5000));
    const { content, workflow } = nextStepRecommendation(result.recommendations, setup, nextStepContext, result.renderedEntries);
    if (!content) return null;
    const reason = content.contentId === "fund_account" && this.effectiveFundingStatus(persona, principalId) === "unfunded"
      ? "This account is awaiting its first deposit" : undefined;
    return { title: content.title, body: content.body, reason, canPreviewFunding: Boolean(workflow) };
  }

  private async selectTreatment({ turnRef, routeDecisionId }: JsonObject, ctx: ToolHandlerContext) {
    const { turn, conversation, persona } = this.scopedRegistryTurn(turnRef, ctx, "selection");
    let context: string | undefined = routeDecisionId === turn.public.id ? workspaceFundingContext(turn.origin) : undefined;
    if (!context) {
      requireCheck(turn.route?.routeDecisionId === routeDecisionId && turn.route && turn.catalog && turn.attempts.route, "ROUTE_REQUIRED");
      verifyRoute(turn.route, turn.catalog, turn.scope, turn.attempts.route.runId, this.now());
      context = turn.route.contextId;
    }
    const accountId = turn.retirementAccounts?.selected?.id;
    // Step 13: Gather full turn context — candidates, empathy signals, and items already shown this session.
    const priorTurns = this.store.conversationTurns(conversation.id)
      .filter((t) => t.public.id !== turn.public.id);
    const shownInSession: string[] = [
      ...new Set(
        priorTurns.flatMap((t) => t.treatmentFormats?.legacy ?? []),
      ),
    ];
    const candidates = turn.propensity?.scores?.map((s) => ({ contextId: s.contextId, score: s.score ?? 0 }))
      ?? (turn.route ? [{ contextId: turn.route.contextId, score: 1 }] : undefined);
    const empathy = turn.empathyAssessment;
    const signals = empathy
      ? {
          sentiment: empathy.sentiment,
          lifeEvent: empathy.lifeEvent,
          suppressPromotions: empathy.suppressPromotions,
          tone: empathy.suppressPromotions ? "empathetic_no_promo" : "standard",
        }
      : undefined;
    const input: TreatmentRequest = {
      mid: persona.syntheticMid,
      context,
      ...(accountId && { accountId }),
      ...(candidates && candidates.length > 0 && { candidates }),
      ...(signals && { signals }),
      ...(shownInSession.length > 0 && { shownInSession }),
    };
    let ccre: MockCcreEvaluation | undefined;
    let formats: TurnRecord["treatmentFormats"];
    try {
      const result = await this.turnTreatmentAdapter(turn, conversation).selectEligibleContent(input, ctx.signal);
      if (turn.route && isPortfolioSummary(turn.route)) {
        requireCheck(this.store.update(turn.public.id, (row) => { row.portfolioForRule = result.portfolio ?? undefined; }), "TURN_INACTIVE");
      }
      if (result.renderedEntries) {
        requireCheck(this.store.update(turn.public.id, (row) => { row.treatmentEntries = result.renderedEntries; }), "TURN_INACTIVE");
      }
      // Step 15 & 16: Persist TS decision metadata and issue sfield TTL Eligibility Grants per recommended workflow.
      const decisionId = result.decisionId ?? makeId("ts_dec");
      const ttlSeconds = result.ttlSeconds ?? DEFAULT_TS_DECISION_TTL_SECONDS;
      const expiresAt = result.expiresAt ?? (this.now() + ttlSeconds * 1000);
      const allowedTools = result.allowedTools ?? [];
      const directives = result.directives ?? [];
      const grants = result.workflowMatches.flatMap((match) => {
        const wfTools = match.workflow.id === "account.funding.preview"
          ? [toolRefs.fundingStatus, toolRefs.fundingOptions, toolRefs.fundingPreview]
          : [`${match.workflow.id}@${match.workflow.version}`];
        const issued = this.eligibility.issueWorkflowGrant(turn, {
          runId: ctx.runId,
          decisionId,
          contextId: context!,
          customerRef: persona.syntheticMid,
          capabilityId: match.workflow.id,
          version: match.workflow.version,
          tools: wfTools,
          expiresAt,
        });
        return issued ? [issued] : [];
      });
      this.store.update(turn.public.id, (row) => {
        row.tsDecisionMeta = {
          decisionId,
          ttlSeconds,
          expiresAt,
          allowedTools,
          directives,
          grants,
        };
      });
      ccre = result.ccre;
      formats = { legacy: result.contentIds, workflows: result.recommendations, matches: result.workflowMatches, actionMatches: result.actionMatches };
      return result;
    } finally {
      if (this.inspection) {
        try {
          this.store.update(turn.public.id, (row) => {
            row.treatmentMockInput = { mid: input.mid, context: input.context, ...(input.accountId && { accountId: input.accountId }) };
            row.treatmentCcre = ccre;
            row.treatmentFormats = formats;
          });
        } catch { /* Diagnostic storage cannot change the tool result. */ }
      }
    }
  }

  /**
   * Step 17: Narrow LLM-visible tools by intersecting sfield RBAC tools with TS allowedTools.
   * Never widens permissions beyond what sfield already allows.
   */
  narrowToolsForTurn(turn: TurnRecord, rbacAllowedTools: readonly string[]): string[] {
    const setup = turn.toolSetup ?? this.store.toolSetup("wealth");
    const enforce = setup.tsConfig?.enforceAllowedTools !== false;
    return intersectAllowedTools(rbacAllowedTools, turn.tsDecisionMeta?.allowedTools, enforce);
  }

  /**
   * Step 23: Validate an sfield TTL eligibility grant before executing a card-clicked workflow.
   */
  verifyActionGrant(scope: TurnRecord["scope"], grantId: string, toolRef: string, mid: string) {
    return this.eligibility.requireWorkflowGrant(scope, grantId, toolRef, mid);
  }

  /**
   * Step 18: Post-generation check confirming products/claims in reply text are eligible for this customer.
   */
  async verifyReplyOutputClaims(
    turn: TurnRecord,
    replyText: string,
    eligibleContentIds: readonly string[],
    signal?: AbortSignal,
  ): Promise<OutputClaimVerifyResult> {
    const setup = turn.toolSetup ?? this.store.toolSetup("wealth");
    const mode = setup.tsConfig?.outputClaimVerification ?? defaultTsPackConfig.outputClaimVerification;
    const persona = findProfileById(turn.scope.personaId);
    const mid = persona?.syntheticMid ?? turn.scope.personaId;
    const decisionId = turn.tsDecisionMeta?.decisionId ?? turn.decision?.decisionId ?? turn.public.id;
    const contextId = turn.route?.contextId ?? "general";
    const req = { mid, contextId, decisionId, replyText, eligibleContentIds };
    if (mode === "off") return verifyOutputClaimsLocal(req, "off");
    if (mode === "remote_ts_verify") {
      const conversation = this.store.conversation(turn.scope.conversationId, turn.scope.principalId);
      const adapter = this.turnTreatmentAdapter(turn, conversation);
      if (adapter.verifyOutputClaims) {
        try {
          return await adapter.verifyOutputClaims(req, signal ?? AbortSignal.timeout(3000));
        } catch {
          return verifyOutputClaimsLocal(req, "local_decision_check");
        }
      }
    }
    return verifyOutputClaimsLocal(req, "local_decision_check");
  }

  /**
   * Steps 4-7: Session bootstrap (either 1 collapsed call or 3 individual calls per tsConfig.sessionBootstrapMode)
   * + automatic impression recording for returned pending-action cards.
   */
  async bootstrapCustomerSession(principalId: string, personaId: string): Promise<SessionBootstrapResult> {
    const persona = findProfileById(personaId);
    if (!persona) throw new ApiError(404, "persona_not_found", "Customer profile not found.");
    const setup = this.store.toolSetup("wealth");
    const tsConfig = { ...defaultTsPackConfig, ...(setup.tsConfig ?? {}) };
    const adapter = this.treatmentAdapter(
      { scenarioId: host.defaultScenarioId, ordinal: 1 },
      setup,
      { principalId, personaId },
    );
    const includePropensity = setup.enabled.propensity !== false;
    const filterCatalogForCustomer = tsConfig.customerFilteredCatalog !== false;
    const started = this.now();
    const runBootstrap = async (targetAdapter: ReturnType<Runtime["treatmentAdapter"]>): Promise<SessionBootstrapResult> => {
      if (tsConfig.sessionBootstrapMode === "collapsed" && targetAdapter.bootstrapSession) {
        return targetAdapter.bootstrapSession(
          { mid: persona.syntheticMid, domain: "wealth", includePropensity, filterCatalogForCustomer },
          AbortSignal.timeout(5000),
        );
      }
      const contexts = await targetAdapter.listContexts(
        AbortSignal.timeout(5000),
        filterCatalogForCustomer ? { mid: persona.syntheticMid, domain: "wealth" } : undefined,
      );
      const contextIds = contexts.contexts.map((c) => c.contextId);
      const [propensity, pendingActions] = await Promise.all([
        includePropensity && contextIds.length > 0
          ? targetAdapter.getContextScores({ mid: persona.syntheticMid, contextIds }, AbortSignal.timeout(5000))
          : Promise.resolve(undefined),
        targetAdapter.selectEligibleContent({ mid: persona.syntheticMid, context: "pending-actions" }, AbortSignal.timeout(5000)),
      ]);
      return {
        mid: persona.syntheticMid,
        collapsed: false,
        elapsedMs: this.now() - started,
        decisionId: pendingActions.decisionId ?? makeId("ts_boot"),
        ttlSeconds: pendingActions.ttlSeconds ?? DEFAULT_TS_DECISION_TTL_SECONDS,
        expiresAt: pendingActions.expiresAt ?? (this.now() + DEFAULT_TS_DECISION_TTL_SECONDS * 1000),
        contexts,
        ...(propensity ? { propensity } : {}),
        pendingActions,
      };
    };
    let result: SessionBootstrapResult;
    try {
      result = await runBootstrap(adapter);
    } catch {
      const provider = this.recommendationRegistry.primaryEligibilityProvider("wealth");
      const fallbackAdapter = adapterFromRecommendationProvider(provider, {
        state: { scenarioId: host.defaultScenarioId, ordinal: 1 },
        overrides: setup.treatmentOverrides,
        ccreRules: setup.ccreRules,
        portfolios: this.portfolioSnapshots,
        funding: this.store.axe.fundingFact({ principalId, personaId }),
        suppressOnEvents: tsConfig.suppressOnEvents,
      });
      result = await runBootstrap(fallbackAdapter);
    }
    // Step 7: Record impression events for pending-action cards rendered in home state.
    if (tsConfig.recordImpressions !== false && setup.enabled.outcome !== false) {
      const pending = result.pendingActions as { contentIds?: string[] } | undefined;
      for (const contentId of pending?.contentIds ?? []) {
        void adapter.recordOutcome({
          mid: persona.syntheticMid,
          contextId: "pending-actions",
          treatmentId: contentId,
          event: "impression",
          channel: "workspace",
          note: `Home bootstrap impression (${result.decisionId})`,
        }, AbortSignal.timeout(3000)).catch(() => {});
      }
    }
    return result;
  }

  private effectiveFundingStatus(persona: Pick<PersonaRecord, "personaId" | "accountFundingStatus">, principalId: string) {
    return this.store.axe.fundingStatus({ principalId, personaId: persona.personaId }) ?? persona.accountFundingStatus;
  }

  private buildArbitrator(turn?: TurnRecord, conversation?: ConversationRecord): RecommendationArbitrator {
    const providers: RecommendationProvider[] = this.recommendationRegistry.list().map((registered) => {
      if (registered.selectEligible) {
        return createTreatmentSelectorProvider((mid, contextId, signal) => {
          const adapter = turn && conversation
            ? this.turnTreatmentAdapter(turn, conversation)
            : this.treatmentAdapter({ scenarioId: host.defaultScenarioId, ordinal: 1 }, undefined, { principalId: "preview", personaId: "demo-learner" });
          return adapter.selectEligibleContent({ mid, context: contextId }, signal);
        });
      }
      return registered;
    });
    if (this.customer360) {
      providers.push(createCustomer360NbaProvider((input) => this.customer360!.evaluate(input)));
    }
    if (this.opsStore) {
      providers.push(createOpsRunbookProvider(() => this.opsStore!.list()));
    }
    if (this.salesStore) {
      providers.push(createSalesDealDeskProvider(() => this.salesStore!.list()));
    }
    if (this.connectorStore) {
      providers.push(...this.connectorStore.buildRecommendationProviders());
    }
    return new RecommendationArbitrator(providers);
  }

  recommendationProviderDescriptors(): RecommendationProviderDescriptor[] {
    return this.buildArbitrator().descriptors();
  }

  async recordTreatmentOutcome(
    principalId: string,
    event: TreatmentOutcomeEvent,
    signal?: AbortSignal,
  ): Promise<TreatmentOutcomeResult & { sfieldRunId: string; toolRef: string }> {
    const validated = treatmentOutcomeEventSchema.parse(event);
    const scope = await this.sf.executions.open({
      principal: principalFor(principalId),
      purpose: "pzn-treatment-outcome",
      preset: "bounded_auto",
      budget: { maxToolCalls: 1 },
    });
    try {
      const exec = await scope.registry.execute(
        toolRefs.outcome,
        {
          mid: validated.mid,
          contextId: validated.contextId,
          treatmentId: validated.treatmentId,
          event: validated.event,
          channel: validated.channel,
          ...(validated.note ? { note: validated.note } : {}),
        },
        { signal: signal ?? AbortSignal.timeout(5000) },
      );
      if (exec.status !== "succeeded" || !exec.output) {
        throw new Error(exec.error?.message ?? "TS outcome recording failed.");
      }
      const parsed = treatmentOutcomeResultSchema.parse(exec.output);
      return { ...parsed, sfieldRunId: scope.id, toolRef: toolRefs.outcome };
    } finally {
      await scope.close();
    }
  }

  async describeTsToolPack() {
    const setup = this.store.toolSetup("wealth");
    const tsConfig = { ...defaultTsPackConfig, ...(setup.tsConfig ?? {}) };
    const adapter = this.treatmentAdapter(
      { scenarioId: host.defaultScenarioId, ordinal: 1 },
      setup,
      { principalId: "preview", personaId: "demo-learner" },
    );
    const provider = this.recommendationRegistry.primaryEligibilityProvider("wealth");
    let catalog: Awaited<ReturnType<typeof adapter.listContexts>>;
    let remoteStatus: "connected" | "unreachable" | "local" = tsConfig.remoteEndpoint?.trim() ? "connected" : "local";
    try {
      catalog = await adapter.listContexts(AbortSignal.timeout(5000));
    } catch {
      remoteStatus = "unreachable";
      const fallbackAdapter = adapterFromRecommendationProvider(provider, {
        state: { scenarioId: host.defaultScenarioId, ordinal: 1 },
        overrides: setup.treatmentOverrides,
        ccreRules: setup.ccreRules,
        suppressOnEvents: tsConfig.suppressOnEvents,
      });
      catalog = await fallbackAdapter.listContexts(AbortSignal.timeout(5000));
    }
    return {
      providerId: provider?.id ?? "none",
      providerLabel: provider?.label ?? "No Recommendation Provider Registered",
      remoteStatus,
      activeTopicCount: catalog.contexts.length,
      config: {
        topicProviderEnabled: setup.enabled.catalog,
        recommendationProviderEnabled: setup.enabled.selection,
        outcomeProviderEnabled: setup.enabled.outcome ?? true,
        propensityEnabled: setup.enabled.propensity,
        contentResolutionMode: tsConfig.contentResolutionMode,
        suppressOnEvents: tsConfig.suppressOnEvents,
        remoteEndpoint: tsConfig.remoteEndpoint ?? "",
        sessionBootstrapMode: tsConfig.sessionBootstrapMode,
        customerFilteredCatalog: tsConfig.customerFilteredCatalog,
        enforceAllowedTools: tsConfig.enforceAllowedTools,
        outputClaimVerification: tsConfig.outputClaimVerification,
        recordImpressions: tsConfig.recordImpressions,
      },
      topics: catalog.contexts.map((c) => ({
        contextId: c.contextId,
        displayName: c.displayName,
        description: c.description,
      })),
      tools: [
        {
          stage: 1,
          role: "Topic Provider",
          key: "catalog",
          toolRef: toolRefs.catalog,
          label: sfieldTools.catalog.label,
          description: sfieldTools.catalog.description,
          effect: "read" as const,
          optional: false,
          enabled: setup.enabled.catalog,
        },
        {
          stage: 2,
          role: "Recommendation & Resolution Provider",
          key: "selection",
          toolRef: `${sfieldTools.selection.id}@${treatmentDecisionVersion}`,
          label: sfieldTools.selection.label,
          description: sfieldTools.selection.description,
          effect: "read" as const,
          optional: false,
          enabled: setup.enabled.selection,
        },
        {
          stage: 3,
          role: "Outcome & Suppression Provider",
          key: "outcome",
          toolRef: toolRefs.outcome,
          label: sfieldTools.outcome.label,
          description: sfieldTools.outcome.description,
          effect: "write" as const,
          optional: false,
          enabled: setup.enabled.outcome ?? true,
        },
      ],
      optionalTools: [
        {
          stage: 0,
          role: "Optional Advisory · Topic Propensity",
          key: "propensity",
          toolRef: toolRefs.propensity,
          label: sfieldTools.propensity.label,
          description: sfieldTools.propensity.description,
          effect: "read" as const,
          optional: true,
          enabled: setup.enabled.propensity,
        },
      ],
      recentOutcomes: listTsOutcomes().slice(0, 15),
    };
  }

  async arbitrateRecommendations(
    turn: TurnRecord,
    input: { contextId: string; domain?: RecommendationDomain; excludePromotions?: boolean; existingBlockTitles?: string[] },
    signal: AbortSignal,
  ): Promise<RecommendationArbitrateResult> {
    const result = await this.registry(turn, "tsScopeId", 1, signal, (execute) => execute("arbitrateRecommendations", {
      turnRef: turn.public.id,
      contextId: input.contextId,
      domain: input.domain ?? "wealth",
      ...(input.excludePromotions !== undefined ? { excludePromotions: input.excludePromotions } : {}),
      ...(input.existingBlockTitles ? { existingBlockTitles: input.existingBlockTitles } : {}),
    }));
    return recommendationArbitrateResultSchema.parse(result.output);
  }

  /**
   * Executes the native sfield `cep.empathy.assess@1.0.0` read tool inside a scoped `read_only`
   * execution to classify customer emotional state & life events from chat + Customer 360 notes.
   */
  async assessEmotionalState(
    turnId: string,
    principalId: string,
    scope: Pick<Scope, "userId" | "personaId" | "domainId">,
    input: EmpathyAssessInput,
    signal: AbortSignal,
  ): Promise<EmotionalAssessment> {
    const execScope = await this.sf.executions.open({
      principal: principalFor(principalId, scope),
      purpose: "cep-empathy-assess",
      preset: "read_only",
      budget: { maxToolCalls: 1 },
    });
    const startedAt = this.now();
    let status = "failed";
    let model: TimedCall | undefined;
    if (this.inspection) this.empathyObservers.set(execScope.id, (timing) => { model = timing; });
    try {
      const result = await execScope.registry.execute(
        empathyAssessToolRef,
        {
          personaId: input.personaId,
          userMessage: input.userMessage,
          ordinal: input.ordinal,
          ...(input.recentSummary ? { recentSummary: input.recentSummary.slice(0, 2400) } : {}),
          ...(input.customerNotes ? { customerNotes: input.customerNotes.slice(0, 800) } : {}),
          ...(input.hasRetirementHistory !== undefined ? { hasRetirementHistory: input.hasRetirementHistory } : {}),
        },
        { signal },
      );
      status = result.status;
      if (result.status !== "succeeded" || !result.output) {
        throw new Error(result.error?.message ?? "Empathy assessment tool failed.");
      }
      const parsed = emotionalAssessmentSchema.parse(result.output);
      this.store.update(turnId, (turn) => { turn.empathyAssessment = parsed; });
      return parsed;
    } finally {
      this.empathyObservers.delete(execScope.id);
      if (this.inspection) this.store.update(turnId, (turn) => {
        turn.trace.empathyCheck = { startedAt, durationMs: this.now() - startedAt, status, ...(model && { model }) };
      });
      await execScope.close();
    }
  }

  async executeGovernedWrite(
    principalId: string,
    input: {
      domain: "ops_incident" | "sales_deal" | "customer360";
      recordId: string;
      action: string;
      actor: string;
      note?: string;
      updates?: Record<string, string>;
      approvalId?: string;
    },
    signal: AbortSignal,
  ): Promise<{ summary: string; sfieldRunId: string; audit?: DomainWriteAuditEntry; updatedFields?: string[] }> {
    const scope = await this.sf.executions.open({
      principal: principalFor(principalId),
      purpose: "cep-governed-write",
      preset: "bounded_auto",
      budget: { maxToolCalls: 1 },
    });
    try {
      const exec = await scope.registry.execute(
        domainWriteToolRef,
        {
          domain: input.domain,
          recordId: input.recordId,
          action: input.action,
          actor: input.actor,
          ...(input.note ? { note: input.note } : {}),
          ...(input.updates ? { updatesJson: JSON.stringify(input.updates) } : {}),
        },
        { signal },
      );
      if (exec.status !== "succeeded" || !exec.output || typeof exec.output !== "object") {
        const reason = exec.error?.message ?? "Governed write denied by sfield policy.";
        this.writeAudit?.record({
          sfieldRunId: scope.id,
          sfieldToolRef: domainWriteToolRef,
          domain: input.domain,
          recordId: input.recordId,
          action: input.action,
          actor: input.actor,
          summary: reason,
          status: "denied",
          ...(input.approvalId ? { approvalId: input.approvalId } : {}),
        });
        throw new Error(reason);
      }
      const out = exec.output as { summary?: string; updatedFields?: string[] };
      const rejected = input.domain === "customer360" && !out.updatedFields?.length;
      const summary = rejected ? "No profile fields were saved." : out.summary ?? `${input.action} applied to ${input.recordId}`;
      const audit = this.writeAudit?.record({
        sfieldRunId: scope.id,
        sfieldToolRef: domainWriteToolRef,
        domain: input.domain,
        recordId: input.recordId,
        action: input.action,
        actor: input.actor,
        summary,
        status: rejected ? "denied" : "succeeded",
        ...(input.approvalId ? { approvalId: input.approvalId } : {}),
      });
      if (rejected) throw new ApiError(422, "fields_not_saved", "Check the fields and values, then save again.");
      return { summary, sfieldRunId: scope.id, audit, updatedFields: out.updatedFields };
    } finally {
      await scope.close();
    }
  }

  async executeConnectorInvoke(
    principalId: string,
    input: {
      connectorId: string;
      action: string;
      actor: string;
      payload?: Record<string, unknown>;
      approvalId?: string;
    },
    signal: AbortSignal,
  ): Promise<{
    ok: boolean;
    connectorId: string;
    connectorName: string;
    statusCode: number;
    elapsedMs: number;
    summary: string;
    responsePreview: string;
    sandbox: boolean;
    sfieldRunId: string;
    audit?: DomainWriteAuditEntry;
  }> {
    const scope = await this.sf.executions.open({
      principal: principalFor(principalId),
      purpose: "cep-connector-invoke",
      preset: "bounded_auto",
      budget: { maxToolCalls: 1 },
    });
    try {
      const exec = await scope.registry.execute(
        connectorInvokeToolRef,
        {
          connectorId: input.connectorId,
          action: input.action,
          actor: input.actor,
          ...(input.payload ? { payloadJson: JSON.stringify(input.payload) } : {}),
        },
        { signal },
      );
      if (exec.status !== "succeeded" || !exec.output || typeof exec.output !== "object") {
        const reason = exec.error?.message ?? "External connector invocation denied by sfield policy.";
        this.writeAudit?.record({
          sfieldRunId: scope.id,
          sfieldToolRef: connectorInvokeToolRef,
          domain: "external_connector",
          recordId: input.connectorId,
          action: input.action,
          actor: input.actor,
          summary: reason,
          status: "denied",
          ...(input.approvalId ? { approvalId: input.approvalId } : {}),
        });
        throw new Error(reason);
      }
      const out = exec.output as {
        ok: boolean;
        connectorId: string;
        connectorName: string;
        statusCode: number;
        elapsedMs: number;
        summary: string;
        responsePreview: string;
        sandbox: boolean;
      };
      const audit = this.writeAudit?.record({
        sfieldRunId: scope.id,
        sfieldToolRef: connectorInvokeToolRef,
        domain: "external_connector",
        recordId: out.connectorId,
        action: input.action,
        actor: input.actor,
        summary: out.summary,
        status: "succeeded",
        ...(input.approvalId ? { approvalId: input.approvalId } : {}),
      });
      return { ...out, sfieldRunId: scope.id, audit };
    } finally {
      await scope.close();
    }
  }

  async executePznTool<T = unknown>(
    principalId: string,
    toolRef: string,
    operation: string,
    payload?: unknown,
    signal: AbortSignal = AbortSignal.timeout(10_000),
  ): Promise<{ data: T; summary: string; sfieldRunId: string; sfieldToolRef: string }> {
    const isReadOnly = toolRef === pznSfieldToolRefs.treatmentSelector;
    const scope = await this.sf.executions.open({
      principal: principalFor(principalId),
      purpose: `cep-pzn:${operation}`,
      preset: isReadOnly ? "read_only" : "bounded_auto",
      budget: { maxToolCalls: 1 },
    });
    try {
      const exec = await scope.registry.execute(
        toolRef,
        {
          operation,
          ...(payload !== undefined ? { payloadJson: JSON.stringify(payload) } : {}),
        },
        { signal },
      );
      if (exec.status !== "succeeded" || !exec.output || typeof exec.output !== "object") {
        const reason = exec.error?.message ?? `sfield tool ${toolRef} (${operation}) failed.`;
        throw new Error(reason);
      }
      const out = exec.output as { ok: boolean; operation: string; summary: string; resultJson: string };
      const data = JSON.parse(out.resultJson) as T;
      if (!isReadOnly && operation !== "get_dictionary" && operation !== "get_workspace" && !operation.startsWith("list_") && operation !== "test_rule") {
        const approvalId = payload && typeof payload === "object" && typeof (payload as { approvalId?: unknown }).approvalId === "string"
          ? (payload as { approvalId: string }).approvalId
          : undefined;
        this.writeAudit?.record({
          sfieldRunId: scope.id,
          sfieldToolRef: toolRef,
          domain: "pzn_self_service",
          recordId: operation,
          action: operation,
          actor: principalId,
          summary: out.summary,
          status: "succeeded",
          ...(approvalId ? { approvalId } : {}),
        });
      }
      return { data, summary: out.summary, sfieldRunId: scope.id, sfieldToolRef: toolRef };
    } finally {
      await scope.close();
    }
  }

  /* ---------------- Integration tasks: dedicated tool per task version + dispatcher tools ---------------- */

  private readonly integrationExecutor: TaskCallExecutor;
  private readonly piiRunTokens = new Map<string, Map<string, string>>();

  private rememberRunPiiTokens(runId: string, tokenMap: Map<string, string>) {
    if (tokenMap.size === 0) return;
    const existing = this.piiRunTokens.get(runId) ?? new Map<string, string>();
    for (const [k, v] of tokenMap.entries()) existing.set(k, v);
    this.piiRunTokens.set(runId, existing);
    if (this.piiRunTokens.size > 100) {
      const oldest = this.piiRunTokens.keys().next().value;
      if (oldest) this.piiRunTokens.delete(oldest);
    }
  }

  private rehydrateRunResult(res: RunResult): RunResult {
    const tokenMap = this.piiRunTokens.get(res.runId);
    if (!tokenMap) return res;
    this.piiRunTokens.delete(res.runId);
    if (res.output === undefined) return res;
    return { ...res, output: rehydrateObjectStrings(res.output, tokenMap) };
  }
  private readonly registeredIntegrationRefs = new Set<string>();
  private readonly pendingIntegrationCalls = new Map<string, {
    scope: ExecutionScope; callId: string; sfieldToolRef: string; toolInputs: JsonObject; timer: NodeJS.Timeout;
  }>();

  registeredIntegrationTools(): ReadonlySet<string> {
    return this.registeredIntegrationRefs;
  }

  resilienceSnapshot(integrations: Integration[]) {
    return Object.fromEntries(integrations.map((i) => [i.id, this.integrationExecutor.resilience.snapshot(i)]));
  }

  resetIntegrationResilience(integrationId: string) {
    this.integrationExecutor.resilience.reset(integrationId);
  }

  /** Dispatcher tools exist from startup, so a task version published later runs without a restart. */
  dispatcherRef(effect: "read" | "write" | "destructive"): string {
    return `int.dispatch.${effect}@1.0.0`;
  }

  /**
   * One governed call. Approval is enforced here, inside the sfield tool, against our approval record
   * (status "executing" = approved and claimed once; exact task version, binding and input). sfield's own
   * digest-bound approval is layered on top whenever the original call is still open.
   */
  private async runTaskCall(contract: TaskContract, input: Record<string, unknown>, approvalId: string | undefined, signal: AbortSignal) {
    const store = this.integrationTasks!;
    const integration = store.integration(contract.integrationId);
    if (!integration?.enabled) {
      throw new ToolError("TASK_TRANSPORT", JSON.stringify({ error: { kind: "transport", retryable: false, message: `Integration "${contract.integrationId}" is unavailable.` } }), { effect: "none" });
    }
    if (needsApproval(contract, input)) {
      const record = approvalId ? this.approvalStore?.findById(approvalId) : undefined;
      const payload = (record?.payload ?? {}) as { taskRef?: string; contractDigest?: string; bindingDigest?: string; input?: unknown };
      const ok = record && record.targetKind === "integration_task" && record.status === "executing"
        && payload.taskRef === contract.ref && payload.contractDigest === contract.contractDigest
        && payload.bindingDigest === contract.bindingDigest && canonicalJson(payload.input ?? {}) === canonicalJson(input);
      if (!ok) {
        throw new ToolError("TASK_POLICY_DENIED", JSON.stringify({ error: {
          kind: "policy_denied", retryable: false,
          message: approvalId
            ? `Approval ${approvalId} does not authorize this exact call (it must be approved, claimed once, and match the task version, binding and input).`
            : `${contract.ref} requires an approved change request for this input.`,
        } }), { effect: "none" });
      }
    }
    const res = await this.integrationExecutor.execute(integration, contract, input, signal);
    if (res.state === "failed") {
      throw new ToolError(`TASK_${(res.error?.kind ?? "unknown").toUpperCase()}`, JSON.stringify({ outcome: res.outcome, error: res.error }), { effect: "none", retryable: res.error?.retryable ?? false });
    }
    if (res.state === "outcome_unknown") {
      throw new ToolError("TASK_OUTCOME_UNKNOWN", JSON.stringify({ error: res.error }), { effect: "unknown" });
    }
    return {
      state: res.state,
      outcomeCode: res.outcome?.code ?? "UNMAPPED",
      success: res.outcome?.success ?? true,
      retryable: res.outcome?.retryable ?? false,
      message: (res.error?.message ?? res.outcome?.meaning ?? "ok").slice(0, 400),
      outputJson: JSON.stringify(res.output ?? null).slice(0, 40_000),
      ...(res.artifact ? { artifactJson: JSON.stringify(res.artifact).slice(0, 40_000) } : {}),
      ...(res.externalJobId ? { externalJobId: res.externalJobId.slice(0, 160) } : {}),
    };
  }

  private integrationTools() {
    const store = this.integrationTasks;
    if (!store) return [];

    // 1. Dedicated tools for versions published before startup: per-task schema, policy, and lock digest.
    const dedicated = store.published().flatMap((contract) => {
      const tool = this.dedicatedTool(contract);
      if (!tool) return [];
      this.registeredIntegrationRefs.add(contract.ref);
      return [tool];
    });
    return [...dedicated, ...this.dispatcherTools()];
  }

  private integrationPolicy(action: string, effect: "read" | "write" | "destructive", timeoutMs: number) {
    return {
      action, effect,
      // Approval is decided per call (scope preset) and also enforced in the handler; see runTaskCall.
      requiresApproval: false, maxAttempts: 1, retrySafety: "never" as const, timeoutMs,
      classification: "public" as const, maxOutputBytes: 48_000,
    };
  }

  /** One sfield tool per published task version: its own input schema, policy, and lock-manifest digest. */
  private dedicatedTool(contract: TaskContract) {
    const store = this.integrationTasks!;
    const integration = store.integration(contract.integrationId);
    if (!integration) return null;
    const policyFor = this.integrationPolicy.bind(this);
    const id = taskToolId(contract.integrationId, contract.taskId);
    return defineTool({
        id,
        version: contract.version,
        description: contract.description,
        inputs: {
          type: "object", additionalProperties: false, required: ["input"],
          properties: { input: contract.inputSchema, approvalId: { type: "string", maxLength: 64 } },
        } as unknown as JsonObject,
        outputs: taskEnvelopeJsonSchema as unknown as JsonObject,
        ...(contract.effect !== "read" ? {
          resource: contract.resourceIdField
            ? { type: `${contract.integrationId}_record`, id: { ref: `inputs.input.${contract.resourceIdField}` } }
            : { type: `${contract.integrationId}_record`, id: { literal: contract.taskId } },
        } : {}),
        policy: policyFor(id, contract.effect, integration.timeoutMs + 1_000),
        handler: async (raw, ctx) => {
          const { input, approvalId } = raw as { input: Record<string, unknown>; approvalId?: string };
          const current = store.contract(contract.ref);
          if (!current || current.contractDigest !== contract.contractDigest || current.bindingDigest !== contract.bindingDigest) {
            throw new ToolError("TASK_DEFINITION_CHANGED", JSON.stringify({ error: { kind: "policy_denied", retryable: false, message: `${contract.ref} changed since it was registered.` } }), { effect: "none" });
          }
          return this.runTaskCall(current, input, approvalId, ctx.signal);
        },
      });
  }

  /**
   * Registers a version published after startup as its own dedicated sfield tool, through sfield.reload: the
   * candidate lock manifest (with the new tool) must pass lock governance before the tool exists. If it cannot be
   * registered, the version still runs through the effect's dispatcher tool.
   */
  async registerPublishedTask(contract: TaskContract): Promise<{ route: "dedicated" | "dispatcher"; reason?: string }> {
    if (this.registeredIntegrationRefs.has(contract.ref)) return { route: "dedicated" };
    const tool = this.dedicatedTool(contract);
    if (!tool) return { route: "dispatcher", reason: "integration not found" };
    try {
      const out = await this.sf.reload({ tools: [tool as unknown as DefineToolInput] });
      if (out.added.includes(contract.ref) || this.sf.registry.list().some((d) => d.ref === contract.ref)) {
        this.registeredIntegrationRefs.add(contract.ref);
        return { route: "dedicated" };
      }
      return { route: "dispatcher", reason: "sfield did not add the tool" };
    } catch (err) {
      return { route: "dispatcher", reason: `${(err as { code?: string }).code ?? "RELOAD_FAILED"}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300) };
    }
  }

  private dispatcherTools() {
    const store = this.integrationTasks!;
    const policyFor = this.integrationPolicy.bind(this);
    // 2. Dispatchers (one per effect) for versions published after startup. Both digests are inputs, so the
    //    prepared-invocation digest (and therefore any sfield approval) is bound to the exact contract and binding.
    const dispatchers = (["read", "write", "destructive"] as const).map((effect) => defineTool({
      id: `int.dispatch.${effect}`,
      version: "1.0.0",
      description: `Runs a published ${effect} integration task by reference, validated against its stored contract.`,
      inputs: {
        type: "object", additionalProperties: false, required: ["taskRef", "contractDigest", "bindingDigest", "inputJson"],
        properties: {
          taskRef: { type: "string", minLength: 3, maxLength: 120 },
          contractDigest: { type: "string", minLength: 8, maxLength: 100 },
          bindingDigest: { type: "string", minLength: 8, maxLength: 100 },
          inputJson: { type: "string", maxLength: 32_000 },
          approvalId: { type: "string", maxLength: 64 },
        },
      } as unknown as JsonObject,
      outputs: taskEnvelopeJsonSchema as unknown as JsonObject,
      ...(effect !== "read" ? { resource: { type: "integration_task", id: { ref: "inputs.taskRef" } } } : {}),
      policy: policyFor(`int.dispatch.${effect}`, effect, 31_000),
      handler: async (raw, ctx) => {
        const { taskRef, contractDigest, bindingDigest, inputJson, approvalId } = raw as {
          taskRef: string; contractDigest: string; bindingDigest: string; inputJson: string; approvalId?: string;
        };
        const deny = (message: string) => new ToolError("TASK_POLICY_DENIED", JSON.stringify({ error: { kind: "policy_denied", retryable: false, message } }), { effect: "none" });
        const contract = store.contract(taskRef);
        if (!contract || contract.status !== "published") throw deny(`${taskRef} is not a published task.`);
        if (contract.effect !== effect) throw deny(`${taskRef} is a ${contract.effect} task, not ${effect}.`);
        if (contract.contractDigest !== contractDigest || contract.bindingDigest !== bindingDigest) throw deny(`${taskRef} changed since this call was prepared.`);
        let input: Record<string, unknown>;
        try { input = JSON.parse(inputJson) as Record<string, unknown>; } catch { throw deny("inputJson is not valid JSON."); }
        const valid = sharedValidator().validate(contract.inputSchema as JsonObject, input);
        if (!valid.ok) {
          throw new ToolError("TASK_VALIDATION_INPUT", JSON.stringify({ error: {
            kind: "validation_input", retryable: false,
            message: `Input does not match ${taskRef}: ${valid.errors.slice(0, 3).map((e) => `${e.path} ${e.message}`).join("; ")}`,
          } }), { effect: "none" });
        }
        return this.runTaskCall(contract, input, approvalId, ctx.signal);
      },
    }));
    return dispatchers;
  }

  /**
   * Runs a task tool in a host execution scope. Gated calls use the "supervised" preset, so sfield itself also
   * requires an approval bound to the prepared invocation digest before dispatch.
   */
  async executeIntegrationTask(principalId: string, sfieldToolRef: string, toolInputs: JsonObject, gated: boolean) {
    const scope = await this.sf.executions.open({
      principal: principalFor(principalId),
      purpose: `cep-int:${sfieldToolRef}`,
      preset: gated ? "supervised" : "bounded_auto",
      budget: { maxToolCalls: 2 },
    });
    try {
      const result = await scope.registry.execute(sfieldToolRef, toolInputs, { signal: AbortSignal.timeout(35_000) });
      await scope.close();
      return { kind: "result" as const, result, sfieldRunId: scope.id };
    } catch (err) {
      const details = err instanceof SFieldError ? (err.details as { approvalId?: string; callId?: string } | undefined) : undefined;
      if (err instanceof SFieldError && err.code === "APPROVAL_REQUIRED" && details?.approvalId && details.callId) {
        // Keep the scope open while it waits: sfield binds its approval to this run and call. If the server
        // restarts, the approved call falls back to a fresh scope (enforced by runTaskCall).
        const approvalId = details.approvalId;
        const timer = setTimeout(() => {
          const pending = this.pendingIntegrationCalls.get(approvalId);
          this.pendingIntegrationCalls.delete(approvalId);
          void pending?.scope.close().catch(() => undefined);
        }, 24 * 60 * 60 * 1000);
        timer.unref();
        this.pendingIntegrationCalls.set(approvalId, { scope, callId: details.callId, sfieldToolRef, toolInputs, timer });
        return { kind: "pending" as const, sfieldApprovalId: approvalId, callId: details.callId, sfieldRunId: scope.id };
      }
      await scope.close().catch(() => undefined);
      throw err;
    }
  }

  /** sfield's own approval records for one run (audit / tests). */
  sfieldApprovals(runId: string) {
    return this.sf.approvals.list({ runId });
  }

  hasPendingIntegrationCall(sfieldApprovalId: string): boolean {
    return this.pendingIntegrationCalls.has(sfieldApprovalId);
  }

  /**
   * Decides sfield's own digest-bound approval and continues the exact waiting call (same run, call id, prepared
   * digest). If the server restarted, the original execution scope is resumed by id (sfield executions.resume), so
   * the approval the human decided is the one sfield checks: nothing is re-requested or re-granted.
   */
  async resumeIntegrationTask(
    call: { sfieldApprovalId: string; sfieldRunId: string; callId: string; sfieldToolRef: string; toolInputs: JsonObject },
    approver: string, decision: "approve" | "deny", principalId: string,
  ) {
    const pending = this.pendingIntegrationCalls.get(call.sfieldApprovalId);
    let scope: ExecutionScope;
    let resumed = false;
    if (pending) {
      this.pendingIntegrationCalls.delete(call.sfieldApprovalId);
      clearTimeout(pending.timer);
      scope = pending.scope;
    } else {
      scope = await this.sf.executions.resume({ runId: call.sfieldRunId, principal: principalFor(principalId), preset: "supervised", budget: { maxToolCalls: 2 } });
      resumed = true;
    }
    try {
      await this.sf.approvals.decide({
        approvalId: call.sfieldApprovalId, actor: { tenantId: serverTenantId, subjectId: approver.slice(0, 80) }, decision,
        ...(decision === "deny" ? { comment: "denied in CEP" } : {}),
      });
      if (decision === "deny") return { kind: "denied" as const, resumed };
      const result = await scope.registry.execute(call.sfieldToolRef, call.toolInputs, { callId: call.callId, signal: AbortSignal.timeout(35_000) });
      return { kind: "result" as const, result, sfieldRunId: scope.id, resumed };
    } finally {
      await scope.close().catch(() => undefined);
    }
  }

  /** Parses a PZN tool payload and enforces the configurable approval policy inside the sfield tool boundary. */
  private pznVerifiedPayload(operation: string, payloadJson?: string): Record<string, unknown> {
    let raw: Record<string, unknown> = {};
    if (payloadJson) {
      try {
        raw = JSON.parse(payloadJson) as Record<string, unknown>;
      } catch {
        throw new ToolError("INVALID_PAYLOAD", "payloadJson is not valid JSON.");
      }
    }
    if (!this.approvalStore || !this.selfServicePzn) return splitApprovalId(raw).args;
    try {
      return verifyPznApproval(this.approvalStore, this.selfServicePzn, operation, raw);
    } catch (err) {
      if (err instanceof PznApprovalError) throw new ToolError(err.code, err.message);
      throw err;
    }
  }

  private tools() {
    const read = (key: ToolKey, definition: Omit<DefineToolInput, "id" | "description" | "version" | "policy">, version: string = toolVersion) => {
      const { id, description } = sfieldTools[key];
      return defineTool({
        ...definition, id, description, version,
        policy: {
          action: id, effect: "read", requiresApproval: false, maxAttempts: 1, timeoutMs: 5_000,
          classification: "public", maxOutputBytes: 48_000,
        },
      });
    };
    return [
      read("catalog", {
        inputs: turnInputSchema, outputs: contextResultSchema,
        handler: ({ turnRef }, ctx) => {
          const { turn, conversation, persona } = this.scopedRegistryTurn(turnRef, ctx, "catalog");
          const setup = turn.toolSetup ?? this.store.toolSetup("wealth");
          const filter = setup.tsConfig?.customerFilteredCatalog !== false
            ? { mid: persona.syntheticMid, domain: "wealth" as const }
            : undefined;
          return this.turnTreatmentAdapter(turn, conversation).listContexts(ctx.signal, filter);
        },
      }),
      read("propensity", {
        inputs: propensityInputSchema, outputs: propensityResultSchema,
        handler: ({ turnRef, catalogSnapshotId }, ctx) => {
          const { turn, conversation, persona } = this.scopedRegistryTurn(turnRef, ctx, "propensity");
          requireCheck(turn.catalog?.snapshotId === catalogSnapshotId && turn.catalog, "CATALOG_MISMATCH");
          checkFresh(turn.catalog, turn.scope, this.now());
          const input: ContextScoresRequest = {
            mid: persona.syntheticMid,
            contextIds: turn.catalog.catalog.contexts.map(({ contextId }) => contextId),
          };
          if (this.inspection) {
            try {
              this.store.update(turn.public.id, (row) => { row.treatmentScores = { scopeId: ctx.runId, input }; });
            } catch { /* Diagnostic storage cannot change the tool result. */ }
          }
          return this.turnTreatmentAdapter(turn, conversation).getContextScores(input, ctx.signal);
        },
      }),
      read("selection", {
        inputs: treatmentInputSchema, outputs: treatmentResultSchema,
        handler: async (input, ctx) => (await this.selectTreatment(input, ctx)).contentIds,
      }),
      read("selection", {
        inputs: treatmentInputSchema, outputs: treatmentRecommendationsResultSchema,
        handler: async (input, ctx) => (await this.selectTreatment(input, ctx)).recommendations,
      }, treatmentRecommendationsVersion),
      read("selection", {
        inputs: treatmentInputSchema, outputs: treatmentDecisionResultSchema,
        handler: async (input, ctx) => (await this.selectTreatment(input, ctx)).decision,
      }, treatmentDecisionVersion),
      defineTool({
        id: sfieldTools.outcome.id,
        version: toolVersion,
        description: sfieldTools.outcome.description,
        resource: { type: "treatment_outcome", id: { ref: "inputs.treatmentId" } },
        inputs: treatmentOutcomeInputJsonSchema,
        outputs: treatmentOutcomeResultJsonSchema,
        policy: {
          action: sfieldTools.outcome.id,
          effect: "write",
          requiresApproval: false,
          maxAttempts: 1,
          timeoutMs: 5_000,
          classification: "public",
          maxOutputBytes: 16_000,
        },
        handler: async (raw, ctx) => {
          const event = treatmentOutcomeEventSchema.parse(raw);
          const setup = this.store.toolSetup("wealth");
          if (setup.enabled.outcome === false) {
            throw new ToolError("TS_OUTCOME_DISABLED", "TS Outcome & Suppression tool is disabled in Tool Setup.");
          }
          const adapter = this.treatmentAdapter(
            { scenarioId: host.defaultScenarioId, ordinal: 1 },
            setup,
            { principalId: ctx.principal.subjectId, personaId: "demo-learner" },
          );
          return adapter.recordOutcome(event, ctx.signal);
        },
      }),
      read("fundingOptions", {
        inputs: fundingReadInputSchema, outputs: fundingOptionsResultSchema,
        handler: async ({ turnRef }, ctx) => {
          const scoped = await this.scopedFundingTurn(turnRef, ctx, "fundingOptions");
          requireCheck(this.effectiveFundingStatus(scoped.persona, ctx.principal.subjectId) === "unfunded", "ACCOUNT_ALREADY_FUNDED");
          return availableFundingOptions(scoped.agentGuided);
        },
      }, fundingToolVersion),
      read("fundingStatus", {
        inputs: fundingReadInputSchema, outputs: fundingStatusResultSchema,
        handler: async ({ turnRef }, ctx) => {
          const { persona } = await this.scopedFundingTurn(turnRef, ctx, "fundingStatus");
          return { accountFundingStatus: this.effectiveFundingStatus(persona, ctx.principal.subjectId) };
        },
      }, fundingToolVersion),
      read("fundingPreview", {
        inputs: fundingPreviewInputSchema, outputs: fundingPreviewResultSchema,
        handler: async ({ turnRef, methodId }, ctx) => {
          const { persona } = await this.scopedFundingTurn(turnRef, ctx, "fundingPreview");
          requireCheck(this.effectiveFundingStatus(persona, ctx.principal.subjectId) === "unfunded", "ACCOUNT_ALREADY_FUNDED");
          const read = (await this.sf.persistence.listCalls(ctx.runId)).find((call) => (
            call.toolRef === toolRefs.fundingOptions && call.invocation?.normalizedInputs.turnRef === turnRef && call.result?.status === "succeeded"
          ));
          requireCheck(read, "FUNDING_OPTIONS_REQUIRED");
          const options = fundingOptionsSchema.parse(read.result?.output);
          const method = options.methods.find((item) => item.methodId === methodId);
          requireCheck(method, "FUNDING_METHOD_NOT_AVAILABLE");
          ctx.signal.throwIfAborted();
          return fundingPreviewFrom(options, method.methodId, options.amountCents);
        },
      }, fundingToolVersion),
      read("retirementAccounts", {
        inputs: portfolioInputSchema, outputs: retirementAccountsResultSchema,
        handler: async ({ turnRef, routeDecisionId }, ctx) => {
          const { turn, persona } = this.scopedRegistryTurn(turnRef, ctx, "retirementAccounts");
          if (ctx.runId === turn.workflowScopeId && turn.workflow) {
            const { source } = workflowOfferSource(this.store, turn, turn.workflow, this.now());
            requireCheck(turn.workflow.recommendation.id === beneficiaryReviewWorkflow.recommendation.id
              && source.route?.routeDecisionId === routeDecisionId, "WORKFLOW_SOURCE_REQUIRED");
            return readRetirementView(persona.syntheticMid, retirementBeneficiaryIntent, source.retirementAccounts?.selected?.id ?? "");
          }
          requireCheck(turn.route && turn.catalog && turn.route.routeDecisionId === routeDecisionId && turn.route.contextId === "learning"
            && [retirementListIntent, retirementBeneficiaryIntent, "beneficiary_update_steps"].includes(turn.trace.intentId ?? ""), "RETIREMENT_ROUTE_REQUIRED");
          verifyRoute(turn.route, turn.catalog, turn.scope, turn.attempts.route?.runId ?? null, this.now());
          const prior = this.store.previousCompletedTurn(turn.scope.conversationId, turn.ordinal);
          const displayed = prior?.public.experience?.blocks.find((block) => block.component === "PznRetirementAccounts");
          return readRetirementView(persona.syntheticMid, turn.trace.intentId!, turn.public.message, displayed?.props);
        },
      }),
      read("portfolio", {
        inputs: portfolioInputSchema, outputs: portfolioResultSchema,
        handler: async ({ turnRef, routeDecisionId }, ctx) => {
          const { turn, persona } = this.scopedRegistryTurn(turnRef, ctx, "portfolio");
          requireCheck(turn.route && turn.route.routeDecisionId === routeDecisionId && turn.catalog && turn.attempts.route
            && isPortfolioSummary(turn.route), "PORTFOLIO_ROUTE_REQUIRED");
          verifyRoute(turn.route, turn.catalog, turn.scope, turn.attempts.route.runId, this.now());
          const snapshot = turn.portfolioForRule ?? await this.portfolioSnapshots.read(persona.syntheticMid, ctx.signal);
          if (!snapshot) throw new ToolError("PORTFOLIO_SNAPSHOT_UNAVAILABLE");
          ctx.signal.throwIfAborted();
          return snapshot;
        },
      }),
      read("goal", {
        inputs: goalProgressInputSchema, outputs: goalProgressResultSchema,
        handler: async ({ turnRef, routeDecisionId }, ctx) => {
          const { turn, persona } = this.scopedRegistryTurn(turnRef, ctx, "goal");
          requireCheck(turn.route && turn.route.routeDecisionId === routeDecisionId && turn.catalog && turn.attempts.route
            && turn.decision && turn.decision.routeDecisionId === routeDecisionId && isHomeGoalSummary(turn.route), "GOAL_ROUTE_REQUIRED");
          const now = this.now();
          verifyRoute(turn.route, turn.catalog, turn.scope, turn.attempts.route.runId, now);
          checkFresh(turn.decision, turn.scope, now);
          requireCheck(turn.decision.candidates.some((candidate) => lookupContent(candidate)?.allowedComponents.includes("PznGoalProgress")),
            "GOAL_NOT_ELIGIBLE");
          const reading = await this.goalProgressProvider.read(persona.syntheticMid, ctx.signal);
          ctx.signal.throwIfAborted();
          const progress = goalProgressSchema.safeParse(reading);
          if (!progress.success) throw new ToolError("GOAL_PROGRESS_UNAVAILABLE");
          return progress.data;
        },
      }),
      read("goalScenario", {
        inputs: goalSavingsInputSchema, outputs: goalSavingsResultSchema,
        handler: ({ turnRef, sourceTurnId, extraMonthlyCents, startMonth }, ctx) => {
          const { turn } = this.scopedRegistryTurn(turnRef, ctx, "goalScenario");
          requireToolEnabled(turn, "goal");
          const request = turn.goalScenario;
          requireCheck(request && request.sourceTurnId === sourceTurnId && request.startMonth === startMonth, "GOAL_SCENARIO_REQUIRED");
          const source = goalScenarioSource(this.store.turn(request.sourceTurnId), turn);
          requireCheck(source && source.option.extraMonthlyCents === extraMonthlyCents, "GOAL_SCENARIO_SOURCE_REQUIRED");
          return projectExtraGoalSavings(source.goal, source.option.extraMonthlyCents, source.firstMonth, request.startMonth);
        },
      }),
      read("glossary", {
        inputs: glossaryInputSchema, outputs: glossaryResultSchema,
        handler: ({ turnRef, routerRunId }, ctx) => {
          const { turn } = this.scopedRegistryTurn(turnRef, ctx, "glossary");
          requireCheck(this.inspection && turn.trace.routeOutcome === "create_rule" && turn.attempts.route?.runId === routerRunId, "RULE_INTENT_REQUIRED");
          return this.smassBridge?.effectiveRuleGlossary("wealth") ?? mockRuleGlossary;
        },
      }),
      read("balances", {
        inputs: balanceInputSchema, outputs: balanceResultSchema,
        handler: async (_inputs, ctx) => {
          ctx.signal.throwIfAborted();
          const turn = await this.stageTurn(ctx.runId, ctx.principal, "compose");
          requireToolEnabled(turn, "balances");
          requireCheck(turn.decision && turn.route && turn.catalog && turn.attempts.route, "ROUTE_REQUIRED");
          verifyRoute(turn.route, turn.catalog, turn.scope, turn.attempts.route.runId, this.now());
          checkFresh(turn.decision, turn.scope, this.now());
          requireCheck(turn.trace.intentId === "show_balance" && turn.decision.routeDecisionId === turn.route.routeDecisionId && turn.decision.contextId === "balance"
            && turn.decision.candidates.some((candidate) => lookupContent(candidate)?.metricSpec?.toolId === sfieldTools.balances.id), "METRIC_NOT_ELIGIBLE");
          const persona = findProfileById(turn.scope.personaId);
          if (!persona) throw new ToolError("DEMO_BALANCE_UNAVAILABLE");
          ctx.signal.throwIfAborted();
          return readDemoBalance(persona.personaId, persona.syntheticMid, this.now());
        },
      }),
      ...createPlatformToolPack({
        onEmpathyModelTiming: (scopeId, timing) => this.empathyObservers.get(scopeId)?.(timing),
        scopedSelectionTurn: (turnRef, ctx) => this.scopedRegistryTurn(turnRef, ctx, "selection"),
        effectiveFundingStatus: (persona, principalId) => this.effectiveFundingStatus(persona, principalId),
        buildArbitrator: (turn, conversation) => this.buildArbitrator(turn, conversation),
        profileStore: this.profileStore,
        opsStore: this.opsStore,
        salesStore: this.salesStore,
        connectorStore: this.connectorStore,
        gatewaySettings: this.gatewaySettings,
        dataDir: this.dataDir,
        now: this.now,
      }),
      ...createSelfServicePznToolPack({
        selfServicePzn: this.selfServicePzn,
        parsePayload: (operation, payloadJson) => this.pznVerifiedPayload(operation, payloadJson),
      }),
    ];
  }

  private verifier(id: string, stage: Stage): Verifier {
    return {
      id, kind: "validator",
      validate: async (output, { runId, principal }) => {
        let turn: TurnRecord | undefined;
        try {
          turn = await this.stageTurn(runId, principal, stage);
          if (stage === "route") {
            requireCheck(turn.catalog, "CATALOG_REQUIRED");
            requireCheck(turn.catalog.catalog.catalogVersion === activeContextCatalog.catalogVersion, "CATALOG_MISMATCH");
            verifyContextProposal(output, turn.catalog, turn.scope, this.now(), Boolean(this.inspection));
          } else {
            await this.verifyComposition(output, turn, runId);
          }
          return { ok: true };
        } catch (error) {
          const code = error instanceof Rejected ? error.code : "VERIFIER_ERROR";
          if (turn) this.store.update(turn.public.id, (current) => { current.trace.failures.push({ stage, code }); });
          return { ok: false, reason: code };
        }
      },
    };
  }

  async verifyComposition(output: unknown, turn: TurnRecord, runId: string) {
    requireCheck(turn.catalog && turn.route && turn.decision && turn.attempts.route, "ROUTE_REQUIRED");
    verifyRoute(turn.route, turn.catalog, turn.scope, turn.attempts.route.runId, this.now());
    const calls = await this.sf.persistence.listCalls(runId);
    // A persisted successful tool result is the evidence. Handler output alone cannot authorize display.
    const read = calls.find((call) => call.toolRef === toolRefs.balances && call.state === "succeeded"
      && call.result?.status === "succeeded" && call.invocation?.principalIdentity.subjectId === turn.scope.principalId
      && call.invocation.principalIdentity.tenantId === serverTenantId && call.invocation.runId === runId);
    const reading = metricReadingSchema.safeParse(read?.result?.output);
    const proof: BalanceProof | null = read && reading.success ? {
      ...reading.data, toolId: sfieldTools.balances.id, callId: read.callId, scope: turn.scope,
      decisionId: turn.decision.decisionId, routeDecisionId: turn.route.routeDecisionId,
      contextId: turn.route.contextId, composerRunId: runId, expiresAt: turn.decision.expiresAt,
    } : null;
    if (proof) this.store.update(turn.public.id, (current) => { current.proof = proof; });
    const verify = (proposal: unknown) => verifyExperience(
      proposal, turn.decision!, turn.route!, turn.scope, runId, proof, this.now(), turn.portfolioSnapshot, turn.goalProgress,
    );
    let verified = verify(output);
    if (turn.trace.intentId === "compare_balances" && !verified.blocks.some(({ proposal }) => proposal.component === "PznComparison")) {
      const compare = turn.decision.candidates.filter((candidate) => lookupContent(candidate)?.allowedComponents.includes("PznComparison"));
      if (compare.length === 2) {
        const layout = {
          ...verified.proposal, status: "ready", introKey: "comparison", clarificationQuestion: null, replyText: null,
          blocks: [{ blockId: "balance_comparison", component: "PznComparison", candidateIds: compare.map(({ candidateId }) => candidateId), variant: "expanded" }],
          followUpIds: [],
        };
        verified = verify(layout);
        this.store.update(turn.public.id, (current) => { current.trace.markers.comparisonLayoutApplied = this.now(); });
      }
    }
    if (turn.tsDecisionMeta) {
      const replyText = verified.proposal.replyText ?? "";
      const eligibleContentIds = turn.decision.candidates.map((c) => c.contentId);
      const outputVerification = await this.verifyReplyOutputClaims(turn, replyText, eligibleContentIds);
      this.store.update(turn.public.id, (current) => {
        if (current.tsDecisionMeta) current.tsDecisionMeta.outputVerification = outputVerification;
      });
      const setup = turn.toolSetup ?? this.store.toolSetup("wealth");
      if (setup.tsConfig?.recordImpressions !== false && setup.enabled.outcome !== false) {
        const persona = findProfileById(turn.scope.personaId);
        if (!persona) return { verified, proof, unsuccessfulRead: turn.trace.intentId === "show_balance" && !proof && calls.some((call) => call.toolRef === toolRefs.balances) };
        const conversation = this.store.conversation(turn.scope.conversationId, turn.scope.principalId);
        const adapter = this.turnTreatmentAdapter(turn, conversation);
        const shownIds = new Set(verified.blocks.flatMap((b) => b.proposal.candidateIds ?? []));
        for (const candidate of turn.decision.candidates) {
          if (shownIds.size > 0 && !shownIds.has(candidate.candidateId)) continue;
          void adapter.recordOutcome({
            mid: persona.syntheticMid,
            contextId: turn.route.contextId,
            treatmentId: candidate.contentId,
            event: "impression",
            channel: "chat",
            note: `Card impression (${turn.tsDecisionMeta.decisionId})`,
          }, AbortSignal.timeout(3000)).catch(() => {});
        }
      }
    }
    return { verified, proof, unsuccessfulRead: turn.trace.intentId === "show_balance" && !proof && calls.some((call) => call.toolRef === toolRefs.balances) };
  }

  private async stageTurn(runId: string, principal: Principal, stage: Stage) {
    const run = await this.sf.persistence.getRun(runId);
    requireCheck(run && typeof run.request.inputs?.turnRef === "string", "RUN_NOT_ADMITTED");
    const turn = this.current(run.request.inputs.turnRef);
    requireCheck(principal.subjectId === turn.scope.principalId && principal.tenantId === serverTenantId, "STAGE_SCOPE_MISMATCH");
    this.bindAttempt(turn, stage, run);
    return this.current(turn.public.id);
  }

  private bindAttempt(turn: TurnRecord, stage: Stage, run: RunRecord) {
    const attempt = turn.attempts[stage];
    const conversation = this.store.conversation(turn.scope.conversationId, turn.scope.principalId);
    const decisionRef = stage === "route" ? turn.catalog?.snapshotId : turn.decision?.decisionId;
    requireCheck(attempt && run.kind === "session" && run.tenantId === serverTenantId
      && run.subjectId === turn.scope.principalId && run.principal.subjectId === turn.scope.principalId
      && conversation.personaId === turn.scope.personaId && conversation.sessions[stage] === attempt.sessionId
      && run.conversationId === attempt.sessionId && run.agentId === stageAgent[stage] && attempt.stage === stage
      && run.idempotencyKey === attempt.idempotencyKey && run.request.inputs?.stageAttemptId === attempt.id
      && run.request.inputs?.turnRef === turn.public.id && attempt.decisionRef === decisionRef
      && (!attempt.runId || attempt.runId === run.runId), "STAGE_SCOPE_MISMATCH");
    requireCheck(this.store.update(turn.public.id, (current) => {
      const row = current.attempts[stage];
      requireCheck(row?.id === attempt.id && (!row.runId || row.runId === run.runId), "STAGE_SCOPE_MISMATCH");
      row.runId = run.runId;
      if (stage === "compose" && current.decision) current.decision.composerRunId = run.runId;
    }), "TURN_INACTIVE");
  }

  async registry<T>(
    turn: TurnRecord, boundary: keyof typeof registryPurposes, maxToolCalls: number, signal: AbortSignal,
    use: (execute: (tool: keyof typeof toolRefs, inputs: JsonObject) => ReturnType<SField["registry"]["execute"]>) => Promise<T>,
  ) {
    signal.throwIfAborted();
    const scope = await this.sf.executions.open({
      principal: principalFor(turn.scope.principalId, turn.scope), purpose: registryPurposes[boundary],
      preset: "read_only", budget: { maxToolCalls },
    });
    try {
      requireCheck(this.store.update(turn.public.id, (current) => { current[boundary] = scope.id; }), "TURN_INACTIVE");
      return await use((tool, inputs) => {
        signal.throwIfAborted();
        return scope.registry.execute(toolRefs[tool], inputs, { signal });
      });
    } finally {
      await scope.close();
    }
  }

  async model(
    stage: Stage, turn: TurnRecord, conversation: ConversationRecord, decisionRef: string, envelope: object,
    signal: AbortSignal, recovering: boolean,
  ): Promise<RunResult> {
    const principal = principalFor(turn.scope.principalId, turn.scope);
    let attempt: StageAttempt | undefined = turn.attempts[stage];
    if (attempt && recovering) {
      const stored = attempt.runId ? await this.sf.persistence.getRun(attempt.runId)
        : (await this.sf.persistence.listRuns({ conversationId: attempt.sessionId, limit: 12 }))
          .find((run) => run.request.inputs?.stageAttemptId === attempt!.id);
      if (stored) {
        this.bindAttempt(this.current(turn.public.id), stage, stored);
        const handle = await this.sf.runs.get({ runId: stored.runId, principal });
        if (stored.state === "completed" || stored.state === "verification_failed" || stored.state === "failed") return handle.result();
        await handle.cancel("Interrupted by application restart");
        const replacement = await this.sf.sessions.open({ agent: stageAgent[stage], principal });
        this.store.setSession(conversation, stage, replacement.conversationId);
        await replacement.close();
        throw new Rejected("RESTARTED");
      }
    }

    signal.throwIfAborted();
    const session = await this.sf.sessions.open({ agent: stageAgent[stage], principal, conversationId: conversation.sessions[stage] });
    try {
      signal.throwIfAborted();
      if (!conversation.sessions[stage]) this.store.setSession(conversation, stage, session.conversationId);
      if (!attempt) {
        attempt = {
          id: makeId("attempt"), stage, sessionId: session.conversationId, decisionRef,
          idempotencyKey: turn.public.id + ":" + stage, runId: null, startedAt: this.now(),
        };
        const prepared = attempt;
        requireCheck(this.store.update(turn.public.id, (current) => { current.attempts[stage] = prepared; }), "TURN_INACTIVE");
      }
      const message = JSON.stringify(envelope);
      requireCheck(Buffer.byteLength(message) <= 48_000, "MODEL_ENVELOPE_TOO_LARGE");
      const handle = await session.send({
        message: { text: message }, inputs: { turnRef: turn.public.id, stageAttemptId: attempt.id }, idempotencyKey: attempt.idempotencyKey,
      });
      const abort = () => { void handle.cancel("Application turn ended").catch(() => undefined); };
      signal.addEventListener("abort", abort, { once: true });
      try {
        if (signal.aborted) abort();
        else {
          const run = await this.sf.persistence.getRun(handle.id);
          if (signal.aborted) abort();
          else {
            requireCheck(run, "RUN_NOT_ADMITTED");
            this.bindAttempt(this.current(turn.public.id), stage, run);
          }
        }
        const result = this.rehydrateRunResult(await handle.result());
        if (this.telemetry && this.modelMeta) {
          this.telemetry.recordModelCall({
            operation: `sfield:${stage}`,
            provider: this.modelMeta.provider,
            model: this.modelMeta.model,
            durationMs: result.usage.elapsedMs || result.usage.activeMs,
            status: result.state === "completed" ? "ok" : "error",
            inputTokens: result.usage.inputTokens,
            outputTokens: result.usage.outputTokens,
            costMicroUsd: result.usage.costMicroUsd,
            runId: result.runId,
            ...(result.error ? { errorMessage: result.error.message } : {}),
          });
        }
        return result;
      } finally {
        signal.removeEventListener("abort", abort);
      }
    } finally {
      await session.close();
    }
  }

  /** Lists active sfield memory items (preferences & facts) scoped to this principal. */
  async listMemory(principalId: string) {
    const handle = this.sf.memory.for(principalFor(principalId));
    const page = await handle.list({ status: "active" }, { limit: 50 });
    return page.items;
  }

  /** Persists a scoped preference or fact via sfield's MemoryService (blocks secrets, enforces caps & retention, audited). */
  async rememberMemory(
    principalId: string,
    input: { kind: "preference" | "fact"; content: string; key?: string; origin?: "user_explicit" | "trusted_source" },
  ) {
    const principal = principalFor(principalId);
    const handle = this.sf.memory.for(principal);
    return handle.put(
      {
        scope: { kind: "subject", tenantId: principal.tenantId, subjectId: principal.subjectId },
        kind: input.kind,
        content: input.content.trim(),
        origin: input.origin ?? "user_explicit",
        provenance: [{ sourceType: "message", sourceId: principalId, observedAt: new Date(this.now()).toISOString() }],
        ...(input.key ? { structured: { key: input.key, value: input.content.trim() } } : {}),
      },
      { idempotencyKey: `mem_${principalId}_${input.kind}_${digestJson({ content: input.content, key: input.key ?? null }).slice(0, 16)}` },
    );
  }

  /** Forgets a memory item via sfield's MemoryService and returns its deletion receipt. */
  async forgetMemory(principalId: string, memoryId: string) {
    const handle = this.sf.memory.for(principalFor(principalId));
    return handle.forget(
      { id: memoryId },
      { idempotencyKey: `forget_${principalId}_${memoryId}` },
    );
  }

  /** Creates a governed @sfield/core MCP Server (Streamable HTTP + stdio) backed by this runtime. */
  createMcpServer(options: import("@sfield/core").SFieldMcpServerOptions = {}) {
    return this.sf.createMcpServer(options);
  }

  async close() {
    await this.sf.close();
  }
}
