# Grand Unified Architecture: The `sfield` Runtime

> [!IMPORTANT]
> **How to read this document:** This specification enforces a strict boundary between **Part I (Implemented & Verified Today)** and **Part II (Proposed Next-Phase Architecture)**. Nothing in Part I is aspirational — every component in Part I exists in code and is verified by automated tests (`194/194` passing). Everything in Part II is explicitly marked as **Proposed (Not Yet Built)**.

**Core Thesis:** Rather than maintaining disconnected layers of hand-wired APIs, DTOs, rules, auth checks, and UI forms, this platform organizes enterprise AI capabilities around a **governed interaction field (`sfield`)**, structured semantic data models (**`smass`**), verified interactive UI projections (**`sphoton`**), and a unified versioned control-plane schema (**`system_entities`**). Part II defines the acceptance criteria and architecture for extending this foundation into a **reflexive, self-aware runtime**.

---

# PART I — IMPLEMENTED & VERIFIED TODAY

> [!NOTE]
> **Scope of Part I:** All diagrams, flows, and invariants below reflect the live running codebase (`194/194` passing tests). Where a production connector is currently backed by a local/mockable runtime implementation (e.g., SQLite vs Postgres, local AES-256-GCM key vs KMS, local HS256 JWT verifier vs external JWKS, local Wealth approval audit vs external banking settlement), that exact runtime boundary is explicitly stated.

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
    MUT["Field Mutability (READ_ONLY Facts vs Action Inputs / UPDATABLE Fields)"]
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
    SYS["system_entities + system_entity_revisions (New-Revision Rollback + SHA-256 Bundles)"]
    COP["Compound System Config Copilot (/admin/system)"]
  end

  CUST -->|"Read & Submit Own Actions"| PHOTON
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
  SYS <-->|"Store Reload After Rollback/Import"| MASS
```

### Live Primitives Implemented Today

| Layer | Physics Role | What Works in Code Today |
|---|---|---|
| **`sfield`** | Governed Interaction Field | Verified tool runtime, turn budgets, resilience (token bucket / circuit breaker), PII egress firewall, OTel telemetry, live MCP Server (`/api/mcp`), and A2A Agent Card (`/.well-known/agent.json`). |
| **`smass`** | Condensed Semantic Matter | Tool-backed & store-backed models, cURL & JSON sample schema import, dual **Flatten + 1:N Unnest**, zero-`eval` derived AST expressions (`IF`, `COALESCE`, `CONCAT`, ternary, arithmetic) & `WHERE` rollups, ER canvas, Draft/Published status, compiled live `smass.<model>.read@<ver>` tools, dynamic CCRE rule glossary, and schema-drift detection (`0` Wealth drift). |
| **`sphoton`** | Observable Light (UX) | Verified turn-scoped UI bindings (`reuseVerifiedTurnResult`), 5-class Experience Composer, Dynamic UI LLM generation receiving exact `READ_ONLY` vs `UPDATABLE` + approval metadata (`LlmUiCapabilityManifest`), and Customer Chat `InlineGovernedEditBar` with live SSE approval status pills. |
| **Lineage & Approval Loop** | Force Carriers (`SELECT` vs `UPDATE`) | Single-pane `/admin/lineage` showing `UX → Data Model (READ-ONLY facts vs UPDATABLE fields / action inputs) → Tools (SELECT vs UPDATE)`. Gated writes invoke `approval.resolver.resolve@1.0.0` (mocked rules + live custom `approval_resolver` rules in `system_entities`), seal payloads with SHA-256 digests + atomic `claimForExecution`, dispatch HMAC-SHA256 signed 1-click callbacks, support SLA escalation, and push live SSE updates back to Customer Chat. |
| **Identity, RBAC & Vault** | Boundary Conditions | Dual-Plane Identity (`workforce_sso` Plane A + `customer_idp` Plane B) with hard cross-plane isolation (Plane B blocked from `/admin/*` and self-approval with `403`), intentional employee `domain_builder + workspace_user` overlap, Advisor OBO (`actingFor`), AES-256-GCM Secret Vault (`system_secrets` + opaque `secret://vault/<key>` refs), and a **1-click POC Demo Mode switch** (`poc_demo` ↔ `enforced`) at `/admin/identity`. |
| **`system` DB & Copilot** | Spacetime Memory | Unified SQLite schema (`system_entities` + `system_entity_revisions`) persisting `smass` models/relations, `sphoton` exposures, integrations, task contracts, MCP exposure, approval resolver rules, IdPs, RBAC, auth mode, and opaque secret refs — with new-revision rollback + store reload, SHA-256 `cep.system.bundle@1.0.0` export/import, and compound multi-step chat authoring at `/admin/system`. |

---

## 2. Live End-to-End Interaction Flow: Alice's Funding Action (Built & Tested Today)

In `wealth.portfolio` ([capability-lineage.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/capability-lineage.ts#L148)), **Portfolio cash (`cashCents`)** is a **read-only fact** read from `portfolio.snapshot.read@1.0.0`, while **Transfer amount (`transferAmountCents` → `amountCents`)** is a **separate action input** to `funding.transfer.execute@1.0.0`. In the local Wealth handler ([capability-lineage.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/capability-lineage.ts#L1021)), approving the transfer records the approval, run ID, and local audit entry — an external funding-system settlement receipt is what would establish that money actually moved.

```mermaid
sequenceDiagram
  autonumber
  participant C as "Alice (Plane B: Wealth Chat)"
  participant UI as "sphoton Card + InlineGovernedEditBar"
  participant SF as "sfield + smass + IdentityRbac"
  participant AR as "approval.resolver.resolve@1.0.0"
  participant AD as "ApprovalDispatcher + ApprovalStore"
  participant W as "Workforce Approver (Plane A)"

  C->>UI: "Show my portfolio summary"
  UI->>SF: "SELECT portfolio.snapshot.read@1.0.0 + GET /api/chat-capabilities"
  SF-->>UI: "Verified snapshot: Portfolio cash (read-only fact) + Funding Transfer input (separate action)"
  UI-->>C: "Render Verified Portfolio Card (read-only facts) + Funding Transfer action control"

  C->>UI: "Submit Funding Transfer action (Transfer amount: $15,000)"
  UI->>SF: "POST /api/chat-governed-update (toolRef=funding.transfer.execute@1.0.0, amountCents=1500000)"
  SF->>AR: "Invoke resolver tool (built-in or system_entities approval_resolver rule)"
  AR-->>SF: "requiresApproval=true, Approver=Elena Vance, SLA=15m, escalationChain"
  SF->>AD: "Stage SHA-256 digest-bound ApprovalRecord + HMAC-signed URLs"
  AD-->>W: "Dispatch channel receipt / configured webhook + 1-click Approve URL"
  SF-->>UI: "202 pending_approval + subscribe SSE /api/chat-approvals-stream"
  UI-->>C: "Live Pill: Pending Approval from Elena Vance"

  opt "SLA Escalation (Timer or Manual Trigger)"
    AD->>AD: "Promote along escalationChain + issue fresh signed callback"
    AD-->>UI: "SSE event: escalated"
  end

  W->>AD: "Approve via /admin/lineage, /admin/system, or HMAC Callback (Plane A)"
  AD->>SF: "Atomic claimForExecution + Verify SHA-256 Digest + Local Wealth Handler"
  SF-->>AD: "Approved and recorded locally (sfieldRunId + WriteAuditEntry; no bank settlement)"
  AD-->>UI: "SSE event: approved_executed"
  UI-->>C: "Live Pill flips to: Approved and recorded locally"
```

### Enforced Conservation Laws (Live in Code Today)

- **Conservation of Truth**: `sphoton` cards bind to verified `sfield` / `smass` results (`reuseVerifiedTurnResult`); drifted or missing bindings resolve to `unavailable` on compilation ([compiler.ts](file:///Users/ashokraj/Downloads/NextGen/packages/sphoton/compiler.ts#L189)) rather than invented numbers.
- **Conservation of Authority**: Under `authMode = "enforced"`, Plane B (`customer_idp`) receives `403 rbac_forbidden` on `/admin/*`, Vault APIs, and `approvals:decide`; dual-control writes reject self-approval; `authMode = "poc_demo"` cleanly disables checks for demos (`NODE_ENV=production` locks out `poc_demo` unless `PZN_ALLOW_POC_DEMO=true`).
- **Rollback & Vault-Scoped Secret Handling**:
  - **Rollback** ([system-config-store.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/system-config-store.ts#L301)): SQLite `rollback()` restores a target configuration entity's prior payload as a **new monotonic revision** in `system_entities` / `system_entity_revisions`, after which the runtime reloads its in-memory stores (`reloadAllControlPlaneStores`).
  - **Vault-Scoped Secrets**: `SecretVault` ([secret-vault.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/secret-vault.ts)) stores credentials encrypted (`AES-256-GCM`) in `system_secrets` separately from `system_entities`, while `exportTenantBundle()` copies `system_entities` payloads verbatim. Consequently, **credentials stored through the Secret Vault and referenced by ID (`secret://vault/<key>`)** are never written in plaintext into exported bundles.

---

# PART II — PROPOSED ARCHITECTURE (NOT YET BUILT)

> [!WARNING]
> **Proposed / Not Yet Implemented:** Everything in Part II is architectural design for upcoming phases. None of the active-card invalidation, `sfield.self.*` tension loops, mandatory config-change approval gates, external OIDC JWKS handshakes, Postgres RLS runtime wiring, or KMS adapters below exist in code yet (only a small UX-proposal seed exists in [ux-evolution.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/ux-evolution.ts)).

## Acceptance Test for "Self-Aware" *(Proposed Target Behavior)*

> [!TIP]
> **Concrete Falsifiable Acceptance Test:**
> Alice has a Portfolio card **already open** in Customer Chat showing **\$12,500** (`cashCents`) and the CTA **Explore investing options** (eligible because cash ≥ \$10,000). While her card is open, the upstream portfolio tool retires its `cashCents` field.
>
> - **What happens today** ([compiler.ts](file:///Users/ashokraj/Downloads/NextGen/packages/sphoton/compiler.ts#L189)): `sphoton` detects that contract mismatch only when it *next compiles* the card.
> - **What the proposed self-aware runtime must do**:
>   1. **Active-Card Detection & Withdrawal**: Immediately locate Alice's *already-open* card bound to the retired `cashCents` path, push a live invalidation withdrawing the affected figure (**\$12,500**) and dependent action (**Explore investing options**), and **reject any click** on the stale button server-side.
>   2. **Governed Self-Heal Proposal**: Draft a replacement `smass` mapping (e.g., mapping to the replacement field) and route it to the domain owner for approval.
>   3. **Live Re-Evaluation & In-Place Convergence**: Once the owner approves the new mapping, `sfield` reads Alice's portfolio again. If `smass` now reports **\$9,800** (below the \$10,000 investing-rule threshold), Alice's *same open card* updates in place to **\$9,800** and the **Explore investing options** prompt stays **off**.

---

## Track A — Reflexive Self-Awareness (`sfield.self.*` Autopoietic Loop) *(Proposed)*

1. **Homoiconic Self-Models (`sfield.self.*`) *(Proposed)***:
   - Expose the runtime's own control-plane graph, active-surface subscriptions, contract fingerprints, unmet chat prompts, and approval SLA metrics as live, queryable `smass` entities (`sfield.self.topology`, `sfield.self.drift`, `sfield.self.friction`, `sfield.self.governance`).
2. **Automated Field Tension Sensors *(Proposed)***:
   - **Drift Tension**: Upstream API schema changes breaking a contract fingerprint → push live invalidation to already-open `sphoton` cards, reject stale signed actions, and draft a migrated `smass` mapping.
   - **Data Tension**: Repeated multi-tool fallbacks or unmet attribute questions → draft a new `smass` virtual model / derived formula.
   - **UX Tension**: Repeated ad-hoc dynamic charts or edit patterns (expanding [ux-evolution.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/ux-evolution.ts)) → crystallize a verified `sphoton` layout.
   - **Governance Tension**: Chronic SLA escalations or rubber-stamp approvals → propose tuning `approval_resolver` thresholds or backup approvers.
3. **Mandatory Approval Gate for All Self-Generated & Admin Config Changes *(Proposed)***:
   - Validation, approvals, and revision history exist individually today, **but connecting them into a mandatory gate for every config change is proposed** — for example, today [system-copilot.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/system-copilot.ts#L209) publishes a custom `approval_resolver` rule directly via `systemConfig.upsert(...)` without requiring approval first.

```mermaid
flowchart LR
  subgraph LIVE["Live Runtime Signals (Exists Today)"]
    I1["Chat Turns & Fallbacks"]
    I2["Upstream API Schema Checks"]
    I3["Approval SLA & Decision Logs"]
  end

  subgraph PROPOSED_SELF["PROPOSED: Homoiconic Self-Models (sfield.self.*)"]
    M1["sfield.self.topology + Active Open Cards"]
    M2["sfield.self.drift"]
    M3["sfield.self.friction"]
    M4["sfield.self.governance"]
  end

  subgraph PROPOSED_TENSION["PROPOSED: Tension Detectors & Active Card Withdrawal"]
    T1["Data Tension -> Draft smass VDM"]
    T2["UX Tension -> Crystallize sphoton Card"]
    T3["Governance Tension -> Tune approval_resolver"]
    T4["Drift Tension -> Withdraw Open Card + Draft Mapping Heal"]
  end

  subgraph PROPOSED_GATE["Proposed approval flow using existing components"]
    EV["Eval & Contract Validation"]
    AP["approval.resolver.resolve + Mandatory Human Sign-Off"]
    REV["system_entity_revisions + Store Reload + Re-Evaluate Open Cards"]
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
  EV -.-> AP
  AP -.-> REV
```

## Track B — Live Pinned-Screen Freshness & Hybrid Coalesced Polling *(Proposed)*

- **What works today** ([pinned-cards-live.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/pinned-cards-live.ts), [http.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/http.ts#L1395)): Pinned cards record their inferred `sfield` tool refs and refresh **on demand** (`GET /api/pinned-cards?live=1` or `POST /api/pinned-cards/:id/refresh`). Open pinned screens do not auto-refresh or withdraw stale CTAs while idle.
- **Proposed 3-Tier Freshness Model (over one SSE stream per active pinned screen)**:
  1. **Tier 1 — Event-Driven Push (0 Polling)**: Internal `UPDATE` executions, approval completions, schema drift events, and external webhooks/CDC look up active subscribers keyed by `(tenantId, toolRef, MID / recordId)` and push instant `withdraw` or `update` SSE frames.
  2. **Tier 2 — Server-Coalesced TTL Polling (for legacy/cURL APIs without webhooks)**: Each `smass` model / `task_contract` declares `refreshMode` (`push_only | poll_when_visible | on_demand`) and `ttlSeconds`. The client pauses its SSE subscription when `document.visibilityState === "hidden"`. On the server, one shared poller deduplicates reads by `(tenantId, toolRef, MID / recordId)` (bounding load to at most `1 / ttlSeconds` regardless of open tabs), hashes the materialized result (`sha256`), and pushes an SSE frame **only when the data digest or rule eligibility changes**.
  3. **Tier 3 — Action-Time Freshness & Contract Guard**: Every signed CTA carries the card's compiled contract fingerprint, data digest, and freshness timestamp. Clicking a stale button between polls is rejected server-side (`409 stale_surface`) and returns the freshly re-evaluated card.

| Change Source | Proposed Delivery Mechanism | Upstream API Cost |
|---|---|---|
| Schema drift / owner-approved remapping | Instant SSE (`withdraw` affected fields/CTAs → re-evaluate in place) | `0` until remapped |
| Internal `UPDATE` / Approval / External Webhook | Instant SSE push on matching `(toolRef, MID)` | `1` read per affected subscriber |
| External API without webhooks | Visibility-aware SSE + server-coalesced TTL poller (diff-only push) | Max `1 / ttlSeconds` per active visible user |
| Stale click between polls | Server rejects (`409 stale_surface`) via signed contract/data digest + returns fresh card | `1` verification read on click |

## Track C — Enterprise Production Hardening *(Proposed)*

| Capability | Current State (Built Today) | Proposed Production Target (Not Yet Built) |
|---|---|---|
| **Identity Verification** | Local HS256 signed JWTs + Dual-Plane IdP config & live simulator ([identity-rbac.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/identity-rbac.ts)) | Live external OIDC/JWKS & SAML verification against Okta, Entra ID, Ping, Auth0, and Cognito |
| **Control-Plane Database** | SQLite `app.sqlite` (`system_entities`, `system_entity_revisions`, `system_secrets`) with Postgres-compatible DDL | Production PostgreSQL adapter with database-enforced `tenant_id` Row-Level Security (RLS) |
| **Secret Vault Master Key** | Local AES-256-GCM with `PZN_VAULT_MASTER_KEY` env / `0600` local key file ([secret-vault.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/secret-vault.ts)) | Pluggable AWS KMS, HashiCorp Vault, GCP Secret Manager, and Azure Key Vault providers |
| **Wealth Funding Execution** | Local handler records approval, run ID, and write audit ([capability-lineage.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/capability-lineage.ts#L1021)) | External core-banking / transfer rail returning cryptographic settlement receipt confirming funds movement |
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
| `sphoton` Compile-Time Contract Compatibility Check (`incompatible_contract`) | **Built & Verified** | [compiler.ts](file:///Users/ashokraj/Downloads/NextGen/packages/sphoton/compiler.ts#L189) |
| `UX → Data Model → Tools` Lineage & Dynamic UI LLM Mutability Prompt | **Built & Verified** | [capability-lineage.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/capability-lineage.ts), [ui-layout-generator.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/ui-layout-generator.ts) |
| Customer Chat Inline Action Controls + Live SSE Approval Status | **Built & Verified** | [inline-governed-edit.tsx](file:///Users/ashokraj/Downloads/NextGen/apps/web/inline-governed-edit.tsx), [surface.tsx](file:///Users/ashokraj/Downloads/NextGen/apps/web/surface.tsx) |
| Pinned Live Cards (Pull-on-Demand Refresh via `sfield` Tool Refs) | **Built & Verified** | [pinned-cards-live.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/pinned-cards-live.ts), [http.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/http.ts#L1395) |
| Unified `system` DB Schema, New-Revision Rollback + Store Reload, SHA-256 Bundles, Compound Copilot | **Built & Verified** | [system-config-store.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/system-config-store.ts#L301), [system-copilot.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/system-copilot.ts) |
| Approver Resolver Tool, HMAC-Signed Callbacks, SLA Escalation, Local Wealth Audit Handler | **Local / Mockable** | [approval-dispatcher.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/approval-dispatcher.ts), [capability-lineage.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/capability-lineage.ts#L1021) |
| Dual-Plane Identity (`workforce_sso` + `customer_idp`), RBAC, 1-Click POC Switch | **Local / Mockable** | [identity-rbac.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/identity-rbac.ts), [identity-vault-studio.tsx](file:///Users/ashokraj/Downloads/NextGen/apps/web/identity-vault-studio.tsx) |
| AES-256-GCM Secret Vault (for credentials stored via Vault & referenced by `secret://vault/<key>`) | **Local / Mockable** | [secret-vault.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/secret-vault.ts) |
| UX Evolution Proposal Scanner (UX-only seed) | **Built (Seed Only)** | [ux-evolution.ts](file:///Users/ashokraj/Downloads/NextGen/apps/server/ux-evolution.ts) |
| Active Open-Card Withdrawal & Live Re-Evaluation on Schema Drift (Self-Aware Acceptance Test) | **Proposed** | Not yet implemented |
| Hybrid Pinned-Screen SSE Push + Visibility-Aware Server-Coalesced TTL Polling + `409 stale_surface` Guard | **Proposed** | Not yet implemented |
| `sfield.self.*` Homoiconic Self-Models, Tension Engine, & Mandatory Config Approval Gate | **Proposed** | Not yet implemented |
| Live External OIDC/JWKS, Postgres RLS, Cloud KMS, Bank Settlement Rail, Distributed SSE, GitOps | **Proposed** | Not yet implemented |

---

# PART IV — PATENT CLAIM ANCHORS (TAGGED BY REDUCTION-TO-PRACTICE STATUS)

1. **Mutability-Constrained Verified Dynamic UI Synthesis** *(Reduced to Practice Today)*: Compiling a live `UX ↔ Data Model ↔ SELECT/UPDATE Tool` mutability manifest distinguishing read-only facts from separate action inputs / updatable fields, injecting it into an LLM UI generator, deterministically verifying turn-scoped tool provenance (`reuseVerifiedTurnResult`), and rendering read-only facts separately from approval-gated action controls.
2. **Tool-Resolved, Digest-Bound Cross-Plane Approval Protocol** *(Reduced to Practice Today)*: Dynamically resolving approvers via a pluggable tool call (`approval.resolver.resolve`) with risk & UX metadata, binding proposed mutations to SHA-256 digests + single-claim execution locks + HMAC-signed stateless callbacks + SLA escalation across isolated Workforce (Plane A) and External Customer (Plane B) identity planes with real-time SSE UI convergence.
3. **Zero-`eval` Virtual Data Model Compilation with 1× Turn-Scoped Caching & Compile-Time Contract Drift Detection** *(Reduced to Practice Today)*: Dual Flatten + 1:N relational unnesting from heterogeneous tool schemas into live agent tools shared across UI, dynamic policy glossaries, MCP, and A2A with contract-fingerprint drift detection.
4. **Vault-Scoped Control-Plane Versioning & Reflexive Open-Card Self-Healing** *(New-revision SQLite rollback, store reload, and vault-referenced bundle export Reduced to Practice Today; active open-card withdrawal, stale-action rejection, `sfield.self.*` tension engine, and mandatory config approval gate Proposed)*: Unifying control-plane entities in versioned tenant records while keeping vault-managed credentials referenced by ID, extended with live active-card invalidation and re-evaluation when upstream tool schemas drift and owner-approved remappings take effect.
