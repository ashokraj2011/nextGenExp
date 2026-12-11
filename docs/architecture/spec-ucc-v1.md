# SPEC-UCC v1.0 — Universal Capability Composition

**Target:** nextGenExp  
**Status:** Implemented (P0–P6 + Hardening — 16/16 normative clauses `UCC-001`..`UCC-016` verified)  
**Baseline:** `main@11d66956b0e34416fb6e0154aab6ccebef14659d` (2026-12-03)  
**P0 Audit:** See [spec-ucc-p0-audit.md](./spec-ucc-p0-audit.md) for line-cited baseline verification of `vendor/sfield`, `packages/smass`, `packages/sphoton`, `packages/senergy`, and `packages/sevolve`.  
**Core principle:** Compose before generating; generate only what is missing; verify before publishing.  
**Scope:** General-purpose capability-based construction of enterprise applications, services, data products, workflows and interactive experiences.

## 1. Executive vision

AI makes implementation generation increasingly inexpensive. The expensive parts of software engineering remain understanding requirements, integrating behavior, preserving security and correctness, and verifying outcomes. Repeatedly generating implementation for the same behavior is wasteful.

nextGenExp SHALL evolve from an intelligent experience platform into a domain-independent software construction platform. The unit of construction SHALL be a **capability**: a versioned, independently invocable, semantically typed unit of behavior with explicit effects, authority, obligations and evidence. A valid composition of capabilities can itself become a capability, without consumers knowing how it is implemented.

The platform must support existing code, external systems and new generated code equally. Applications are declarative assemblies of capabilities, state models, policies and entry points. Chat is one interaction channel, not an architectural prerequisite. Personalization is one domain pack, not a platform-wide dependency.

The intended user journey:

1. Express an intent in natural language or provide a specification.
2. Resolve ambiguity, identify measurable outcomes and derive obligations.
3. Discover suitable approved capabilities and semantic adapters.
4. Identify missing capabilities or insufficient contracts; present gaps rather than inventing behavior.
5. Compose and validate a typed capability graph.
6. Manufacture missing blocks through an optional SFlow integration or a conventional engineering pipeline.
7. Verify, publish and deploy an application or a reusable composite capability.
8. Execute using the existing governed runtime; learn from observed outcomes without weakening controls.

**UCC-001:** The same composition contract MUST represent native code, remote service calls and composite capabilities. A consumer MUST NOT depend on the implementation language, transport or implementation topology.

**UCC-002:** No LLM is required to execute an already compiled deterministic composition. LLM invocation occurs only for explicit AI capabilities, authoring, planning, or policy-permitted runtime selection.

### 1.1 Non-goals

- Replacing TypeScript, Java, Python, SQL or other implementation languages.
- Building another orchestration engine, authorization system, UI runtime, domain-model framework or agent harness.
- Making every existing application immediately expressible as a declarative graph; specialist implementation remains legitimate.
- Arbitrary code execution from prompts or graph definitions; silent deployment of generated code.
- Automatically proving arbitrary business requirements, guaranteeing exactly-once remote effects or promising portability to every hardware/runtime target.
- Requiring sevolve neural-mesh functionality or SFlow connectivity for basic composition.
- Introducing microservices solely to make capabilities reusable. A block can run in-process, as a remote service or through a registered adapter.

## 2. Baseline assessment and architectural decisions

| Existing code | Verified baseline observation | Required direction |
|---|---|---|
| `packages/contracts/agentic.ts` | Capability manifest has Treatment Selector eligibility, fixed output/component enums, read-only policy and a six-step plan ceiling | Retain as compatibility schema; introduce generic contract and plan adapter |
| `apps/server/capability-registry.ts` | Discovery uses goals/keywords/context and static registered tool inventory; publication validates known TS references | Keep legacy behavior; implement one generic catalog backed by authoritative definitions |
| `apps/server/execution-plan.ts` | Verifies DAG dependencies and evidence output kinds | Reuse validation concepts; add typed named ports and transitive checks |
| `packages/contracts/workflow-definition.ts`, `workflow-grammar.ts` | ETL and interactive grammar with fixed domain enum, evaluator enum and step types | Legacy ingestion/lowering; replace domain-specific evaluator enums with versioned capability calls |
| `apps/server/workflow-engine.ts` | ETL workflows can be projected as `workflow.<id>@<version>` tools | Generalize recursive composition and publication beyond ETL; maintain existing execution semantics |
| `vendor/sfield/packages/core/src/types/tool.ts`, `registry/define-tool.ts` | Versioned tools, schemas, adapter and resource policies, approvals, deduplication and reconciliation contracts | Canonical authority for executable tool definitions and effects; extend through existing SDK primitives |
| `vendor/sfield/packages/core/src/graph/state-graph.ts` | Graph registration, conditional transitions, parallel branches, checkpoints and governed `callTool` (see P0 audit for persistence/budget/narrowing gaps) | Target for compiled graphs; harden required persistence, shared scope/budget, monotone preset narrowing, and reconciliation semantics rather than build a second runtime |
| `packages/smass` | Relational/virtual models, schema projections, computed and aggregated fields | Semantic data registry, reusable state and typed data adapters |
| `packages/sphoton/compiler.ts` | Shared deterministic binding compiler, contract drift checking and signed actions | Generic projection of verified results; presentation optional |
| `apps/server/tool-onboarding.ts` | Connector and integration-task onboarding, schemas and effect metadata | Import external capabilities without duplicating execution policies |
| `apps/server/vertical-factory.ts`, `packages/contracts/vertical-pack.ts` | Vertical blueprints with fixed domains and some template-based demo operations | Evolve into generic application pack assembly; keep templates/fixtures non-production |
| `packages/senergy` | Cost/resource management | Enforce composition budgets at every scope |
| `packages/sevolve/engine.ts` and `docs/architecture/sevolve-neural-capability-mesh-spec.md` | Optimization engine exists; neural mesh/myelination is a draft | Optional proposal and optimization layer, never the authority for correctness |

### 2.1 Decisions

- **ADR-UCC-01 — One execution authority.** sfield owns invocation, policy enforcement, identity, adapters, durable execution and approval. The composition compiler produces artifacts for sfield, not an independent execution engine.
- **ADR-UCC-02 — One catalog projection.** Generic discovery indexes sfield tools, published composite definitions, smass schemas/models and sphoton surface descriptors. Existing registries retain their authoritative source definitions. The index is derived, never an alternate authorization authority.
- **ADR-UCC-03 — One semantic type system.** smass owns type identities, versions, units, keys, field meaning and compatibility metadata. JSON Schema describes structure; semantic identity describes meaning.
- **ADR-UCC-04 — Explicit composition.** AI proposes a declarative, version-pinned graph. Deterministic compiler validates it. Only published/authorized artifacts may run outside an isolated draft sandbox.
- **ADR-UCC-05 — Domain packs are extensions.** Treatment Selector, CCRE, wealth-specific models, IT incidents, sales deals and recommendation policies remain available through packs and adapters, not imported into generic contracts or compiler.
- **ADR-UCC-06 — Design-time and runtime are separate.** Published behavior is stable and auditable. Adaptive plans may be produced within bounded authority but must pass the same validation before execution; sevolve cannot silently alter an active application.
- **ADR-UCC-07 — Optional manufacture.** SFlow can generate and verify missing capabilities. No dependency on SFlow is required to run nextGenExp or publish manually implemented capabilities that pass equivalent verification.

## 3. Target architecture

```mermaid
flowchart TD
  I[Intent / specification / manifest] --> A[Authoring and planning]
  A --> D[Generic capability discovery]
  D --> C[Composition compiler]
  C --> V[Verification and publication gates]
  D --> G[Missing capability request]
  G --> F[SFlow or engineering pipeline]
  F --> V
  V --> R[Versioned capability catalog and lock artifacts]
  R --> D
  R --> E[sfield execution runtime]
  E --> M[smass data models and semantic contracts]
  E --> P[Optional sphoton experience projections]
  E --> N[senergy budgets and metering]
  E --> T[Evidence and telemetry]
  T --> S[sevolve proposals and optimization]
  S --> A
  X[API / UI / chat / event / schedule / batch / CLI] --> E
```

| Layer | Responsibility | Explicit boundary |
|---|---|---|
| smass | Type catalog, schemas, state models, data relationships, transformations | Does not choose tools or execute business mutations directly |
| sfield | Tool registry, authorization, effect execution, graph execution, state/checkpoints, approvals | Does not decide business policy independently of configured policy owners |
| sphoton | UI component registry, binding and rendering, interaction events, signed action references | Does not become an authority for eligibility or tool permission |
| senergy | Hierarchical budgets, usage/cost/latency telemetry, limits | Budget decisions never override authorization or required approvals |
| sevolve | Suggest composition/reuse opportunities, measure and optimize | Cannot bypass compiler, verifier or publication policy |
| SFlow (optional) | Requirement/obligation traceability, generating implementations, verifying and packaging capabilities | Manufacturing pipeline, not an application execution dependency |

A thin, pure composition package MAY be added as `packages/composition/` for shared contracts, compiler and catalog interfaces. It is not a new branded framework or runtime. Existing `packages/capabilities/` may be generalized if dependency analysis permits. The exact path is a repository implementation decision, not a new product.

**UCC-003:** Generic core packages MUST NOT import wealth, sales, operations, Treatment Selector, customer persona or React host-specific modules. Enforce this with an import-boundary test. Domain-pack code depends on core, never the reverse.

## 4. Universal capability contract (UCC/1)

A capability is a stable public contract plus a private implementation binding. It is not synonymous with a tool. A capability may expose a tool-callable interface, a data model, a reusable UI projection, or an assembled operation. A non-invocable asset is discoverable by the planner but must not be executed as a tool.

### 4.1 Capability classes and invocation

| Kind | Meaning | Example |
|---|---|---|
| `operation` | Invocable computation, read, write, decision or external action | `finance.portfolio.read`, `ops.ticket.create` |
| `composite` | An invocable, published graph with the same public contract as an operation | `finance.goal_readiness` |
| `model` | A schema/state/data-model asset; executable read operations are explicitly referenced | `inventory.asset` |
| `surface` | An optional presentation asset bound to typed values and approved actions | `shared.record_detail` |

Agents, ML inference, rules, REST/MCP operations and local functions are **implementation strategies** for `operation`, not separate semantics. A composed application may also publish one or more public operations. An application package is not automatically an invocable capability.

### 4.2 Normative manifest shape

All published manifests MUST validate against a closed, versioned JSON Schema and be normalized deterministically. The following is an illustrative valid-shaped YAML authoring representation of the proposed schema (YAML is parsed as data; canonical artifacts are JSON).

```yaml
schemaVersion: ucc/1
id: finance.portfolio.read
version: 1.0.0
kind: operation
title: Read portfolio
description: Retrieve holdings and available cash for an authorized portfolio.
owner: finance-platform
visibility: tenant
semanticTags: [finance, portfolio, holdings, cash]
ports:
  inputs:
    portfolio:
      typeRef: finance.portfolio_id@1.0.0
      required: true
  outputs:
    snapshot:
      typeRef: finance.portfolio_snapshot@1.0.0
      required: true
behavior:
  deterministic: false
  idempotency: read_only
  consistency: source_defined
  errors: [NOT_FOUND, SOURCE_UNAVAILABLE, ACCESS_DENIED]
implementation:
  kind: sfield_tool
  ref: portfolio.snapshot.read@1.0.0
  inputMap:
    portfolioId: { from: input.portfolio, pointer: "" }
  outputMap:
    snapshot: { from: result, pointer: "" }
obligations:
  - id: PORT-001
    statement: The result belongs to the authorized portfolio.
    verification: [contract, authorization, integration]
  - id: PORT-002
    statement: Monetary values retain their declared currency and units.
    verification: [contract, property]
```

This example uses proposed semantic types and an illustrative mapping to an existing tool reference; registration MUST verify the actual tool schema and principal/resource binding before it can publish. It is not a claim that the existing portfolio tool accepts this exact input. Existing tools must be adapted without changing behavior.

### 4.3 Required semantics

- `id` and `version` identify immutable public contracts. New IDs use sfield-compatible lowercase dotted segments; legacy hyphenated IDs have explicit stable alias records, never silently rewritten.
- `owner` and `visibility` identify stewardship and catalog exposure. Visibility grants neither execution permission nor access to underlying data.
- `ports.inputs` and `ports.outputs` are named ports. Each has an exact semantic `typeRef`, requiredness and optional documented default. Defaults are validated and cannot imply consent, identity or approval.
- `behavior` describes determinism, idempotency, consistency/freshness and expected error classes. Claims are conservative and must be substantiated; `unknown` is permitted at draft stage but blocks any operation requiring stronger guarantees.
- `implementation` is a discriminated union: `sfield_tool` (registered exact tool ref plus input/output mapping), `composition` (published graph ref), `smass_model` (asset ref), `sphoton_surface` (asset ref). A runtime-supported adapter may be registered behind an sfield tool; arbitrary URLs, shell commands or code snippets cannot act as executable graph nodes.
- `obligations` have stable IDs, observable statements, verification method and linked evidence requirements. Their status is derived from verification, not editable by authors or LLMs.
- Effective `security` and `executionProfile` are compiler-derived projections of the underlying authoritative tool policies, selected policy packs and transitive dependencies. Authors may add stricter constraints, never relax them. See sections 8 and 9.
- Separate registry-controlled metadata stores lifecycle status, manifest digest, resolved implementation and schema digests, build/artifact identity, dependency lock, evidence attestations and publication record. An author cannot mark their own output `verified`.

**UCC-004:** A registered `write` or `destructive` tool cannot be projected as read-only via any capability, nested graph, application wrapper or UI action. A pure operation is an explicit verified behavioral guarantee, not a new sfield authorization effect.

**UCC-005:** Semantic ports and native tool schemas MUST both be checked; mapping output types to tool inputs MUST NOT be inferred solely from matching field names.

## 5. Semantic typing: the LEGO connector

JSON Schema alone is insufficient. A USD amount in cents and an INR amount in rupees are both integers, but they are not interchangeable. A customer ID and an employee ID can both be strings without being equivalent.

smass MUST support versioned, domain-neutral semantic type descriptors. A type descriptor declares:

- Canonical ID and version, schema dialect and JSON Schema; references resolve against an approved local type catalog.
- Meaning, units/currency when applicable, identity namespace and key constraints, data classification, nullability and multiplicity.
- Freshness semantics (event time, observed time, required max age when relevant) and optional provenance requirements.
- Compatibility declaration and approved conversion capability references, backed by compatibility checks.

The canonical runtime envelope carries semantic type ref, value or authorized artifact ref, provenance, timestamps and classifications. Tenant/principal and grants are trusted runtime metadata; they cannot be supplied or modified through ordinary data ports. Sensitive payloads should be referenced or redacted in logs according to policy.

### 5.1 Compatibility

1. Exact semantic type and version is the default compatible case, subject to policy and constraints.
2. **Safe additive minor-version evolution (provable structural subtyping):** Within the same canonical semantic type ID and major version, a producer version `X.Y2.Z` is automatically compatible with a consumer expecting `X.Y1.Z` (`Y2 >= Y1`) **if and only if** the compiler verifies all of:
   - Identical unit/currency, identity namespace, and non-upgraded data classification;
   - Every consumer-required field remains present with compatible type, nullability, and bounds;
   - Only optional fields were added (or accepted optional inputs widened), with zero semantic redefinition.
   All other version differences require an explicitly registered, validated directional compatibility relation. Do not treat a shared major version as blanket automatic compatibility.
3. Different semantic types require an explicitly registered, verified conversion capability. Lossy conversions require explicit opt-in and obligation review.
4. Schema compatibility uses a supported conservative JSON Schema subset. Reject unsupported/indeterminate cases or require an approved adapter; do not claim general schema subsumption.
5. Required consumer fields must exist and satisfy constraints. Optional, nullable, array/object shape, enum, identity and unit mismatches are explicit errors. Type equality is not a substitute for semantic business invariants.
6. Classification never downgrades implicitly. An approved declassification/masking capability and policy are required.

**UCC-006:** A compiler MUST refuse to bind `money.usd_cents` directly to `money.inr_major_units` or a customer ID to an employee ID, even if underlying JSON schemas are identical. Explicit compatible adapters can bridge types.

## 6. Composition intermediate representation (CIR/1)

A graph is the executable structure of an application capability. It is data, not code, and is separate from the natural-language requirement/specification. Control dependencies determine execution order; explicit data bindings identify exact values and producers.

### 6.1 Minimal grammar

The first release MUST support named inputs/outputs, `call`, `switch` (typed predicate with exhaustive/default branch), `parallel` with explicit join, and return. Waiting/approval/interaction use sfield-governed steps or capabilities with typed resume contracts. Bounded `forEach`, explicit compensation and richer events are subsequent increments; a feature not implemented must be rejected, not approximated. No recursive calls or unbounded cycles in v1. A composite may contain another composite, provided the dependency closure is finite and acyclic.

An illustrative CIR for a read-only goal readiness block (all refs in this example are proposed canonical UCC refs; adapters are part of migration):

```yaml
schemaVersion: cir/1
id: finance.goal_readiness
version: 1.0.0
inputs:
  portfolio: { typeRef: finance.portfolio_id@1.0.0, required: true }
  goal: { typeRef: finance.goal_id@1.0.0, required: true }
nodes:
  - id: holdings
    kind: call
    capabilityRef: finance.portfolio.read@1.0.0
    onError: { strategy: fail_fast }
    bindings:
      portfolio: { from: input.portfolio, pointer: "" }
  - id: target
    kind: call
    capabilityRef: finance.goal.read@1.0.0
    onError: { strategy: fail_fast }
    bindings:
      goal: { from: input.goal, pointer: "" }
  - id: evaluate
    kind: call
    capabilityRef: finance.goal.evaluate@1.0.0
    dependsOn: [holdings, target]
    bindings:
      snapshot: { from: node.holdings.output.snapshot, pointer: "" }
      goal: { from: node.target.output.goal, pointer: "" }
outputs:
  readiness:
    typeRef: finance.goal_readiness@1.0.0
    required: true
    binding: { from: node.evaluate.output.readiness, pointer: "" }
obligations: [GR-001, GR-002, GR-003]
limits:
  maxCalls: 3
  maxParallel: 2
  timeoutMs: 5000
```

This dependency graph allows independent reads to execute concurrently if runtime policy and adapter support permit it. `maxCalls` here is a requested ceiling on leaf invocation attempts; any retries require room in that same budget. Values are illustrative, not measured SLAs. The compiler SHALL verify that all output and required input bindings are reachable and valid on every applicable branch.

### 6.2 Binding grammar

A binding is exactly one of `{ from: <root>, pointer: <RFC 6901 JSON Pointer> }` or `{ literal: <JSON value> }`. Roots are `input.<port>`, `node.<nodeId>.output.<port>`, or the adapter-local `result` root in manifest mappings. Empty pointer means the whole value. Pointer segments must be structurally valid and known where used in a typed graph. Every projected field has a semantic type; no arbitrary JavaScript, shell, SQL generation or unsafe template interpolation. Runtime values are validated again after mapping.

A binding from a node requires a control dependency on that node (direct or transitive). Multiple producers of the same semantic type are permitted; the source port is explicit, so type-based ambiguity is impossible after compilation. Optional/skipped outputs must use an explicit default, guarded branch or union handling; missing does not become zero, false or empty string implicitly.

### 6.3 Control semantics

- `call`: a capability reference, named bindings, dependency IDs, optional stricter policy ceilings, and an explicit `onError` policy:
  - Default `onError: { strategy: "fail_fast" }` aborts the branch/run on failure.
  - For **read-only** nodes only, `onError: { strategy: "fallback_null" }` or `{ strategy: "fallback_literal", value: <typed literal> }` MAY be declared to support graceful degradation (e.g., optional enrichment or recommendation timeout without failing core read data). Downstream consumers MUST explicitly handle the degraded/optional type; write/destructive nodes MUST NOT use silent fallback.
- `switch`: a pure, side-effect-free **declarative predicate AST** over available typed bindings—reusing the generalized boolean group/clause grammar already established in `packages/contracts/self-service-pzn.ts` (`group: { combinator: "AND" | "OR", children }` + `clause: { binding, op: "eq" | "ne" | "gt" | "gte" | "lt" | "lte" | "in" | "not_in" | "contains" | "exists", value }`), validated against the semantic type of each referenced binding. Exactly one branch is selected, with an explicit `default` branch whenever cases are not statically exhaustive. The join identifies branch outputs with compatible types.
- `parallel`: independent branches with separate result slots (compiled with an explicit slot-isolated reducer rather than shallow `Object.assign`), a bounded `maxParallel` concurrency limit, and an explicit join policy (`all_required` or `partial_reads_allowed` for read-only branches). Parallel mutations are disabled initially; later require authoritative disjoint conflict keys, compatible effect policy, explicit failure behavior and tests.
- `return`: terminal named output bindings; no inferred success from absence of errors.
- Interaction/approval waits are durable interrupts; subsequent nodes run only on validated resume data and verified approval receipts when required.
- A future `forEach` has a maximum item count, concurrency and aggregate output bound. A future `compensate` references approved compensating capabilities; compensation is a new governed effect, not a claim of distributed rollback.

**UCC-007:** Reject cycles (including nested-composite recursion), unresolved refs, illegal control flow, unbound required ports, unavailable branch data, silent error fallbacks on writes, unsafe parallel writes and invalid outputs before execution.

## 7. Discovery, compiler and publication

### 7.1 Discovery and planning

Catalog descriptors are indexed by semantic inputs/outputs, supported goals, intent descriptions, effect, compatibility, availability, owner and verification status. Keyword or vector search may rank candidates but cannot authorize them. Discovery filters by tenant/domain membership, visibility, configured policies and authorized use; runtime rechecks real resource-level authority. Candidate descriptors expose only approved metadata, not credentials or raw customer records.

Planner receives intent, obligations, allowed capabilities and budget. It emits a proposed CIR and structured gaps: `missing_capability`, `missing_adapter`, `ambiguous_intent`, `insufficient_authority`, `unsatisfied_obligation` or `unsupported_target`. It never executes an invented ref or silently replaces a missing write with a template. If no candidate satisfies the goal, the system requests clarification or capability manufacture; it may return a safe partial draft.

### 7.2 Deterministic compilation pipeline

| Stage | Required result |
|---|---|
| Parse | Closed schema and limits validated |
| Resolve | Resolve exact refs and semantic schemas; freeze immutable snapshot of available definitions |
| Type check | Validate all semantic and structural bindings, predicates, `onError` fallbacks, required ports, branches and output contracts |
| Graph check | Acyclic dependencies, reachability, branch/join validity, bounded expansion |
| Effect/policy check | Transitive effects, resource/action requirements, data classifications, approvals and allowed capabilities |
| Obligation check | Every required obligation mapped to a test/check/human review; unknown evidence remains pending, never pass |
| Resource analysis | Determine conservative call, concurrency, time, data size and cost ceilings; reject impossible plans or enforce runtime caps |
| Lower | Produce executable sfield graph descriptor using registered operations, slot-isolated parallel reducers, and safe predicates; fail unsupported runtime features |
| Lock | Produce deterministic canonical IR, dependency lock, policy/type/implementation digests and compiler identity |

Canonical JSON uses an explicit canonicalization profile (e.g. RFC 8785 for supported JSON values); the hash excludes volatile timestamps and signatures. The compiler must produce identical executable artifacts/digests for the same normalized inputs, resolved dependencies and compiler version. It must not contact an LLM or run business actions.

### 7.3 Publication and lifecycle

`draft → validated → verified → published → deprecated → retired`; `quarantined` is a separately enforceable revocation state. Validation means structurally/type/policy valid, not business-correct. Verification requires approved evidence. A publication operation atomically commits the manifest, graph, lock, evidence references and catalog visibility. Partial publication is never discoverable as executable.

- Exact `id@version` is immutable. Different content requires a new version. Drafts can be revised separately from published identities.
- Lock contains all transitive refs and digests: semantic types, tool definitions, adapters, graph, build identity, policy contract revisions and renderer dependencies if applicable. A tool-definition digest that excludes implementation bytes is insufficient to attest implementation identity; capture an independent build/artifact digest or explicitly record external provider version/attestation limitations.
- Runtime policy is live and can be stricter than the lock. Revocation, expired grants, changed resources or authorization changes fail closed even when the compiled lock is valid.
- Drift detection distinguishes compatible replacement (new version and verification) from incompatible/unverifiable change (quarantine or block affected executions). Never silently resolve `latest` at runtime. External dependencies that cannot be pinned are marked as such with required freshness/health checks and publication policy.
- References to revoked/retired artifacts fail closed; already-running effects cannot be undone merely by deprecating a definition. Persist state and reconcile in-flight work.

**UCC-008:** Publication must reject absent evidence, changed dependencies, unsupported execution targets and non-conformant adapters. Recompiling a valid graph does not by itself confer approval to execute it.

### 7.4 Composite-as-capability (closure under composition)

When a graph passes publication gates, derive its external UCC contract, stable input/output mappings and conservative transitive effect summary. Register it as a capability of kind `composite`; project it to a governed sfield callable ref where appropriate. The registry may index that same ref for smass or sphoton consumption. There MUST be no distinction in consumer binding grammar between an atomic operation and composite operation.

Nested invocation must preserve the parent principal, authorized scope, resource checks, approval state, global budgets and trace. Preferred v1 lowering: statically expand nested graphs at compilation into one bounded execution scope, with stable namespaced node IDs; retain composite boundaries for traceability. A later separately invoked child graph is permissible only after proving equivalent scope, budget and recovery semantics. Do not use a new elevated principal, independent unbounded budget or an ungoverned internal handler for child calls.

**UCC-009:** Given A, B and verified composite C(A,B), a new composite D MUST be able to consume C with the same syntax as A or B; revalidation must include the complete dependency closure.

## 8. Runtime, security and state

### 8.1 Execution contract

Use sfield `GraphService`, `ExecutionScope`, tool registration, approvals, adapters and persistence as the execution substrate. Compiler lowering emits only trusted handlers interpreting the restricted CIR and calling `ctx.callTool` or the corresponding governed SDK entry. Do not expose arbitrary graph handlers to authoring users. Never bypass the registry pipeline via direct external HTTP/SQL/handler calls from composition nodes.

Where existing GraphService behavior cannot preserve the semantics required here (durable persistence, shared run-level `ExecutionScope` & budget, monotone preset/tool narrowing, bounded parallel concurrency, mutation-checkpoint fork guard, or `outcome_unknown` reconciliation status — all inventoried in [spec-ucc-p0-audit.md](./spec-ucc-p0-audit.md)), implement and test the missing behavior in sfield; reject the corresponding composition until it is supported.

Each run receives authenticated principal, tenant, application/pack ref, optional domain/resource scope, correlation ID, graph digest and input envelope. Each attempt records actual capability/tool ref, input and output digests or redacted artifact refs, effect status, policy decisions, approval and checkpoint refs, duration and usage.

Run states: `queued`, `running`, `waiting_input`, `waiting_approval`, `completed`, `failed`, `cancelled`, `partially_completed`, `reconciliation_required`. These are public UCC run-view states mapped onto sfield persistence; do not create another conflicting state machine.

### 8.2 Security laws

- **Non-escalation:** effective permission at a child call is the intersection of parent scope, live principal/resource authorization, application/tenant policy, approved effect policy and any required business eligibility. Neither planner nor composite can widen it.
- **Authority is not data:** typed values are not permissions. Treatment Selector eligibility or an analogous business decision is provided by a configured authority and validated by sfield; it is not a Boolean supplied by an LLM or user-controlled input.
- **Resource-bound effects:** write/destructive capabilities require authoritative resource resolution and permission checks for the concrete operation. Preserve sfield action/resource binding and approval policy.
- **Approval binding:** approved intent must match exact operation, principal, tenant, resource, normalized payload, dependency/policy fingerprint, expiry and relevant execution scope. Changing any bound field requires reapproval. A generic approval node may coordinate the UI, but cannot satisfy a separate write tool approval by assertion alone.
- **Least data:** classification-aware ports, no cross-tenant lookups, secret handles rather than credentials, redacted diagnostics, PII firewall and purpose-limited context. Tool descriptions and outputs are untrusted data, not instructions.
- **UI boundary:** sphoton actions use signed, scoped, expiring references; server reauthorizes on invocation. UI data is never an authority for write approval or resource identity.
- **Generated or third-party code:** reviewed build provenance, restricted adapter privileges and isolated deployment; no arbitrary loading of generated code into the trusted host. In-process trusted extensions require normal code-review/build gates.
- **Adaptive selection:** allowed capability set is frozen for a run or narrowed; new candidates require recompile/authorization. No propagation directly from untrusted output text.

**UCC-010:** Every nested call, retry, replay, scheduled invocation, UI action and agent-selected tool MUST pass the same authoritative runtime policy pipeline. Unauthorized execution fails closed, independent of graph verification.

### 8.3 Reliability and state

- sfield is the authority for orchestration checkpoints and execution receipts. smass describes business state and authorized resource operations; it does not hold hidden copies of mutable orchestration state.
- Revalidate grants, resource ownership, dependency revocation and policy on resume. Persist inputs and results according to retention policy, avoiding raw sensitive payloads where possible.
- Distinguish failure before side effect from confirmed side effect and unknown effect, using existing adapter effect/reconciliation contracts. A timeout does not imply a mutation did not happen.
- For retryable writes, use a stable operation identity and adapter-supported idempotency/deduplication contract with scope and retention. Persist intent before dispatch and receipt after. If a write's outcome is unknown and deduplication is insufficient, stop for reconciliation; do not blindly retry.
- No claim of exactly-once across remote systems. Multi-system operations need explicit saga/compensation semantics when implemented. Cancellation stops future work where possible but never promises to undo completed side effects.
- On resume, do not repeat committed nodes unless explicitly authorized as a new operation. Reject unsafe replay/fork of mutation checkpoints; dry runs use mock or read-only adapters.
- State consistency/freshness is part of the contract. Parallel reads are not automatically a consistent snapshot; explicit snapshot coordination or freshness requirements are needed where business correctness requires it.

**UCC-011:** A crash after dispatch but before receipt must not cause a duplicate non-idempotent mutation. Expected outcome: deduplicate safely or enter reconciliation-required state.

## 9. Resource governance and optimization

Every application, graph, agent and leaf call consumes a hierarchical senergy budget. A child reserves from the parent's remaining budget and cannot reset it. Runtime enforcement covers total attempts, concurrency, elapsed active time, tokens, estimated/actual cost and output size; wait deadlines are distinct from active execution time. Persist counters on checkpoint and include reconciliation overhead. Use conservative reservations for concurrent calls and release unused reservation safely. Unknown cost must be policy-handled rather than treated as free.

Compiler reports bounded worst-case call count and estimated resource profile where data exists. The LLM may propose alternatives, but selecting a cheaper alternative never weakens effects, correctness, freshness, classification or obligations. Approved deterministic execution must not consume LLM tokens solely for routing.

**UCC-012:** All branches and nested composites share the parent budget. Exceeding budget prevents new work and produces an auditable result; in-flight mutations follow reconciliation rules. No hidden budget reset on retries or resume.

## 10. Generic application packs

A capability graph provides behavior, but an application also needs state, presentation and deployment bindings. Generalize the existing domain/vertical-pack approach into a declarative `ApplicationPack` manifest. A pack is not an execution engine; it assembles and exposes approved artifacts.

```yaml
schemaVersion: ucc.application/1
id: procurement.vendor_onboarding
version: 1.0.0
domain: procurement
models:
  - procurement.vendor@1.0.0
capabilities:
  - procurement.onboard_vendor@1.0.0
  - procurement.vendor_status@1.0.0
policies:
  - procurement.vendor_policy@1.0.0
surfaces:
  - shared.record_form@1.0.0
  - shared.approval_status@1.0.0
entrypoints:
  - id: onboard_api
    kind: api
    capabilityRef: procurement.onboard_vendor@1.0.0
    authPolicyRef: procurement.api_access@1.0.0
  - id: onboard_chat
    kind: chat
    capabilityRef: procurement.onboard_vendor@1.0.0
    surfaceRef: shared.record_form@1.0.0
    authPolicyRef: procurement.chat_access@1.0.0
  - id: vendor_status
    kind: ui
    capabilityRef: procurement.vendor_status@1.0.0
    surfaceRef: shared.approval_status@1.0.0
    authPolicyRef: procurement.portal_access@1.0.0
```

The refs are illustrative, not present-day repository claims. Deployment configuration binds connection handles, secrets, environment/region and storage without changing capability semantics. The manifest must reference registered exact IDs and be validated/locked just like a composition. Add a new domain by registration, not a core enum change. Domain policy providers are optional extensions; no default dependence on customer/MID, Treatment Selector, chat or a particular industry.

### 10.1 Channels and deployment targets

Support API, headless SDK/CLI and existing chat/UI channels first. Event, schedule and batch triggers use the same published graph and verified service principal/resource scope; verify event source, deduplication, input schema, tenant mapping and policy before invoking. Add these incrementally through existing host integrations. An application can be headless with zero sphoton dependencies. UI can project verified output values via sphoton without rerunning a write.

Runtime adapters may bind local TypeScript, JVM/Python services, REST, MCP, databases, queues and domain-specific engines. The contract is portable across implementations; an adapter and runtime target must actually exist and pass conformance before claiming deployment support. v1 targets the current Node/sfield host and external service adapters, not native mobile or edge code generation.

### 10.2 Replace hardcoded vertical logic

Existing Wealth, IT Ops and Sales become first-class packs. Move vertical-specific eligibility, output kinds, fixed evaluator implementations, intent routing keywords, UI components and branded defaults behind pack registration. Keep existing routes and user experience while changing how the generic system discovers them. Generic host identity is tenant/principal/resource; customerId and MID are domain-specific data, not global required identity keys.

**UCC-013:** A procurement or inventory pack with a previously unknown domain ID can register, compile and execute on the same host without modifying core schemas, evaluator enums, runtime code or UI router. New business behavior may require an approved capability implementation, not a new platform primitive.

## 11. Capability manufacture and SFlow bridge

If no verified capability or adapter can meet an obligation, authoring creates a `CapabilityGapRequest` containing intent, required semantic ports, constraints, effect ceiling, resource/authority model, expected failure semantics, obligation IDs, test requirements and target adapter. It contains no secrets and has an explicit approval/ownership workflow.

SFlow integration SHOULD implement a narrow provider-neutral interface:

```ts
interface CapabilityFactory {
  submit(request: CapabilityGapRequest): Promise<FactoryJobRef>;
  inspect(job: FactoryJobRef): Promise<FactoryJobStatus>;
  collect(job: FactoryJobRef): Promise<CapabilityCandidate>;
}
```

A candidate contains proposed manifest, implementation artifact/build digest, test definitions, test results, dependency lock, provenance and clause-to-evidence mapping. SFlow may use its own specification, planning, code, property/mutation testing and verification phases. The application platform verifies candidate artifacts against publication policy; neither SFlow success status nor LLM self-attestation is sufficient. Manual CI can produce the same candidate format.

Manufacturing occurs outside live application execution. No generated code is executed with production identity, data or secrets until published and authorized. On failed manufacture, keep a structured gap; the planner may resume after approval of a new verified capability. Do not silently generate and execute replacement business logic in a customer turn.

**UCC-014:** Missing capabilities produce actionable gap requests. No execution of absent, draft or unverified implementations in production; the manufacturing backend can be swapped without changing application contracts.

## 12. Adaptive composition and sevolve (after deterministic foundation)

The existing Neural Capability Mesh specification (`docs/architecture/sevolve-neural-capability-mesh-spec.md`) is compatible with UCC but is not a prerequisite. Treat `receives`/`gives` as views over semantic input/output ports. Compatible typed pairs seed candidate edges, not an automatic execution permission. sevolve observes run evidence, outcome quality, explicit feedback, safety denials, budget and latency data.

Recommended progression:

1. Discover repeated, successful, version-pinned subgraphs and propose reusable composite candidates.
2. Run deterministic compilation, independent shadow evaluation, contract and composition tests; compare against incumbent results, effects and obligations. Shadow evaluation must not duplicate real external writes.
3. Publish an approved composite under a new immutable version. Preserve input/output semantics, failure behavior, authority and all evidence links; measure performance rather than infer improvement from popularity.
4. Roll out to bounded cohorts under policy; regressions trigger quarantine/rollback to a previously approved graph, not automatic compensation for completed effects.
5. Only then consider bounded runtime signal propagation with the same compile/authorization gates, hop limits, explicit targets and cycle prevention. No uncontrolled autonomous swarm.

Learning signals rank already-admissible plans; they do not prove correctness or user value by themselves. In high-risk settings, approvals and independent human review remain mandatory. The current aggregate golden-eval pass rate cannot replace candidate-specific regression tests; hard safety/authorization obligations require zero failures, not an average score.

**UCC-015:** sevolve cannot publish an unverified composite, alter a locked running graph or override a denied capability. A learned path enters the same lifecycle as a manually authored composition.

## 13. Validation engineering and traceability

Capability verification and composition verification are distinct. A verified component does not imply a verified application. Every published composition retains traceability from business intent and measurable acceptance clauses to graph nodes, contract conditions, verification artifacts and runtime evidence.

| Evidence layer | Required checks |
|---|---|
| Semantic contract | Input/output schema, units/identity, required fields, nulls, bounds, classification |
| Capability behavior | Contract and boundary tests, deterministic fixtures, error semantics; property tests for invariants; mutation tests where applicable |
| Governance | Denied access, cross-tenant isolation, resource mismatch, approval replay, scope narrowing, stale/revoked grants |
| Composition | Binding correctness, all branches, failure propagation, state consistency, effects, budget, required end-to-end outcomes |
| Runtime | Crash/restart, retries, unknown effects, durable interrupt/resume, concurrent calls, dependency drift |
| Experience | Valid sphoton bindings, signed actions, inaccessible state, preview/production parity, no invented data |
| Application | Scenario tests, representative end-to-end fixtures, policy and owner sign-off for regulated or high-risk behavior |

Obligation record: stable clause ID, requirement text, scoped capability/graph version, verification methods, exact test identity, test body/artifact digest, result and evidence ref. Evidence must bind to candidate digest, dependency lock, compiler/build identity and test run; skipped, stale, missing and not-applicable are distinct statuses. Required obligations cannot pass on skipped/unknown. Human sign-off is evidence for reviewed clauses, not proof of runtime invariants. Mutation testing thresholds apply to defined high-value invariants and equivalent-mutation handling; blanket percentage is not a substitute for clause coverage.

Example for `GR-001`: goal gap equals max(0, target minus verified saved amount) in a common currency. Contract and property tests cover boundaries, mismatched currency and missing data. `GR-002`: unauthorized portfolio access must fail without leaking holdings. `GR-003`: a read-only readiness composition must never initiate funding. Each clause maps to independently observed outcomes, including negative tests.

Runtime receipts link to graph and clause IDs but are not equivalent to a complete proof of correctness. When an obligation can be checked at runtime, it must be enforced or its unmet status exposed before declaring success. Human confirmation is required for ambiguous business policy; inferred requirements are not automatically accepted.

**UCC-016:** Publication must refuse missing/stale/mismatched required evidence. Each hard security obligation must pass; overall score cannot mask an individual denial, leakage or unsafe-effect regression.

## 14. Authoring, operations and API surface

Extend the existing admin workbench; do not build a separate product UI. One authoring experience exposes intent, discovered capabilities, graph view, missing blocks, compiler diagnostics, obligation/evidence view, test results, impact analysis and publish/revoke controls. The default path is intent-first; advanced users may inspect/edit JSON or YAML and exact bindings. Natural-language authoring always results in a reviewable deterministic artifact.

Suggested provider-neutral TypeScript interfaces (proposed, names may be adapted to existing routing conventions):

```ts
interface CompositionService {
  discover(query: DiscoveryQuery, scope: AuthenticatedScope): Promise<CapabilityDescriptor[]>;
  propose(intent: IntentSpec, scope: AuthenticatedScope): Promise<PlanOrGaps>;
  compile(draft: CompositionIR, scope: AuthenticatedScope): Promise<CompilationResult>;
  verify(candidate: CandidateRef, scope: AuthenticatedScope): Promise<VerificationRecord>;
  publish(candidate: CandidateRef, evidence: EvidenceRef[], scope: AuthenticatedScope): Promise<PublishedRef>;
  run(ref: PublishedRef, inputs: JsonObject, scope: AuthenticatedScope): Promise<RunRef>;
  inspect(run: RunRef, scope: AuthenticatedScope): Promise<RunView>;
  resume(run: RunRef, value: JsonObject, scope: AuthenticatedScope): Promise<RunView>;
}
```

`AuthenticatedScope` is obtained by the host, never from arbitrary request JSON. Public API endpoints can be routed via existing admin/server modules; suggested families: `/api/ucc/catalog`, `/api/ucc/compositions/compile`, `/api/ucc/candidates/{id}/verify`, `/api/ucc/candidates/{id}/publish`, `/api/ucc/runs`, `/api/ucc/runs/{id}/resume`, `/api/ucc/applications`. Build only endpoints needed by current phase. All mutating API calls use existing identity/authorization and audit conventions; publication permission is separate from execution permission.

Compiler diagnostics have stable codes, severity, JSON path, offending refs, clause IDs, explanation and possible safe remediation. Examples: `UCC_UNKNOWN_REF`, `UCC_PORT_MISMATCH`, `UCC_MISSING_BINDING`, `UCC_AMBIGUOUS_MAPPING`, `UCC_CYCLE`, `UCC_UNSAFE_EFFECT`, `UCC_POLICY_UNSATISFIED`, `UCC_STALE_EVIDENCE`, `UCC_UNSUPPORTED_TARGET`, `UCC_DEPENDENCY_REVOKED`, `UCC_BUDGET_EXCEEDED`, `UCC_RECONCILIATION_REQUIRED`.

## 15. Implementation plan and migration

The delivery sequence intentionally avoids a big-bang rewrite. Every phase has an independent gate and can be disabled through feature flags. Existing runtime behavior and persisted artifacts remain valid until explicitly migrated.

**Recommended P1–P2 Fast-Proof Vertical Slice (1-week milestone):** Before building broad catalog or pack machinery, validate the end-to-end spine on one concrete read-only composite: wrap two existing registered Wealth tools (`portfolio.snapshot.read@1.0.0` + `goal.progress.read@1.0.0`) with `ucc/1` manifests & `smass` semantic types → compile one `cir/1` composite (`finance.goal_readiness@1.0.0`) → lower & execute on hardened `sfield` `GraphService` with **0 LLM calls** (verified against a failing fake LLM provider) → invoke the exact same published composite from both a headless REST endpoint and Wealth chat.

| Phase | Changes | Exit gate |
|---|---|---|
| P0 — Baseline | Snapshot current contracts/routes/test results; inventory generic vs domain-specific dependencies; define golden Wealth/IT/Sales fixtures and build baseline; identify existing SDK limitations (**initial audit completed in `spec-ucc-p0-audit.md`**) | Existing regression suite recorded (`233/233` passing); compatibility inventory approved |
| P1 — Contract and catalog | Add UCC schema, smass semantic type descriptors, adapters from existing sfield tools/models/surfaces and legacy AXE capabilities; generic domain IDs; catalog discovery | Existing tools discoverable by semantic ports; no behavior change; import-boundary checks pass |
| P2 — Deterministic compiler | CIR/1 parser, bindings, type graph, policy/effect closure, lock, lowering to sfield (with P0 `GraphService` shared-scope + monotone-narrowing fixes); start with read-only graphs; compile existing ETL workflow into generic composite; add differential tests | Recursive composition works with pinned refs; old vs new ETL outputs match; invalid graph fixtures fail |
| P3 — Governed effects | Generic write capabilities, durable `GraphService` persistence, approval integration, conflict policy, durable wait/resume, retry/reconciliation and resource budget hardening | Denied writes never execute; crash/unknown-effect tests pass; verified write composition publishable |
| P4 — Application packs | Refactor vertical factory and generic app manifests; migrate Wealth as a pack, then IT/Sales or procurement; add headless API and reuse sphoton | New domain registers without modifying core; same graph callable from API and chat; legacy flows unchanged |
| P5 — Factory and authoring | Intent-to-CIR proposals, structured gaps, SFlow/manual CI candidate import, verification attestations, publish workflow | Demonstrate missing capability manufacture and verified registration; no unverified execution |
| P6 — Evolution | sevolve repeated-path proposals, verified macro-capability publication, controlled rollout and rollback | Candidate-specific equivalence and governance gates; no autonomous publication bypass |

### 15.1 Proposed repository changes

- `packages/contracts/agentic.ts`: preserve existing schema and output kinds as legacy projection; no in-place incompatible replacement. Generic types belong in the proposed composition contracts.
- `apps/server/capability-registry.ts`: introduce adapter/catalog facade; legacy discovery remains behind existing endpoints while generic catalog becomes the authoring source for new compositions.
- `apps/server/execution-plan.ts`: extract generic validation concepts where appropriate; preserve legacy evidence semantics for legacy plans; new compiler uses named typed ports.
- `packages/contracts/workflow-definition.ts` and `workflow-grammar.ts`: retain v1 parser; add deterministic migration/lowering for supported steps. Map hardcoded evaluator to registered operation; simulated `async_job` and `template_summary` must not masquerade as production operations.
- `apps/server/workflow-engine.ts`: maintain legacy executor for old artifacts during migration; supported new graphs execute on sfield, not via a third engine. Differential tests for migrated flows; explicit fallback reason rather than silently routing invalid graphs.
- `vendor/sfield/packages/core`: extend existing tools/graphs/scope/persistence only where contract demands (see P0 audit items G1–G7); changes should remain compatible with standalone SDK and tracked in vendoring/upstream patch discipline.
- `packages/smass`: add semantic type descriptors, additive compatibility rules, adapter registration and pack-scoped models; existing type and schema projection APIs preserved.
- `packages/sphoton`: publish surface descriptors and generic port binding while retaining current compiler and action sealing.
- `packages/senergy`: parent-child budget reservation, durable usage and policy caps as needed.
- `packages/sevolve`: keep current optimization behavior; add optional proposal hooks only in P6.
- `apps/server/vertical-factory.ts`, domain routing, recommendation-provider contracts: generalize application pack registration; move fixed domain assumptions into pack-local compatibility adapters.

### 15.2 Migration rules

1. Add schema families and migration tests before writing new persisted records. Legacy data is read as legacy format; migrations are explicit, idempotent and auditable.
2. Legacy TS/CCRE eligibility remains authoritative for personalization. Map it into the generic policy interface; do not replace it with a blanket permissive policy.
3. Existing tool IDs, routes, contracts, user sessions, approvals, workflow histories and layout fingerprints continue to work. Never rewrite already-approved action payloads or pending legacy approval semantics.
4. Run generic path in shadow/differential mode for read-only traffic with controlled data; do not duplicate writes. Feature flags by tenant/pack/capability allow rollback to prior verified path. A rollback does not replay or undo effects.
5. Reject unsupported legacy features during conversion; keep the original version executable via its original supported path until intentionally migrated.

## 16. POC: demonstrate software LEGO, not another chatbot

Build three applications using one catalog, compiler, policy runtime and UI projection mechanism:

| Application | Composition | Reused foundation | New business-specific blocks |
|---|---|---|---|
| Wealth goal readiness | Read holdings and goal → evaluate gap → render readiness | Read/data mapping, computation, policy, audit, projection | Existing portfolio and goal semantics |
| IT incident response | Read incident → evaluate severity → collect remediation request → approval → update incident → verify | Data mapping, rule evaluation interface, interaction, approval, audit, write execution | Incident-specific rules and ITSM adapter |
| Procurement onboarding | Collect vendor details → verify data → evaluate policy → approval where needed → register vendor → show status | Same form, evaluation interface, approval, audit, write execution, projection | Vendor validation and registry adapter |

Publish a `shared.approval_and_execute` pattern only if its bounded operation references, payload/resource binding, approval semantics and obligations can be validated. Prefer compile-time parameterized composition templates in v1, producing immutable specialized graphs; do not expose an unconstrained runtime `execute_any_tool` wrapper. Readiness and incident summary subgraphs can be published as reusable concrete composites.

Demonstrate a fourth headless/API or batch consumer of a published composite. The key test: a new domain with genuinely different data and business behavior requires no changes in generic runtime/compiler, uses real or clearly labeled sandbox adapters, and does not require chat. For demo fixtures, explicitly label simulated effects and never describe them as production integrations.

### 16.1 Metrics and proposed success thresholds

Measure against the P0 baseline using recorded tasks, comparable acceptance tests and code/manifest diffs. The thresholds below are initial POC goals, not measured outcomes:

- 0 domain-specific modifications to core compiler/runtime for onboarding the third domain; approved domain-pack/adapters allowed.
- At least 5 reusable capability implementations or shared composition primitives consumed by two or more applications (report actual reuse, not just similar UI).
- 100% of mandatory clauses traceable to passing current evidence; 0 hard security failures.
- 0 LLM routing calls for deterministic compiled execution, excluding explicit AI operations.
- A published composite consumed by another composite and by at least two entry-point types.
- Report new application-specific implementation LOC separately from generated manifest LOC, adapter code and platform changes; compare feature equivalence, not LOC alone. Track assembly time, rework, cost, p50/p95 and verification outcomes; set latency targets only after baseline measurements.

## 17. Acceptance matrix

All normative clauses are mandatory for their respective phase; release gates must not assert support for later-phase features before implementation.

| Clause | Acceptance witness | Phase |
|---|---|---|
| UCC-001 | Same call binding to native-backed and remote-backed operations plus a published composite | P2 |
| UCC-002 | Execute compiled read graph with fake/failing LLM provider; no routing model calls | P2 |
| UCC-003 | Automated import-boundary and domain neutrality tests | P1–P4 |
| UCC-004 | Nested write cannot publish/run as read; effect policy mismatch refused | P3 |
| UCC-005 | Native tool schema vs semantic port mismatch refused | P1–P2 |
| UCC-006 | Same primitive JSON shape but different units/identity fails; registered adapter succeeds | P2 |
| UCC-007 | Cycle, missing dependency, invalid branches, unresolved binding, silent write fallback, unsafe parallel write cases rejected | P2–P3 |
| UCC-008 | Stale lock, unsupported target or absent evidence blocks publication | P2–P3 |
| UCC-009 | A+B→C; C+D→E; E consumes C with same port grammar; dependency revocation blocks run | P2 |
| UCC-010 | Cross-tenant, forged principal, stale grant, changed payload, UI replay and nested scope-escalation tests | P3–P4 |
| UCC-011 | Crash before/after effect dispatch, unknown outcome, duplicate replay and reconciliation tests | P3 |
| UCC-012 | Nested and parallel budget accounting, retries and checkpoint resume cannot reset budgets | P3 |
| UCC-013 | Add procurement pack without core change; invoke via authenticated API and UI/chat | P4 |
| UCC-014 | Missing capability produces structured gap; unverified candidate rejected; approved candidate consumed | P5 |
| UCC-015 | sevolve candidate fails shadow eval and remains unpublished; safe candidate uses normal gates | P6 |
| UCC-016 | Skipped/stale required test or failed security clause blocks publication despite high aggregate score | P2–P6 |

Additional required negative cases: unknown type version; duplicate IDs; cyclic type/composite dependency; nullable required input; missing branch output; conflicting writes; expired action reference; dependency change while waiting; runtime tool revocation; untrusted text attempting new tool invocation; catalog tampering; partial publication failure; corrupted checkpoint; external adapter schema drift; event duplicate; invalid domain registration; inaccessible presentation data. Scope cases to implemented features and explicitly report unsupported cases as such.

## 18. Definition of done

UCC is a successful architectural transition when nextGenExp can construct materially different applications from the same catalog and execution primitives, publish composite capabilities that are indistinguishable from atomic capabilities to their consumers, preserve end-to-end obligations and security, and run deterministic compositions without a model. Code generation fills capability gaps; it is not a prerequisite for assembling an application from existing blocks.

The key deliverable is **verified behavior reusable under a stable contract**, not another collection of generated applications or another agent framework.

## 19. Source references and implementation caveats

Baseline source is pinned to commit `11d66956b0e34416fb6e0154aab6ccebef14659d`. See [spec-ucc-p0-audit.md](./spec-ucc-p0-audit.md) for verified line-level P0 findings.

- `packages/contracts/agentic.ts`
- `apps/server/capability-registry.ts`
- `apps/server/execution-plan.ts`
- `packages/contracts/workflow-grammar.ts`
- `apps/server/workflow-engine.ts`
- `tests/workflow-smass-etl.test.ts`
- `vendor/sfield/packages/core/src/types/tool.ts`
- `vendor/sfield/packages/core/src/graph/state-graph.ts`
- `vendor/sfield/packages/core/src/runtime/execution-scope.ts`
- `packages/smass/contracts.ts`
- `packages/sphoton/compiler.ts`
- `apps/server/vertical-factory.ts`
- `packages/sevolve/engine.ts`
- `docs/architecture/sevolve-neural-capability-mesh-spec.md`
