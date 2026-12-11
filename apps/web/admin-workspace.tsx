import { lazy, Suspense, useEffect, useState } from "react";
import { ArrowLeft, PanelLeftClose, PanelLeftOpen, Sparkles } from "lucide-react";
import { adminPaths } from "../../packages/contracts/admin-paths";
import { AdminNavigation } from "./admin-navigation";
import { resolveAdminLocation, withThreadParam } from "./admin-tenants";
import { LabMark } from "./lab-mark";
import { ThemeToggle } from "./theme";
import "./admin.css";
import "./admin-workspace.css";

const SIDEBAR_STORAGE_KEY = "cep.adminSidebarCollapsed";

const Tools = lazy(() => import("./admin").then(({ AdminPage }) => ({ default: AdminPage })));
const ToolOnboardingStudio = lazy(() => import("./tool-onboarding-studio").then(({ ToolOnboardingStudio }) => ({ default: ToolOnboardingStudio })));
const AgentStudio = lazy(() => import("./agent-studio").then(({ AgentStudio }) => ({ default: AgentStudio })));
const WorkflowStudioPage = lazy(() => import("./workflow-studio-page").then(({ WorkflowStudioPage }) => ({ default: WorkflowStudioPage })));
const ProactiveTriggersStudio = lazy(() => import("./proactive-triggers-studio").then(({ ProactiveTriggersStudio }) => ({ default: ProactiveTriggersStudio })));
const DataModelStudio = lazy(() => import("./data-model-studio").then(({ DataModelStudio }) => ({ default: DataModelStudio })));
const CapabilityLineageStudio = lazy(() => import("./capability-lineage-studio").then(({ CapabilityLineageStudio }) => ({ default: CapabilityLineageStudio })));
const IdentityVaultStudio = lazy(() => import("./identity-vault-studio").then(({ IdentityVaultStudio }) => ({ default: IdentityVaultStudio })));
const SystemConfigStudio = lazy(() => import("./system-config-studio").then(({ SystemConfigStudio }) => ({ default: SystemConfigStudio })));
const RecommendationStudio = lazy(() => import("./recommendation-studio").then(({ RecommendationStudio }) => ({ default: RecommendationStudio })));
const ExperienceRegistryAdmin = lazy(() => import("./experience-registry-admin").then(({ ExperienceRegistryAdmin }) => ({ default: ExperienceRegistryAdmin })));
const Customer360 = lazy(() => import("./customer-360-admin").then(({ Customer360Admin }) => ({ default: Customer360Admin })));
const Builder = lazy(() => import("./ui-builder").then(({ UiBuilder }) => ({ default: UiBuilder })));
const EmbedStudio = lazy(() => import("./embed-studio").then(({ EmbedStudio }) => ({ default: EmbedStudio })));
const CoreArchitecture = lazy(() => import("./core-architecture").then(({ CoreArchitecture }) => ({ default: CoreArchitecture })));
const Help = lazy(() => import("./help").then(({ Help }) => ({ default: Help })));
const DeveloperDocs = lazy(() => import("./developer-docs").then(({ DeveloperDocs }) => ({ default: DeveloperDocs })));
const GatewayAdmin = lazy(() => import("./gateway-admin").then(({ GatewayAdmin }) => ({ default: GatewayAdmin })));
const SenergyStudio = lazy(() => import("./senergy-studio").then(({ SenergyStudio }) => ({ default: SenergyStudio })));
const SevolveStudio = lazy(() => import("./sevolve-studio").then(({ SevolveStudio }) => ({ default: SevolveStudio })));
const UccStudio = lazy(() => import("./ucc-studio").then(({ UccStudio }) => ({ default: UccStudio })));
const Diagnostics = lazy(() => import("./admin-diagnostics").then(({ AdminDiagnostics }) => ({ default: AdminDiagnostics })));

function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function AdminWorkspace() {
  const path = location.pathname;
  const guide = new URLSearchParams(location.search).get("guide");
  const [thread, setThread] = useState(() => new URLSearchParams(location.search).get("thread") ?? "");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const resolved = resolveAdminLocation(path, location.search);
  const isStandaloneDoc = resolved.isStandaloneDoc;
  const standaloneCrumb = path === adminPaths.architecture ? "Core Architecture" : "System Guide";

  useEffect(() => {
    if (path === adminPaths.recommendations) {
      location.replace("/recommendations");
    }
  }, [path]);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(sidebarCollapsed));
    } catch {
      // ignore storage quota errors
    }
  }, [sidebarCollapsed]);

  const toggleSidebar = () => setSidebarCollapsed((prev) => !prev);

  return <div className={"app-layout administration-layout" + (sidebarCollapsed ? " is-sidebar-collapsed" : "")}>
    <aside className="administration-sidebar" aria-label="Admin workspace">
      <div className="admin-sidebar-head">
        <a className="rail-home" href={adminPaths.tools} title="Administration">
          <LabMark />
          <span className="rail-label">Administration</span>
        </a>
        {!sidebarCollapsed && (
          <button
            type="button"
            className="admin-sidebar-toggle"
            onClick={toggleSidebar}
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
            aria-expanded={true}
          >
            <PanelLeftClose size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      {sidebarCollapsed && (
        <button
          type="button"
          className="admin-sidebar-toggle is-rail-expand"
          onClick={toggleSidebar}
          title="Expand sidebar"
          aria-label="Expand sidebar"
          aria-expanded={false}
        >
          <PanelLeftOpen size={16} aria-hidden="true" />
        </button>
      )}
      <AdminNavigation thread={thread} collapsed={sidebarCollapsed} />
    </aside>
    <div className="workspace">
      <header className="topbar administration-topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="admin-topbar-sidebar-btn"
            onClick={toggleSidebar}
            title={sidebarCollapsed ? "Expand navigation panel" : "Collapse navigation panel"}
            aria-label={sidebarCollapsed ? "Expand navigation panel" : "Collapse navigation panel"}
            aria-expanded={!sidebarCollapsed}
          >
            {sidebarCollapsed ? <PanelLeftOpen size={16} aria-hidden="true" /> : <PanelLeftClose size={16} aria-hidden="true" />}
          </button>
          <span className="admin-topbar-tenant-pill">Platform Admin</span>
          <span className="admin-topbar-crumb">/ {isStandaloneDoc ? standaloneCrumb : resolved.hub.label}</span>
        </div>
        <div className="admin-topbar-right">
          <ThemeToggle />
          <a className="workspace-back" href="/recommendations"><Sparkles size={14} aria-hidden="true" />PZN App</a>
          <a className="workspace-back" href="/chat"><ArrowLeft size={16} aria-hidden="true" />Brokerage</a>
        </div>
      </header>

      {/* Consolidated Hub Sub-Tab Strip */}
      {!isStandaloneDoc && resolved.hub.tabs.length > 1 && (
        <nav className="admin-hub-tabbar" aria-label={`${resolved.hub.label} views`}>
          {resolved.hub.tabs.map((tab) => {
            const Icon = tab.Icon;
            const isActive = resolved.tab.id === tab.id;
            const href = withThreadParam(tab.path, thread);
            return (
              <a
                key={tab.id}
                href={href}
                className={"admin-hub-tab" + (isActive ? " is-active" : "")}
                aria-current={isActive ? "page" : undefined}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{tab.label}</span>
              </a>
            );
          })}
        </nav>
      )}

      <div className="workspace-page-scroll">
        <Suspense fallback={<p className="workspace-loading" role="status">Loading…</p>}>
          {path === adminPaths.tools && <Tools />}
          {path === adminPaths.onboarding && <ToolOnboardingStudio />}
          {path === adminPaths.agents && <AgentStudio />}
          {path === adminPaths.workflows && <WorkflowStudioPage />}
          {path === adminPaths.triggers && <ProactiveTriggersStudio />}
          {path === adminPaths.dataModels && <DataModelStudio />}
          {path === adminPaths.lineage && <CapabilityLineageStudio />}
          {path === adminPaths.identity && <IdentityVaultStudio />}
          {path === adminPaths.system && <SystemConfigStudio />}
          {path === adminPaths.recommendations && <RecommendationStudio />}
          {path === adminPaths.customers && <Customer360 />}
          {path === adminPaths.intents && <ExperienceRegistryAdmin />}
          {path === adminPaths.builder && <Builder />}
          {path === adminPaths.embed && <EmbedStudio />}
          {path === adminPaths.architecture && <CoreArchitecture />}
          {path === adminPaths.help && (guide ? <DeveloperDocs topic={guide} /> : <Help />)}
          {path === adminPaths.gateway && <GatewayAdmin />}
          {path === adminPaths.senergy && <SenergyStudio />}
          {path === adminPaths.sevolve && <SevolveStudio />}
          {path === adminPaths.ucc && <UccStudio />}
          {(path === adminPaths.logs || path === adminPaths.inspector) && <Diagnostics view={path === adminPaths.logs ? "logs" : "inspector"} selectThread={setThread} />}
        </Suspense>
      </div>
    </div>
  </div>;
}
