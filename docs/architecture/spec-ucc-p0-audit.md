# SPEC-UCC P0 Audit — Baseline Verification & `sfield` GraphService Gap Analysis

**Audited Commit:** `11d66956b0e34416fb6e0154aab6ccebef14659d` (`233/233` tests passing)  
**Companion Spec:** [spec-ucc-v1.md](./spec-ucc-v1.md)  
**Purpose:** Verify what `vendor/sfield`, `packages/smass`, `packages/sphoton`, `packages/senergy`, and `packages/sevolve` already support at the code level—and identify exact line-cited gaps that MUST be closed before P2/P3 execution claims can pass.

---

## 1. What Is Already Production-Ready in `vendor/sfield` (Reuse, Do Not Rebuild)

Direct inspection of `vendor/sfield/packages/core/src/types/tool.ts` and `vendor/sfield/packages/core/src/runtime/execution-scope.ts` confirms that the lower-level governed tool substrate is **already strongly aligned with UCC**:

| Capability Needed by SPEC-UCC | Existing Implementation | Status |
|---|---|---|
| Immutable `id@version` tool contracts & definition digest | `ToolDefinition` (`types/tool.ts:62–87`) with `ref`, `digest`, `buildDigest`, `outputSelect` | **Ready** |
| Effect, resource, classification, approval, cost & conflict-key policies | `ToolPolicy` (`types/tool.ts:17–32`) & `ToolResource` (`types/tool.ts:42–45`) | **Ready** |
| Idempotency & deduplication contracts for writes | `DeduplicationContract` (`types/tool.ts:34–40`) | **Ready** |
| 3-phase adapter contract (`prepare`, `execute`, `reconcile`) separating transport from effect certainty | `ToolAdapter` (`types/tool.ts:198–204`) & `AdapterResult.effect: "not_started" \| "none" \| "confirmed" \| "unknown"` (`types/tool.ts:172–180`) | **Ready** |
| Distinct `outcome_unknown` tool status | `ToolResult.status: "succeeded" \| "failed" \| "outcome_unknown"` (`types/tool.ts:228–237`) | **Ready** |
| Durable external scopes with `open()`, `reopen()`, `suspend()`, `checkpoint()`, lease renewal & persistence | `ExternalExecutionScope` (`runtime/execution-scope.ts:58–120`) | **Ready** |

---

## 2. Exact P0 Gaps Found in `vendor/sfield/packages/core/src/graph/state-graph.ts`

While `GraphService` already implements node execution, conditional edges, parallel fan-out, interrupts, and checkpoint tracking, **7 concrete gaps** violate SPEC-UCC v1.0 invariants and must be fixed in `vendor/sfield` during P2/P3:

| ID | File & Lines | Observed Baseline Behavior | UCC Clause Violated | Required Fix (Phase) |
|---|---|---|---|---|
| **G1** | `state-graph.ts:174, 565–571` | `this.runs = new Map(...)` in memory only (FIFO evicted at `maxRuns = 200`). Server restart destroys interrupted runs and checkpoints. | **UCC-011** (Durable wait/resume & recovery) | Persist `GraphRunRecord` & `GraphCheckpoint` via `ExecutionPersistence` (SQLite/Postgres/Memory store). (**P3**) |
| **G2** | `state-graph.ts:537–558` | Every `ctx.callTool()` opens a **fresh** `ExecutionScope` with hardcoded `budget: { maxToolCalls: 4 }` and closes it immediately—resetting call counts and cost on every node! | **UCC-012** (Shared parent-child budget; no budget reset across nodes/retries/resume) | Open **one shared run-level `ExecutionScope`** per `GraphService.run()` (reopened on `resume()`), passing cumulative `maxToolCalls` & `maxCostMicroUsd` budgets across all nodes and parallel branches. (**P2**) |
| **G3** | `state-graph.ts:382, 538` | `nodePreset = node.preset ?? defaultPreset` and `effectivePreset = presetOverride ?? preset` allow a node or handler to specify a **wider** preset than the parent run (e.g. `autonomous` inside a `read_only` run). | **UCC-004, UCC-010** (Monotone non-escalation) | Enforce strict monotone preset intersection `minPrivilegePreset(runPreset, nodePreset, override)`—reject or clamp any widening attempt. (**P2**) |
| **G4** | `execution-scope.ts:16–23`, `state-graph.ts:214–220` | Neither `ExecutionScopeOptions` nor `GraphService.run()` accepts an `allowedTools?: readonly string[]` lock list. | **UCC-010** (Pinned capability lock & TS `RBAC ∩ allowedTools` intersection) | Add `allowedTools?: readonly string[]` to `ExecutionScopeOptions` and enforce exact membership inside `scope.registry.execute()`. (**P2**) |
| **G5** | `state-graph.ts:386–415` | `parallel` uses unbounded `Promise.all()`, fails fast without recording partial branch outputs, and defaults to shallow `Object.assign` merge. | **UCC-007, UCC-012** (Bounded concurrency & slot-isolated joins) | Support `maxConcurrency` on `GraphParallelNode` and have CIR/1 lowering always emit slot-isolated `merge` reducers (`outputs[nodeId] = patch`) + read-only `onError` handling. (**P2**) |
| **G6** | `state-graph.ts:295–348` | `forkAndReplay()` allows replaying from any historical checkpoint even if later checkpoints executed `write` or `destructive` tools. | **§8.3 / UCC-011** (Reject unsafe replay/fork of mutation checkpoints) | Tag each checkpoint tool call with `effect`; block `forkAndReplay()` when discarded or re-executed checkpoints contain `write`/`destructive` effects unless explicitly in `dryRun` mock mode. (**P3**) |
| **G7** | `state-graph.ts:116, 487–510` | `GraphRunRecord.status` only supports `"completed" \| "interrupted" \| "failed"`. A tool returning `status: "outcome_unknown"` does not transition the run into `reconciliation_required`. | **§8.1 / UCC-011** (Explicit reconciliation state on unknown side effects) | Extend status union (or UCC run-view projection) to handle `waiting_input`, `waiting_approval`, `cancelled`, `partially_completed`, and `reconciliation_required` when any tool returns `outcome_unknown`. (**P3**) |

---

## 3. Baseline Audit of Supporting Packages

### `packages/smass/contracts.ts`
- **Ready today**: Field primitive types (`smassFieldTypeSchema`), display formats (`currency_cents`, `currency`, `percent`, `month`, `date`, `number`, `text`, `series`), data classifications (`public`, `internal`, `confidential`, `pii`), versioned tool refs (`smassToolRefSchema`), relations, computed fields, and aggregations.
- **Needed in P1**: Versioned standalone **Semantic Type Descriptors** (`id@version`, JSON Schema, explicit `unit`/`currency` code, `identityNamespace`, `classification`, `freshness`, additive minor-version compatibility checker, and registered conversion capability refs).

### `packages/contracts/self-service-pzn.ts` (Reusable Asset for `CIR/1` `switch`)
- **Ready today**: Clean declarative boolean tree (`PznRuleGroup` with `AND`/`OR` + `PznRuleClause` with typed operators `eq/ne/gt/gte/lt/lte/in/not_in/contains/exists`).
- **Action in P2**: Generalize this pure predicate AST into `packages/composition/` for `CIR/1` `switch` nodes so the platform maintains one declarative predicate engine rather than inventing a second expression language.

### `packages/senergy/` & `packages/sevolve/`
- `packages/senergy/` is already standalone (zero UI/server imports) with per-user/MID/tenant metering and enforcement; P3 adds parent-child budget reservation hooks into `GraphService`.
- `packages/sevolve/` is already standalone with durable state, shadow eval gating, and atomic rollback; P6 wires repeated-subgraph discovery into the same `CIR/1` compiler & clause-level evidence gate (replacing aggregate-only gating per **UCC-016**).

---

## 4. Recommended Immediate Next Step (P1–P2 Vertical Slice)

Before refactoring all legacy routes or vertical packs, prove the full spine in one tight milestone:
1. **Fix G2, G3, G4, G5** in `vendor/sfield/packages/core` (shared run-level `ExecutionScope`, monotone preset narrowing, `allowedTools` lock enforcement, bounded parallel concurrency) + unit tests.
2. **Create `packages/composition/`** (pure, zero UI/domain/server imports—enforced by boundary test **UCC-003**) with `ucc/1` manifest schema, `smass` semantic type compatibility checker, and `cir/1` read-only compiler + `GraphService` lowerer.
3. **Compile & run `finance.goal_readiness@1.0.0`** composing existing `portfolio.snapshot.read@1.0.0` + `goal.progress.read@1.0.0` with a **failing fake LLM provider** to witness **UCC-001, UCC-002, UCC-006, UCC-007, UCC-009** passing end-to-end.
