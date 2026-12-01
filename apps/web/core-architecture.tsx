import { useState } from "react";
import {
  ArrowRight,
  AtSign,
  Blocks,
  Briefcase,
  CheckCircle2,
  Code2,
  Cpu,
  Database,
  FileText,
  GitMerge,
  Layers,
  Lock,
  PanelsTopLeft,
  Plug,
  Radio,
  ShieldCheck,
  Sparkles,
  TerminalSquare,
  Users,
  Zap,
} from "lucide-react";
import { adminPaths } from "../../packages/contracts/admin-paths";
import { CoreArchitectureDiagram } from "./core-architecture-diagram";
import "./core-architecture.css";

type AudienceLevel = "general" | "architect" | "developer";
type LayerId = "sphoton" | "sfield" | "smass" | "tools";
type WireTab = "a2ui_surface" | "a2ui_patch" | "live_push" | "smass_vdm" | "sfield_tool";

interface CoreLayer {
  id: LayerId;
  badge: string;
  name: string;
  role: string;
  color: "emerald" | "cobalt" | "violet" | "amber";
  executiveHeadline: string;
  executiveSummary: string;
  businessOutcomes: string[];
  architectSummary: string;
  responsibilities: string[];
  inputs: string;
  outputs: string;
  boundaryGuarantee: string;
  packagePath: string;
  studioHref: string;
  studioLabel: string;
}

const CORE_LAYERS: CoreLayer[] = [
  {
    id: "sphoton",
    badge: "Layer 4 · Presentation & Streaming",
    name: "sphoton",
    role: "Declarative Experience Composer & Progressive A2UI v1.0 Surface Engine",
    color: "emerald",
    executiveHeadline: "Turns raw data into live, interactive experiences — never static walls of text.",
    executiveSummary:
      "sphoton decides what belongs on screen, streams interactive cards and charts smoothly as tools finish, and keeps open cards automatically synchronized when backend data changes.",
    businessOutcomes: [
      "Sub-second perceived latency: fast tools paint real widgets immediately while slower tools show animated Blueprint slots.",
      "Always-live cards: open widgets update in-place over SSE when approvals sign, orders settle, or metrics move.",
      "Build once, render everywhere: the exact same declarative surface runs in Chat, Living Canvas, Mobile, and Partner Embed SDK.",
    ],
    architectSummary:
      "A pure, domain-agnostic UI arbitration and rendering layer speaking standard A2UI v1.0 (`createSurface`, `updateComponents`, `updateDataModel`). Enforces a 5-class surface budget so interfaces stay calm and focused.",
    responsibilities: [
      "5-class surface arbitration (Main > Tasks > Recommendations > Follow-ups > Disclosures) per channel budget",
      "Server-side progressive A2UI streaming (`a2ui.surface` + `a2ui.patch`) with in-place `PznBlueprintSlot` morphing",
      "Post-turn always-live data push (`a2ui.live_patch` over SSE) without page refresh or component teardown",
      "Declarative interactive primitives: playable multi-series `animated_timeseries`, charts, tables, sliders, timelines, and signed action forms",
    ],
    inputs: "Verified tool & smass snapshots, channel budget rules, and declarative layout bindings",
    outputs: "Validated A2UI v1.0 surface envelopes, incremental SSE patches, and signed user action intents",
    boundaryGuarantee: "packages/sphoton has zero domain logic and zero server/database imports (enforced by automated architecture boundary tests).",
    packagePath: "packages/sphoton + apps/web/surface.tsx",
    studioHref: adminPaths.builder,
    studioLabel: "Open sphoton UI Studio",
  },
  {
    id: "sfield",
    badge: "Layer 3 · Execution & Governance",
    name: "sfield",
    role: "Governed Agent Runtime, Closed-Schema Tools & Approval Engine",
    color: "cobalt",
    executiveHeadline: "Makes AI safe for regulated enterprises — every read is verified, every write is governed.",
    executiveSummary:
      "sfield sits between AI models and enterprise systems. Models never touch raw credentials, never invent unverified figures, and cannot mutate records without explicit policy checks or human approval.",
    businessOutcomes: [
      "Zero unverified mutations: every agent runs as Read-Only, Governed Write, or Dual-Control (two-person approval).",
      "Full audit trail: every tool invocation, handoff, and approval decision is recorded with cryptographic digests.",
      "Safe multi-agent teamwork: specialists chain cleanly (`@agent-a → @agent-b`) while enforcing RBAC at every hop.",
    ],
    architectSummary:
      "Closed-schema agentic execution runtime managing tool manifests, principal-scoped sessions, PII redaction, Saved `@Agents`, multi-agent delegation allowlists, and durable Human-in-the-Loop (HITL) approval workflows.",
    responsibilities: [
      "Strict Zod / JSON Schema contract validation on every tool input and output",
      "RBAC audience scoping (Customer / Advisor / Operator) + Dual-Plane Identity (Workforce SSO + Customer CIAM)",
      "Saved `@Agents` execution, cycle-guarded `@agent-a → @agent-b` handoffs, and cross-domain `@session-summary` recaps",
      "Read-only write blocking, SLA-tracked HITL approvals, HMAC-signed outbound webhooks, and PII firewall",
    ],
    inputs: "User prompts, `@agent` mentions, signed UI form submissions, and scoped principal identity",
    outputs: "Verified tool outputs, multi-agent handoff traces, approval tickets, and immutable audit logs",
    boundaryGuarantee: "vendor/sfield has zero UI code — pure runtime, contracts, storage adapters, and telemetry.",
    packagePath: "vendor/sfield + apps/server/custom-agents.ts",
    studioHref: adminPaths.agents,
    studioLabel: "Open Saved @Agents Studio",
  },
  {
    id: "smass",
    badge: "Layer 2 · Semantic Data Fabric",
    name: "smass",
    role: "Virtual Data Model (VDM) & Semantic Projection Engine",
    color: "violet",
    executiveHeadline: "Unifies fragmented APIs, databases, and warehouses into one clean, reusable data layer.",
    executiveSummary:
      "Instead of wiring UI cards directly to fragile backend APIs, smass defines governed Virtual Data Models that join, flatten, and compute business metrics once — then serve every agent and UI surface cleanly.",
    businessOutcomes: [
      "1× fetch per turn: eliminates redundant backend calls with turn-scoped snapshot caching and projection pushdown.",
      "Zero manual glue code: flatten nested JSON, normalize 1:N arrays, and define computed KPIs declaratively.",
      "Instant drift protection: detects upstream schema changes before they break customer-facing screens.",
    ],
    architectSummary:
      "Pure semantic modeling runtime that introspects tool JSON Schemas, compiles Virtual Data Models into live `sfield` read tools, and tracks end-to-end UX → Data Model → Tool lineage (separating SELECT vs UPDATE).",
    responsibilities: [
      "Virtual Data Models combining mapped fields, array/multi-column aggregates, and derived expressions (`IF`, `COALESCE`, math)",
      "Hierarchical JSON flattening (`items[-1].value`) and relational 1:N unnesting",
      "Projection pushdown (skips unused upstream tools when only a subset of fields is requested) + 1× turn snapshot cache",
      "Draft/Published lifecycle, PII field redaction, ER diagram generation, and live contract drift detection",
    ],
    inputs: "Registered tool JSON Schemas, connector responses, and field projection requests",
    outputs: "Validated typed snapshots, compiled `sfield` virtual read tools, lineage graphs, and drift reports",
    boundaryGuarantee: "packages/smass has zero UI, sphoton, contract, or server imports — reusable in any host.",
    packagePath: "packages/smass + apps/server/sphoton-catalog.ts",
    studioHref: adminPaths.dataModels,
    studioLabel: "Open smass Data Models",
  },
  {
    id: "tools",
    badge: "Layer 1 · Enterprise Integration",
    name: "Tools & Connectors",
    role: "Unified Onboarding Hub, Secret Vault, MCP & Declarative Workflows",
    color: "amber",
    executiveHeadline: "Connect any enterprise system in minutes — with zero hardcoded credentials.",
    executiveSummary:
      "Onboard REST APIs (OpenAPI/cURL), databases (PostgreSQL, Snowflake, DynamoDB), CRM/CDP/CMS systems, and MCP servers through one governed hub with encrypted secrets and built-in resiliency.",
    businessOutcomes: [
      "Rapid time-to-value: 9 pre-built connector templates + natural-language onboarding via System Config Chat.",
      "Defense-in-depth: AES-256-GCM encrypted Secret Vault, SQL read-only guardrails, rate limits, and circuit breakers.",
      "Pluggable verticals: swap or add new industries (Finance, IT Ops, Sales, Healthcare) without touching core code.",
    ],
    architectSummary:
      "Standardized capability boundary abstracting heterogeneous enterprise backends behind versioned tool contracts (`tool.id@1.0.0`) with resiliency policies, vault injection, and MCP/A2A interoperability.",
    responsibilities: [
      "Unified Tool Onboarding Hub: REST/OpenAPI/cURL, PostgreSQL, DynamoDB, Snowflake, CRM 360, CDP, CMS, and MCP",
      "AES-256-GCM Secret Vault with zero plaintext credential leakage to LLM prompts or browser clients",
      "SQL injection & write-statement guardrails on read-only database connectors + retries, timeouts & circuit breakers",
      "Declarative multi-step workflows and zero-code Vertical Packs that auto-provision policies, workflows & `@Agents`",
    ],
    inputs: "Versioned `sfield` tool calls, vault secret references, and principal-scoped query parameters",
    outputs: "Structured, schema-verified live enterprise data and governed write confirmations",
    boundaryGuarantee: "External systems are strictly isolated behind versioned tool adapters — no domain adapter leaks into the core platform.",
    packagePath: "apps/server/tool-onboarding.ts + apps/server/secret-vault.ts",
    studioHref: adminPaths.onboarding,
    studioLabel: "Open Tool Onboarding Hub",
  },
];

interface LifecycleStep {
  step: number;
  title: string;
  layer: LayerId;
  layerName: string;
  summary: string;
  executiveNote: string;
  technicalDetail: string;
  artifact: string;
}

const LIFECYCLE_STEPS: LifecycleStep[] = [
  {
    step: 1,
    title: "Identity, Intent & @Agent Routing",
    layer: "sfield",
    layerName: "sfield",
    summary: "Verifies who is asking (SSO/CIAM + RBAC), resolves the intent or explicit `@agent`, and enforces workspace & audience scope.",
    executiveNote: "Customers only see customer-approved specialists; internal SQL or ops tools are strictly unreachable.",
    technicalDetail: "Evaluates Dual-Plane Identity + `audiences` + `domainId`. Redacts PII before any external model call.",
    artifact: "Principal Scope · Route Decision · Scoped Tool Allowlist",
  },
  {
    step: 2,
    title: "Progressive Blueprint Frame",
    layer: "sphoton",
    layerName: "sphoton",
    summary: "Immediately opens an A2UI v1.0 surface over SSE (`a2ui.surface`) with pre-sized animated Blueprint slots for planned tools.",
    executiveNote: "Users see structured, zero-jump visual feedback in milliseconds instead of staring at a blank spinner.",
    technicalDetail: "Emits `createSurface` containing `PznBlueprintSlot` placeholders bound to exact slot IDs (`slot_1`, `slot_2`).",
    artifact: "SSE event: a2ui.surface · PznBlueprintSlot[]",
  },
  {
    step: 3,
    title: "Semantic Data Plan & 1× Fetch",
    layer: "smass",
    layerName: "smass",
    summary: "Computes the exact fields required (projection pushdown), executes each needed tool once, and caches the verified snapshot.",
    executiveNote: "Eliminates duplicate API calls and guarantees every card on screen agrees on the exact same numbers.",
    technicalDetail: "Skips unused upstream connectors, flattens/normalizes JSON, evaluates derived expressions, and checks schema drift.",
    artifact: "1× Turn Snapshot · Lineage Map · 0 Drift",
  },
  {
    step: 4,
    title: "Scoped Execution, @Handoffs & Guardrails",
    layer: "tools",
    layerName: "Tools & sfield",
    summary: "Calls onboarded connectors with Vault-injected secrets, delegates permitted `@agent-a → @agent-b` handoffs, and gates any writes.",
    executiveNote: "Read-only agents block changes automatically; governed changes pause cleanly for human approval with SLA tracking.",
    technicalDetail: "Enforces SQL read-only guard, circuit breakers, cycle-safe `delegateHandles` allowlist, and SHA-256 audit logging.",
    artifact: "Verified Facts · Handoff Trace · Audit Digest",
  },
  {
    step: 5,
    title: "Incremental A2UI Widget Morphing",
    layer: "sphoton",
    layerName: "sphoton",
    summary: "As each fast tool completes, streams `a2ui.patch` (`updateComponents`) over SSE to morph its Blueprint slot into a live widget.",
    executiveNote: "Fast metrics, interactive charts, and tables paint progressively at 60fps while slower analysis finishes cleanly below.",
    technicalDetail: "`@a2ui/web_core` `MessageProcessor` patches the live `SurfaceModel` in-place without calling `deleteSurface`.",
    artifact: "SSE event: a2ui.patch · updateComponents + updateDataModel",
  },
  {
    step: 6,
    title: "Always-Live Sync & Session Summary",
    layer: "sphoton",
    layerName: "sphoton + sfield",
    summary: "Keeps open cards synchronized via post-turn SSE pushes (`a2ui.live_patch`) and lets `@session-summary` recap all decisions & takeaways.",
    executiveNote: "The conversation becomes a living operational workspace — and leadership gets a 1-click executive recap anytime.",
    technicalDetail: "`LiveSurfacePushBus` recomputes affected surfaces on mutations and pushes `updateComponents` + `/liveSync` over SSE.",
    artifact: "SSE event: a2ui.live_patch · @session-summary Recap",
  },
];

const CROSS_INDUSTRY_EXAMPLES = [
  {
    industry: "Wealth & Financial Advisory",
    accent: "emerald",
    tools: "Portfolio API · Holdings Ledger · Savings Goal Store",
    smass: "Unified Household & Portfolio VDM (computed allocation %, goal gap)",
    sfield: "@wealth-coach → @recommendations handoff + approval-gated contribution edits",
    sphoton: "Playable Actual vs. Target growth chart + live goal card that syncs on deposit",
  },
  {
    industry: "IT Operations & SRE",
    accent: "violet",
    tools: "Observability Telemetry · Incident Queue · Rollback Webhook",
    smass: "Service Health VDM (p95 latency, error rate, SLO burn-rate rollups)",
    sfield: "@ops-triage specialist + Dual-Control production rollback approval gate",
    sphoton: "Playable Edge p95 Latency vs. 200ms SLO chart + live incident card on resolution",
  },
  {
    industry: "Recommendation Platform (Design Time)",
    accent: "cobalt",
    tools: "Rules API · Context & Subcontext Store · Content Catalog · Treatment Map & Simulator",
    smass: "Authoring VDM unifying Contexts, Subcontexts, Content items, Rules & Treatment Map (context/content ↔ rule mappings)",
    sfield: "Governed creation of rules, contexts, contents & subcontext/content-to-rule mappings + live test execution & HITL publish",
    sphoton: "Interactive Treatment Map builder (list of context/content ↔ rule mappings), rule authoring forms & live test simulator",
  },
  {
    industry: "Any New Vertical (Zero-Code)",
    accent: "amber",
    tools: "Onboarded REST/SQL/MCP connectors + Vault credentials",
    smass: "Auto-introspected Virtual Data Model from connector JSON Schema",
    sfield: "Auto-provisioned vertical `@Agent` + policy RAG + declarative HITL workflow",
    sphoton: "Progressive A2UI cards, Embed SDK drop-in portal & `@session-summary` recap",
  },
] as const;

const WIRE_SAMPLES: Record<WireTab, { label: string; caption: string; code: string }> = {
  a2ui_surface: {
    label: "1. a2ui.surface (SSE)",
    caption: "Sent immediately when a multi-tool turn plans work — paints fast results & reserves animated Blueprint slots on a stable surfaceId.",
    code: `{
  "event": "a2ui.surface",
  "payload": {
    "surfaceId": "exp_9f41c8a2...",
    "sourceTool": "portfolio.snapshot.read@1.0.0",
    "pendingSlots": 1,
    "message": {
      "version": "1.0",
      "createSurface": {
        "surfaceId": "exp_9f41c8a2...",
        "dataModel": { "intro": "Streaming verified data..." },
        "components": [
          { "id": "root", "component": "PznExperience", "children": ["block_1", "block_2"] },
          { "id": "block_1", "component": "PznDynamicCanvas", "title": "Live Metrics", "nodes": [...] },
          { "id": "block_2", "component": "PznBlueprintSlot", "slotId": "slot_goal", "toolRef": "goal.progress.read@1.0.0", "kind": "chart" }
        ]
      }
    }
  }
}`,
  },
  a2ui_patch: {
    label: "2. a2ui.patch (SSE)",
    caption: "Sent the instant a slower tool completes — morphs PznBlueprintSlot in-place via A2UI v1.0 updateComponents with zero surface teardown.",
    code: `{
  "event": "a2ui.patch",
  "payload": {
    "surfaceId": "exp_9f41c8a2...",
    "patchIndex": 2,
    "sourceTool": "goal.progress.read@1.0.0",
    "pendingSlots": 0,
    "messages": [
      {
        "version": "1.0",
        "updateComponents": {
          "surfaceId": "exp_9f41c8a2...",
          "components": [
            { "id": "block_2", "component": "PznGoalProgress", "goal": { "targetCents": 5000000, "..." : "..." } }
          ]
        }
      },
      {
        "version": "1.0",
        "updateDataModel": {
          "surfaceId": "exp_9f41c8a2...",
          "path": "/intro",
          "value": "All verified tools loaded."
        }
      }
    ]
  }
}`,
  },
  live_push: {
    label: "3. a2ui.live_patch (Post-Turn)",
    caption: "Pushed over /api/conversations/:id/live-surfaces whenever backend state mutates — keeps open cards alive without refreshing.",
    code: `{
  "event": "a2ui.live_patch",
  "payload": {
    "turnId": "turn_77b1...",
    "surfaceId": "exp_9f41c8a2...",
    "revision": 1,
    "reason": "Goal updated ($31,500 / $50,000)",
    "sourceTool": "goal.progress.read@1.0.0",
    "messages": [
      { "version": "1.0", "updateComponents": { "surfaceId": "exp_9f41c8a2...", "components": [...] } },
      { "version": "1.0", "updateDataModel": { "surfaceId": "exp_9f41c8a2...", "path": "/liveSync", "value": { "revision": 1 } } }
    ]
  }
}`,
  },
  smass_vdm: {
    label: "4. smass Virtual Data Model",
    caption: "Declaratively maps, flattens, aggregates, and computes governed business metrics from registered tool schemas with projection pushdown.",
    code: `{
  "id": "domain.account_health_v1",
  "principalKey": "principalId",
  "fields": [
    { "kind": "mapped", "key": "targetCents", "toolRef": "goal.progress.read@1.0.0", "outputPath": "targetCents" },
    { "kind": "aggregate", "key": "latestSavedCents", "op": "last", "sourceField": "history", "itemField": "savedCents" },
    { "kind": "computed", "key": "remainingGapCents", "expression": "max(0, targetCents - latestSavedCents)" }
  ],
  "runtimeGuarantees": {
    "projectionPushdown": true,
    "turnSnapshotCache": "1x per tool per turn",
    "driftCheck": "schema-hash verified"
  }
}`,
  },
  sfield_tool: {
    label: "5. sfield @Agent & Governance",
    caption: "Least-privilege specialist profile binding scoped tools, connectors, RBAC audiences, governance mode, and permitted @handoffs.",
    code: `{
  "handle": "wealth-coach",
  "governanceMode": "governed_write",
  "audiences": ["customer", "advisor", "operator"],
  "toolRefs": [
    "portfolio.snapshot.read@1.0.0",
    "holdings.sectors.read@1.0.0",
    "goal.progress.read@1.0.0",
    "goal.contribution.update@1.0.0"
  ],
  "delegateHandles": ["recommendations", "portfolio-analyst", "retirement-guide"],
  "enforcement": {
    "closedSchemaValidation": true,
    "vaultSecretInjection": "AES-256-GCM",
    "auditLedger": "SHA-256 signed"
  }
}`,
  },
};

function FormattedText({ text }: { text: string }) {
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

export function CoreArchitecture() {
  const [level, setLevel] = useState<AudienceLevel>("general");
  const [activeLayerId, setActiveLayerId] = useState<LayerId>("sphoton");
  const [activeStep, setActiveStep] = useState<number>(1);
  const [wireTab, setWireTab] = useState<WireTab>("a2ui_surface");

  const activeLayer = CORE_LAYERS.find((l) => l.id === activeLayerId) ?? CORE_LAYERS[0]!;
  const currentStep = LIFECYCLE_STEPS.find((s) => s.step === activeStep) ?? LIFECYCLE_STEPS[0]!;

  return (
    <main className="core-arch-page">
      {/* Hero & Audience Depth Switcher */}
      <header className="core-arch-hero">
        <div className="core-arch-hero-copy">
          <span className="core-arch-kicker">
            <Layers size={13} aria-hidden="true" /> Domain-Agnostic Core Platform
          </span>
          <h1>Core Platform Architecture</h1>
          <p className="core-arch-lead">
            How <strong>Tools &amp; Connectors</strong>, <strong>smass</strong>, <strong>sfield</strong>, and{" "}
            <strong>sphoton</strong> work together as four cleanly separated layers to deliver verified, governed,
            always-live AI experiences across any industry.
          </p>
        </div>

        <div className="core-arch-level-bar" role="tablist" aria-label="Architecture view level">
          <button
            type="button"
            role="tab"
            aria-selected={level === "general"}
            className={"core-arch-level-btn" + (level === "general" ? " is-active" : "")}
            onClick={() => setLevel("general")}
          >
            <Briefcase size={15} aria-hidden="true" />
            <div>
              <strong>General</strong>
              <span>How it works, value &amp; governance</span>
            </div>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={level === "architect"}
            className={"core-arch-level-btn" + (level === "architect" ? " is-active" : "")}
            onClick={() => setLevel("architect")}
          >
            <GitMerge size={15} aria-hidden="true" />
            <div>
              <strong>Architect</strong>
              <span>4-layer blueprint, boundaries &amp; flow</span>
            </div>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={level === "developer"}
            className={"core-arch-level-btn" + (level === "developer" ? " is-active" : "")}
            onClick={() => setLevel("developer")}
          >
            <Code2 size={15} aria-hidden="true" />
            <div>
              <strong>Developer</strong>
              <span>Package isolation, A2UI wire &amp; contracts</span>
            </div>
          </button>
        </div>
      </header>

      {/* Interactive End-to-End Component & Tool Interaction Diagram */}
      <CoreArchitectureDiagram level={level} />

      {/* Interactive 4-Layer Visual Stack Diagram (always visible as the shared mental model) */}
      <section className="core-arch-stack-section" aria-label="Core four-layer architecture stack">
        <div className="core-arch-section-head">
          <div>
            <h2>The 4-Layer Core Stack</h2>
            <p>Click any layer below to inspect what it owns, what it guarantees, and how it connects to the rest of the platform.</p>
          </div>
          <div className="core-arch-channel-pills" aria-label="Supported delivery channels">
            <span>Chat</span>
            <span>Living Canvas</span>
            <span>Embed SDK</span>
            <span>Mobile / API</span>
          </div>
        </div>

        <div className="core-arch-blueprint-grid">
          <div className="core-arch-layer-stack" role="list">
            {CORE_LAYERS.map((layer, index) => {
              const selected = layer.id === activeLayerId;
              return (
                <div key={layer.id} className="core-arch-layer-wrap" role="listitem">
                  <button
                    type="button"
                    className={`core-arch-layer-bar tone-${layer.color}${selected ? " is-selected" : ""}`}
                    aria-pressed={selected}
                    onClick={() => setActiveLayerId(layer.id)}
                  >
                    <div className="core-arch-layer-left">
                      <span className="core-arch-layer-badge">{layer.badge}</span>
                      <div className="core-arch-layer-title-row">
                        <strong>{layer.name}</strong>
                        <span>{layer.role}</span>
                      </div>
                    </div>
                    <span className="core-arch-layer-cta">
                      {selected ? "Inspecting" : "Inspect"} <ArrowRight size={13} aria-hidden="true" />
                    </span>
                  </button>
                  {index < CORE_LAYERS.length - 1 && (
                    <div className="core-arch-connector-row" aria-hidden="true">
                      <span className="core-arch-connector-line" />
                      <span className="core-arch-connector-label">
                        {index === 0 && "A2UI v1.0 surfaces · SSE patches · signed UI actions"}
                        {index === 1 && "1× verified snapshots · compiled read tools · drift checks"}
                        {index === 2 && "Closed-schema tool calls · Vault secrets · guardrails"}
                      </span>
                      <span className="core-arch-connector-line" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Right-hand Live Layer Inspector Panel */}
          <aside className={`core-arch-inspector tone-${activeLayer.color}`} aria-label={`${activeLayer.name} layer details`}>
            <div className="core-arch-inspector-head">
              <span className="core-arch-layer-badge">{activeLayer.badge}</span>
              <h3>{activeLayer.name}</h3>
              <p className="core-arch-inspector-role">{activeLayer.role}</p>
            </div>

            {level === "general" ? (
              <>
                <p className="core-arch-inspector-headline">{activeLayer.executiveHeadline}</p>
                <p className="core-arch-inspector-body">{activeLayer.executiveSummary}</p>
                <ul className="core-arch-check-list">
                  {activeLayer.businessOutcomes.map((item) => (
                    <li key={item}>
                      <CheckCircle2 size={15} aria-hidden="true" />
                      <span><FormattedText text={item} /></span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <>
                <p className="core-arch-inspector-body"><FormattedText text={activeLayer.architectSummary} /></p>
                <ul className="core-arch-check-list">
                  {activeLayer.responsibilities.map((item) => (
                    <li key={item}>
                      <CheckCircle2 size={15} aria-hidden="true" />
                      <span><FormattedText text={item} /></span>
                    </li>
                  ))}
                </ul>
                <dl className="core-arch-io-grid">
                  <div>
                    <dt>Inputs</dt>
                    <dd><FormattedText text={activeLayer.inputs} /></dd>
                  </div>
                  <div>
                    <dt>Outputs</dt>
                    <dd><FormattedText text={activeLayer.outputs} /></dd>
                  </div>
                </dl>
                <div className="core-arch-boundary-box">
                  <ShieldCheck size={15} aria-hidden="true" />
                  <div>
                    <strong>Strict Isolation Boundary</strong>
                    <span>{activeLayer.boundaryGuarantee}</span>
                    {level === "developer" && <code>{activeLayer.packagePath}</code>}
                  </div>
                </div>
              </>
            )}

            <div className="core-arch-inspector-foot">
              <a href={activeLayer.studioHref} className="core-arch-studio-link">
                {activeLayer.studioLabel} <ArrowRight size={14} aria-hidden="true" />
              </a>
            </div>
          </aside>
        </div>
      </section>

      {/* =====================================================================
       * LEVEL 1 — GENERAL VIEW
       * =================================================================== */}
      {level === "general" && (
        <>
          <section className="core-arch-section" aria-label="Platform pillars and executive outcomes">
            <div className="core-arch-section-head">
              <div>
                <h2>Why These Four Layers Matter Together</h2>
                <p>Each layer solves a hard enterprise AI problem on its own — together they turn raw models into a trustworthy product platform.</p>
              </div>
            </div>
            <div className="core-arch-kpi-grid">
              <article className="core-arch-kpi-card">
                <span className="core-arch-kpi-icon tone-emerald"><Zap size={17} aria-hidden="true" /></span>
                <strong>Instant, Living UX</strong>
                <p>
                  <strong>sphoton</strong> streams real interactive widgets the moment fast tools finish and keeps open
                  cards live as underlying data changes — no waiting for slow monolithic responses.
                </p>
              </article>
              <article className="core-arch-kpi-card">
                <span className="core-arch-kpi-icon tone-cobalt"><Lock size={17} aria-hidden="true" /></span>
                <strong>Enterprise Safety by Default</strong>
                <p>
                  <strong>sfield</strong> enforces least-privilege access, blocks unauthorized edits, routes sensitive
                  changes through human approvals, and logs every action cryptographically.
                </p>
              </article>
              <article className="core-arch-kpi-card">
                <span className="core-arch-kpi-icon tone-violet"><Database size={17} aria-hidden="true" /></span>
                <strong>One Data Layer, Zero Drift</strong>
                <p>
                  <strong>smass</strong> unifies APIs, SQL databases, and warehouses into governed virtual models —
                  fetching data once per turn and preventing broken UIs when backend schemas evolve.
                </p>
              </article>
              <article className="core-arch-kpi-card">
                <span className="core-arch-kpi-icon tone-amber"><Plug size={17} aria-hidden="true" /></span>
                <strong>Plug-and-Play Across Verticals</strong>
                <p>
                  <strong>Tools &amp; Connectors</strong> onboard new systems in minutes with encrypted Vault secrets,
                  allowing the exact same platform core to power any business unit or product line.
                </p>
              </article>
            </div>
          </section>

          <section className="core-arch-section" aria-label="Cross-industry proof">
            <div className="core-arch-section-head">
              <div>
                <h2>One Domain-Agnostic Core, Any Industry</h2>
                <p>Nothing in <code>sfield</code>, <code>smass</code>, or <code>sphoton</code> is hardcoded to one business line. Swap tools &amp; models to launch new verticals cleanly.</p>
              </div>
            </div>
            <div className="core-arch-vertical-grid">
              {CROSS_INDUSTRY_EXAMPLES.map((ex) => (
                <article key={ex.industry} className={`core-arch-vertical-card tone-${ex.accent}`}>
                  <h3>{ex.industry}</h3>
                  <dl>
                    <div>
                      <dt>Tools</dt>
                      <dd><FormattedText text={ex.tools} /></dd>
                    </div>
                    <div>
                      <dt>smass</dt>
                      <dd><FormattedText text={ex.smass} /></dd>
                    </div>
                    <div>
                      <dt>sfield</dt>
                      <dd><FormattedText text={ex.sfield} /></dd>
                    </div>
                    <div>
                      <dt>sphoton</dt>
                      <dd><FormattedText text={ex.sphoton} /></dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
          </section>

          <section className="core-arch-section" aria-label="Enterprise governance and risk scorecard">
            <div className="core-arch-section-head">
              <div>
                <h2>Built-In Enterprise Governance Guarantees</h2>
                <p>Controls enforced automatically at the runtime layer — never left to prompt engineering.</p>
              </div>
            </div>
            <div className="core-arch-gov-strip">
              <div className="core-arch-gov-item">
                <ShieldCheck size={18} aria-hidden="true" />
                <div>
                  <strong>Zero Credential Exposure</strong>
                  <p>Secrets live in an AES-256-GCM Vault and are injected server-side — never sent to models or browsers.</p>
                </div>
              </div>
              <div className="core-arch-gov-item">
                <Users size={18} aria-hidden="true" />
                <div>
                  <strong>Dual-Plane Identity &amp; RBAC</strong>
                  <p>Separates Workforce SSO from Customer CIAM so operator tools never leak into customer sessions.</p>
                </div>
              </div>
              <div className="core-arch-gov-item">
                <Radio size={18} aria-hidden="true" />
                <div>
                  <strong>Human-in-the-Loop &amp; Dual-Control</strong>
                  <p>High-risk mutations pause for approval with SLA escalation, live SSE status, and SHA-256 audit trails.</p>
                </div>
              </div>
              <div className="core-arch-gov-item">
                <FileText size={18} aria-hidden="true" />
                <div>
                  <strong>Session Accountability</strong>
                  <p>Built-in <code>@session-summary</code> recaps every tool run, verified number, decision, and open action in one click.</p>
                </div>
              </div>
            </div>
          </section>
        </>
      )}

      {/* =====================================================================
       * LEVEL 2 — SOLUTIONS ARCHITECT VIEW
       * =================================================================== */}
      {level === "architect" && (
        <>
          <section className="core-arch-section" aria-label="End-to-end request lifecycle">
            <div className="core-arch-section-head">
              <div>
                <h2>How All Four Layers Deliver One Complete Experience</h2>
                <p>Trace a single user request across Tools, <code>smass</code>, <code>sfield</code>, and <code>sphoton</code> from prompt to always-live surface.</p>
              </div>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setActiveStep((prev) => (prev >= LIFECYCLE_STEPS.length ? 1 : prev + 1))}
              >
                Next step ({activeStep}/{LIFECYCLE_STEPS.length}) <ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>

            <div className="core-arch-stepper-bar" role="tablist" aria-label="Request lifecycle steps">
              {LIFECYCLE_STEPS.map((s) => (
                <button
                  key={s.step}
                  type="button"
                  role="tab"
                  aria-selected={s.step === activeStep}
                  className={"core-arch-step-pill" + (s.step === activeStep ? " is-active" : "")}
                  onClick={() => {
                    setActiveStep(s.step);
                    setActiveLayerId(s.layer);
                  }}
                >
                  <span className="core-arch-step-num">{s.step}</span>
                  <span>{s.title}</span>
                </button>
              ))}
            </div>

            <div className="core-arch-step-detail">
              <div className="core-arch-step-meta">
                <span className="core-arch-step-tag">Step {currentStep.step} of {LIFECYCLE_STEPS.length}</span>
                <span className="core-arch-step-owner">Owned by {currentStep.layerName}</span>
                <code className="core-arch-step-artifact">{currentStep.artifact}</code>
              </div>
              <h3>{currentStep.title}</h3>
              <p className="core-arch-step-summary"><FormattedText text={currentStep.summary} /></p>
              <div className="core-arch-step-columns">
                <div>
                  <strong>Why it matters to users &amp; business</strong>
                  <p><FormattedText text={currentStep.executiveNote} /></p>
                </div>
                <div>
                  <strong>Architectural mechanics</strong>
                  <p><FormattedText text={currentStep.technicalDetail} /></p>
                </div>
              </div>
            </div>
          </section>

          <section className="core-arch-section" aria-label="Cross-layer contract matrix">
            <div className="core-arch-section-head">
              <div>
                <h2>Layer Contract &amp; Responsibility Matrix</h2>
                <p>Clean separation of concerns ensures any layer can evolve independently without cascading rewrites.</p>
              </div>
            </div>
            <div className="core-arch-table-wrap">
              <table className="core-arch-table">
                <thead>
                  <tr>
                    <th>Layer</th>
                    <th>Primary Responsibility</th>
                    <th>Key Primitives</th>
                    <th>Never Touches</th>
                    <th>Admin Studio</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>sphoton</strong></td>
                    <td>Experience arbitration, progressive streaming &amp; rendering</td>
                    <td>A2UI v1.0, <code>PznBlueprintSlot</code>, <code>animated_timeseries</code>, 5-class budget</td>
                    <td>Database queries, credentials, domain business rules</td>
                    <td><a href={adminPaths.builder}>sphoton UI Studio</a></td>
                  </tr>
                  <tr>
                    <td><strong>sfield</strong></td>
                    <td>Agent execution, governance, approvals &amp; audit</td>
                    <td>Closed-schema tools, Saved <code>@Agents</code>, <code>@a → @b</code> handoffs, HITL</td>
                    <td>React components, CSS, browser DOM</td>
                    <td><a href={adminPaths.agents}>Saved @Agents</a></td>
                  </tr>
                  <tr>
                    <td><strong>smass</strong></td>
                    <td>Virtual data modeling, projection &amp; lineage</td>
                    <td>VDM, Flatten/1:N, expressions, 1× cache, drift detection</td>
                    <td>UI layouts, HTTP routes, LLM prompts</td>
                    <td><a href={adminPaths.dataModels}>Data Models</a></td>
                  </tr>
                  <tr>
                    <td><strong>Tools &amp; Vault</strong></td>
                    <td>External connectivity, auth injection &amp; resiliency</td>
                    <td>REST/SQL/Warehouse/CRM/MCP, AES-256-GCM Vault, circuit breakers</td>
                    <td>Presentation logic, conversation state</td>
                    <td><a href={adminPaths.onboarding}>Tool Onboarding</a></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* =====================================================================
       * LEVEL 3 — DEVELOPER DEEP-DIVE VIEW
       * =================================================================== */}
      {level === "developer" && (
        <>
          <section className="core-arch-section" aria-label="Package isolation and boundary enforcement">
            <div className="core-arch-section-head">
              <div>
                <h2>Monorepo Package Isolation &amp; Automated Boundary Tests</h2>
                <p>Architectural boundaries are enforced in CI via automated static import assertions on every build.</p>
              </div>
            </div>
            <div className="core-arch-pkg-grid">
              <article className="core-arch-pkg-card">
                <div className="core-arch-pkg-head">
                  <PanelsTopLeft size={16} aria-hidden="true" />
                  <code>packages/sphoton/</code>
                </div>
                <p>Pure TypeScript experience composer, 5-class surface arbitration, field binding validation, and drift detection.</p>
                <span className="core-arch-pkg-rule">0 imports from domain packs, server, or React</span>
              </article>
              <article className="core-arch-pkg-card">
                <div className="core-arch-pkg-head">
                  <Database size={16} aria-hidden="true" />
                  <code>packages/smass/</code>
                </div>
                <p>Virtual Data Model compiler, projection pushdown, expression evaluator, 1× turn snapshot cache, and ER/JSON-Schema export.</p>
                <span className="core-arch-pkg-rule">0 imports from UI, sphoton, contracts, or server</span>
              </article>
              <article className="core-arch-pkg-card">
                <div className="core-arch-pkg-head">
                  <TerminalSquare size={16} aria-hidden="true" />
                  <code>vendor/sfield/</code>
                </div>
                <p>Governed agent runtime, tool registry, SQLite/Postgres stores, OpenTelemetry hooks, slash commands, and config lock approvals.</p>
                <span className="core-arch-pkg-rule">0 UI dependencies — pure runtime engine</span>
              </article>
              <article className="core-arch-pkg-card">
                <div className="core-arch-pkg-head">
                  <Cpu size={16} aria-hidden="true" />
                  <code>packages/contracts/</code>
                </div>
                <p>Strict Zod schemas shared across server &amp; client: A2UI v1.0 envelopes, DynamicCanvas, Custom Agents, Approvals, and Domain Packs.</p>
                <span className="core-arch-pkg-rule">Single source of truth for runtime validation</span>
              </article>
            </div>
          </section>

          <section className="core-arch-section" aria-label="Live protocol and contract wire inspector">
            <div className="core-arch-section-head">
              <div>
                <h2>Protocol &amp; Wire Contract Reference</h2>
                <p>Inspect the exact JSON envelopes flowing between <code>Tools</code>, <code>smass</code>, <code>sfield</code>, and <code>sphoton</code> over SSE and HTTP.</p>
              </div>
            </div>

            <div className="core-arch-wire-tabs" role="tablist" aria-label="Wire contract examples">
              {(Object.keys(WIRE_SAMPLES) as WireTab[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={wireTab === key}
                  className={"core-arch-wire-tab" + (wireTab === key ? " is-active" : "")}
                  onClick={() => setWireTab(key)}
                >
                  {WIRE_SAMPLES[key].label}
                </button>
              ))}
            </div>

            <div className="core-arch-wire-panel">
              <p className="core-arch-wire-caption">{WIRE_SAMPLES[wireTab].caption}</p>
              <pre className="core-arch-code">
                <code>{WIRE_SAMPLES[wireTab].code}</code>
              </pre>
            </div>
          </section>
        </>
      )}

      {/* Quick Jump Bar to Live Studios */}
      <footer className="core-arch-footer">
        <div className="core-arch-footer-copy">
          <Sparkles size={15} aria-hidden="true" />
          <span>Explore each layer live inside Administration:</span>
        </div>
        <nav className="core-arch-footer-links" aria-label="Live platform studios">
          <a href={adminPaths.onboarding}><Plug size={13} aria-hidden="true" /> Tool Onboarding</a>
          <a href={adminPaths.dataModels}><Database size={13} aria-hidden="true" /> smass Data Models</a>
          <a href={adminPaths.agents}><AtSign size={13} aria-hidden="true" /> Saved @Agents</a>
          <a href={adminPaths.builder}><PanelsTopLeft size={13} aria-hidden="true" /> sphoton UI Studio</a>
          <a href={adminPaths.lineage}><GitMerge size={13} aria-hidden="true" /> UX → Model → Tools</a>
          <a href={adminPaths.identity}><Lock size={13} aria-hidden="true" /> Identity &amp; Vault</a>
          <a href={adminPaths.embed}><Blocks size={13} aria-hidden="true" /> Embed SDK</a>
        </nav>
      </footer>
    </main>
  );
}
