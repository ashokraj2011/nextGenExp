import {
  AtSign,
  Blocks,
  Code2,
  Cpu,
  Database,
  FileText,
  GitBranch,
  GitMerge,
  HardDrive,
  Landmark,
  Layers,
  MessageSquare,
  PanelsTopLeft,
  Plug,
  Radio,
  Settings2,
  Shield,
  SlidersHorizontal,
  Sparkles,
  TerminalSquare,
  UsersRound,
  Workflow,
  Zap,
} from "lucide-react";
import { adminPaths, approvalChatHref } from "../../packages/contracts/admin-paths";

export type NavIcon = typeof Settings2;

export type AdminTenantId = "brokerage" | "recommendations";

export interface AdminHubTab {
  id: string;
  label: string;
  path: string;
  Icon: NavIcon;
  keywords: string;
  external?: boolean;
}

export interface AdminHub {
  id: string;
  tenantId: AdminTenantId;
  label: string;
  description: string;
  defaultPath: string;
  Icon: NavIcon;
  tabs: readonly AdminHubTab[];
}

export interface AdminTenant {
  id: AdminTenantId;
  label: string;
  shortLabel: string;
  tagline: string;
  badge: string;
  defaultPath: string;
  liveAppHref: string;
  liveAppLabel: string;
  Icon: NavIcon;
  hubs: readonly AdminHub[];
}

const REC_Q = "?tenant=recommendations";

export function withThreadParam(href: string, thread?: string): string {
  if (!thread) return href;
  const pathname = href.split("?")[0];
  if (pathname !== adminPaths.logs && pathname !== adminPaths.inspector) return href;
  const sep = href.includes("?") ? "&" : "?";
  return `${href}${sep}thread=${encodeURIComponent(thread)}`;
}

/**
 * Pure 2-Tenant Mutually Exclusive Admin Taxonomy:
 * - Tenant 1: Brokerage (Core CEP · Customer 360 · smass · sfield · sphoton · Own Observe & Settings)
 * - Tenant 2: Recommendation Self-Service (PZN / TS · Chat-First Rules, Contexts, Content, Resolver · Own Observe & Settings)
 */
export const ADMIN_TENANTS: readonly AdminTenant[] = [
  {
    id: "brokerage",
    label: "Brokerage",
    shortLabel: "Brokerage",
    tagline: "Core CEP · Tools · smass · Workflows · sphoton UI",
    badge: "Tenant 1 · Core CEP",
    defaultPath: adminPaths.tools,
    liveAppHref: "/chat",
    liveAppLabel: "Brokerage chat",
    Icon: Landmark,
    hubs: [
      {
        id: "tools-data",
        tenantId: "brokerage",
        label: "Tools & Data",
        description: "Provider packs, connector onboarding, smass virtual data models, and UX-to-Tool lineage.",
        defaultPath: adminPaths.tools,
        Icon: Database,
        tabs: [
          { id: "tools", label: "Tools & Providers", path: adminPaths.tools, Icon: Settings2, keywords: "setup ts pack providers ccre funding brokerage" },
          { id: "onboarding", label: "Tool Onboarding", path: adminPaths.onboarding, Icon: Plug, keywords: "connectors rest sql postgres salesforce segment aem mcp" },
          { id: "data-models", label: "Data Models (smass)", path: adminPaths.dataModels, Icon: Database, keywords: "smass er modeler virtual tables schema aggregates" },
          { id: "lineage", label: "UX → Model → Tools", path: adminPaths.lineage, Icon: GitMerge, keywords: "lineage select update mutability contract drift" },
        ],
      },
      {
        id: "agents-workflows",
        tenantId: "brokerage",
        label: "Agents & Workflows",
        description: "Workflow Studio (sfield.workflow.v1), saved @Agents, and proactive triggers.",
        defaultPath: adminPaths.workflows,
        Icon: Workflow,
        tabs: [
          { id: "workflows", label: "Workflow Studio", path: adminPaths.workflows, Icon: Workflow, keywords: "workflow copilot grammar pipeline nodes steps" },
          { id: "agents", label: "Saved @Agents", path: adminPaths.agents, Icon: AtSign, keywords: "mention agent persona specialist routing" },
          { id: "triggers", label: "Triggers & Schedules", path: adminPaths.triggers, Icon: Radio, keywords: "cron proactive events webhooks schedules" },
        ],
      },
      {
        id: "experience-customers",
        tenantId: "brokerage",
        label: "Experience & Customers",
        description: "sphoton UI Builder, Embed SDK, Customer 360 profiles, intents, and HITL approvals.",
        defaultPath: adminPaths.builder,
        Icon: PanelsTopLeft,
        tabs: [
          { id: "builder", label: "sphoton UI Studio", path: adminPaths.builder, Icon: PanelsTopLeft, keywords: "sphoton ui builder a2ui cards layouts design" },
          { id: "embed", label: "Embed SDK", path: adminPaths.embed, Icon: Code2, keywords: "embed iframe drawer widget launcher sdk" },
          { id: "customers", label: "Customer 360", path: adminPaths.customers, Icon: UsersRound, keywords: "profiles personas accounts brokerage" },
          { id: "intents", label: "Intents & Catalog", path: adminPaths.intents, Icon: GitBranch, keywords: "intents catalog actions flows" },
          { id: "approvals", label: "Approvals Queue", path: approvalChatHref(), Icon: FileText, keywords: "hitl review pending approval queue" },
        ],
      },
      {
        id: "brokerage-observe",
        tenantId: "brokerage",
        label: "Observe & Evals",
        description: "Turn trace replay, golden evals, payload inspector, sfield Studio, and operator chat.",
        defaultPath: adminPaths.logs,
        Icon: FileText,
        tabs: [
          { id: "logs", label: "Logs & Golden Evals", path: adminPaths.logs, Icon: FileText, keywords: "logs audit traces golden evals replay" },
          { id: "inspector", label: "Inspector", path: adminPaths.inspector, Icon: TerminalSquare, keywords: "inspector raw json turn payloads" },
          { id: "sfield", label: "sfield Studio", path: adminPaths.sfieldStudio, Icon: Blocks, keywords: "sfield studio runtime contracts" },
          { id: "admin-chat", label: "Admin Chat", path: adminPaths.chat, Icon: MessageSquare, keywords: "operator chat copilot" },
        ],
      },
      {
        id: "brokerage-settings",
        tenantId: "brokerage",
        label: "Settings & Security",
        description: "Model gateway, senergy token budgets, workforce SSO / customer CIAM, vault secrets, and system config.",
        defaultPath: adminPaths.gateway,
        Icon: Shield,
        tabs: [
          { id: "gateway", label: "Model Gateway", path: adminPaths.gateway, Icon: Cpu, keywords: "llm openai copilot provider model" },
          { id: "senergy", label: "senergy Budgets", path: adminPaths.senergy, Icon: Zap, keywords: "senergy s-energy token budget quota max requests day cost metering rate limit" },
          { id: "identity", label: "Identity & Vault", path: adminPaths.identity, Icon: Shield, keywords: "sso ciam rbac secrets oauth vault" },
          { id: "system", label: "System Config", path: adminPaths.system, Icon: HardDrive, keywords: "copilot chat revisions rollback bundle" },
        ],
      },
    ],
  },
  {
    id: "recommendations",
    label: "Recommendation Self-Service",
    shortLabel: "PZN / TS",
    tagline: "Chat-First TS Rules · Contexts · Content · Treatment Resolver",
    badge: "Tenant 2 · PZN / TS",
    defaultPath: adminPaths.recommendations,
    liveAppHref: "/recommendations",
    liveAppLabel: "PZN Chat",
    Icon: Sparkles,
    hubs: [
      {
        id: "pzn-self-service",
        tenantId: "recommendations",
        label: "TS Self-Service Chat",
        description: "Chat-first authoring for Contexts, Content Creator, Treatment Selector Rules, Treatment Map & live Treatment Resolver.",
        defaultPath: adminPaths.recommendations,
        Icon: Sparkles,
        tabs: [
          { id: "pzn-chat-studio", label: "Chat-First TS Studio", path: adminPaths.recommendations, Icon: MessageSquare, keywords: "pzn ts rules contexts subcontexts content treatment map resolver chat" },
          { id: "pzn-workspace", label: "Full-Page PZN Chat ↗", path: "/recommendations", Icon: SlidersHorizontal, keywords: "recommendations standalone chat workspace", external: true },
        ],
      },
      {
        id: "pzn-observe-settings",
        tenantId: "recommendations",
        label: "Observe & Settings",
        description: "Scoped trace logs, LLM model gateway, SSO/Vault credentials, and sfield contracts for PZN / TS.",
        defaultPath: `${adminPaths.logs}${REC_Q}`,
        Icon: Shield,
        tabs: [
          { id: "pzn-logs", label: "Logs & Trace", path: `${adminPaths.logs}${REC_Q}`, Icon: FileText, keywords: "pzn ts logs trace audit evals" },
          { id: "pzn-gateway", label: "Model Gateway", path: `${adminPaths.gateway}${REC_Q}`, Icon: Cpu, keywords: "pzn llm model gateway" },
          { id: "pzn-senergy", label: "senergy Budgets", path: `${adminPaths.senergy}${REC_Q}`, Icon: Zap, keywords: "pzn senergy s-energy token budget quota max requests day cost metering" },
          { id: "pzn-identity", label: "Identity & Vault", path: `${adminPaths.identity}${REC_Q}`, Icon: Shield, keywords: "pzn sso rbac vault secrets" },
          { id: "pzn-sfield", label: "sfield Studio", path: `${adminPaths.sfieldStudio}${REC_Q}`, Icon: Blocks, keywords: "pzn sfield studio runtime tools" },
        ],
      },
    ],
  },
] as const;

export function resolveAdminLocation(pathname: string, search: string): {
  tenant: AdminTenant;
  hub: AdminHub;
  tab: AdminHubTab;
  isStandaloneDoc: boolean;
} {
  const params = new URLSearchParams(search);
  const explicitTenant = params.get("tenant") === "recommendations" ? "recommendations" : null;
  const isApprovalReview = pathname === adminPaths.chat && params.has("review");
  const isStandaloneDoc = pathname === adminPaths.help || pathname === adminPaths.architecture;

  const orderedTenants = explicitTenant
    ? [...ADMIN_TENANTS].sort((a, b) => (a.id === explicitTenant ? -1 : b.id === explicitTenant ? 1 : 0))
    : ADMIN_TENANTS;

  for (const tenant of orderedTenants) {
    for (const hub of tenant.hubs) {
      for (const tab of hub.tabs) {
        const tabPathname = tab.path.split("?")[0];
        if (isApprovalReview && tab.id === "approvals") {
          return { tenant, hub, tab, isStandaloneDoc: false };
        }
        if (!isApprovalReview && tabPathname === pathname) {
          if (tab.path.includes("?review=")) continue;
          if (explicitTenant && tenant.id !== explicitTenant) continue;
          return { tenant, hub, tab, isStandaloneDoc: false };
        }
      }
    }
  }

  const brokerage = ADMIN_TENANTS[0]!;
  return { tenant: brokerage, hub: brokerage.hubs[0]!, tab: brokerage.hubs[0]!.tabs[0]!, isStandaloneDoc };
}
