/**
 * Universal Chat-First System Config Copilot — lets operators configure, inspect, approve,
 * version, roll back, and promote EVERY control-plane subsystem in the platform through chat:
 * - Dual-Plane Identity (Workforce SSO + Customer CIAM) & 1-click POC Demo Mode
 * - RBAC Group Mappings
 * - AES-256-GCM Secret Vault (write-only, never echoes plaintext)
 * - cURL API Onboarding (Integrations & Task Contracts)
 * - smass Virtual Data Models (create, publish, draft, delete)
 * - sphoton Field Exposures (expose, hide)
 * - MCP Server Exposure (enable/disable tools & flags)
 * - Approval Resolver Rules + Live Approve / Deny / Escalate
 * - UX -> Data Model -> Tools Lineage, Schema Drift, History, Rollback, & Tenant Bundles
 * - Compound Multi-Step Plans (deterministic + optional LLM decomposition)
 */
import { z } from "zod";
import { DOMAIN_PACKS, type DomainPackId } from "../../packages/contracts/domain-packs";
import {
  approvalResolverRuleInputSchema,
  type CapabilityLineageResponse,
} from "../../packages/contracts/capability-lineage";
import { rbacRoleSchema, type DomainScope, type RbacRole } from "../../packages/contracts/identity-vault";
import type {
  SystemConfigKind,
  SystemCopilotCard,
  SystemCopilotResponse,
} from "../../packages/contracts/system-config";
import type { ApprovalDispatcher } from "./approval-dispatcher";
import type { ApprovalStore } from "./approval-store";
import { decideGovernedApproval } from "./capability-lineage";
import { callConfiguredLlmJson } from "./dynamic-ui-generator";
import type { GatewaySettings } from "./gateway";
import type { CustomerGoalStore } from "./goal-store";
import type { IdentityRbacService } from "./identity-rbac";
import { looksLikeCurlCommand, parseCurlToIntegrationDraft } from "./integration-curl";
import type { IntegrationTaskStore } from "./integration-tasks";
import type { McpExposureStore } from "./mcp-exposure-store";
import type { OpsIncidentStore } from "./ops-store";
import type { SalesDealStore } from "./sales-store";
import type { SecretVault } from "./secret-vault";
import type { SphotonCatalogService } from "./sphoton-catalog";
import type { SystemConfigStore } from "./system-config-store";
import type { ToolOnboardingService } from "./tool-onboarding";
import type { CustomAgentService } from "./custom-agents";
import type { WriteAuditStore } from "./write-audit";

export interface SystemCopilotDeps {
  systemConfig: SystemConfigStore;
  sphotonCatalog: SphotonCatalogService;
  integrationTasks: IntegrationTaskStore;
  mcpExposure: McpExposureStore;
  operatorName: string;
  buildLineage?: () => CapabilityLineageResponse;
  dispatcher?: ApprovalDispatcher;
  identityRbac?: IdentityRbacService;
  secretVault?: SecretVault;
  approvalStore?: ApprovalStore;
  goalStore?: CustomerGoalStore;
  opsStore?: OpsIncidentStore;
  salesStore?: SalesDealStore;
  writeAudit?: WriteAuditStore;
  toolOnboarding?: ToolOnboardingService;
  customAgents?: CustomAgentService;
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

function commandGuideCard(): SystemCopilotCard {
  return {
    kind: "system_command_guide",
    categories: [
      {
        title: "Identity, RBAC & POC Demo Mode",
        description: "Configure Plane A Workforce SSO, Plane B Customer CIAM, group mappings, or switch all auth off for demos.",
        examples: [
          "Switch to POC demo mode",
          "Configure workforce SSO provider entra_id issuer https://login.microsoftonline.com/acme/v2.0 clientId cep-workforce",
          "Configure customer CIAM provider auth0 issuer https://wealth.us.auth0.com claim mid",
          "Map SSO group okta:risk-ops to approver, workspace_user for wealth",
        ],
      },
      {
        title: "AES-256-GCM Secret Vault",
        description: "Encrypt API keys and OAuth secrets into system_secrets; only opaque secret://vault/<key> refs appear in configs.",
        examples: [
          "Store secret billing_api_key = sk_demo_998877 label Billing API Key",
          "Show identity and vault",
        ],
      },
      {
        title: "API Onboarding (cURL) & MCP Exposure",
        description: "Paste any cURL command to auto-create an Integration + Task Contract, or toggle MCP server tools.",
        examples: [
          'curl -X GET https://api.example.com/v1/accounts/123 -H "Accept: application/json"',
          "Enable MCP tool cep.customer360.read@1.0.0",
        ],
      },
      {
        title: "smass Virtual Data Models & sphoton UI Exposures",
        description: "Create, publish, draft, or delete virtual models and expose/hide tool fields for UI binding.",
        examples: [
          "Create virtual model wealth.cash_brief from portfolio.snapshot.read@1.0.0 with fields cashCents, equityCents",
          "Expose field portfolio.snapshot.read@1.0.0 cashCents as Portfolio Cash in wealth",
          "Show UX to data model to tools lineage",
        ],
      },
      {
        title: "Approval Rules, Decisions & SLA Escalation",
        description: "Author custom approval_resolver rules and approve, deny, or escalate pending approvals right in chat.",
        examples: [
          "Add an approval rule for funding.transfer.execute@1.0.0 above $5,000 routing to Maya Patel (Risk Lead) with 10m SLA, then export tenant bundle",
          "Show approval loop",
        ],
      },
      {
        title: "Versioning, Rollback & Dev → Prod Bundles",
        description: "Inspect the unified system DB schema, roll back any entity to a prior revision, or export/import signed bundles.",
        examples: [
          "Show system DB schema",
          "Show health & drift",
          "Export tenant bundle",
        ],
      },
    ],
  };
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

  let minAmountCents: number | undefined;
  const dollarMatch = clause.match(/(?:above|over|>=?|exceeding)\s*\$?\s*([\d,]+(?:\.\d+)?)\s*(k)?/i);
  if (dollarMatch && !clause.includes("%")) {
    const rawNum = Number(dollarMatch[1]!.replaceAll(",", ""));
    if (Number.isFinite(rawNum)) {
      const dollars = dollarMatch[2] ? rawNum * 1000 : rawNum;
      minAmountCents = Math.round(dollars * 100);
    }
  }
  let minDiscountPct: number | undefined;
  const pctMatch = clause.match(/(?:above|over|>=?|exceeding)\s*(\d+(?:\.\d+)?)\s*%/i);
  if (pctMatch) {
    const pct = Number(pctMatch[1]);
    if (Number.isFinite(pct)) minDiscountPct = pct;
  }
  const routeMatch = clause.match(/\b(?:routing\s+to|route\s+to|assigned?\s+to|approver\s*(?:is|:)?\s*|to)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+){0,2})(?:\s*\(([^)]+)\))?/);
  const approverName = routeMatch?.[1]?.trim() || "Risk Approver";
  const approverRole = routeMatch?.[2]?.trim() || "Approval Officer";

  const slaMatch = clause.match(/(\d+)\s*(?:m|min|mins|minutes?)\s*sla|sla\s*(?:of\s*)?(\d+)\s*(?:m|min|mins|minutes?)?/i);
  const slaMinutes = Math.max(1, Number(slaMatch?.[1] ?? slaMatch?.[2] ?? 15));

  const channelMatch = clause.match(/(slack:#[a-z0-9_-]+|pagerduty:[a-z0-9_-]+|teams:#[a-z0-9_-]+)/i);
  const channel = channelMatch ? `approvals-chat · ${channelMatch[1]}` : "approvals-chat · slack:#approvals";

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
  const { systemConfig, sphotonCatalog, integrationTasks, mcpExposure, operatorName } = deps;
  const lower = message.toLowerCase();
  const allEntities = systemConfig.list();

  // 0. Help / Command Guide
  if (/^\s*(help|commands?|what\s+can\s+i\s+(?:configure|do|ask)|show\s+(?:all\s+)?commands?)\s*\??\s*$/i.test(message)) {
    return {
      reply: "Everything in the platform is configurable directly through this chat — including **SSO/CIAM, RBAC, Secret Vault, cURL APIs, `smass` Virtual Models, `sphoton` Exposures, MCP Server, Approval Rules/Decisions, Rollback, and Tenant Bundles**. You can also chain multiple actions with **`then`**.",
      cards: [commandGuideCard()],
      suggestedPrompts: ["Show system catalog", "Show UX to data model to tools lineage", "Show identity and vault"],
    };
  }

  // 0a. Saved @Agent management via chat ("Create agent @tax-helper ...", "List agents", "Delete agent @tax-helper")
  if (deps.customAgents) {
    if (/\b(list|show)\s+(?:all\s+)?(?:saved\s+|custom\s+)?agents?\b/i.test(lower)) {
      const agents = deps.customAgents.listAgents();
      const lines = agents.map((a) => `- **\`@${a.handle}\`** — ${a.name} (\`${a.governanceMode}\`, ${a.toolRefs.length} tools, audiences: ${a.audiences.join(", ")})`);
      const updated = systemConfig.list();
      return {
        reply: `**${agents.length} saved @agents** ready to invoke in chat:\n${lines.join("\n")}`,
        cards: [{ kind: "system_catalog", tenantId: systemConfig.tenantId, entities: updated, countsByKind: summarizeCounts(updated), filterKind: "agent_profile" }],
        suggestedPrompts: ["Create agent @tax-helper read-only for wealth", "Show system catalog"],
      };
    }
    const deleteAgentMatch = /\b(?:delete|remove)\s+agent\s+@?([a-z0-9_-]{2,32})\b/i.exec(message);
    if (deleteAgentMatch) {
      const handle = deleteAgentMatch[1]!.toLowerCase();
      const removed = deps.customAgents.deleteAgent(handle, operatorName);
      const updated = systemConfig.list();
      return {
        reply: removed
          ? `Deleted saved agent **\`@${handle}\`** from \`system_entities\`.`
          : `No saved agent found with handle \`@${handle}\`.`,
        cards: [{ kind: "system_catalog", tenantId: systemConfig.tenantId, entities: updated, countsByKind: summarizeCounts(updated), filterKind: "agent_profile" }],
        suggestedPrompts: ["List agents", "Create agent @tax-helper read-only for wealth"],
      };
    }
    const createAgentMatch = /\b(?:create|add|save|register)\s+agent\s+@?([a-z][a-z0-9_-]{1,31})\b/i.exec(message);
    if (createAgentMatch) {
      const handle = createAgentMatch[1]!.toLowerCase();
      const nameMatch = /\bname\s+["']?([^,"'\n]+?)["']?(?:\s+(?:read-only|readonly|governed|dual-control|for|with)\b|$)/i.exec(message);
      const niceName = nameMatch?.[1]?.trim() || handle.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      const domainMatch = /\bfor\s+(wealth|it_ops|sales_revops)\b/i.exec(message)?.[1]?.toLowerCase() as DomainPackId | undefined;
      const governanceMode = /\bdual[\s-]?control\b/i.test(lower)
        ? "dual_control" as const
        : /\bgoverned[\s-]?write\b|\bwrite\b/i.test(lower)
          ? "governed_write" as const
          : "read_only" as const;
      const toolRefs: string[] = [];
      if (/portfolio|wealth|tax|holding/i.test(lower)) toolRefs.push("portfolio.snapshot.read@1.0.0", "holdings.sectors.read@1.0.0");
      if (/goal|saving/i.test(lower)) toolRefs.push("goal.progress.read@1.0.0");
      if (/salesforce|crm|sf360/i.test(lower)) toolRefs.push("sf360.profile.read@1.0.0", "cep.customer360.read@1.0.0");
      if (/segment|cdp/i.test(lower)) toolRefs.push("segment.profile.read@1.0.0");
      if (/adobe|aem|content/i.test(lower)) toolRefs.push("aem.fragment.read@1.0.0");
      if (/sql|postgres|snowflake|dynamo/i.test(lower)) toolRefs.push("pg.holdings.query@1.0.0", "snowflake.analytics.query@1.0.0");
      if (toolRefs.length === 0) toolRefs.push("portfolio.snapshot.read@1.0.0", "cep.customer360.read@1.0.0");

      const saved = deps.customAgents.saveAgent(
        {
          handle,
          name: niceName,
          tagline: `Chat-created specialist (${governanceMode.replace("_", " ")})`,
          description: `Created via System Config Chat by ${operatorName}. Invoke in chat with @${handle}.`,
          domainId: domainMatch ?? "wealth",
          iconKey: /crm|salesforce/.test(lower) ? "crm" : /aem|content/.test(lower) ? "content" : /sql|tax|analytic/.test(lower) ? "analytics" : "spark",
          tone: /crm|salesforce/.test(lower) ? "azure" : /aem|content/.test(lower) ? "rose" : /sql|tax/.test(lower) ? "cobalt" : "emerald",
          instructions: `Act as ${niceName}. Stay strictly within your assigned tools (${toolRefs.join(", ")}) and governance mode (${governanceMode}).`,
          audiences: /\boperator[\s-]?only\b/i.test(lower) ? ["operator"] : ["customer", "advisor", "operator"],
          governanceMode,
          connectorIds: [],
          toolRefs,
          smassModelIds: [],
          preferredModel: "default",
          starterPrompts: [`@${handle} Summarize current verified insights`],
          enabled: true,
        },
        operatorName,
      );
      const updated = systemConfig.list();
      return {
        reply: `Created saved agent **\`@${saved.handle}\`** (**${saved.name}**) in domain **\`${saved.domainId}\`** with governance **\`${saved.governanceMode}\`** and **${saved.toolRefs.length}** scoped tool(s). You can invoke it immediately in chat by typing **\`@${saved.handle}\`**.`,
        cards: [{ kind: "system_catalog", tenantId: systemConfig.tenantId, entities: updated, countsByKind: summarizeCounts(updated), filterKind: "agent_profile" }],
        suggestedPrompts: ["List agents", `Delete agent @${saved.handle}`, "Show system catalog"],
      };
    }
  }

  // 0b. Pre-Built Tool & Connector Onboarding via chat (REST APIs, Postgres/DynamoDB/Snowflake, Salesforce 360, Segment CDP, Adobe AEM)
  if (deps.toolOnboarding && /\b(onboard|connect|setup|set\s+up|add)\b/.test(lower) && /\b(salesforce|sf360|segment|cdp|adobe|aem|postgres|postgresql|dynamodb|snowflake|rest\s*api)\b/.test(lower)) {
    const keyword = /salesforce|sf360/.test(lower) ? "tpl_salesforce_360"
      : /segment|cdp/.test(lower) ? "tpl_segment_cdp"
        : /adobe|aem/.test(lower) ? "tpl_adobe_aem"
          : /snowflake/.test(lower) ? "tpl_db_snowflake"
            : /dynamodb/.test(lower) ? "tpl_db_dynamodb"
              : /postgres/.test(lower) ? "tpl_db_postgres"
                : "tpl_rest_api";
    const tpl = deps.toolOnboarding.findTemplate(keyword);
    if (tpl) {
      const domainOverride = /\bin\s+(wealth|it_ops|sales_revops)\b/i.exec(message)?.[1]?.toLowerCase() as DomainPackId | undefined;
      const record = deps.toolOnboarding.onboard(
        {
          templateId: tpl.templateId,
          category: tpl.category,
          domainId: domainOverride ?? tpl.defaultDomainId,
          name: tpl.name,
          description: tpl.description,
          baseUrl: tpl.defaultBaseUrl,
          sandboxMode: true,
          auth: tpl.defaultAuth,
          resilience: tpl.defaultResilience,
          ...(tpl.defaultDatabase ? { database: tpl.defaultDatabase } : {}),
          tools: tpl.defaultTools,
          autoPublishSmassModel: true,
          autoExposeSphotonFields: true,
        },
        operatorName,
      );
      const updated = systemConfig.list();
      return {
        reply: `Onboarded **${record.name}** (\`${record.id}\`) into domain **\`${record.domainId}\`** with **${record.tools.length}** tool(s) (${record.tools.map((t) => `\`${t.toolRef}\``).join(", ")}), Vault auth (\`${record.auth.mode}\`), rate limit **${record.resilience.requestsPerMinute} rpm / ${record.resilience.maxRetries} retries**, and **${record.sphotonExposedCount}** verified fields exposed to \`sphoton\`.`,
        cards: [{ kind: "system_catalog", tenantId: systemConfig.tenantId, entities: updated, countsByKind: summarizeCounts(updated), filterKind: "tool_connector" }],
        suggestedPrompts: ["Connect Segment CDP", "Connect Adobe AEM", "Connect Snowflake", "Show system catalog"],
      };
    }
  }

  // 1. Pasted cURL command -> auto-import Integration + Task Contract into system_entities!
  if (looksLikeCurlCommand(message)) {
    const existing = integrationTasks.view(new Set(), false).integrations;
    const imported = parseCurlToIntegrationDraft(
      { curl: message },
      existing,
      (d) => integrationTasks.validateDraft(d),
    );
    const savedInt = integrationTasks.upsertIntegration(imported.integration);
    const savedContract = integrationTasks.upsertDraft(imported.draft);
    const updated = systemConfig.list();
    return {
      reply: `Imported cURL endpoint into \`system_entities\`! Saved integration **${savedInt.name}** (\`${savedInt.id}\` → \`${savedInt.baseUrl}\`) and **${savedContract.effect === "write" ? "UPDATE" : "SELECT"}** task contract **\`${savedContract.ref}\`** (${Object.keys((savedContract.inputSchema as { properties?: Record<string, unknown> })?.properties ?? {}).length} input field(s)).`,
      cards: [{
        kind: "system_catalog",
        tenantId: systemConfig.tenantId,
        entities: updated,
        countsByKind: summarizeCounts(updated),
        filterKind: "task_contract",
      }],
      suggestedPrompts: ["Show UX to data model to tools lineage", "Show system catalog", "Export tenant bundle"],
    };
  }

  // 2. Secret Vault via chat: Store / Rotate / Delete (NEVER echoes plaintext!)
  if (deps.secretVault) {
    const delSecretMatch = message.match(/\b(?:delete|remove)\s+(?:vault\s+)?secret\s+([a-zA-Z0-9][a-zA-Z0-9_.-]{1,80})/i);
    if (delSecretMatch) {
      const key = delSecretMatch[1]!;
      const deleted = deps.secretVault.delete(key, operatorName);
      const security = deps.identityRbac?.view();
      return {
        reply: deleted
          ? `Deleted encrypted secret **\`${key}\`** from \`system_secrets\` and removed its \`secret_ref\` from \`system_entities\`.`
          : `Secret **\`${key}\`** was not found in the vault.`,
        cards: security ? [{ kind: "identity_security", security }] : [],
        suggestedPrompts: ["Show identity and vault", "Show system catalog"],
      };
    }

    const storeSecretMatch = message.match(
      /\b(?:store|save|set|add|rotate)\s+(?:vault\s+)?secret\s+([a-zA-Z0-9][a-zA-Z0-9_.-]{1,80})\s*(?:=|:|to|value)\s*(\S+)(?:\s+label\s+(.+))?/i,
    );
    if (storeSecretMatch) {
      const secretKey = storeSecretMatch[1]!;
      const plaintextValue = storeSecretMatch[2]!.replace(/^["']|["']$/g, "");
      const label = storeSecretMatch[3]?.trim() || secretKey;
      const meta = deps.secretVault.upsert({ secretKey, label, plaintextValue }, operatorName);
      const security = deps.identityRbac?.view();
      return {
        reply: `Encrypted and stored **${meta.label}** in the AES-256-GCM Secret Vault as **\`${meta.secretUri}\`** (v${meta.keyVersion}, preview \`${meta.maskedPreview}\`). Plaintext is never stored in \`system_entities\` or exported bundles.`,
        cards: security ? [{ kind: "identity_security", security }] : [],
        suggestedPrompts: ["Export tenant bundle", "Show identity and vault", "Show system catalog"],
      };
    }
  }

  // 3. Configure Workforce SSO or Customer CIAM via chat
  if (deps.identityRbac && /\b(configure|set|update)\b/.test(lower) && /\b(workforce\s*sso|enterprise\s*sso)\b/.test(lower)) {
    const current = deps.identityRbac.view().workforceIdp;
    const providerMatch = message.match(/\bprovider\s+(okta|entra_id|ping|oidc_generic)\b/i);
    const issuerMatch = message.match(/\bissuer\s+(https?:\/\/\S+)/i);
    const clientMatch = message.match(/\bclient(?:id|_id)?\s+([a-zA-Z0-9_.-]+)/i);
    const secretRefMatch = message.match(/(secret:\/\/vault\/[a-zA-Z0-9_.-]+)/i);
    const security = deps.identityRbac.saveWorkforceIdp(
      {
        ...current,
        ...(providerMatch ? { provider: providerMatch[1]!.toLowerCase() } : {}),
        ...(issuerMatch ? { issuer: issuerMatch[1] } : {}),
        ...(clientMatch ? { clientId: clientMatch[1] } : {}),
        ...(secretRefMatch ? { clientSecretRef: secretRefMatch[1] } : {}),
      },
      operatorName,
    );
    return {
      reply: `Updated **Plane A (Workforce SSO)** in \`system_entities\`: provider **\`${security.workforceIdp.provider}\`**, issuer \`${security.workforceIdp.issuer}\`, clientId \`${security.workforceIdp.clientId}\`.`,
      cards: [{ kind: "identity_security", security }],
      suggestedPrompts: ["Enable enterprise auth enforcement", "Show identity and vault", "Export tenant bundle"],
    };
  }

  if (deps.identityRbac && /\b(configure|set|update)\b/.test(lower) && /\b(customer\s*(?:ciam|idp|jwt))\b/.test(lower)) {
    const current = deps.identityRbac.view().customerIdp;
    const providerMatch = message.match(/\bprovider\s+(host_signed_jwt|auth0|cognito|oidc_ciam)\b/i);
    const issuerMatch = message.match(/\bissuer\s+(https?:\/\/\S+)/i);
    const claimMatch = message.match(/\bclaim\s+([a-zA-Z0-9_.-]+)/i);
    const security = deps.identityRbac.saveCustomerIdp(
      {
        ...current,
        ...(providerMatch ? { provider: providerMatch[1]!.toLowerCase() } : {}),
        ...(issuerMatch ? { issuer: issuerMatch[1] } : {}),
        ...(claimMatch ? { identifierClaim: claimMatch[1] } : {}),
      },
      operatorName,
    );
    return {
      reply: `Updated **Plane B (Customer CIAM / Host JWT)** in \`system_entities\`: provider **\`${security.customerIdp.provider}\`**, issuer \`${security.customerIdp.issuer}\`, identifier claim \`${security.customerIdp.identifierClaim}\` (control-plane & self-approval isolation locked ON).`,
      cards: [{ kind: "identity_security", security }],
      suggestedPrompts: ["Show identity and vault", "Export tenant bundle"],
    };
  }

  // 4. RBAC Group Mapping via chat (Map / Remove SSO group)
  if (deps.identityRbac) {
    const removeGrp = message.match(/\b(?:remove|delete)\s+(?:sso\s+|rbac\s+)?group\s+([a-zA-Z0-9_:.-]+)/i);
    if (removeGrp) {
      const targetGroup = removeGrp[1]!;
      const policy = deps.identityRbac.view().rbacPolicy;
      const nextMappings = policy.groupMappings.filter((m) => m.idpGroup.toLowerCase() !== targetGroup.toLowerCase());
      const security = deps.identityRbac.saveRbacPolicy({ ...policy, groupMappings: nextMappings }, operatorName);
      return {
        reply: `Removed RBAC group mapping **\`${targetGroup}\`** from \`system_entities\` (${nextMappings.length} mapping(s) remaining).`,
        cards: [{ kind: "identity_security", security }],
        suggestedPrompts: ["Show identity and vault", "Show system catalog"],
      };
    }

    const mapGrp = message.match(/\bmap\s+(?:sso\s+|rbac\s+)?group\s+([a-zA-Z0-9_:.-]+)\s+to\s+([a-z_,\s]+?)(?:\s+(?:for|on|in)\s+([a-z_,\s*]+))?$/i);
    if (mapGrp) {
      const idpGroup = mapGrp[1]!.trim();
      const rawRoles = mapGrp[2]!.split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
      const validRoles = rawRoles
        .map((r) => rbacRoleSchema.safeParse(r))
        .filter((res): res is { success: true; data: RbacRole } => res.success)
        .map((res) => res.data);
      const roles: RbacRole[] = validRoles.length > 0 ? validRoles : ["workspace_user"];
      const rawDomains = (mapGrp[3] ?? "*").split(/[,\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
      const domains: DomainScope[] = rawDomains
        .filter((d): d is DomainScope => d === "*" || d === "wealth" || d === "it_ops" || d === "sales_revops");
      const finalDomains: DomainScope[] = domains.length > 0 ? domains : ["*"];

      const policy = deps.identityRbac.view().rbacPolicy;
      const filtered = policy.groupMappings.filter((m) => m.idpGroup.toLowerCase() !== idpGroup.toLowerCase());
      filtered.push({
        id: `grp_${idpGroup.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 48)}`,
        idpGroup,
        description: `Configured via System Config Chat (${roles.join(", ")})`,
        roles,
        domains: finalDomains,
      });
      const security = deps.identityRbac.saveRbacPolicy({ ...policy, groupMappings: filtered }, operatorName);
      return {
        reply: `Mapped SSO group **\`${idpGroup}\`** → roles **${roles.join(", ")}** on domain(s) **\`${finalDomains.join(", ")}\`** in \`system_entities\`.`,
        cards: [{ kind: "identity_security", security }],
        suggestedPrompts: ["Show identity and vault", "Export tenant bundle"],
      };
    }
  }

  // 5. Switch Auth Mode: POC Demo Mode (all auth/RBAC OFF) <-> Enterprise Enforced
  // Guard against help/explanation questions ("What is demo mode?", "Is demo mode enabled?")
  // so asking about demo mode NEVER disables access checks.
  const isAuthHelpQuestion =
    /^\s*(?:what\s+(?:is|are|does)|explain|describe|tell\s+me\s+about|how\s+(?:does|do)|is\s+(?:poc\s*)?demo\s*mode|is\s+(?:enterprise\s+)?auth|are\s+auth|check\s+(?:if|whether)|status\s+of)/i.test(lower)
    || (message.trim().endsWith("?") && !/^\s*(?:can|could|would|please)\s+(?:you\s+)?(?:switch|enable|disable|turn|enforce|activate|enter|set)\b/i.test(lower));

  if (deps.identityRbac && isAuthHelpQuestion && /\b(poc\s*demo|demo\s*mode|enterprise\s*auth|auth\s*mode|access\s*checks?)\b/.test(lower)) {
    const security = deps.identityRbac.view();
    return {
      reply: `**POC Demo Mode** switches off Workforce SSO, Customer CIAM, and RBAC checks for local demos, whereas **Enterprise Enforced Mode** enforces dual-plane auth and RBAC on every request. Current mode: **${security.pocDemoActive ? "POC Demo Mode (Auth OFF)" : "Enterprise Enforced"}** — no settings were changed.`,
      cards: [{ kind: "identity_security", security }],
      suggestedPrompts: [security.pocDemoActive ? "Enable enterprise auth enforcement" : "Switch to POC demo mode", "Show identity and vault"],
    };
  }
  if (
    deps.identityRbac
    && !isAuthHelpQuestion
    && (
      /\b(switch\s+to|enable|turn\s+on|activate|enter|use|set\s+(?:auth\s+)?mode\s+to)\s+(?:the\s+)?(?:poc\s*)?demo(?:\s*mode)?\b/.test(lower)
      || /\b(disable|switch\s+off|turn\s+off|bypass)\s+(?:enterprise\s+)?auth\b/.test(lower)
    )
  ) {
    const security = deps.identityRbac.setAuthMode("poc_demo", operatorName);
    return {
      reply: "Switched to **POC Demo Mode** — all Workforce SSO, Customer CIAM, and RBAC checks are switched **OFF** for frictionless demos (recorded in `system_entities` with revision history).",
      cards: [{ kind: "identity_security", security }],
      suggestedPrompts: ["Enable enterprise auth enforcement", "Show UX to data model to tools lineage", "Show system catalog"],
    };
  }
  if (
    deps.identityRbac
    && !isAuthHelpQuestion
    && /\b(enforce\s+(?:enterprise\s+)?auth|enable\s+(?:enterprise\s+)?auth|enforce\s+(?:sso|rbac)|switch\s+to\s+(?:enterprise\s+)?enforced|strict\s+auth|turn\s+on\s+auth)\b/.test(lower)
  ) {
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

  // 6. MCP Server Exposure configuration via chat
  if (/\bmcp\b/.test(lower) && /\b(enable|disable|add|remove|toggle)\b/.test(lower)) {
    const cur = mcpExposure.get();
    const enable = /\b(enable|add)\b/.test(lower);
    const toolMatch = message.match(/([a-z][a-z0-9_.-]+@\d+\.\d+\.\d+)/i);
    if (toolMatch) {
      const ref = toolMatch[1]!;
      const nextRefs = enable
        ? [...new Set([...cur.enabledToolRefs, ref])]
        : cur.enabledToolRefs.filter((r) => r !== ref);
      const saved = mcpExposure.save({ ...cur, enabledToolRefs: nextRefs }, operatorName);
      const updated = systemConfig.list();
      return {
        reply: `${enable ? "Enabled" : "Disabled"} MCP tool **\`${ref}\`** in \`system_entities\` (now exposing **${saved.enabledToolRefs.length}** standalone tool(s), knowledge search: \`${saved.includeKnowledgeSearch}\`, published tasks: \`${saved.includePublishedTasks}\`).`,
        cards: [{ kind: "system_catalog", tenantId: systemConfig.tenantId, entities: updated, countsByKind: summarizeCounts(updated), filterKind: "mcp_exposure" }],
        suggestedPrompts: ["Show system catalog", "Export tenant bundle"],
      };
    }
    if (/knowledge/i.test(lower)) {
      const saved = mcpExposure.save({ ...cur, includeKnowledgeSearch: enable }, operatorName);
      return {
        reply: `${enable ? "Enabled" : "Disabled"} **MCP Knowledge Search** in \`system_entities\` (\`includeKnowledgeSearch: ${saved.includeKnowledgeSearch}\`).`,
        cards: [],
        suggestedPrompts: ["Show system catalog", "Export tenant bundle"],
      };
    }
    if (/published\s+tasks?|tasks?/i.test(lower)) {
      const saved = mcpExposure.save({ ...cur, includePublishedTasks: enable }, operatorName);
      return {
        reply: `${enable ? "Enabled" : "Disabled"} **MCP Published Tasks** exposure in \`system_entities\` (\`includePublishedTasks: ${saved.includePublishedTasks}\`).`,
        cards: [],
        suggestedPrompts: ["Show system catalog", "Export tenant bundle"],
      };
    }
  }

  // 7. sphoton Field Exposure via chat: Expose / Hide a tool field for UI binding
  const exposureMatch = message.match(
    /\b(expose|hide|unexpose)\s+field\s+([a-z][a-z0-9_.-]+@\d+\.\d+\.\d+)\s+([a-zA-Z0-9_.\[\]]+)(?:\s+as\s+([^,]+?))?(?:\s+in\s+(wealth|it_ops|sales_revops))?$/i,
  );
  if (exposureMatch) {
    const exposed = exposureMatch[1]!.toLowerCase() === "expose";
    const toolRef = exposureMatch[2]!;
    const outputPath = exposureMatch[3]!;
    const label = exposureMatch[4]?.trim() || outputPath;
    const domainId = (exposureMatch[5]?.toLowerCase() as DomainPackId | undefined) ?? inferDomainForTool(toolRef, message);
    sphotonCatalog.setFieldExposure(domainId, { toolRef, outputPath, label, exposed });
    const updated = systemConfig.list();
    return {
      reply: `${exposed ? "Exposed" : "Hidden"} \`sphoton\` UI field **\`${toolRef} → ${outputPath}\`** (label: **${label}**) on domain **\`${domainId}\`** in \`system_entities\`.`,
      cards: [{ kind: "system_catalog", tenantId: systemConfig.tenantId, entities: updated, countsByKind: summarizeCounts(updated), filterKind: "sphoton_exposure" }],
      suggestedPrompts: ["Show UX to data model to tools lineage", "Show system catalog"],
    };
  }

  // 8. smass Virtual Data Model via chat: Create / Delete (Publish/Draft handled below)
  const createVdmMatch = message.match(
    /\b(?:create|add)\s+(?:virtual\s+model|vdm|data\s+model)\s+([a-z][a-z0-9_.-]{2,64})\s+from\s+([a-z][a-z0-9_.-]+@\d+\.\d+\.\d+)(?:\s+with\s+fields?\s+([a-zA-Z0-9_,.\s\[\]]+))?/i,
  );
  if (createVdmMatch) {
    const modelId = createVdmMatch[1]!;
    const toolRef = createVdmMatch[2]!;
    const domainId: DomainPackId = modelId.startsWith("ops.") || modelId.startsWith("it_ops.")
      ? "it_ops"
      : modelId.startsWith("sales.") || modelId.startsWith("sales_revops.")
        ? "sales_revops"
        : inferDomainForTool(toolRef, message);
    const rawFieldList = (createVdmMatch[3] ?? "")
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const wb = sphotonCatalog.domainWorkbenchView(domainId);
    const toolDesc = wb.tools.find((t) => t.toolRef === toolRef);
    const chosenPaths = rawFieldList.length > 0
      ? rawFieldList
      : (toolDesc?.outputFields.slice(0, 4).map((f) => f.path) ?? ["id"]);
    const fields = chosenPaths.map((p) => ({
      kind: "mapped" as const,
      key: p.replace(/[^a-zA-Z0-9_]/g, "_"),
      label: p,
      toolRef,
      outputPath: p,
      classification: "internal" as const,
      required: false,
      exposed: true,
    }));
    const label = modelId.split(".").pop()?.replaceAll("_", " ") ?? modelId;
    sphotonCatalog.saveVirtualModel(domainId, {
      id: modelId,
      version: "1.0.0",
      status: /\bdraft\b/i.test(message) ? "draft" : "published",
      label: label.charAt(0).toUpperCase() + label.slice(1),
      description: `Created via System Config Chat from ${toolRef}`,
      fields,
    });
    const updated = systemConfig.list();
    return {
      reply: `Created \`smass\` virtual model **\`${modelId}\`** on domain **\`${domainId}\`** from \`${toolRef}\` with **${fields.length}** mapped field(s) (\`${fields.map((f) => f.key).join(", ")}\`) — saved in \`system_entities\` and compiled to live tool \`smass.${modelId}.read@1.0.0\`.`,
      cards: [{ kind: "system_catalog", tenantId: systemConfig.tenantId, entities: updated, countsByKind: summarizeCounts(updated), filterKind: "smass_virtual_model" }],
      suggestedPrompts: ["Show UX to data model to tools lineage", `Set draft ${modelId}`, "Export tenant bundle"],
    };
  }

  const deleteVdmMatch = message.match(/\b(?:delete|remove)\s+(?:virtual\s+model|vdm|data\s+model)\s+([a-z][a-z0-9_.-]{2,64})/i);
  if (deleteVdmMatch) {
    const modelId = deleteVdmMatch[1]!;
    const entity = allEntities.find((e) => e.kind === "smass_virtual_model" && e.entityId.toLowerCase() === modelId.toLowerCase());
    if (entity) {
      sphotonCatalog.deleteVirtualModel(entity.domainId as DomainPackId, entity.entityId);
      const updated = systemConfig.list();
      return {
        reply: `Deleted \`smass\` virtual model **\`${entity.entityId}\`** from domain **\`${entity.domainId}\`** (tombstone revision recorded in \`system_entity_revisions\`).`,
        cards: [{ kind: "system_catalog", tenantId: systemConfig.tenantId, entities: updated, countsByKind: summarizeCounts(updated), filterKind: "smass_virtual_model" }],
        suggestedPrompts: ["Show system catalog", "Show health & drift"],
      };
    }
  }

  // 9. Approve / Deny pending approval directly from chat!
  if (deps.approvalStore) {
    const decideMatch = message.match(/\b(approve|deny|reject)\s+(apr_[a-zA-Z0-9_-]+)(?:\s+(?:because|reason|comment|:)\s*(.+))?/i);
    if (decideMatch) {
      const decision = decideMatch[1]!.toLowerCase() === "approve" ? "approve" : "deny";
      const approvalId = decideMatch[2]!;
      const comment = decideMatch[3]?.trim() || `Decided via System Config Chat by ${operatorName}`;
      const outcome = decideGovernedApproval(
        { approvalId, decision, comment },
        {
          approvalStore: deps.approvalStore,
          goalStore: deps.goalStore,
          opsStore: deps.opsStore,
          salesStore: deps.salesStore,
          writeAudit: deps.writeAudit,
          dispatcher: deps.dispatcher,
        },
        operatorName,
      );
      if (!outcome.ok) {
        return {
          reply: `Could not ${decision} **${approvalId}**: ${outcome.message}`,
          cards: [],
          suggestedPrompts: ["Show approval loop"],
        };
      }
      const refreshed = deps.buildLineage?.();
      return {
        reply: decision === "approve"
          ? `Approved **${approvalId}** as **${outcome.approval.decidedBy ?? operatorName}** → status **\`${outcome.approval.status}\`** (${outcome.approval.executionResult?.sfieldRunId ?? "recorded"}). Live SSE update sent to open UI cards.`
          : `Denied **${approvalId}** as **${outcome.approval.decidedBy ?? operatorName}** — no data mutated. Live SSE update sent to open UI cards.`,
        cards: refreshed ? [{
          kind: "approval_loop",
          approverResolverToolRef: refreshed.approverResolverToolRef,
          approvals: refreshed.pendingApprovals,
        }] : [],
        suggestedPrompts: ["Show approval loop", "Show UX to data model to tools lineage"],
      };
    }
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

  // 10. UX -> Data Model -> Tools Lineage & Mutability / LLM Dynamic UI Context
  if (deps.buildLineage && /\b(lineage|ux\s*[-–>]+|read[- ]?only|updatable|editable|select\s+vs\s+update|llm\s*(ui|context|manifest)|mutab|what\s+can\s+be\s+updated)\b/.test(lower)) {
    const lineage = deps.buildLineage();
    return {
      reply: `Showing the unified **UX → Data Model → Tools** lineage across **${lineage.summary.totalModels}** configured models: **${lineage.summary.totalSelectTools}** \`SELECT\` (read-only) tools, **${lineage.summary.totalUpdateTools}** \`UPDATE\` (write) tools (**${lineage.summary.approvalGatedTools}** approval-gated via \`${lineage.approverResolverToolRef}\`), **${lineage.summary.readOnlyFields}** read-only fields, and **${lineage.summary.updatableFields}** updatable fields.`,
      cards: [{ kind: "capability_lineage", lineage }],
      suggestedPrompts: ["Show approval loop", "Show system catalog", "Show health & drift", "Export tenant bundle"],
    };
  }

  // 11. Approval Loop Queue & Approver Resolver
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

  // 12. Rollback `<entityId>` to revision `<N>`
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
      reply: `Rolled back **${restored.entityId}** (\`${restored.kind}\`) to revision **#${targetRev}** → created revision **#${restored.revision}** and reloaded all control-plane stores.`,
      cards: [{ kind: "system_history", domainId: entity.domainId, entityKind: entity.kind, entityId: entity.entityId, revisions }],
      suggestedPrompts: ["Show system catalog", "Show health & drift", "Export tenant bundle"],
    };
  }

  // 13. Publish / Set Draft a virtual model directly from chat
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

  // 14. Revision history for a specific entity
  if (/\b(history|revisions?|versions?|audit|diff)\b/.test(lower)) {
    const entity = findMatchingEntity(message, allEntities);
    if (entity) {
      const revisions = systemConfig.history(entity.domainId, entity.kind, entity.entityId);
      return {
        reply: `Showing **${revisions.length}** immutable revision(s) for **${entity.entityId}** (\`${entity.kind}\`) in \`system_entity_revisions\`. Click any earlier revision to roll back as a new revision.`,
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

  // 15. Export / Import tenant bundle
  if (/\b(export|backup|promote|bundle|snapshot)\b/.test(lower) && !/\bimport\b/.test(lower)) {
    const bundle = systemConfig.exportTenantBundle();
    return {
      reply: `Exported tenant **${bundle.tenantId}** (\`${bundle.entities.length}\` config entities, SHA-256 digest \`${bundle.bundleDigest.slice(0, 12)}\`). Credentials stored in Secret Vault are referenced by \`secret://vault/<key>\` ID only.`,
      cards: [{ kind: "system_bundle", bundle, mode: "export" }],
      suggestedPrompts: ["Import tenant bundle", "Show system catalog", "Show health & drift"],
    };
  }

  if (/\bimport\b/.test(lower) && /\b(bundle|config|tenant|json)\b/.test(lower)) {
    const bundle = systemConfig.exportTenantBundle();
    return {
      reply: "Upload a `.json` tenant bundle (or paste it below) to validate its SHA-256 checksum, upsert into `system_entities`, and reload all stores.",
      cards: [{ kind: "system_bundle", bundle, mode: "import" }],
      suggestedPrompts: ["Show system catalog", "Show health & drift"],
    };
  }

  // 16. System DB Schema / ER metadata (dogfooding view)
  if (/\b(schema|table|ddl|er\b|database|db|postgres|sqlite|metadata)\b/.test(lower)) {
    const meta = systemConfig.schemaMetadata();
    return {
      reply: `All control-plane configurations for tenant **${systemConfig.tenantId}** live in the unified \`system\` DB schema (\`system_entities\` + \`system_entity_revisions\`), keyed by \`tenant_id\`.`,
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

  // 17. Health & Schema Drift across all domains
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
      : `Tenant **${systemConfig.tenantId}** has **${allEntities.length}** configuration entities and **${systemConfig.countRevisions()}** revisions in \`system_entities\`. Type **\`help\`** to see every chat command (SSO/CIAM, RBAC, Secret Vault, cURL import, \`smass\` models, \`sphoton\` exposures, MCP, approval rules & decisions, rollback, and bundles).`,
    cards: [{
      kind: "system_catalog",
      tenantId: systemConfig.tenantId,
      entities: filtered,
      countsByKind: summarizeCounts(allEntities),
      ...(filterKind ? { filterKind } : {}),
    }],
    suggestedPrompts: [
      "Help",
      "Show UX to data model to tools lineage",
      "Show identity and vault",
      "Show approval loop",
    ],
  };
}

function splitCompoundClauses(message: string): string[] {
  // Never split inside a pasted cURL command!
  if (looksLikeCurlCommand(message)) return [message.trim()];
  const parts = message
    .split(/(?:\s*;\s*|\s*,?\s+\band\s+then\s+|\s*,?\s+\bthen\s+|\s*,\s*and\s+(?=(?:show|export|import|check|publish|draft|rollback|restore|escalate|approve|deny|add|create|delete|remove|store|map|configure|expose|hide|enable|disable|switch)\b))/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 3);
  return parts.length > 1 ? parts.slice(0, 6) : [message.trim()];
}

const llmPlanSchema = z.object({
  steps: z.array(z.string().trim().min(3).max(400)).min(1).max(6),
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
    suggestedPrompts: [...new Set([...suggestedPrompts, "Show system catalog", "Help"])].slice(0, 4),
  };
}

export async function handleSystemCopilotMessageAsync(
  message: string,
  deps: SystemCopilotDeps,
): Promise<SystemCopilotResponse> {
  const clauses = splitCompoundClauses(message);
  const looksActionable =
    clauses.length > 1 ||
    looksLikeCurlCommand(message) ||
    /\b(help|commands?|secret|workforce\s*sso|customer\s*ciam|map\s+(?:sso\s+)?group|remove\s+(?:sso\s+)?group|poc\s*demo|enforce\s+auth|mcp|expose\s+field|hide\s+field|virtual\s+model|vdm|approve\s+apr_|deny\s+apr_|approval\s+rule|approval\s+resolver|escalate|lineage|approval\s*loop|rollback|restore|publish|draft|history|export|import|schema|health|drift|catalog|identity|vault)\b/i.test(message);

  if (!looksActionable && deps.gateway && deps.dataDir) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      timer.unref();
      try {
        const systemPrompt = [
          "Decompose the operator's System Config request into 1 to 5 concise, executable command strings.",
          "Allowed command patterns:",
          '- "Switch to POC demo mode" or "Enable enterprise auth enforcement"',
          '- "Configure workforce SSO provider <okta|entra_id|ping|oidc_generic> issuer <url> clientId <id>"',
          '- "Configure customer CIAM provider <host_signed_jwt|auth0|cognito|oidc_ciam> issuer <url> claim <claim>"',
          '- "Map SSO group <group> to <roles> for <domains>" or "Remove SSO group <group>"',
          '- "Store secret <key> = <value> label <label>" or "Delete secret <key>"',
          '- "Create virtual model <domain.name> from <toolRef> with fields <f1, f2>"',
          '- "Publish <modelId>" or "Set draft <modelId>" or "Delete virtual model <modelId>"',
          '- "Expose field <toolRef> <outputPath> as <Label> in <domain>" or "Hide field <toolRef> <outputPath> in <domain>"',
          '- "Enable MCP tool <toolRef>" or "Disable MCP tool <toolRef>"',
          '- "Add an approval rule for <toolRef> above $<amount> routing to <Name> (<Role>) with <N>m SLA"',
          '- "Approve <apr_id> comment <text>" or "Deny <apr_id> reason <text>" or "Escalate <apr_id>"',
          '- "Rollback <entityId> to revision <N>"',
          '- "Show UX to data model to tools lineage" / "Show approval loop" / "Show identity and vault" / "Show health & drift" / "Export tenant bundle"',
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
