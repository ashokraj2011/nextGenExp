import { interactiveToolInputs, validateInteractiveExperience } from "../interactive-experiences";
/**
 * Admin Studio & Control Plane HTTP routes: UI layouts, widgets, Customer 360 admin,
 * Experience Registry, Capabilities, Routing Flows, Tool Setup, Omnichannel, Evals,
 * Compliance Packet, MCP Server/Discovery, Knowledge Base, Scheduled Jobs, Vertical Packs,
 * PII Firewall, and UX Evolution.
 * Extracted from `apps/server/http.ts` for clean separation of concerns.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import demo from "../../../fixtures/host.json";
import { capabilityIdSchema, capabilityRef, customerEventSchema, versionSchema } from "../../../packages/contracts/agentic";
import { capabilityTools } from "../../../packages/capabilities";
import { customer360ProfileInputSchema, type Customer360AdminRecord } from "../../../packages/contracts/customer-360";
import {
  approvalResolverContextSchema,
  approvalResolverRuleInputSchema,
  domainPackIdSchema,
  governedApprovalDecisionSchema,
  governedUpdateRequestSchema,
} from "../../../packages/contracts/capability-lineage";
import type { DomainPackId } from "../../../packages/contracts/domain-packs";
import type { ApprovalDispatcher } from "../approval-dispatcher";
import {
  authEnforcementModeSchema,
  customerIdpConfigSchema,
  identitySimulateInputSchema,
  rbacPolicySchema,
  secretUpsertInputSchema,
  workforceIdpConfigSchema,
} from "../../../packages/contracts/identity-vault";
import type { IdentityRbacService } from "../identity-rbac";
import type { SecretVault } from "../secret-vault";
import { parseConnectorSource, type ToolOnboardingService } from "../tool-onboarding";
import type { CustomAgentService } from "../custom-agents";
import { saveAgentInputSchema, testAgentInputSchema } from "../../../packages/contracts/custom-agents";
import {
  onboardConnectorInputSchema,
  parseConnectorSourceInputSchema,
  testConnectorInputSchema,
} from "../../../packages/contracts/tool-onboarding";
import {
  buildCapabilityLineageView,
  decideGovernedApproval,
  enrichApprovalRecord,
  executeGovernedUpdate,
  resolveApproverViaTool,
} from "../capability-lineage";
import {
  managedContentInputSchema,
  managedIntentInputSchema,
  managedNbaRuleInputSchema,
  type ExperienceRegistryScopes,
  type ExperienceRegistryView,
  type RecordWorkspaceRegistry,
} from "../../../packages/contracts/experience-registry";
import { knowledgeDocumentUpsertSchema } from "../../../packages/contracts/knowledge-base";
import { mcpDiscoverRequestSchema, mcpImportRequestSchema } from "../../../packages/contracts/mcp-discovery";
import { omnichannelConfigSchema } from "../../../packages/contracts/omnichannel";
import { piiFirewallConfigSchema } from "../../../packages/contracts/pii-firewall";
import { flowOverridesSchema, flowScopeSchema, type FlowScope } from "../../../packages/contracts/routing-flows";
import { scheduledJobUpsertSchema } from "../../../packages/contracts/scheduled-jobs";
import { mockCcreRuleSchema, toolSetupSchema, treatmentPreviewSchema } from "../../../packages/contracts/tool-setup";
import { layoutTargetDomain, recordIntentOption, uiDesignSchema, uiLayoutChangeSchema } from "../../../packages/contracts/ui-layout";
import { widgetGenerateRequestSchema, widgetLibraryChangeSchema } from "../../../packages/contracts/widget";
import type { CustomerProfileStore } from "../../../packages/customer-profiles";
import { compileDynamicCanvas, makeId } from "../../../packages/experience/compile";
import type { GoalProgressProvider } from "../../../packages/goal-progress";
import type { PortfolioSnapshotProvider } from "../../../packages/portfolio-snapshot";
import type { RecommendationProviderRegistry } from "../../../packages/recommendations";
import type { ApprovalStore } from "../approval-store";
import type { CapabilityRegistry } from "../capability-registry";
import type { ConnectorStore } from "../connector-store";
import type { Customer360Service } from "../customer-360";
import { generateWidgetFromMultimodal } from "../dynamic-ui-generator";
import type { EvalRunnerStore } from "../eval-runner";
import { simulateCustomerEvent } from "../event-simulator";
import type { GatewaySettings } from "../gateway";
import type { CustomerGoalStore } from "../goal-store";
import {
  systemConfigBundleSchema,
  systemConfigKindSchema,
  systemCopilotRequestSchema,
  systemRollbackRequestSchema,
} from "../../../packages/contracts/system-config";
import type { IntegrationTaskService, IntegrationTaskStore } from "../integration-tasks";
import type { SystemConfigStore } from "../system-config-store";
import { handleSystemCopilotMessageAsync, reloadAllControlPlaneStores } from "../system-copilot";
import type { KnowledgeBaseStore } from "../knowledge-base";
import { discoverMcpServer, mcpToolConnector } from "../mcp-discovery";
import { mcpExposureConfigSchema, STANDALONE_SFIELD_MCP_TOOLS, type McpExposureStore } from "../mcp-exposure-store";
import type { OmnichannelStore } from "../omnichannel-store";
import type { OpsIncidentStore } from "../ops-store";
import { scrubWithPiiFirewall, type PiiFirewallStore } from "../pii-firewall";
import type { PublicationReviews } from "../publication-reviews";
import { registryContentDeleteSchema, registryIntentDeleteSchema, registryNbaDeleteSchema, registryNbaOrderSchema } from "../studio-publications";
import type { Runtime } from "../runtime";
import type { SalesDealStore } from "../sales-store";
import type { ScheduledJobStore } from "../scheduled-jobs";
import type { ExperienceService } from "../service";
import { ApiError, type Store } from "../store";
import { serverTenantId } from "../tenant";
import { addCcreRule, previewTreatmentSelector, toolSetupTag, toolSetupView, validateToolSetup } from "../tool-setup";
import type { TradeStore } from "../trade-store";
import { generateBoundUiLayoutWithLlm } from "../ui-layout-generator";
import { figmaMcpProbeSchema, importDesignToSphoton, probeFigmaMcpServer, sphotonDesignImportSchema } from "../figma-mcp-import";
import { goldenEvalInputSchema, goldenEvalRunRequestSchema, type GoldenEvalStore } from "../golden-eval-store";
import { agentTriggerInputSchema, triggerWebhookBodySchema, type AgentTriggerStore } from "../agent-trigger-store";
import { senergyBudgetPolicySchema, senergyEnforcementModeSchema, senergyStageSchema, type SenergyEngine } from "../../../packages/senergy";
import { sevolveModeSchema, type SevolveEngine } from "../../../packages/sevolve";
import { collectSevolveSnapshot, createSevolveExecutor } from "../sevolve-bridge";
import { workflowDefinitionUpsertSchema } from "../../../packages/contracts/workflow-definition";
import { SFIELD_WORKFLOW_GRAMMAR_VERSION, sfieldWorkflowJsonSchema } from "../../../packages/contracts/workflow-grammar";
import { treatmentOutcomeEventSchema } from "../../../packages/contracts/recommendation-provider";
import { defaultTsPackConfig, sfieldTools, toolVersion, tsContentResolutionModeSchema, tsOutputClaimVerificationModeSchema, tsSessionBootstrapModeSchema, tsSuppressEventSchema } from "../../../packages/contracts/tool-setup";
import { adapterFromRecommendationProvider, listTsOutcomes } from "../../../packages/ts-adapter";
import { runWorkflowCopilot, workflowCopilotRequestSchema } from "../workflow-copilot";
import type { SelfServicePznStore } from "../self-service-pzn-store";
import type { ProactiveEventStore } from "../proactive-engine";
import { previewUiLayout, recordViewOptions, uiTargetOptions, validateUiDesign } from "../ui-layouts";
import {
  customDomainRelationDeleteSchema,
  customDomainRelationInputSchema,
  customVirtualModelDeleteSchema,
  customVirtualModelInputSchema,
  customVirtualModelStatusSchema,
  customVirtualModelTestSchema,
  domainFieldExposureSchema,
  type SphotonCatalogService,
} from "../sphoton-catalog";
import type { UxEvolutionStore } from "../ux-evolution";
import type { VerticalPackStore } from "../vertical-factory";
import type { WidgetLibraryStore } from "../widget-library";
import type { WorkflowEngine } from "../workflow-engine";
import type { WriteAuditStore } from "../write-audit";

const idPattern = /^[A-Za-z0-9._-]{1,80}$/;

const registryChangeSchemas = {
  "registry-intent": managedIntentInputSchema,
  "registry-intent-delete": registryIntentDeleteSchema,
  "registry-content": managedContentInputSchema,
  "registry-content-delete": registryContentDeleteSchema,
  "registry-nba": managedNbaRuleInputSchema,
  "registry-nba-reorder": registryNbaOrderSchema,
  "registry-nba-delete": registryNbaDeleteSchema,
};

export function isExperienceRegistryEndpoint(id: string) {
  return id === "experience-registry" || Object.hasOwn(registryChangeSchemas, id);
}

function recordWorkspaceRegistry(
  domainId: RecordWorkspaceRegistry["domainId"], store: Store, widgets: WidgetLibraryStore, runtime: Runtime | null,
): RecordWorkspaceRegistry {
  const layouts = store.publishedUiLayouts(domainId);
  const layoutByIntent = new Map(layouts.flatMap(({ design }) => design.targets.flatMap(({ kind, id }) =>
    kind === "intent" ? [[id, design.name] as const] : [])));
  const intents: RecordWorkspaceRegistry["intents"] = recordViewOptions(domainId).map(({ target, label, description }) => ({
    id: target.id, label, description, layoutName: layoutByIntent.get(target.id),
  }));
  for (const { id, design } of layouts) {
    if (design.recordIntent) {
      const intent = design.recordIntent;
      intents.push({ id: intent.id, label: intent.label, description: design.description, phrases: intent.phrases, layoutName: design.name });
    }
    if (design.experience?.audience === "operator") {
      for (const action of design.experience.actions) {
        if (action.phrases.length) intents.push({
          id: id + ":" + action.id, label: action.title, description: action.description || design.description,
          phrases: action.phrases, layoutName: design.name,
        });
      }
    }
  }
  const providerDomain = domainId === "it_ops" ? "operations" : "sales";
  return {
    tenantId: serverTenantId, domainId, intents,
    catalog: [
      ...layouts.map(({ id, design, revision }) => ({ id, kind: "layout" as const, title: design.name, description: design.description, revision })),
      ...widgets.publishedWidgets().map(({ id, name, body }) => ({ id, kind: "widget" as const, title: name, description: body })),
    ],
    providers: (runtime?.recommendationProviderDescriptors() ?? []).filter(({ domains }) => domains.includes(providerDomain))
      .map(({ id, label, description }) => ({ id, label, description })),
  };
}

export interface AdminStudioRouteDeps {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  origin: string;
  resource: string;
  id: string | undefined;
  operation: string | undefined;
  method: string | undefined;
  principalId: string;
  viewer: { customer?: string; operator?: string };
  inspectorEnabled: boolean;
  store: Store;
  runtime: Runtime | null;
  gateway: GatewaySettings | null;
  dataDir: string;
  experience: ExperienceService;
  registry: CapabilityRegistry;
  membership: {
    authoring: (actor: string) => DomainPackId[];
    library: (actor: string) => DomainPackId[];
    isTenantAdmin: (actor: string) => boolean;
  };
  portfolioSnapshots: PortfolioSnapshotProvider;
  goalProgressProvider: GoalProgressProvider;
  goalStore?: CustomerGoalStore;
  recommendationRegistry: RecommendationProviderRegistry;
  opsStore: OpsIncidentStore;
  salesStore: SalesDealStore;
  profileStore: CustomerProfileStore;
  customer360: Customer360Service;
  publicationReviews: PublicationReviews;
  widgetLibrary: WidgetLibraryStore;
  widgetLibraries: Record<DomainPackId, WidgetLibraryStore>;
  omnichannelStore: OmnichannelStore;
  evalRunner: EvalRunnerStore;
  uxEvolution: UxEvolutionStore;
  tradeStore: TradeStore;
  approvalStore: ApprovalStore;
  approvalDispatcher: ApprovalDispatcher;
  secretVault: SecretVault;
  identityRbac: IdentityRbacService;
  connectorStore: ConnectorStore;
  workflowEngine: WorkflowEngine;
  writeAudit: WriteAuditStore;
  mcpExposure: McpExposureStore;
  integrationService: IntegrationTaskService;
  integrationTasks: IntegrationTaskStore;
  systemConfig: SystemConfigStore;
  knowledgeBase: KnowledgeBaseStore;
  scheduledJobs: ScheduledJobStore;
  verticalFactory: VerticalPackStore;
  piiFirewall: PiiFirewallStore;
  sphotonCatalog: SphotonCatalogService;
  toolOnboarding?: ToolOnboardingService;
  customAgents?: CustomAgentService;
  selfServicePzn?: SelfServicePznStore;
  proactiveStore?: ProactiveEventStore;
  goldenEvals?: GoldenEvalStore;
  agentTriggers?: AgentTriggerStore;
  senergy?: SenergyEngine;
  sevolve?: SevolveEngine;
  now: () => number;
  json: (res: ServerResponse, data: unknown, status?: number) => void;
  body: <S extends z.ZodTypeAny>(req: IncomingMessage, schema: S, limit?: number) => Promise<z.output<S>>;
  requireOperator: () => string;
  requireChatDomain: (domainId: DomainPackId, personaId: string) => void;
  authoringDomain: () => DomainPackId;
  createChat: (audience?: "admin") => Promise<void>;
  listAdminCustomers: (principalId: string) => Customer360AdminRecord[];
  buildExperienceRegistryView: () => ExperienceRegistryView;
}

export async function handleAdminStudioRoutes(deps: AdminStudioRouteDeps): Promise<boolean> {
  const {
    req, res, url, origin, resource, id, operation, method, principalId, viewer, inspectorEnabled,
    store, runtime, gateway, dataDir, experience, registry, membership, portfolioSnapshots,
    goalProgressProvider, goalStore, recommendationRegistry, opsStore, salesStore, profileStore, customer360, publicationReviews,
    widgetLibrary, widgetLibraries, omnichannelStore, evalRunner, uxEvolution, tradeStore,
    approvalStore, approvalDispatcher, secretVault, identityRbac, connectorStore, workflowEngine, writeAudit, mcpExposure, integrationService,
    integrationTasks, systemConfig, knowledgeBase, scheduledJobs, verticalFactory, piiFirewall, sphotonCatalog, toolOnboarding, customAgents, selfServicePzn, proactiveStore, goldenEvals, agentTriggers, senergy, sevolve, now, json, body,
    requireOperator, requireChatDomain, authoringDomain, createChat, listAdminCustomers,
    buildExperienceRegistryView,
  } = deps;

  if (resource !== "admin" || !inspectorEnabled || operation) return false;

  const toolSetupLimit = 768 * 1024;
  const requestReview = (action: string, scope: FlowScope, input: unknown) =>
    json(res, publicationReviews.request(action, input, { scope, principalId, operator: requireOperator() }), 202);
  const experienceTool = (ref: string) => integrationService.interactiveReadContract(ref);
  if (id === "treatment-runs" && method === "GET") {
    const query = z.object({
      personaId: z.string().regex(idPattern),
      context: z.string().regex(idPattern),
      turn: z.string().regex(idPattern).optional(),
    }).safeParse(Object.fromEntries(url.searchParams));
    if (!query.success) throw new ApiError(400, "invalid_query", "Choose a customer and topic.");
    const { personaId, context, turn } = query.data;
    requireChatDomain("wealth", personaId);
    json(res, store.treatmentRuns(principalId, viewer, personaId, context, turn));
    return true;
  }
  if (id === "pending-action-logs" && method === "GET") {
    json(res, store.workspaceActionLogs(principalId));
    return true;
  }
  if (id === "conversations" && method === "POST") {
    await createChat("admin");
    return true;
  }
  const buildDomainLineage = (domainId: DomainPackId) => {
    const uiLayouts = store.publishedUiLayouts(domainId).map((layout) => ({
      id: layout.id,
      name: layout.design.name || layout.id,
      target: layout.design.targets[0] ? JSON.stringify(layout.design.targets[0]) : undefined,
      refs: [JSON.stringify(layout.design)],
    }));
    const lib = widgetLibraries[domainId];
    const owner = lib ? lib.authorKey(principalId, requireOperator()) : principalId;
    const widgets = (lib ? lib.list(owner, now()) : []).map((w) => ({
      id: w.id,
      name: w.name || w.id,
      refs: [JSON.stringify(w)],
    }));
    const setup = store.toolSetup(domainId);
    const ccreRules = (setup.ccreRules ?? []).map((r) => ({
      id: r.scenarioId,
      name: r.name || r.scenarioId,
      refs: [JSON.stringify(r)],
    }));
    return { uiLayouts, widgets, ccreRules };
  };

  const getCapabilityLineage = (filterDomain?: DomainPackId) =>
    buildCapabilityLineageView(
      {
        tenantId: systemConfig.tenantId,
        sphotonCatalog,
        integrationTasks,
        approvalStore,
        systemConfig,
        opsStore,
        salesStore,
        writeAudit,
        downstreamByDomain: buildDomainLineage,
      },
      filterDomain,
    );

  if (id === "domain-models" && method === "GET") {
    const domainId = authoringDomain();
    json(res, sphotonCatalog.domainWorkbenchView(domainId, buildDomainLineage(domainId)));
    return true;
  }
  if (id === "domain-models" && method === "POST") {
    const domainId = authoringDomain();
    const spec = await body(req, customVirtualModelInputSchema, 32 * 1024);
    try {
      sphotonCatalog.saveVirtualModel(domainId, spec);
      json(res, sphotonCatalog.domainWorkbenchView(domainId, buildDomainLineage(domainId)));
    } catch (err) {
      throw new ApiError(400, "virtual_model_invalid", err instanceof Error ? err.message : "Could not save virtual model.");
    }
    return true;
  }
  if (id === "domain-models-status" && method === "POST") {
    const domainId = authoringDomain();
    const payload = await body(req, customVirtualModelStatusSchema, 4 * 1024);
    try {
      sphotonCatalog.setVirtualModelStatus(domainId, payload.modelId, payload.status);
      json(res, sphotonCatalog.domainWorkbenchView(domainId, buildDomainLineage(domainId)));
    } catch (err) {
      throw new ApiError(404, "virtual_model_not_found", err instanceof Error ? err.message : "Virtual model not found.");
    }
    return true;
  }
  if (id === "domain-models-delete" && method === "POST") {
    const domainId = authoringDomain();
    const payload = await body(req, customVirtualModelDeleteSchema, 4 * 1024);
    try {
      sphotonCatalog.deleteVirtualModel(domainId, payload.modelId);
      json(res, sphotonCatalog.domainWorkbenchView(domainId, buildDomainLineage(domainId)));
    } catch (err) {
      throw new ApiError(404, "virtual_model_not_found", err instanceof Error ? err.message : "Virtual model not found.");
    }
    return true;
  }
  if (id === "domain-models-test" && method === "POST") {
    const domainId = authoringDomain();
    const payload = await body(req, customVirtualModelTestSchema, 8 * 1024);
    try {
      const snapshot = await sphotonCatalog.materializeVirtualModel(domainId, payload, principalId);
      json(res, { snapshot });
    } catch (err) {
      throw new ApiError(400, "virtual_model_materialize_failed", err instanceof Error ? err.message : "Could not materialize virtual snapshot.");
    }
    return true;
  }
  if (id === "domain-models-relation" && method === "POST") {
    const domainId = authoringDomain();
    const payload = await body(req, customDomainRelationInputSchema, 4 * 1024);
    try {
      sphotonCatalog.saveDomainRelation(domainId, payload);
      json(res, sphotonCatalog.domainWorkbenchView(domainId, buildDomainLineage(domainId)));
    } catch (err) {
      throw new ApiError(400, "domain_relation_invalid", err instanceof Error ? err.message : "Could not save entity relationship.");
    }
    return true;
  }
  if (id === "domain-models-relation-delete" && method === "POST") {
    const domainId = authoringDomain();
    const payload = await body(req, customDomainRelationDeleteSchema, 4 * 1024);
    try {
      sphotonCatalog.deleteDomainRelation(domainId, payload);
      json(res, sphotonCatalog.domainWorkbenchView(domainId, buildDomainLineage(domainId)));
    } catch (err) {
      throw new ApiError(400, "domain_relation_delete_failed", err instanceof Error ? err.message : "Could not delete entity relationship.");
    }
    return true;
  }
  if (id === "ui-binding-catalog" && method === "GET") {
    const domainId = authoringDomain();
    json(res, sphotonCatalog.catalogForDomain(domainId));
    return true;
  }
  if (id === "ui-binding-catalog" && method === "POST") {
    const domainId = authoringDomain();
    const exposure = await body(req, domainFieldExposureSchema, 8 * 1024);
    const descriptor = sphotonCatalog.sfieldAdapter().describeTool(exposure.toolRef);
    if (!descriptor) {
      throw new ApiError(400, "tool_unregistered", `Tool ${exposure.toolRef} is not registered in sfield.`);
    }
    sphotonCatalog.setFieldExposure(domainId, exposure);
    json(res, sphotonCatalog.catalogForDomain(domainId));
    return true;
  }
  if (id === "ui-layouts" && method === "GET") {
    const actor = requireOperator();
    const domains = membership.authoring(actor);
    const visibleDomains = membership.library(actor);
    json(res, {
      tenantId: serverTenantId,
      domains,
      layouts: store.listUiLayouts(principalId, actor).filter((layout) => domains.includes(layout.domainId)),
      library: store.publishedUiLayouts().filter((layout) => visibleDomains.includes(layout.domainId)),
      experienceTools: integrationService.interactiveReadContracts().map((task) => ({
        ref: task.ref, description: task.description, customer: Boolean(task.customerExperience),
        inputs: interactiveToolInputs(task, "operator"), outputSchema: task.outputSchema,
        ...(task.customerExperience && {
          customerInputs: interactiveToolInputs(task, "customer"),
          customerFields: [task.resourceIdField!, ...task.customerExperience.fields.map(({ key }) => key)],
        }),
      })),
      targets: [...uiTargetOptions(registry, principalId), ...store.publishedUiLayouts().flatMap(({ design }) =>
        design.recordIntent ? [recordIntentOption(design.recordIntent)] : [])].filter(({ target }) => visibleDomains.includes(layoutTargetDomain(target))),
    });
    return true;
  }
  if (id === "ui-layouts" && method === "POST") {
    const change = await body(req, uiLayoutChangeSchema, 32 * 1024);
    const actor = requireOperator();
    if (change.operation === "draft") {
      validateUiDesign(change.design, uiTargetOptions(registry, principalId), false);
      json(res, store.changeUiLayout(principalId, actor, membership.authoring(actor), change, now()));
    } else {
      const current = "id" in change ? store.listUiLayouts(principalId, actor).find((layout) => layout.id === change.id) : undefined;
      const scope = current?.domainId ?? ("domainId" in change ? change.domainId : undefined) ?? "wealth";
      requestReview(id, scope, change);
    }
    return true;
  }
  if (id === "ui-layout-preview" && method === "POST") {
    const previewBody = await body(req, z.union([
      z.object({ design: uiDesignSchema, personaId: z.string().regex(idPattern).optional() }).strict(),
      uiDesignSchema,
    ]), 32 * 1024);
    const design = "design" in previewBody ? previewBody.design : previewBody;
    const personaId = "design" in previewBody ? previewBody.personaId : undefined;
    const domainId = authoringDomain();
    validateUiDesign(
      design,
      uiTargetOptions(registry, principalId),
      false,
      domainId,
      sphotonCatalog.catalogForDomain(domainId),
      sphotonCatalog.sfieldAdapter(),
    );
    json(res, await previewUiLayout(design, personaId, {
      domainId,
      portfolioProvider: portfolioSnapshots,
      goalProvider: goalProgressProvider,
      opsStore: domainId === "it_ops" ? opsStore : undefined,
      salesStore: domainId === "sales_revops" ? salesStore : undefined,
      incident: domainId === "it_ops" ? opsStore.primaryIncident() : undefined,
      deal: domainId === "sales_revops" ? salesStore.primaryDeal() : undefined,
      sphotonCatalog,
    }));
    return true;
  }
  if (id === "ui-layout-test" && method === "POST") {
    const domainId = authoringDomain();
    const { design, message, personaId } = await body(req, z.object({
      design: uiDesignSchema,
      message: z.string().trim().min(1).max(1600),
      personaId: z.string().regex(idPattern).optional(),
    }).strict(), 32 * 1024);
    validateUiDesign(
      design,
      uiTargetOptions(registry, principalId),
      true,
      domainId,
      sphotonCatalog.catalogForDomain(domainId),
      sphotonCatalog.sfieldAdapter(),
    );
    if (design.experience) validateInteractiveExperience(design.experience, domainId, experienceTool);
    const draft = { id: makeId("ui"), revision: 1, design };
    const actor = requireOperator();
    const profile = domainId === "wealth" ? personaId ?? demo.defaultPersonaId : actor;
    requireChatDomain(domainId, profile);
    const thread = experience.createConversation(principalId, profile, demo.defaultScenarioId, "admin", domainId, actor, { layout: draft });
    const accepted = experience.submit(thread, message, makeId("request"), "layout_preview", undefined, undefined, undefined, actor);
    json(res, { ...accepted, layoutId: draft.id }, 202);
    return true;
  }
  if (id === "ui-layout-generate" && method === "POST") {
    const domainId = authoringDomain();
    const { prompt } = await body(req, z.object({ prompt: z.string().trim().min(4).max(800) }).strict(), 8 * 1024);
    const validTargets = uiTargetOptions(registry, principalId).filter(({ target }) => layoutTargetDomain(target) === domainId);
    const customKeys = domainId === "wealth" ? [...new Set(profileStore.list().flatMap((p) => (p.customAttributes ?? []).map((a) => `custom.${a.key}`)))] : [];
    const bindingCatalog = sphotonCatalog.catalogForDomain(domainId);
    const domainLineage = getCapabilityLineage(domainId);
    const generated = await generateBoundUiLayoutWithLlm({
      prompt,
      gateway,
      dataDir,
      domainId,
      validTargets,
      customAttributeKeys: customKeys,
      bindingCatalog,
      capabilityLineagePrompt: domainLineage.llmManifest.promptBlock,
    });
    validateUiDesign(generated.design, validTargets, false, domainId, bindingCatalog, sphotonCatalog.sfieldAdapter());
    json(res, { ...generated, llmCapabilityContext: domainLineage.llmManifest });
    return true;
  }
  if (id === "figma-mcp-probe" && method === "POST") {
    const input = await body(req, figmaMcpProbeSchema, 8 * 1024);
    const result = await probeFigmaMcpServer({ serverUrl: input.serverUrl, authToken: input.authToken });
    json(res, result);
    return true;
  }
  if (id === "sphoton-import" && method === "POST") {
    const domainId = authoringDomain();
    const request = await body(req, sphotonDesignImportSchema, 7 * 1024 * 1024);
    const validTargets = uiTargetOptions(registry, principalId).filter(({ target }) => layoutTargetDomain(target) === domainId);
    const customKeys = domainId === "wealth"
      ? [...new Set(profileStore.list().flatMap((p) => (p.customAttributes ?? []).map((a) => `custom.${a.key}`)))]
      : [];
    const bindingCatalog = sphotonCatalog.catalogForDomain(domainId);
    const domainLineage = getCapabilityLineage(domainId);
    const imported = await importDesignToSphoton({
      request,
      domainId,
      validTargets,
      customAttributeKeys: customKeys,
      bindingCatalog,
      capabilityLineagePrompt: domainLineage.llmManifest.promptBlock,
      gateway,
      dataDir,
    });
    validateUiDesign(imported.design, validTargets, false, domainId, bindingCatalog, sphotonCatalog.sfieldAdapter());
    json(res, { ...imported, llmCapabilityContext: domainLineage.llmManifest });
    return true;
  }
  if (id === "widgets" && method === "GET") {
    const library = widgetLibraries[authoringDomain()];
    json(res, { widgets: library.list(library.authorKey(principalId, requireOperator()), now()) });
    return true;
  }
  if (id === "widget-generate" && method === "POST") {
    authoringDomain();
    const input = await body(req, widgetGenerateRequestSchema, 6 * 1024 * 1024);
    const generated = await generateWidgetFromMultimodal(input, gateway, dataDir);
    json(res, generated);
    return true;
  }
  if (id === "widgets" && method === "POST") {
    const change = await body(req, widgetLibraryChangeSchema, 32 * 1024);
    const scope = authoringDomain();
    const library = widgetLibraries[scope];
    const owner = library.authorKey(principalId, requireOperator());
    const current = change.id ? library.list(owner, now()).find(({ id }) => id === change.id) : undefined;
    if (change.operation === "set_availability" || current?.availableForConsumption
      || (change.operation === "save" && change.widget.availableForConsumption)) {
      requestReview(id, scope, change);
    } else {
      json(res, library.change(owner, change, now()));
    }
    return true;
  }
  if (id === "customers" && method === "GET") {
    if (!membership.authoring(requireOperator()).includes("wealth")) throw new ApiError(403, "domain_access_denied", "This setting requires a Wealth owner.");
    json(res, { customers: listAdminCustomers(principalId) });
    return true;
  }
  if (id === "customers" && method === "POST") {
    if (!membership.authoring(requireOperator()).includes("wealth")) throw new ApiError(403, "domain_access_denied", "This setting requires a Wealth owner.");
    const input = await body(req, customer360ProfileInputSchema, 16 * 1024);
    const saved = profileStore.upsert(input, now());
    const customers = listAdminCustomers(principalId);
    json(res, { customer: customers.find((c) => c.personaId === saved.personaId), customers });
    return true;
  }
  if (id === "customer-delete" && method === "POST") {
    const { personaId } = await body(req, z.object({ personaId: z.string().regex(idPattern) }).strict());
    const result = profileStore.removeOrReset(personaId);
    json(res, { ...result, customers: listAdminCustomers(principalId) });
    return true;
  }
  if (id === "customer-reset-nba" && method === "POST") {
    const { personaId } = await body(req, z.object({ personaId: z.string().regex(idPattern) }).strict());
    customer360.resetDismissals(principalId, personaId);
    json(res, { customers: listAdminCustomers(principalId) });
    return true;
  }
  if (id === "experience-registry" && method === "GET") {
    if (url.searchParams.get("view") === "scopes") {
      const actor = requireOperator();
      json(res, { tenantId: serverTenantId, domains: membership.authoring(actor), tenantTools: membership.isTenantAdmin(actor) } satisfies ExperienceRegistryScopes);
      return true;
    }
    const domain = authoringDomain();
    json(res, domain === "wealth" ? buildExperienceRegistryView() : recordWorkspaceRegistry(domain, store, widgetLibraries[domain], runtime));
    return true;
  }
  if (method === "POST" && id && Object.hasOwn(registryChangeSchemas, id)) {
    if (authoringDomain() !== "wealth") {
      throw new ApiError(400, "registry_domain_invalid", "Choose Wealth to edit customer intents, content, and Next Best Action rules.");
    }
    const schema = registryChangeSchemas[id as keyof typeof registryChangeSchemas];
    requestReview(id, "wealth", await body(req, schema, 32 * 1024));
    return true;
  }
  if (id === "evaluation" && method === "GET") {
    json(res, { mode: "live", rows: await runtime?.evaluation(principalId) ?? [] });
    return true;
  }
  if (id === "capabilities" && method === "GET") {
    json(res, {
      manifests: registry.list(principalId),
      tools: capabilityTools.map(({ ref, label, output, invariant }) => ({ ref, label, output, invariant })),
    });
    return true;
  }
  if ((id === "capabilities" || id === "capability-validation") && method === "POST") {
    const input = await body(req, z.unknown(), 48 * 1024);
    if (id === "capability-validation") json(res, registry.publish(principalId, input, true));
    else requestReview(id, authoringDomain(), input);
    return true;
  }
  if (id === "capability-preview" && method === "POST") {
    if (!runtime) throw new ApiError(409, "model_unavailable", "Connect a model to run a capability preview.");
    const input = await body(req, z.object({
      capability: z.object({ id: capabilityIdSchema, version: versionSchema }).strict(),
      personaId: z.string().regex(idPattern),
      message: z.string().trim().min(1).max(1600),
    }).strict());
    if (!registry.get(principalId, capabilityRef(input.capability))) {
      throw new ApiError(404, "capability_unavailable", "Publish or select a known capability version.");
    }
    const conversation = experience.createConversation(principalId, input.personaId, demo.defaultScenarioId, "admin");
    const turn = experience.submit(conversation, input.message, makeId("request"), "capability_preview", undefined, undefined, { capability: input.capability });
    json(res, turn, 202);
    return true;
  }
  if (id === "customer-events" && method === "POST") {
    json(res, simulateCustomerEvent(store, principalId, await body(req, customerEventSchema), now()));
    return true;
  }
  if (id === "routing-flows" && (method === "GET" || method === "POST")) {
    const actor = requireOperator();
    const editableScopes: FlowScope[] = [...membership.authoring(actor)];
    if (membership.isTenantAdmin(actor)) editableScopes.push("tenant");
    const requested = url.searchParams.get("scope") ?? editableScopes[0];
    const scope = flowScopeSchema.safeParse(requested);
    if (!editableScopes.length || (scope.success && !editableScopes.includes(scope.data))) {
      throw new ApiError(403, "domain_access_denied", "Flow settings are unavailable for this scope.");
    }
    if (!scope.success) throw new ApiError(400, "domain_invalid", "Choose a valid settings scope.");
    const result = store.flowSetup(scope.data, editableScopes);
    if (method === "GET") {
      res.setHeader("ETag", result.revision);
      json(res, result.data);
    } else {
      const input = await body(req, flowOverridesSchema, 64 * 1024);
      const expected = req.headers["if-match"];
      if (expected && expected !== result.revision) throw new ApiError(412, "flows_changed", "Flow settings changed. Reload them before saving.");
      requestReview(id, scope.data, input);
    }
    return true;
  }
  if (id === "tools" && method === "GET") {
    const domainId = authoringDomain();
    const preview = url.searchParams.get("scope") === "preview";
    const setup = store.toolSetup(domainId, preview ? principalId : undefined);
    const tag = toolSetupTag(setup);
    const draft = preview ? undefined : store.toolSetup(domainId, principalId);
    const glossary = sphotonCatalog.effectiveRuleGlossary(domainId);
    res.setHeader("ETag", tag);
    json(res, { ...toolSetupView(setup, glossary), ...(draft && toolSetupTag(draft) !== tag && { privateDraft: draft }) });
    return true;
  }
  if (id === "tools" && method === "POST") {
    const domainId = authoringDomain();
    const previewSession = url.searchParams.get("scope") === "preview" ? principalId : undefined;
    const setup = await body(req, toolSetupSchema, toolSetupLimit);
    validateToolSetup(setup, sphotonCatalog.effectiveRuleGlossary(domainId));
    const tag = toolSetupTag(setup);
    const expected = req.headers["if-match"];
    if (expected !== undefined) {
      const current = toolSetupTag(store.toolSetup(domainId, previewSession));
      if (expected !== current && tag !== current) {
        throw new ApiError(412, "tool_setup_changed", "Tool settings changed. Reload Tool setup to review the latest settings.");
      }
    }
    if (previewSession) {
      store.saveToolSetup(domainId, setup, previewSession);
      res.setHeader("ETag", tag);
      json(res, setup);
    } else requestReview(id, domainId, setup);
    return true;
  }
  if (id === "treatment-preview" && method === "POST") {
    const input = await body(req, treatmentPreviewSchema, toolSetupLimit);
    const funding = store.axe.fundingFact({ principalId, personaId: input.personaId });
    json(
      res,
      await previewTreatmentSelector(
        input,
        portfolioSnapshots,
        funding,
        recommendationRegistry,
        sphotonCatalog.effectiveRuleGlossary("wealth"),
        (personaId, keys) => sphotonCatalog.evaluateSmassCcreAttributes("wealth", personaId, keys),
        store.toolSetup("wealth").tsConfig?.remoteEndpoint,
      ),
    );
    return true;
  }
  if (id === "ccre-rules" && method === "POST") {
    const rule = await body(req, mockCcreRuleSchema, toolSetupLimit);
    const domainId = authoringDomain();
    const current = store.toolSetup(domainId);
    const updated = addCcreRule(current, rule, sphotonCatalog.effectiveRuleGlossary(domainId));
    if (updated === current) json(res, rule);
    else requestReview("tools", domainId, updated);
    return true;
  }
  if (id === "omnichannel" && method === "GET") {
    json(res, omnichannelStore.view(origin));
    return true;
  }
  if (id === "omnichannel" && method === "POST") {
    const nextConfig = await body(req, omnichannelConfigSchema.partial(), 8 * 1024);
    omnichannelStore.updateConfig(nextConfig);
    json(res, omnichannelStore.view(origin));
    return true;
  }
  if (id === "omnichannel-test" && method === "POST") {
    json(res, await omnichannelStore.sendTestNotification(origin));
    return true;
  }
  if (id === "evals" && method === "GET") {
    json(res, evalRunner.view());
    return true;
  }
  if (id === "eval-run" && method === "POST") {
    await body(req, z.object({ mode: z.literal("live_llm").optional() }).strict());
    if (!gateway) throw new ApiError(503, "gateway_unconfigured", "Connect a model provider to run evaluations.");
    json(res, await evalRunner.runSuite({
      approvedCorrections: uxEvolution.view().proposals.flatMap((p) => p.status === "approved" && p.regression ? [p.regression] : []),
      replayCorrection: async (prompt) => {
        const widget = widgetLibrary.renderPublishedWidget(principalId, prompt);
        if (!widget) return {};
        const rendered = compileDynamicCanvas(widget.intro, widget.canvas, now() + 60_000).display.blocks.find((b) => b.component === "PznDynamicCanvas");
        return { recordId: rendered?.props.recordId, title: rendered?.props.title };
      },
      gateway,
      profileStore,
      tradeStore,
      approvalStore,
      connectorStore,
      workflowEngine,
    }));
    return true;
  }
  if (id === "compliance-packet" && method === "GET") {
    json(res, evalRunner.buildCompliancePacket({
      approvalStore,
      writeAudit,
      omnichannelStore,
      workflowEngine,
      baseUrl: origin,
    }));
    return true;
  }
  if (id === "mcp-server" && method === "GET") {
    const config = mcpExposure.get();
    const publishedTasks = integrationService.view().contracts.filter((c) => c.status === "published" && c.sfieldRoute !== "unavailable");
    const smassVirtualTools = sphotonCatalog.allPublishedVirtualTools().map((vt) => ({
      ref: vt.ref,
      domainId: vt.domainId,
      modelId: vt.modelId,
      label: vt.modelLabel,
      description: vt.description ?? "",
      enabled: true,
    }));
    json(res, {
      endpoint: "/api/mcp",
      protocolVersion: "2025-03-26",
      stdioCommand: "npm run mcp:stdio",
      config,
      sfieldTools: STANDALONE_SFIELD_MCP_TOOLS.map((t) => ({
        ...t,
        enabled: config.enabledToolRefs.includes(t.ref),
      })),
      smassVirtualTools,
      publishedTaskCount: publishedTasks.length,
    });
    return true;
  }
  if (id === "mcp-server" && method === "POST") {
    const input = await body(req, mcpExposureConfigSchema, 8 * 1024);
    const saved = mcpExposure.save(input);
    const publishedTasks = integrationService.view().contracts.filter((c) => c.status === "published" && c.sfieldRoute !== "unavailable");
    const smassVirtualTools = sphotonCatalog.allPublishedVirtualTools().map((vt) => ({
      ref: vt.ref,
      domainId: vt.domainId,
      modelId: vt.modelId,
      label: vt.modelLabel,
      description: vt.description ?? "",
      enabled: true,
    }));
    json(res, {
      endpoint: "/api/mcp",
      protocolVersion: "2025-03-26",
      stdioCommand: "npm run mcp:stdio",
      config: saved,
      sfieldTools: STANDALONE_SFIELD_MCP_TOOLS.map((t) => ({
        ...t,
        enabled: saved.enabledToolRefs.includes(t.ref),
      })),
      smassVirtualTools,
      publishedTaskCount: publishedTasks.length,
    });
    return true;
  }
  if (id === "mcp-discover" && method === "POST") {
    const input = await body(req, mcpDiscoverRequestSchema, 8 * 1024);
    try {
      json(res, await discoverMcpServer({
        serverUrl: input.serverUrl,
        authHeaderName: input.authHeaderName,
        authEnvVar: input.authEnvVar,
        connectorStore,
      }));
      return true;
    } catch (err) {
      throw new ApiError(400, "mcp_discovery_failed", err instanceof Error ? err.message : "Could not discover MCP tools.");
    }
  }
  if (id === "mcp-import" && method === "POST") {
    const input = await body(req, mcpImportRequestSchema, 8 * 1024);
    requestReview("connectors", "tenant", mcpToolConnector({
      ...input,
      requiresApproval: input.requiresApproval ?? input.effect === "write",
      dualControl: input.dualControl ?? false,
    }));
    return true;
  }
  if (id === "knowledge-base" && method === "GET") {
    json(res, knowledgeBase.view());
    return true;
  }
  if (id === "knowledge-base" && method === "POST") {
    const input = await body(req, knowledgeDocumentUpsertSchema, 32 * 1024);
    requestReview(id, "tenant", input);
    return true;
  }
  if (id === "knowledge-base-delete" && method === "POST") {
    const { id: docId } = await body(req, z.object({ id: z.string().regex(idPattern) }).strict());
    requestReview(id, "tenant", { id: docId });
    return true;
  }
  if (id === "knowledge-search" && method === "POST") {
    const { query } = await body(req, z.object({ query: z.string().trim().min(2).max(400) }).strict());
    json(res, knowledgeBase.search(query, 4));
    return true;
  }
  if (id === "scheduled-jobs" && method === "GET") {
    json(res, scheduledJobs.view());
    return true;
  }
  if (id === "scheduled-jobs" && method === "POST") {
    const input = await body(req, scheduledJobUpsertSchema, 8 * 1024);
    json(res, scheduledJobs.upsert(input, principalId));
    return true;
  }
  if (id === "scheduled-jobs-run" && method === "POST") {
    const { id: jobId } = await body(req, z.object({ id: z.string().regex(idPattern) }).strict());
    try {
      json(res, scheduledJobs.runJob(jobId, "manual", principalId));
      return true;
    } catch (err) {
      throw new ApiError(404, "scheduled_job_not_found", err instanceof Error ? err.message : "Job not found.");
    }
  }
  if (id === "vertical-packs" && method === "GET") {
    json(res, verticalFactory.view());
    return true;
  }
  if (id === "vertical-packs-generate" && method === "POST") {
    const { prompt } = await body(req, z.object({ prompt: z.string().trim().min(5).max(600) }).strict(), 8 * 1024);
    const draft = await verticalFactory.generateDraft({ prompt, gateway, dataDir, connectors: connectorStore.list() });
    requestReview(id, "tenant", draft);
    return true;
  }
  if (id === "vertical-packs-delete" && method === "POST") {
    const { id: packId } = await body(req, z.object({ id: z.string().regex(idPattern) }).strict());
    requestReview(id, "tenant", { id: packId });
    return true;
  }
  if (id === "pii-firewall" && method === "GET") {
    json(res, piiFirewall.view());
    return true;
  }
  if (id === "pii-firewall" && method === "POST") {
    const patch = await body(req, piiFirewallConfigSchema.partial().strict());
    json(res, piiFirewall.updateConfig(patch));
    return true;
  }
  if (id === "pii-firewall-test" && method === "POST") {
    const { prompt, contextSummary } = await body(req, z.object({
      prompt: z.string().trim().min(1).max(1600),
      contextSummary: z.string().trim().max(800).optional(),
    }).strict());
    const knownNames = profileStore.list().map((p) => p.displayName);
    const result = scrubWithPiiFirewall({
      prompt,
      contextSummary,
      knownNames,
      config: piiFirewall.getConfig(),
    });
    json(res, { trace: result.trace });
    return true;
  }
  if (id === "ux-evolution" && method === "GET") {
    json(res, uxEvolution.view());
    return true;
  }
  if (id === "ux-evolution-scan" && method === "POST") {
    const input = await body(req, z.object({ includeSampleTraffic: z.boolean().optional() }).strict());
    const recentTurns = store.listAllCompletedTurns(200);
    const existingWidgets = widgetLibrary.list(widgetLibrary.authorKey(principalId, requireOperator()), now());
    json(res, await uxEvolution.scanAndDraft({
      turns: recentTurns,
      existingWidgets,
      gateway,
      dataDir,
      includeSampleTraffic: input.includeSampleTraffic,
    }));
    return true;
  }
  if (id === "ux-evolution-approve" && method === "POST") {
    const { id: proposalId } = await body(req, z.object({ id: z.string().regex(idPattern) }).strict());
    requestReview(id, "wealth", { id: proposalId });
    return true;
  }
  if (id === "ux-evolution-dismiss" && method === "POST") {
    const { id: proposalId } = await body(req, z.object({ id: z.string().regex(idPattern) }).strict());
    json(res, uxEvolution.dismissProposal(proposalId));
    return true;
  }

  if (id === "system-config" && method === "GET") {
    const entities = systemConfig.list();
    const countsByKind: Record<string, number> = {};
    for (const e of entities) countsByKind[e.kind] = (countsByKind[e.kind] ?? 0) + 1;
    json(res, {
      tenantId: systemConfig.tenantId,
      totalEntities: entities.length,
      totalRevisions: systemConfig.countRevisions(),
      countsByKind,
      entities,
      schema: systemConfig.schemaMetadata(),
    });
    return true;
  }
  if (id === "system-config-history" && method === "GET") {
    const domainId = url.searchParams.get("domain") || "wealth";
    const kindParsed = systemConfigKindSchema.safeParse(url.searchParams.get("kind"));
    const entityId = url.searchParams.get("entityId") || "";
    if (!kindParsed.success || !entityId) {
      json(res, { revisions: systemConfig.listRecentRevisions(30) });
      return true;
    }
    json(res, { revisions: systemConfig.history(domainId, kindParsed.data, entityId) });
    return true;
  }
  if (id === "system-config-rollback" && method === "POST") {
    const input = await body(req, systemRollbackRequestSchema, 8 * 1024);
    try {
      const entity = systemConfig.rollback({ ...input, updatedBy: requireOperator() });
      reloadAllControlPlaneStores({ sphotonCatalog, integrationTasks, mcpExposure, identityRbac });
      json(res, {
        entity,
        revisions: systemConfig.history(input.domainId, input.kind, input.entityId),
      });
      return true;
    } catch (err) {
      throw new ApiError(400, "system_rollback_failed", err instanceof Error ? err.message : "Could not roll back config entity.");
    }
  }
  if (id === "system-config-export" && method === "GET") {
    json(res, systemConfig.exportTenantBundle());
    return true;
  }
  if (id === "system-config-import" && method === "POST") {
    const raw = await body(req, systemConfigBundleSchema, 256 * 1024);
    try {
      const result = systemConfig.importTenantBundle(raw, requireOperator());
      reloadAllControlPlaneStores({ sphotonCatalog, integrationTasks, mcpExposure, identityRbac });
      json(res, {
        ...result,
        entities: systemConfig.list(),
      });
      return true;
    } catch (err) {
      throw new ApiError(400, "system_bundle_invalid", err instanceof Error ? err.message : "Could not import tenant config bundle.");
    }
  }
  if (id === "capability-lineage" && method === "GET") {
    const rawDomain = url.searchParams.get("domain");
    const parsedDomain = rawDomain && rawDomain !== "all" ? domainPackIdSchema.safeParse(rawDomain) : undefined;
    if (rawDomain && rawDomain !== "all" && !parsedDomain?.success) {
      throw new ApiError(400, "invalid_domain", "Choose a valid domain (wealth, it_ops, sales_revops).");
    }
    json(res, getCapabilityLineage(parsedDomain?.success ? parsedDomain.data : undefined));
    return true;
  }
  if (id === "approval-resolver-test" && method === "POST") {
    const context = await body(req, approvalResolverContextSchema, 16 * 1024);
    json(res, resolveApproverViaTool(context, { systemConfig }));
    return true;
  }
  if (id === "capability-update" && method === "POST") {
    const input = await body(req, governedUpdateRequestSchema, 16 * 1024);
    const outcome = executeGovernedUpdate(
      input,
      { approvalStore, systemConfig, goalStore, opsStore, salesStore, writeAudit, dispatcher: approvalDispatcher, origin },
      requireOperator(),
    );
    json(res, outcome, outcome.status === "pending_approval" ? 202 : 200);
    return true;
  }
  if (id === "capability-approval-decide" && method === "POST") {
    const input = await body(req, governedApprovalDecisionSchema, 8 * 1024);
    const outcome = decideGovernedApproval(
      input,
      { approvalStore, goalStore, opsStore, salesStore, writeAudit, dispatcher: approvalDispatcher },
      requireOperator(),
    );
    if (!outcome.ok) throw new ApiError(outcome.status, outcome.code, outcome.message);
    json(res, outcome);
    return true;
  }
  if (id === "capability-approval-escalate" && method === "POST") {
    const input = await body(
      req,
      z.object({ approvalId: z.string().trim().min(1).max(80), reason: z.string().trim().max(240).optional() }).strict(),
      4 * 1024,
    );
    const esc = approvalDispatcher.escalateApproval(input.approvalId, origin, input.reason);
    if (!esc.ok) throw new ApiError(esc.status, esc.code, esc.message);
    json(res, { ok: true, approval: enrichApprovalRecord(esc.record), escalation: esc.escalation, deliveries: esc.deliveries });
    return true;
  }
  if (id === "approval-resolver-rule" && method === "POST") {
    const rule = await body(req, approvalResolverRuleInputSchema, 8 * 1024);
    const saved = systemConfig.upsert({
      domainId: rule.domainId,
      kind: "approval_resolver",
      entityId: rule.toolRef,
      label: rule.label ?? `${rule.approverRole} rule for ${rule.toolRef}`,
      status: "published",
      payload: rule,
      updatedBy: requireOperator(),
      changeNote: `Saved custom approval_resolver rule for ${rule.toolRef}`,
    });
    json(res, { entity: saved });
    return true;
  }
  if (id === "approval-resolver-rule-delete" && method === "POST") {
    const input = await body(req, z.object({ domainId: domainPackIdSchema, toolRef: z.string().trim().min(1).max(120) }).strict(), 4 * 1024);
    const removed = systemConfig.remove({
      domainId: input.domainId,
      kind: "approval_resolver",
      entityId: input.toolRef,
      updatedBy: requireOperator(),
      changeNote: `Deleted custom approval_resolver rule for ${input.toolRef}`,
    });
    json(res, { deleted: removed });
    return true;
  }
  if (id === "identity-security" && method === "GET") {
    json(res, identityRbac.view());
    return true;
  }
  if (id === "identity-mode" && method === "POST") {
    const { mode } = await body(req, z.object({ mode: authEnforcementModeSchema }).strict(), 2 * 1024);
    try {
      json(res, identityRbac.setAuthMode(mode, requireOperator()));
      return true;
    } catch (err) {
      throw new ApiError(400, "identity_mode_error", err instanceof Error ? err.message : "Could not change auth mode.");
    }
  }
  if (id === "identity-provider" && method === "POST") {
    const raw = await body(req, z.union([workforceIdpConfigSchema, customerIdpConfigSchema]), 16 * 1024);
    const updated = raw.plane === "workforce_sso"
      ? identityRbac.saveWorkforceIdp(raw, requireOperator())
      : identityRbac.saveCustomerIdp(raw, requireOperator());
    json(res, updated);
    return true;
  }
  if (id === "rbac-policy" && method === "POST") {
    const policy = await body(req, rbacPolicySchema, 32 * 1024);
    json(res, identityRbac.saveRbacPolicy(policy, requireOperator()));
    return true;
  }
  if (id === "identity-simulate" && method === "POST") {
    const input = await body(req, identitySimulateInputSchema, 8 * 1024);
    json(res, identityRbac.simulate(input));
    return true;
  }
  if (id === "vault-secrets" && method === "POST") {
    const input = await body(req, secretUpsertInputSchema, 16 * 1024);
    const meta = secretVault.upsert(input, requireOperator());
    json(res, { secret: meta, view: identityRbac.view() });
    return true;
  }
  if (id === "vault-secrets-delete" && method === "POST") {
    const { secretKey } = await body(req, z.object({ secretKey: z.string().trim().min(1).max(100) }).strict(), 4 * 1024);
    const deleted = secretVault.delete(secretKey, requireOperator());
    json(res, { deleted, view: identityRbac.view() });
    return true;
  }
  if (id === "tool-onboarding" && method === "GET" && toolOnboarding) {
    json(res, toolOnboarding.view());
    return true;
  }
  if (id === "tool-onboarding-parse" && method === "POST" && toolOnboarding) {
    const input = await body(req, parseConnectorSourceInputSchema, 140 * 1024);
    try {
      json(res, { draft: parseConnectorSource(input) });
      return true;
    } catch (err) {
      throw new ApiError(400, "onboarding_parse_error", err instanceof Error ? err.message : "Could not parse API specification.");
    }
  }
  if (id === "tool-onboarding-test" && method === "POST" && toolOnboarding) {
    const input = await body(req, testConnectorInputSchema, 64 * 1024);
    try {
      const result = await toolOnboarding.testConnector(input);
      json(res, { result, view: toolOnboarding.view() });
      return true;
    } catch (err) {
      throw new ApiError(400, "onboarding_test_error", err instanceof Error ? err.message : "Could not test connector.");
    }
  }
  if (id === "tool-onboarding-onboard" && method === "POST" && toolOnboarding) {
    const input = await body(req, onboardConnectorInputSchema, 64 * 1024);
    try {
      const connector = toolOnboarding.onboard(input, requireOperator());
      json(res, { connector, view: toolOnboarding.view() }, 201);
      return true;
    } catch (err) {
      throw new ApiError(400, "onboarding_error", err instanceof Error ? err.message : "Could not onboard connector.");
    }
  }
  if (id === "tool-onboarding-delete" && method === "POST" && toolOnboarding) {
    const { connectorId, domainId } = await body(
      req,
      z.object({ connectorId: z.string().trim().min(1).max(80), domainId: domainPackIdSchema.default("wealth") }).strict(),
      4 * 1024,
    );
    const deleted = toolOnboarding.deleteConnector(connectorId, domainId, requireOperator());
    json(res, { deleted, view: toolOnboarding.view() });
    return true;
  }
  if (id === "tool-onboarding-reset-circuit" && method === "POST" && toolOnboarding) {
    const { connectorId } = await body(
      req,
      z.object({ connectorId: z.string().trim().min(1).max(80) }).strict(),
      4 * 1024,
    );
    const reset = toolOnboarding.resetCircuit(connectorId);
    json(res, { ...reset, view: toolOnboarding.view() });
    return true;
  }
  // ── Saved @Agents Studio (create, edit, test, delete governed @handle agents) ──
  if (id === "agents" && method === "GET" && customAgents) {
    json(res, customAgents.buildStudioView());
    return true;
  }
  if (id === "agents-save" && method === "POST" && customAgents) {
    const input = await body(req, saveAgentInputSchema, 64 * 1024);
    try {
      const agent = customAgents.saveAgent(input, requireOperator());
      json(res, { agent, view: customAgents.buildStudioView() }, 201);
    } catch (err) {
      throw new ApiError(400, "agent_save_failed", err instanceof Error ? err.message : "Could not save agent.");
    }
    return true;
  }
  if (id === "agents-delete" && method === "POST" && customAgents) {
    const { idOrHandle } = await body(
      req,
      z.object({ idOrHandle: z.string().trim().min(1).max(80) }).strict(),
      4 * 1024,
    );
    const deleted = customAgents.deleteAgent(idOrHandle, requireOperator());
    json(res, { deleted, view: customAgents.buildStudioView() });
    return true;
  }
  if (id === "agents-test" && method === "POST" && customAgents) {
    const input = await body(req, testAgentInputSchema, 64 * 1024);
    const target = input.draft
      ? {
          ...input.draft,
          id: input.draft.id ?? `draft_${input.draft.handle}`,
          builtin: false,
          version: 1,
          createdAt: new Date(now()).toISOString(),
          updatedAt: new Date(now()).toISOString(),
          updatedBy: requireOperator(),
        }
      : input.agentId
        ? (customAgents.getById(input.agentId) ?? customAgents.getByHandle(input.agentId))
        : undefined;
    if (!target) {
      throw new ApiError(404, "agent_not_found", "Select or draft an agent to test.");
    }
    const outcome = await customAgents.executeAgentTurn({
      agent: target,
      prompt: input.prompt,
      personaId: input.personaId,
      audience: input.audience,
      actorName: requireOperator(),
    });
    json(res, {
      ok: !outcome.invokedAgent.accessDeniedNotice,
      replyText: outcome.replyText,
      invokedAgent: outcome.invokedAgent,
      latencyMs: outcome.latencyMs,
    });
    return true;
  }
  if (id === "golden-evals" && method === "GET" && goldenEvals) {
    requireOperator();
    json(res, goldenEvals.view());
    return true;
  }
  if (id === "golden-evals" && method === "POST" && goldenEvals) {
    requireOperator();
    const input = await body(req, goldenEvalInputSchema, 32 * 1024);
    json(res, goldenEvals.upsert(input));
    return true;
  }
  if (id === "golden-evals-delete" && method === "POST" && goldenEvals) {
    requireOperator();
    const { id: caseId } = await body(req, z.object({ id: z.string().trim().min(1).max(64) }).strict(), 4 * 1024);
    json(res, { cases: goldenEvals.remove(caseId), view: goldenEvals.view() });
    return true;
  }
  if (id === "golden-evals-run" && method === "POST" && goldenEvals) {
    requireOperator();
    const input = await body(req, goldenEvalRunRequestSchema, 4 * 1024).catch(() => ({ caseId: undefined }));
    json(res, await goldenEvals.runSuite({ selfServicePzn, customAgents }, input.caseId));
    return true;
  }
  if (id === "agent-triggers" && method === "GET" && agentTriggers) {
    requireOperator();
    json(res, agentTriggers.view());
    return true;
  }
  if (id === "agent-triggers" && method === "POST" && agentTriggers) {
    requireOperator();
    const input = await body(req, agentTriggerInputSchema, 32 * 1024);
    json(res, agentTriggers.upsert(input));
    return true;
  }
  if (id === "agent-triggers-delete" && method === "POST" && agentTriggers) {
    requireOperator();
    const { id: triggerId } = await body(req, z.object({ id: z.string().trim().min(1).max(64) }).strict(), 4 * 1024);
    json(res, { view: agentTriggers.remove(triggerId) });
    return true;
  }
  if (id === "agent-triggers-run" && method === "POST" && agentTriggers) {
    requireOperator();
    const { id: triggerId, ...payload } = await body(
      req,
      triggerWebhookBodySchema.extend({ id: z.string().trim().min(1).max(80) }).strict(),
      32 * 1024,
    );
    try {
      json(res, await agentTriggers.fireTrigger(triggerId, { customAgents, proactiveStore }, payload));
      return true;
    } catch (err) {
      throw new ApiError(404, "trigger_not_found", err instanceof Error ? err.message : "Trigger not found.");
    }
  }
  if (id === "ts-pack" && method === "GET") {
    requireOperator();
    if (runtime) {
      json(res, await runtime.describeTsToolPack());
      return true;
    }
    const setup = store.toolSetup("wealth");
    const tsConfig = { ...defaultTsPackConfig, ...(setup.tsConfig ?? {}) };
    const provider = recommendationRegistry.primaryEligibilityProvider("wealth");
    const adapter = adapterFromRecommendationProvider(provider, { state: { scenarioId: demo.defaultScenarioId, ordinal: 1 }, overrides: setup.treatmentOverrides, ccreRules: setup.ccreRules, suppressOnEvents: tsConfig.suppressOnEvents });
    const catalog = await adapter.listContexts(AbortSignal.timeout(5000));
    json(res, {
      providerId: provider?.id ?? "none",
      providerLabel: provider?.label ?? "No Recommendation Provider Registered",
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
      topics: catalog.contexts.map((c) => ({ contextId: c.contextId, displayName: c.displayName, description: c.description })),
      tools: [
        { stage: 1, role: "Topic Provider", key: "catalog", toolRef: `${sfieldTools.catalog.id}@${toolVersion}`, label: sfieldTools.catalog.label, description: sfieldTools.catalog.description, effect: "read", optional: false, enabled: setup.enabled.catalog },
        { stage: 2, role: "Recommendation & Resolution Provider", key: "selection", toolRef: `${sfieldTools.selection.id}@2.1.0`, label: sfieldTools.selection.label, description: sfieldTools.selection.description, effect: "read", optional: false, enabled: setup.enabled.selection },
        { stage: 3, role: "Outcome & Suppression Provider", key: "outcome", toolRef: `${sfieldTools.outcome.id}@${toolVersion}`, label: sfieldTools.outcome.label, description: sfieldTools.outcome.description, effect: "write", optional: false, enabled: setup.enabled.outcome ?? true },
      ],
      optionalTools: [
        { stage: 0, role: "Optional Advisory · Topic Propensity", key: "propensity", toolRef: `${sfieldTools.propensity.id}@${toolVersion}`, label: sfieldTools.propensity.label, description: sfieldTools.propensity.description, effect: "read", optional: true, enabled: setup.enabled.propensity },
      ],
      recentOutcomes: listTsOutcomes().slice(0, 15),
    });
    return true;
  }
  if (id === "ts-pack-config" && method === "POST") {
    requireOperator();
    const patch = await body(
      req,
      z.object({
        topicProviderEnabled: z.boolean().optional(),
        recommendationProviderEnabled: z.boolean().optional(),
        outcomeProviderEnabled: z.boolean().optional(),
        propensityEnabled: z.boolean().optional(),
        contentResolutionMode: tsContentResolutionModeSchema.optional(),
        suppressOnEvents: z.array(tsSuppressEventSchema).max(4).optional(),
        remoteEndpoint: z.string().trim().max(300).optional(),
        sessionBootstrapMode: tsSessionBootstrapModeSchema.optional(),
        customerFilteredCatalog: z.boolean().optional(),
        enforceAllowedTools: z.boolean().optional(),
        outputClaimVerification: tsOutputClaimVerificationModeSchema.optional(),
        recordImpressions: z.boolean().optional(),
      }).strict(),
      16 * 1024,
    );
    const currentSetup = store.toolSetup("wealth");
    const prevCfg = { ...defaultTsPackConfig, ...(currentSetup.tsConfig ?? {}) };
    const nextRemote = patch.remoteEndpoint !== undefined ? patch.remoteEndpoint.trim() : prevCfg.remoteEndpoint;
    if (nextRemote && !/^https?:\/\//i.test(nextRemote)) {
      throw new ApiError(400, "invalid_remote_endpoint", "Remote provider endpoint must start with http:// or https://");
    }
    const nextSetup = {
      ...currentSetup,
      enabled: {
        ...currentSetup.enabled,
        ...(patch.topicProviderEnabled !== undefined ? { catalog: patch.topicProviderEnabled } : {}),
        ...(patch.recommendationProviderEnabled !== undefined ? { selection: patch.recommendationProviderEnabled } : {}),
        ...(patch.outcomeProviderEnabled !== undefined ? { outcome: patch.outcomeProviderEnabled } : {}),
        ...(patch.propensityEnabled !== undefined ? { propensity: patch.propensityEnabled } : {}),
      },
      tsConfig: {
        contentResolutionMode: patch.contentResolutionMode ?? prevCfg.contentResolutionMode,
        suppressOnEvents: patch.suppressOnEvents ?? prevCfg.suppressOnEvents,
        sessionBootstrapMode: patch.sessionBootstrapMode ?? prevCfg.sessionBootstrapMode,
        customerFilteredCatalog: patch.customerFilteredCatalog ?? prevCfg.customerFilteredCatalog,
        enforceAllowedTools: patch.enforceAllowedTools ?? prevCfg.enforceAllowedTools,
        outputClaimVerification: patch.outputClaimVerification ?? prevCfg.outputClaimVerification,
        recordImpressions: patch.recordImpressions ?? prevCfg.recordImpressions,
        ...(nextRemote ? { remoteEndpoint: nextRemote } : {}),
      },
    };
    store.saveToolSetup("wealth", nextSetup);
    if (runtime) {
      json(res, await runtime.describeTsToolPack());
      return true;
    }
    json(res, { saved: true, config: nextSetup.tsConfig });
    return true;
  }
  if (id === "ts-outcome" && method === "POST") {
    const actor = requireOperator();
    const event = await body(req, treatmentOutcomeEventSchema, 16 * 1024);
    try {
      if (runtime) {
        const outcome = await runtime.recordTreatmentOutcome(actor, event);
        json(res, {
          outcome,
          pack: await runtime.describeTsToolPack(),
        });
        return true;
      }
      const provider = recommendationRegistry.primaryEligibilityProvider("wealth");
      const adapter = adapterFromRecommendationProvider(provider, { state: { scenarioId: demo.defaultScenarioId, ordinal: 1 } });
      const recorded = await adapter.recordOutcome(event, AbortSignal.timeout(5000));
      json(res, {
        outcome: { ...recorded, sfieldRunId: "local_adapter", toolRef: `${sfieldTools.outcome.id}@${toolVersion}` },
        pack: { recentOutcomes: listTsOutcomes().slice(0, 15) },
      });
      return true;
    } catch (err) {
      throw new ApiError(400, "ts_outcome_error", err instanceof Error ? err.message : "Could not record TS outcome.");
    }
  }
  if (id === "senergy" && method === "GET") {
    requireOperator();
    if (!senergy) throw new ApiError(503, "senergy_unavailable", "senergy metering engine is not initialized.");
    const tenantFilter = url.searchParams.get("tenant")?.trim() || undefined;
    json(res, senergy.summarize(tenantFilter));
    return true;
  }
  if (id === "senergy-config" && method === "POST") {
    requireOperator();
    if (!senergy) throw new ApiError(503, "senergy_unavailable", "senergy metering engine is not initialized.");
    const patch = await body(req, z.object({ enforcementMode: senergyEnforcementModeSchema }).strict(), 8 * 1024);
    senergy.updateConfig(patch);
    json(res, senergy.summarize());
    return true;
  }
  if (id === "senergy-policy" && method === "POST") {
    requireOperator();
    if (!senergy) throw new ApiError(503, "senergy_unavailable", "senergy metering engine is not initialized.");
    const policy = await body(req, senergyBudgetPolicySchema, 16 * 1024);
    senergy.upsertPolicy(policy);
    json(res, senergy.summarize());
    return true;
  }
  if (id === "senergy-policy-delete" && method === "POST") {
    requireOperator();
    if (!senergy) throw new ApiError(503, "senergy_unavailable", "senergy metering engine is not initialized.");
    const { id: policyId } = await body(req, z.object({ id: z.string().trim().min(1).max(80) }).strict(), 4 * 1024);
    const deleted = senergy.deletePolicy(policyId);
    if (!deleted) throw new ApiError(400, "policy_delete_denied", "Cannot delete the default fallback policy or unknown policy.");
    json(res, senergy.summarize());
    return true;
  }
  if (id === "senergy-simulate" && method === "POST") {
    requireOperator();
    if (!senergy) throw new ApiError(503, "senergy_unavailable", "senergy metering engine is not initialized.");
    const input = await body(
      req,
      z.object({
        tenantId: z.string().trim().min(1).max(64).default("brokerage"),
        userId: z.string().trim().min(1).max(120),
        mid: z.string().trim().max(80).optional(),
        model: z.string().trim().max(120).optional(),
        stage: senergyStageSchema.optional(),
        inputTokens: z.number().int().min(0).max(500_000).default(1200),
        outputTokens: z.number().int().min(0).max(500_000).default(600),
      }).strict(),
      8 * 1024,
    );
    const check = senergy.checkQuota({
      tenantId: input.tenantId,
      userId: input.userId,
      mid: input.mid,
      estimatedTokens: input.inputTokens + input.outputTokens,
      model: input.model,
    });
    const event = senergy.recordUsage({
      tenantId: input.tenantId,
      userId: input.userId,
      mid: input.mid,
      model: input.model,
      stage: input.stage ?? "chat",
      inputTokens: input.inputTokens,
      outputTokens: check.allowed ? input.outputTokens : 0,
      outcome: check.allowed ? (check.action === "warn" ? "warned" : "allowed") : "denied",
    });
    json(res, { check, event, summary: senergy.summarize() });
    return true;
  }
  if (id === "senergy-reset" && method === "POST") {
    requireOperator();
    if (!senergy) throw new ApiError(503, "senergy_unavailable", "senergy metering engine is not initialized.");
    const payload = await body(req, z.object({ subjectId: z.string().trim().max(120).optional() }).strict(), 4 * 1024);
    const reset = senergy.resetUsage(payload.subjectId);
    json(res, { ...reset, summary: senergy.summarize() });
    return true;
  }
  if (id === "sevolve" && method === "GET") {
    requireOperator();
    if (!sevolve) throw new ApiError(503, "sevolve_unavailable", "sevolve homeostasis engine is not initialized.");
    const snapshot = collectSevolveSnapshot({ store, senergy, goldenEvals, sphotonCatalog });
    json(res, { state: sevolve.getState(snapshot), snapshot });
    return true;
  }
  if (id === "sevolve-config" && method === "POST") {
    requireOperator();
    if (!sevolve) throw new ApiError(503, "sevolve_unavailable", "sevolve homeostasis engine is not initialized.");
    const patch = await body(
      req,
      z.object({
        mode: sevolveModeSchema.optional(),
        intervalSeconds: z.number().int().min(15).max(86_400).optional(),
        minGoldenPassRatePct: z.number().min(50).max(100).optional(),
      }).strict(),
      8 * 1024,
    );
    sevolve.updateConfig(patch);
    const snapshot = collectSevolveSnapshot({ store, senergy, goldenEvals, sphotonCatalog });
    json(res, { state: sevolve.getState(snapshot), snapshot });
    return true;
  }
  if (id === "sevolve-cycle" && method === "POST") {
    requireOperator();
    if (!sevolve) throw new ApiError(503, "sevolve_unavailable", "sevolve homeostasis engine is not initialized.");
    const bridgeDeps = { store, senergy, goldenEvals, sphotonCatalog };
    const snapshot = collectSevolveSnapshot(bridgeDeps);
    const executor = createSevolveExecutor(bridgeDeps);
    const result = await sevolve.runCycle(snapshot, "manual", executor);
    const afterSnapshot = collectSevolveSnapshot(bridgeDeps);
    json(res, {
      cycle: result.cycle,
      generated: result.generated,
      state: sevolve.getState(afterSnapshot),
      snapshot: afterSnapshot,
    });
    return true;
  }
  if (id === "sevolve-action" && method === "POST") {
    const actor = requireOperator();
    if (!sevolve) throw new ApiError(503, "sevolve_unavailable", "sevolve homeostasis engine is not initialized.");
    const { id: proposalId, action } = await body(
      req,
      z.object({
        id: z.string().trim().min(1).max(100),
        action: z.enum(["apply", "reject", "rollback"]),
      }).strict(),
      8 * 1024,
    );
    const bridgeDeps = { store, senergy, goldenEvals, sphotonCatalog };
    const executor = createSevolveExecutor(bridgeDeps);
    try {
      const proposal = action === "apply"
        ? await sevolve.applyProposal(proposalId, actor, executor)
        : action === "rollback"
          ? await sevolve.rollbackProposal(proposalId, actor, executor)
          : sevolve.rejectProposal(proposalId, actor);
      const afterSnapshot = collectSevolveSnapshot(bridgeDeps);
      json(res, { proposal, state: sevolve.getState(afterSnapshot), snapshot: afterSnapshot });
      return true;
    } catch (err) {
      throw new ApiError(400, "sevolve_action_error", err instanceof Error ? err.message : "Could not process evolution proposal.");
    }
  }
  if (id === "workflow-grammar" && method === "GET") {
    requireOperator();
    json(res, {
      grammarVersion: SFIELD_WORKFLOW_GRAMMAR_VERSION,
      schema: sfieldWorkflowJsonSchema,
    });
    return true;
  }
  if (id === "workflow-copilot" && method === "POST") {
    requireOperator();
    const request = await body(req, workflowCopilotRequestSchema, 128 * 1024);
    try {
      const result = await runWorkflowCopilot({
        request,
        availableSources: sphotonCatalog.listWorkflowSourceTools(),
        gateway,
        dataDir,
      });
      json(res, result);
      return true;
    } catch (err) {
      throw new ApiError(400, "workflow_copilot_error", err instanceof Error ? err.message : "Could not synthesize workflow.");
    }
  }
  if (id === "workflow-sources" && method === "GET") {
    requireOperator();
    json(res, {
      sources: sphotonCatalog.listWorkflowSourceTools(),
      exposedWorkflowTools: workflowEngine.describeSmassWorkflowTools(),
      view: workflowEngine.view(),
    });
    return true;
  }
  if (id === "workflow-pipeline-save" && method === "POST") {
    requireOperator();
    const input = await body(req, workflowDefinitionUpsertSchema, 128 * 1024);
    const view = workflowEngine.upsertDefinition(input);
    json(res, {
      view,
      exposedWorkflowTools: workflowEngine.describeSmassWorkflowTools(),
    });
    return true;
  }
  if (id === "workflow-pipeline-run" && method === "POST") {
    requireOperator();
    const input = await body(
      req,
      z.object({
        workflowId: z.string().trim().min(1).max(64),
        domainId: domainPackIdSchema.optional(),
        personaId: z.string().trim().max(64).optional(),
        inputs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      }).strict(),
      32 * 1024,
    );
    try {
      const result = await workflowEngine.executeDataPipeline(
        input.workflowId,
        {
          tenantId: serverTenantId,
          domainId: input.domainId ?? "wealth",
          principalId: requireOperator(),
          customerId: input.personaId ?? "demo-learner",
          mode: "draft_preview",
        },
        input.inputs ?? {},
      );
      json(res, { ...result, view: workflowEngine.view() });
      return true;
    } catch (err) {
      throw new ApiError(400, "workflow_pipeline_error", err instanceof Error ? err.message : "Could not execute data pipeline.");
    }
  }
  if (id === "system-copilot" && method === "POST") {
    const { message } = await body(req, systemCopilotRequestSchema, 16 * 1024);
    try {
      json(
        res,
        await handleSystemCopilotMessageAsync(message, {
          systemConfig,
          sphotonCatalog,
          integrationTasks,
          mcpExposure,
          operatorName: requireOperator(),
          buildLineage: () => getCapabilityLineage(),
          dispatcher: approvalDispatcher,
          identityRbac,
          secretVault,
          approvalStore,
          goalStore,
          opsStore,
          salesStore,
          writeAudit,
          toolOnboarding,
          customAgents,
          origin,
          gateway,
          dataDir,
        }),
      );
      return true;
    } catch (err) {
      throw new ApiError(400, "system_copilot_error", err instanceof Error ? err.message : "Could not process system config request.");
    }
  }

  return false;
}
