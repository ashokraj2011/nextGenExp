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
  PanelsTopLeft,
  Plug,
  Radio,
  Settings2,
  Shield,
  Sparkles,
  TerminalSquare,
  UsersRound,
  Workflow,
  Zap,
  MessageSquare,
} from "lucide-react";
import { adminPaths, approvalChatHref } from "../../packages/contracts/admin-paths";

export type NavIcon = typeof Settings2;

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
  label: string;
  description: string;
  defaultPath: string;
  Icon: NavIcon;
  tabs: readonly AdminHubTab[];
}

export function withThreadParam(href: string, thread?: string): string {
  if (!thread) return href;
  const pathname = href.split("?")[0];
  if (pathname !== adminPaths.logs && pathname !== adminPaths.inspector) return href;
  const sep = href.includes("?") ? "&" : "?";
  return `${href}${sep}thread=${encodeURIComponent(thread)}`;
}

/**
 * Clean 5-Hub Platform Control Plane (smass · sfield · sphoton · senergy).
 * Use-case apps (Brokerage `/` and PZN Self-Service `/recommendations`) run as
 * standalone applications launched from the Apps switcher rather than embedded in Admin.
 */
export const ADMIN_HUBS: readonly AdminHub[] = [
  {
    id: "tools-data",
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
    label: "Agents & Workflows",
    description: "Workflow Studio (sfield.workflow.v1), saved @Agents, and proactive triggers.",
    defaultPath: adminPaths.workflows,
    Icon: Workflow,
    tabs: [
      { id: "workflows", label: "Workflow Studio", path: adminPaths.workflows, Icon: Workflow, keywords: "workflow copilot grammar pipeline nodes steps" },
      { id: "ucc", label: "UCC Studio", path: adminPaths.ucc, Icon: Blocks, keywords: "ucc universal capability composition lego packs cir myelination sflow" },
      { id: "agents", label: "Saved @Agents", path: adminPaths.agents, Icon: AtSign, keywords: "mention agent persona specialist routing" },
      { id: "triggers", label: "Triggers & Schedules", path: adminPaths.triggers, Icon: Radio, keywords: "cron proactive events webhooks schedules" },
    ],
  },
  {
    id: "experience-customers",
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
    id: "observe-evals",
    label: "Observe & Evals",
    description: "Turn trace replay, golden evals, payload inspector, sfield Studio, and operator chat.",
    defaultPath: adminPaths.logs,
    Icon: FileText,
    tabs: [
      { id: "logs", label: "Logs & Golden Evals", path: adminPaths.logs, Icon: FileText, keywords: "logs audit traces golden evals replay" },
      { id: "sevolve", label: "sevolve Loop", path: adminPaths.sevolve, Icon: Sparkles, keywords: "sevolve self evolving homeostasis autonomous auto heal mutations" },
      { id: "inspector", label: "Inspector", path: adminPaths.inspector, Icon: TerminalSquare, keywords: "inspector raw json turn payloads" },
      { id: "sfield", label: "sfield Studio", path: adminPaths.sfieldStudio, Icon: Blocks, keywords: "sfield studio runtime contracts" },
      { id: "admin-chat", label: "Admin Chat", path: adminPaths.chat, Icon: MessageSquare, keywords: "operator chat copilot" },
    ],
  },
  {
    id: "settings-security",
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
] as const;

export function resolveAdminLocation(pathname: string, search: string): {
  hub: AdminHub;
  tab: AdminHubTab;
  isStandaloneDoc: boolean;
} {
  const params = new URLSearchParams(search);
  const isApprovalReview = pathname === adminPaths.chat && params.has("review");
  const isStandaloneDoc = pathname === adminPaths.help || pathname === adminPaths.architecture;

  for (const hub of ADMIN_HUBS) {
    for (const tab of hub.tabs) {
      const tabPathname = tab.path.split("?")[0];
      if (isApprovalReview && tab.id === "approvals") {
        return { hub, tab, isStandaloneDoc: false };
      }
      if (!isApprovalReview && tabPathname === pathname) {
        if (tab.path.includes("?review=")) continue;
        return { hub, tab, isStandaloneDoc: false };
      }
    }
  }

  return { hub: ADMIN_HUBS[0]!, tab: ADMIN_HUBS[0]!.tabs[0]!, isStandaloneDoc };
}
