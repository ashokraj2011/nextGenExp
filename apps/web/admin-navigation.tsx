import { useEffect, useMemo, useState, type ComponentType } from "react";
import {
  Activity, AtSign, Blocks, BookOpenText, Briefcase, ChevronDown, Code2, Cpu, Database, FileText, GitBranch,
  GitMerge, HardDrive, Landmark, Layers, MessageSquare, PanelsTopLeft, Plug, Radio, Search, Settings2, Shield,
  TerminalSquare, UsersRound, Workflow, X,
} from "lucide-react";
import { adminPaths, approvalChatHref } from "../../packages/contracts/admin-paths";

export const developerGuideHref = (guide = "start") => adminPaths.help + "?guide=" + encodeURIComponent(guide);

export function diagnosticHref(path: typeof adminPaths.logs | typeof adminPaths.inspector, thread?: string, turn?: string) {
  const params = new URLSearchParams();
  if (thread) params.set("thread", thread);
  if (turn) params.set("turn", turn);
  return params.size ? path + "?" + params : path;
}

type NavIcon = ComponentType<{ size?: number; "aria-hidden"?: boolean | "true" | "false" }>;

type NavItem = {
  label: string;
  path: string;
  Icon: NavIcon;
  keywords?: string;
};

type NavSection = {
  id: "build" | "governance" | "platform" | "observe";
  title: string;
  defaultOpen: boolean;
  items: readonly NavItem[];
};

const NAV_STORAGE_KEY = "cep.adminNavGroups.v1";

const adminSections: readonly NavSection[] = [
  {
    id: "build",
    title: "Build",
    defaultOpen: true,
    items: [
      { label: "Tool Onboarding", path: adminPaths.onboarding, Icon: Plug, keywords: "rest api postgres dynamodb snowflake salesforce 360 segment cdp adobe aem mcp connector oauth" },
      { label: "Saved @Agents", path: adminPaths.agents, Icon: AtSign, keywords: "agent mention specialist custom prompt tools rbac @handle" },
      { label: "Workflow Studio", path: adminPaths.workflows, Icon: Workflow, keywords: "sfield workflow etl pipeline extract transform smass data hitl dag" },
      { label: "Triggers & Schedules", path: adminPaths.triggers, Icon: Radio, keywords: "proactive webhook cron schedule autonomous agent alert digest" },
      { label: "Tool setup", path: adminPaths.tools, Icon: Settings2, keywords: "connectors workflows mcp ccre" },
      { label: "Data Models", path: adminPaths.dataModels, Icon: Database, keywords: "smass vdm schema virtual" },
      { label: "sphoton UI Studio", path: adminPaths.builder, Icon: PanelsTopLeft, keywords: "widgets cards layout composer" },
      { label: "UX → Model → Tools", path: adminPaths.lineage, Icon: GitMerge, keywords: "lineage select update mutability" },
      { label: "Embed SDK", path: adminPaths.embed, Icon: Blocks, keywords: "iframe sdk portal host" },
    ],
  },
  {
    id: "governance",
    title: "Customers & Governance",
    defaultOpen: true,
    items: [
      { label: "Customer 360", path: adminPaths.customers, Icon: UsersRound, keywords: "profiles personas accounts" },
      { label: "Policies & Rules", path: adminPaths.intents, Icon: GitBranch, keywords: "intents nba eligibility recommendations" },
      { label: "Approvals chat", path: approvalChatHref(), Icon: FileText, keywords: "hitl review pending queue" },
    ],
  },
  {
    id: "platform",
    title: "Platform & Security",
    defaultOpen: true,
    items: [
      { label: "Core Architecture", path: adminPaths.architecture, Icon: Layers, keywords: "sfield sphoton smass tools general architect developer blueprint stack" },
      { label: "System Config", path: adminPaths.system, Icon: HardDrive, keywords: "copilot chat revisions rollback bundle" },
      { label: "Identity & Vault", path: adminPaths.identity, Icon: Shield, keywords: "sso ciam rbac secrets oauth" },
      { label: "Model gateway", path: adminPaths.gateway, Icon: Cpu, keywords: "llm openai copilot provider" },
    ],
  },
  {
    id: "observe",
    title: "Observe & Test",
    defaultOpen: false,
    items: [
      { label: "Admin chat", path: adminPaths.chat, Icon: MessageSquare, keywords: "test playground operator" },
      { label: "Logs", path: adminPaths.logs, Icon: FileText, keywords: "audit evals telemetry pii handoff" },
      { label: "Inspector", path: adminPaths.inspector, Icon: Code2, keywords: "payload trace debug" },
      { label: "sfield Studio", path: adminPaths.sfieldStudio, Icon: TerminalSquare, keywords: "runtime runs tools" },
    ],
  },
] as const;

const workspaceDestinations: readonly { label: string; shortLabel: string; path: string; Icon: NavIcon }[] = [
  { label: "Wealth (/wealth)", shortLabel: "Wealth", path: "/wealth", Icon: Landmark },
  { label: "Recommendations (/recommendations)", shortLabel: "PZN Chat", path: "/recommendations", Icon: GitBranch },
  { label: "IT Ops (/it-ops)", shortLabel: "IT Ops", path: "/it-ops", Icon: Activity },
  { label: "RevOps (/revops)", shortLabel: "RevOps", path: "/revops", Icon: Briefcase },
  { label: "Integrations (/integrations)", shortLabel: "Integrations", path: "/integrations", Icon: Plug },
];

const docDestinations: readonly { label: string; shortLabel: string; path: string; Icon: NavIcon }[] = [
  { label: "System Guide", shortLabel: "System Guide", path: adminPaths.help, Icon: BookOpenText },
  { label: "Developer docs", shortLabel: "Docs", path: developerGuideHref(), Icon: Code2 },
];

function readOpenGroups(activeGroupId?: NavSection["id"]): Record<string, boolean> {
  const defaults: Record<string, boolean> = Object.fromEntries(
    adminSections.map((s) => [s.id, s.defaultOpen || s.id === activeGroupId]),
  );
  try {
    const raw = localStorage.getItem(NAV_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const merged: Record<string, boolean> = { ...defaults };
    for (const s of adminSections) {
      if (typeof parsed[s.id] === "boolean") merged[s.id] = parsed[s.id] as boolean;
    }
    if (activeGroupId) merged[activeGroupId] = true;
    return merged;
  } catch {
    return defaults;
  }
}

export function AdminNavigation({ thread, collapsed = false }: { thread?: string; collapsed?: boolean }) {
  const searchParams = new URLSearchParams(location.search);
  const current = location.pathname === adminPaths.help && searchParams.get("guide")
    ? developerGuideHref()
    : location.pathname === adminPaths.chat && searchParams.get("review")
      ? approvalChatHref()
      : location.pathname === adminPaths.recommendations
        ? adminPaths.intents
        : location.pathname;

  const activeGroupId = useMemo(
    () => adminSections.find((s) => s.items.some((item) => item.path === current))?.id,
    [current],
  );

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => readOpenGroups(activeGroupId));
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (activeGroupId) {
      setOpenGroups((prev) => (prev[activeGroupId] ? prev : { ...prev, [activeGroupId]: true }));
    }
  }, [activeGroupId]);

  const toggleGroup = (id: NavSection["id"]) => {
    setOpenGroups((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(NAV_STORAGE_KEY, JSON.stringify(next));
      } catch { /* ignore */ }
      return next;
    });
  };

  const normalizedQuery = query.trim().toLowerCase();
  const filtering = !collapsed && normalizedQuery.length > 0;

  const visibleSections = useMemo(() => {
    if (!filtering) return adminSections;
    return adminSections
      .map((section) => ({
        ...section,
        items: section.items.filter((item) =>
          `${section.title} ${item.label} ${item.keywords ?? ""} ${item.path}`.toLowerCase().includes(normalizedQuery),
        ),
      }))
      .filter((section) => section.items.length > 0);
  }, [filtering, normalizedQuery]);

  const hrefFor = (path: string) =>
    path === adminPaths.logs || path === adminPaths.inspector ? diagnosticHref(path, thread) : path;

  return (
    <nav className="admin-navigation" aria-label="Administration">
      {!collapsed && (
        <div className="admin-nav-filter">
          <Search size={13} className="admin-nav-filter-icon" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to page…"
            aria-label="Filter administration pages"
          />
          {query && (
            <button
              type="button"
              className="admin-nav-filter-clear"
              aria-label="Clear filter"
              onClick={() => setQuery("")}
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      <div className="admin-nav-groups">
        {visibleSections.length === 0 ? (
          <p className="admin-nav-empty">No matching pages.</p>
        ) : visibleSections.map((section, sectionIdx) => {
          const isOpen = collapsed || filtering || Boolean(openGroups[section.id]);
          const hasActive = section.items.some((item) => item.path === current);
          return (
            <div key={section.id} className={"admin-nav-group" + (isOpen ? " is-open" : "")}>
              {collapsed ? (
                sectionIdx > 0 && <div className="admin-nav-divider" aria-hidden="true" />
              ) : (
                <button
                  type="button"
                  className={"admin-nav-group-toggle" + (hasActive && !isOpen ? " has-active" : "")}
                  aria-expanded={isOpen}
                  onClick={() => toggleGroup(section.id)}
                >
                  <span>{section.title}</span>
                  <span className="admin-nav-group-meta">
                    {!isOpen && <span className="admin-nav-group-count">{section.items.length}</span>}
                    <ChevronDown size={13} className="admin-nav-chevron" aria-hidden="true" />
                  </span>
                </button>
              )}
              {isOpen && (
                <div className="admin-nav-group-items">
                  {section.items.map(({ label, path, Icon }) => (
                    <a
                      key={path}
                      className="rail-link admin-nav-link"
                      href={hrefFor(path)}
                      aria-current={current === path ? "page" : undefined}
                      aria-label={collapsed ? label : undefined}
                      title={collapsed ? label : undefined}
                    >
                      <Icon size={16} aria-hidden="true" />
                      <span className="rail-label">{label}</span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {!filtering && (
        <div className="admin-nav-footer">
          {collapsed ? (
            <>
              <div className="admin-nav-divider" aria-hidden="true" />
              {workspaceDestinations.map(({ label, path, Icon }) => (
                <a key={path} className="rail-link admin-nav-link" href={path} aria-label={label} title={label}>
                  <Icon size={16} aria-hidden="true" />
                  <span className="rail-label">{label}</span>
                </a>
              ))}
              <div className="admin-nav-divider" aria-hidden="true" />
              {docDestinations.map(({ label, path, Icon }) => (
                <a
                  key={path}
                  className="rail-link admin-nav-link"
                  href={path}
                  aria-current={current === path ? "page" : undefined}
                  aria-label={label}
                  title={label}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span className="rail-label">{label}</span>
                </a>
              ))}
            </>
          ) : (
            <>
              <div className="admin-nav-section-title">Workspaces</div>
              <div className="admin-workspace-grid">
                {workspaceDestinations.map(({ label, shortLabel, path, Icon }) => (
                  <a key={path} className="admin-workspace-pill" href={path} title={label}>
                    <Icon size={13} aria-hidden="true" />
                    <span>{shortLabel}</span>
                  </a>
                ))}
              </div>
              <div className="admin-docs-footer" aria-label="Documentation">
                {docDestinations.map(({ label, shortLabel, path, Icon }) => (
                  <a
                    key={path}
                    className="admin-doc-link"
                    href={path}
                    aria-current={current === path ? "page" : undefined}
                    aria-label={label}
                    title={label}
                  >
                    <Icon size={13} aria-hidden="true" />
                    <span>{shortLabel}</span>
                  </a>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </nav>
  );
}
