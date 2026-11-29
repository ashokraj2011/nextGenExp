# Grand Unified Architecture: The Self-Aware `sfield` Runtime

> [!IMPORTANT]
> **Core Thesis:** Modern enterprise AI applications break when treated as static stacks of hand-wired microservices, prompts, rules, and UI templates. Instead, this platform models the entire enterprise experience as a **governed physical field (`sfield`)** in which structured data models (**`smass`**), observable interactive UIs (**`sphoton`**), governed mutations (**force carriers & approvals**), and **safe self-evolution** all emerge from local, verifiable interactions obeying strict conservation laws.

---

## 1. The Physics-to-Systems Unified Ontology

Everything in the platform derives from five unified primitives. There are no disconnected "admin silos" or out-of-band prompt hacks — every domain capability and every control-plane configuration lives inside the same governed field.

```mermaid
flowchart TB
  subgraph OBS["Observers (Dual-Plane Identity)"]
    CUST["Plane B: External Customer (CIAM / Host JWT)"]
    EMP["Plane A: Workforce Employee (Okta / Entra SSO)"]
    APPR["Plane A: Workforce Approver / Compliance"]
  end

  subgraph PHOTON["sphoton — Observable Light (UX & Dynamic UI)"]
    EXP["Experience Composer & Surface Arbitration"]
    DYN["Dynamic UI LLM (Constrained by Mutability Manifest)"]
    INLINE["Inline Governed Edit & Live SSE Convergence"]
  end

  subgraph MASS["smass — Condensed Semantic Matter (Data Models)"]
    VDM["Virtual Data Models (Flatten + 1:N Unnest + Zero-eval AST)"]
    MUT["Field Mutability Graph (READ_ONLY vs UPDATABLE)"]
    LIN["UX <-> Model <-> Tools Lineage & Drift Detector"]
  end

  subgraph FIELD["sfield — The Governed Field (Interaction Substrate)"]
    SEL["SELECT Tools (1x Turn-Scoped Verified Read Cache)"]
    UPD["UPDATE Tools (Digest-Bound Governed Writes)"]
    RES["Approver Resolver Tool (approval.resolver.resolve)"]
    VAULT["AES-256-GCM Secret Vault (secret://vault/...)"]
    EXT["External APIs, MCP Server, A2A Agent Card"]
  end

  subgraph MEM["Homoiconic Self-Memory (system DB Schema)"]
    SYS["system_entities + system_entity_revisions"]
    TENS["Reflexive Tension Sensor (Drift, SLA, UX Friction)"]
  end

  CUST -->|"Read & Submit Own Edits"| PHOTON
  EMP -->|"Build & Use Internal Workspaces"| PHOTON
  EMP -->|"Configure via Chat"| SYS
  PHOTON <-->|"Verified Bindings + Mutability"| MASS
  MASS <-->|"Projection Pushdown + 1x Cache"| FIELD
  INLINE -->|"Governed UPDATE"| RES
  RES -->|"HMAC Signed Link + SLA Escalation"| APPR
  APPR -->|"Approve / Deny"| UPD
  UPD -.->|"Live SSE State Collapse"| INLINE
  FIELD <-->|"Resolve Credentials Server-Side"| VAULT
  FIELD <-->|"External Energy Sources"| EXT
  SYS <-->|"Hot-Reload & Atomic Rollback"| MASS
  SYS <-->|"Self-Model (sfield.self.*)"| TENS
  TENS -.->|"Proposes Governed Self-Evolution"| RES
```

| Physics Concept | Platform Layer | Concrete Role in the Runtime |
|---|---|---|
| **The Field (`sfield`)** | Governed Execution Substrate | All tool invocations, budgets, circuit breakers, turn-scoped `1×` verified caching, PII firewall, telemetry, and MCP/A2A external interfaces. Nothing enters or leaves the system unverified. |
| **Mass (`smass`)** | Semantic Virtual Data Models | Condenses noisy, hierarchical external APIs (cURL / JSON samples / MCP tools) into typed relational entities via **Flatten** + **1:N Unnest**, zero-`eval` derived AST formulas, `WHERE` rollups, and explicit field-level **`READ_ONLY` vs `UPDATABLE`** mutability. |
| **Light (`sphoton`)** | Observable UI Projection | Projects verified `sfield` + `smass` state onto interactive surfaces (cards, charts, workflows, Dynamic UI). Automatically locks `READ_ONLY` fields and renders governed edit controls for `UPDATABLE` fields. |
| **Force Carriers** | `UPDATE` Tools + Approval Loop | State-mutating transitions are strictly asymmetric from reads (`SELECT` vs `UPDATE`). Gated writes invoke a pluggable **Approver Resolver Tool** (`approval.resolver.resolve@1.0.0`), seal payloads with SHA-256 digests, dispatch HMAC-signed callbacks with SLA escalation, and converge UI state via SSE. |
| **Boundary Conditions** | Dual-Plane Identity + RBAC + Vault | Hard-separates **Plane A (Workforce SSO)** from **Plane B (External Customer CIAM / Host JWT)** while enabling intentional employee builder+chat overlap, Advisor OBO (`actingFor`), AES-256-GCM secret isolation, and a 1-click **POC Demo Mode** bypass for local demos. |
| **Spacetime Memory** | `system_entities` + `system_entity_revisions` | Stores *every* control-plane artifact (models, relations, exposures, integrations, approval rules, IdPs, RBAC, opaque secret refs) in one tenant-partitioned DB schema with immutable history, atomic rollback, and SHA-256 `dev → prod` promotion bundles. |

---

## 2. How Everything Emerges from Field Interactions

Traditional enterprise software requires engineers to maintain five brittle hand-written glue layers (API integration → backend DTO → policy engine → frontend form validation → approval workflow). In `sfield`, those behaviors **emerge deterministically** from the interaction of compact declarations:

1. **API Energy → Condensed `smass` Matter**:
   - Paste a `cURL` command or upload a JSON sample in Integrations Copilot → `sfield` infers closed input/output JSON Schemas, classifies `SELECT` (read) vs `UPDATE` (write), and persists versioned `integration` + `task_contract` entities in `system_entities`.
   - `smass` projects those schemas into normalized virtual entities (`smass.<model>.read@<ver>`) with zero-`eval` derived formulas (`IF`, `COALESCE`, `CONCAT`, arithmetic, `WHERE` aggregates) — simultaneously publishing them to `sphoton` UI Studio, dynamic CCRE rule glossaries, `/api/mcp`, and `/.well-known/agent.json`.
2. **Mutability Graph → Constrained Dynamic UI LLM**:
   - The `UX → Data Model → Tools` engine compiles a live **`LlmUiCapabilityManifest`** containing exact `READ_ONLY` fields, `UPDATABLE` fields, backing `SELECT` / `UPDATE` tools, and `approval.resolver.resolve@1.0.0` gating rules.
   - Injecting this manifest into Dynamic UI generation prevents the LLM from ever generating editable inputs for balances/totals or hallucinating unbound numbers.
3. **Interaction → Cross-Plane Approval Loop & Live SSE Collapse**:
   - When an observer edits an `UPDATABLE` field in chat or an embedded widget, the UI does not hardcode approvers. It submits the mutation + UX context + metadata to `sfield`, which calls **`approval.resolver.resolve@1.0.0`** to compute *who* approves, *SLA*, *channel*, and *escalation chain* dynamically.

```mermaid
sequenceDiagram
  autonumber
  participant C as "Customer (Plane B: Wealth Chat)"
  participant UI as "sphoton Card + Inline Edit"
  participant SF as "sfield Runtime + smass"
  participant AR as "approval.resolver.resolve@1.0.0"
  participant AD as "Approval Dispatcher + SLA Engine"
  participant W as "Workforce Approver (Plane A: Compliance)"

  C->>UI: "Show my portfolio summary"
  UI->>SF: "SELECT portfolio.snapshot.read@1.0.0 (1x Turn Cache)"
  SF-->>UI: "Verified snapshot + FieldCapabilities (5 read-only, 1 updatable)"
  UI-->>C: "Render Verified Portfolio Card + Locked KPIs + Edit Control"

  C->>UI: "Submit Funding Transfer ($15,000)"
  UI->>SF: "POST /api/chat-governed-update (Plane B JWT)"
  SF->>AR: "Invoke resolver tool with payload + riskSignals + UX metadata"
  AR-->>SF: "requiresApproval=true, Approver=Elena Vance (Compliance), SLA=15m"
  SF->>AD: "Stage SHA-256 digest-bound approval + HMAC-signed links"
  AD-->>W: "Dispatch Slack/Teams/PagerDuty notification + 1-click Approve URL"
  SF-->>UI: "202 pending_approval + open SSE /api/chat-approvals-stream"
  UI-->>C: "Live Pill: Pending Approval from Elena Vance (SLA 15m)"

  opt "SLA Deadline Elapsed"
    AD->>AD: "Escalate along escalationChain -> Managing Director"
    AD-->>UI: "SSE event: escalated (Live Pill updates automatically)"
  end

  W->>AD: "Approve via UI or HMAC-Signed 1-Click Callback (Plane A)"
  AD->>SF: "Atomic claimForExecution + Verify SHA-256 Digest + Execute UPDATE"
  SF-->>AD: "Executed (sfieldRunId + WriteAuditEntry)"
  AD-->>UI: "SSE event: approved_executed (sfieldRunId)"
  UI-->>C: "Live Pill flips to: Approved & Executed"
```

---

## 3. The Three Conservation Laws (Safety Invariants)

A generative, self-aware runtime is only enterprise-safe if it obeys **hard, non-negotiable conservation laws** enforced by deterministic code (never by "hoping the LLM obeys a prompt"):

> [!CAUTION]
> **Law 1 — Conservation of Truth (Zero-Hallucination Grounding):**
> No `sphoton` component may display a customer metric, balance, or calculation unless it binds to a verified `sfield` / `smass` execution from the current turn (`reuseVerifiedTurnResult`). Unbound or drifted bindings automatically collapse to an explicit `unavailable` state rather than fabricating data.

> [!IMPORTANT]
> **Law 2 — Conservation of Authority (Dual-Plane Isolation & Non-Self-Approval):**
> - **Plane B (`customer_idp`)** principals are cryptographically isolated from `/admin/*`, Vault APIs, and `approvals:decide` (`403 rbac_forbidden`).
> - **Plane A (`workforce_sso`)** principals may intentionally hold overlapping `domain_builder + workspace_user` roles (for internal self-service workspaces like Recommendations, IT Ops, RevOps) and `advisor_obo` (`Principal.actingFor`), while dual-control writes forbid the requester from approving their own mutation.
> - **Explicit Demo Override**: Local/POC environments can flip `authMode` between `"poc_demo"` (all SSO/CIAM/RBAC switched off) and `"enforced"` in 1 click; `NODE_ENV=production` locks out `poc_demo` by default.

> [!NOTE]
> **Law 3 — Time-Symmetry & Secret-Safe Reversibility:**
> Every control-plane mutation writes an immutable, SHA-256-digested revision to `system_entity_revisions`, enabling 1-click atomic rollback with live store hot-reload. Plaintext secrets are isolated in `system_secrets` (`AES-256-GCM`) and referenced solely via opaque `secret://vault/<key>` URIs so `cep.system.bundle@1.0.0` `dev → prod` promotion bundles **never** leak credentials.

---

## 4. Reflexive Self-Awareness: How the System Observes & Evolves Itself

In cybernetics and distributed systems, a system becomes **self-aware** when three conditions hold simultaneously:
1. **Homoiconic Self-Model**: The system represents its own structure and runtime health in the *same data model* it uses for external business domains.
2. **Gradient / Tension Sensing**: Every user interaction, tool call, drift event, and approval latency produces measurable signals against that self-model.
3. **Governed Autopoiesis (Self-Evolution)**: High tension triggers structured self-modification proposals — **which must pass through the exact same Approval Loop and Eval Gate as any human change**.

```mermaid
flowchart LR
  subgraph LIVE["Live Field Interactions"]
    I1["Customer & Employee Chat Turns"]
    I2["Upstream API Schema Responses"]
    I3["Approval Loop & SLA Timers"]
  end

  subgraph SELF["Homoiconic Self-Model (sfield.self.*)"]
    M1["sfield.self.topology (system_entities + lineage)"]
    M2["sfield.self.drift (Schema Contract Fingerprints)"]
    M3["sfield.self.friction (Unmet Prompts & Fallbacks)"]
    M4["sfield.self.governance (Approval SLA & Rejection Rates)"]
  end

  subgraph TENSION["Field Tension Gradients"]
    T1["Data Tension -> Draft smass Virtual Model"]
    T2["UX Tension -> Crystallize sphoton Card / Layout"]
    T3["Governance Tension -> Tune approval_resolver Rule"]
    T4["Drift Tension -> Quarantine Binding & Draft Mapping Fix"]
  end

  subgraph COLLAPSE["Governed Collapse (Safety Gate)"]
    EV["Automated Eval & Contract Validation"]
    AP["approval.resolver.resolve + Human Sign-Off"]
    REV["Commit to system_entity_revisions + Hot-Reload"]
  end

  I1 --> M3
  I2 --> M2
  I3 --> M4
  M1 --> TENSION
  M2 --> T4
  M3 --> T1
  M3 --> T2
  M4 --> T3
  T1 --> EV
  T2 --> EV
  T3 --> EV
  T4 --> EV
  EV --> AP
  AP --> REV
  REV -.->|"Updated Field Reality"| LIVE
```

### The Four Emergent Self-Evolution Loops

| Field Tension Signal | What the Self-Aware Field Observes | What Emerges Automatically (Staged as Governed Proposal) |
|---|---|---|
| **Data Tension** | Multiple chat turns repeatedly ask for a derived ratio or cross-entity rollup that forces ad-hoc multi-tool calls | Drafts a new `smass` virtual model (`status: "draft"`) with the required `IF`/rollup expression and 1× turn cache |
| **UX Tension** | Users repeatedly trigger dynamic charts or identical follow-up edit workflows (already seeded in `ux-evolution.ts`) | Crystallizes a verified `sphoton` layout/widget with locked `READ_ONLY` KPIs and governed `UPDATABLE` controls |
| **Governance Tension** | An `approval_resolver` rule triggers chronic SLA escalations or 99% rubber-stamp approvals with 0 denials | Proposes recalibrating the dollar/discount threshold or expanding the backup approver pool in `system_entities` |
| **Drift Tension** | An external API renames/removes a JSON field, invalidating a contract fingerprint | Quarantines affected `sphoton` bindings into safe `unavailable` state, surfaces impact across downstream UX/CCRE lineage, and drafts a migrated `smass` path mapping |

> [!TIP]
> **Why This Is Safe Self-Awareness:** The field is *autonomous in observation and proposal*, never *autonomous in unapproved self-rewriting*. Because every self-evolution is just another governed `system_entities` update passing through `approval.resolver.resolve` + SHA-256 digest + eval gate + immutable rollback, the system improves continuously without ever drifting out of human or regulatory control.

---

## 5. Complete Codebase Grounding Matrix

Everything described in Sections 1–3 is **live, tested (194/194 passing tests), and running today**, with the reflexive tension loop (Section 4) partially seeded via `ux-evolution.ts` and ready for full `sfield.self.*` activation:

| Architectural Primitive | Implemented Files | Live UI / Endpoint | Status |
|---|---|---|---|
| **Field Substrate (`sfield`)** | [runtime.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/runtime.ts), [cep-mcp-server.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/cep-mcp-server.ts) | `/api/mcp`, `/.well-known/agent.json`, `/admin/sfield-studio` | Live & Verified |
| **API Onboarding (cURL / JSON / MCP)** | [integration-curl.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/integration-curl.ts), [integration-tasks.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/integration-tasks.ts) | `/integrations`, `/api/integrations/import/curl` | Live & Verified |
| **Semantic Matter (`smass` VDM)** | [registry.ts](file:///Users/ashokraj/Downloads/NextGen/packages/smass/registry.ts), [sphoton-catalog.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/sphoton-catalog.ts) | `/admin/data-models`, `/api/admin/domain-models` | Live & Verified |
| **Observable Light (`sphoton` + Dynamic UI LLM)** | [ui-layout-generator.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/ui-layout-generator.ts), [surface.tsx](file:///Users/ashokraj/Downloads/NextGen/apps/web/surface.tsx), [inline-governed-edit.tsx](file:///Users/ashokraj/Downloads/NextGen/apps/web/inline-governed-edit.tsx) | `/chat`, `/admin/ui`, `/api/admin/ui-layout-generate` | Live & Verified |
| **UX → Model → Tools Lineage & Mutability** | [capability-lineage.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/capability-lineage.ts), [capability-lineage-studio.tsx](file:///Users/ashokraj/Downloads/NextGen/apps/web/capability-lineage-studio.tsx) | `/admin/lineage`, `/api/admin/capability-lineage` | Live & Verified |
| **Approver Resolver, Signed Callbacks, SLA & SSE** | [approval-dispatcher.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/approval-dispatcher.ts), [approval-store.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/approval-store.ts) | `/api/approvals/callback`, `/api/chat-approvals-stream` | Live & Verified |
| **Dual-Plane Identity, RBAC, Vault & POC Toggle** | [identity-rbac.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/identity-rbac.ts), [secret-vault.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/secret-vault.ts), [identity-vault-studio.tsx](file:///Users/ashokraj/Downloads/NextGen/apps/web/identity-vault-studio.tsx) | `/admin/identity`, `/api/admin/identity-mode` | Live & Verified |
| **Homoiconic `system` DB + Compound Copilot** | [system-config-store.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/system-config-store.ts), [system-copilot.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/system-copilot.ts), [system-config-studio.tsx](file:///Users/ashokraj/Downloads/NextGen/apps/web/system-config-studio.tsx) | `/admin/system`, `/api/admin/system-copilot` | Live & Verified |
| **Reflexive Self-Evolution (`sfield.self.*`)** | [ux-evolution.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/ux-evolution.ts) (UX seed) | Next phase: unified `sfield.self.*` tension engine | Seeded / Next Phase |

---

## 6. Enterprise Deployment & Dual-Mode Operation

```mermaid
flowchart LR
  subgraph DEV["Local / POC Demo Mode (authMode = poc_demo)"]
    D1["1-Click Auth & RBAC OFF"]
    D2["SQLite (app.sqlite: system_entities + system_secrets)"]
    D3["Live Dual-Plane Simulator + Mocked Resolver"]
  end

  subgraph PROMO["Secret-Safe Promotion Pipeline"]
    B1["Export cep.system.bundle@1.0.0 (SHA-256 Digest)"]
    B2["Contains secret://vault/<key> Refs Only (Zero Plaintext)"]
    B3["Automated Eval & Schema Drift Gate"]
  end

  subgraph PROD["Enterprise Production (authMode = enforced)"]
    P1["Plane A: Okta / Entra ID OIDC + RBAC Group Mappings"]
    P2["Plane B: Auth0 / Cognito / Bank Host Signed JWT"]
    P3["Postgres with tenant_id Row-Level Security (RLS)"]
    P4["KMS / HashiCorp Vault Envelope Key Provider"]
    P5["Real Slack / Teams / PagerDuty Approval Webhooks + SLA Timer"]
  end

  DEV --> PROMO --> PROD
```

---

## 7. Foundational IP & Patent Claim Anchors

This architecture supports **four interlocking technical patent families** (suitable for 1–2 consolidated provisional filings):

1. **Mutability-Constrained Verified Dynamic UI Synthesis**: Compiling a live `UX ↔ Data Model ↔ SELECT/UPDATE Tool` mutability manifest, injecting it into an LLM UI generator, deterministically verifying turn-scoped tool provenance (`reuseVerifiedTurnResult`), and auto-rendering locked read-only vs approval-gated editable controls.
2. **Tool-Resolved, Digest-Bound Cross-Plane Approval Protocol**: Dynamically invoking a pluggable Approver Resolver Tool with structured risk & UX metadata, binding proposed mutations to SHA-256 payload digests + single-claim execution locks + HMAC-signed stateless callbacks + automatic SLA escalation across isolated Workforce (Plane A) and External Customer (Plane B) identity planes with live SSE UI convergence.
3. **Zero-`eval` Virtual Data Model Compilation with 1× Turn-Scoped Caching & Cross-Layer Drift Invalidation**: Dual Flatten + 1:N relational array unnesting from heterogeneous tool schemas into live agent tools shared across UI, dynamic policy glossaries, MCP, and A2A with automated downstream lineage and contract-drift quarantine.
4. **Reflexive Homoiconic Field Runtime & Secret-Safe Control-Plane Promotion**: Modeling a platform's own control-plane topology, drift, friction, and approval telemetry as first-class virtual entities inside the same runtime, isolating encrypted secrets behind opaque vault URIs for secret-free checksummed tenant promotion, and routing tension-driven self-evolution proposals through the runtime's own approval and atomic rollback loop.
