# `sevolve` v2 Architecture Specification: Governed Neural Capability Mesh

**Status:** Implemented (Phases 1–4 Complete — `packages/sevolve/mesh-*.ts`, `/api/admin/sevolve/mesh/*`, `/admin/sevolve` Neural Capability Mesh tab)  
**Target Package:** `packages/sevolve/` (standalone, zero UI/server coupling)  
**Platform Layers Integrated:** `smass` · `sfield` · `sphoton` · `senergy` · `sevolve`  
**Version:** 2.0.0-spec

---

## 1. Executive Vision

Modern enterprise software is wired manually: engineers hardcode point-to-point API integrations, static DAG workflows, and fixed prompt chains between apps (e.g., Brokerage, PZN / Treatment Selector, Funding Portal, Holdings, Goal Planner, Risk, Fraud). Every new app requires new glue code, every schema change breaks brittle pipelines, and naive autonomous multi-agent swarms fail in production due to **permission leakage ("boundary metadata collapse"), runaway token spend, and unverified hallucinations**.

**`sevolve` v2** introduces a **Governed Neural Capability Mesh** modeled on **Hebbian neuroplasticity** (*"nodes that succeed together, wire together"*) and **biological myelination**:

1. **Independent Apps as Neurons**: Each app or capability is completely independent. It does **not** know which other apps exist. It publishes only its membrane contract:
   - **`receives`** (receptors): typed signals it can consume.
   - **`gives`** (neurotransmitters): typed signals or actions it can emit.
2. **Spontaneous Signal Propagation**: When a user intent or system event enters the mesh, matching nodes fire, emit typed outputs, and trigger compatible downstream nodes—bounded strictly by `sfield` security grants and `senergy` budgets.
3. **Synaptic Plasticity (Hebbian Weighting)**: Every observed edge $A \xrightarrow{w} B$ maintains a dynamic synaptic weight $w \in [0, 1]$. Connections that produce verified human value safely and cheaply **strengthen (LTP)**; connections that get dismissed, fail evals, violate claims, or waste tokens **weaken and prune (LTD)**.
4. **Autonomous Myelination (Emergent Macro-Capabilities)**: When a multi-hop pathway $A \to B \to C \to D$ becomes consistently strong and passes the **sfield Shadow Golden Eval Gate**, `sevolve` **myelinates (compiles)** that pathway into a fast, deterministic composite workflow/capability (skipping LLM discovery hops) and publishes its **own higher-level `(receives, gives)` signature** back into the mesh. Small independent apps self-assemble into larger enterprise capabilities automatically.

---

## 2. Five-Layer Biological Platform Mapping

The five standalone packages of the platform serve as distinct, non-overlapping physiological subsystems:

| Platform Layer | Biological Analog | Exact Technical Responsibility in the Mesh |
|---|---|---|
| **`smass`** | **Receptors & Ligands (Typed Molecules)** | Semantic contract registry (`receives` / `gives` schemas, semantic type URIs, version compatibility, and schema-drift detection). |
| **`sfield`** | **Immune System & Blood-Brain Barrier** | Enforces zero-trust boundaries across every synapse: monotone privilege narrowing (`RBAC ∩ Decision.allowedTools`), per-hop TTL `EligibilityGrant` chaining, Output Claim Verification, and the Shadow Golden Eval Gate. |
| **`senergy`** | **ATP / Metabolic Economy** | Meters token, latency, request, and USD cost per synapse firing and per user/MID/tenant. Provides metabolic cost pressure so efficient pathways outcompete expensive ones and stops runaway cascades. |
| **`sphoton`** | **Sensory & Motor Cortex** | Renders verified emergent outputs as A2UI surfaces and captures grounded human reward signals (impressions, signed form actions, completions, dismissals) that drive synaptic reinforcement. |
| **`sevolve`** | **Neuroplasticity & Myelination Engine** | Maintains the synaptic graph, computes Hebbian weight updates, prunes weak/toxic links, compiles strong multi-hop paths into myelinated macro-capabilities, and triggers atomic demyelination/rollback on drift or regression. |

---

## 3. System Topology

```mermaid
flowchart LR
  subgraph Mesh["Independent App Neurons (Publish receives / gives)"]
    N1["Brokerage Holdings<br/>receives: customer.mid<br/>gives: cash.excess"]
    N2["Goal Planner<br/>receives: customer.mid, cash.excess<br/>gives: goal.shortfall"]
    N3["PZN / Treatment Selector<br/>receives: customer.mid, goal.shortfall<br/>gives: treatment.decision + allowedTools"]
    N4["Funding Portal<br/>receives: treatment.decision, eligibility.grant<br/>gives: funding.transfer.completed"]
  end

  N1 -- "w = 0.91 (strong)" --> N2
  N2 -- "w = 0.88 (strong)" --> N3
  N3 -- "w = 0.94 (sfield grant)" --> N4

  subgraph Immune["Governed Control Plane"]
    SM["smass<br/>Schema & Drift Check"]
    SF["sfield<br/>TTL Grants & Eval Gate"]
    SE["senergy<br/>ATP Token/Latency Cost"]
    SP["sphoton<br/>Verified UI & Human Signals"]
    SV["sevolve<br/>Hebbian Weights + Myelination"]
  end

  N4 --> SP
  SP -- "accept / complete / dismiss" --> SV
  SF -- "eval pass / claim check" --> SV
  SE -- "tokens + ms + USD" --> SV
  SM -- "schema drift signal" --> SV
  SV -- "myelinate / prune / rollback" --> Mesh
```

---

## 4. Core Data Contracts (`packages/sevolve/mesh-contracts.ts`)

All mesh contracts MUST remain 100% pure TypeScript + Zod inside `packages/sevolve/` with zero imports from `apps/web`, `apps/server`, or `react`.

### 4.1 Semantic Signal Type URI
Every `receives` and `gives` port declares a versioned semantic signal URI backed by a `smass` schema:
- Examples:
  - `sig://customer.identity@v1` (payload: `{ mid, userId, tenantId }`)
  - `sig://wealth.cash.excess@v1` (payload: `{ mid, excessUsd, accountId }`)
  - `sig://wealth.goal.shortfall@v1` (payload: `{ mid, goalId, gapUsd, targetMonth }`)
  - `sig://pzn.treatment.decision@v1` (payload: `{ decisionId, treatmentId, allowedTools, expiresAt }`)
  - `sig://sfield.eligibility.grant@v1` (payload: `{ grantId, mid, toolRef, expiresAt }`)
  - `sig://ui.surface.rendered@v1` (payload: `{ surfaceId, surfaceClass, verifiedTurnId }`)
  - `sig://ui.outcome.human@v1` (payload: `{ mid, treatmentId, event: "accepted" | "completed" | "dismissed" }`)

### 4.2 Neural Node Manifest (`NeuralNodeManifest`)
Every independent app, microservice, tool pack, or **emergent myelinated macro-capability** registers a manifest:

```ts
export type NeuralNodeKind =
  | "app"              // Standalone application (e.g., Brokerage, PZN Self-Service)
  | "tool_capability"  // Atomic capability (e.g., Funding Transfer, Holdings Lookup)
  | "decision_engine"  // Policy/recommendation node (e.g., Treatment Selector)
  | "ui_surface"       // sphoton A2UI projector
  | "myelinated_macro"; // Emergent composite capability crystallized by sevolve

export interface SignalPort {
  signalUri: string;           // e.g. "sig://wealth.goal.shortfall@v1"
  requiredFields: string[];    // Fields checked by smass against contract drift
  optional?: boolean;
  description: string;
}

export interface NeuralNodeManifest {
  nodeId: string;              // Unique immutable ID, e.g. "node.funding.transfer"
  version: string;
  label: string;
  kind: NeuralNodeKind;
  ownerTenant?: string;
  effect: "read" | "write" | "render" | "decide";
  receives: SignalPort[];      // Membrane receptors
  gives: SignalPort[];         // Emitted signals
  requiredPermissions: string[]; // Minimum RBAC scopes required to fire
  requiresEligibilityGrant: boolean; // True for write/regulated actions
  estimatedCost: {
    avgLatencyMs: number;
    avgTokens: number;
    avgUsd: number;
  };
  endpointOrToolRef: string;   // How runtime invokes it (MCP toolRef, HTTP URL, or workflowId)
  status: "active" | "quarantined" | "deprecated";
  parentChain?: string[];      // Populated only for kind === "myelinated_macro"
}
```

### 4.3 Synaptic Edge (`SynapseEdge`)
Represents a learned directed connection between `sourceNodeId` emitting `signalUri` and `targetNodeId` receiving `signalUri`:

```ts
export type SynapseState =
  | "nascent"     // Newly discovered via contract match (w: 0.20–0.49)
  | "active"      // Proven useful in live runs (w: 0.50–0.79)
  | "strong"      // Candidate for myelination (w >= 0.80, minTrials met)
  | "myelinated"  // Part of a compiled deterministic macro-capability
  | "pruned"      // Decayed below threshold or blocked by sfield
  | "quarantined"; // Halted due to schema drift or safety regression

export interface SynapseEdge {
  edgeId: string;              // `${sourceNodeId}::${signalUri}::${targetNodeId}`
  sourceNodeId: string;
  targetNodeId: string;
  signalUri: string;
  weight: number;              // w in [0, 1]
  state: SynapseState;
  stats: {
    totalFirings: number;
    successfulFirings: number;
    humanAccepts: number;
    humanDismissals: number;
    sfieldDenials: number;
    claimFlags: number;
    avgLatencyMs: number;
    avgTokens: number;
    avgUsd: number;
  };
  lastFiredAt?: string;
  createdAt: string;
  updatedAt: string;
}
```

### 4.4 Myelinated Macro-Capability (`MyelinatedPathway`)
A compiled, fast-path emergent capability formed from a recurring high-weight chain:

```ts
export interface MyelinatedPathway {
  pathwayId: string;           // e.g. "macro_excess_cash_to_goal_funding"
  label: string;
  nodeChain: string[];         // Ordered [N1, N2, ..., Nk]
  edgeIds: string[];
  compiledWorkflowId: string;  // Generated sfield.workflow.v1 artifact ID
  emergentManifest: NeuralNodeManifest; // Exposes N1.receives -> Nk.gives
  metricsAtCompilation: {
    minEdgeWeight: number;
    meanEdgeWeight: number;
    verifiedRuns: number;
    shadowGoldenScorePct: number;
    estimatedTokenSavingsPct: number;
    estimatedLatencySavingsMs: number;
  };
  status: "proposed" | "shadow_testing" | "active" | "demyelinated";
  rollbackSnapshot: Record<string, unknown>;
  createdAt: string;
  activatedAt?: string;
  demyelinatedAt?: string;
  demyelinatedReason?: string;
}
```

---

## 5. Runtime Execution Protocol (Spontaneous Discovery + Zero-Trust Boundaries)

### 5.1 Contract Matching (`smass`)
When a node registers its `NeuralNodeManifest`, `smass` indexes all `(receives, gives)` ports by `signalUri` and validates schema compatibility (`source.gives.fields ⊇ target.receives.requiredFields`). Compatible pairs automatically seed **nascent** candidate synapses with initial weight $w_0 = 0.30$ (or `0.0` if forbidden by static tenant policy).

### 5.2 Bounded Propagation Envelope
Every signal traveling through the mesh is wrapped in a cryptographically tamper-evident `SignalEnvelope` to prevent **boundary metadata collapse**:

```ts
export interface SignalEnvelope {
  traceId: string;
  hopCount: number;
  maxHops: number;                 // Hard loop guard (default: 6)
  visitedNodeIds: string[];        // Cycle prevention
  identity: {
    userId: string;
    mid: string;
    tenantId: string;
  };
  securityContext: {
    effectiveAllowedTools: string[]; // Monotonically narrowed at every hop!
    activeDecisionId?: string;
    activeGrantIds: string[];        // Scoped TTL sfield EligibilityGrants
  };
  energyBudget: {
    remainingTokens: number;
    remainingLatencyMs: number;
    remainingUsd: number;
  };
  signalUri: string;
  payload: Record<string, unknown>;
  verifiedProvenance: {
    emittedByNodeId: string;
    sfieldRunId: string;
    emittedAt: string;
  };
}
```

### 5.3 Five Non-Negotiable Safety Invariants (`sfield` Immune System)
1. **Monotone Privilege Narrowing**: At every hop $i \to j$, the effective tool set MUST satisfy:
   $$\text{AllowedTools}_{j} = \text{AllowedTools}_{i} \cap \text{RBAC}(\text{user}) \cap \text{Decision.allowedTools}$$
   A downstream neuron can **never** widen permissions acquired upstream.
2. **Per-Hop TTL Grants for Writes**: Any node with `requiresEligibilityGrant === true` (e.g., `Funding Transfer`) cannot fire unless `sfield.EligibilityAuthority` verifies a live, unexpired grant matching `(mid, decisionId, toolRef)`.
3. **Hard Cycle & Cascade Prevention**: A signal is dropped immediately if `targetNodeId ∈ visitedNodeIds`, `hopCount >= maxHops`, or `energyBudget.remainingTokens <= 0`.
4. **Verified-Data-Only UI Projection**: `sphoton` only renders payloads carrying a valid `verifiedProvenance.sfieldRunId`—unverified speculative LLM text can never trigger signed actions.
5. **Output Claim Verification**: Before terminal conversational output is delivered, `sfield` verifies all product/offer claims against the active decision record in `< 1ms`.

---

## 6. Mathematical Model: Governed Hebbian Plasticity

After a trace completes (or receives an asynchronous human outcome from `sphoton` such as `accepted`, `completed`, or `dismissed`), `sevolve` updates every traversed synapse edge $e = (i \to j)$.

### 6.1 Multi-Objective Reward Signal $R(e)$
For each execution trace $\tau$ traversing edge $e$:

$$R_{\text{outcome}} = \begin{cases}
+1.0 & \text{if user completed signed action or goal succeeded} \\
+0.6 & \text{if user accepted / engaged with surface} \\
+0.1 & \text{if clean read/routing pass with no negative signal} \\
-0.5 & \text{if user explicitly dismissed surface} \\
-1.0 & \text{if } \texttt{sfield} \text{ denied, claim-check failed, or schema error occurred}
\end{cases}$$

Metabolic efficiency factor $E(e) \in (0, 1]$ supplied by `senergy`:

$$E(e) = \frac{1}{1 + \alpha \cdot \frac{\text{tokens}(e)}{T_{\text{ref}}} + \beta \cdot \frac{\text{latencyMs}(e)}{L_{\text{ref}}}}$$

(Default reference constants: $T_{\text{ref}} = 2000$ tokens, $L_{\text{ref}} = 500\text{ ms}$, $\alpha = 0.5$, $\beta = 0.3$.)

Safety multiplier $S(e) \in \{0, 1\}$ supplied by `sfield`:

$$S(e) = \begin{cases}
1 & \text{if } \texttt{sfield} \text{ grant + claim check + schema validation all passed} \\
0 & \text{if any safety/compliance violation occurred}
\end{cases}$$

### 6.2 Synaptic Weight Update Rule (LTP & LTD)
- **If $R_{\text{outcome}} > 0$ and $S(e) = 1$ (Long-Term Potentiation — Strengthen):**
  $$w_{t+1} = \min\!\left(1.0,\; w_t + \eta_+ \cdot (1 - w_t) \cdot R_{\text{outcome}} \cdot E(e)\right)$$
- **If $R_{\text{outcome}} < 0$ or $S(e) = 0$ (Long-Term Depression — Weaken):**
  $$w_{t+1} = \max\!\left(0.0,\; w_t - \eta_- \cdot w_t \cdot |R_{\text{outcome}}|\right)$$
  *(Note: Safety violations use a harsher penalty $\eta_{\text{safety}} = 0.45$ so unsafe edges collapse rapidly.)*
- **Time-Based Homeostatic Decay (Forgetting Unused Paths):**
  On each scheduled `sevolve` maintenance cycle, edges idle longer than $\Delta t_{\text{idle}}$ decay gently:
  $$w \leftarrow w \cdot e^{-\lambda \cdot \Delta t_{\text{days}}}$$

*(Recommended starting hyperparameters: $\eta_+ = 0.12$, $\eta_- = 0.18$, $\lambda = 0.02/\text{day}$.)*

### 6.3 State Transitions & Automatic Pruning
- `w < 0.15` (after at least 3 trials, or 2 consecutive `sfield` denials) → transition to **`pruned`** (edge excluded from routing).
- `0.15 <= w < 0.50` → **`nascent`** (explored occasionally via bounded epsilon-exploration or intent match).
- `0.50 <= w < 0.80` → **`active`** (preferred routing edge).
- `w >= 0.80` and `successfulFirings >= 10` and `sfieldDenials === 0` → **`strong`** (eligible for **Myelination**).

---

## 7. Autonomous Pathway Myelination & Demyelination

### 7.1 Detection of Emergent Macro-Capabilities
During every `sevolve` evolution cycle, the **Myelination Scanner** searches the synaptic graph for maximal directed chains $P = (N_1 \to N_2 \to \dots \to N_k)$ ($k \ge 2$) satisfying ALL criteria:
1. Every edge $e \in P$ has `state === "strong"` ($w \ge 0.80$).
2. Co-firing support: the exact chain $P$ co-occurred in $\ge 10$ verified traces with end-to-end success rate $\ge 85\%$.
3. Zero unresolved `smass` schema drift on any node in $P$.
4. Zero `sfield` safety/claim violations across the last 20 firings.

### 7.2 Shadow Golden Eval Gate & Compilation
When a candidate chain $P$ is detected:
1. **Synthesize Deterministic Blueprint**: `sevolve` compiles $P$ into a formal `sfield.workflow.v1` deterministic execution graph (preserving each node's `sfield` grant check and privilege intersection, while eliminating intermediate LLM planning/discovery turns).
2. **Generate Emergent Manifest**: Creates a new `NeuralNodeManifest` (`kind: "myelinated_macro"`) whose:
   - `receives` = external unsatisfied inputs of $N_1$ (and any side inputs of $N_2 \dots N_k$).
   - `gives` = terminal outputs of $N_k$.
   - `requiredPermissions` = union of minimum permissions required by $N_1 \dots N_k$ (still intersected with live user RBAC & TS decision at runtime).
3. **Shadow Golden Eval Gate**: Runs the compiled macro-capability in shadow against recent golden traces and compares:
   - Functional equivalence (Golden Eval pass rate $\ge \text{minGoldenPassRatePct}$, default `85%`).
   - Output claim compliance (`100%`).
   - Measured token & latency reduction via `senergy`.
4. **Risk-Tiered Promotion**:
   - **Read-only chains (`effect === "read"`)**: `low` risk → eligible for auto-promotion under `autonomous_low_risk` mode.
   - **Write / financial / regulated chains (`effect === "write"`)**: `medium` or `high` risk → held in **HITL Approval Queue** in `/admin/sevolve` with full diff, expected token/latency savings, and 1-click **Approve & Myelinate**.

### 7.3 Automatic Demyelination (Self-Healing Rollback)
A live myelinated macro-capability is **automatically demyelinated (rolled back)** to individual exploratory hops if ANY of the following occurs:
- `smass` detects breaking schema drift on any constituent node $N_i$.
- Live Golden Eval score drops below `minGoldenPassRatePct`.
- `sfield` records $\ge 2$ claim verification flags or unauthorized grant attempts.
- Human dismissal rate spikes $> 2\times$ baseline.

Because every `MyelinatedPathway` stores its `rollbackSnapshot`, demyelination is atomic and zero-downtime—traffic immediately falls back to live node-by-node discovery so the network can naturally re-wire around the changed node.

---

## 8. Concrete End-to-End Walkthrough (Using Existing Platform Apps)

Consider 4 completely independent apps that know nothing about each other:
1. **`Brokerage Holdings`** publishes: `receives: [customer.mid]` → `gives: [wealth.cash.excess@v1]`
2. **`Goal Planner`** publishes: `receives: [customer.mid, wealth.cash.excess@v1]` → `gives: [wealth.goal.shortfall@v1]`
3. **`PZN / Treatment Selector`** publishes: `receives: [customer.mid, wealth.goal.shortfall@v1]` → `gives: [pzn.treatment.decision@v1]`
4. **`Funding Portal`** publishes: `receives: [pzn.treatment.decision@v1, sfield.eligibility.grant@v1]` → `gives: [funding.transfer.completed@v1]`

**Day 1 (Discovery):**
- A customer asks *"Am I on track for my emergency savings?"*
- `Brokerage Holdings` detects \$12,000 idle cash (`wealth.cash.excess@v1`).
- `Goal Planner` picks it up and detects a \$4,000 goal shortfall (`wealth.goal.shortfall@v1`).
- `PZN / TS` picks it up, emits an eligible treatment decision (`allowedTools: ["funding.transfer"]`), and `sfield` mints a 5-minute TTL `EligibilityGrant`.
- `sphoton` renders a verified transfer card; the customer clicks **Confirm** (`ui.outcome.human = completed`).
- All 3 edges strengthen from `0.30 → 0.42`. Meanwhile, a competing speculative edge to a `Promo Banner` app gets dismissed 4 times and decays `0.30 → 0.11 → pruned`.

**Day 14 (Myelination):**
- After 15 successful verified runs with 0 claim flags and 98% Golden Eval pass rate, all 3 edges exceed `w >= 0.85`.
- `sevolve` detects the chain and proposes a new emergent macro-capability:
  - **`Idle Cash → Goal Auto-Funding`** (`receives: [customer.mid]` → `gives: [funding.transfer.completed@v1]`)
  - Projected savings: **-62% LLM tokens**, **-1.4s latency** (skips 3 discovery/routing LLM calls while preserving `sfield` TTL grants & `sphoton` confirmation).
- Because `Funding Portal` is a `write` node, `sevolve` queues it for 1-click HITL approval. An operator approves it in `/admin/sevolve`.
- Now **that emergent macro-capability itself becomes a single reusable neuron** that future apps (e.g., a new `Tax Optimizer` app) can wire into automatically!

---

## 9. API & UI Integration Plan (When Implemented)

### 9.1 Planned Standalone Files
- `packages/sevolve/mesh-contracts.ts` — Zod schemas for `NeuralNodeManifest`, `SignalEnvelope`, `SynapseEdge`, `MyelinatedPathway`.
- `packages/sevolve/mesh-engine.ts` — Pure Hebbian weight engine, contract matcher, decay/pruning loop, and myelination scanner.
- `packages/sevolve/myelination-compiler.ts` — Compiles a `strong` node chain into a `sfield.workflow.v1` specification + emergent `NeuralNodeManifest`.
- `apps/server/sevolve-mesh-bridge.ts` — Registers built-in platform apps (`Brokerage`, `PZN / TS`, `Funding`, `Holdings`, `Goals`, `sphoton`) as neural nodes and feeds live `sfield` + `senergy` + `sphoton` events into `MeshEngine`.
- `tests/sevolve-mesh.test.ts` — Unit + integration tests verifying zero-trust privilege narrowing, LTP/LTD weight updates, pruning, myelination compilation, and drift-triggered demyelination.

### 9.2 Planned Admin API Endpoints (`/api/admin/sevolve/mesh/*`)
| Endpoint | Purpose |
|---|---|
| `GET /api/admin/sevolve/mesh` | Returns all registered `NeuralNodeManifest`s, `SynapseEdge`s (with weights/states), and `MyelinatedPathway`s. |
| `POST /api/admin/sevolve/mesh/nodes` | Dynamically register a new independent app neuron (`receives` / `gives`) and auto-seed nascent synapses. |
| `POST /api/admin/sevolve/mesh/signal` | Inject a live or simulated `SignalEnvelope` to watch propagation, grant checks, and Hebbian weight updates in real time. |
| `POST /api/admin/sevolve/mesh/myelinate/:pathwayId` | Approve, reject, or demyelinate (rollback) an emergent macro-capability. |

### 9.3 Planned Admin UI Extension (`/admin/sevolve`)
Add a **Neural Mesh** view tab inside `/admin/sevolve`:
- **Interactive Synaptic Graph**: Nodes sized by firing volume; edges styled by weight (`nascent` dashed, `active` solid, `strong` glowing, `myelinated` thick braided bundle, `pruned` faded).
- **Register Independent App Drawer**: Plug in any new app by declaring only its `receives` & `gives` signals—watch compatible synapses immediately appear.
- **Emergent Capabilities (Myelination Queue)**: Inspect auto-discovered multi-app chains, view Shadow Golden Eval score + `senergy` token/latency savings, and click **Approve & Myelinate** or **Demyelinate (Rollback)**.

---

## 10. Phased Implementation Roadmap

| Phase | Scope | Exit Criteria |
|---|---|---|
| **Phase 1: Registry & Synaptic Ledger** | `mesh-contracts.ts`, `mesh-engine.ts`, durable `sevolve-mesh.json`, manifest registration for existing apps | Apps declare `receives`/`gives`; `smass` auto-matches compatible nascent synapses; boundary test passes (0 UI/server imports). |
| **Phase 2: Live Reinforcement Wiring** | Hook `sphoton` outcomes, `sfield` grant/claim checks, and `senergy` token/latency costs into `MeshEngine.recordTrace()` | Real chat & card interactions update edge weights via LTP/LTD; dismissed/unsafe edges prune automatically. |
| **Phase 3: Myelination Compiler & Gate** | `myelination-compiler.ts` generating `sfield.workflow.v1` + Shadow Golden Eval Gate + atomic demyelination | Strong multi-hop chains compile into emergent macro-capabilities; schema drift triggers automatic demyelination. |
| **Phase 4: Interactive Neural Mesh UI** | Graph visualization, Signal Simulator, and Myelination Approval Queue in `/admin/sevolve` | Visually verified in Light & Dark modes with 0 console errors; live demo shows 3 independent apps self-assembling into 1 macro-capability. |

---

## 11. Patentability & Technical Differentiation Notes (For IP Counsel)

To anchor novelty over generic pub/sub registries, Blackboard systems, MCP/A2A discovery, and ungoverned SOAN research, claims should focus on the **integrated technical control loop**:

1. **Zero-Trust Monotone Privilege Narrowing Across Emergent Synapses**: Preventing boundary metadata collapse in self-organizing multi-app networks by intersecting RBAC, external decision `allowedTools`, and scoped per-hop TTL `EligibilityGrant`s inside every propagating signal envelope.
2. **Multi-Objective Metabolic-Safety Hebbian Weighting**: Updating inter-service synaptic weights jointly from verified-UI human outcomes (`sphoton`), cryptographic/eval safety compliance (`sfield`), and real-time compute/token cost (`senergy`), rather than unconstrained LLM self-scoring.
3. **Eval-Gated Pathway Myelination with Drift-Triggered Atomic Demyelination**: Automatically compiling high-weight emergent service chains into deterministic executable workflows (eliminating LLM routing overhead and latency), gating promotion on a shadow golden evaluation threshold, and atomically rolling back to exploratory routing upon upstream schema drift (`smass`) or runtime claim-verification failure.
