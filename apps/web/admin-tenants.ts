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
} from "lucide-react";
import { adminPaths, approvalChatHref } from "../../packages/contracts/admin-paths";

export type NavIcon = typeof Settings2;

export type AdminTenantId = "general" | "brokerage" | "recommendations";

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
  Icon: NavIcon;
  hubs: readonly AdminHub[];
}

export const ADMIN_TENANTS: readonly AdminTenant[] = [
  {
    id: "general",
    label: "General Configuration",
    shortLabel: "General",
    tagline: "Platform Architecture · Security · Observe & Evals",
    badge: "Tenant 1 · Platform",
    defaultPath: adminPaths.architecture,
    Icon: Shield,
    hubs: [
      {
        id: "platform-security",
        tenantId: "general",
        label: "Platform & Security",
        description: "Core architecture, model gateway, identity & vault, and system config.",
        defaultPath: adminPaths.architecture,
        Icon: Layers,
        tabs: [
          { id: "architecture", label: "Core Architecture", path: adminPaths.architecture, Icon: Layers, keywords: "sfield sphoton smass blueprint stack diagram" },
          { id: "gateway", label: "Model Gateway", path: adminPaths.gateway, Icon: Cpu, keywords: "llm openai copilot provider model" },
          { id: "identity", label: "Identity & Vault", path: adminPaths.identity, Icon: Shield, keywords: "sso ciam rbac secrets oauth vault" },
          { id: "system", label: "System Config", path: adminPaths.system, Icon: HardDrive, keywords: "copilot chat revisions rollback bundle" },
        ],
      },
      {
        id: "observe-evals",
        tenantId: "general",
        label: "Observe & Evals",
        description: "Turn trace replay, golden evals, payload inspector, sfield Studio, and operator chat.",
        defaultPath: adminPaths.logs,
        Icon: FileText,
        tabs: [
          { id: "logs", label: "Logs & Golden Evals", path: adminPaths.logs, Icon: FileText, keywords: "audit evals telemetry replay pii" },
          { id: "inspector", label: "Inspector", path: adminPaths.inspector, Icon: Code2, keywords: "payload trace debug raw" },
          { id: "sfield-studio", label: "sfield Studio", path: adminPaths.sfieldStudio, Icon: TerminalSquare, keywords: "runtime runs tools studio" },
          { id: "admin-chat", label: "Admin Chat", path: adminPaths.chat, Icon: MessageSquare, keywords: "test playground operator chat" },
        ],
      },
    ],
  },
  {
    id: "brokerage",
    label: "Brokerage",
    shortLabel: "Brokerage",
    tagline: "Core CEP · Tools · smass · Workflows · sphoton UI",
    badge: "Tenant 2 · Core CEP",
    defaultPath: adminPaths.tools,
    Icon: Landmark,
    hubs: [
      {
        id: "tools-data",
        tenantId: "brokerage",
        label: "Tools & Data",
        description: "Recommendation & resolution provider pack, tool onboarding, smass Data Models, and lineage.",
        defaultPath: adminPaths.tools,
        Icon: Database,
        tabs: [
          { id: "tool-setup", label: "Tools & Providers", path: adminPaths.tools, Icon: Settings2, keywords: "connectors ts provider resolver mcp ccre" },
          { id: "onboarding", label: "Tool Onboarding", path: adminPaths.onboarding, Icon: Plug, keywords: "rest api postgres snowflake salesforce segment aem oauth" },
          { id: "data-models", label: "Data Models (smass)", path: adminPaths.dataModels, Icon: Database, keywords: "smass vdm schema virtual model" },
          { id: "lineage", label: "UX → Model → Tools", path: adminPaths.lineage, Icon: GitMerge, keywords: "lineage select update mutability" },
        ],
      },
      {
        id: "agents-workflows",
        tenantId: "brokerage",
        label: "Agents & Workflows",
        description: "Chat-first sfield Workflow Studio (JSON Grammar + smass ETL), Saved @Agents, and Proactive Triggers.",
        defaultPath: adminPaths.workflows,
        Icon: Workflow,
        tabs: [
          { id: "workflows", label: "Workflow Studio", path: adminPaths.workflows, Icon: Workflow, keywords: "sfield workflow etl pipeline smass hitl dag grammar" },
          { id: "agents", label: "Saved @Agents", path: adminPaths.agents, Icon: AtSign, keywords: "agent mention specialist custom prompt rbac" },
          { id: "triggers", label: "Triggers & Schedules", path: adminPaths.triggers, Icon: Radio, keywords: "proactive webhook cron schedule alert" },
        ],
      },
      {
        id: "experience-ui",
        tenantId: "brokerage",
        label: "Experience & UI",
        description: "sphoton UI Studio (Figma MCP & screenshots) and host portal Embed SDK.",
        defaultPath: adminPaths.builder,
        Icon: PanelsTopLeft,
        tabs: [
          { id: "ui-studio", label: "sphoton UI Studio", path: adminPaths.builder, Icon: PanelsTopLeft, keywords: "widgets cards layout figma screenshot composer" },
          { id: "embed", label: "Embed SDK", path: adminPaths.embed, Icon: Blocks, keywords: "iframe sdk portal host embed" },
        ],
      },
      {
        id: "customers-governance",
        tenantId: "brokerage",
        label: "Customers & Governance",
        description: "Customer 360 profiles, Brokerage intents catalog, and HITL approvals queue.",
        defaultPath: adminPaths.customers,
        Icon: UsersRound,
        tabs: [
          { id: "customers", label: "Customer 360", path: adminPaths.customers, Icon: UsersRound, keywords: "profiles personas accounts brokerage" },
          { id: "intents", label: "Intents & Catalog", path: adminPaths.intents, Icon: GitBranch, keywords: "intents catalog actions flows" },
          { id: "approvals", label: "Approvals Queue", path: approvalChatHref(), Icon: FileText, keywords: "hitl review pending approval queue" },
        ],
      },
    ],
  },
  {
    id: "recommendations",
    label: "Recommendation Self-Service",
    shortLabel: "PZN / TS",
    tagline: "Chat-First TS Rules · Contexts · Content · Treatment Resolver",
    badge: "Tenant 3 · PZN / TS",
    defaultPath: adminPaths.recommendations,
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
    ],
  },
] as const;

export function resolveAdminLocation(pathname: string, search: string): {
  tenant: AdminTenant;
  hub: AdminHub;
  tab: AdminHubTab;
} {
  const isApprovalReview = pathname === adminPaths.chat && new URLSearchParams(search).has("review");

  for (const tenant of ADMIN_TENANTS) {
    for (const hub of tenant.hubs) {
      for (const tab of hub.tabs) {
        const tabPathname = tab.path.split("?")[0];
        if (isApprovalReview && tab.id === "approvals") {
          return { tenant, hub, tab };
        }
        if (!isApprovalReview && tabPathname === pathname && !tab.path.includes("?")) {
          return { tenant, hub, tab };
        }
      }
    }
  }
  // Default fallback (e.g. /admin/help) -> General Configuration
  const general = ADMIN_TENANTS[0]!;
  return { tenant: general, hub: general.hubs[0]!, tab: general.hubs[0]!.tabs[0]! };
}
