/**
 * Unified UX -> Data Model -> Tools (SELECT vs UPDATE) Lineage Engine,
 * Dynamic UI LLM Mutability Context Generator, and Tool-Driven Approval Loop.
 *
 * - Maps every configured UX surface (layouts, widgets, CCRE rules, built-in experiences)
 *   to its smass Data Model fields (explicitly tagged `read_only` vs `updatable`)
 *   and to every backing sfield/integration tool (`select` vs `update` + approval policy).
 * - Resolves WHO must approve an update dynamically via a mockable tool call
 *   (`approval.resolver.resolve@1.0.0`) carrying approval context and metadata.
 */
import { randomUUID } from "node:crypto";
import { DOMAIN_PACKS, type DomainPackId } from "../../packages/contracts/domain-packs";
import type { ApprovalDomain, ApprovalRecord } from "../../packages/contracts/approval";
import {
  approvalResolverContextSchema,
  type ApprovalResolverContext,
  type ApprovalResolverResult,
  type CapabilityLineageEntry,
  type CapabilityLineageResponse,
  type FieldCapability,
  type GovernedApprovalDecision,
  type GovernedUpdateRequest,
  type LlmUiCapabilityManifest,
  type ResolvedApprover,
  type ToolLineageNode,
  type UxLineageNode,
} from "../../packages/contracts/capability-lineage";
import type { ApprovalStore } from "./approval-store";
import type { ApprovalDispatcher } from "./approval-dispatcher";
import type { CustomerGoalStore } from "./goal-store";
import type { IntegrationTaskStore } from "./integration-tasks";
import type { OpsIncidentStore } from "./ops-store";
import type { SalesDealStore } from "./sales-store";
import type { SphotonCatalogService } from "./sphoton-catalog";
import type { SystemConfigStore } from "./system-config-store";
import type { WriteAuditStore } from "./write-audit";

export const APPROVER_RESOLVER_TOOL_REF = "approval.resolver.resolve@1.0.0";

export interface DomainDownstreamSources {
  uiLayouts: Array<{ id: string; name: string; target?: string; refs: string[] }>;
  widgets: Array<{ id: string; name: string; refs: string[] }>;
  ccreRules: Array<{ id: string; name: string; refs: string[] }>;
}

export interface CapabilityLineageDeps {
  tenantId: string;
  sphotonCatalog: SphotonCatalogService;
  integrationTasks: IntegrationTaskStore;
  approvalStore: ApprovalStore;
  systemConfig?: SystemConfigStore;
  goalStore?: CustomerGoalStore;
  opsStore?: OpsIncidentStore;
  salesStore?: SalesDealStore;
  writeAudit?: WriteAuditStore;
  downstreamByDomain: (domainId: DomainPackId) => DomainDownstreamSources;
}

interface BuiltinUpdateCapability {
  domainId: DomainPackId;
  modelId: string;
  tool: ToolLineageNode;
  updatableFields: Array<{
    fieldKey: string;
    label: string;
    type: string;
    inputField: string;
    requiresApproval: boolean;
    approvalHint: string;
  }>;
  builtinUx: Array<{ id: string; name: string; target: string; boundFields: string[] }>;
}

const BUILTIN_UPDATE_CAPABILITIES: BuiltinUpdateCapability[] = [
  {
    domainId: "wealth",
    modelId: "wealth.home_goal",
    tool: {
      toolRef: "goal.savings.update@1.0.0",
      operation: "update",
      label: "Update Goal Savings Plan",
      description: "Updates recurring monthly savings contribution or goal target date for the customer's plan.",
      source: "sfield_builtin",
      inputFields: [
        { path: "extraMonthlyCents", type: "integer", required: true },
        { path: "targetCents", type: "integer", required: false },
        { path: "startMonth", type: "string", required: false },
      ],
      outputFields: [
        { path: "updatedMonthlyCents", type: "integer" },
        { path: "projectedTargetDate", type: "string" },
      ],
      requiresApproval: true,
      approvalPolicyMode: "tool_resolved",
      approvalResolverToolRef: APPROVER_RESOLVER_TOOL_REF,
      approvalRuleSummary: "Auto-approved ≤ $250/mo; > $250/mo routed to Wealth Compliance via approval.resolver.resolve@1.0.0",
      samplePayload: { extraMonthlyCents: 50_000, startMonth: "2026-04" },
    },
    updatableFields: [
      {
        fieldKey: "targetCents",
        label: "Goal Target ($)",
        type: "integer",
        inputField: "targetCents",
        requiresApproval: true,
        approvalHint: "Changes over $250/mo or target overrides route via approval.resolver.resolve@1.0.0",
      },
      {
        fieldKey: "extraMonthlyCents",
        label: "Monthly Savings Contribution",
        type: "integer",
        inputField: "extraMonthlyCents",
        requiresApproval: true,
        approvalHint: "Auto-approved ≤ $250/mo; Compliance Officer required above $250/mo",
      },
    ],
    builtinUx: [
      {
        id: "ux_wealth_goal_card",
        name: "Goal Progress & Savings Card",
        target: "intent:goal_progress",
        boundFields: ["targetCents", "savedCents", "history", "extraMonthlyCents"],
      },
    ],
  },
  {
    domainId: "wealth",
    modelId: "wealth.portfolio",
    tool: {
      toolRef: "funding.transfer.execute@1.0.0",
      operation: "update",
      label: "Initiate Funding Transfer",
      description: "Submits an ACH/wire transfer to fund the customer's investment portfolio.",
      source: "sfield_builtin",
      inputFields: [
        { path: "amountCents", type: "integer", required: true },
        { path: "fundingMethod", type: "string", required: true },
        { path: "memo", type: "string", required: false },
      ],
      outputFields: [
        { path: "transferId", type: "string" },
        { path: "status", type: "string" },
      ],
      requiresApproval: true,
      approvalPolicyMode: "tool_resolved",
      approvalResolverToolRef: APPROVER_RESOLVER_TOOL_REF,
      approvalRuleSummary: "Transfers ≥ $10,000 require Compliance Officer; ≥ $50,000 require dual control",
      samplePayload: { amountCents: 1_500_000, fundingMethod: "ach_checking", memo: "Q4 allocation rebalance" },
    },
    updatableFields: [
      {
        fieldKey: "transferAmountCents",
        label: "Transfer Amount (Funding Action Input)",
        type: "integer",
        inputField: "amountCents",
        requiresApproval: true,
        approvalHint: "Transfers ≥ $10,000 require Compliance Officer approval",
      },
    ],
    builtinUx: [
      {
        id: "ux_wealth_portfolio_card",
        name: "Portfolio Snapshot & Funding Workflow",
        target: "intent:portfolio_overview",
        boundFields: ["totalCents", "investedCents", "equityCents", "fixedIncomeCents", "cashCents"],
      },
    ],
  },
  {
    domainId: "wealth",
    modelId: "wealth.balances",
    tool: {
      toolRef: "customer.profile.update@1.0.0",
      operation: "update",
      label: "Update Customer Profile & Beneficiary",
      description: "Updates customer contact preferences or designated account beneficiary.",
      source: "sfield_builtin",
      inputFields: [
        { path: "beneficiaryName", type: "string", required: false },
        { path: "preferredChannel", type: "string", required: false },
      ],
      outputFields: [
        { path: "updatedAt", type: "string" },
        { path: "status", type: "string" },
      ],
      requiresApproval: true,
      approvalPolicyMode: "tool_resolved",
      approvalResolverToolRef: APPROVER_RESOLVER_TOOL_REF,
      approvalRuleSummary: "Channel preferences auto-approve; beneficiary updates require Wealth Supervision approval",
      samplePayload: { beneficiaryName: "Jordan Patel", preferredChannel: "email" },
    },
    updatableFields: [
      {
        fieldKey: "beneficiaryName",
        label: "Designated Beneficiary",
        type: "string",
        inputField: "beneficiaryName",
        requiresApproval: true,
        approvalHint: "Beneficiary changes always require Compliance Officer approval",
      },
      {
        fieldKey: "preferredChannel",
        label: "Preferred Contact Channel",
        type: "string",
        inputField: "preferredChannel",
        requiresApproval: false,
        approvalHint: "Auto-approved low-risk preference edit",
      },
    ],
    builtinUx: [
      {
        id: "ux_wealth_balances_card",
        name: "Balances & Beneficiary Card",
        target: "intent:account_balances",
        boundFields: ["available", "current", "beneficiaryName", "preferredChannel"],
      },
    ],
  },
  {
    domainId: "it_ops",
    modelId: "ops.incident",
    tool: {
      toolRef: "ops.incident.update@1.0.0",
      operation: "update",
      label: "Update Incident / Trigger Rollback",
      description: "Updates incident status/owner/notes or executes a production service rollback.",
      source: "sfield_builtin",
      inputFields: [
        { path: "action", type: "string", required: true },
        { path: "severity", type: "string", required: false },
        { path: "note", type: "string", required: false },
      ],
      outputFields: [
        { path: "incidentId", type: "string" },
        { path: "status", type: "string" },
      ],
      requiresApproval: true,
      approvalPolicyMode: "tool_resolved",
      approvalResolverToolRef: APPROVER_RESOLVER_TOOL_REF,
      approvalRuleSummary: "Notes auto-approve; SEV1/P1 actions & rollbacks route to Incident Commander via approval.resolver.resolve@1.0.0",
      samplePayload: { action: "approve_rollback", severity: "SEV1", note: "Rollback checkout-api to v4.18.2" },
    },
    updatableFields: [
      {
        fieldKey: "status",
        label: "Incident Status / Rollback Action",
        type: "string",
        inputField: "action",
        requiresApproval: true,
        approvalHint: "Rollbacks & SEV1 escalations require Incident Commander approval",
      },
      {
        fieldKey: "severity",
        label: "Incident Severity",
        type: "string",
        inputField: "severity",
        requiresApproval: true,
        approvalHint: "SEV1/P1 severity changes route to SRE On-Call Commander",
      },
      {
        fieldKey: "note",
        label: "Triage Note",
        type: "string",
        inputField: "note",
        requiresApproval: false,
        approvalHint: "Standard triage notes auto-approve",
      },
    ],
    builtinUx: [
      {
        id: "ux_it_ops_triage",
        name: "IT Ops Incident Triage Dashboard",
        target: "intent:incident_triage",
        boundFields: ["id", "service", "severity", "status", "errorRatePct", "p99LatencyMs", "note"],
      },
    ],
  },
  {
    domainId: "sales_revops",
    modelId: "sales.deal",
    tool: {
      toolRef: "sales.deal.update@1.0.0",
      operation: "update",
      label: "Update Deal / Request Discount Exception",
      description: "Updates deal stage, close notes, or applies a pricing discount exception.",
      source: "sfield_builtin",
      inputFields: [
        { path: "action", type: "string", required: true },
        { path: "discountPct", type: "number", required: false },
        { path: "note", type: "string", required: false },
      ],
      outputFields: [
        { path: "dealId", type: "string" },
        { path: "status", type: "string" },
      ],
      requiresApproval: true,
      approvalPolicyMode: "tool_resolved",
      approvalResolverToolRef: APPROVER_RESOLVER_TOOL_REF,
      approvalRuleSummary: "Discounts ≤ 15% auto-approve; > 15% route to VP Deal Desk via approval.resolver.resolve@1.0.0",
      samplePayload: { action: "approve_discount", discountPct: 22, note: "Multi-year enterprise commitment" },
    },
    updatableFields: [
      {
        fieldKey: "discountPct",
        label: "Discount %",
        type: "number",
        inputField: "discountPct",
        requiresApproval: true,
        approvalHint: "Discounts > 15% require VP Deal Desk approval",
      },
      {
        fieldKey: "stage",
        label: "Pipeline Stage",
        type: "string",
        inputField: "action",
        requiresApproval: false,
        approvalHint: "Standard stage updates auto-approve; closed-won override requires Deal Desk",
      },
      {
        fieldKey: "note",
        label: "Close-Plan Note",
        type: "string",
        inputField: "note",
        requiresApproval: false,
        approvalHint: "Auto-approved deal note",
      },
    ],
    builtinUx: [
      {
        id: "ux_sales_deal_desk",
        name: "RevOps Deal Desk & Discount Card",
        target: "intent:deal_desk",
        boundFields: ["id", "account", "arrUsd", "stage", "discountPct", "owner", "note"],
      },
    ],
  },
];

/**
 * Mockable Approver Resolver Tool (`approval.resolver.resolve@1.0.0`).
 * Evaluates approval context + metadata and returns WHO must approve (or auto-approve),
 * SLA, escalation chain, dual-control requirement, and policy rationale.
 */
export function resolveApproverViaTool(
  rawContext: unknown,
  options?: { systemConfig?: SystemConfigStore },
): ApprovalResolverResult {
  const ctx: ApprovalResolverContext = approvalResolverContextSchema.parse(rawContext);
  const nowIso = new Date().toISOString();
  const payload = ctx.payload ?? {};
  const meta = ctx.metadata ?? {};

  // Allow custom resolver override persisted in system_entities (kind: "approval_resolver")
  const customRule = options?.systemConfig
    ?.list({ kind: "approval_resolver" })
    .find((e) => e.status === "published" && (e.entityId === ctx.toolRef || e.domainId === ctx.domainId));

  const amountCents =
    ctx.riskSignals?.amountCents ??
    (typeof payload.amountCents === "number"
      ? payload.amountCents
      : typeof payload.extraMonthlyCents === "number"
        ? payload.extraMonthlyCents
        : undefined);
  const severity = String(ctx.riskSignals?.severity ?? payload.severity ?? payload.priority ?? "").toUpperCase();
  const discountPct =
    ctx.riskSignals?.discountPct ??
    (typeof payload.discountPct === "number" ? payload.discountPct : undefined);

  const forcedApproval = meta.forceApproval === true;
  const mockApproverName = typeof meta.mockApproverName === "string" && meta.mockApproverName.trim() ? meta.mockApproverName.trim() : undefined;
  const mockApproverRole = typeof meta.mockApproverRole === "string" && meta.mockApproverRole.trim() ? meta.mockApproverRole.trim() : undefined;

  const autoApprover: ResolvedApprover = {
    id: "appr_policy_auto",
    name: "Policy Engine (Auto-Approved)",
    role: "Automated Guardrail",
    team: "Platform Governance",
    channel: "audit-log",
    slaMinutes: 0,
  };

  let requiresApproval = forcedApproval;
  let riskLevel: "low" | "medium" | "high" = forcedApproval ? "medium" : "low";
  let dualControl = false;
  let policyRef = `policy.${ctx.domainId}.default@1.0.0`;
  let reason = "Within low-risk automated guardrail thresholds — auto-approved.";
  let approver: ResolvedApprover = autoApprover;
  let escalationChain: Array<{ id: string; name: string; role: string }> = [];

  if (customRule && customRule.payload && typeof customRule.payload === "object") {
    const cfg = customRule.payload as Record<string, unknown>;
    const minAmountCents = typeof cfg.minAmountCents === "number" ? cfg.minAmountCents : undefined;
    const minDiscountPct = typeof cfg.minDiscountPct === "number" ? cfg.minDiscountPct : undefined;
    const severities = Array.isArray(cfg.severities) ? cfg.severities.map((s) => String(s).toUpperCase()) : undefined;

    const amountHit = minAmountCents === undefined || (amountCents ?? 0) >= minAmountCents;
    const discountHit = minDiscountPct === undefined || (discountPct ?? 0) >= minDiscountPct;
    const severityHit = !severities || severities.length === 0 || severities.includes(severity);

    if (cfg.requiresApproval !== false && amountHit && discountHit && severityHit) {
      requiresApproval = true;
      riskLevel = (cfg.riskLevel === "high" || cfg.riskLevel === "medium" || cfg.riskLevel === "low") ? cfg.riskLevel : "high";
      dualControl = cfg.dualControl === true;
      approver = {
        id: String(cfg.approverId ?? "appr_custom"),
        name: String(cfg.approverName ?? "Tenant Policy Approver"),
        role: String(cfg.approverRole ?? "Domain Approver"),
        team: String(cfg.approverTeam ?? "Tenant Governance"),
        channel: String(cfg.channel ?? "approvals-chat · slack:#approvals"),
        slaMinutes: typeof cfg.slaMinutes === "number" ? cfg.slaMinutes : 15,
      };
      if (typeof cfg.escalationName === "string" && cfg.escalationName.trim()) {
        escalationChain = [{
          id: "appr_custom_esc",
          name: cfg.escalationName.trim(),
          role: typeof cfg.escalationRole === "string" && cfg.escalationRole.trim() ? cfg.escalationRole.trim() : "Escalation Manager",
        }];
      }
      policyRef = `system_entities:approval_resolver:${customRule.entityId}@rev${customRule.revision}`;
      const thresholdDetail = minAmountCents !== undefined
        ? ` (threshold ≥ $${(minAmountCents / 100).toLocaleString("en-US")})`
        : minDiscountPct !== undefined
          ? ` (threshold ≥ ${minDiscountPct}%)`
          : "";
      reason = String(cfg.reason ?? `Matched custom approval_resolver rule for ${customRule.entityId}${thresholdDetail}.`);
    }
  } else if (ctx.domainId === "wealth") {
    const isBeneficiary = Boolean(payload.beneficiaryName) || /beneficiar/i.test(ctx.action);
    const isTransfer = ctx.toolRef.includes("funding.transfer") || /transfer|withdraw/i.test(ctx.action);
    const isLargeGoalChange = ctx.toolRef.includes("goal.savings") && (amountCents ?? 0) > 25_000;
    if (isTransfer && (amountCents ?? 0) >= 1_000_000) {
      requiresApproval = true;
      riskLevel = "high";
      dualControl = (amountCents ?? 0) >= 5_000_000;
      policyRef = "policy.wealth.large_transfer@1.0.0";
      approver = {
        id: "appr_wealth_compliance",
        name: "Elena Vance",
        role: "Compliance Officer",
        team: "Wealth Supervision",
        channel: "approvals-chat · slack:#wealth-compliance",
        slaMinutes: 15,
      };
      escalationChain = [
        { id: "appr_wealth_director", name: "David Kim", role: "Managing Director, Supervision" },
      ];
      reason = `Transfer amount ($${((amountCents ?? 0) / 100).toLocaleString("en-US")}) meets/exceeds $10,000 supervision threshold${dualControl ? " (dual control enforced ≥ $50,000)" : ""}.`;
    } else if (isBeneficiary) {
      requiresApproval = true;
      riskLevel = "high";
      dualControl = false;
      policyRef = "policy.wealth.beneficiary_change@1.0.0";
      approver = {
        id: "appr_wealth_compliance",
        name: "Elena Vance",
        role: "Compliance Officer",
        team: "Wealth Supervision",
        channel: "approvals-chat · slack:#wealth-compliance",
        slaMinutes: 20,
      };
      escalationChain = [{ id: "appr_wealth_ops", name: "Nadia Brooks", role: "Account Operations Lead" }];
      reason = "Beneficiary designation changes require Wealth Supervision sign-off.";
    } else if (isLargeGoalChange) {
      requiresApproval = true;
      riskLevel = "medium";
      policyRef = "policy.wealth.goal_commitment@1.0.0";
      approver = {
        id: "appr_wealth_advisor",
        name: "Clara Osei",
        role: "Senior Financial Advisor",
        team: "Private Wealth Advisory",
        channel: "approvals-chat",
        slaMinutes: 30,
      };
      escalationChain = [{ id: "appr_wealth_compliance", name: "Elena Vance", role: "Compliance Officer" }];
      reason = `Recurring monthly contribution increase ($${((amountCents ?? 0) / 100).toLocaleString("en-US")}/mo) exceeds $250/mo self-service threshold.`;
    }
  } else if (ctx.domainId === "it_ops") {
    const isRollback = /rollback|restart|failover/i.test(ctx.action) || /rollback|restart/i.test(String(payload.action ?? ""));
    const isCritical = severity === "SEV1" || severity === "P1" || severity === "CRITICAL";
    if (isRollback || isCritical) {
      requiresApproval = true;
      riskLevel = "high";
      dualControl = isRollback && isCritical;
      policyRef = "policy.it_ops.production_change@1.0.0";
      approver = {
        id: "appr_sre_ic",
        name: "Marcus Chen",
        role: "Incident Commander",
        team: "SRE Production On-Call",
        channel: "approvals-chat · pagerduty:sre-ic",
        slaMinutes: 10,
      };
      escalationChain = [
        { id: "appr_vp_eng", name: "Sonia Alvarez", role: "VP Infrastructure" },
      ];
      reason = `Production ${isRollback ? "rollback" : "high-severity change"} (${severity || "SEV1"}) requires Incident Commander sign-off.`;
    }
  } else if (ctx.domainId === "sales_revops") {
    const isHighDiscount = (discountPct ?? 0) > 15;
    const isClosedOverride = /closed_won|override/i.test(ctx.action) || /closed_won/i.test(String(payload.stage ?? ""));
    if (isHighDiscount || isClosedOverride) {
      requiresApproval = true;
      riskLevel = (discountPct ?? 0) >= 25 ? "high" : "medium";
      dualControl = (discountPct ?? 0) >= 30;
      policyRef = "policy.revops.deal_desk@1.0.0";
      approver = {
        id: "appr_deal_desk",
        name: "Priya Nair",
        role: "VP Deal Desk",
        team: "Revenue Governance",
        channel: "approvals-chat · slack:#deal-desk",
        slaMinutes: 30,
      };
      escalationChain = [
        { id: "appr_cfo_office", name: "Hannah Lindqvist", role: "VP Finance" },
      ];
      reason = isHighDiscount
        ? `Requested discount (${discountPct}%) exceeds 15% AE authority limit.`
        : "Closed-won stage override requires Revenue Governance approval.";
    }
  }

  // Fallback for integration write tools (e.g., ITSM P1 ticket or forced approval)
  if (!requiresApproval && (ctx.toolRef.startsWith("int.") || forcedApproval)) {
    if (severity === "P1" || severity === "SEV1" || forcedApproval) {
      requiresApproval = true;
      riskLevel = severity === "P1" || severity === "SEV1" ? "high" : "medium";
      policyRef = "policy.integration.governed_write@1.0.0";
      approver = {
        id: "appr_oncall_mgr",
        name: "Devon Reyes",
        role: "On-Call Engineering Manager",
        team: "Platform Reliability",
        channel: "approvals-chat · pagerduty:eng-mgr",
        slaMinutes: 15,
      };
      escalationChain = [{ id: "appr_sre_ic", name: "Marcus Chen", role: "Incident Commander" }];
      reason = forcedApproval
        ? "Approval explicitly requested by caller context metadata (forceApproval=true)."
        : `High-priority (${severity}) integration write routed to On-Call Engineering Manager.`;
    }
  }

  if (mockApproverName || mockApproverRole) {
    requiresApproval = true;
    approver = {
      ...approver,
      id: "appr_mock_override",
      name: mockApproverName ?? approver.name,
      role: mockApproverRole ?? approver.role,
      team: "Mocked Resolver Override",
    };
    reason = `${reason} (Approver overridden via metadata mock fields.)`;
  }

  return {
    resolverToolRef: APPROVER_RESOLVER_TOOL_REF,
    requiresApproval,
    riskLevel,
    approver,
    escalationChain,
    dualControl,
    policyRef,
    reason,
    metadata: {
      ...meta,
      domainId: ctx.domainId,
      toolRef: ctx.toolRef,
      entityId: ctx.entityId,
      recordId: ctx.recordId,
      requestedBy: ctx.requestedBy,
      resolverMode: customRule ? "system_config_rule" : "mocked_tool_runtime",
    },
    evaluatedAt: nowIso,
  };
}

function buildLlmUiCapabilityManifest(entries: CapabilityLineageEntry[], tenantId: string): LlmUiCapabilityManifest {
  const entities = entries.map((entry) => ({
    domainId: entry.domainId,
    modelId: entry.modelId,
    modelLabel: entry.modelLabel,
    uxSurfaces: entry.uxSurfaces.map((u) => `${u.name} (${u.kind})`),
    readOnlyFields: entry.fields
      .filter((f) => f.access === "read_only")
      .map((f) => ({ key: f.key, label: f.label, type: f.type, selectToolRef: f.selectToolRef })),
    updatableFields: entry.fields
      .filter((f) => f.access === "updatable" && f.updateToolRef)
      .map((f) => ({
        key: f.key,
        label: f.label,
        type: f.type,
        selectToolRef: f.selectToolRef,
        updateToolRef: f.updateToolRef!,
        ...(f.updateInputField ? { updateInputField: f.updateInputField } : {}),
        requiresApproval: f.requiresApproval,
        ...(f.approvalHint ? { approvalHint: f.approvalHint } : {}),
      })),
    selectTools: entry.selectTools.map((t) => t.toolRef),
    updateTools: entry.updateTools.map((t) => ({
      toolRef: t.toolRef,
      requiresApproval: t.requiresApproval,
      ...(t.approvalResolverToolRef ? { approvalResolverToolRef: t.approvalResolverToolRef } : {}),
      approvalRuleSummary: t.approvalRuleSummary,
    })),
  }));

  const lines: string[] = [
    "UX -> DATA MODEL -> TOOL MUTABILITY & APPROVAL CONTRACT (AUTHORITATIVE):",
    `- Approver Resolver Tool: ${APPROVER_RESOLVER_TOOL_REF} (invoked with approvalContext + metadata to determine who approves gated writes).`,
    "- STRICT UI RULE: Render READ_ONLY fields ONLY as display metrics, text, or charts — NEVER generate editable inputs for them.",
    "- STRICT UI RULE: Only generate editable forms/controls for fields explicitly marked UPDATABLE, wired to their listed UPDATE tool.",
    "- STRICT UI RULE: If an UPDATE tool has requiresApproval=true, label the submit action as approval-gated (e.g. 'Submit for Approval') and show an approval notice.",
    "",
  ];

  for (const e of entities) {
    lines.push(`[${e.domainId}] ${e.modelId} (${e.modelLabel})`);
    lines.push(`  UX Surfaces: ${e.uxSurfaces.length > 0 ? e.uxSurfaces.join(", ") : "Dynamic / Ad-hoc UI"}`);
    lines.push(`  SELECT Tools (Read-Only): ${e.selectTools.join(", ") || "none"}`);
    lines.push(
      `  UPDATE Tools (Write): ${
        e.updateTools.length > 0
          ? e.updateTools
              .map((t) => `${t.toolRef} [${t.requiresApproval ? `APPROVAL_LOOP via ${t.approvalResolverToolRef ?? APPROVER_RESOLVER_TOOL_REF}` : "DIRECT_WRITE"}: ${t.approvalRuleSummary}]`)
              .join("; ")
          : "none (Model is strictly READ-ONLY)"
      }`,
    );
    lines.push(`  READ_ONLY Fields: ${e.readOnlyFields.map((f) => `${f.key} (${f.type})`).join(", ") || "none"}`);
    lines.push(
      `  UPDATABLE Fields: ${
        e.updatableFields.length > 0
          ? e.updatableFields
              .map((f) => `${f.key} -> ${f.updateToolRef}(${f.updateInputField ?? f.key})${f.requiresApproval ? " [APPROVAL]" : " [DIRECT]"}`)
              .join(", ")
          : "none"
      }`,
    );
  }

  return {
    generatedAt: new Date().toISOString(),
    tenantId,
    approverResolverToolRef: APPROVER_RESOLVER_TOOL_REF,
    entities,
    promptBlock: lines.join("\n"),
  };
}

export function enrichApprovalRecord(record: ApprovalRecord): CapabilityLineageResponse["pendingApprovals"][number] {
  const payload = record.payload ?? {};
  const resolvedApprover =
    payload._resolvedApprover && typeof payload._resolvedApprover === "object"
      ? (payload._resolvedApprover as ResolvedApprover)
      : undefined;
  const resolverTrace =
    payload._resolverTrace && typeof payload._resolverTrace === "object"
      ? (payload._resolverTrace as ApprovalResolverResult)
      : undefined;
  const approvalContext =
    payload._approvalContext && typeof payload._approvalContext === "object"
      ? (payload._approvalContext as Record<string, unknown>)
      : undefined;
  const slaDeadlineAt = typeof payload._slaDeadlineAt === "string" ? payload._slaDeadlineAt : undefined;
  const escalationHistory = Array.isArray(payload._escalationHistory)
    ? (payload._escalationHistory as CapabilityLineageResponse["pendingApprovals"][number]["escalationHistory"])
    : undefined;
  const outboundDeliveries = Array.isArray(payload._outboundDeliveries)
    ? (payload._outboundDeliveries as CapabilityLineageResponse["pendingApprovals"][number]["outboundDeliveries"])
    : undefined;

  return {
    id: record.id,
    status: record.status,
    riskLevel: record.riskLevel,
    domain: record.domain,
    sfieldToolRef: record.sfieldToolRef,
    recordId: record.recordId,
    action: record.action,
    title: record.title,
    summary: record.summary,
    payloadDigest: record.payloadDigest,
    payload: record.payload,
    requester: record.requester,
    dualControl: record.dualControl,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    ...(record.decidedBy ? { decidedBy: record.decidedBy } : {}),
    ...(record.decidedAt ? { decidedAt: record.decidedAt } : {}),
    ...(record.comment ? { comment: record.comment } : {}),
    ...(record.executionResult ? { executionResult: record.executionResult } : {}),
    ...(resolvedApprover ? { resolvedApprover } : {}),
    ...(approvalContext ? { approvalContext } : {}),
    ...(resolverTrace ? { resolverTrace } : {}),
    ...(slaDeadlineAt ? { slaDeadlineAt } : {}),
    ...(escalationHistory ? { escalationHistory } : {}),
    ...(outboundDeliveries ? { outboundDeliveries } : {}),
  };
}

export function buildCapabilityLineageView(
  deps: CapabilityLineageDeps,
  filterDomain?: DomainPackId,
): CapabilityLineageResponse {
  const domainsToInspect = filterDomain ? DOMAIN_PACKS.filter((p) => p.id === filterDomain) : DOMAIN_PACKS;
  const entries: CapabilityLineageEntry[] = [];

  for (const pack of domainsToInspect) {
    const downstream = deps.downstreamByDomain(pack.id);
    const workbench = deps.sphotonCatalog.domainWorkbenchView(pack.id, downstream);
    const toolsByRef = new Map(workbench.tools.map((t) => [t.toolRef, t]));

    for (const model of workbench.models) {
      const builtinCap = BUILTIN_UPDATE_CAPABILITIES.find(
        (b) => b.domainId === pack.id && b.modelId === model.id,
      );

      // 1. SELECT (read) tools for this model
      const selectTools: ToolLineageNode[] = [];
      for (const tRef of model.toolRefs) {
        const desc = toolsByRef.get(tRef);
        selectTools.push({
          toolRef: tRef,
          operation: "select",
          label: desc?.id ?? tRef,
          description: desc?.description || `Reads ${model.label} records.`,
          source: tRef.startsWith("smass.") ? "smass_virtual" : tRef.startsWith("int.") ? "integration_task" : "sfield_builtin",
          inputFields: desc?.inputFields ?? [],
          outputFields: (desc?.outputFields ?? []).map((f) => ({ path: f.path, type: f.type })),
          requiresApproval: false,
          approvalPolicyMode: "none",
          approvalRuleSummary: "Read-only SELECT — no approval required",
        });
      }
      if (model.virtualReadToolRef && !selectTools.some((t) => t.toolRef === model.virtualReadToolRef)) {
        selectTools.push({
          toolRef: model.virtualReadToolRef,
          operation: "select",
          label: `${model.label} (Virtual Read)`,
          description: `Compiled smass virtual read tool for ${model.id}.`,
          source: "smass_virtual",
          inputFields: [],
          outputFields: model.fields.map((f) => ({ path: f.outputPath || f.key, type: f.type ?? "string" })),
          requiresApproval: false,
          approvalPolicyMode: "none",
          approvalRuleSummary: "Read-only virtual SELECT — no approval required",
        });
      }

      // 2. UPDATE (write) tools for this model
      const updateTools: ToolLineageNode[] = [];
      if (builtinCap) {
        updateTools.push(builtinCap.tool);
      }
      for (const act of model.actions) {
        if (updateTools.some((t) => t.toolRef === act.toolRef)) continue;
        const desc = toolsByRef.get(act.toolRef);
        updateTools.push({
          toolRef: act.toolRef,
          operation: "update",
          label: act.label,
          description: desc?.description || `Mutates ${model.label} via ${act.label}.`,
          source: "sfield_builtin",
          inputFields: desc?.inputFields ?? [],
          outputFields: (desc?.outputFields ?? []).map((f) => ({ path: f.path, type: f.type })),
          requiresApproval: true,
          approvalPolicyMode: "tool_resolved",
          approvalResolverToolRef: APPROVER_RESOLVER_TOOL_REF,
          approvalRuleSummary: `Evaluated by ${APPROVER_RESOLVER_TOOL_REF} with approval context & metadata`,
        });
      }

      // 3. Field-level READ_ONLY vs UPDATABLE capabilities
      const updatableByFieldKey = new Map(
        (builtinCap?.updatableFields ?? []).map((u) => [u.fieldKey, u]),
      );
      const fields: FieldCapability[] = [];
      const seenKeys = new Set<string>();
      for (const f of model.fields) {
        seenKeys.add(f.key);
        const upd = updatableByFieldKey.get(f.key);
        const isUpdatable = Boolean(upd) || (f.writable && updateTools.length > 0);
        fields.push({
          key: f.key,
          label: f.label,
          type: f.type ?? "string",
          access: isUpdatable ? "updatable" : "read_only",
          selectToolRef: f.toolRef || selectTools[0]?.toolRef || model.id,
          outputPath: f.outputPath || f.key,
          ...(isUpdatable ? { updateToolRef: builtinCap?.tool.toolRef ?? updateTools[0]?.toolRef } : {}),
          ...(upd?.inputField ? { updateInputField: upd.inputField } : {}),
          requiresApproval: upd ? upd.requiresApproval : isUpdatable,
          ...(isUpdatable ? { approvalResolverToolRef: APPROVER_RESOLVER_TOOL_REF } : {}),
          ...(upd?.approvalHint ? { approvalHint: upd.approvalHint } : {}),
          exposedToUi: f.exposed,
        });
      }
      // Include virtual/write-only editable fields (e.g. triage note, beneficiaryName) that aren't in read schema yet
      for (const u of builtinCap?.updatableFields ?? []) {
        if (seenKeys.has(u.fieldKey)) continue;
        fields.push({
          key: u.fieldKey,
          label: u.label,
          type: u.type,
          access: "updatable",
          selectToolRef: selectTools[0]?.toolRef || model.id,
          outputPath: u.fieldKey,
          updateToolRef: builtinCap!.tool.toolRef,
          updateInputField: u.inputField,
          requiresApproval: u.requiresApproval,
          approvalResolverToolRef: APPROVER_RESOLVER_TOOL_REF,
          approvalHint: u.approvalHint,
          exposedToUi: true,
        });
      }

      const readOnlySet = new Set(fields.filter((f) => f.access === "read_only").map((f) => f.key));
      const updatableSet = new Set(fields.filter((f) => f.access === "updatable").map((f) => f.key));

      // 4. UX Surfaces linked to this model
      const uxSurfaces: UxLineageNode[] = [];
      for (const ux of builtinCap?.builtinUx ?? []) {
        uxSurfaces.push({
          id: ux.id,
          kind: "builtin_experience",
          name: ux.name,
          target: ux.target,
          boundFields: ux.boundFields,
          readOnlyFields: ux.boundFields.filter((k) => readOnlySet.has(k)),
          updatableFields: ux.boundFields.filter((k) => updatableSet.has(k)),
        });
      }

      const modelLineage = workbench.lineage[model.id];
      for (const layoutName of modelLineage?.uiLayouts ?? []) {
        const match = downstream.uiLayouts.find((l) => l.name === layoutName);
        const boundFields = fields.filter((f) => match?.refs.some((r) => r.includes(f.key) || r.includes(f.outputPath))).map((f) => f.key);
        uxSurfaces.push({
          id: match?.id ?? `layout_${layoutName}`,
          kind: "published_layout",
          name: layoutName,
          ...(match?.target ? { target: match.target } : {}),
          boundFields,
          readOnlyFields: boundFields.filter((k) => readOnlySet.has(k)),
          updatableFields: boundFields.filter((k) => updatableSet.has(k)),
        });
      }
      for (const widgetName of modelLineage?.widgets ?? []) {
        const match = downstream.widgets.find((w) => w.name === widgetName);
        const boundFields = fields.filter((f) => match?.refs.some((r) => r.includes(f.key) || r.includes(f.outputPath))).map((f) => f.key);
        uxSurfaces.push({
          id: match?.id ?? `widget_${widgetName}`,
          kind: "widget",
          name: widgetName,
          boundFields,
          readOnlyFields: boundFields.filter((k) => readOnlySet.has(k)),
          updatableFields: boundFields.filter((k) => updatableSet.has(k)),
        });
      }
      for (const ruleName of modelLineage?.ccreRules ?? []) {
        uxSurfaces.push({
          id: `ccre_${ruleName}`,
          kind: "ccre_rule",
          name: ruleName,
          boundFields: fields.map((f) => f.key).slice(0, 4),
          readOnlyFields: fields.filter((f) => f.access === "read_only").map((f) => f.key).slice(0, 4),
          updatableFields: [],
        });
      }

      entries.push({
        id: `${pack.id}::${model.id}`,
        domainId: pack.id,
        modelId: model.id,
        modelLabel: model.label,
        modelMode: model.virtualReadToolRef ? "virtual" : model.mode === "store_backed" ? "store_backed" : "tool_backed",
        uxSurfaces,
        fields,
        selectTools,
        updateTools,
        readOnlyCount: fields.filter((f) => f.access === "read_only").length,
        updatableCount: fields.filter((f) => f.access === "updatable").length,
        gatedUpdateCount: updateTools.filter((t) => t.requiresApproval).length,
      });
    }
  }

  // Also add configured Integrations & Task Contracts (SELECT vs UPDATE)
  if (!filterDomain) {
    const snap = deps.integrationTasks.view(new Set(), false);
    const integrations = snap.integrations;
    const contracts = snap.contracts;
    for (const integration of integrations) {
      const intContracts = contracts.filter((c) => c.integrationId === integration.id);
      if (intContracts.length === 0) continue;
      const selectTools: ToolLineageNode[] = [];
      const updateTools: ToolLineageNode[] = [];
      const fields: FieldCapability[] = [];

      for (const c of intContracts) {
        const inputProps = ((c.inputSchema as { properties?: Record<string, { type?: string }> })?.properties) ?? {};
        const outputProps = ((c.outputSchema as { properties?: Record<string, { type?: string }> })?.properties) ?? {};
        const reqSet = new Set<string>(((c.inputSchema as { required?: string[] })?.required) ?? []);
        const inputFields = Object.entries(inputProps).map(([k, v]) => ({ path: k, type: v?.type ?? "string", required: reqSet.has(k) }));
        const outputFields = Object.entries(outputProps).map(([k, v]) => ({ path: k, type: v?.type ?? "string" }));
        const isWrite = c.effect === "write";
        const gated = isWrite && c.approvalPolicy.mode !== "none";
        const node: ToolLineageNode = {
          toolRef: c.ref,
          operation: isWrite ? "update" : "select",
          label: `${integration.name}: ${c.taskId}`,
          description: c.description,
          source: "integration_task",
          inputFields,
          outputFields,
          requiresApproval: gated,
          approvalPolicyMode: gated ? (c.approvalPolicy.mode === "always" ? "always" : "conditional") : "none",
          ...(gated ? { approvalResolverToolRef: APPROVER_RESOLVER_TOOL_REF } : {}),
          approvalRuleSummary: gated
            ? c.approvalPolicy.when.length > 0
              ? `Approval required when ${c.approvalPolicy.when.map((w) => `${w.field} ${w.op} ${String(w.value)}`).join(" & ")} (routed via ${APPROVER_RESOLVER_TOOL_REF})`
              : `Always requires approval via ${APPROVER_RESOLVER_TOOL_REF}`
            : isWrite
              ? "Direct write (no approval gate configured)"
              : "Read-only SELECT — no approval required",
          ...(isWrite ? { samplePayload: Object.fromEntries(inputFields.map((f) => [f.path, f.path === "priority" ? "P1" : `sample_${f.path}`])) } : {}),
        };
        if (isWrite) {
          updateTools.push(node);
          for (const f of inputFields) {
            fields.push({
              key: `${c.taskId}.${f.path}`,
              label: `${c.taskId}: ${f.path}`,
              type: f.type,
              access: "updatable",
              selectToolRef: selectTools[0]?.toolRef ?? c.ref,
              outputPath: f.path,
              updateToolRef: c.ref,
              updateInputField: f.path,
              requiresApproval: gated,
              ...(gated ? { approvalResolverToolRef: APPROVER_RESOLVER_TOOL_REF } : {}),
              approvalHint: node.approvalRuleSummary,
              exposedToUi: true,
            });
          }
        } else {
          selectTools.push(node);
          for (const f of outputFields.slice(0, 6)) {
            fields.push({
              key: `${c.taskId}.${f.path}`,
              label: `${c.taskId}: ${f.path}`,
              type: f.type,
              access: "read_only",
              selectToolRef: c.ref,
              outputPath: f.path,
              requiresApproval: false,
              exposedToUi: Boolean(c.customerExperience),
            });
          }
        }
      }

      entries.push({
        id: `integration::${integration.id}`,
        domainId: "it_ops",
        modelId: `integration.${integration.id}`,
        modelLabel: `${integration.name} (Integration)`,
        modelMode: "integration",
        uxSurfaces: [
          {
            id: `ux_int_${integration.id}`,
            kind: "builtin_experience",
            name: `${integration.name} Copilot & Chat Surface`,
            target: `/integrations`,
            boundFields: fields.map((f) => f.key),
            readOnlyFields: fields.filter((f) => f.access === "read_only").map((f) => f.key),
            updatableFields: fields.filter((f) => f.access === "updatable").map((f) => f.key),
          },
        ],
        fields,
        selectTools,
        updateTools,
        readOnlyCount: fields.filter((f) => f.access === "read_only").length,
        updatableCount: fields.filter((f) => f.access === "updatable").length,
        gatedUpdateCount: updateTools.filter((t) => t.requiresApproval).length,
      });
    }
  }

  const llmManifest = buildLlmUiCapabilityManifest(entries, deps.tenantId);
  const allApprovals = deps.approvalStore.list().slice(0, 40).map(enrichApprovalRecord);

  return {
    tenantId: deps.tenantId,
    generatedAt: new Date().toISOString(),
    approverResolverToolRef: APPROVER_RESOLVER_TOOL_REF,
    summary: {
      totalModels: entries.length,
      totalUxSurfaces: entries.reduce((sum, e) => sum + e.uxSurfaces.length, 0),
      totalSelectTools: entries.reduce((sum, e) => sum + e.selectTools.length, 0),
      totalUpdateTools: entries.reduce((sum, e) => sum + e.updateTools.length, 0),
      readOnlyFields: entries.reduce((sum, e) => sum + e.readOnlyCount, 0),
      updatableFields: entries.reduce((sum, e) => sum + e.updatableCount, 0),
      approvalGatedTools: entries.reduce((sum, e) => sum + e.gatedUpdateCount, 0),
      pendingApprovals: allApprovals.filter((a) => a.status === "pending").length,
    },
    entries,
    llmManifest,
    pendingApprovals: allApprovals,
  };
}

function mapApprovalDomain(domainId: DomainPackId, toolRef: string): ApprovalDomain {
  if (toolRef.startsWith("int.")) return "integration";
  if (domainId === "it_ops") return "ops_incident";
  if (domainId === "sales_revops") return "sales_deal";
  return "customer360";
}

function applyActualDomainMutation(input: {
  domainId: DomainPackId;
  toolRef: string;
  recordId: string;
  action: string;
  payload: Record<string, unknown>;
  actor: string;
  approvalId?: string;
}, deps: Pick<CapabilityLineageDeps, "goalStore" | "opsStore" | "salesStore" | "writeAudit">): {
  sfieldRunId: string;
  summary: string;
  responsePreview: string;
} {
  const sfieldRunId = `run_upd_${randomUUID().replaceAll("-", "").slice(0, 14)}`;
  let summary = input.domainId === "wealth"
    ? `Approved and recorded locally for ${input.toolRef} (${input.action}) on ${input.recordId}. External funding-system receipt required to confirm funds moved.`
    : `Executed ${input.toolRef} (${input.action}) on ${input.recordId}.`;
  let previewObj: Record<string, unknown> = {
    ok: true,
    recordedLocally: input.domainId === "wealth",
    toolRef: input.toolRef,
    recordId: input.recordId,
    action: input.action,
    appliedPayload: input.payload,
    executedBy: input.actor,
  };

  if (input.domainId === "wealth" && deps.goalStore) {
    const monthlyContributionCents = typeof input.payload.monthlyContributionCents === "number" && input.payload.monthlyContributionCents > 0
      ? Math.round(input.payload.monthlyContributionCents)
      : (/contribution/i.test(input.toolRef) || /contribution/i.test(input.action))
        && typeof input.payload.amountCents === "number" && input.payload.amountCents > 0
        ? Math.round(input.payload.amountCents)
        : undefined;
    const targetCents = typeof input.payload.targetCents === "number" && input.payload.targetCents > 0
      ? Math.round(input.payload.targetCents)
      : (/target/i.test(input.toolRef) || /target/i.test(input.action))
        && typeof input.payload.amountCents === "number" && input.payload.amountCents > 0
        ? Math.round(input.payload.amountCents)
        : undefined;
    if (monthlyContributionCents !== undefined || targetCents !== undefined) {
      const saved = deps.goalStore.upsertHomeGoal(input.recordId, {
        ...(monthlyContributionCents !== undefined ? { monthlyContributionCents } : {}),
        ...(targetCents !== undefined ? { targetCents } : {}),
      });
      summary = `Saved ${saved.name} for ${input.recordId} (monthly contribution: $${Math.round(saved.monthlyContributionCents / 100).toLocaleString("en-US")}/mo, target: $${Math.round(saved.targetCents / 100).toLocaleString("en-US")}) via ${input.toolRef}.`;
      previewObj = {
        ok: true,
        goalId: saved.id,
        personaId: saved.personaId,
        monthlyContributionCents: saved.monthlyContributionCents,
        targetCents: saved.targetCents,
        savedCents: saved.savedCents,
        executedBy: input.actor,
      };
    }
  } else if (input.domainId === "it_ops" && deps.opsStore) {
    const target = deps.opsStore.findById(input.recordId) ?? deps.opsStore.primaryIncident();
    const note = typeof input.payload.note === "string" && input.payload.note.trim() ? input.payload.note.trim() : `Updated via ${input.toolRef}`;
    const decision = /rollback/i.test(input.action) || /rollback/i.test(String(input.payload.action ?? ""))
      ? "approve_rollback" as const
      : /resolve/i.test(input.action)
        ? "resolve" as const
        : "escalate" as const;
    const updated = deps.opsStore.decide(target.id, { decision, note, actor: input.actor });
    if (updated) {
      summary = `Updated incident ${updated.id} (${updated.service}) -> status: ${updated.status} via ${input.toolRef}.`;
      previewObj = { incidentId: updated.id, status: updated.status, severity: updated.severity, note };
    }
  } else if (input.domainId === "sales_revops" && deps.salesStore) {
    const target = deps.salesStore.list().find((d) => d.id === input.recordId) ?? deps.salesStore.primaryDeal();
    const note = typeof input.payload.note === "string" && input.payload.note.trim() ? input.payload.note.trim() : `Updated via ${input.toolRef}`;
    const discountPct = typeof input.payload.discountPct === "number" ? input.payload.discountPct : undefined;
    const decision = discountPct !== undefined || /discount/i.test(input.action)
      ? "approve_discount" as const
      : "advance_stage" as const;
    const updated = deps.salesStore.decide(target.id, {
      decision,
      note,
      actor: input.actor,
    });
    if (updated) {
      summary = `Updated deal ${updated.id} (${updated.accountName}) -> stage: ${updated.stage} via ${input.toolRef}.`;
      previewObj = { dealId: updated.id, account: updated.accountName, stage: updated.stage, ...(discountPct !== undefined ? { discountPct } : {}) };
    }
  }

  deps.writeAudit?.record({
    domain: input.domainId === "it_ops" ? "ops_incident" : input.domainId === "sales_revops" ? "sales_deal" : "customer360",
    recordId: input.recordId,
    action: input.action,
    actor: input.actor,
    sfieldToolRef: input.toolRef,
    sfieldRunId,
    status: "succeeded",
    ...(input.approvalId ? { approvalId: input.approvalId } : {}),
    summary,
  });

  return {
    sfieldRunId,
    summary,
    responsePreview: JSON.stringify(previewObj).slice(0, 580),
  };
}

/**
 * Step 1 of the Approval Loop:
 * Calls `approval.resolver.resolve@1.0.0` with full approval context & metadata.
 * - If auto-approved -> executes immediately.
 * - If approval required -> creates a digest-bound pending approval in ApprovalStore carrying the resolved approver & metadata.
 */
export function executeGovernedUpdate(
  input: GovernedUpdateRequest,
  deps: Pick<CapabilityLineageDeps, "approvalStore" | "systemConfig" | "goalStore" | "opsStore" | "salesStore" | "writeAudit"> & {
    dispatcher?: ApprovalDispatcher;
    origin?: string;
  },
  operatorName: string,
):
  | {
      status: "executed";
      resolverTrace: ApprovalResolverResult;
      executionResult: { sfieldRunId: string; summary: string; responsePreview: string };
    }
  | {
      status: "pending_approval";
      resolverTrace: ApprovalResolverResult;
      approval: CapabilityLineageResponse["pendingApprovals"][number];
    } {
  const requester = input.requestedBy?.trim() || operatorName;
  const approvalContext: ApprovalResolverContext = {
    domainId: input.domainId,
    toolRef: input.toolRef,
    entityId: input.entityId,
    recordId: input.recordId || "default",
    action: input.action || "update",
    operation: "update",
    requestedBy: requester,
    payload: input.payload,
    metadata: {
      ...input.metadata,
      ...(input.uxSurfaceId ? { uxSurfaceId: input.uxSurfaceId } : {}),
    },
  };

  const resolverTrace = resolveApproverViaTool(approvalContext, { systemConfig: deps.systemConfig });

  if (!resolverTrace.requiresApproval) {
    const executionResult = applyActualDomainMutation(
      {
        domainId: input.domainId,
        toolRef: input.toolRef,
        recordId: approvalContext.recordId,
        action: approvalContext.action,
        payload: input.payload,
        actor: requester,
      },
      deps,
    );
    return { status: "executed", resolverTrace, executionResult };
  }

  const approvalDomain = mapApprovalDomain(input.domainId, input.toolRef);
  const record = deps.approvalStore.createPending({
    targetKind: input.toolRef.startsWith("int.") ? "integration_task" : "domain_write",
    sfieldToolRef: input.toolRef,
    domain: approvalDomain,
    recordId: approvalContext.recordId,
    action: approvalContext.action,
    title: `${input.toolRef} (${input.entityId})`,
    summary: `${resolverTrace.reason} Routed to ${resolverTrace.approver.name} (${resolverTrace.approver.role}).`,
    riskLevel: resolverTrace.riskLevel,
    dualControl: resolverTrace.dualControl,
    requester,
    payload: {
      ...input.payload,
      _domainId: input.domainId,
      _entityId: input.entityId,
      _approvalContext: approvalContext,
      _resolvedApprover: resolverTrace.approver,
      _resolverTrace: resolverTrace,
    },
    details: [
      { label: "Update Tool", value: input.toolRef },
      { label: "Data Model", value: input.entityId },
      { label: "Approver (Resolved)", value: `${resolverTrace.approver.name} · ${resolverTrace.approver.role}` },
      { label: "Resolver Tool", value: resolverTrace.resolverToolRef },
      { label: "Policy", value: resolverTrace.policyRef },
      { label: "SLA / Channel", value: `${resolverTrace.approver.slaMinutes}m · ${resolverTrace.approver.channel}`.slice(0, 150) },
    ],
  });

  const dispatched = deps.dispatcher
    ? deps.dispatcher.dispatchForApproval(record, deps.origin ?? "http://127.0.0.1:4180", "created").record
    : record;

  return {
    status: "pending_approval",
    resolverTrace,
    approval: enrichApprovalRecord(dispatched),
  };
}

/**
 * Step 2 of the Approval Loop:
 * Resolved approver (or operator acting as approver) approves or denies the staged request.
 * On approve, atomically claims & executes the deferred update tool and marks executed.
 */
export function decideGovernedApproval(
  input: GovernedApprovalDecision,
  deps: Pick<CapabilityLineageDeps, "approvalStore" | "goalStore" | "opsStore" | "salesStore" | "writeAudit"> & {
    dispatcher?: ApprovalDispatcher;
  },
  operatorName: string,
): { ok: true; approval: CapabilityLineageResponse["pendingApprovals"][number] } | { ok: false; status: number; code: string; message: string } {
  const existing = deps.approvalStore.findById(input.approvalId);
  if (!existing) {
    return { ok: false, status: 404, code: "approval_not_found", message: `Approval ${input.approvalId} not found.` };
  }
  // Always attribute decisions to the actual deciding operator (never the assigned resolvedApprover).
  // Only allow explicit input.actor in local demo mode (operatorName === "local-operator") when supplied.
  const authenticatedOperator = operatorName.trim();
  const actor = authenticatedOperator && authenticatedOperator !== "local-operator"
    ? authenticatedOperator
    : (input.actor?.trim() || authenticatedOperator || "operator");

  const decided = deps.approvalStore.decide(input.approvalId, {
    decision: input.decision,
    actor,
    ...(input.comment ? { comment: input.comment } : {}),
  });
  if (!decided.ok) return decided;

  if (input.decision === "deny") {
    deps.writeAudit?.record({
      domain: decided.record.domain,
      recordId: decided.record.recordId,
      action: decided.record.action,
      actor,
      sfieldToolRef: decided.record.sfieldToolRef,
      sfieldRunId: `denied_${decided.record.id}`,
      status: "denied",
      approvalId: decided.record.id,
      summary: `Denied by ${actor}${input.comment ? `: ${input.comment}` : ""}`,
    });
    const enriched = enrichApprovalRecord(decided.record);
    deps.dispatcher?.emitChange({
      approvalId: enriched.id,
      status: enriched.status,
      eventType: "denied",
      resolvedApprover: enriched.resolvedApprover,
      decidedBy: enriched.decidedBy,
      comment: enriched.comment,
      updatedAt: new Date().toISOString(),
    });
    return { ok: true, approval: enriched };
  }

  const claimed = deps.approvalStore.claimForExecution(input.approvalId);
  if (!claimed.ok) {
    return { ok: false, status: 409, code: claimed.code, message: claimed.message };
  }

  const rawPayload = { ...claimed.record.payload };
  const domainId = (rawPayload._domainId as DomainPackId | undefined)
    ?? (claimed.record.domain === "ops_incident" ? "it_ops" : claimed.record.domain === "sales_deal" ? "sales_revops" : "wealth");
  const cleanPayload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawPayload)) {
    if (!k.startsWith("_")) cleanPayload[k] = v;
  }

  try {
    const exec = applyActualDomainMutation(
      {
        domainId,
        toolRef: claimed.record.sfieldToolRef,
        recordId: claimed.record.recordId,
        action: claimed.record.action,
        payload: cleanPayload,
        actor,
        approvalId: claimed.record.id,
      },
      deps,
    );
    const executed = deps.approvalStore.markExecuted(claimed.record.id, {
      summary: exec.summary,
      sfieldRunId: exec.sfieldRunId,
      responsePreview: exec.responsePreview,
    });
    const enriched = enrichApprovalRecord(executed ?? claimed.record);
    deps.dispatcher?.emitChange({
      approvalId: enriched.id,
      status: enriched.status,
      eventType: "approved_executed",
      resolvedApprover: enriched.resolvedApprover,
      decidedBy: enriched.decidedBy,
      comment: enriched.comment,
      executionResult: enriched.executionResult,
      updatedAt: new Date().toISOString(),
    });
    return { ok: true, approval: enriched };
  } catch (err) {
    deps.approvalStore.releaseClaim(claimed.record.id);
    return {
      ok: false,
      status: 500,
      code: "approval_execution_failed",
      message: err instanceof Error ? err.message : "Could not execute approved update.",
    };
  }
}
