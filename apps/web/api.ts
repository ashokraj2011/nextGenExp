import type { AppliedUiLayout, UiDesign, UiLayoutCatalog, UiLayoutChange, UiLayoutRecord } from "../../packages/contracts/ui-layout";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import type { SmassModelSummary } from "../../packages/smass/contracts";
import type { SphotonBindingCatalog, SphotonFormat } from "../../packages/sphoton/contracts";
import type { SavedWidget, WidgetDraft, WidgetLibraryChange } from "../../packages/contracts/widget";
import type { IncidentDecisionInput, IncidentRecord, IncidentUpsertInput, OpsIncidentsView } from "../../packages/contracts/ops";
import type { DealDecisionInput, DealRecord, DealUpsertInput, SalesDealsView } from "../../packages/contracts/sales";
import type { RecommendationProviderDescriptor } from "../../packages/contracts/recommendation-provider";
import type {
  ConnectorInvokeExecution,
  ConnectorInvokeInput,
  ConnectorTestResult,
  ConnectorUpsertInput,
  ExternalConnector,
} from "../../packages/contracts/connector";
import type {
  ApprovalDecisionInput,
  ApprovalPolicySettings,
  ApprovalRecord,
  ApprovalsView,
  PublicationReview,
} from "../../packages/contracts/approval";
import type {
  PortfolioBalanceSnapshot,
  TaxHarvestAnalysis,
  TaxHarvestPreviewInput,
  TradeJob,
  TradeJobCreateInput,
} from "../../packages/contracts/trading";
import type { ActionFlow, ActionFlowUpsertInput } from "../../packages/contracts/action-flow";
import type { WorkflowDefinition, WorkflowDefinitionUpsertInput, WorkflowRun, WorkflowsAdminView } from "../../packages/contracts/workflow-definition";
import type { OmnichannelConfig, OmnichannelDelivery, OmnichannelView } from "../../packages/contracts/omnichannel";
import type { ComplianceAuditPacket, EvalRunReport, EvalSuiteView } from "../../packages/contracts/eval-suite";
import type { McpDiscoveryResult } from "../../packages/contracts/mcp-discovery";
import type { ProactiveAlert, ProactiveTriggerInput, ProactiveView } from "../../packages/contracts/proactive-events";
import type { KnowledgeBaseView, KnowledgeDocumentUpsertInput, KnowledgeSearchResult } from "../../packages/contracts/knowledge-base";
import type { ScheduledJobExecution, ScheduledJobsView, ScheduledJobUpsertInput } from "../../packages/contracts/scheduled-jobs";
import type { VerticalPacksView } from "../../packages/contracts/vertical-pack";
import type { PiiFirewallConfig, PiiFirewallView, PiiRedactionTrace } from "../../packages/contracts/pii-firewall";
import type { UxEvolutionView, UxProposal } from "../../packages/contracts/ux-evolution";
import type { Customer360AdminRecord, Customer360ProfileInput } from "../../packages/contracts/customer-360";
import type {
  ExperienceRegistryScopes,
  ExperienceRegistryView,
  RecordWorkspaceRegistry,
  ManagedContentInput,
  ManagedIntentInput,
  ManagedNbaRuleInput,
} from "../../packages/contracts/experience-registry";
import type { DisplayExperience } from "../../packages/contracts/surface";
import type { CapabilityManifest, CapabilityRef, OutputKind } from "../../packages/contracts/agentic";
import type { AgenticTrace } from "./decision-trace";
import type { EvaluationRow } from "../../packages/contracts/evaluation";
import type { ActionMessage } from "@a2ui/web_core/v1_0";
import type { RecordUpdate, Bootstrap, ProfileChoice, Conversation, ConversationChange, ConversationFolder, ConversationView, DomainWriteAuditEntry, EngagementAnalyticsView, TurnAccepted, TurnView } from "../../packages/contracts/api";
import { pendingActionsContext, type PortalFundingView, type WorkspaceActionLog, type WorkspaceActionState, type WorkspaceNextStep,
  type WorkspacePendingAction, type WorkspacePin, type WorkspaceTodoCommand } from "../../packages/contracts/workspace";
import type { TreatmentRun, TurnPayloads } from "../../packages/contracts/inspector";
import type { ContextCatalog, PropensityResult, SelectionMode } from "../../packages/contracts/domain";
import type { DraftCheck, Integration, IntegrationCopilotRequest, IntegrationCopilotResponse, IntegrationTasksView, McpImportCandidate, TaskContract, TaskContractInput, TaskRun } from "../../packages/contracts/integration-task";
import type { MockCcreRule, ToolSetup, ToolSetupView, TreatmentPreview, TreatmentPreviewInput, TreatmentSource } from "../../packages/contracts/tool-setup";
import type { FlowCatalogSetup, FlowOverrides, FlowScope } from "../../packages/contracts/routing-flows";
import type {
  PznAttribute,
  PznAttributeInput,
  PznContext,
  PznContextInput,
  PznContextPublication,
  PznCopilotRequest,
  PznCopilotResponse,
  PznNamespace,
  PznNamespaceInput,
  PznRule,
  PznRuleEvalResult,
  PznRuleInput,
  PznRuleValue,
  PznStudioWorkspaceState,
  PznTextContent,
  PznTextContentInput,
  PznTsEvaluateRequest,
  PznTsEvaluationResult,
} from "../../packages/contracts/self-service-pzn";

export const publicationReviewEvent = "publication-review-requested";

export function isPublicationReview(value: unknown): value is PublicationReview {
  return typeof value === "object" && value !== null && "status" in value && value.status === "pending_approval"
    && "approval" in value && typeof value.approval === "object" && value.approval !== null;
}

type Reviewable<T> = T | PublicationReview;

export class RequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
export function toolSetupErrorMessage(error: unknown) {
  return error instanceof RequestError ? error.message : "Couldn’t reach the local server. Try again.";
}
async function requestJson<T>(path: string, payload?: unknown, revision?: string) {
  const response = await fetch(path, payload === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json", ...(revision && { "If-Match": revision }) },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new RequestError(response.status, error.code ?? "request_failed", error.message ?? "This request couldn’t be completed.");
  }
  const data = await response.json() as T;
  if (typeof window !== "undefined" && isPublicationReview(data)
    && ["publication", "task_publish", "pzn_change"].includes(data.approval.targetKind)) {
    window.dispatchEvent(new CustomEvent(publicationReviewEvent, { detail: data.approval }));
  }
  return { data, revision: response.headers.get("ETag") ?? undefined };
}
async function request<T>(path: string, payload?: unknown) {
  return (await requestJson<T>(path, payload)).data;
}

type Stage = { state: string; elapsedMs: number; modelCalls: number; totalTokens: number; tokensReported: boolean; errorCode?: string };
export type Trace = {
  chatScope?: Pick<Conversation, "tenantId" | "domainId" | "userId"> & { threadId: string };
  agentic?: AgenticTrace;
  uiLayout?: AppliedUiLayout;
  turnId: string;
  ordinal: number;
  surface: string;
  sourcePageContext: string | null;
  selectedContextId: string | null;
  routeDecisionId: string | null;
  contentDecisionId: string | null;
  catalogScopeId: string | null;
  glossaryScopeId: string | null;
  portfolioScopeId: string | null;
  goalScopeId: string | null;
  tsScopeId: string | null;
  routerRunId: string | null;
  composerRunId: string | null;
  catalog: (ContextCatalog & { id: string }) | null;
  propensity: PropensityResult | null;
  selectionMode: SelectionMode;
  routeOutcome?: string;
  intentId?: string | null;
  possibleIntentId?: string;
  glossaryVersion?: string;
  finalOrder?: string[];
  components?: string[];
  metricReadSucceeded: boolean;
  portfolioReadSucceeded: boolean;
  goalReadSucceeded: boolean;
  emotionalState?: import("../../packages/contracts/empathy").EmotionalAssessment | null;
  ts?: { baseline: string[]; fixtureVersion: string; partial: boolean; source?: TreatmentSource; rejections: { contentId: string; stage: string; reasonCode: string }[] };
  routeRun?: Stage;
  composeRun?: Stage;
  markers: Record<string, number>;
  failures: { stage: string; code: string }[];
};
export const api = {
  pinnedCards: (domainId: DomainPackId, personaId?: string, live = true) =>
    request<{ cards: import("../../packages/contracts/pinned-cards").PinnedLiveCard[] }>(
      `/api/pinned-cards?domain=${encodeURIComponent(domainId)}${personaId ? `&personaId=${encodeURIComponent(personaId)}` : ""}${live ? "&live=1" : ""}`,
    ),
  pinCardToMenu: (input: import("../../packages/contracts/pinned-cards").CreatePinnedCardInput) =>
    request<{ card: import("../../packages/contracts/pinned-cards").PinnedLiveCard; cards: import("../../packages/contracts/pinned-cards").PinnedLiveCard[] }>(
      "/api/pinned-cards",
      input,
    ),
  refreshPinnedCard: (cardId: string, domainId: DomainPackId, personaId?: string) =>
    request<{ card: import("../../packages/contracts/pinned-cards").PinnedLiveCard; cards: import("../../packages/contracts/pinned-cards").PinnedLiveCard[] }>(
      `/api/pinned-cards/${encodeURIComponent(cardId)}/refresh`,
      { domainId, ...(personaId ? { personaId } : {}) },
    ),
  unpinCardFromMenu: (cardId: string, domainId: DomainPackId, personaId?: string) =>
    request<{ deleted: boolean; cards: import("../../packages/contracts/pinned-cards").PinnedLiveCard[] }>(
      `/api/pinned-cards/${encodeURIComponent(cardId)}/delete`,
      { domainId, ...(personaId ? { personaId } : {}) },
    ),
  sketchToUi: (input: {
    conversationId?: string;
    domainId: DomainPackId;
    personaId?: string;
    prompt?: string;
    imageDataUrl: string;
    imageName?: string;
  }) =>
    request<{
      conversation: ConversationView;
      turn: TurnView;
      experience: DisplayExperience;
      widget: WidgetDraft;
      source: "copilot_vision" | "figma_api" | "copilot_llm" | "synthesizer";
      sourceSummary: string;
    }>("/api/sketch-to-ui", input),
  profileOptions: () => request<{ profiles: ProfileChoice[] }>("/api/profile-options"),
  selectProfile: (personaId: string | null) => request<{ personaId: string | null }>("/api/profile-session", { personaId }),
  bootstrap: (domainId: Conversation["domainId"] = "wealth") => request<Bootstrap>("/api/bootstrap?domain=" + domainId),
  adminBootstrap: (domainId?: Conversation["domainId"]) => request<Bootstrap>("/api/admin/bootstrap" + (domainId ? "?domain=" + domainId : "")),
  evaluation: () => request<{ mode: "live"; rows: EvaluationRow[] }>("/api/admin/evaluation"),
  capabilities: () => request<{ manifests: CapabilityManifest[]; tools: { ref: string; label: string; output: OutputKind; invariant: string }[] }>("/api/admin/capabilities"),
  publishCapability: (manifest: unknown, validate: boolean) => request<Reviewable<CapabilityManifest>>(
    "/api/admin/" + (validate ? "capability-validation" : "capabilities"), manifest,
  ),
  previewCapability: (capability: CapabilityRef, personaId: string, message: string) => request<TurnAccepted>(
    "/api/admin/capability-preview", { capability, personaId, message },
  ),
  simulateFirstDeposit: (personaId: string, eventId: string) => request<{ accepted: boolean; fundingStatus: "funded" }>(
    "/api/admin/customer-events", { personaId, eventId, type: "account.first_deposit.completed" },
  ),
  uiLayouts: () => request<UiLayoutCatalog>("/api/admin/ui-layouts"),
  uiBindingCatalog: (domainId: DomainPackId) =>
    request<SphotonBindingCatalog>("/api/admin/ui-binding-catalog?domain=" + domainId),
  domainModels: (domainId: DomainPackId) =>
    request<{
      tenantId: string;
      domainId: DomainPackId;
      models: SmassModelSummary[];
      customModelIds: string[];
      customRelations: Array<{
        sourceModelId: string;
        targetModelId: string;
        name: string;
        cardinality: import("../../packages/smass").SmassRelationCardinality;
        localField: string;
        foreignField: string;
      }>;
      customModels: Array<{
        id: string;
        version: string;
        status?: import("../../packages/smass").SmassModelStatus;
        label: string;
        description?: string;
        primaryKey?: string;
        principalKey?: string;
        unnest?: {
          toolRef: string;
          path: string;
          parentModelId?: string;
          parentJoinField?: string;
          indexField?: string;
        };
        relations?: Array<{
          name: string;
          targetModelId: string;
          cardinality: import("../../packages/smass").SmassRelationCardinality;
          localField: string;
          foreignField: string;
        }>;
        fields: Array<
          | {
              kind: "mapped";
              key: string;
              label: string;
              toolRef: string;
              outputPath: string;
              format?: import("../../packages/smass").SmassFieldFormat;
              classification: import("../../packages/smass").SmassClassification;
              required: boolean;
              exposed: boolean;
            }
          | {
              kind: "computed";
              key: string;
              label: string;
              expression: string;
              dependsOn: string[];
              type: import("../../packages/smass").SmassFieldType;
              format?: import("../../packages/smass").SmassFieldFormat;
              classification: import("../../packages/smass").SmassClassification;
              exposed: boolean;
            }
          | {
              kind: "aggregate";
              key: string;
              label: string;
              op: import("../../packages/smass").SmassAggregateOp;
              sourceField?: string;
              itemField?: string;
              sourceFields?: string[];
              targetModelId?: string;
              where?: import("../../packages/smass").SmassAggregateFilterSpec;
              type: import("../../packages/smass").SmassFieldType;
              format?: import("../../packages/smass").SmassFieldFormat;
              classification: import("../../packages/smass").SmassClassification;
              exposed: boolean;
            }
        >;
      }>;
      driftIssues: Array<{ modelId: string; field?: string; toolRef?: string; message: string }>;
      lineage: Record<
        string,
        { uiLayouts: string[]; widgets: string[]; ccreRules: string[]; childModels: string[]; virtualToolRef?: string }
      >;
      virtualTools: Array<{ toolRef: string; id: string; version: string; description: string; contractFingerprint: string }>;
      dataModel: import("../../packages/smass").SmassDataModelGraph;
      tools: Array<{
        toolRef: string;
        id: string;
        version: string;
        role: "read" | "action";
        description: string;
        contractFingerprint: string;
        modelIds: string[];
        inputFields: Array<{ path: string; type: string }>;
        outputFields: Array<{ path: string; type: string; exposed: boolean; label: string; format?: SphotonFormat }>;
      }>;
      catalog: SphotonBindingCatalog;
    }>("/api/admin/domain-models?domain=" + domainId),
  saveDomainModel: (
    domainId: DomainPackId,
    input: {
      id: string;
      previousId?: string;
      version?: string;
      status?: import("../../packages/smass").SmassModelStatus;
      label: string;
      description?: string;
      primaryKey?: string;
      principalKey?: string;
      unnest?: {
        toolRef: string;
        path: string;
        parentModelId?: string;
        parentJoinField?: string;
        indexField?: string;
      };
      relations?: Array<{
        name: string;
        targetModelId: string;
        cardinality: import("../../packages/smass").SmassRelationCardinality;
        localField: string;
        foreignField: string;
      }>;
      fields: Array<
        | {
            kind: "mapped";
            key: string;
            label: string;
            toolRef: string;
            outputPath: string;
            format?: import("../../packages/smass").SmassFieldFormat;
            classification?: import("../../packages/smass").SmassClassification;
            required?: boolean;
            exposed?: boolean;
          }
        | {
            kind: "computed";
            key: string;
            label: string;
            expression: string;
            dependsOn: string[];
            type?: import("../../packages/smass").SmassFieldType;
            format?: import("../../packages/smass").SmassFieldFormat;
            classification?: import("../../packages/smass").SmassClassification;
            exposed?: boolean;
          }
        | {
            kind: "aggregate";
            key: string;
            label: string;
            op: import("../../packages/smass").SmassAggregateOp;
            sourceField?: string;
            itemField?: string;
            sourceFields?: string[];
            targetModelId?: string;
            where?: import("../../packages/smass").SmassAggregateFilterSpec;
            type?: import("../../packages/smass").SmassFieldType;
            format?: import("../../packages/smass").SmassFieldFormat;
            classification?: import("../../packages/smass").SmassClassification;
            exposed?: boolean;
          }
      >;
    },
  ) => request<Awaited<ReturnType<typeof api.domainModels>>>("/api/admin/domain-models?domain=" + domainId, input),
  setDomainModelStatus: (
    domainId: DomainPackId,
    input: { modelId: string; status: import("../../packages/smass").SmassModelStatus },
  ) => request<Awaited<ReturnType<typeof api.domainModels>>>("/api/admin/domain-models-status?domain=" + domainId, input),
  deleteDomainModel: (domainId: DomainPackId, modelId: string) =>
    request<Awaited<ReturnType<typeof api.domainModels>>>("/api/admin/domain-models-delete?domain=" + domainId, { modelId }),
  testDomainModelSnapshot: (
    domainId: DomainPackId,
    input: { modelId: string; customerId?: string; requestedFields?: string[]; redactPii?: boolean },
  ) =>
    request<{ snapshot: import("../../packages/smass").SmassVirtualSnapshotResult }>(
      "/api/admin/domain-models-test?domain=" + domainId,
      input,
    ),
  saveDomainRelation: (
    domainId: DomainPackId,
    input: {
      sourceModelId: string;
      targetModelId: string;
      name: string;
      cardinality: import("../../packages/smass").SmassRelationCardinality;
      localField: string;
      foreignField: string;
    },
  ) => request<Awaited<ReturnType<typeof api.domainModels>>>("/api/admin/domain-models-relation?domain=" + domainId, input),
  deleteDomainRelation: (
    domainId: DomainPackId,
    input: { sourceModelId: string; targetModelId: string; name: string },
  ) => request<Awaited<ReturnType<typeof api.domainModels>>>("/api/admin/domain-models-relation-delete?domain=" + domainId, input),
  setBindingFieldExposure: (
    domainId: DomainPackId,
    input: { toolRef: string; outputPath: string; label: string; exposed: boolean; defaultFormat?: SphotonFormat },
  ) => request<SphotonBindingCatalog>("/api/admin/ui-binding-catalog?domain=" + domainId, input),
  testUiLayout: (domain: Conversation["domainId"], design: UiDesign, message: string, personaId?: string) =>
    request<TurnAccepted & { layoutId: string }>("/api/admin/ui-layout-test?domain=" + domain, { design, message, personaId }),
  saveUiLayout: (change: UiLayoutChange) => request<Reviewable<UiLayoutRecord>>("/api/admin/ui-layouts", change),
  previewUiLayout: (design: UiDesign, personaId?: string, domainId: Conversation["domainId"] = "wealth") => request<DisplayExperience>(
    "/api/admin/ui-layout-preview?domain=" + domainId,
    personaId ? { design, personaId } : design,
  ),
  generateUiLayout: (prompt: string, domainId: Conversation["domainId"] = "wealth") => request<{
    design: UiDesign;
    generatedBy: "copilot_llm" | "synthesizer";
    boundKeys: string[];
    summary: string;
  }>("/api/admin/ui-layout-generate?domain=" + domainId, { prompt }),
  probeFigmaMcp: (serverUrl: string, authToken?: string) =>
    request<import("../server/figma-mcp-import").FigmaMcpProbeResult>(
      "/api/admin/figma-mcp-probe",
      { serverUrl, ...(authToken ? { authToken } : {}) },
    ),
  importDesignToSphoton: (
    input: import("../server/figma-mcp-import").SphotonDesignImportInput,
    domainId: Conversation["domainId"] = "wealth",
  ) =>
    request<import("../server/figma-mcp-import").SphotonDesignImportResult>(
      "/api/admin/sphoton-import?domain=" + domainId,
      input,
    ),
  widgets: (domainId: Conversation["domainId"] = "wealth") => request<{ widgets: SavedWidget[] }>("/api/admin/widgets?domain=" + domainId),
  generateWidget: (input: string | {
    prompt?: string;
    imageDataUrl?: string;
    imageName?: string;
    figmaUrl?: string;
    figmaToken?: string;
  }, domainId: Conversation["domainId"] = "wealth") => request<{
    widget: WidgetDraft;
    source?: "copilot_vision" | "figma_api" | "copilot_llm" | "synthesizer";
    sourceSummary?: string;
  }>("/api/admin/widget-generate?domain=" + domainId, typeof input === "string" ? { prompt: input } : input),
  saveWidgetLibrary: (change: WidgetLibraryChange, domainId: Conversation["domainId"] = "wealth") => request<Reviewable<{ widget?: SavedWidget; widgets: SavedWidget[] }>>("/api/admin/widgets?domain=" + domainId, change),
  customers: () => request<{ customers: Customer360AdminRecord[] }>("/api/admin/customers"),
  saveCustomer: (input: Customer360ProfileInput) => request<{ customer?: Customer360AdminRecord; customers: Customer360AdminRecord[] }>("/api/admin/customers", input),
  deleteOrResetCustomer: (personaId: string) => request<{ deleted: boolean; reset: boolean; customers: Customer360AdminRecord[] }>("/api/admin/customer-delete", { personaId }),
  resetCustomerNba: (personaId: string) => request<{ customers: Customer360AdminRecord[] }>("/api/admin/customer-reset-nba", { personaId }),
  experienceRegistryScopes: () => request<ExperienceRegistryScopes>("/api/admin/experience-registry?view=scopes"),
  experienceRegistry: () => request<ExperienceRegistryView>("/api/admin/experience-registry?domain=wealth"),
  recordWorkspaceRegistry: (domain: RecordWorkspaceRegistry["domainId"]) =>
    request<RecordWorkspaceRegistry>("/api/admin/experience-registry?domain=" + domain),
  saveRegistryIntent: (input: ManagedIntentInput) => request<Reviewable<ExperienceRegistryView>>("/api/admin/registry-intent", input),
  deleteOrResetRegistryIntent: (intentId: string) => request<Reviewable<ExperienceRegistryView>>("/api/admin/registry-intent-delete", { intentId }),
  saveRegistryContent: (input: ManagedContentInput) => request<Reviewable<ExperienceRegistryView>>("/api/admin/registry-content", input),
  deleteOrResetRegistryContent: (contentId: string) => request<Reviewable<ExperienceRegistryView>>("/api/admin/registry-content-delete", { contentId }),
  saveRegistryNba: (input: ManagedNbaRuleInput) => request<Reviewable<ExperienceRegistryView>>("/api/admin/registry-nba", input),
  reorderRegistryNba: (orderedIds: string[]) => request<Reviewable<ExperienceRegistryView>>("/api/admin/registry-nba-reorder", { orderedIds }),
  deleteOrResetRegistryNba: (id: string) => request<Reviewable<ExperienceRegistryView>>("/api/admin/registry-nba-delete", { id }),
  toolSetup: () => requestJson<ToolSetupView>("/api/admin/tools"),
  mcpServerConfig: () => request<{
    endpoint: string;
    protocolVersion: string;
    stdioCommand: string;
    config: { enabledToolRefs: string[]; includeKnowledgeSearch: boolean; includePublishedTasks: boolean };
    sfieldTools: Array<{ ref: string; label: string; description: string; effect: "read"; enabled: boolean; sampleArgs: Record<string, unknown> }>;
    publishedTaskCount: number;
  }>("/api/admin/mcp-server"),
  saveMcpServerConfig: (input: { enabledToolRefs: string[]; includeKnowledgeSearch: boolean; includePublishedTasks: boolean }) => request<{
    endpoint: string;
    protocolVersion: string;
    stdioCommand: string;
    config: { enabledToolRefs: string[]; includeKnowledgeSearch: boolean; includePublishedTasks: boolean };
    sfieldTools: Array<{ ref: string; label: string; description: string; effect: "read"; enabled: boolean; sampleArgs: Record<string, unknown> }>;
    publishedTaskCount: number;
  }>("/api/admin/mcp-server", input),
  callMcpRpc: (method: string, params?: Record<string, unknown>) => request<{
    jsonrpc: string;
    id: number;
    result?: Record<string, unknown>;
    error?: { code: number; message: string };
  }>("/api/mcp", { jsonrpc: "2.0", id: Date.now(), method, ...(params ? { params } : {}) }),
  routingFlows: (scope?: FlowScope) => requestJson<FlowCatalogSetup>("/api/admin/routing-flows" + (scope ? "?scope=" + scope : "")),
  saveRoutingFlows: (scope: FlowScope, changes: FlowOverrides, revision?: string) =>
    requestJson<Reviewable<FlowCatalogSetup>>("/api/admin/routing-flows?scope=" + scope, changes, revision),
  saveToolSetup: (setup: ToolSetup, revision?: string) => requestJson<Reviewable<ToolSetup>>("/api/admin/tools", setup, revision),
  testToolSetup: (setup: ToolSetup, personaId: string, scenarioId: string) => request<ConversationView>(
    "/api/admin/conversations?scope=preview", { setup, conversation: { personaId, scenarioId } },
  ),
  createCcreRule: (rule: MockCcreRule) => request<Reviewable<MockCcreRule>>("/api/admin/ccre-rules", rule),
  previewTreatmentSelector: (input: TreatmentPreviewInput) => request<TreatmentPreview>("/api/admin/treatment-preview", input),
  recordUpdates: (id: string) => request<RecordUpdate[]>("/api/conversations/" + id + "/updates"),
  conversation: (id: string) => request<ConversationView>("/api/conversations/" + id),
  conversationContext: (id: string) => request<{
    conversationId: string;
    completedTurnCount: number;
    rollingSummary: { activeGoal: string; establishedFacts: string[]; coveredThroughOrdinal: number; turnCountCovered: number; method: string; updatedAt: string } | null;
    rollingSummaryText: string | null;
    pendingClarification: { question: string; choices: Array<{ id: string; label: string; prompt?: string }> } | null;
    memoryCount: number;
    estimatedContextTokens: number;
    tokenBudget: number;
    utilizationPct: number;
  }>("/api/conversations/" + id + "/context"),
  compactConversation: (id: string) => request<{
    compacted: boolean;
    reason: string;
    context: {
      conversationId: string;
      completedTurnCount: number;
      rollingSummary: { activeGoal: string; establishedFacts: string[]; coveredThroughOrdinal: number; turnCountCovered: number; method: string; updatedAt: string } | null;
      rollingSummaryText: string | null;
      pendingClarification: { question: string; choices: Array<{ id: string; label: string; prompt?: string }> } | null;
      memoryCount: number;
      estimatedContextTokens: number;
      tokenBudget: number;
      utilizationPct: number;
    };
  }>("/api/conversations/" + id + "/compact", {}),
  goals: (personaId: string) => request<{ goals: Array<{ id: string; personaId: string; name: string; category: "home" | "retirement" | "education" | "emergency" | "travel" | "custom"; targetCents: number; savedCents: number; monthlyContributionCents: number; targetDate: string; builtIn?: boolean; sfieldRunId?: string }> }>("/api/goals?personaId=" + encodeURIComponent(personaId)),
  createGoal: (input: { personaId: string; name: string; category: "home" | "retirement" | "education" | "emergency" | "travel" | "custom"; targetCents: number; savedCents?: number; monthlyContributionCents?: number; targetDate?: string }) => request<{ goal: { id: string; name: string; targetCents: number; savedCents: number; monthlyContributionCents: number; targetDate: string; category: "home" | "retirement" | "education" | "emergency" | "travel" | "custom" }; goals: Array<{ id: string; personaId: string; name: string; category: "home" | "retirement" | "education" | "emergency" | "travel" | "custom"; targetCents: number; savedCents: number; monthlyContributionCents: number; targetDate: string; builtIn?: boolean }>; sfieldRunId?: string; auditId?: string }>("/api/goals", input),
  updateGoal: (id: string, input: { personaId: string; name?: string; targetCents?: number; savedCents?: number; monthlyContributionCents?: number; targetDate?: string }) => request<{ goal: { id: string; name: string }; goals: Array<{ id: string; personaId: string; name: string; category: "home" | "retirement" | "education" | "emergency" | "travel" | "custom"; targetCents: number; savedCents: number; monthlyContributionCents: number; targetDate: string; builtIn?: boolean }> }>("/api/goals/" + id + "/update", input),
  deleteGoal: (id: string, personaId: string) => request<{ deleted: boolean; goals: Array<{ id: string; personaId: string; name: string; category: "home" | "retirement" | "education" | "emergency" | "travel" | "custom"; targetCents: number; savedCents: number; monthlyContributionCents: number; targetDate: string; builtIn?: boolean }> }>("/api/goals/" + id + "/delete", { personaId }),
  recentTurns: () => request<{ turns: Array<{
    turnId: string;
    conversationId: string;
    personaId: string;
    domainId: string;
    message: string;
    createdAt: number;
    actionMode: string | null;
    mode: "intent" | "experience" | "funding" | "harness";
    semanticRoute: { capabilityId: string; capabilityLabel: string; method: string; confidence: number; reasoning: string } | null;
    selectedContextId: string | null;
    components: string[];
    routerRunId: string | null;
    composerRunId: string | null;
    agentRunId: string | null;
    routeRun: Stage | null;
    composeRun: Stage | null;
    portfolioReadSucceeded: boolean;
    goalReadSucceeded: boolean;
    metricReadSucceeded: boolean;
    tsSource: string | null;
    harnessTrace: import("../../packages/contracts/dynamic-canvas").DynamicHarnessTrace | null;
  }> }>("/api/admin/recent-turns"),
  changeConversation: (id: string, change: ConversationChange) => request<Conversation>("/api/conversations/" + id + "/settings", change),
  folders: (domainId?: Conversation["domainId"]) => request<{ folders: ConversationFolder[] }>("/api/folders" + (domainId ? "?domain=" + domainId : "")),
  createFolder: (name: string, domainId: Conversation["domainId"] = "wealth", instructions?: string) => request<{ folder: ConversationFolder }>("/api/folders", { name, domainId, ...(instructions ? { instructions } : {}) }),
  renameFolder: (id: string, name: string) => request<{ folder: ConversationFolder }>("/api/folders/" + id + "/rename", { name }),
  updateFolder: (id: string, patch: { name?: string; instructions?: string | null }) => request<{ folder: ConversationFolder }>("/api/folders/" + id + "/update", patch),
  folderSummary: (id: string) => request<{ folder: ConversationFolder; threadCount: number; threads: Array<{ conversationId: string; title: string; updatedAt: number; totalTurns: number; completedTurns: number; runningTurns: number; lastPrompt: string | null; lastSummary: string | null }> }>("/api/folders/" + id + "/summary"),
  deleteFolder: (id: string) => request<{ deleted: boolean; id: string }>("/api/folders/" + id + "/delete", {}),
  forkConversation: (id: string, input: { turnId?: string; title?: string } = {}) => request<ConversationView>("/api/conversations/" + id + "/fork", input),
  threadStatus: (personaId: string, conversationId?: string) => request<{
    otherThreads: Array<{ conversationId: string; title: string; runningTurns: number; completedTurns: number; totalTurns: number; status: string }>;
    currentThread?: { conversationId: string; runningTurns: number; completedTurns: number; totalTurns: number };
    activeTradeJobs: Array<{ jobId: string; status: string }>;
    activeWorkflowRuns: Array<{ runId: string; status: string }>;
  }>("/api/threads/status?" + new URLSearchParams({ personaId, ...(conversationId ? { conversationId } : {}) })),
  nextStep: (personaId: string) => request<WorkspaceNextStep | null>("/api/workspace/" + personaId + "/next-step"),
  pendingActions: (personaId: string) => request<WorkspacePendingAction[]>("/api/workspace/" + personaId + "/" + pendingActionsContext),
  workspaceActionState: (personaId: string) => request<WorkspaceActionState>("/api/workspace/" + personaId + "/action-state"),
  changeWorkspaceTodo: (personaId: string, command: WorkspaceTodoCommand) => request<WorkspacePendingAction[]>("/api/workspace/" + personaId + "/todos", command),
  portalFunding: () => request<PortalFundingView>("/api/account-portal/funding"),
  confirmPortalFunding: (personaId: string) => request<PortalFundingView>("/api/account-portal/funding", { personaId }),
  savePins: (personaId: string, pins: WorkspacePin[]) => request<WorkspacePin[]>("/api/workspace/" + personaId + "/preferences", { pins }),
  dismissNba: (personaId: string, nbaId: string) => request<{ dismissed: string[] }>("/api/workspace/" + personaId + "/dismiss-nba", { nbaId }),
  applyCustomerBindings: (personaId: string, updates: Record<string, string>) => request<{ updatedFields: string[] }>(
    "/api/workspace/" + personaId + "/apply-bindings", { updates },
  ),
  opsIncidents: () => request<OpsIncidentsView>("/api/ops/incidents"),
  saveOpsIncident: (input: IncidentUpsertInput) => request<{ incident: IncidentRecord; view: OpsIncidentsView }>("/api/ops/incidents", input),
  deleteOpsIncident: (incidentId: string) => request<{ deleted: boolean; view: OpsIncidentsView }>("/api/ops-incidents/" + incidentId + "/delete", {}),
  resetOpsIncidents: () => request<OpsIncidentsView>("/api/ops/incidents/reset", {}),
  decideIncident: (incidentId: string, input: IncidentDecisionInput & { queueForApproval?: boolean }) => request<{
    incident: IncidentRecord;
    view: OpsIncidentsView;
    status?: "pending_approval";
    approval?: ApprovalRecord;
    sfieldRunId?: string;
    auditId?: string;
  }>(
    "/api/ops-incidents/" + incidentId + "/decision", input,
  ),
  salesDeals: () => request<SalesDealsView>("/api/sales/deals"),
  saveSalesDeal: (input: DealUpsertInput) => request<{ deal: DealRecord; view: SalesDealsView }>("/api/sales/deals", input),
  deleteSalesDeal: (dealId: string) => request<{ deleted: boolean; view: SalesDealsView }>("/api/sales-deals/" + dealId + "/delete", {}),
  resetSalesDeals: () => request<SalesDealsView>("/api/sales/deals/reset", {}),
  decideDeal: (dealId: string, input: DealDecisionInput & { queueForApproval?: boolean }) => request<{
    deal: DealRecord;
    view: SalesDealsView;
    status?: "pending_approval";
    approval?: ApprovalRecord;
    sfieldRunId?: string;
    auditId?: string;
  }>(
    "/api/sales-deals/" + dealId + "/decision", input,
  ),
  recommendationProviders: () => request<{ toolRef: string; writeToolRef?: string; connectorToolRef?: string; providers: RecommendationProviderDescriptor[] }>("/api/admin/recommendation-providers"),
  connectors: () => request<{ connectors: ExternalConnector[] }>("/api/admin/connectors"),
  saveConnector: (input: ConnectorUpsertInput) => request<Reviewable<{ connector: ExternalConnector; connectors: ExternalConnector[] }>>("/api/admin/connectors", input),
  deleteConnector: (id: string) => request<Reviewable<{ deleted: boolean; connectors: ExternalConnector[] }>>("/api/admin/connector-delete", { id }),
  testConnector: (id: string) => request<ConnectorTestResult>("/api/admin/connector-test", { id }),
  invokeConnector: (input: ConnectorInvokeInput) => request<{
    status: "pending_approval" | "executed";
    approval?: ApprovalRecord;
    approvalsView?: ApprovalsView;
    execution?: ConnectorInvokeExecution;
  }>("/api/admin/connector-invoke", input),
  approvals: () => request<ApprovalsView>("/api/approvals"),
  approval: (id: string) => request<ApprovalRecord>("/api/approvals/" + encodeURIComponent(id)),
  saveApprovalPolicy: (policy: Partial<ApprovalPolicySettings>) => request<{ policy: ApprovalPolicySettings; view: ApprovalsView }>("/api/approvals/policy", policy),
  decideApproval: (approvalId: string, input: Omit<ApprovalDecisionInput, "actor"> & { actor?: string }) => request<{
    approval: ApprovalRecord;
    job?: TradeJob;
    execution?: { summary?: string; sfieldRunId?: string; audit?: DomainWriteAuditEntry; jobId?: string; statusCode?: number; responsePreview?: string };
    view: ApprovalsView;
  }>("/api/approvals/" + approvalId + "/decide", input),
  actionFlows: () => request<{ flows: ActionFlow[] }>("/api/admin/action-flows"),
  saveActionFlow: (input: ActionFlowUpsertInput) => request<Reviewable<{ flow: ActionFlow; flows: ActionFlow[] }>>("/api/admin/action-flows", input),
  deleteActionFlow: (id: string) => request<Reviewable<{ deleted: boolean; flows: ActionFlow[] }>>("/api/admin/action-flow-delete", { id }),
  tradingPortfolio: (personaId: string) => request<PortfolioBalanceSnapshot>("/api/trading/" + personaId + "/portfolio"),
  taxHarvestPreview: (input: TaxHarvestPreviewInput) => request<TaxHarvestAnalysis>("/api/trading/tax-harvest", input),
  startTradeJob: (input: TradeJobCreateInput) => request<TradeJob | { status: "pending_approval"; approval: ApprovalRecord; approvalsView?: ApprovalsView }>("/api/trading/jobs", input),
  tradeJobStatus: (jobId: string) => request<TradeJob>("/api/trading/" + jobId + "/status"),
  cancelTradeJob: (jobId: string) => request<TradeJob>("/api/trading/" + jobId + "/cancel", {}),
  writeAudit: () => request<{ toolRef: string; entries: DomainWriteAuditEntry[] }>("/api/admin/write-audit"),
  engagementAnalytics: () => request<EngagementAnalyticsView>("/api/admin/engagement-analytics"),
  omnichannel: () => request<OmnichannelView>("/api/admin/omnichannel"),
  saveOmnichannel: (config: Partial<OmnichannelConfig>) => request<OmnichannelView>("/api/admin/omnichannel", config),
  testOmnichannel: () => request<{ delivery: OmnichannelDelivery; view: OmnichannelView }>("/api/admin/omnichannel-test", {}),
  evals: () => request<EvalSuiteView>("/api/admin/evals"),
  runEvals: () => request<{ report: EvalRunReport; runs: EvalRunReport[] }>("/api/admin/eval-run", {}),
  compliancePacket: () => request<ComplianceAuditPacket>("/api/admin/compliance-packet"),
  workflows: () => request<WorkflowsAdminView>("/api/workflows"),
  generateWorkflow: (prompt: string) => request<{ definition: WorkflowDefinitionUpsertInput; generatedBy: "copilot_llm" | "synthesizer"; summary: string }>("/api/workflows/generate", { prompt }),
  saveWorkflow: (input: WorkflowDefinitionUpsertInput) => request<Reviewable<WorkflowsAdminView>>("/api/workflows", input),
  deleteWorkflow: (id: string) => request<Reviewable<WorkflowsAdminView>>("/api/workflows/" + id + "/delete", {}),
  discoverMcp: (input: { serverUrl: string; authHeaderName?: string; authEnvVar?: string }) => (
    request<McpDiscoveryResult>("/api/admin/mcp-discover", input)
  ),
  importMcpTool: (input: {
    serverUrl: string;
    toolName: string;
    description: string;
    effect: "read" | "write";
    domain: "wealth" | "operations" | "sales" | "general";
    requiresApproval?: boolean;
    dualControl?: boolean;
    authHeaderName?: string;
    authEnvVar?: string;
  }) => request<Reviewable<{ connector: ExternalConnector; connectors: ExternalConnector[] }>>("/api/admin/mcp-import", input),
  proactiveAlerts: () => request<ProactiveView>("/api/proactive/alerts"),
  triggerProactiveEvent: (input: ProactiveTriggerInput) => request<{ alert: ProactiveAlert; view: ProactiveView }>("/api/proactive/trigger", input),
  dismissProactiveAlert: (id: string) => request<ProactiveView>("/api/proactive/" + id + "/dismiss", {}),
  knowledgeBase: () => request<KnowledgeBaseView>("/api/admin/knowledge-base"),
  saveKnowledgeDoc: (input: KnowledgeDocumentUpsertInput) => request<Reviewable<KnowledgeBaseView>>("/api/admin/knowledge-base", input),
  deleteKnowledgeDoc: (id: string) => request<Reviewable<KnowledgeBaseView>>("/api/admin/knowledge-base-delete", { id }),
  searchKnowledgeBase: (query: string) => request<KnowledgeSearchResult>("/api/admin/knowledge-search", { query }),
  scheduledJobs: () => request<ScheduledJobsView>("/api/admin/scheduled-jobs"),
  saveScheduledJob: (input: ScheduledJobUpsertInput) => request<ScheduledJobsView>("/api/admin/scheduled-jobs", input),
  runScheduledJob: (id: string) => request<{ execution: ScheduledJobExecution; view: ScheduledJobsView }>("/api/admin/scheduled-jobs-run", { id }),
  verticalPacks: () => request<VerticalPacksView>("/api/admin/vertical-packs"),
  generateVerticalPack: (prompt: string) => request<PublicationReview>("/api/admin/vertical-packs-generate", { prompt }),
  deleteVerticalPack: (id: string) => request<PublicationReview>("/api/admin/vertical-packs-delete", { id }),
  piiFirewall: () => request<PiiFirewallView>("/api/admin/pii-firewall"),
  savePiiFirewall: (patch: Partial<PiiFirewallConfig>) => request<PiiFirewallView>("/api/admin/pii-firewall", patch),
  testPiiFirewall: (prompt: string, contextSummary?: string) => request<{ trace: PiiRedactionTrace }>("/api/admin/pii-firewall-test", { prompt, ...(contextSummary ? { contextSummary } : {}) }),
  uxEvolution: () => request<UxEvolutionView>("/api/admin/ux-evolution"),
  scanUxEvolution: (includeSampleTraffic = false) => request<{ created: UxProposal[]; view: UxEvolutionView }>("/api/admin/ux-evolution-scan", { includeSampleTraffic }),
  approveUxProposal: (id: string) => request<Reviewable<{ proposal: UxProposal; view: UxEvolutionView }>>("/api/admin/ux-evolution-approve", { id }),
  dismissUxProposal: (id: string) => request<UxEvolutionView>("/api/admin/ux-evolution-dismiss", { id }),
  startWorkflow: (id: string, input: { personaId?: string; actorName?: string; initialInputs?: Record<string, string | number | boolean> } = {}) => (
    request<{ run: WorkflowRun; definition: WorkflowDefinition }>("/api/workflows/" + id + "/start", input)
  ),
  workflowRun: (runId: string) => request<{ run: WorkflowRun; definition?: WorkflowDefinition }>("/api/workflow-runs/" + runId),
  submitWorkflowInput: (runId: string, inputs: Record<string, string | number | boolean>) => (
    request<{ run: WorkflowRun; definition?: WorkflowDefinition }>("/api/workflow-runs/" + runId + "/input", { inputs })
  ),
  cancelWorkflowRun: (runId: string) => request<{ run: WorkflowRun; definition?: WorkflowDefinition }>("/api/workflow-runs/" + runId + "/cancel", {}),
  previewFunding: (conversationId: string, clientRequestId: string, source?: typeof pendingActionsContext) => request<TurnAccepted>(
    "/api/conversations/" + conversationId + "/preview-funding", { clientRequestId, source },
  ),
  newConversation: (personaId: string, scenarioId: string, domainId: Conversation["domainId"] = "wealth", folderId?: string) => request<ConversationView>(
    "/api/conversations",
    domainId === "wealth"
      ? { personaId, scenarioId, domainId, ...(folderId ? { folderId } : {}) }
      : { domainId, ...(folderId ? { folderId } : {}) },
  ),
  newAdminConversation: (personaId: string, scenarioId: string, domainId: Conversation["domainId"] = "wealth", folderId?: string) => request<ConversationView>(
    "/api/admin/conversations",
    domainId === "wealth"
      ? { personaId, scenarioId, domainId, ...(folderId ? { folderId } : {}) }
      : { domainId, ...(folderId ? { folderId } : {}) },
  ),
  turn: (id: string) => request<TurnView>("/api/turns/" + id),
  portfolioDisplayed: (id: string) => request("/api/turns/" + id + "/portfolio-displayed", {}),
  send: (id: string, message: string, clientRequestId: string) => (
    request<TurnAccepted>("/api/conversations/" + id + "/turns", { message, clientRequestId })
  ),
  cancel: (id: string) => request<TurnView>("/api/turns/" + id + "/cancel", {}),
  retry: (id: string, clientRequestId: string) => request<TurnAccepted>("/api/turns/" + id + "/retry", { clientRequestId }),
  followUp: (id: string, envelope: ActionMessage, clientRequestId: string) => (
    request<TurnAccepted>("/api/experiences/" + id + "/actions", { envelope, clientRequestId })
  ),
  event: (experienceId: string, type: "rendered" | "render_fallback" | "helpful" | "unhelpful") => (
    request("/api/events", {
      eventId: type === "rendered" || type === "render_fallback" ? experienceId + "_" + type : crypto.randomUUID(),
      experienceId, type,
    })
  ),
  debug: (id: string) => request<Trace>("/api/admin/inspector/" + id),
  payloads: (id: string) => request<TurnPayloads>("/api/admin/logs/" + id),
  treatmentRuns: (personaId: string, context: string, turn?: string) =>
    request<TreatmentRun[]>("/api/admin/treatment-runs?" + new URLSearchParams({ personaId, context, ...(turn && { turn }) })),
  pendingActionLogs: () => request<WorkspaceActionLog[]>("/api/admin/pending-action-logs"),
  pznWorkspace: () => request<PznStudioWorkspaceState>("/api/pzn/workspace"),
  pznSaveNamespace: (input: PznNamespaceInput) => request<{ status?: "pending_approval"; approval?: ApprovalRecord; namespace?: PznNamespace; workspace: PznStudioWorkspaceState }>("/api/pzn/namespaces", input),
  pznDeleteNamespace: (id: string) => request<{ status?: "pending_approval"; approval?: ApprovalRecord; workspace: PznStudioWorkspaceState }>("/api/pzn/namespaces/delete", { id }),
  pznSaveAttribute: (input: PznAttributeInput) => request<{ status?: "pending_approval"; approval?: ApprovalRecord; attribute?: PznAttribute; workspace: PznStudioWorkspaceState }>("/api/pzn/attributes", input),
  pznDeleteAttribute: (namespaceId: string, attributeId: string) => request<{ status?: "pending_approval"; approval?: ApprovalRecord; workspace: PznStudioWorkspaceState }>("/api/pzn/attributes/delete", { namespaceId, attributeId }),
  pznSaveContent: (input: PznTextContentInput) => request<{ content: PznTextContent; workspace: PznStudioWorkspaceState }>("/api/pzn/contents", input),
  pznDeleteContent: (contentId: string) => request<{ status?: "pending_approval"; approval?: ApprovalRecord; workspace: PznStudioWorkspaceState }>("/api/pzn/contents/delete", { contentId }),
  pznSaveRule: (input: PznRuleInput) => request<{ rule: PznRule; workspace: PznStudioWorkspaceState }>("/api/pzn/rules", input),
  pznDeleteRule: (ruleId: string) => request<{ status?: "pending_approval"; approval?: ApprovalRecord; workspace: PznStudioWorkspaceState }>("/api/pzn/rules/delete", { ruleId }),
  pznTestRule: (mid: string, rule: PznRuleInput, attributeOverrides?: Record<string, PznRuleValue>) => (
    request<{ mid: string; customerDisplayName: string; resolvedAttributes: Record<string, unknown>; evaluation: PznRuleEvalResult }>(
      "/api/pzn/rules/test",
      { mid, rule, ...(attributeOverrides ? { attributeOverrides } : {}) },
    )
  ),
  pznSaveContext: (input: PznContextInput) => request<{ context: PznContext; workspace: PznStudioWorkspaceState }>("/api/pzn/contexts", input),
  pznPublishContext: (contextId: string, notes?: string, publishedBy?: string) => (
    request<{ status?: "pending_approval"; approval?: ApprovalRecord; publication?: PznContextPublication; workspace: PznStudioWorkspaceState }>(
      "/api/pzn/contexts/publish",
      { contextId, ...(notes ? { notes } : {}), ...(publishedBy ? { publishedBy } : {}) },
    )
  ),
  pznUnpublishContext: (contextId: string) => request<{ status?: "pending_approval"; approval?: ApprovalRecord; context?: PznContext; workspace: PznStudioWorkspaceState }>("/api/pzn/contexts/unpublish", { contextId }),
  pznDeleteContext: (contextId: string) => request<{ status?: "pending_approval"; approval?: ApprovalRecord; workspace: PznStudioWorkspaceState }>("/api/pzn/contexts/delete", { contextId }),
  pznEvaluateTs: (input: PznTsEvaluateRequest) => request<PznTsEvaluationResult>("/api/pzn/ts/evaluate", input),
  pznCopilot: (input: PznCopilotRequest) => request<PznCopilotResponse>("/api/pzn/copilot", input),
  integrations: () => request<IntegrationTasksView>("/api/integrations"),
  integrationCopilot: (input: IntegrationCopilotRequest) => request<IntegrationCopilotResponse>("/api/integrations/copilot", input),
  runIntegrationTask: (input: { toolRef: string; input: Record<string, unknown>; requestedBy?: string; provenance?: Record<string, string> }) => (
    request<{ run: TaskRun; approval?: ApprovalRecord }>("/api/integrations/tasks/run", input)
  ),
  saveIntegration: (integration: Partial<Integration>) => request<Reviewable<{ integration: Integration; view: IntegrationTasksView }>>("/api/integrations/integrations", integration),
  importCurlIntegration: (input: { curl: string; sampleOutput?: string; integrationId?: string; taskId?: string }) => (
    request<import("../../packages/contracts/integration-task").CurlImportResult>("/api/integrations/import/curl", input)
  ),
  validateIntegrationDraft: (draft: TaskContractInput) => request<DraftCheck>("/api/integrations/contracts/validate", { draft }),
  saveIntegrationDraft: (draft: TaskContractInput) => request<{ contract: TaskContract; view: IntegrationTasksView }>("/api/integrations/contracts", draft),
  publishIntegrationTask: (ref: string) => request<{ status?: "pending_approval"; approval?: ApprovalRecord; contract?: TaskContract; breaking?: string[]; sfieldRegistered?: boolean; sfieldRoute?: "dedicated" | "dispatcher" | "unavailable"; registrationNote?: string; view: IntegrationTasksView }>("/api/integrations/contracts/publish", { ref }),
  pollIntegrationRun: (runId: string) => request<{ run: TaskRun; pollRun: TaskRun; terminal: boolean }>("/api/integrations/runs/poll", { runId }),
  resetIntegrationResilience: (integrationId: string) => request<{ view: IntegrationTasksView }>("/api/integrations/resilience/reset", { integrationId }),
  deleteIntegrationDraft: (ref: string) => request<{ deleted: true; ref: string; view: IntegrationTasksView }>("/api/integrations/contracts/delete", { ref }),
  deleteIntegration: (id: string) => request<{ deleted: true; id: string; view: IntegrationTasksView }>("/api/integrations/integrations/delete", { id }),
  systemConfig: () => request<{
    tenantId: string;
    totalEntities: number;
    totalRevisions: number;
    countsByKind: Record<string, number>;
    entities: import("../../packages/contracts/system-config").SystemConfigEntity[];
    schema: { tables: Array<{ name: string; primaryKey: string[]; columns: Array<{ name: string; type: string; note: string }> }>; mermaidEr: string };
  }>("/api/admin/system-config"),
  systemConfigRollback: (input: { domainId: string; kind: import("../../packages/contracts/system-config").SystemConfigKind; entityId: string; targetRevision: number }) =>
    request<{ entity: import("../../packages/contracts/system-config").SystemConfigEntity; revisions: import("../../packages/contracts/system-config").SystemConfigRevision[] }>("/api/admin/system-config-rollback", input),
  systemConfigExport: () => request<import("../../packages/contracts/system-config").SystemConfigBundle>("/api/admin/system-config-export"),
  systemConfigImport: (bundle: import("../../packages/contracts/system-config").SystemConfigBundle) =>
    request<{ importedCount: number; updatedKinds: string[]; entities: import("../../packages/contracts/system-config").SystemConfigEntity[] }>("/api/admin/system-config-import", bundle),
  systemCopilot: (message: string) =>
    request<import("../../packages/contracts/system-config").SystemCopilotResponse>("/api/admin/system-copilot", { message }),
  capabilityLineage: (domainId?: DomainPackId) =>
    request<import("../../packages/contracts/capability-lineage").CapabilityLineageResponse>(
      `/api/admin/capability-lineage${domainId ? `?domain=${encodeURIComponent(domainId)}` : ""}`,
    ),
  testApprovalResolver: (context: import("../../packages/contracts/capability-lineage").ApprovalResolverContext) =>
    request<import("../../packages/contracts/capability-lineage").ApprovalResolverResult>("/api/admin/approval-resolver-test", context),
  executeCapabilityUpdate: (input: import("../../packages/contracts/capability-lineage").GovernedUpdateRequest) =>
    request<
      | { status: "executed"; resolverTrace: import("../../packages/contracts/capability-lineage").ApprovalResolverResult; executionResult: { sfieldRunId: string; summary: string; responsePreview: string } }
      | { status: "pending_approval"; resolverTrace: import("../../packages/contracts/capability-lineage").ApprovalResolverResult; approval: import("../../packages/contracts/capability-lineage").CapabilityLineageResponse["pendingApprovals"][number] }
    >("/api/admin/capability-update", input),
  decideCapabilityApproval: (input: import("../../packages/contracts/capability-lineage").GovernedApprovalDecision) =>
    request<{ ok: true; approval: import("../../packages/contracts/capability-lineage").CapabilityLineageResponse["pendingApprovals"][number] }>("/api/admin/capability-approval-decide", input),
  escalateCapabilityApproval: (approvalId: string, reason?: string) =>
    request<{ ok: true; approval: import("../../packages/contracts/capability-lineage").CapabilityLineageResponse["pendingApprovals"][number]; escalation: import("../../packages/contracts/capability-lineage").EscalationEvent; deliveries: import("../../packages/contracts/capability-lineage").OutboundApprovalDelivery[] }>("/api/admin/capability-approval-escalate", { approvalId, ...(reason ? { reason } : {}) }),
  chatCapabilities: (domainId: DomainPackId) =>
    request<{ domainId: DomainPackId; approverResolverToolRef: string; entries: import("../../packages/contracts/capability-lineage").CapabilityLineageEntry[]; pendingApprovals: import("../../packages/contracts/capability-lineage").CapabilityLineageResponse["pendingApprovals"] }>(`/api/chat-capabilities?domain=${encodeURIComponent(domainId)}`),
  chatGovernedUpdate: (input: import("../../packages/contracts/capability-lineage").GovernedUpdateRequest) =>
    request<
      | { status: "executed"; resolverTrace: import("../../packages/contracts/capability-lineage").ApprovalResolverResult; executionResult: { sfieldRunId: string; summary: string; responsePreview: string } }
      | { status: "pending_approval"; resolverTrace: import("../../packages/contracts/capability-lineage").ApprovalResolverResult; approval: import("../../packages/contracts/capability-lineage").CapabilityLineageResponse["pendingApprovals"][number] }
    >("/api/chat-governed-update", input),
  identitySecurity: () => request<import("../../packages/contracts/identity-vault").IdentitySecurityView>("/api/admin/identity-security"),
  setIdentityMode: (mode: import("../../packages/contracts/identity-vault").AuthEnforcementMode) =>
    request<import("../../packages/contracts/identity-vault").IdentitySecurityView>("/api/admin/identity-mode", { mode }),
  saveIdentityProvider: (config: import("../../packages/contracts/identity-vault").WorkforceIdpConfig | import("../../packages/contracts/identity-vault").CustomerIdpConfig) =>
    request<import("../../packages/contracts/identity-vault").IdentitySecurityView>("/api/admin/identity-provider", config),
  saveRbacPolicy: (policy: import("../../packages/contracts/identity-vault").RbacPolicy) =>
    request<import("../../packages/contracts/identity-vault").IdentitySecurityView>("/api/admin/rbac-policy", policy),
  simulateIdentity: (input: import("../../packages/contracts/identity-vault").IdentitySimulateInput) =>
    request<{
      token: string;
      principal: import("../../packages/contracts/identity-vault").AuthenticatedPrincipal;
      authMode: import("../../packages/contracts/identity-vault").AuthEnforcementMode;
      evaluations: import("../../packages/contracts/identity-vault").PermissionEvaluation[];
    }>("/api/admin/identity-simulate", input),
  upsertVaultSecret: (input: import("../../packages/contracts/identity-vault").SecretUpsertInput) =>
    request<{ secret: import("../../packages/contracts/identity-vault").SecretMetadata; view: import("../../packages/contracts/identity-vault").IdentitySecurityView }>("/api/admin/vault-secrets", input),
  deleteVaultSecret: (secretKey: string) =>
    request<{ deleted: boolean; view: import("../../packages/contracts/identity-vault").IdentitySecurityView }>("/api/admin/vault-secrets-delete", { secretKey }),
  handoffs: () => request<import("../../packages/contracts/handoff").HandoffInboxView>("/api/admin/handoffs"),
  activeHandoff: (personaId: string) => request<{ ticket: import("../../packages/contracts/handoff").HandoffTicket | null }>(`/api/handoffs/active?personaId=${encodeURIComponent(personaId)}`),
  createHandoff: (input: import("../../packages/contracts/handoff").CreateHandoffInput) => request<{ ticket: import("../../packages/contracts/handoff").HandoffTicket }>("/api/handoffs", input),
  handoffStatus: (handoffId: string) => request<{ ticket: import("../../packages/contracts/handoff").HandoffTicket }>(`/api/handoffs/${handoffId}`),
  handoffCustomerReply: (handoffId: string, text: string, role?: "customer" | "agent", author?: string) => request<{ ticket: import("../../packages/contracts/handoff").HandoffTicket }>(`/api/handoffs/${handoffId}/reply`, { text, ...(role ? { role } : {}), ...(author ? { author } : {}) }),
  closeHandoff: (handoffId: string) => request<{ ticket: import("../../packages/contracts/handoff").HandoffTicket }>(`/api/handoffs/${handoffId}/close`, {}),
  shareHandoffCard: (handoffId: string, input: { turnId?: string; prompt: string; sharedBy: "advisor" | "customer"; sharedByName: string; experience: Record<string, unknown> }) => request<{ ticket: import("../../packages/contracts/handoff").HandoffTicket }>(`/api/handoffs/${handoffId}/share-card`, input),
  updateHandoffCoBrowse: (handoffId: string, input: { updatedBy?: "advisor" | "customer"; active?: boolean; title?: string; sliders?: Partial<import("../../packages/contracts/handoff").CoBrowseSliders> }) => request<{ ticket: import("../../packages/contracts/handoff").HandoffTicket }>(`/api/handoffs/${handoffId}/cobrowse`, input),
  pushAdvisorProposal: (input: { handoffId: string; title: string; summary: string; actionLabel?: string; updates: Record<string, string> }) => request<{ ticket: import("../../packages/contracts/handoff").HandoffTicket; view: import("../../packages/contracts/handoff").HandoffInboxView }>("/api/admin/handoffs/propose", input),
  decideAdvisorProposal: (handoffId: string, decision: "accepted" | "declined") => request<{ ticket: import("../../packages/contracts/handoff").HandoffTicket; auditId?: string }>(`/api/handoffs/${handoffId}/proposal`, { decision }),
  commitParallelScenario: (input: import("../../packages/contracts/nextgen-chat").ScenarioPlanInput) => request<{ committed: boolean; summary: string; approvalId: string; auditId: string; payloadDigest: string }>("/api/chat/commit-scenario", input),
  listWatchcards: (personaId?: string) => request<{ watchcards: import("../../packages/contracts/nextgen-chat").Watchcard[] }>(`/api/watchcards${personaId ? `?personaId=${encodeURIComponent(personaId)}` : ""}`),
  createWatchcard: (input: import("../../packages/contracts/nextgen-chat").CreateWatchcardInput) => request<{ watchcard: import("../../packages/contracts/nextgen-chat").Watchcard; watchcards: import("../../packages/contracts/nextgen-chat").Watchcard[] }>("/api/watchcards", input),
  simulateWatchcard: (id: string) => request<{ watchcard: import("../../packages/contracts/nextgen-chat").Watchcard; watchcards: import("../../packages/contracts/nextgen-chat").Watchcard[] }>(`/api/watchcards/${id}/simulate`, {}),
  executeWatchcard: (id: string) => request<{ watchcard: import("../../packages/contracts/nextgen-chat").Watchcard; auditId: string; watchcards: import("../../packages/contracts/nextgen-chat").Watchcard[] }>(`/api/watchcards/${id}/execute`, {}),
  dismissWatchcard: (id: string) => request<{ watchcard: import("../../packages/contracts/nextgen-chat").Watchcard; watchcards: import("../../packages/contracts/nextgen-chat").Watchcard[] }>(`/api/watchcards/${id}/dismiss`, {}),
  agentDelegationView: (personaId?: string) => request<import("../../packages/contracts/nextgen-chat").AgentDelegationView>(`/api/agent-delegation${personaId ? `?personaId=${encodeURIComponent(personaId)}` : ""}`),
  mintDelegationPass: (input: import("../../packages/contracts/nextgen-chat").CreateDelegationPassInput) => request<{ pass: import("../../packages/contracts/nextgen-chat").AgentDelegationPass; view: import("../../packages/contracts/nextgen-chat").AgentDelegationView }>("/api/agent-delegation/pass", input),
  revokeDelegationPass: (passId: string) => request<{ pass: import("../../packages/contracts/nextgen-chat").AgentDelegationPass; view: import("../../packages/contracts/nextgen-chat").AgentDelegationView }>("/api/agent-delegation/revoke", { passId }),
  runAgentNegotiation: (input: import("../../packages/contracts/nextgen-chat").RunNegotiationInput) => request<{ session: import("../../packages/contracts/nextgen-chat").NegotiationSession; view: import("../../packages/contracts/nextgen-chat").AgentDelegationView }>("/api/agent-delegation/negotiate", input),
  approveAgentNegotiation: (sessionId: string) => request<{ session: import("../../packages/contracts/nextgen-chat").NegotiationSession; view: import("../../packages/contracts/nextgen-chat").AgentDelegationView }>("/api/agent-delegation/approve", { sessionId }),
  claimHandoff: (handoffId: string) => request<{ ticket: import("../../packages/contracts/handoff").HandoffTicket; view: import("../../packages/contracts/handoff").HandoffInboxView }>("/api/admin/handoffs/claim", { handoffId }),
  replyHandoff: (handoffId: string, text: string) => request<{ ticket: import("../../packages/contracts/handoff").HandoffTicket; view: import("../../packages/contracts/handoff").HandoffInboxView }>("/api/admin/handoffs/reply", { handoffId, text }),
  resolveHandoff: (handoffId: string, resolutionNote?: string) => request<{ ticket: import("../../packages/contracts/handoff").HandoffTicket; view: import("../../packages/contracts/handoff").HandoffInboxView }>("/api/admin/handoffs/resolve", { handoffId, ...(resolutionNote ? { resolutionNote } : {}) }),
  memoryList: () => request<{ items: Array<{ id: string; kind: "preference" | "fact" | "summary"; content: string; createdAt: string; structured?: { key: string; value: unknown } }> }>("/api/memory"),
  memorySave: (input: { kind: "preference" | "fact"; content: string; key?: string }) => request<{ item: { id: string; kind: "preference" | "fact" | "summary"; content: string; createdAt: string }; items: Array<{ id: string; kind: "preference" | "fact" | "summary"; content: string; createdAt: string; structured?: { key: string; value: unknown } }> }>("/api/memory", input),
  memoryForget: (id: string) => request<{ receipt: { count: number }; items: Array<{ id: string; kind: "preference" | "fact" | "summary"; content: string; createdAt: string; structured?: { key: string; value: unknown } }> }>("/api/memory/forget", { id }),
  publicKnowledgeSearch: (query: string) => request<import("../../packages/contracts/knowledge-base").KnowledgeSearchResult>("/api/knowledge-search", { query }),
  gatewayConfig: () => request<import("./gateway-admin").GatewayView>("/api/admin/gateway"),
  testGateway: (config: unknown) => request<import("./gateway-admin").GatewayTest>("/api/admin/gateway/test", { config }),
  activateGateway: (config: unknown) => request<Reviewable<{ activated: boolean; restarting: boolean; view: import("./gateway-admin").GatewayView }>>("/api/admin/gateway/activate", { config }),
  resetGateway: () => request<Reviewable<{ reset: boolean; restarting: boolean; view: import("./gateway-admin").GatewayView }>>("/api/admin/gateway/reset", {}),
  discoverIntegrationMcp: (integrationId: string) => request<{ integrationId: string; candidates: McpImportCandidate[] }>("/api/integrations/mcp/discover", { integrationId }),
  migrateLegacyConnectors: (connectorId?: string) => request<PublicationReview>("/api/integrations/migrate-connectors", connectorId ? { connectorId } : {}),
  telemetry: () => request<import("../../packages/contracts/telemetry").TelemetryView>("/api/admin/telemetry"),
  exportOtlpTelemetry: () => request<Record<string, unknown>>("/api/admin/telemetry/export"),
  resetTelemetry: () => request<import("../../packages/contracts/telemetry").TelemetryView>("/api/admin/telemetry/reset", {}),
  toolOnboardingView: () =>
    request<import("../../packages/contracts/tool-onboarding").ToolOnboardingView>("/api/admin/tool-onboarding"),
  toolOnboardingParse: (input: import("../../packages/contracts/tool-onboarding").ParseConnectorSourceInput) =>
    request<{ draft: import("../../packages/contracts/tool-onboarding").OnboardConnectorInput }>("/api/admin/tool-onboarding-parse", input),
  toolOnboardingTest: (input: import("../../packages/contracts/tool-onboarding").TestConnectorInput) =>
    request<{
      result: import("../../packages/contracts/tool-onboarding").TestConnectorResult;
      view: import("../../packages/contracts/tool-onboarding").ToolOnboardingView;
    }>("/api/admin/tool-onboarding-test", input),
  toolOnboardingOnboard: (input: import("../../packages/contracts/tool-onboarding").OnboardConnectorInput) =>
    request<{
      connector: import("../../packages/contracts/tool-onboarding").OnboardedConnectorRecord;
      view: import("../../packages/contracts/tool-onboarding").ToolOnboardingView;
    }>("/api/admin/tool-onboarding-onboard", input),
  toolOnboardingDelete: (connectorId: string, domainId: DomainPackId) =>
    request<{ deleted: boolean; view: import("../../packages/contracts/tool-onboarding").ToolOnboardingView }>(
      "/api/admin/tool-onboarding-delete",
      { connectorId, domainId },
    ),
  toolOnboardingResetCircuit: (connectorId: string) =>
    request<{ ok: boolean; connectorId: string; circuitState: "closed"; view: import("../../packages/contracts/tool-onboarding").ToolOnboardingView }>(
      "/api/admin/tool-onboarding-reset-circuit",
      { connectorId },
    ),
  agentsCatalog: (opts?: { audience?: "customer" | "advisor" | "operator"; domain?: DomainPackId }) => {
    const params = new URLSearchParams();
    if (opts?.audience) params.set("audience", opts.audience);
    if (opts?.domain) params.set("domain", opts.domain);
    const qs = params.size ? `?${params}` : "";
    return request<{ agents: import("../../packages/contracts/custom-agents").PublicAgentCatalogItem[] }>(`/api/agents${qs}`);
  },
  adminAgentsView: () =>
    request<import("../../packages/contracts/custom-agents").AgentStudioView>("/api/admin/agents"),
  adminAgentSave: (input: import("../../packages/contracts/custom-agents").SaveAgentInput) =>
    request<{
      agent: import("../../packages/contracts/custom-agents").CustomAgentProfile;
      view: import("../../packages/contracts/custom-agents").AgentStudioView;
    }>("/api/admin/agents-save", input),
  adminAgentDelete: (idOrHandle: string) =>
    request<{ deleted: boolean; view: import("../../packages/contracts/custom-agents").AgentStudioView }>(
      "/api/admin/agents-delete",
      { idOrHandle },
    ),
  adminAgentTest: (input: import("../../packages/contracts/custom-agents").TestAgentInput) =>
    request<import("../../packages/contracts/custom-agents").TestAgentResult>("/api/admin/agents-test", input),
  goldenEvals: () =>
    request<import("../server/golden-eval-store").GoldenEvalView>("/api/admin/golden-evals"),
  saveGoldenEval: (input: Partial<import("../server/golden-eval-store").GoldenEvalInput> & { name: string }) =>
    request<{ evalCase: import("../server/golden-eval-store").GoldenEvalCase; cases: import("../server/golden-eval-store").GoldenEvalCase[] }>("/api/admin/golden-evals", input),
  deleteGoldenEval: (id: string) =>
    request<{ cases: import("../server/golden-eval-store").GoldenEvalCase[]; view: import("../server/golden-eval-store").GoldenEvalView }>("/api/admin/golden-evals-delete", { id }),
  runGoldenEvals: (caseId?: string) =>
    request<{ report: import("../server/golden-eval-store").GoldenEvalRunReport; view: import("../server/golden-eval-store").GoldenEvalView }>("/api/admin/golden-evals-run", caseId ? { caseId } : {}),
  agentTriggers: () =>
    request<import("../server/agent-trigger-store").AgentTriggersView>("/api/admin/agent-triggers"),
  saveAgentTrigger: (input: Partial<import("../server/agent-trigger-store").AgentTriggerInput> & { name: string; kind: "schedule" | "webhook"; agentHandle: string; promptTemplate: string }) =>
    request<{ trigger: import("../server/agent-trigger-store").AgentTriggerRecord; view: import("../server/agent-trigger-store").AgentTriggersView }>("/api/admin/agent-triggers", input),
  deleteAgentTrigger: (id: string) =>
    request<{ view: import("../server/agent-trigger-store").AgentTriggersView }>("/api/admin/agent-triggers-delete", { id }),
  runAgentTrigger: (id: string, payload?: { personaId?: string; summary?: string; payload?: Record<string, unknown> }) =>
    request<{ run: import("../server/agent-trigger-store").AgentTriggerRunRecord; view: import("../server/agent-trigger-store").AgentTriggersView }>("/api/admin/agent-triggers-run", { id, ...payload }),
  tsToolPack: () =>
    request<{
      providerId: string;
      providerLabel: string;
      activeTopicCount: number;
      config: {
        topicProviderEnabled: boolean;
        recommendationProviderEnabled: boolean;
        outcomeProviderEnabled: boolean;
        propensityEnabled: boolean;
        contentResolutionMode: import("../../packages/contracts/tool-setup").TsContentResolutionMode;
        suppressOnEvents: Array<import("../../packages/contracts/tool-setup").TsSuppressEvent>;
        remoteEndpoint: string;
        sessionBootstrapMode: import("../../packages/contracts/tool-setup").TsSessionBootstrapMode;
        customerFilteredCatalog: boolean;
        enforceAllowedTools: boolean;
        outputClaimVerification: import("../../packages/contracts/tool-setup").TsOutputClaimVerificationMode;
        recordImpressions: boolean;
      };
      topics: Array<{ contextId: string; displayName: string; description?: string }>;
      tools: Array<{
        stage: number;
        role: string;
        key: string;
        toolRef: string;
        label: string;
        description: string;
        effect: "read" | "write";
        optional: boolean;
        enabled: boolean;
      }>;
      optionalTools: Array<{
        stage: number;
        role: string;
        key: string;
        toolRef: string;
        label: string;
        description: string;
        effect: "read" | "write";
        optional: boolean;
        enabled: boolean;
      }>;
      recentOutcomes: Array<import("../../packages/contracts/recommendation-provider").TreatmentOutcomeResult>;
    }>("/api/admin/ts-pack"),
  saveTsPackConfig: (patch: {
    topicProviderEnabled?: boolean;
    recommendationProviderEnabled?: boolean;
    outcomeProviderEnabled?: boolean;
    propensityEnabled?: boolean;
    contentResolutionMode?: import("../../packages/contracts/tool-setup").TsContentResolutionMode;
    suppressOnEvents?: Array<import("../../packages/contracts/tool-setup").TsSuppressEvent>;
    remoteEndpoint?: string;
    sessionBootstrapMode?: import("../../packages/contracts/tool-setup").TsSessionBootstrapMode;
    customerFilteredCatalog?: boolean;
    enforceAllowedTools?: boolean;
    outputClaimVerification?: import("../../packages/contracts/tool-setup").TsOutputClaimVerificationMode;
    recordImpressions?: boolean;
  }) =>
    request<{
      providerId: string;
      providerLabel: string;
      activeTopicCount: number;
      config: {
        topicProviderEnabled: boolean;
        recommendationProviderEnabled: boolean;
        outcomeProviderEnabled: boolean;
        propensityEnabled: boolean;
        contentResolutionMode: import("../../packages/contracts/tool-setup").TsContentResolutionMode;
        suppressOnEvents: Array<import("../../packages/contracts/tool-setup").TsSuppressEvent>;
        remoteEndpoint: string;
        sessionBootstrapMode: import("../../packages/contracts/tool-setup").TsSessionBootstrapMode;
        customerFilteredCatalog: boolean;
        enforceAllowedTools: boolean;
        outputClaimVerification: import("../../packages/contracts/tool-setup").TsOutputClaimVerificationMode;
        recordImpressions: boolean;
      };
      topics: Array<{ contextId: string; displayName: string; description?: string }>;
      tools: Array<{
        stage: number;
        role: string;
        key: string;
        toolRef: string;
        label: string;
        description: string;
        effect: "read" | "write";
        optional: boolean;
        enabled: boolean;
      }>;
      optionalTools: Array<{
        stage: number;
        role: string;
        key: string;
        toolRef: string;
        label: string;
        description: string;
        effect: "read" | "write";
        optional: boolean;
        enabled: boolean;
      }>;
      recentOutcomes: Array<import("../../packages/contracts/recommendation-provider").TreatmentOutcomeResult>;
    }>("/api/admin/ts-pack-config", patch),
  recordTsOutcome: (event: import("../../packages/contracts/recommendation-provider").TreatmentOutcomeEvent) =>
    request<{
      outcome: import("../../packages/contracts/recommendation-provider").TreatmentOutcomeResult & { sfieldRunId: string; toolRef: string };
      pack: Awaited<ReturnType<typeof api.tsToolPack>>;
    }>("/api/admin/ts-outcome", event),
  workflowGrammar: () =>
    request<{
      grammarVersion: string;
      schema: Record<string, unknown>;
    }>("/api/admin/workflow-grammar"),
  senergySummary: (tenant?: string) =>
    request<import("../../packages/senergy").SenergySummary>(
      tenant ? `/api/admin/senergy?tenant=${encodeURIComponent(tenant)}` : "/api/admin/senergy",
    ),
  saveSenergyConfig: (patch: { enforcementMode: import("../../packages/senergy").SenergyEnforcementMode }) =>
    request<import("../../packages/senergy").SenergySummary>("/api/admin/senergy-config", patch),
  saveSenergyPolicy: (policy: import("../../packages/senergy").SenergyBudgetPolicy) =>
    request<import("../../packages/senergy").SenergySummary>("/api/admin/senergy-policy", policy),
  deleteSenergyPolicy: (id: string) =>
    request<import("../../packages/senergy").SenergySummary>("/api/admin/senergy-policy-delete", { id }),
  simulateSenergyUsage: (input: {
    tenantId: string;
    userId: string;
    mid?: string;
    model?: string;
    stage?: import("../../packages/senergy").SenergyStage;
    inputTokens: number;
    outputTokens: number;
  }) =>
    request<{
      check: import("../../packages/senergy").SenergyQuotaCheckResult;
      event: import("../../packages/senergy").SenergyUsageEvent;
      summary: import("../../packages/senergy").SenergySummary;
    }>("/api/admin/senergy-simulate", input),
  resetSenergyUsage: (subjectId?: string) =>
    request<{ cleared: number; summary: import("../../packages/senergy").SenergySummary }>(
      "/api/admin/senergy-reset",
      subjectId ? { subjectId } : {},
    ),
  sevolveState: () =>
    request<{
      state: import("../../packages/sevolve").SevolveStateView;
      snapshot: import("../../packages/sevolve").SevolveTelemetrySnapshot;
    }>("/api/admin/sevolve"),
  saveSevolveConfig: (patch: {
    mode?: import("../../packages/sevolve").SevolveMode;
    intervalSeconds?: number;
    minGoldenPassRatePct?: number;
  }) =>
    request<{
      state: import("../../packages/sevolve").SevolveStateView;
      snapshot: import("../../packages/sevolve").SevolveTelemetrySnapshot;
    }>("/api/admin/sevolve-config", patch),
  runSevolveCycle: () =>
    request<{
      cycle: import("../../packages/sevolve").SevolveCycleRun;
      generated: import("../../packages/sevolve").SevolveProposal[];
      state: import("../../packages/sevolve").SevolveStateView;
      snapshot: import("../../packages/sevolve").SevolveTelemetrySnapshot;
    }>("/api/admin/sevolve-cycle", {}),
  decideSevolveProposal: (id: string, action: "apply" | "reject" | "rollback") =>
    request<{
      proposal: import("../../packages/sevolve").SevolveProposal;
      state: import("../../packages/sevolve").SevolveStateView;
      snapshot: import("../../packages/sevolve").SevolveTelemetrySnapshot;
    }>("/api/admin/sevolve-action", { id, action }),
  workflowCopilot: (input: {
    message: string;
    currentWorkflow?: WorkflowDefinitionUpsertInput;
    modeHint?: "auto" | "data_pipeline" | "interactive";
  }) =>
    request<import("../server/workflow-copilot").WorkflowCopilotResponse>("/api/admin/workflow-copilot", input),
  workflowSources: () =>
    request<{
      sources: Array<{ ref: string; description: string; outputKeys: string[] }>;
      exposedWorkflowTools: Array<{ ref: string; id: string; version: string; description?: string; outputs: Record<string, unknown> }>;
      view: WorkflowsAdminView;
    }>("/api/admin/workflow-sources"),
  saveWorkflowPipeline: (input: WorkflowDefinitionUpsertInput) =>
    request<{
      view: WorkflowsAdminView;
      exposedWorkflowTools: Array<{ ref: string; id: string; version: string; description?: string; outputs: Record<string, unknown> }>;
    }>("/api/admin/workflow-pipeline-save", input),
  runWorkflowPipeline: (input: { workflowId: string; domainId?: DomainPackId; personaId?: string; inputs?: Record<string, string | number | boolean> }) =>
    request<{
      run: WorkflowRun;
      output: Record<string, unknown>;
      toolRef: string;
      outputSchema: Record<string, unknown>;
      durationMs: number;
      view: WorkflowsAdminView;
    }>("/api/admin/workflow-pipeline-run", input),
  uccCatalog: () =>
    request<ReturnType<import("../server/ucc-runtime").UccRuntime["catalogView"]>>("/api/ucc/catalog"),
  uccApplications: () =>
    request<ReturnType<import("../server/ucc-runtime").UccRuntime["applicationsView"]>>("/api/ucc/applications"),
  uccInvokeEntrypoint: (packId: string, entrypointId: string, inputs: Record<string, unknown>) =>
    request<Awaited<ReturnType<import("../server/ucc-runtime").UccRuntime["invokeEntrypoint"]>>>(
      `/api/ucc/applications/${encodeURIComponent(packId)}/entrypoints/${encodeURIComponent(entrypointId)}`,
      { inputs },
    ),
  uccResumeRun: (runId: string, decision: { approved: boolean; payloadDigest?: string; reason?: string }) =>
    request<import("../server/ucc-runtime").UccRunSummary>(
      `/api/ucc/runs/${encodeURIComponent(runId)}/resume`,
      decision,
    ),
  uccPlanIntent: (intent: string, opts?: { maxEffect?: "read" | "write" | "destructive"; domainHint?: string }) =>
    request<import("../../packages/composition").IntentPlanResult>("/api/ucc/plan", { intent, ...opts }),
  uccMyelination: () =>
    request<ReturnType<import("../server/ucc-runtime").UccRuntime["myelinationView"]>>("/api/ucc/myelination"),
  uccCompliance: () =>
    request<ReturnType<import("../server/ucc-runtime").UccRuntime["complianceReport"]>>("/api/ucc/compliance"),
  uccLowerWorkflow: (workflowId: string, compile = true) =>
    request<Record<string, unknown>>("/api/ucc/workflows/lower", { workflowId, compile }),
  sevolveMesh: () =>
    request<ReturnType<import("../server/sevolve-mesh-bridge").SevolveMeshService["view"]>>("/api/admin/sevolve/mesh"),
  sevolveMeshRegisterNode: (manifest: import("../../packages/sevolve").NeuralNodeManifestInput) =>
    request<ReturnType<import("../server/sevolve-mesh-bridge").SevolveMeshService["registerNode"]>>(
      "/api/admin/sevolve/mesh/nodes",
      manifest,
    ),
  sevolveMeshInjectSignal: (input: import("../server/sevolve-mesh-bridge").InjectMeshSignalInput) =>
    request<ReturnType<import("../server/sevolve-mesh-bridge").SevolveMeshService["injectSignal"]>>(
      "/api/admin/sevolve/mesh/signal",
      input,
    ),
  sevolveMeshDecidePathway: (pathwayId: string, action: "approve" | "reject" | "demyelinate", reason?: string) =>
    request<ReturnType<import("../server/sevolve-mesh-bridge").SevolveMeshService["decidePathway"]>>(
      `/api/admin/sevolve/mesh/myelinate/${encodeURIComponent(pathwayId)}`,
      { action, reason },
    ),
  sevolveMeshTriggerDrift: (nodeId: string, driftedFields: string[]) =>
    request<ReturnType<import("../server/sevolve-mesh-bridge").SevolveMeshService["triggerSchemaDrift"]>>(
      "/api/admin/sevolve/mesh/drift",
      { nodeId, driftedFields },
    ),
  sevolveMeshReset: () =>
    request<ReturnType<import("../server/sevolve-mesh-bridge").SevolveMeshService["view"]>>(
      "/api/admin/sevolve/mesh/reset",
      {},
    ),
};
