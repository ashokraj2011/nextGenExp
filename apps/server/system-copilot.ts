/**
 * Conversational System Config Copilot — lets operators inspect, author, version, roll back,
 * export/import, escalate approvals, and execute compound multi-step natural-language changes
 * across all tenant configs stored in the unified `system` DB schema
 * (`system_entities` + `system_entity_revisions`).
 */
import { z } from "zod";
import { DOMAIN_PACKS, type DomainPackId } from "../../packages/contracts/domain-packs";
import {
  approvalResolverRuleInputSchema,
  type CapabilityLineageResponse,
} from "../../packages/contracts/capability-lineage";
import type {
  SystemConfigKind,
  SystemCopilotCard,
  SystemCopilotResponse,
} from "../../packages/contracts/system-config";
import type { ApprovalDispatcher } from "./approval-dispatcher";
import { callConfiguredLlmJson } from "./dynamic-ui-generator";
import type { GatewaySettings } from "./gateway";
import type { IdentityRbacService } from "./identity-rbac";
import type { IntegrationTaskStore } from "./integration-tasks";
import type { McpExposureStore } from "./mcp-exposure-store";
import type { SphotonCatalogService } from "./sphoton-catalog";
import type { SystemConfigStore } from "./system-config-store";

export interface SystemCopilotDeps {
  systemConfig: SystemConfigStore;
  sphotonCatalog: SphotonCatalogService;
  integrationTasks: IntegrationTaskStore;
  mcpExposure: McpExposureStore;
  operatorName: string;
  buildLineage?: () => CapabilityLineageResponse;
  dispatcher?: ApprovalDispatcher;
  identityRbac?: IdentityRbacService;
  origin?: string;
  gateway?: GatewaySettings | null;
  dataDir?: string;
}

export function reloadAllControlPlaneStores(deps: Pick<SystemCopilotDeps, "sphotonCatalog" | "integrationTasks" | "mcpExposure" | "identityRbac">) {
  deps.sphotonCatalog.reloadFromSystemConfig();
  deps.integrationTasks.reloadFromSystemConfig();
  deps.mcpExposure.reloadFromSystemConfig();
  deps.identityRbac?.reloadFromSystemConfig();
}

function summarizeCounts(entities: ReturnType<SystemConfigStore["list"]>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const e of entities) {
    counts[e.kind] = (counts[e.kind] ?? 0) + 1;
  }
  return counts;
}

function detectKindFilter(lower: string): SystemConfigKind | undefined {
  if (/\b(identity\s*provider|sso|ciam|idp)\b/.test(lower)) return "identity_provider";
  if (/\b(rbac|role\s*mapping)\b/.test(lower)) return "rbac_policy";
  if (/\b(secret\s*ref|vault\s*secret)\b/.test(lower)) return "secret_ref";
  if (/\b(auth\s*mode)\b/.test(lower)) return "auth_mode";
  if (/\b(approval\s*resolver|approval\s*rule)\b/.test(lower)) return "approval_resolver";
  if (/\b(virtual\s*model|smass\s*model|vdm)\b/.test(lower)) return "smass_virtual_model";
  if (/\b(relation|er\s*link|foreign\s*key)\b/.test(lower)) return "smass_relation";
  if (/\b(exposure|sphoton|binding\s*override)\b/.test(lower)) return "sphoton_exposure";
  if (/\b(task\s*contract|contract|tool\s*contract)\b/.test(lower)) return "task_contract";
  if (/\b(integration|api\s*connection)\b/.test(lower)) return "integration";
  if (/\b(mcp)\b/.test(lower)) return "mcp_exposure";
  return undefined;
}

function findMatchingEntity(message: string, entities: ReturnType<SystemConfigStore["list"]>) {
  const lower = message.toLowerCase();
  return (
    entities.find((e) => lower.includes(e.entityId.toLowerCase())) ??
    entities.find((e) => e.label.length >= 3 && lower.includes(e.label.toLowerCase()))
  );
}

function inferDomainForTool(toolRef: string, text: string): DomainPackId {
  const lower = `${toolRef} ${text}`.toLowerCase();
  if (lower.includes("ops.") || lower.includes("it_ops") || lower.includes("incident") || lower.includes("itsm")) return "it_ops";
  if (lower.includes("sales.") || lower.includes("sales_revops") || lower.includes("deal") || lower.includes("discount")) return "sales_revops";
  return "wealth";
}

function parseApprovalRuleClause(clause: string): z.infer<typeof approvalResolverRuleInputSchema> | null {
  if (!/\b(add|create|set|configure|update|save)\b/i.test(clause) || !/\b(approval\s+rule|approval\s+resolver|approver\s+rule|route\s+.*approval)\b/i.test(clause)) {
    return null;
  }
  const toolMatch = clause.match(/([a-z][a-z0-9_.-]+@\d+\.\d+\.\d+)/i);
  const toolRef = toolMatch?.[1] ?? (
    /transfer|funding/i.test(clause) ? "funding.transfer.execute@1.0.0"
      : /discount|deal/i.test(clause) ? "sales.deal.update@1.0.0"
        : /incident|rollback/i.test(clause) ? "ops.incident.update@1.0.0"
          : /goal|saving/i.test(clause) ? "goal.savings.update@1.0.0"
            : "funding.transfer.execute@1.0.0"
  );
  const domainId = inferDomainForTool(toolRef, clause);

  // Parse dollar threshold (e.g. "$5,000", "$5k", "5000 dollars")
  let minAmountCents: number | undefined;
  const dollarMatch = clause.match(/(?:above|over|>=?|exceeding)\s*\$?\s*([\d,]+(?:\.\d+)?)\s*(k)?/i);
  if (dollarMatch && !clause.includes("%")) {
    const rawNum = Number(dollarMatch[1]!.replaceAll(",", ""));
    if (Number.isFinite(rawNum)) {
      const dollars = dollarMatch[2] ? rawNum * 1000 : rawNum;
      minAmountCents = Math.round(dollars * 100);
    }
  }
  // Parse percentage threshold (e.g. "above 10%", "> 12%")
  let minDiscountPct: number | undefined;
  const pctMatch = clause.match(/(?:above|over|>=?|exceeding)\s*(\d+(?:\.\d+)?)\s*%/i);
  if (pctMatch) {
    const pct = Number(pctMatch[1]);
    if (Number.isFinite(pct)) minDiscountPct = pct;
  }
  // Parse approver name & role (e.g. "routing to Maya Patel (Risk Lead)" or "to Alex Rivera (CFO)")
  const routeMatch = clause.match(/\b(?:routing\s+to|route\s+to|assigned?\s+to|approver\s*(?:is|:)?\s*|to)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+){0,2})(?:\s*\(([^)]+)\))?/);
  const approverName = routeMatch?.[1]?.trim() || "Risk Approver";
  const approverRole = routeMatch?.[2]?.trim() || "Approval Officer";

  // Parse SLA minutes (e.g. "10m SLA", "15 min SLA", "sla 20m")
  const slaMatch = clause.match(/(\d+)\s*(?:m|min|mins|minutes?)\s*sla|sla\s*(?:of\s*)?(\d+)\s*(?:m|min|mins|minutes?)?/i);
  const slaMinutes = Math.max(1, Number(slaMatch?.[1] ?? slaMatch?.[2] ?? 15));

  // Parse optional channel (e.g. "slack:#risk-desk")
  const channelMatch = clause.match(/(slack:#[a-z0-9_-]+|pagerduty:[a-z0-9_-]+|teams:#[a-z0-9_-]+)/i);
  const channel = channelMatch ? `approvals-chat · ${channelMatch[1]}` : "approvals-chat · slack:#approvals";

  // Parse optional escalation backup (e.g. "escalating to Jordan Lee (CRO)")
  const escMatch = clause.match(/\b(?:escalat(?:e|ing)\s+to|backup\s+)\s*([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+){0,2})(?:\s*\(([^)]+)\))?/);
  const dualControl = /\bdual\s*control\b/i.test(clause);

  return approvalResolverRuleInputSchema.parse({
    domainId,
    toolRef,
    label: `${approverRole} rule for ${toolRef}`,
    requiresApproval: true,
    ...(minAmountCents !== undefined ? { minAmountCents } : {}),
    ...(minDiscountPct !== undefined ? { minDiscountPct } : {}),
    riskLevel: "high",
    dualControl,
    approverName,
    approverRole,
    approverTeam: "Tenant Governance",
    channel,
    slaMinutes,
    ...(escMatch?.[1] ? { escalationName: escMatch[1].trim(), escalationRole: escMatch[2]?.trim() || "Escalation Executive" } : {}),
  });
}

function handleSingleClause(message: string, deps: SystemCopilotDeps): SystemCopilotResponse {
  const { systemConfig, sphotonCatalog, operatorName } = deps;
  const lower = message.toLowerCase();
  const allEntities = systemConfig.list();

  // 00. Switch Auth Mode: POC Demo Mode (all auth/RBAC OFF) <-> Enterprise Enforced
  if (deps.identityRbac && /\b(poc\s*demo|demo\s*mode|disable\s+auth|switch\s+off\s+auth|turn\s+off\s+auth|bypass\s+auth)\b/.test(lower)) {
    const security = deps.identityRbac.setAuthMode("poc_demo", operatorName);
    return {
      reply: "Switched to **POC Demo Mode** — all Workforce SSO, Customer CIAM, and RBAC checks are switched **OFF** for frictionless demos (recorded in `system_entities` with revision history).",
      cards: [{ kind: "identity_security", security }],
      suggestedPrompts: ["Enable enterprise auth enforcement", "Show UX to data model to tools lineage", "Show system catalog"],
    };
  }
  if (deps.identityRbac && /\b(enforce\s+(?:enterprise\s+)?auth|enable\s+(?:enterprise\s+)?auth|enforce\s+(?:sso|rbac)|strict\s+auth|turn\s+on\s+auth)\b/.test(lower)) {
    const security = deps.identityRbac.setAuthMode("enforced", operatorName);
    return {
      reply: "Switched to **Enterprise Enforced Mode** — dual-plane **Workforce SSO** (Control Plane + Internal Workspaces) and **Customer CIAM / Host JWT** (External Wealth Chat) + RBAC isolation are now **ACTIVE**.",
      cards: [{ kind: "identity_security", security }],
      suggestedPrompts: ["Switch to POC demo mode", "Show approval loop", "Export tenant bundle"],
    };
  }
  if (deps.identityRbac && /\b(identity|sso|ciam|rbac|secret\s*vault|vault|auth\s*mode|security)\b/.test(lower) && !/\b(catalog|history|rollback|export|import)\b/.test(lower)) {
    const security = deps.identityRbac.view();
    return {
      reply: `Dual-Plane Identity & Secret Vault — current mode: **${security.pocDemoActive ? "POC Demo Mode (Auth OFF)" : "Enterprise Enforced"}**. Workforce SSO: **${security.workforceIdp.provider}**, Customer CIAM: **${security.customerIdp.provider}**, RBAC mappings: **${security.rbacPolicy.groupMappings.length}**, Vault secrets: **${security.secrets.length}** (\`${security.vaultProvider}\`).`,
      cards: [{ kind: "identity_security", security }],
      suggestedPrompts: [security.pocDemoActive ? "Enable enterprise auth enforcement" : "Switch to POC demo mode", "Show system catalog", "Export tenant bundle"],
    };
  }

  // A. Delete custom approval_resolver rule
  if (/\b(delete|remove)\b/.test(lower) && /\b(approval\s+rule|approval\s+resolver)\b/.test(lower)) {
    const toolMatch = message.match(/([a-z][a-z0-9_.-]+@\d+\.\d+\.\d+)/i);
    const target = toolMatch
      ? allEntities.find((e) => e.kind === "approval_resolver" && e.entityId.toLowerCase() === toolMatch[1]!.toLowerCase())
      : allEntities.find((e) => e.kind === "approval_resolver");
    if (target) {
      systemConfig.remove({
        domainId: target.domainId,
        kind: "approval_resolver",
        entityId: target.entityId,
        updatedBy: operatorName,
        changeNote: "Deleted approval resolver rule via System Config Copilot",
      });
      const updated = systemConfig.list();
      return {
        reply: `Deleted custom \`approval_resolver\` rule **${target.entityId}** from \`system_entities\` (tombstone revision recorded). Built-in resolver policy is active again.`,
        cards: [{ kind: "system_catalog", tenantId: systemConfig.tenantId, entities: updated, countsByKind: summarizeCounts(updated) }],
        suggestedPrompts: ["Show UX to data model to tools lineage", "Show system catalog", "Export tenant bundle"],
      };
    }
  }

  // B. Create / update custom approval_resolver rule via natural language
  const parsedRule = parseApprovalRuleClause(message);
  if (parsedRule) {
    const saved = systemConfig.upsert({
      domainId: parsedRule.domainId,
      kind: "approval_resolver",
      entityId: parsedRule.toolRef,
      label: parsedRule.label ?? `${parsedRule.approverRole} rule for ${parsedRule.toolRef}`,
      status: "published",
      payload: parsedRule,
      updatedBy: operatorName,
      changeNote: `Configured approval_resolver rule via System Config Copilot (${parsedRule.approverName}, ${parsedRule.approverRole})`,
    });
    const updated = systemConfig.list();
    const thresholdStr = parsedRule.minAmountCents !== undefined
      ? ` for amounts ≥ **$${(parsedRule.minAmountCents / 100).toLocaleString("en-US")}**`
      : parsedRule.minDiscountPct !== undefined
        ? ` for discounts ≥ **${parsedRule.minDiscountPct}%**`
        : "";
    return {
      reply: `Saved custom \`approval_resolver\` rule **${saved.entityId}** (rev **#${saved.revision}**) in \`system_entities\` — routing${thresholdStr} to **${parsedRule.approverName}** (${parsedRule.approverRole}) with **${parsedRule.slaMinutes}m SLA** (\`${parsedRule.channel}\`). Live immediately in \`approval.resolver.resolve@1.0.0\`.`,
      cards: [{ kind: "system_catalog", tenantId: systemConfig.tenantId, entities: updated, countsByKind: summarizeCounts(updated), filterKind: "approval_resolver" }],
      suggestedPrompts: ["Show approval loop", "Export tenant bundle", `Show history for ${saved.entityId}`],
    };
  }

  // C. Escalate pending approval via SLA escalation engine
  if (deps.dispatcher && /\bescalate\b/.test(lower)) {
    const aprMatch = message.match(/\b(apr_[a-zA-Z0-9_-]+)\b/);
    const lineage = deps.buildLineage?.();
    const targetId = aprMatch?.[1] ?? lineage?.pendingApprovals.find((a) => a.status === "pending")?.id;
    if (targetId) {
      const esc = deps.dispatcher.escalateApproval(targetId, deps.origin ?? "http://127.0.0.1:4180", `Escalated via System Config Copilot by ${operatorName}`);
      if (esc.ok) {
        const refreshed = deps.buildLineage?.();
        return {
          reply: `Escalated pending approval **${targetId}** from **${esc.escalation.fromApprover}** → **${esc.escalation.toApprover}** (${esc.escalation.toRole}) and dispatched **${esc.deliveries.length}** signed notification(s) + live SSE update.`,
          cards: refreshed ? [{
            kind: "approval_loop",
            approverResolverToolRef: refreshed.approverResolverToolRef,
            approvals: refreshed.pendingApprovals,
          }] : [],
          suggestedPrompts: ["Show approval loop", "Show UX to data model to tools lineage"],
        };
      }
      return {
        reply: `Could not escalate **${targetId}**: ${esc.message}`,
        cards: [],
        suggestedPrompts: ["Show approval loop", "Show system catalog"],
      };
    }
    return {
      reply: "There are currently no pending approvals to escalate.",
      cards: [],
      suggestedPrompts: ["Show UX to data model to tools lineage", "Show system catalog"],
    };
  }

  // 0. UX -> Data Model -> Tools Lineage & Mutability / LLM Dynamic UI Context
  if (deps.buildLineage && /\b(lineage|ux\s*[-–>]+|read[- ]?only|updatable|editable|select\s+vs\s+update|llm\s*(ui|context|manifest)|mutab|what\s+can\s+be\s+updated)\b/.test(lower)) {
    const lineage = deps.buildLineage();
    return {
      reply: `Showing the unified **UX → Data Model → Tools** lineage across **${lineage.summary.totalModels}** configured models: **${lineage.summary.totalSelectTools}** \`SELECT\` (read-only) tools, **${lineage.summary.totalUpdateTools}** \`UPDATE\` (write) tools (**${lineage.summary.approvalGatedTools}** approval-gated via \`${lineage.approverResolverToolRef}\`), **${lineage.summary.readOnlyFields}** read-only fields, and **${lineage.summary.updatableFields}** updatable fields.`,
      cards: [{ kind: "capability_lineage", lineage }],
      suggestedPrompts: ["Show approval loop", "Show system catalog", "Show health & drift", "Export tenant bundle"],
    };
  }

  // 0b. Approval Loop Queue & Approver Resolver
  if (deps.buildLineage && /\b(approval\s*loop|pending\s*approvals?|approver\s*resolver|who\s+approves|approvals?)\b/.test(lower)) {
    const lineage = deps.buildLineage();
    return {
      reply: `Approval Loop powered by **\`${lineage.approverResolverToolRef}\`** — currently **${lineage.summary.pendingApprovals}** pending approval(s) and **${lineage.pendingApprovals.length}** total tracked request(s).`,
      cards: [{
        kind: "approval_loop",
        approverResolverToolRef: lineage.approverResolverToolRef,
        approvals: lineage.pendingApprovals,
      }],
      suggestedPrompts: ["Show UX to data model to tools lineage", "Show system catalog", "Show health & drift"],
    };
  }

  // 1. Rollback `<entityId>` to revision `<N>`
  const rollbackMatch = message.match(/\b(?:rollback|restore|revert)\b.*?\b(?:rev(?:ision)?\s*#?(\d+))\b/i);
  if (rollbackMatch) {
    const targetRev = Number(rollbackMatch[1]);
    const entity = findMatchingEntity(message, allEntities);
    if (!entity) {
      return {
        reply: "Which config entity should I roll back? Pick one from the System Catalog below and click **History**.",
        cards: [{ kind: "system_catalog", tenantId: systemConfig.tenantId, entities: allEntities, countsByKind: summarizeCounts(allEntities) }],
        suggestedPrompts: ["Show system catalog", "Show system DB schema", "Export tenant bundle"],
      };
    }
    const restored = systemConfig.rollback({
      domainId: entity.domainId,
      kind: entity.kind,
      entityId: entity.entityId,
      targetRevision: targetRev,
      updatedBy: operatorName,
    });
    reloadAllControlPlaneStores(deps);
    const revisions = systemConfig.history(entity.domainId, entity.kind, entity.entityId);
    return {
      reply: `Rolled back **${restored.entityId}** (\`${restored.kind}\`) to revision **#${targetRev}** → created revision **#${restored.revision}** and hot-reloaded the live runtime.`,
      cards: [{ kind: "system_history", domainId: entity.domainId, entityKind: entity.kind, entityId: entity.entityId, revisions }],
      suggestedPrompts: ["Show system catalog", "Show health & drift", "Export tenant bundle"],
    };
  }

  // 2. Publish / Set Draft a virtual model directly from chat
  const statusMatch = message.match(/\b(publish|set\s+draft|draft)\b\s+([a-z][a-z0-9_.-]{2,80})/i);
  if (statusMatch) {
    const verb = statusMatch[1]!.toLowerCase();
    const modelId = statusMatch[2]!;
    const entity = allEntities.find((e) => e.kind === "smass_virtual_model" && e.entityId.toLowerCase() === modelId.toLowerCase());
    if (entity) {
      const nextStatus = verb === "publish" ? "published" : "draft";
      sphotonCatalog.setVirtualModelStatus(entity.domainId as DomainPackId, entity.entityId, nextStatus);
      const updated = systemConfig.list();
      return {
        reply: `Updated **${entity.entityId}** status to **${nextStatus}** in \`system_entities\` (revision history recorded & runtime updated).`,
        cards: [{ kind: "system_catalog", tenantId: systemConfig.tenantId, entities: updated, countsByKind: summarizeCounts(updated), filterKind: "smass_virtual_model" }],
        suggestedPrompts: [`Show history for ${entity.entityId}`, "Show system catalog", "Show health & drift"],
      };
    }
  }

  // 3. Revision history for a specific entity
  if (/\b(history|revisions?|versions?|audit|diff)\b/.test(lower)) {
    const entity = findMatchingEntity(message, allEntities);
    if (entity) {
      const revisions = systemConfig.history(entity.domainId, entity.kind, entity.entityId);
      return {
        reply: `Showing **${revisions.length}** immutable revision(s) for **${entity.entityId}** (\`${entity.kind}\`) in \`system_entity_revisions\`. Click any earlier revision to roll back atomically.`,
        cards: [{ kind: "system_history", domainId: entity.domainId, entityKind: entity.kind, entityId: entity.entityId, revisions }],
        suggestedPrompts: ["Show system catalog", "Export tenant bundle", "Show health & drift"],
      };
    }
    const recent = systemConfig.listRecentRevisions(20);
    if (recent.length > 0) {
      const first = recent[0]!;
      return {
        reply: `Showing the latest **${recent.length}** revisions across tenant **${systemConfig.tenantId}** in \`system_entity_revisions\`. Mention an entity ID (e.g. \`Show history for ${first.entityId}\`) to roll back a specific item.`,
        cards: [{ kind: "system_history", domainId: first.domainId, entityKind: first.kind, entityId: "Recent Tenant Revisions", revisions: recent }],
        suggestedPrompts: ["Show system catalog", "Show system DB schema", "Export tenant bundle"],
      };
    }
  }

  // 4. Export / Import tenant bundle
  if (/\b(export|backup|promote|bundle|snapshot)\b/.test(lower) && !/\bimport\b/.test(lower)) {
    const bundle = systemConfig.exportTenantBundle();
    return {
      reply: `Exported tenant **${bundle.tenantId}** (\`${bundle.entities.length}\` config entities, SHA-256 digest \`${bundle.bundleDigest.slice(0, 12)}\`). Download this bundle to promote configs from dev → staging → prod.`,
      cards: [{ kind: "system_bundle", bundle, mode: "export" }],
      suggestedPrompts: ["Import tenant bundle", "Show system catalog", "Show health & drift"],
    };
  }

  if (/\bimport\b/.test(lower) && /\b(bundle|config|tenant|json)\b/.test(lower)) {
    const bundle = systemConfig.exportTenantBundle();
    return {
      reply: "Upload a `.json` tenant bundle (or paste it below) to validate its SHA-256 checksum, atomically upsert into `system_entities`, and hot-reload all stores.",
      cards: [{ kind: "system_bundle", bundle, mode: "import" }],
      suggestedPrompts: ["Show system catalog", "Show health & drift"],
    };
  }

  // 5. System DB Schema / ER metadata (dogfooding view)
  if (/\b(schema|table|ddl|er\b|database|db|postgres|sqlite|metadata)\b/.test(lower)) {
    const meta = systemConfig.schemaMetadata();
    return {
      reply: `All control-plane configurations for tenant **${systemConfig.tenantId}** live in the unified \`system\` DB schema (\`system_entities\` + \`system_entity_revisions\`), keyed by \`tenant_id\` for clean multi-tenant isolation & Postgres RLS.`,
      cards: [{
        kind: "system_schema",
        tenantId: systemConfig.tenantId,
        tables: meta.tables,
        mermaidEr: meta.mermaidEr,
        totalEntities: allEntities.length,
        totalRevisions: systemConfig.countRevisions(),
      }],
      suggestedPrompts: ["Show system catalog", "Show health & drift", "Export tenant bundle"],
    };
  }

  // 6. Health & Schema Drift across all domains
  if (/\b(health|drift|status|check|validate|diagnostics?)\b/.test(lower)) {
    const driftIssues: Array<{ domainId: string; modelId: string; message: string }> = [];
    const domains = DOMAIN_PACKS.map((pack) => {
      const wb = sphotonCatalog.domainWorkbenchView(pack.id);
      for (const issue of wb.driftIssues) {
        driftIssues.push({ domainId: pack.id, modelId: issue.modelId, message: issue.message });
      }
      return {
        domainId: pack.id,
        entityCount: wb.models.length,
        publishedVirtualTools: wb.virtualTools.length,
      };
    });
    const card: SystemCopilotCard = {
      kind: "system_health",
      tenantId: systemConfig.tenantId,
      totalEntities: allEntities.length,
      totalRevisions: systemConfig.countRevisions(),
      driftCount: driftIssues.length,
      driftIssues,
      domains,
    };
    return {
      reply: driftIssues.length === 0
        ? `All **${domains.length}** domains have **0 schema drift**! Tenant **${systemConfig.tenantId}** holds **${allEntities.length}** config entities and **${systemConfig.countRevisions()}** immutable revisions in the \`system\` DB schema.`
        : `Detected **${driftIssues.length}** schema drift issue(s) across tenant **${systemConfig.tenantId}**. Review details below.`,
      cards: [card],
      suggestedPrompts: ["Show system catalog", "Show system DB schema", "Export tenant bundle"],
    };
  }

  // Default: Show unified System Catalog (optionally filtered by kind)
  const filterKind = detectKindFilter(lower);
  const filtered = filterKind ? allEntities.filter((e) => e.kind === filterKind) : allEntities;
  return {
    reply: filterKind
      ? `Showing **${filtered.length}** \`${filterKind}\` config(s) stored in \`system_entities\` for tenant **${systemConfig.tenantId}**.`
      : `Tenant **${systemConfig.tenantId}** has **${allEntities.length}** configuration entities and **${systemConfig.countRevisions()}** revisions stored in the unified \`system\` DB schema. You can also run compound commands like: \`Add an approval rule for funding.transfer.execute@1.0.0 above $5,000 routing to Maya Patel (Risk Lead) with 10m SLA, then export tenant bundle\`.`,
    cards: [{
      kind: "system_catalog",
      tenantId: systemConfig.tenantId,
      entities: filtered,
      countsByKind: summarizeCounts(allEntities),
      ...(filterKind ? { filterKind } : {}),
    }],
    suggestedPrompts: [
      "Add an approval rule for funding.transfer.execute@1.0.0 above $5,000 routing to Maya Patel (Risk Lead) with 10m SLA, then export tenant bundle",
      "Show UX to data model to tools lineage",
      "Show approval loop",
      "Show system DB schema",
    ],
  };
}

function splitCompoundClauses(message: string): string[] {
  const parts = message
    .split(/(?:\s*;\s*|\s*,?\s+\band\s+then\s+|\s*,?\s+\bthen\s+|\s*,\s*and\s+(?=(?:show|export|import|check|publish|draft|rollback|restore|escalate|add|create|delete|remove)\b))/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 3);
  return parts.length > 1 ? parts.slice(0, 5) : [message.trim()];
}

const llmPlanSchema = z.object({
  steps: z.array(z.string().trim().min(3).max(400)).min(1).max(5),
});

export function handleSystemCopilotMessage(message: string, deps: SystemCopilotDeps): SystemCopilotResponse {
  const clauses = splitCompoundClauses(message);
  if (clauses.length === 1) {
    return handleSingleClause(clauses[0]!, deps);
  }
  const replies: string[] = [];
  const cards: SystemCopilotCard[] = [];
  let suggestedPrompts: string[] = [];
  for (let i = 0; i < clauses.length; i++) {
    const res = handleSingleClause(clauses[i]!, deps);
    replies.push(`**Step ${i + 1}:** ${res.reply}`);
    cards.push(...res.cards);
    suggestedPrompts = res.suggestedPrompts;
  }
  return {
    reply: `Executed **${clauses.length}-step** System Config plan:\n${replies.join("\n")}`,
    cards,
    suggestedPrompts: [...new Set([...suggestedPrompts, "Show system catalog", "Show approval loop"])].slice(0, 4),
  };
}

/**
 * Async compound System Config Copilot:
 * - Splits & executes deterministic compound plans immediately when clear multi-step clauses exist.
 * - When a live LLM gateway is configured and a complex/free-form request does not match a simple
 *   command, asks the LLM to decompose it into structured System Config Copilot steps before execution.
 */
export async function handleSystemCopilotMessageAsync(
  message: string,
  deps: SystemCopilotDeps,
): Promise<SystemCopilotResponse> {
  const clauses = splitCompoundClauses(message);
  const looksActionable =
    clauses.length > 1 ||
    /\b(approval\s+rule|approval\s+resolver|escalate|lineage|approval\s*loop|rollback|restore|publish|draft|history|export|import|schema|health|drift|catalog)\b/i.test(message);

  if (!looksActionable && deps.gateway && deps.dataDir) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      timer.unref();
      try {
        const systemPrompt = [
          "Decompose the operator's System Config request into 1 to 4 concise, executable command strings.",
          "Allowed command patterns:",
          '- "Add an approval rule for <toolRef> above $<amount> routing to <Name> (<Role>) with <N>m SLA"',
          '- "Delete approval rule for <toolRef>"',
          '- "Publish <modelId>" or "Set draft <modelId>"',
          '- "Rollback <entityId> to revision <N>"',
          '- "Escalate pending approval"',
          '- "Show UX to data model to tools lineage"',
          '- "Show approval loop"',
          '- "Show health & drift"',
          '- "Export tenant bundle"',
          '- "Show system catalog"',
          'Return JSON: { "steps": ["..."] }',
        ].join("\n");
        const raw = await callConfiguredLlmJson(deps.gateway, deps.dataDir, systemPrompt, message, controller.signal);
        const parsed = llmPlanSchema.safeParse(raw);
        if (parsed.success && parsed.data.steps.length > 0) {
          return handleSystemCopilotMessage(parsed.data.steps.join(" ; then "), deps);
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Fall through cleanly to deterministic copilot
    }
  }

  return handleSystemCopilotMessage(message, deps);
}
