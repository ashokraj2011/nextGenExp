import { useState } from "react";
import { ArrowRight, Eye, ShieldCheck, Sparkles } from "lucide-react";
import { adminPaths } from "../../packages/contracts/admin-paths";

export type DiagramAudience = "general" | "architect" | "developer";
type FlowFilter = "all" | "read" | "write" | "stream" | "design" | "ts_loop";
type DiagramNodeId =
  | "sphoton"
  | "figma_import"
  | "sfield"
  | "llm_gateway"
  | "smass"
  | "tool_rest"
  | "tool_db"
  | "tool_crm"
  | "tool_mcp"
  | "tool_ml"
  | "tool_action";

interface NodeDetail {
  id: DiagramNodeId;
  title: string;
  category: string;
  tone: "emerald" | "cobalt" | "violet" | "amber" | "slate";
  general: string;
  architect: string;
  developer: string;
  protocols: string[];
  guarantee: string;
  href: string;
  hrefLabel: string;
}

const NODE_DETAILS: Record<DiagramNodeId, NodeDetail> = {
  sphoton: {
    id: "sphoton",
    title: "sphoton · Experience & Progressive A2UI Engine",
    category: "Presentation & Streaming Layer",
    tone: "emerald",
    general: "Renders interactive cards, charts, tables, and forms across Chat, Living Canvas, Mobile, and Partner Portals — updating live whenever data changes.",
    architect: "Domain-agnostic 5-class surface composer speaking A2UI v1.0 over SSE (`a2ui.surface`, `a2ui.patch`, `a2ui.live_patch`) with zero server or vertical coupling.",
    developer: "`packages/sphoton` + `apps/web/surface.tsx` + `@a2ui/web_core/v1_0` MessageProcessor patching `SurfaceModel` in-place via `updateComponents` and `updateDataModel`.",
    protocols: ["A2UI v1.0 JSON", "SSE Streaming", "Signed Action Envelopes", "Embed SDK"],
    guarantee: "Never renders unverified numbers; rejects unregistered form inputs and enforces strict surface budgets.",
    href: adminPaths.builder,
    hrefLabel: "Open sphoton UI Studio",
  },
  figma_import: {
    id: "figma_import",
    title: "Figma MCP & Screenshot Design Intake",
    category: "Design-to-Live-UI Pipeline",
    tone: "emerald",
    general: "Import frames directly from Figma or upload/paste any mockup screenshot — sphoton turns it into a working, live data-bound surface in seconds.",
    architect: "Connects to Figma Desktop or Remote MCP (`get_design_context`, `get_variable_defs`, `get_screenshot`) or multimodal vision, binding visual slots to the active `smass` catalog.",
    developer: "`apps/server/figma-mcp-import.ts` (`POST /api/admin/figma-mcp-probe`, `POST /api/admin/sphoton-import`) validates output via `validateUiDesign` and maps `SELECT` vs `UPDATE` fields.",
    protocols: ["Figma MCP (Streamable HTTP)", "Vision PNG/WebP", "UiDesign Schema"],
    guarantee: "Every imported visual component is automatically validated against live `smass` / `sfield` contracts before publishing.",
    href: adminPaths.builder,
    hrefLabel: "Open Figma & Screenshot Importer",
  },
  sfield: {
    id: "sfield",
    title: "sfield · Governed Agent Runtime & Approval Firewall",
    category: "Execution & Governance Layer",
    tone: "cobalt",
    general: "Verifies who is asking, routes requests to the right `@Agent` specialist, blocks unauthorized edits, and pauses sensitive actions for human approval.",
    architect: "Closed-schema runtime enforcing Dual-Plane Identity (SSO + CIAM), RBAC audience scoping, multi-agent `@a → @b` handoffs, HITL approvals, and SHA-256 audit logs.",
    developer: "`vendor/sfield` + `apps/server/custom-agents.ts` + `apps/server/approval-store.ts`. Enforces Zod tool manifests, cycle-safe `delegateHandles`, and SLA escalation.",
    protocols: ["Closed-Schema Tools", "Dual-Plane SSO/CIAM", "HITL Approval Queue", "SHA-256 Audit"],
    guarantee: "Zero unverified mutations: Read-Only agents cannot trigger writes; Dual-Control writes require two-person sign-off.",
    href: adminPaths.agents,
    hrefLabel: "Open Saved @Agents Studio",
  },
  llm_gateway: {
    id: "llm_gateway",
    title: "AI Model Gateway (PII-Scrubbed Reasoning)",
    category: "Model Reasoning Boundary",
    tone: "slate",
    general: "Supplies natural-language reasoning and summarization without ever seeing raw customer credentials or touching enterprise databases directly.",
    architect: "Stateless LLM / Copilot ACP gateway strictly behind `sfield`'s PII firewall. Receives only redacted context and closed-schema tool definitions.",
    developer: "`apps/server/gateway.ts` + `apps/server/llm-json.ts`. Supports pluggable providers, structured JSON mode, and vision attachments for screenshot imports.",
    protocols: ["Copilot ACP / OpenAI-Compatible", "PII Redaction Proxy", "Structured JSON"],
    guarantee: "Models never receive Vault secrets, raw DB connections, or ungoverned write credentials.",
    href: adminPaths.gateway,
    hrefLabel: "Open Model Gateway",
  },
  smass: {
    id: "smass",
    title: "smass · Semantic Data Layer (Virtual Data Models)",
    category: "Virtual Data Fabric",
    tone: "violet",
    general: "Joins fragmented APIs, databases, and warehouses into one clean, reusable data model so every card and agent agrees on the exact same numbers.",
    architect: "Declarative Virtual Data Model (VDM) runtime with JSON flattening, 1:N unnesting, computed KPIs, projection pushdown, 1× turn snapshot caching, and contract drift detection.",
    developer: "`packages/smass` compiles published VDMs into live `sfield` read tools, tracks `UX → Model → Tool` lineage (`SELECT` vs `UPDATE`), and enforces `minVersions` guards.",
    protocols: ["Virtual Data Models (VDM)", "Projection Pushdown", "1× Turn Cache", "Schema Drift Guard"],
    guarantee: "Zero duplicate upstream fetches per turn and automatic PII redaction before data reaches prompts or UI.",
    href: adminPaths.dataModels,
    hrefLabel: "Open smass Data Models",
  },
  tool_rest: {
    id: "tool_rest",
    title: "REST, OpenAPI & cURL Connectors",
    category: "Tool Type 1 · Enterprise APIs",
    tone: "amber",
    general: "Connect any internal or partner HTTP API by importing an OpenAPI spec or pasting a cURL command — live in minutes with no custom backend code.",
    architect: "Versioned `sfield` HTTP tool adapters (`int.<service>.<op>@1.0.0`) with JSON Schema validation, Vault header injection, retries, rate limits, and circuit breakers.",
    developer: "`apps/server/tool-onboarding.ts` parses OpenAPI / cURL into governed read or write tool definitions with configurable timeout, backoff, and secret references.",
    protocols: ["REST / HTTP", "OpenAPI 3.x", "cURL Import", "Vault Auth Headers"],
    guarantee: "Outbound credentials are injected server-side from AES-256-GCM Vault and never exposed to clients or models.",
    href: adminPaths.onboarding,
    hrefLabel: "Open Tool Onboarding Hub",
  },
  tool_db: {
    id: "tool_db",
    title: "Databases & Data Warehouses (SQL / NoSQL)",
    category: "Tool Type 2 · Analytical & Operational Stores",
    tone: "amber",
    general: "Query PostgreSQL, Snowflake, or DynamoDB safely using governed templates — empowering analysts without ever risking destructive queries.",
    architect: "Read-only parameterized query connectors enforced by an AST/statement SQL guard that blocks `DROP`, `DELETE`, `UPDATE`, `ALTER`, and stacked queries.",
    developer: "Pre-built connectors for PostgreSQL, Snowflake, and DynamoDB with row limits, projection pushdown from `smass`, and read-only session enforcement.",
    protocols: ["PostgreSQL", "Snowflake", "DynamoDB", "SQL Read-Only Guard"],
    guarantee: "Write/DDL SQL statements are rejected before execution; credentials stay sealed inside the Secret Vault.",
    href: adminPaths.onboarding,
    hrefLabel: "Configure DB Connectors",
  },
  tool_crm: {
    id: "tool_crm",
    title: "CRM, CDP & Enterprise Content Systems",
    category: "Tool Type 3 · Customer Context & Experience Content",
    tone: "amber",
    general: "Pull unified Customer 360 profiles, real-time audience segments, and approved marketing or advisory content from systems like Salesforce, Segment, and AEM.",
    architect: "Pre-built enterprise SaaS templates normalizing profiles, traits, and headless content into `smass` entities while keeping profile mutations approval-gated.",
    developer: "Salesforce 360, Segment CDP, and Adobe AEM templates in `tool-onboarding.ts` exposing typed JSON Schemas directly to `smass` VDM introspection.",
    protocols: ["Salesforce 360", "Segment CDP", "Adobe AEM", "OAuth / Vault Secrets"],
    guarantee: "Separates `SELECT` profile reads from `UPDATE` record writes cleanly in UX → Model → Tool lineage.",
    href: adminPaths.onboarding,
    hrefLabel: "Browse SaaS Templates",
  },
  tool_mcp: {
    id: "tool_mcp",
    title: "MCP & A2A External Agent / Tool Servers",
    category: "Tool Type 4 · Open Agent Interoperability",
    tone: "amber",
    general: "Plug in third-party Model Context Protocol (MCP) tool servers and external Agent-to-Agent (A2A) services while keeping the same enterprise guardrails.",
    architect: "Bidirectional MCP/A2A boundary: consumes remote MCP tools (Streamable HTTP / SSE) and publishes governed `sfield` + `smass` virtual tools to external clients.",
    developer: "Supports JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call`) with `Mcp-Session-Id`, Bearer token Vault binding, and per-tenant RBAC scoping.",
    protocols: ["MCP (Streamable HTTP/SSE)", "A2A Protocol", "JSON-RPC 2.0"],
    guarantee: "External MCP tools pass through the exact same closed-schema validation and audit logging as native tools.",
    href: adminPaths.tools,
    hrefLabel: "Open Tool Setup & MCP",
  },
  tool_ml: {
    id: "tool_ml",
    title: "Recommendation & Resolution Provider Pack",
    category: "Tool Type 5 · Configurable Decision & Resolution (sfield Pack)",
    tone: "amber",
    general: "Pluggable Recommendation & Resolution Providers (such as Treatment Selector) supply active topics, rank eligible treatments/workflows, enrich content payloads, and record outcomes — all individually configurable with zero vendor lock-in.",
    architect: "Registered as a configurable 3-tool core `sfield` pack + optional advisory tool: 1) **Topic Provider** (`contexts.list@1.0.0`) → 2) **Recommendation & Resolution Provider** (`treatments.eligible@3.0.0`, returning enriched `renderedEntries` or bare IDs per configurable resolution mode + live `smass` attributes) → 3) **Outcome & Suppression Provider** (`treatments.outcome.record@1.0.0`), plus optional **Topic Propensity** (`propensity.context.score@1.0.0`).",
    developer: "`packages/ts-adapter` + `packages/contracts/tool-setup.ts` (`tsConfig`: `contentResolutionMode`, `suppressOnEvents`, `remoteEndpoint`, per-tool enable toggles). Keeps `sfield` (orchestration/HITL), `smass` (VDMs), and `sphoton` (UI) 100% undiluted.",
    protocols: ["Topic Provider (contexts.list)", "Recommendation & Resolver (treatments.eligible)", "Outcome Loop (treatments.outcome.record)", "Optional Propensity"],
    guarantee: "100% configurable & zero dilution: every role can be toggled, pointed at a remote provider, or swapped cleanly — non-TS domains run with zero coupling.",
    href: adminPaths.tools,
    hrefLabel: "Configure Recommendation Pack",
  },
  tool_action: {
    id: "tool_action",
    title: "Governed Action Webhooks & Multi-Step Workflows",
    category: "Tool Type 6 · Enterprise Write-Backs & Automation",
    tone: "amber",
    general: "Execute real operational changes — triggering incident rollbacks, updating customer goals, or issuing approvals — with full human-in-the-loop safety.",
    architect: "State-changing connectors (`effect: write`) and declarative multi-step workflows gated by `sfield` HITL policies, SLA escalation, and HMAC-signed callbacks.",
    developer: "PagerDuty/ServiceNow webhooks, signed UI write-back forms, and post-mutation `LiveSurfacePushBus` notifications that immediately refresh open `sphoton` cards.",
    protocols: ["HMAC-Signed Webhooks", "HITL Approvals", "Declarative Workflows", "Live Push"],
    guarantee: "Every write requires an approved execution token, writes a cryptographic audit record, and syncs affected UI surfaces live.",
    href: adminPaths.chat,
    hrefLabel: "Open Approvals & Workflows",
  },
};

const FLOW_MODES: Array<{ id: FlowFilter; label: string; hint: string }> = [
  { id: "all", label: "All Interactions", hint: "Complete end-to-end architecture across all 4 layers & 6 tool types" },
  { id: "ts_loop", label: "Rec & Resolver Loop", hint: "Configurable sfield Provider Pack: 1. Topic Provider → 2. Recommendation & Resolution Provider (enriched) + smass → 3. Outcome Loop (+ optional Propensity)" },
  { id: "read", label: "Read Path (SELECT)", hint: "User intent → sfield RBAC → smass 1× cache & pushdown → read tools → verified UI" },
  { id: "write", label: "Governed Write (UPDATE)", hint: "Signed UI form → sfield HITL approval → Vault-injected write tool → live UI sync" },
  { id: "stream", label: "Progressive Stream (SSE)", hint: "Instant Blueprint frame → parallel tool completion → in-place A2UI patches → live push" },
  { id: "design", label: "Design → Live UI", hint: "Figma MCP or Screenshot → sphoton Studio → smass binding catalog → live A2UI surface" },
];

const FLOW_ACTIVE_NODES: Record<FlowFilter, Set<DiagramNodeId>> = {
  all: new Set([
    "sphoton", "figma_import", "sfield", "llm_gateway", "smass",
    "tool_rest", "tool_db", "tool_crm", "tool_mcp", "tool_ml", "tool_action",
  ]),
  ts_loop: new Set(["sphoton", "sfield", "llm_gateway", "smass", "tool_ml"]),
  read: new Set(["sphoton", "sfield", "llm_gateway", "smass", "tool_rest", "tool_db", "tool_crm", "tool_mcp", "tool_ml"]),
  write: new Set(["sphoton", "sfield", "smass", "tool_rest", "tool_crm", "tool_action"]),
  stream: new Set(["sphoton", "sfield", "smass", "tool_rest", "tool_ml", "tool_action"]),
  design: new Set(["figma_import", "sphoton", "smass", "tool_mcp"]),
};

const TOOL_CARDS: Array<{
  id: DiagramNodeId;
  x: number;
  title: string;
  subtitle: string;
  badge: string;
  badgeTone: "read" | "write" | "both";
}> = [
  { id: "tool_rest", x: 24, title: "REST / OpenAPI", subtitle: "cURL & Partner APIs", badge: "READ · WRITE", badgeTone: "both" },
  { id: "tool_db", x: 210, title: "Databases & SQL", subtitle: "Postgres · Snowflake · DDB", badge: "SQL GUARD", badgeTone: "read" },
  { id: "tool_crm", x: 396, title: "CRM, CDP & CMS", subtitle: "Salesforce · Segment · AEM", badge: "360 · CONTENT", badgeTone: "both" },
  { id: "tool_mcp", x: 582, title: "MCP & A2A", subtitle: "External Tool/Agent Servers", badge: "JSON-RPC", badgeTone: "both" },
  { id: "tool_ml", x: 768, title: "Rec & Resolver Pack", subtitle: "Topics → Resolve → Outcome", badge: "CONFIGURABLE", badgeTone: "both" },
  { id: "tool_action", x: 954, title: "Action Webhooks", subtitle: "PagerDuty · Workflows", badge: "HITL WRITE", badgeTone: "write" },
];

function FormattedInline({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`)/g);
  return (
    <>
      {parts.map((part, idx) =>
        part.startsWith("`") && part.endsWith("`")
          ? <code key={idx} className="core-arch-inline-code">{part.slice(1, -1)}</code>
          : <span key={idx}>{part}</span>,
      )}
    </>
  );
}

export function CoreArchitectureDiagram({ level }: { level: DiagramAudience }) {
  const [flow, setFlow] = useState<FlowFilter>("all");
  const [selectedId, setSelectedId] = useState<DiagramNodeId>("sphoton");

  const activeSet = FLOW_ACTIVE_NODES[flow];
  const detail = NODE_DETAILS[selectedId];
  const flowMeta = FLOW_MODES.find((f) => f.id === flow) ?? FLOW_MODES[0]!;

  const nodeOpacity = (id: DiagramNodeId) => (activeSet.has(id) ? 1 : 0.28);
  const edgeOpacity = (flows: FlowFilter[]) => (flow === "all" || flows.includes(flow) ? 1 : 0.16);
  const isEdgeHighlighted = (flows: FlowFilter[]) => flow !== "all" && flows.includes(flow);

  return (
    <section className="core-arch-section core-arch-diagram-section" aria-label="Interactive component interaction diagram">
      <div className="core-arch-section-head">
        <div>
          <h2>How Everything Interacts — Live System Map</h2>
          <p>
            Explore how <strong>sphoton</strong>, <strong>sfield</strong>, <strong>smass</strong> (Data Layer), the{" "}
            <strong>AI Model Gateway</strong>, and all <strong>6 enterprise tool categories</strong> collaborate.
            Filter by interaction flow or click any block to inspect it.
          </p>
        </div>
        <div className="arch-flow-pills" role="group" aria-label="Filter diagram interaction flow">
          {FLOW_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={flow === m.id}
              className={"arch-flow-pill" + (flow === m.id ? " is-active" : "")}
              onClick={() => {
                setFlow(m.id);
                if (m.id === "ts_loop") setSelectedId("tool_ml");
              }}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <div className="arch-diagram-caption-bar">
        <span className="arch-caption-dot" aria-hidden="true" />
        <span><strong>Active flow:</strong> {flowMeta.hint}</span>
        <span className="arch-caption-tip"><Eye size={13} aria-hidden="true" /> Click any node or tool below</span>
      </div>

      <div className="arch-svg-frame">
        <svg
          className="arch-svg"
          viewBox="0 0 1160 680"
          role="img"
          aria-label="Interactive architecture diagram showing sphoton, sfield, smass data layer, AI Model Gateway, and six enterprise tool types"
        >
          <defs>
            <marker id="arr-emerald" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
              <path d="M 0 1 L 9 5 L 0 9 z" fill="var(--arch-emerald)" />
            </marker>
            <marker id="arr-cobalt" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
              <path d="M 0 1 L 9 5 L 0 9 z" fill="var(--arch-cobalt)" />
            </marker>
            <marker id="arr-violet" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
              <path d="M 0 1 L 9 5 L 0 9 z" fill="var(--arch-violet)" />
            </marker>
            <marker id="arr-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
              <path d="M 0 1 L 9 5 L 0 9 z" fill="var(--arch-amber)" />
            </marker>
            <marker id="arr-slate" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
              <path d="M 0 1 L 9 5 L 0 9 z" fill="var(--arch-slate)" />
            </marker>
          </defs>

          {/* Subtle architectural dot grid background */}
          <rect x="0" y="0" width="1160" height="680" rx="14" className="arch-canvas-bg" />

          {/* ================================================================= */}
          {/* LAYER 4: SPHOTON EXPERIENCE + FIGMA DESIGN INTAKE                 */}
          {/* ================================================================= */}
          <g
            className={"arch-node tone-emerald" + (selectedId === "figma_import" ? " is-selected" : "")}
            style={{ opacity: nodeOpacity("figma_import") }}
            role="button"
            tabIndex={0}
            aria-label="Inspect Figma MCP and Screenshot Design Intake"
            onClick={() => setSelectedId("figma_import")}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setSelectedId("figma_import"); }}
          >
            <rect x="24" y="24" width="212" height="106" rx="14" className="arch-box" />
            <text x="40" y="48" className="arch-kicker">DESIGN INTAKE</text>
            <text x="40" y="70" className="arch-title">Figma MCP &amp; Vision</text>
            <text x="40" y="89" className="arch-sub">Figma frames, design tokens,</text>
            <text x="40" y="105" className="arch-sub">or Cmd+V UI screenshots</text>
            <rect x="40" y="112" width="0" height="0" />
          </g>

          {/* Arrow: Figma Intake -> sphoton */}
          <g style={{ opacity: edgeOpacity(["design"]) }}>
            <path
              d="M 236 77 L 280 77"
              className={"arch-edge tone-emerald" + (isEdgeHighlighted(["design"]) ? " is-animated" : "")}
              markerEnd="url(#arr-emerald)"
            />
            <text x="258" y="68" textAnchor="middle" className="arch-edge-label">Import</text>
          </g>

          {/* Main sphoton Experience Engine */}
          <g
            className={"arch-node tone-emerald" + (selectedId === "sphoton" ? " is-selected" : "")}
            style={{ opacity: nodeOpacity("sphoton") }}
            role="button"
            tabIndex={0}
            aria-label="Inspect sphoton Experience Layer"
            onClick={() => setSelectedId("sphoton")}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setSelectedId("sphoton"); }}
          >
            <rect x="284" y="24" width="852" height="106" rx="14" className="arch-box" />
            <text x="304" y="48" className="arch-kicker">LAYER 4 · PRESENTATION, STREAMING &amp; EXPERIENCE COMPOSER</text>
            <text x="304" y="70" className="arch-title">sphoton · Declarative A2UI v1.0 Surface Engine</text>
            <text x="1116" y="48" textAnchor="end" className="arch-pill-txt">5-Class Surface Budget</text>

            {/* 4 Sub-chips inside sphoton */}
            <rect x="304" y="82" width="194" height="34" rx="8" className="arch-subchip" />
            <text x="401" y="103" textAnchor="middle" className="arch-chip-txt">Chat &amp; Living Canvas</text>

            <rect x="510" y="82" width="212" height="34" rx="8" className="arch-subchip" />
            <text x="616" y="103" textAnchor="middle" className="arch-chip-txt">Progressive SSE Blueprints</text>

            <rect x="734" y="82" width="202" height="34" rx="8" className="arch-subchip" />
            <text x="835" y="103" textAnchor="middle" className="arch-chip-txt">Always-Live Card Push</text>

            <rect x="948" y="82" width="168" height="34" rx="8" className="arch-subchip" />
            <text x="1032" y="103" textAnchor="middle" className="arch-chip-txt">Embed SDK / Mobile</text>
          </g>

          {/* ================================================================= */}
          {/* ARROWS: LAYER 4 (sphoton) <-> LAYER 3 (sfield)                    */}
          {/* ================================================================= */}
          {/* Downward: User Intent + Signed Actions */}
          <g style={{ opacity: edgeOpacity(["read", "write"]) }}>
            <path
              d="M 435 130 L 435 178"
              className={"arch-edge tone-cobalt" + (isEdgeHighlighted(["read", "write"]) ? " is-animated" : "")}
              markerEnd="url(#arr-cobalt)"
            />
            <rect x="300" y="142" width="270" height="22" rx="11" className="arch-edge-pill" />
            <text x="435" y="157" textAnchor="middle" className="arch-edge-label">
              Intent, @Agent Mention &amp; Signed Actions
            </text>
          </g>

          {/* Upward: Progressive A2UI Streaming & Live Push */}
          <g style={{ opacity: edgeOpacity(["read", "stream", "write", "ts_loop"]) }}>
            <path
              d="M 730 182 L 730 134"
              className={"arch-edge tone-emerald is-dashed" + (isEdgeHighlighted(["stream", "ts_loop"]) ? " is-animated" : "")}
              markerEnd="url(#arr-emerald)"
            />
            <rect x="592" y="142" width="276" height="22" rx="11" className="arch-edge-pill" />
            <text x="730" y="157" textAnchor="middle" className="arch-edge-label">
              SSE: a2ui.surface · a2ui.patch · live_patch
            </text>
          </g>

          {/* Design Binding curve: Figma Intake / sphoton <-> smass Binding Catalog */}
          <g style={{ opacity: edgeOpacity(["design"]) }}>
            <path
              d="M 130 130 L 130 356 L 20 356"
              fill="none"
              opacity="0"
            />
            <path
              d="M 120 130 C 120 265, 62 290, 62 346"
              className={"arch-edge tone-violet is-dashed" + (isEdgeHighlighted(["design"]) ? " is-animated" : "")}
              markerEnd="url(#arr-violet)"
            />
            <rect x="28" y="240" width="132" height="22" rx="11" className="arch-edge-pill" />
            <text x="94" y="255" textAnchor="middle" className="arch-edge-label">Auto-Bind Catalog</text>
          </g>

          {/* ================================================================= */}
          {/* LAYER 3: SFIELD RUNTIME + AI MODEL GATEWAY                        */}
          {/* ================================================================= */}
          <g
            className={"arch-node tone-cobalt" + (selectedId === "sfield" ? " is-selected" : "")}
            style={{ opacity: nodeOpacity("sfield") }}
            role="button"
            tabIndex={0}
            aria-label="Inspect sfield Execution and Governance Layer"
            onClick={() => setSelectedId("sfield")}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setSelectedId("sfield"); }}
          >
            <rect x="174" y="182" width="684" height="114" rx="14" className="arch-box" />
            <text x="194" y="206" className="arch-kicker">LAYER 3 · EXECUTION, MULTI-AGENT ORCHESTRATION &amp; GOVERNANCE</text>
            <text x="194" y="228" className="arch-title">sfield · Governed Agent Runtime &amp; Approval Firewall</text>

            <rect x="194" y="240" width="154" height="42" rx="8" className="arch-subchip" />
            <text x="271" y="258" textAnchor="middle" className="arch-chip-txt">SSO / CIAM &amp; RBAC</text>
            <text x="271" y="273" textAnchor="middle" className="arch-chip-sub">PII Redaction Firewall</text>

            <rect x="358" y="240" width="158" height="42" rx="8" className="arch-subchip" />
            <text x="437" y="258" textAnchor="middle" className="arch-chip-txt">Saved @Agents</text>
            <text x="437" y="273" textAnchor="middle" className="arch-chip-sub">@a → @b · @summary</text>

            <rect x="526" y="240" width="150" height="42" rx="8" className="arch-subchip" />
            <text x="601" y="258" textAnchor="middle" className="arch-chip-txt">Tool Contracts</text>
            <text x="601" y="273" textAnchor="middle" className="arch-chip-sub">Closed Zod Schemas</text>

            <rect x="686" y="240" width="154" height="42" rx="8" className="arch-subchip" />
            <text x="763" y="258" textAnchor="middle" className="arch-chip-txt">HITL &amp; Audit</text>
            <text x="763" y="273" textAnchor="middle" className="arch-chip-sub">Approvals · SHA-256</text>
          </g>

          {/* Horizontal Arrow: sfield <-> AI Model Gateway */}
          <g style={{ opacity: edgeOpacity(["read", "ts_loop"]) }}>
            <path
              d="M 858 238 L 910 238"
              className={"arch-edge tone-slate" + (isEdgeHighlighted(["read", "ts_loop"]) ? " is-animated" : "")}
              markerStart="url(#arr-slate)"
              markerEnd="url(#arr-slate)"
            />
            <text x="884" y="226" textAnchor="middle" className="arch-edge-label">No PII</text>
          </g>

          {/* AI Model Gateway */}
          <g
            className={"arch-node tone-slate" + (selectedId === "llm_gateway" ? " is-selected" : "")}
            style={{ opacity: nodeOpacity("llm_gateway") }}
            role="button"
            tabIndex={0}
            aria-label="Inspect AI Model Gateway"
            onClick={() => setSelectedId("llm_gateway")}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setSelectedId("llm_gateway"); }}
          >
            <rect x="914" y="182" width="222" height="114" rx="14" className="arch-box" />
            <text x="932" y="206" className="arch-kicker">REASONING BOUNDARY</text>
            <text x="932" y="228" className="arch-title">AI Model Gateway</text>
            <text x="932" y="249" className="arch-sub">Copilot ACP / Pluggable LLMs</text>
            <text x="932" y="266" className="arch-sub">• Zero secrets in prompts</text>
            <text x="932" y="282" className="arch-sub">• Never touches DBs directly</text>
          </g>

          {/* ================================================================= */}
          {/* ARROWS: LAYER 3 (sfield) <-> LAYER 2 (smass) & DIRECT WRITE PATH  */}
          {/* ================================================================= */}
          {/* sfield <-> smass (SELECT / Verified Snapshots) */}
          <g style={{ opacity: edgeOpacity(["read", "stream", "ts_loop"]) }}>
            <path
              d="M 435 296 L 435 346"
              className={"arch-edge tone-violet" + (isEdgeHighlighted(["read", "stream", "ts_loop"]) ? " is-animated" : "")}
              markerStart="url(#arr-violet)"
              markerEnd="url(#arr-violet)"
            />
            <rect x="292" y="309" width="286" height="22" rx="11" className="arch-edge-pill" />
            <text x="435" y="324" textAnchor="middle" className="arch-edge-label">
              SELECT · Compiled Virtual Tools &amp; 1× Snapshots
            </text>
          </g>

          {/* Direct Governed Write Path: sfield HITL -> Action Webhooks / Write Tools */}
          <g style={{ opacity: edgeOpacity(["write"]) }}>
            <path
              d="M 800 296 L 800 322 L 1047 322 L 1047 506"
              className={"arch-edge tone-amber is-dashed" + (isEdgeHighlighted(["write"]) ? " is-animated" : "")}
              markerEnd="url(#arr-amber)"
            />
            <rect x="874" y="311" width="228" height="22" rx="11" className="arch-edge-pill is-write" />
            <text x="988" y="326" textAnchor="middle" className="arch-edge-label">
              UPDATE · Approved Write Token
            </text>
          </g>

          {/* ================================================================= */}
          {/* LAYER 2: SMASS SEMANTIC DATA LAYER (VDM)                          */}
          {/* ================================================================= */}
          <g
            className={"arch-node tone-violet" + (selectedId === "smass" ? " is-selected" : "")}
            style={{ opacity: nodeOpacity("smass") }}
            role="button"
            tabIndex={0}
            aria-label="Inspect smass Semantic Data Layer"
            onClick={() => setSelectedId("smass")}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setSelectedId("smass"); }}
          >
            <rect x="24" y="350" width="972" height="114" rx="14" className="arch-box" />
            <text x="44" y="374" className="arch-kicker">LAYER 2 · SEMANTIC DATA LAYER &amp; VIRTUAL DATA FABRIC</text>
            <text x="44" y="396" className="arch-title">smass · Virtual Data Models (VDM), Projection &amp; Lineage</text>
            <text x="976" y="374" textAnchor="end" className="arch-pill-txt">0 Drift · 1× Fetch / Turn</text>

            <rect x="44" y="408" width="220" height="42" rx="8" className="arch-subchip" />
            <text x="154" y="426" textAnchor="middle" className="arch-chip-txt">Virtual Data Models</text>
            <text x="154" y="441" textAnchor="middle" className="arch-chip-sub">Schema-Joined Entities</text>

            <rect x="276" y="408" width="224" height="42" rx="8" className="arch-subchip" />
            <text x="388" y="426" textAnchor="middle" className="arch-chip-txt">Flatten &amp; 1:N Unnest</text>
            <text x="388" y="441" textAnchor="middle" className="arch-chip-sub">Aggregates &amp; KPI Formulas</text>

            <rect x="512" y="408" width="224" height="42" rx="8" className="arch-subchip" />
            <text x="624" y="426" textAnchor="middle" className="arch-chip-txt">Pushdown &amp; 1× Cache</text>
            <text x="624" y="441" textAnchor="middle" className="arch-chip-sub">Skips Unused Backends</text>

            <rect x="748" y="408" width="228" height="42" rx="8" className="arch-subchip" />
            <text x="862" y="426" textAnchor="middle" className="arch-chip-txt">UX → Model → Tools</text>
            <text x="862" y="441" textAnchor="middle" className="arch-chip-sub">SELECT vs UPDATE Lineage</text>
          </g>

          {/* ================================================================= */}
          {/* FAN-OUT ARROWS: SMASS DATA LAYER -> 6 ENTERPRISE TOOL TYPES       */}
          {/* ================================================================= */}
          <g style={{ opacity: edgeOpacity(["read", "stream", "design", "ts_loop"]) }}>
            <path d="M 114 464 L 114 506" className={"arch-edge tone-amber" + (isEdgeHighlighted(["read"]) ? " is-animated" : "")} markerEnd="url(#arr-amber)" />
            <path d="M 300 464 L 300 506" className={"arch-edge tone-amber" + (isEdgeHighlighted(["read"]) ? " is-animated" : "")} markerEnd="url(#arr-amber)" />
            <path d="M 486 464 L 486 506" className={"arch-edge tone-amber" + (isEdgeHighlighted(["read"]) ? " is-animated" : "")} markerEnd="url(#arr-amber)" />
            <path d="M 672 464 L 672 506" className={"arch-edge tone-amber" + (isEdgeHighlighted(["read", "design"]) ? " is-animated" : "")} markerEnd="url(#arr-amber)" />
            <path d="M 858 464 L 858 506" className={"arch-edge tone-amber" + (isEdgeHighlighted(["read", "stream", "ts_loop"]) ? " is-animated" : "")} markerStart="url(#arr-amber)" markerEnd="url(#arr-amber)" />
            <rect x="322" y="473" width="328" height="22" rx="11" className="arch-edge-pill" />
            <text x="486" y="488" textAnchor="middle" className="arch-edge-label">
              Projection-Pushed Read Fan-Out · Retries &amp; Guards
            </text>
          </g>

          {/* ================================================================= */}
          {/* LAYER 1: 6 ENTERPRISE TOOL & CONNECTOR TYPES                      */}
          {/* ================================================================= */}
          {TOOL_CARDS.map((tool) => {
            const isSelected = selectedId === tool.id;
            return (
              <g
                key={tool.id}
                className={"arch-node tone-amber" + (isSelected ? " is-selected" : "")}
                style={{ opacity: nodeOpacity(tool.id) }}
                role="button"
                tabIndex={0}
                aria-label={`Inspect ${tool.title} tool type`}
                onClick={() => setSelectedId(tool.id)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setSelectedId(tool.id); }}
              >
                <rect x={tool.x} y="510" width="180" height="96" rx="12" className="arch-box" />
                <rect
                  x={tool.x + 12}
                  y="522"
                  width="94"
                  height="18"
                  rx="9"
                  className={`arch-tool-badge is-${tool.badgeTone}`}
                />
                <text x={tool.x + 59} y="534" textAnchor="middle" className={`arch-tool-badge-txt is-${tool.badgeTone}`}>
                  {tool.badge}
                </text>
                <text x={tool.x + 12} y="560" className="arch-tool-title">{tool.title}</text>
                <text x={tool.x + 12} y="579" className="arch-tool-sub">{tool.subtitle}</text>
                <text x={tool.x + 12} y="596" className="arch-tool-click">Click to inspect →</text>
              </g>
            );
          })}

          {/* Bottom Security & Vault Foundation Bar */}
          <g className="arch-foundation-bar">
            <rect x="24" y="620" width="1112" height="38" rx="10" className="arch-vault-strip" />
            <text x="580" y="643" textAnchor="middle" className="arch-vault-txt">
              FOUNDATION · AES-256-GCM Secret Vault · Zero Plaintext Credentials in Prompts · SQL Read-Only Guard · Rate Limits, Retries &amp; Circuit Breakers · Multi-Tenant Revision History
            </text>
          </g>
        </svg>
      </div>

      {/* Interactive Inspector Callout for Selected Diagram Component */}
      <div className={`arch-diagram-callout tone-${detail.tone}`} aria-live="polite">
        <div className="arch-callout-main">
          <div className="arch-callout-head">
            <span className="arch-callout-cat">
              <Sparkles size={12} aria-hidden="true" /> {detail.category}
            </span>
            <h3>{detail.title}</h3>
          </div>
          <p className="arch-callout-desc">
            <FormattedInline
              text={level === "general" ? detail.general : level === "architect" ? detail.architect : detail.developer}
            />
          </p>
          <div className="arch-callout-protocols">
            {detail.protocols.map((p) => (
              <code key={p}>{p}</code>
            ))}
          </div>
        </div>
        <div className="arch-callout-side">
          <div className="arch-callout-guard">
            <ShieldCheck size={15} aria-hidden="true" />
            <div>
              <strong>Platform Guarantee</strong>
              <span><FormattedInline text={detail.guarantee} /></span>
            </div>
          </div>
          <a href={detail.href} className="core-arch-studio-link">
            {detail.hrefLabel} <ArrowRight size={14} aria-hidden="true" />
          </a>
        </div>
      </div>
    </section>
  );
}
