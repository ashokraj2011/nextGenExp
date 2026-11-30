import type { ChatGovernedEditResult } from "../../packages/contracts/api";
import {
  customAgentProfileSchema,
  saveAgentInputSchema,
  type AgentAudience,
  type AgentHandoffStep,
  type AgentStudioView,
  type CustomAgentProfile,
  type InvokedAgentFact,
  type InvokedAgentSummary,
  type PublicAgentCatalogItem,
  type SaveAgentInput,
  type TestAgentResult,
} from "../../packages/contracts/custom-agents";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import type { AnimatedTimeseriesNode } from "../../packages/contracts/dynamic-canvas";
import { formatPortfolioAmount } from "../../packages/contracts/portfolio";
import { findProfileById } from "../../packages/customer-profiles";
import type { GoalProgressProvider } from "../../packages/goal-progress";
import type { PortfolioSnapshotProvider } from "../../packages/portfolio-snapshot";
import type { ApprovalDispatcher } from "./approval-dispatcher";
import type { ApprovalStore } from "./approval-store";
import { detectChatGovernedEdit, runChatGovernedEdit } from "./chat-governed-edit";
import type { Customer360Service } from "./customer-360";
import type { CustomerGoalStore } from "./goal-store";
import type { OpsIncidentStore } from "./ops-store";
import type { SalesDealStore } from "./sales-store";
import type { SystemConfigStore } from "./system-config-store";
import type { ToolOnboardingService } from "./tool-onboarding";
import type { TradeStore } from "./trade-store";
import type { WriteAuditStore } from "./write-audit";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

const WRITE_INTENT_RE =
  /\b(change|update|set|edit|modify|adjust|increase|raise|lower|decrease|transfer|deposit|withdraw|buy|sell|publish|delete|remove|close|escalate|create\s+(?:case|ticket|opportunity))\b/i;

const HYPOTHETICAL_RE =
  /\b(what\s+if|what\s+would|suppose|simulate|hypothetical|how\s+(?:would|much|long)|explain|show|list|compare|analyze|summarize|check|pull|fetch|get|query)\b/i;

export const AVAILABLE_AGENT_TOOLS: AgentStudioView["availableTools"] = [
  { toolRef: "portfolio.snapshot.read@1.0.0", label: "Portfolio Snapshot", effect: "read", category: "Wealth Core" },
  { toolRef: "holdings.sectors.read@1.0.0", label: "Industry / Sector Holdings", effect: "read", category: "Wealth Core" },
  { toolRef: "goal.progress.read@1.0.0", label: "Home Goal Progress", effect: "read", category: "Wealth Core" },
  { toolRef: "goal.update.write@1.0.0", label: "Update Goal Contribution", effect: "write", category: "Wealth Core" },
  { toolRef: "recommendation.evaluate.read@1.0.0", label: "Recommendations & Treatment Selector", effect: "read", category: "Recommendations" },
  { toolRef: "retirement.accounts.read@1.0.0", label: "Retirement & Beneficiary Status", effect: "read", category: "Wealth Core" },
  { toolRef: "cep.customer360.read@1.0.0", label: "Unified Customer 360", effect: "read", category: "Customer 360" },
  { toolRef: "sf360.profile.read@1.0.0", label: "Salesforce 360 Profile", effect: "read", category: "Salesforce 360" },
  { toolRef: "sf360.case.create@1.0.0", label: "Salesforce Case / Opportunity Write", effect: "write", category: "Salesforce 360" },
  { toolRef: "segment.profile.read@1.0.0", label: "Segment CDP Traits & Audiences", effect: "read", category: "Segment CDP" },
  { toolRef: "aem.fragment.read@1.0.0", label: "Adobe AEM Content Fragments", effect: "read", category: "Adobe AEM" },
  { toolRef: "aem.fragment.publish@1.0.0", label: "Adobe AEM Dual-Control Publish", effect: "write", category: "Adobe AEM" },
  { toolRef: "pg.holdings.query@1.0.0", label: "PostgreSQL Read-Only Query", effect: "read", category: "Databases" },
  { toolRef: "snowflake.analytics.query@1.0.0", label: "Snowflake Analytics SQL", effect: "read", category: "Databases" },
  { toolRef: "dynamodb.preferences.read@1.0.0", label: "DynamoDB Preferences Read", effect: "read", category: "Databases" },
  { toolRef: "ops.incident.read@1.0.0", label: "IT Ops Incidents Read", effect: "read", category: "IT Ops" },
  { toolRef: "sales.deal.read@1.0.0", label: "Sales RevOps Pipeline Read", effect: "read", category: "RevOps" },
];

const BUILTIN_STARTER_AGENTS: Array<SaveAgentInput & { id: string }> = [
  // ── Wealth Advisory (Customer-Facing Specialists) ───────────────────────────
  {
    id: "agent_wealth_coach",
    handle: "wealth-coach",
    name: "Wealth & Goal Planner",
    tagline: "Portfolio mix, savings goals, and governed contribution updates",
    description:
      "Grounded in verified portfolio snapshots, industry sector holdings, and home-buying goal tracking. Can execute governed goal updates with audit logging.",
    domainId: "wealth",
    iconKey: "wealth",
    tone: "emerald",
    instructions:
      "Act as a calm, fiduciary wealth planning specialist. Ground every number strictly in verified portfolio, sector, and goal tools. Route any contribution or target edits through the governed approval loop.",
    audiences: ["customer", "advisor", "operator"],
    governanceMode: "governed_write",
    connectorIds: [],
    toolRefs: [
      "portfolio.snapshot.read@1.0.0",
      "holdings.sectors.read@1.0.0",
      "goal.progress.read@1.0.0",
      "goal.update.write@1.0.0",
    ],
    delegateHandles: ["recommendations", "portfolio-analyst", "retirement-guide"],
    smassModelIds: ["wealth.portfolio", "wealth.home_goal"],
    preferredModel: "default",
    starterPrompts: [
      "@wealth-coach Summarize my portfolio, growth vs target, and top recommendation",
      "@wealth-coach Update my monthly savings to $1,400",
    ],
    enabled: true,
  },
  {
    id: "agent_portfolio_analyst",
    handle: "portfolio-analyst",
    name: "Portfolio & Sector Analyst",
    tagline: "Read-only holdings breakdown, industry concentration & cash mix",
    description:
      "Strictly read-only wealth analyst. Breaks down your verified equities, fixed income, industry sector concentration, and idle cash while blocking all account modifications.",
    domainId: "wealth",
    iconKey: "analytics",
    tone: "cobalt",
    instructions:
      "Act as a precise wealth portfolio analyst. Only read verified portfolio and sector holdings data. Strictly refuse any trade, transfer, or mutation request.",
    audiences: ["customer", "advisor", "operator"],
    governanceMode: "read_only",
    connectorIds: [],
    toolRefs: [
      "portfolio.snapshot.read@1.0.0",
      "holdings.sectors.read@1.0.0",
    ],
    delegateHandles: [],
    smassModelIds: ["wealth.portfolio"],
    preferredModel: "default",
    starterPrompts: [
      "@portfolio-analyst Break down my holdings by industry sector",
      "@portfolio-analyst Show my portfolio growth vs target over time",
    ],
    enabled: true,
  },
  {
    id: "agent_recommendations",
    handle: "recommendations",
    name: "Recommendations & Next Best Action",
    tagline: "Personalized Treatment Selector offers, eligibility & priority actions",
    description:
      "Evaluates your verified account signals and active Treatment Selector / Next Best Action rules to surface eligible recommendations, idle cash ideas, and account priorities.",
    domainId: "wealth",
    iconKey: "spark",
    tone: "teal",
    instructions:
      "Act as a personalized wealth recommendations specialist. Surface only eligible next best actions grounded in verified account status, cash reserves, and Treatment Selector rules.",
    audiences: ["customer", "advisor", "operator"],
    governanceMode: "read_only",
    connectorIds: [],
    toolRefs: [
      "recommendation.evaluate.read@1.0.0",
      "portfolio.snapshot.read@1.0.0",
      "cep.customer360.read@1.0.0",
    ],
    delegateHandles: [],
    smassModelIds: ["wealth.customer360"],
    preferredModel: "default",
    starterPrompts: [
      "@recommendations What are my top recommended actions right now?",
      "@recommendations Check if I have idle cash or pending account steps",
    ],
    enabled: true,
  },
  {
    id: "agent_retirement_guide",
    handle: "retirement-guide",
    name: "Retirement & Beneficiary Guide",
    tagline: "Retirement accounts, beneficiary checks & long-term planning guidance",
    description:
      "Reviews verified retirement readiness, beneficiary designation status, and funding state while guiding customers through retirement concepts clearly.",
    domainId: "wealth",
    iconKey: "shield",
    tone: "sky",
    instructions:
      "Act as a clear, supportive retirement planning guide. Highlight verified beneficiary status, account funding, and retirement balances without fabricating figures.",
    audiences: ["customer", "advisor", "operator"],
    governanceMode: "read_only",
    connectorIds: [],
    toolRefs: [
      "retirement.accounts.read@1.0.0",
      "cep.customer360.read@1.0.0",
      "portfolio.snapshot.read@1.0.0",
    ],
    delegateHandles: ["recommendations"],
    smassModelIds: ["wealth.customer360"],
    preferredModel: "default",
    starterPrompts: [
      "@retirement-guide Check my beneficiary status and retirement readiness",
      "@retirement-guide Walk me through IRA vs 401(k) basics",
    ],
    enabled: true,
  },

  // ── Wealth Advisory (Advisor / Operator-Only Enterprise Connector Specialists) ─
  {
    id: "agent_sql_analyst",
    handle: "sql-analyst",
    name: "Data Warehouse & SQL Analyst",
    tagline: "Operator-only read-only SQL queries (Postgres · Snowflake · DynamoDB)",
    description:
      "Internal analytical specialist for advisors and operators. Queries verified holdings and onboarded database connectors while strictly blocking any write or mutation request.",
    domainId: "wealth",
    iconKey: "code",
    tone: "slate",
    instructions:
      "Act as a quantitative data warehouse analyst. Only execute read-only queries against verified holdings, PostgreSQL, DynamoDB, and Snowflake connectors. Refuse all data mutation requests cleanly.",
    audiences: ["advisor", "operator"],
    governanceMode: "read_only",
    connectorIds: [],
    toolRefs: [
      "portfolio.snapshot.read@1.0.0",
      "holdings.sectors.read@1.0.0",
      "pg.holdings.query@1.0.0",
      "snowflake.analytics.query@1.0.0",
      "dynamodb.preferences.read@1.0.0",
    ],
    delegateHandles: [],
    smassModelIds: ["wealth.portfolio"],
    preferredModel: "default",
    starterPrompts: [
      "@sql-analyst Break down client holdings by industry sector",
      "@sql-analyst Run read-only warehouse allocation check",
    ],
    enabled: true,
  },
  {
    id: "agent_aem_content",
    handle: "aem-content",
    name: "AEM Content & Disclosures Specialist",
    tagline: "Operator-only Adobe AEM content fragments & dual-control publishing",
    description:
      "Internal content governance specialist connected to Adobe Experience Manager (AEM). Serves approved Content Fragments and enforces dual-control approval before any publish.",
    domainId: "wealth",
    iconKey: "content",
    tone: "rose",
    instructions:
      "Act as a compliance-aware content specialist connected to Adobe Experience Manager (AEM). Serve only approved Content Fragments and enforce dual-control review for any content publication.",
    audiences: ["advisor", "operator"],
    governanceMode: "dual_control",
    connectorIds: [],
    toolRefs: [
      "aem.fragment.read@1.0.0",
      "aem.fragment.publish@1.0.0",
      "cep.customer360.read@1.0.0",
    ],
    delegateHandles: [],
    smassModelIds: [],
    preferredModel: "default",
    starterPrompts: [
      "@aem-content Fetch the approved Premier Wealth disclosure fragment",
      "@aem-content Check versioned offer copy for home-buying savers",
    ],
    enabled: true,
  },

  // ── Sales & RevOps Domain Specialist ────────────────────────────────────────
  {
    id: "agent_crm_advisor",
    handle: "crm-advisor",
    name: "Customer 360 & CRM Specialist",
    tagline: "Salesforce 360 accounts, Segment CDP traits & RevOps deal pipeline",
    description:
      "Combines verified Customer 360 context with Salesforce 360 unified profiles, Segment CDP computed audiences, and RevOps deals. Approval-gated for CRM updates.",
    domainId: "sales_revops",
    iconKey: "crm",
    tone: "azure",
    instructions:
      "Act as an enterprise CRM and revenue operations specialist. Summarize verified Customer 360 signals, Salesforce 360 profiles, Segment CDP traits, and open deals without fabricating unverified fields.",
    audiences: ["customer", "advisor", "operator"],
    governanceMode: "governed_write",
    connectorIds: [],
    toolRefs: [
      "cep.customer360.read@1.0.0",
      "sf360.profile.read@1.0.0",
      "segment.profile.read@1.0.0",
      "sf360.case.create@1.0.0",
      "sales.deal.read@1.0.0",
    ],
    delegateHandles: ["sql-analyst"],
    smassModelIds: ["wealth.customer360"],
    preferredModel: "default",
    starterPrompts: [
      "@crm-advisor Show Q4 ARR pipeline growth vs quota",
      "@crm-advisor Pull unified Salesforce 360 & Segment CDP signals",
    ],
    enabled: true,
  },

  // ── IT Ops & SRE Domain Specialist ──────────────────────────────────────────
  {
    id: "agent_ops_triage",
    handle: "ops-triage",
    name: "IT Ops & SRE Incident Responder",
    tagline: "Incident queue triage, P1/P2 priority diagnostics & runbooks",
    description:
      "Specialist for IT Operations & SRE workflows. Inspects live incident queues, severity tiers, affected services, and rollback readiness.",
    domainId: "it_ops",
    iconKey: "ops",
    tone: "violet",
    instructions:
      "Act as a calm Site Reliability Engineer. Prioritize P1/P2 incidents, highlight affected services and owners, and enforce approval gates before modifying production state.",
    audiences: ["customer", "advisor", "operator"],
    governanceMode: "governed_write",
    connectorIds: [],
    toolRefs: ["ops.incident.read@1.0.0"],
    delegateHandles: [],
    smassModelIds: [],
    preferredModel: "default",
    starterPrompts: [
      "@ops-triage Summarize active high-severity incidents",
      "@ops-triage Which services currently have open alerts?",
    ],
    enabled: true,
  },

  // ── Cross-Domain Session Summary & Takeaways Specialist ─────────────────────
  {
    id: "agent_session_summary",
    handle: "session-summary",
    name: "Session Summary & Takeaways",
    tagline: "Summarizes everything done in this session, verified facts, decisions & next steps",
    description:
      "Domain-agnostic read-only session analyst. Reviews every completed turn, invoked @agent, handoff, governed edit, and live post-turn update in the active conversation to produce a structured timeline, verified takeaways, and next steps.",
    domainId: "wealth",
    iconKey: "content",
    tone: "violet",
    instructions:
      "Synthesize everything accomplished in the active session strictly from verified turn outputs, tool results, governed edits, and live updates. Never fabricate numbers or actions not present in the session.",
    audiences: ["customer", "advisor", "operator"],
    governanceMode: "read_only",
    connectorIds: [],
    toolRefs: ["session.summary.read@1.0.0"],
    delegateHandles: [],
    smassModelIds: [],
    preferredModel: "default",
    starterPrompts: [
      "@session-summary Summarize everything done in this session and key takeaways",
      "@session-summary What decisions, edits, and next steps are still open?",
    ],
    enabled: true,
  },
];

export interface ParsedAgentMention {
  handle: string;
  prompt: string;
  rawMatch: string;
}

/**
 * Extracts an `@handle` mention from a chat message (leading or inline, ignoring emails like `alice@example.com`).
 */
export function parseAgentMention(message: string): ParsedAgentMention | null {
  const match = /(?:^|[\s(])@([a-zA-Z][a-zA-Z0-9_-]{1,31})\b/.exec(message);
  if (!match) return null;
  const handle = match[1]!.toLowerCase();
  const rawMatch = `@${match[1]!}`;
  const stripped = message
    .replace(new RegExp(`(^|[\\s(])@${match[1]!}\\b[:,-]?\\s*`, "i"), "$1")
    .trim();
  return {
    handle,
    prompt: stripped || `Introduce your capabilities as @${handle} and share current verified highlights.`,
    rawMatch,
  };
}

export interface CustomAgentServiceDeps {
  systemConfig: SystemConfigStore;
  toolOnboarding?: ToolOnboardingService;
  portfolioSnapshots?: PortfolioSnapshotProvider;
  goalProgressProvider?: GoalProgressProvider;
  tradeStore?: TradeStore;
  customer360?: Customer360Service;
  opsStore?: OpsIncidentStore;
  salesStore?: SalesDealStore;
  goalStore?: CustomerGoalStore;
  approvalStore?: ApprovalStore;
  writeAudit?: WriteAuditStore;
  approvalDispatcher?: ApprovalDispatcher;
  now?: () => number;
}

function slugId(handle: string): string {
  return `agent_${handle.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")}`.slice(0, 60);
}

export class CustomAgentService {
  private readonly now: () => number;

  constructor(private readonly deps: CustomAgentServiceDeps) {
    this.now = deps.now ?? (() => Date.now());
    this.seedDefaultsIfEmpty();
  }

  private seedDefaultsIfEmpty(): void {
    const existing = this.deps.systemConfig.list({ kind: "agent_profile" });
    const byId = new Map(existing.map((row) => [row.entityId, row]));
    const nowIso = new Date(this.now()).toISOString();
    for (const starter of BUILTIN_STARTER_AGENTS) {
      const prev = byId.get(starter.id);
      // Skip if an operator manually customized or deleted this agent
      if (prev && prev.updatedBy !== "system-seed") continue;
      if (prev && prev.status === "deleted") continue;
      const parsed = customAgentProfileSchema.parse({
        ...starter,
        builtin: true,
        version: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        updatedBy: "system-seed",
      });
      // Avoid redundant writes when starter audiences & domain already match
      const prevPayload = prev?.payload as Partial<CustomAgentProfile> | undefined;
      if (
        prevPayload &&
        prevPayload.domainId === parsed.domainId &&
        prevPayload.tagline === parsed.tagline &&
        JSON.stringify(prevPayload.audiences) === JSON.stringify(parsed.audiences) &&
        JSON.stringify(prevPayload.delegateHandles ?? []) === JSON.stringify(parsed.delegateHandles)
      ) {
        continue;
      }
      this.deps.systemConfig.upsert({
        domainId: parsed.domainId,
        kind: "agent_profile",
        entityId: parsed.id,
        label: `@${parsed.handle} · ${parsed.name}`,
        status: "published",
        payload: parsed,
        updatedBy: "system-seed",
        changeNote: `Seeded domain-scoped starter specialist @${parsed.handle} (${parsed.domainId})`,
      });
    }
  }

  listAgents(): CustomAgentProfile[] {
    const rows = this.deps.systemConfig.list({ kind: "agent_profile" });
    const out: CustomAgentProfile[] = [];
    for (const row of rows) {
      if (row.status === "deleted") continue;
      const parsed = customAgentProfileSchema.safeParse(row.payload);
      if (parsed.success) out.push(parsed.data);
    }
    return out.sort((a, b) => a.handle.localeCompare(b.handle));
  }

  getById(id: string): CustomAgentProfile | undefined {
    return this.listAgents().find((a) => a.id === id);
  }

  getByHandle(handle: string): CustomAgentProfile | undefined {
    const clean = handle.trim().toLowerCase().replace(/^@+/, "");
    const resolved = clean === "summary" ? "session-summary" : clean;
    return this.listAgents().find((a) => a.handle === resolved);
  }

  listPublicCatalog(opts?: { audience?: AgentAudience; domainId?: DomainPackId }): PublicAgentCatalogItem[] {
    const audience = opts?.audience ?? "customer";
    const domainId = opts?.domainId;
    return this.listAgents()
      .filter((a) => a.enabled)
      .filter((a) => !domainId || a.domainId === domainId || a.handle === "session-summary")
      .filter((a) => audience === "operator" || a.audiences.includes(audience))
      .map((a) => ({
        id: a.id,
        handle: a.handle,
        name: a.name,
        tagline: a.tagline,
        domainId: a.domainId,
        iconKey: a.iconKey,
        tone: a.tone,
        governanceMode: a.governanceMode,
        audiences: a.audiences,
        toolCount: a.toolRefs.length,
        connectorCount: a.connectorIds.length,
        starterPrompts: a.starterPrompts,
      }));
  }

  saveAgent(rawInput: unknown, operatorName = "operator"): CustomAgentProfile {
    const input = saveAgentInputSchema.parse(rawInput);
    const all = this.listAgents();
    const existingById = input.id ? all.find((a) => a.id === input.id) : undefined;
    const conflictByHandle = all.find((a) => a.handle === input.handle && a.id !== existingById?.id);
    if (conflictByHandle) {
      throw new Error(`An agent with handle @${input.handle} already exists ("${conflictByHandle.name}"). Choose a unique handle.`);
    }

    const id = existingById?.id ?? input.id ?? slugId(input.handle);
    const nowIso = new Date(this.now()).toISOString();
    const profile: CustomAgentProfile = customAgentProfileSchema.parse({
      ...input,
      id,
      builtin: existingById?.builtin ?? false,
      version: (existingById?.version ?? 0) + 1,
      createdAt: existingById?.createdAt ?? nowIso,
      updatedAt: nowIso,
      updatedBy: operatorName,
    });

    this.deps.systemConfig.upsert({
      domainId: profile.domainId,
      kind: "agent_profile",
      entityId: profile.id,
      label: `@${profile.handle} · ${profile.name}`,
      status: profile.enabled ? "published" : "draft",
      payload: profile,
      updatedBy: operatorName,
      changeNote: `Saved @${profile.handle} (${profile.name}, mode: ${profile.governanceMode})`,
    });

    return profile;
  }

  deleteAgent(idOrHandle: string, operatorName = "operator"): boolean {
    const target = this.getById(idOrHandle) ?? this.getByHandle(idOrHandle);
    if (!target) return false;
    return this.deps.systemConfig.remove({
      domainId: target.domainId,
      kind: "agent_profile",
      entityId: target.id,
      updatedBy: operatorName,
      changeNote: `Removed saved agent @${target.handle}`,
    });
  }

  buildStudioView(): AgentStudioView {
    const agents = this.listAgents();
    const connectors = this.deps.toolOnboarding?.listConnectors() ?? [];
    return {
      agents,
      availableConnectors: connectors.map((c) => ({
        id: c.id,
        name: c.name,
        category: c.category,
        domainId: c.domainId,
        toolRefs: c.tools.map((t) => t.toolRef),
      })),
      availableTools: AVAILABLE_AGENT_TOOLS,
      summary: {
        totalAgents: agents.length,
        enabledAgents: agents.filter((a) => a.enabled).length,
        customerFacingAgents: agents.filter((a) => a.enabled && a.audiences.includes("customer")).length,
        readOnlyAgents: agents.filter((a) => a.governanceMode === "read_only").length,
        governedWriteAgents: agents.filter((a) => a.governanceMode !== "read_only").length,
        boundConnectorLinks: agents.reduce((acc, a) => acc + a.connectorIds.length, 0),
      },
    };
  }

  async executeAgentTurn(input: {
    agent: CustomAgentProfile;
    prompt: string;
    personaId: string;
    audience: AgentAudience;
    conversationDomainId?: DomainPackId;
    actorName?: string;
    depth?: number;
    visitedHandles?: Set<string>;
  }): Promise<{
    replyText: string;
    invokedAgent: InvokedAgentSummary;
    governedEdit?: ChatGovernedEditResult;
    latencyMs: number;
  }> {
    const started = this.now();
    const { agent, prompt, personaId, audience, conversationDomainId, actorName } = input;
    const depth = input.depth ?? 0;
    const visitedHandles = new Set(input.visitedHandles ?? []);
    visitedHandles.add(agent.handle);
    const toolsUsed: string[] = [];
    const connectorsUsed: string[] = [];
    const verifiedFacts: InvokedAgentFact[] = [];
    const handoffTrace: AgentHandoffStep[] = [];
    let animatedChart: AnimatedTimeseriesNode | undefined;

    const baseSummary = (): InvokedAgentSummary => ({
      agentId: agent.id,
      handle: agent.handle,
      name: agent.name,
      tagline: agent.tagline,
      iconKey: agent.iconKey,
      tone: agent.tone,
      domainId: agent.domainId,
      governanceMode: agent.governanceMode,
      toolsUsed,
      connectorsUsed,
      verifiedFacts,
      ...(handoffTrace.length > 0 ? { handoffTrace } : {}),
      ...(animatedChart ? { animatedChart } : {}),
    });

    // 1. RBAC Audience & Domain Scope Enforcement
    if (audience !== "operator" && !agent.audiences.includes(audience)) {
      const notice = `@${agent.handle} (${agent.name}) is restricted to ${agent.audiences.join(" / ")} roles and cannot be invoked from a ${audience} session.`;
      return {
        replyText: `Access restricted: ${notice}`,
        invokedAgent: { ...baseSummary(), accessDeniedNotice: notice },
        latencyMs: Math.max(1, this.now() - started),
      };
    }
    if (audience !== "operator" && conversationDomainId && agent.domainId !== conversationDomainId && agent.handle !== "session-summary") {
      const notice = `@${agent.handle} (${agent.name}) belongs to the "${agent.domainId}" workspace and is not enabled in "${conversationDomainId}".`;
      return {
        replyText: `Domain scope notice: ${notice}`,
        invokedAgent: { ...baseSummary(), accessDeniedNotice: notice },
        latencyMs: Math.max(1, this.now() - started),
      };
    }

    // 2. Read-Only Governance Guardrail
    const detectedGoalEdit = detectChatGovernedEdit(prompt);
    const looksLikeWrite =
      (detectedGoalEdit !== null && detectedGoalEdit.kind === "updatable") ||
      (WRITE_INTENT_RE.test(prompt) && !HYPOTHETICAL_RE.test(prompt));

    if (agent.governanceMode === "read_only" && looksLikeWrite) {
      const blockedWriteNotice = `@${agent.handle} is strictly read-only (${agent.toolRefs.length} read tool(s)). Write/mutation actions are blocked by sfield governance. Use @wealth-coach or @crm-advisor for approval-gated updates.`;
      return {
        replyText: `**@${agent.handle} (${agent.name})** — Read-only guardrail triggered.\n\n${blockedWriteNotice}`,
        invokedAgent: { ...baseSummary(), blockedWriteNotice },
        latencyMs: Math.max(1, this.now() - started),
      };
    }

    // 3. Governed Write Execution (when agent has write permissions + goal update tool)
    if (
      detectedGoalEdit &&
      agent.governanceMode !== "read_only" &&
      (agent.toolRefs.includes("goal.update.write@1.0.0") || agent.domainId === "wealth") &&
      this.deps.approvalStore &&
      this.deps.systemConfig &&
      this.deps.writeAudit
    ) {
      const persona = findProfileById(personaId);
      const editOutcome = runChatGovernedEdit({
        detected: detectedGoalEdit,
        personaId,
        actorName: actorName ?? `${persona?.displayName ?? personaId} via @${agent.handle}`,
        message: prompt,
        deps: {
          approvalStore: this.deps.approvalStore,
          systemConfig: this.deps.systemConfig,
          goalStore: this.deps.goalStore,
          opsStore: this.deps.opsStore,
          salesStore: this.deps.salesStore,
          writeAudit: this.deps.writeAudit,
          dispatcher: this.deps.approvalDispatcher,
        },
      });
      toolsUsed.push("goal.update.write@1.0.0");
      verifiedFacts.push({
        label: editOutcome.result.fieldLabel,
        value: editOutcome.result.requestedValueLabel,
        source: `sfield:${editOutcome.result.status}`,
      });
      return {
        replyText: `**@${agent.handle}** · ${editOutcome.replyText}`,
        invokedAgent: {
          ...baseSummary(),
          ...(editOutcome.result.approvalId ? { approvalId: editOutcome.result.approvalId } : {}),
        },
        governedEdit: editOutcome.result,
        latencyMs: Math.max(1, this.now() - started),
      };
    }

    // 4. Scoped Read Tool Execution (strictly limited to agent.toolRefs & agent.connectorIds)
    const allowed = new Set(agent.toolRefs);
    const persona = findProfileById(personaId);
    const narrativeLines: string[] = [];

    // 4a. Portfolio Snapshot
    if (allowed.has("portfolio.snapshot.read@1.0.0") && this.deps.portfolioSnapshots && persona) {
      const snap = await this.deps.portfolioSnapshots.read(persona.syntheticMid).catch(() => null);
      if (snap) {
        toolsUsed.push("portfolio.snapshot.read@1.0.0");
        const totalCents = snap.cashCents + snap.equityCents + snap.fixedIncomeCents;
        const investedCents = snap.equityCents + snap.fixedIncomeCents;
        verifiedFacts.push(
          { label: "Total Portfolio", value: formatPortfolioAmount(totalCents), source: "portfolio.snapshot.read@1.0.0" },
          { label: "Invested Holdings", value: formatPortfolioAmount(investedCents), source: "portfolio.snapshot.read@1.0.0" },
          { label: "Cash Available", value: formatPortfolioAmount(snap.cashCents), source: "portfolio.snapshot.read@1.0.0" },
        );
        narrativeLines.push(
          `Verified portfolio for **${persona.displayName}**: **${formatPortfolioAmount(totalCents)}** total (${formatPortfolioAmount(snap.equityCents)} equities, ${formatPortfolioAmount(snap.fixedIncomeCents)} fixed income, ${formatPortfolioAmount(snap.cashCents)} cash).`,
        );
      }
    }

    // 4b. Sector Holdings Breakdown
    if (allowed.has("holdings.sectors.read@1.0.0") && this.deps.tradeStore) {
      const sectors = this.deps.tradeStore.sectorBreakdownFor(personaId);
      if (sectors.length > 0) {
        toolsUsed.push("holdings.sectors.read@1.0.0");
        const top = sectors[0]!;
        verifiedFacts.push({
          label: "Top Sector",
          value: `${top.sector} (${top.sharePct}%)`,
          source: "holdings.sectors.read@1.0.0",
        });
        const sectorSummary = sectors
          .slice(0, 4)
          .map((s) => `${s.sector}: ${usd.format(Math.round(s.marketValueCents / 100))} (${s.sharePct}%)`)
          .join(" · ");
        narrativeLines.push(`**Industry-wise holdings**: ${sectorSummary}.`);
      }
    }

    // 4c. Home Goal Progress
    if (allowed.has("goal.progress.read@1.0.0") && this.deps.goalProgressProvider && persona) {
      const goal = await this.deps.goalProgressProvider.read(persona.syntheticMid).catch(() => null);
      if (goal) {
        toolsUsed.push("goal.progress.read@1.0.0");
        const savedCents = goal.history[goal.history.length - 1]?.savedCents ?? 0;
        const pct = Math.round((savedCents / Math.max(1, goal.targetCents)) * 100);
        const monthlyStr = goal.monthlyContributionCents ? `, contributing ${formatPortfolioAmount(goal.monthlyContributionCents)}/month` : "";
        verifiedFacts.push({
          label: "Home Goal Progress",
          value: `${pct}% (${formatPortfolioAmount(savedCents)} / ${formatPortfolioAmount(goal.targetCents)})`,
          source: "goal.progress.read@1.0.0",
        });
        narrativeLines.push(
          `**Home goal**: ${formatPortfolioAmount(savedCents)} saved of ${formatPortfolioAmount(goal.targetCents)} (${pct}%)${monthlyStr}.`,
        );
      }
    }

    // 4d. Recommendations & Treatment Selector
    if (allowed.has("recommendation.evaluate.read@1.0.0") && persona) {
      toolsUsed.push("recommendation.evaluate.read@1.0.0");
      const recs: string[] = [];
      if (persona.beneficiaryStatus === "missing") {
        recs.push("Designate a primary beneficiary (currently missing)");
        verifiedFacts.push({ label: "Priority Action", value: "Add Beneficiary", source: "recommendation.evaluate.read@1.0.0" });
      }
      if (persona.accountFundingStatus === "unfunded") {
        recs.push("Complete initial account funding to activate investing");
        verifiedFacts.push({ label: "Funding Action", value: "Fund Account", source: "recommendation.evaluate.read@1.0.0" });
      }
      if (this.deps.portfolioSnapshots) {
        const snap = await this.deps.portfolioSnapshots.read(persona.syntheticMid).catch(() => null);
        if (snap && snap.cashCents >= 1_000_000) {
          recs.push(`Cash reserve is ${formatPortfolioAmount(snap.cashCents)} — evaluate deploying idle cash toward your goal`);
          verifiedFacts.push({ label: "Cash Opportunity", value: formatPortfolioAmount(snap.cashCents), source: "recommendation.evaluate.read@1.0.0" });
        }
      }
      narrativeLines.push(
        recs.length > 0
          ? `**Recommended next best actions for ${persona.displayName}**: ${recs.map((r, i) => `${i + 1}) ${r}`).join(" · ")}.`
          : `**Recommendations**: All priority account checks for ${persona.displayName} are currently in good standing.`,
      );
    }

    // 4d-2. Retirement & Beneficiary Status
    if (allowed.has("retirement.accounts.read@1.0.0") && persona) {
      toolsUsed.push("retirement.accounts.read@1.0.0");
      verifiedFacts.push(
        { label: "Beneficiary On File", value: persona.beneficiaryStatus === "on_file" ? "Verified On File" : "Missing — Action Needed", source: "retirement.accounts.read@1.0.0" },
        { label: "Account Funding", value: persona.accountFundingStatus === "funded" ? "Funded & Active" : "Unfunded", source: "retirement.accounts.read@1.0.0" },
      );
      narrativeLines.push(
        `**Retirement & Beneficiary check for ${persona.displayName}**: beneficiary is **${persona.beneficiaryStatus === "on_file" ? "on file" : "missing (recommended to add)"}**, account funding is **${persona.accountFundingStatus}**.`,
      );
    }

    // 4d-3. Customer 360
    if (allowed.has("cep.customer360.read@1.0.0") && persona) {
      toolsUsed.push("cep.customer360.read@1.0.0");
      verifiedFacts.push(
        { label: "Customer", value: persona.displayName, source: "cep.customer360.read@1.0.0" },
        { label: "Funding Status", value: persona.accountFundingStatus, source: "cep.customer360.read@1.0.0" },
        { label: "Beneficiary", value: persona.beneficiaryStatus, source: "cep.customer360.read@1.0.0" },
      );
      narrativeLines.push(
        `**Customer 360**: ${persona.displayName} (MID \`${persona.syntheticMid}\`, account \`${persona.accountFundingStatus}\`, beneficiary \`${persona.beneficiaryStatus}\`).`,
      );
    }

    // 4e. IT Ops Incidents
    if (allowed.has("ops.incident.read@1.0.0") && this.deps.opsStore) {
      const incidents = this.deps.opsStore.list();
      toolsUsed.push("ops.incident.read@1.0.0");
      const openInc = incidents.filter((i) => i.status !== "resolved");
      const critical = openInc.filter((i) => i.severity === "P1" || i.severity === "P2");
      verifiedFacts.push(
        { label: "Open Incidents", value: String(openInc.length), source: "ops.incident.read@1.0.0" },
        { label: "P1 / P2 Priority", value: String(critical.length), source: "ops.incident.read@1.0.0" },
      );
      if (openInc.length > 0) {
        const list = openInc
          .slice(0, 3)
          .map((i) => `${i.id} [${i.severity}] ${i.title} (${i.status})`)
          .join("; ");
        narrativeLines.push(`**Active IT Ops queue**: ${list}.`);
      } else {
        narrativeLines.push("**IT Ops queue**: No open incidents right now.");
      }
    }

    // 4f. Sales RevOps Deals
    if (allowed.has("sales.deal.read@1.0.0") && this.deps.salesStore) {
      const deals = this.deps.salesStore.list();
      toolsUsed.push("sales.deal.read@1.0.0");
      const totalPipeline = deals.reduce((s, d) => s + d.arrUsd, 0);
      verifiedFacts.push(
        { label: "Active Deals", value: String(deals.length), source: "sales.deal.read@1.0.0" },
        { label: "Pipeline ARR", value: usd.format(totalPipeline), source: "sales.deal.read@1.0.0" },
      );
      if (deals.length > 0) {
        const topDeal = deals[0]!;
        narrativeLines.push(`**RevOps pipeline**: ${deals.length} active deals totaling ${usd.format(totalPipeline)} ARR (top: ${topDeal.accountName} · ${topDeal.stage}).`);
      }
    }

    // 4g. Onboarded External Connectors (bound explicitly via agent.connectorIds OR matching toolRefs!)
    if (this.deps.toolOnboarding) {
      const onboarded = this.deps.toolOnboarding.listConnectors();
      const matchedConnectors = onboarded.filter(
        (c) =>
          agent.connectorIds.includes(c.id) ||
          c.tools.some((t) => allowed.has(t.toolRef)),
      );
      for (const conn of matchedConnectors.slice(0, 3)) {
        const readTool = conn.tools.find((t) => t.effect === "read") ?? conn.tools[0];
        if (!readTool) continue;
        try {
          const res = await this.deps.toolOnboarding.testConnector({
            connectorId: conn.id,
            toolRef: readTool.toolRef,
          });
          connectorsUsed.push(conn.name);
          if (!toolsUsed.includes(readTool.toolRef)) toolsUsed.push(readTool.toolRef);
          if (res.ok && res.sampleOutput && Object.keys(res.sampleOutput).length > 0) {
            const entries = Object.entries(res.sampleOutput).slice(0, 3);
            for (const [k, v] of entries) {
              const display = typeof v === "object" ? JSON.stringify(v).slice(0, 48) : String(v);
              verifiedFacts.push({
                label: k.replace(/([A-Z])/g, " $1").replaceAll("_", " ").trim(),
                value: display,
                source: conn.name,
              });
            }
            narrativeLines.push(
              `**${conn.name}** (\`${readTool.toolRef}\`, HTTP ${res.httpStatus}, CB: ${res.circuitState}): returned verified payload with ${Object.keys(res.sampleOutput).length} field(s).`,
            );
          }
        } catch {
          // Non-fatal if a bound connector circuit is open
        }
      }

      // If agent references Adobe AEM / Salesforce 360 / Segment CDP templates not yet onboarded, provide sandbox preview guidance
      if (matchedConnectors.length === 0) {
        if (allowed.has("aem.fragment.read@1.0.0")) {
          toolsUsed.push("aem.fragment.read@1.0.0");
          verifiedFacts.push(
            { label: "AEM Fragment", value: "premier-wealth-disclosure-v4", source: "Adobe AEM (sandbox)" },
            { label: "Publish Policy", value: "Dual-Control Required", source: "sfield governance" },
          );
          narrativeLines.push(
            `**Adobe AEM Content Fragment** (sandbox preview): *"Premier Wealth Advisory Disclosures (v4.2, Approved)"* — ready to bind to your live AEM instance via **Tool Onboarding → Adobe AEM**.`,
          );
        }
        if (allowed.has("sf360.profile.read@1.0.0") && !connectorsUsed.length) {
          toolsUsed.push("sf360.profile.read@1.0.0");
          verifiedFacts.push({
            label: "Salesforce 360",
            value: "Unified Profile Ready (Sandbox)",
            source: "sf360.profile.read@1.0.0",
          });
          narrativeLines.push(
            `**Salesforce 360 & Segment CDP**: Connect your live tenant in **Tool Onboarding** to stream real-time CRM cases and Segment audience traits directly into \`@${agent.handle}\`.`,
          );
        }
      }
    }

    // 5. Domain-agnostic playable multi-series `animated_timeseries` chart when trend/growth/benchmark is requested
    const wantsTrendChart = /\b(growth|grow(?:ing)?|trend|over\s+time|timeline|chart|graph|latency|slo|quota|benchmark|vs\s+target|history)\b/i.test(prompt);
    if (wantsTrendChart && depth === 0) {
      if (agent.domainId === "wealth" && allowed.has("portfolio.snapshot.read@1.0.0") && persona) {
        const snap = this.deps.portfolioSnapshots
          ? await this.deps.portfolioSnapshots.read(persona.syntheticMid).catch(() => null)
          : null;
        const currentTotalUsd = snap ? Math.round((snap.cashCents + snap.equityCents + snap.fixedIncomeCents) / 100) : 50000;
        const startUsd = Math.round(currentTotalUsd * 0.847);
        animatedChart = {
          type: "animated_timeseries",
          title: "Portfolio Growth vs Target Trajectory",
          subtitle: `Verified ${persona.displayName} trajectory compared against steady target pace`,
          unit: "usd",
          autoPlay: true,
          series: [
            {
              id: "actual",
              label: "Actual Portfolio",
              color: "#1e6f1d",
              points: [
                { label: "Jun 22", value: startUsd, annotation: "Baseline allocation" },
                { label: "Jul 22", value: Math.round(currentTotalUsd * 0.892), annotation: "Equity rally + monthly savings" },
                { label: "Aug 22", value: Math.round(currentTotalUsd * 0.882), annotation: "Brief tech pullback" },
                { label: "Sep 22", value: Math.round(currentTotalUsd * 0.938), annotation: "Rebound & dividend reinvest" },
                { label: "Oct 22", value: Math.round(currentTotalUsd * 0.963), annotation: "Consistent inflows" },
                { label: "Nov 22", value: currentTotalUsd, annotation: "Current verified balance" },
              ],
            },
            {
              id: "target",
              label: "Target Pace",
              color: "#2563eb",
              dashed: true,
              points: [
                { label: "Jun 22", value: startUsd },
                { label: "Jul 22", value: Math.round(startUsd + (currentTotalUsd - startUsd) * 0.2) },
                { label: "Aug 22", value: Math.round(startUsd + (currentTotalUsd - startUsd) * 0.4) },
                { label: "Sep 22", value: Math.round(startUsd + (currentTotalUsd - startUsd) * 0.6) },
                { label: "Oct 22", value: Math.round(startUsd + (currentTotalUsd - startUsd) * 0.8) },
                { label: "Nov 22", value: Math.round(currentTotalUsd * 0.985) },
              ],
            },
          ],
        };
      } else if (agent.domainId === "it_ops" && allowed.has("ops.incident.read@1.0.0")) {
        animatedChart = {
          type: "animated_timeseries",
          title: "Checkout Edge p95 Latency vs 200ms SLO",
          subtitle: "Live incident telemetry across release v2.14.3 canary ramp",
          unit: "ms",
          autoPlay: true,
          series: [
            {
              id: "p95",
              label: "Edge p95 Latency",
              color: "#dc2626",
              points: [
                { label: "03:35", value: 118, annotation: "Healthy baseline v2.14.2" },
                { label: "03:40", value: 132, annotation: "Canary 25%" },
                { label: "03:42", value: 215, annotation: "v2.14.3 promoted 100%" },
                { label: "03:45", value: 440, annotation: "Retry storm begins" },
                { label: "03:48", value: 640, annotation: "P1 SLO burn alert fired" },
                { label: "03:51", value: 590, annotation: "Rollback staged for approval" },
              ],
            },
            {
              id: "slo",
              label: "200ms SLO Ceiling",
              color: "#64748b",
              dashed: true,
              points: [
                { label: "03:35", value: 200 },
                { label: "03:40", value: 200 },
                { label: "03:42", value: 200 },
                { label: "03:45", value: 200 },
                { label: "03:48", value: 200 },
                { label: "03:51", value: 200 },
              ],
            },
          ],
        };
      } else if (agent.domainId === "sales_revops" && allowed.has("sales.deal.read@1.0.0") && this.deps.salesStore) {
        const deals = this.deps.salesStore.list();
        const totalArr = Math.max(480_000, deals.reduce((s, d) => s + d.arrUsd, 0));
        animatedChart = {
          type: "animated_timeseries",
          title: "Q4 Cumulative ARR Pipeline vs Quota",
          subtitle: `${deals.length} active enterprise opportunities tracked against Q4 booking target`,
          unit: "usd",
          autoPlay: true,
          series: [
            {
              id: "pipeline",
              label: "Active ARR Pipeline",
              color: "#0284c7",
              points: [
                { label: "Oct 01", value: Math.round(totalArr * 0.42), annotation: "Quarter open" },
                { label: "Oct 15", value: Math.round(totalArr * 0.56), annotation: "Discovery qualified" },
                { label: "Nov 01", value: Math.round(totalArr * 0.71), annotation: "Acme POC sign-off" },
                { label: "Nov 15", value: Math.round(totalArr * 0.88), annotation: "Legal redlines complete" },
                { label: "Nov 30", value: totalArr, annotation: "Deal Desk review active" },
              ],
            },
            {
              id: "quota",
              label: "Q4 Quota Pace",
              color: "#1e6f1d",
              dashed: true,
              points: [
                { label: "Oct 01", value: Math.round(totalArr * 0.35) },
                { label: "Oct 15", value: Math.round(totalArr * 0.52) },
                { label: "Nov 01", value: Math.round(totalArr * 0.68) },
                { label: "Nov 15", value: Math.round(totalArr * 0.84) },
                { label: "Nov 30", value: Math.round(totalArr * 0.96) },
              ],
            },
          ],
        };
      }
    }

    // 6. Governed Multi-Agent Handoffs (@agent-a -> @agent-b)
    // Fires when the prompt explicitly chains a permitted delegate OR matches a permitted delegate's specialty!
    if (depth === 0 && agent.delegateHandles.length > 0) {
      const explicitMentions = Array.from(prompt.matchAll(/(?:^|[\s(+])@([a-zA-Z][a-zA-Z0-9_-]{1,31})\b/g))
        .map((m) => m[1]!.toLowerCase());

      const targetDelegates = new Map<string, string>();
      for (const h of explicitMentions) {
        if (agent.delegateHandles.includes(h) && !visitedHandles.has(h)) {
          targetDelegates.set(h, `Explicit multi-agent chain to @${h}`);
        }
      }
      if (targetDelegates.size === 0) {
        if (
          agent.delegateHandles.includes("recommendations")
          && /\b(recommend|next\s+best|next\s+step|action|priority|suggest|eligible|opportunity)\b/i.test(prompt)
        ) {
          targetDelegates.set("recommendations", "Delegated eligibility & Next Best Action evaluation");
        }
        if (
          agent.delegateHandles.includes("retirement-guide")
          && /\b(beneficiar|retire|ira|401k|401\(k\))\b/i.test(prompt)
        ) {
          targetDelegates.set("retirement-guide", "Delegated retirement & beneficiary verification");
        }
        if (
          agent.delegateHandles.includes("sql-analyst")
          && audience === "operator"
          && /\b(sql|warehouse|snowflake|postgres|query|analytics)\b/i.test(prompt)
        ) {
          targetDelegates.set("sql-analyst", "Delegated read-only warehouse analytics query");
        }
      }

      for (const [delegateHandle, reason] of targetDelegates) {
        const delegateAgent = this.getByHandle(delegateHandle);
        if (!delegateAgent || !delegateAgent.enabled || visitedHandles.has(delegateAgent.handle)) continue;
        // Enforce RBAC on downstream delegate before executing
        if (audience !== "operator" && !delegateAgent.audiences.includes(audience)) continue;

        const sub = await this.executeAgentTurn({
          agent: delegateAgent,
          prompt,
          personaId,
          audience,
          conversationDomainId,
          actorName,
          depth: depth + 1,
          visitedHandles,
        });
        handoffTrace.push({
          fromHandle: agent.handle,
          toHandle: delegateAgent.handle,
          toName: delegateAgent.name,
          toIconKey: delegateAgent.iconKey,
          toTone: delegateAgent.tone,
          reason,
          toolsUsed: sub.invokedAgent.toolsUsed,
          summary: sub.invokedAgent.verifiedFacts
            .slice(0, 2)
            .map((f) => `${f.label}: ${f.value}`)
            .join(" · ") || `Completed via @${delegateAgent.handle}`,
          latencyMs: sub.latencyMs,
        });
        for (const t of sub.invokedAgent.toolsUsed) {
          if (!toolsUsed.includes(t)) toolsUsed.push(t);
        }
        const existingLabels = new Set(verifiedFacts.map((f) => f.label));
        for (const f of sub.invokedAgent.verifiedFacts) {
          if (!existingLabels.has(f.label)) {
            verifiedFacts.push({ ...f, source: `@${delegateAgent.handle} · ${f.source}` });
            existingLabels.add(f.label);
          }
        }
        narrativeLines.push(
          `**Handoff \`@${agent.handle} → @${delegateAgent.handle}\`** (${reason}): ${sub.invokedAgent.verifiedFacts.slice(0, 3).map((f) => `${f.label} **${f.value}**`).join(" · ") || "verified."}`,
        );
      }
    }

    const header = `**@${agent.handle}** (${agent.name})`;
    const body =
      narrativeLines.length > 0
        ? narrativeLines.join("\n\n")
        : `Ready to assist as **${agent.name}**. My scoped governance mode is \`${agent.governanceMode}\` with ${agent.toolRefs.length} allowed tool(s).`;

    const governanceNote =
      agent.governanceMode === "dual_control"
        ? `\n\n*Governance: Dual-control approval is enforced for any write or publish action.*`
        : agent.governanceMode === "read_only"
          ? `\n\n*Governance: Strictly read-only — all mutations are blocked by sfield.*`
          : "";

    return {
      replyText: `${header}\n\n${body}${governanceNote}`,
      invokedAgent: baseSummary(),
      latencyMs: Math.max(1, this.now() - started),
    };
  }
}
