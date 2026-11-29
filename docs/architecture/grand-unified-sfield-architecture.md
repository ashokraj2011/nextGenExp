# Grand Unified Architecture: The `sfield` Runtime

> [!IMPORTANT]
> **How to read this document:** This specification enforces a strict boundary between **Part I (Implemented & Verified Today)** and **Part II (Proposed Next-Phase Architecture)**. Nothing in Part I is aspirational — every component in Part I exists in code and is verified by automated tests (`194/194` passing). Everything in Part II is explicitly marked as **Proposed (Not Yet Built)**.

**Core Thesis:** Rather than maintaining disconnected layers of hand-wired APIs, DTOs, rules, auth checks, and UI forms, this platform organizes enterprise AI capabilities around a **governed interaction field (`sfield`)**, structured semantic data models (**`smass`**), verified interactive UI projections (**`sphoton`**), and a unified versioned control-plane schema (**`system_entities`**). Part II extends this foundation into a **reflexive, self-aware runtime** that observes its own drift, friction, and governance tension to propose safe, approval-gated self-evolutions.

---

# PART I — IMPLEMENTED & VERIFIED TODAY

> [!NOTE]
> **Scope of Part I:** All diagrams, flows, and invariants below reflect the live running codebase (`194/194` passing tests as of commit `ef7bdfc`). Where a production connector is currently backed by a local/mockable runtime implementation (e.g., SQLite vs Postgres, local AES-256-GCM key vs KMS, local HS256 JWT verifier vs external JWKS), that exact runtime state is explicitly called out in Section 3.

## 1. Live System Architecture (Built Today)

```mermaid
flowchart TB
  subgraph OBS["Observers — Dual-Plane Identity (Built Today)"]
    CUST["Plane B: External Customer (Host Signed JWT / CIAM Config)"]
    EMP["Plane A: Workforce Employee (SSO Config + RBAC Group Map)"]
    APPR["Plane A: Workforce Approver (Approval Loop + Signed Callback)"]
  end

  subgraph PHOTON["sphoton — Verified UI & Dynamic UI (Built Today)"]
    EXP["Experience Composer & Verified Chat Cards"]
    DYN["Dynamic UI LLM (Fed LlmUiCapabilityManifest)"]
    INLINE["InlineGovernedEditBar + Live SSE Status Pill"]
  end

  subgraph MASS["smass — Virtual Data Models & Lineage (Built Today)"]
    VDM["Virtual Models (Flatten + 1:N Unnest + Zero-eval AST + WHERE Rollups)"]
    MUT["Field Mutability (READ_ONLY vs UPDATABLE)"]
    LIN["UX -> Data Model -> Tools Lineage & Drift Detector"]
  end

  subgraph FIELD["sfield — Governed Tool Substrate (Built Today)"]
    SEL["SELECT Tools (1x Turn-Scoped Read Cache)"]
    UPD["UPDATE Tools (SHA-256 Digest + Single-Claim Execution)"]
    RES["Approver Resolver Tool (approval.resolver.resolve@1.0.0)"]
    DISP["Approval Dispatcher (HMAC Callbacks + SLA Escalation + SSE)"]
    VAULT["AES-256-GCM Secret Vault (system_secrets -> secret://vault/...)"]
    EXT["Integrations (cURL / Sample JSON), MCP Server, A2A Card"]
  end

  subgraph MEM["Control-Plane Storage — SQLite (Built Today)"]
    SYS["system_entities + system_entity_revisions (Atomic Rollback + SHA-256 Bundles)"]
    COP["Compound System Config Copilot (/admin/system)"]
  end

  CUST -->|"Read & Submit Own Edits"| PHOTON
  EMP -->|"Build & Use Internal Workspaces"| PHOTON
  EMP -->|"Configure via Chat / Studio"| COP
  COP <-->|"Versioned Upserts & Rollback"| SYS
  PHOTON <-->|"Verified Bindings + Mutability"| MASS
  MASS <-->|"Projection Pushdown + 1x Cache"| FIELD
  INLINE -->|"POST /api/chat-governed-update"| RES
  RES -->|"Resolved Approver + SLA + Chain"| DISP
  DISP -->|"Signed Callback / Webhook"| APPR
  APPR -->|"Approve / Deny / Escalate"| UPD
  UPD -.->|"Live SSE (/api/chat-approvals-stream)"| INLINE
  FIELD <-->|"Server-Side Secret Resolution"| VAULT
  FIELD <-->|"HTTP / MCP / A2A"| EXT
  SYS <-->|"Hot-Reload All Stores"| MASS
```

### Live Primitives Implemented Today

| Layer | Physics Role | What Works in Code Today |
|---|---|---|
| **`sfield`** | Governed Interaction Field | Verified tool runtime, turn budgets, resilience (token bucket / circuit breaker), PII egress firewall, OTel telemetry, live MCP Server (`/api/mcp`), and A2A Agent Card (`/.well-known/agent.json`). |
| **`smass`** | Condensed Semantic Matter | Tool-backed & store-backed models, cURL & JSON sample schema import, dual **Flatten + 1:N Unnest**, zero-`eval` derived AST expressions (`IF`, `COALESCE`, `CONCAT`, ternary, arithmetic) & `WHERE` rollups, ER canvas, Draft/Published status, compiled live `smass.<model>.read@<ver>` tools, dynamic CCRE rule glossary, and schema-drift detection (`0` Wealth drift). |
| **`sphoton`** | Observable Light (UX) | Verified turn-scoped UI bindings (`reuseVerifiedTurnResult`), 5-class Experience Composer, Dynamic UI LLM generation receiving exact `READ_ONLY` vs `UPDATABLE` + approval metadata (`LlmUiCapabilityManifest`), and Customer Chat `InlineGovernedEditBar` with live SSE approval status pills. |
| **Lineage & Approval Loop** | Force Carriers (`SELECT` vs `UPDATE`) | Single-pane `/admin/lineage` showing `UX → Data Model (READ-ONLY vs UPDATABLE) → Tools (SELECT vs UPDATE)`. Gated writes invoke `approval.resolver.resolve@1.0.0` (mocked rules + live custom `approval_resolver` rules in `system_entities`), seal payloads with SHA-256 digests + atomic `claimForExecution`, dispatch HMAC-SHA256 signed 1-click callbacks, support SLA escalation, and push live SSE updates back to Customer Chat. |
| **Identity, RBAC & Vault** | Boundary Conditions | Dual-Plane Identity (`workforce_sso` Plane A + `customer_idp` Plane B) with hard cross-plane isolation (Plane B blocked from `/admin/*` and self-approval with `403`), intentional employee `domain_builder + workspace_user` overlap, Advisor OBO (`actingFor`), AES-256-GCM Secret Vault (`system_secrets` + opaque `secret://vault/<key>` refs), and a **1-click POC Demo Mode switch** (`poc_demo` ↔ `enforced`) at `/admin/identity`. |
| **`system` DB & Copilot** | Spacetime Memory | Unified SQLite schema (`system_entities` + `system_entity_revisions`) persisting `smass` models/relations, `sphoton` exposures, integrations, task contracts, MCP exposure, approval resolver rules, IdPs, RBAC, auth mode, and opaque secret refs — with 1-click atomic rollback, secret-safe SHA-256 `cep.system.bundle@1.0.0` export/import, and compound multi-step chat authoring at `/admin/system`. |

---

## 2. Live End-to-End Interaction Flow (Built & Tested Today)

The sequence below executes end-to-end in the live server and automated test suite today:

```mermaid
sequenceDiagram
  autonumber
  participant C as "Customer (Plane B: Wealth Chat)"
  participant UI as "sphoton Card + InlineGovernedEditBar"
  participant SF as "sfield + smass + IdentityRbac"
  participant AR as "approval.resolver.resolve@1.0.0"
  participant AD as "ApprovalDispatcher + ApprovalStore"
  participant W as "Workforce Approver (Plane A)"

  C->>UI: "Show my portfolio summary"
  UI->>SF: "SELECT portfolio.snapshot.read@1.0.0 + GET /api/chat-capabilities"
  SF-->>UI: "Verified snapshot + FieldCapabilities (5 read-only, 1 updatable)"
  UI-->>C: "Render Verified Portfolio Card + Locked KPIs + Edit Control"

  C->>UI: "Submit Funding Transfer ($15,000)"
  UI->>SF: "POST /api/chat-governed-update"
  SF->>AR: "Invoke resolver tool (built-in or system_entities approval_resolver rule)"
  AR-->>SF: "requiresApproval=true, Approver, SLA, escalationChain"
  SF->>AD: "Stage SHA-256 digest-bound ApprovalRecord + HMAC-signed URLs"
  AD-->>W: "Dispatch channel receipt / configured webhook + 1-click Approve URL"
  SF-->>UI: "202 pending_approval + subscribe SSE /api/chat-approvals-stream"
  UI-->>C: "Live Pill: Pending Approval from Resolved Approver"

  opt "SLA Escalation (Timer or Manual Trigger)"
    AD->>AD: "Promote along escalationChain + issue fresh signed callback"
    AD-->>UI: "SSE event: escalated"
  end

  W->>AD: "Approve via /admin/lineage, /admin/system, or HMAC Callback (Plane A)"
  AD->>SF: "Atomic claimForExecution + Verify SHA-256 Digest + Execute UPDATE"
  SF-->>AD: "Executed (sfieldRunId + WriteAuditEntry)"
  AD-->>UI: "SSE event: approved_executed"
  UI-->>C: "Live Pill flips to: Approved & Executed"
```

### Enforced Conservation Laws (Live in Code Today)

- **Conservation of Truth**: `sphoton` cards bind to verified `sfield` / `smass` results (`reuseVerifiedTurnResult`); drifted or missing bindings resolve to `unavailable` rather than invented numbers.
- **Conservation of Authority**: Under `authMode = "enforced"`, Plane B (`customer_idp`) receives `403 rbac_forbidden` on `/admin/*`, Vault APIs, and `approvals:decide`; dual-control writes reject self-approval; `authMode = "poc_demo"` cleanly disables checks for demos (`NODE_ENV=production` locks out `poc_demo` unless `PZN_ALLOW_POC_DEMO=true`).
- **Time-Symmetry & Secret Isolation**: Every control-plane write appends to `system_entity_revisions` for atomic rollback; `system_secrets` encrypts credentials with AES-256-GCM while `cep.system.bundle@1.0.0` exports contain only opaque `secret://vault/<key>` URIs.

---

# PART II — PROPOSED ARCHITECTURE (NOT YET BUILT)

> [!WARNING]
> **Proposed / Not Yet Implemented:** Everything in Part II is architectural design for upcoming phases. None of the `sfield.self.*` tension loops, external OIDC JWKS handshakes, Postgres RLS runtime wiring, KMS adapters, or GitOps CI gates below exist in code yet (only a small UX-proposal seed exists in [ux-evolution.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/ux-evolution.ts)).

## Track A — Reflexive Self-Awareness (`sfield.self.*` Autopoietic Loop) *(Proposed)*

The next architectural leap turns the field from a **governed runtime** into a **self-aware, safely self-evolving system**:

1. **Homoiconic Self-Models (`sfield.self.*`) *(Proposed)***:
   - Expose the runtime's own control-plane graph, contract fingerprints, unmet chat prompts, and approval SLA metrics as live, queryable `smass` entities (`sfield.self.topology`, `sfield.self.drift`, `sfield.self.friction`, `sfield.self.governance`) so agents and operators query the platform's own health using the exact same `sfield` tools as business domains.
2. **Automated Field Tension Sensors *(Proposed)***:
   - Continuously compute four quantitative gradients from production traffic:
     - **Data Tension**: Repeated multi-tool fallbacks or unmet attribute questions → draft a new `smass` virtual model / derived formula.
     - **UX Tension**: Repeated ad-hoc dynamic charts or edit patterns (expanding the existing [ux-evolution.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/ux-evolution.ts) seed) → crystallize a verified `sphoton` layout.
     - **Governance Tension**: Chronic SLA escalations or 99% rubber-stamp approvals with 0 denials → propose tuning `approval_resolver` thresholds or backup approvers.
     - **Drift Tension**: Upstream API schema changes breaking a contract fingerprint → auto-quarantine affected `sphoton` bindings and draft a migrated `smass` field mapping.
3. **Governed Autopoietic Collapse *(Proposed)***:
   - The field may **observe and propose** autonomously, but may **never silently self-modify**. Every proposed self-evolution enters the exact same `Eval Gate → approval.resolver.resolve → Human Sign-Off → system_entity_revisions` pipeline built in Part I.

```mermaid
flowchart LR
  subgraph LIVE["Live Runtime Signals (Exists Today)"]
    I1["Chat Turns & Fallbacks"]
    I2["Upstream API Schema Checks"]
    I3["Approval SLA & Decision Logs"]
  end

  subgraph PROPOSED_SELF["PROPOSED: Homoiconic Self-Models (sfield.self.*)"]
    M1["sfield.self.topology"]
    M2["sfield.self.drift"]
    M3["sfield.self.friction"]
    M4["sfield.self.governance"]
  end

  subgraph PROPOSED_TENSION["PROPOSED: Tension Detectors"]
    T1["Data Tension -> Draft smass VDM"]
    T2["UX Tension -> Crystallize sphoton Card"]
    T3["Governance Tension -> Tune approval_resolver"]
    T4["Drift Tension -> Draft Mapping Heal"]
  end

  subgraph EXISTING_GATE["Existing Governance Gate (Built Today)"]
    EV["Eval & Contract Validation"]
    AP["approval.resolver.resolve + Human Approval"]
    REV["system_entity_revisions + Hot-Reload"]
  end

  I1 -.-> M3
  I2 -.-> M2
  I3 -.-> M4
  M1 -.-> PROPOSED_TENSION
  M2 -.-> T4
  M3 -.-> T1
  M3 -.-> T2
  M4 -.-> T3
  T1 -.-> EV
  T2 -.-> EV
  T3 -.-> EV
  T4 -.-> EV
  EV --> AP
  AP --> REV
```

## Track B — Enterprise Production Hardening *(Proposed)*

| Capability | Current State (Built Today) | Proposed Production Target (Not Yet Built) |
|---|---|---|
| **Identity Verification** | Local HS256 signed JWTs + Dual-Plane IdP config & live simulator ([identity-rbac.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/identity-rbac.ts)) | Live external OIDC/JWKS & SAML verification against Okta, Entra ID, Ping, Auth0, and Cognito |
| **Control-Plane Database** | SQLite `app.sqlite` (`system_entities`, `system_entity_revisions`, `system_secrets`) with Postgres-compatible DDL | Production PostgreSQL adapter with database-enforced `tenant_id` Row-Level Security (RLS) |
| **Secret Vault Master Key** | Local AES-256-GCM with `PZN_VAULT_MASTER_KEY` env / `0600` local key file ([secret-vault.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/secret-vault.ts)) | Pluggable AWS KMS, HashiCorp Vault, GCP Secret Manager, and Azure Key Vault providers |
| **Approver Resolution** | Mockable `approval.resolver.resolve@1.0.0` + custom threshold rules in `system_entities` | Live HRIS / Directory / Org-Chart tool adapter (Workday, Okta Org, ServiceNow CMDB) |
| **Multi-Instance Scale & CI/CD** | Single-process SSE `EventEmitter` + manual bundle export/import | Redis / Postgres pub-sub for horizontal SSE fan-out, distributed rate limiting, and GitOps PR bundle diff + mandatory eval gates |

---

# PART III — CAPABILITY STATUS MATRIX

Legend: **Built & Verified** = live in code & covered by `194/194` tests · **Local / Mockable** = working end-to-end locally with production external adapter planned · **Proposed** = design only, not yet built.

| Capability | Status | Codebase Reference |
|---|---|---|
| `sfield` Runtime, Budgets, PII Firewall, MCP Server, A2A Card | **Built & Verified** | [runtime.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/runtime.ts), [cep-mcp-server.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/cep-mcp-server.ts) |
| cURL & Sample JSON API Importer + `SELECT`/`UPDATE` Task Contracts | **Built & Verified** | [integration-curl.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/integration-curl.ts), [integration-tasks.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/integration-tasks.ts) |
| `smass` Virtual Data Models (Flatten, 1:N Unnest, Zero-`eval` AST, `WHERE` Rollups, Drift) | **Built & Verified** | [registry.ts](file:///Users/ashokraj/Downloads/NextGen/packages/smass/registry.ts), [sphoton-catalog.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/sphoton-catalog.ts) |
| `UX → Data Model → Tools` Lineage & Dynamic UI LLM Mutability Prompt | **Built & Verified** | [capability-lineage.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/capability-lineage.ts), [ui-layout-generator.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/ui-layout-generator.ts) |
| Customer Chat Inline Editable Cards + Live SSE Approval Status | **Built & Verified** | [inline-governed-edit.tsx](file:///Users/ashokraj/Downloads/NextGen/apps/web/inline-governed-edit.tsx), [surface.tsx](file:///Users/ashokraj/Downloads/NextGen/apps/web/surface.tsx) |
| Unified `system` DB Schema, Atomic Rollback, SHA-256 Bundles, Compound Copilot | **Built & Verified** | [system-config-store.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/system-config-store.ts), [system-copilot.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/system-copilot.ts) |
| Approver Resolver Tool, HMAC-Signed Callbacks, SLA Escalation | **Local / Mockable** | [approval-dispatcher.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/approval-dispatcher.ts), [capability-lineage.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/capability-lineage.ts) |
| Dual-Plane Identity (`workforce_sso` + `customer_idp`), RBAC, 1-Click POC Switch | **Local / Mockable** | [identity-rbac.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/identity-rbac.ts), [identity-vault-studio.tsx](file:///Users/ashokraj/Downloads/NextGen/apps/web/identity-vault-studio.tsx) |
| AES-256-GCM Secret Vault (`secret://vault/<key>`) | **Local / Mockable** | [secret-vault.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/secret-vault.ts) |
| UX Evolution Proposal Scanner (UX-only seed) | **Built (Seed Only)** | [ux-evolution.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/ux-evolution.ts) |
| `sfield.self.*` Homoiconic Self-Models & Multi-Domain Tension Engine | **Proposed** | Not yet implemented |
| Live External OIDC/JWKS, Postgres RLS, Cloud KMS, Distributed SSE, GitOps PR Gate | **Proposed** | Not yet implemented |

---

# PART IV — PATENT CLAIM ANCHORS (TAGGED BY REDUCTION-TO-PRACTICE STATUS)

1. **Mutability-Constrained Verified Dynamic UI Synthesis** *(Reduced to Practice Today)*: Compiling a live `UX ↔ Data Model ↔ SELECT/UPDATE Tool` mutability manifest, injecting it into an LLM UI generator, deterministically verifying turn-scoped tool provenance (`reuseVerifiedTurnResult`), and auto-rendering locked read-only vs approval-gated inline-editable controls.
2. **Tool-Resolved, Digest-Bound Cross-Plane Approval Protocol** *(Reduced to Practice Today)*: Dynamically resolving approvers via a pluggable tool call (`approval.resolver.resolve`) with risk & UX metadata, binding proposed mutations to SHA-256 digests + single-claim execution locks + HMAC-signed stateless callbacks + SLA escalation across isolated Workforce (Plane A) and External Customer (Plane B) identity planes with real-time SSE UI convergence.
3. **Zero-`eval` Virtual Data Model Compilation with 1× Turn-Scoped Caching & Cross-Layer Drift Detection** *(Reduced to Practice Today)*: Dual Flatten + 1:N relational unnesting from heterogeneous tool schemas into live agent tools shared across UI, dynamic policy glossaries, MCP, and A2A with automated downstream lineage.
4. **Secret-Safe Homoiconic Control-Plane Promotion & Reflexive Tension-Driven Self-Evolution** *(Storage/Promotion/Rollback Reduced to Practice Today; Reflexive `sfield.self.*` Tension Engine Proposed)*: Unifying all control-plane configs in versioned tenant records isolated from encrypted secrets (`secret://vault/...`) for atomic rollback/promotion, extended with tension-driven self-evolution proposals gated by the runtime's own approval and eval loop.
