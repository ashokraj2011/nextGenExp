import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  GitBranch,
  Play,
  Plus,
  Rocket,
  Search,
  Trash2,
  XCircle,
} from "lucide-react";
import type {
  PznContext,
  PznContextInput,
  PznStudioWorkspaceState,
  PznTsEvaluationResult,
} from "../../packages/contracts/self-service-pzn";
import { api, toolSetupErrorMessage } from "./api";

interface TreatmentMapRow {
  context: PznContext;
  attachmentIndex: number;
  contentId: string;
  contentTitle: string;
  subcontextId: string;
  rank: number;
  ruleIds: string[];
  ruleMatchMode: "all" | "any";
  missingRuleIds: string[];
  hasConflict: boolean;
}

function slugSubcontext(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^[^a-z]+/, "").slice(0, 60);
}

export function TreatmentMapPanel({
  workspace,
  onWorkspaceUpdate,
  onJumpToContext,
  onJumpToRule,
  onJumpToSimulator,
}: {
  workspace: PznStudioWorkspaceState;
  onWorkspaceUpdate: (ws: PznStudioWorkspaceState, notice: string) => void;
  onJumpToContext: (contextId: string) => void;
  onJumpToRule: (ruleId: string) => void;
  onJumpToSimulator: (contextId: string, subcontextId?: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [contextFilter, setContextFilter] = useState<string>("all");
  const [subcontextFilter, setSubcontextFilter] = useState<string>("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Quick Add Mapping form state
  const [addContextId, setAddContextId] = useState<string>(workspace.contexts[0]?.contextId ?? "");
  const [addSubcontext, setAddSubcontext] = useState<string>("cash_optimization");
  const [addContentId, setAddContentId] = useState<string>(workspace.contents[0]?.contentId ?? "");
  const [addRuleIds, setAddRuleIds] = useState<string[]>(workspace.rules[0] ? [workspace.rules[0].ruleId] : []);
  const [addMatchMode, setAddMatchMode] = useState<"all" | "any">("all");

  // Inline Live Simulation state
  const [simMid, setSimMid] = useState<string>(workspace.customers[0]?.syntheticMid ?? "");
  const [simContextId, setSimContextId] = useState<string>(workspace.contexts[0]?.contextId ?? "");
  const [simSubcontextId, setSimSubcontextId] = useState<string>("");
  const [simUseDraft, setSimUseDraft] = useState<boolean>(true);
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState<PznTsEvaluationResult | null>(null);

  const rulesById = useMemo(() => new Map(workspace.rules.map((r) => [r.ruleId, r])), [workspace.rules]);
  const contentsById = useMemo(() => new Map(workspace.contents.map((c) => [c.contentId, c])), [workspace.contents]);

  const rows = useMemo<TreatmentMapRow[]>(() => {
    const out: TreatmentMapRow[] = [];
    for (const ctx of workspace.contexts) {
      const seenPairs = new Set<string>();
      const sorted = ctx.attachments
        .map((att, idx) => ({ att, idx }))
        .sort((a, b) => a.att.rank - b.att.rank);
      for (const { att, idx } of sorted) {
        const sub = att.subcontextId ?? "";
        const pairKey = `${ctx.contextId}::${sub}::${att.contentId}`;
        const hasConflict = seenPairs.has(pairKey);
        seenPairs.add(pairKey);
        const missingRuleIds = att.ruleIds.filter((rId) => !rulesById.has(rId));
        out.push({
          context: ctx,
          attachmentIndex: idx,
          contentId: att.contentId,
          contentTitle: contentsById.get(att.contentId)?.title ?? att.contentId,
          subcontextId: sub,
          rank: att.rank,
          ruleIds: att.ruleIds,
          ruleMatchMode: att.ruleMatchMode,
          missingRuleIds,
          hasConflict,
        });
      }
    }
    return out;
  }, [workspace.contexts, rulesById, contentsById]);

  const allSubcontexts = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) if (r.subcontextId) set.add(r.subcontextId);
    return Array.from(set).sort();
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (contextFilter !== "all" && r.context.contextId !== contextFilter) return false;
      if (subcontextFilter !== "all" && (r.subcontextId || "global") !== subcontextFilter) return false;
      if (!q) return true;
      return (
        r.context.contextId.toLowerCase().includes(q) ||
        r.context.displayName.toLowerCase().includes(q) ||
        r.subcontextId.toLowerCase().includes(q) ||
        r.contentId.toLowerCase().includes(q) ||
        r.contentTitle.toLowerCase().includes(q) ||
        r.ruleIds.some((id) => id.toLowerCase().includes(q) || (rulesById.get(id)?.name.toLowerCase().includes(q) ?? false))
      );
    });
  }, [rows, contextFilter, subcontextFilter, search, rulesById]);

  const simEvalByContent = useMemo(() => {
    if (!simResult) return new Map<string, { eligible: boolean; reason: string; reasonCode: string }>();
    const map = new Map<string, { eligible: boolean; reason: string; reasonCode: string }>();
    for (const c of simResult.eligibleContents) {
      map.set(`${simResult.contextId}::${c.contentId}`, { eligible: true, reason: c.reason, reasonCode: c.reasonCode });
    }
    for (const c of simResult.filteredOutContents) {
      map.set(`${simResult.contextId}::${c.contentId}`, { eligible: false, reason: c.reason, reasonCode: c.reasonCode });
    }
    return map;
  }, [simResult]);

  async function saveContextAttachments(ctx: PznContext, nextAttachments: PznContext["attachments"], msg: string) {
    setBusy(true);
    setError("");
    try {
      const payload: PznContextInput = {
        contextId: ctx.contextId,
        displayName: ctx.displayName,
        description: ctx.description,
        channel: ctx.channel,
        contextRuleIds: ctx.contextRuleIds,
        attachments: nextAttachments.map((a, idx) => ({
          contentId: a.contentId,
          ...(a.subcontextId ? { subcontextId: a.subcontextId } : {}),
          rank: idx + 1,
          ruleIds: a.ruleIds,
          ruleMatchMode: a.ruleMatchMode,
        })),
      };
      const res = await api.pznSaveContext(payload);
      onWorkspaceUpdate(res.workspace, msg);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function addMapping() {
    const ctx = workspace.contexts.find((c) => c.contextId === addContextId);
    if (!ctx || !addContentId) return;
    const cleanSub = slugSubcontext(addSubcontext);
    const existingIdx = ctx.attachments.findIndex(
      (a) => a.contentId === addContentId && (a.subcontextId ?? "") === cleanSub,
    );
    const next = ctx.attachments.slice();
    const entry = {
      contentId: addContentId,
      ...(cleanSub ? { subcontextId: cleanSub } : {}),
      rank: existingIdx >= 0 ? ctx.attachments[existingIdx]!.rank : ctx.attachments.length + 1,
      ruleIds: addRuleIds,
      ruleMatchMode: addMatchMode,
    };
    if (existingIdx >= 0) {
      next[existingIdx] = entry;
    } else {
      next.push(entry);
    }
    await saveContextAttachments(
      ctx,
      next,
      `${existingIdx >= 0 ? "Updated" : "Mapped"} ${ctx.contextId}${cleanSub ? ` / ${cleanSub}` : ""} + ${addContentId} ↔ ${addRuleIds.length ? addRuleIds.join(", ") : "all customers"}.`,
    );
  }

  async function moveRow(row: TreatmentMapRow, direction: -1 | 1) {
    const sorted = [...row.context.attachments].sort((a, b) => a.rank - b.rank);
    const pos = sorted.findIndex(
      (a) => a.contentId === row.contentId && (a.subcontextId ?? "") === row.subcontextId && a.rank === row.rank,
    );
    const target = pos + direction;
    if (pos < 0 || target < 0 || target >= sorted.length) return;
    [sorted[pos], sorted[target]] = [sorted[target]!, sorted[pos]!];
    await saveContextAttachments(row.context, sorted, `Reordered "${row.contentTitle}" to Rank #${target + 1}.`);
  }

  async function removeRow(row: TreatmentMapRow) {
    const next = row.context.attachments.filter((_, i) => i !== row.attachmentIndex);
    await saveContextAttachments(row.context, next, `Removed mapping for "${row.contentTitle}" from ${row.context.displayName}.`);
  }

  async function publishContext(ctx: PznContext) {
    setBusy(true);
    setError("");
    try {
      const res = await api.pznPublishContext(ctx.contextId, "Published from Treatment Map");
      onWorkspaceUpdate(res.workspace, `Published "${ctx.displayName}" Treatment Map${res.publication ? ` (v${res.publication.version})` : ""}.`);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function runQuickSimulation(overrideCtxId?: string, overrideSub?: string) {
    const targetCtx = overrideCtxId ?? simContextId;
    const targetSub = overrideSub !== undefined ? overrideSub : simSubcontextId;
    if (!simMid || !targetCtx) return;
    setSimLoading(true);
    setError("");
    try {
      const result = await api.pznEvaluateTs({
        mid: simMid,
        contextId: targetCtx,
        ...(targetSub ? { subcontextId: targetSub } : {}),
        useDraft: simUseDraft,
      });
      setSimResult(result);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setSimLoading(false);
    }
  }

  const unmappedCount = rows.filter((r) => r.ruleIds.length === 0).length;
  const issueCount = rows.filter((r) => r.missingRuleIds.length > 0 || r.hasConflict).length;

  return (
    <div className="tm-shell">
      {error && <p className="pzn-error" role="alert">{error}</p>}

      {/* Summary & Health Strip */}
      <div className="tm-summary-strip">
        <div className="tm-stat">
          <strong>{rows.length}</strong>
          <span>Treatment Mappings</span>
        </div>
        <div className="tm-stat">
          <strong>{allSubcontexts.length || 1}</strong>
          <span>Subcontexts</span>
        </div>
        <div className="tm-stat">
          <strong>{new Set(rows.flatMap((r) => r.ruleIds)).size} / {workspace.rules.length}</strong>
          <span>Active Rules Mapped</span>
        </div>
        <div className="tm-stat">
          <strong className={issueCount > 0 ? "is-warn" : "is-ok"}>
            {issueCount === 0 ? "0 Conflicts" : `${issueCount} Issue(s)`}
          </strong>
          <span>{unmappedCount > 0 ? `${unmappedCount} open (no rule gate)` : "All mappings rule-gated"}</span>
        </div>
      </div>

      {/* Quick Create Context / Subcontext + Content <-> Rule Mapping */}
      <section className="pzn-panel tm-create-card" aria-label="Create Treatment Map rule mapping">
        <div className="pzn-panel-head">
          <div>
            <h2><GitBranch size={16} aria-hidden="true" /> Treatment Map · Context / Subcontext + Content ↔ Rule Mappings</h2>
            <p className="pzn-subtitle">
              Map any Context &amp; Subcontext + Content item to one or more Eligibility Rules, rank priority, and test live against real customers.
            </p>
          </div>
          {workspace.contexts.some((c) => c.hasUnpublishedChanges) && (
            <button
              type="button"
              className="pzn-btn pzn-btn-primary pzn-btn-sm"
              disabled={busy}
              onClick={() => {
                const draftCtx = workspace.contexts.find((c) => c.hasUnpublishedChanges);
                if (draftCtx) void publishContext(draftCtx);
              }}
            >
              <Rocket size={13} aria-hidden="true" /> Publish Draft Mappings
            </button>
          )}
        </div>

        <div className="tm-builder-grid">
          <label className="tm-field">
            <span>Context</span>
            <select value={addContextId} onChange={(e) => setAddContextId(e.target.value)}>
              {workspace.contexts.map((c) => (
                <option key={c.contextId} value={c.contextId}>{c.displayName} ({c.contextId})</option>
              ))}
            </select>
          </label>
          <label className="tm-field">
            <span>Subcontext (optional)</span>
            <input
              type="text"
              value={addSubcontext}
              placeholder="e.g. cash_optimization, home_savings"
              list="tm-subcontext-suggestions"
              onChange={(e) => setAddSubcontext(e.target.value)}
            />
            <datalist id="tm-subcontext-suggestions">
              {allSubcontexts.map((s) => <option key={s} value={s} />)}
              <option value="cash_optimization" />
              <option value="home_savings" />
              <option value="account_protection" />
              <option value="onboarding_funding" />
            </datalist>
          </label>
          <label className="tm-field">
            <span>Content Item</span>
            <select value={addContentId} onChange={(e) => setAddContentId(e.target.value)}>
              {workspace.contents.map((c) => (
                <option key={c.contentId} value={c.contentId}>{c.title} ({c.contentId})</option>
              ))}
            </select>
          </label>
          <label className="tm-field">
            <span>Rule Match Mode</span>
            <select value={addMatchMode} onChange={(e) => setAddMatchMode(e.target.value as "all" | "any")}>
              <option value="all">ALL mapped rules must pass (AND)</option>
              <option value="any">ANY mapped rule passes (OR)</option>
            </select>
          </label>
        </div>

        <div className="tm-rule-picker">
          <span className="tm-rule-picker-label">Bind Eligibility Rules:</span>
          <div className="pzn-rule-chips">
            {workspace.rules.map((r) => {
              const checked = addRuleIds.includes(r.ruleId);
              return (
                <button
                  key={r.ruleId}
                  type="button"
                  className={"pzn-rule-chip" + (checked ? " is-checked" : "")}
                  onClick={() => setAddRuleIds((prev) => checked ? prev.filter((id) => id !== r.ruleId) : [...prev, r.ruleId])}
                >
                  {r.name}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="pzn-btn pzn-btn-primary pzn-btn-sm"
            disabled={busy || !addContextId || !addContentId}
            onClick={() => void addMapping()}
          >
            <Plus size={13} aria-hidden="true" /> Save Mapping
          </button>
        </div>
      </section>

      {/* Inline Live Treatment Map Simulator Bar */}
      <section className="pzn-panel tm-sim-bar" aria-label="Test Treatment Map live">
        <div className="tm-sim-controls">
          <label className="tm-field">
            <span>Test Persona / MID</span>
            <select value={simMid} onChange={(e) => setSimMid(e.target.value)}>
              {workspace.customers.map((c) => (
                <option key={c.syntheticMid} value={c.syntheticMid}>{c.displayName} ({c.syntheticMid})</option>
              ))}
            </select>
          </label>
          <label className="tm-field">
            <span>Context</span>
            <select value={simContextId} onChange={(e) => setSimContextId(e.target.value)}>
              {workspace.contexts.map((c) => (
                <option key={c.contextId} value={c.contextId}>{c.displayName}</option>
              ))}
            </select>
          </label>
          <label className="tm-field">
            <span>Subcontext Scope</span>
            <select value={simSubcontextId} onChange={(e) => setSimSubcontextId(e.target.value)}>
              <option value="">All subcontexts</option>
              {allSubcontexts.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="tm-checkbox">
            <input type="checkbox" checked={simUseDraft} onChange={(e) => setSimUseDraft(e.target.checked)} />
            <span>Include draft edits</span>
          </label>
          <button
            type="button"
            className="pzn-btn pzn-btn-primary pzn-btn-sm"
            disabled={simLoading || !simMid || !simContextId}
            onClick={() => void runQuickSimulation()}
          >
            <Play size={13} aria-hidden="true" /> {simLoading ? "Testing…" : "Test Treatment Map"}
          </button>
        </div>

        {simResult && (
          <div className="tm-sim-summary" role="status">
            <strong>
              Live Test Result for {simResult.customerDisplayName}
              {simResult.subcontextId ? ` · subcontext: ${simResult.subcontextId}` : ""}:
            </strong>{" "}
            <span className="tm-pill-ok">{simResult.eligibleContents.length} Eligible</span>{" "}
            <span className="tm-pill-muted">{simResult.filteredOutContents.length} Filtered Out</span>{" "}
            <span className="tm-sim-time">({simResult.durationMs}ms · {simResult.sourceMode === "draft_preview" ? "Draft preview" : `Published v${simResult.publicationVersion}`})</span>
          </div>
        )}
      </section>

      {/* Filter & Treatment Map Table */}
      <section className="pzn-panel" aria-label="Treatment Map table">
        <div className="tm-filter-bar">
          <div className="tm-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              placeholder="Filter by context, subcontext, content, or rule…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select aria-label="Filter by context" value={contextFilter} onChange={(e) => setContextFilter(e.target.value)}>
            <option value="all">All contexts ({workspace.contexts.length})</option>
            {workspace.contexts.map((c) => <option key={c.contextId} value={c.contextId}>{c.displayName}</option>)}
          </select>
          <select aria-label="Filter by subcontext" value={subcontextFilter} onChange={(e) => setSubcontextFilter(e.target.value)}>
            <option value="all">All subcontexts</option>
            <option value="global">Global (no subcontext)</option>
            {allSubcontexts.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>

        <div className="tm-table-wrap">
          <table className="tm-table">
            <thead>
              <tr>
                <th>Rank</th>
                <th>Context / Subcontext</th>
                <th>Content Item</th>
                <th>Mapped Eligibility Rule(s)</th>
                <th>Status / Live Test</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="tm-empty-cell">No treatment mappings match the current filter.</td>
                </tr>
              ) : filteredRows.map((row) => {
                const evalRes = simEvalByContent.get(`${row.context.contextId}::${row.contentId}`);
                return (
                  <tr key={`${row.context.contextId}-${row.attachmentIndex}-${row.contentId}`} className={evalRes ? (evalRes.eligible ? "is-sim-pass" : "is-sim-fail") : ""}>
                    <td>
                      <span className="pzn-rank-pill">#{row.rank}</span>
                    </td>
                    <td>
                      <button type="button" className="tm-link-btn" onClick={() => onJumpToContext(row.context.contextId)}>
                        <strong>{row.context.displayName}</strong>
                      </button>
                      <div className="tm-cell-sub">
                        <code>{row.context.contextId}</code>
                        {row.subcontextId ? (
                          <span className="tm-subctx-pill">/ {row.subcontextId}</span>
                        ) : (
                          <span className="tm-subctx-pill is-global">/ global</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <strong>{row.contentTitle}</strong>
                      <div className="tm-cell-sub"><code>{row.contentId}</code></div>
                    </td>
                    <td>
                      <div className="tm-rule-list">
                        <span className="tm-mode-chip">{row.ruleMatchMode.toUpperCase()}</span>
                        {row.ruleIds.length === 0 ? (
                          <span className="tm-open-note">All customers (no rule gate)</span>
                        ) : row.ruleIds.map((rId) => {
                          const rule = rulesById.get(rId);
                          return (
                            <button
                              key={rId}
                              type="button"
                              className={"tm-rule-pill" + (!rule ? " is-missing" : "")}
                              onClick={() => rule && onJumpToRule(rId)}
                            >
                              {rule ? rule.name : `Missing: ${rId}`}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td>
                      <div className="tm-status-stack">
                        <span className={"pzn-badge " + (row.context.hasUnpublishedChanges ? "is-warn" : "is-published")}>
                          {row.context.hasUnpublishedChanges ? "Draft edit" : `Published v${row.context.publishedVersion}`}
                        </span>
                        {(row.hasConflict || row.missingRuleIds.length > 0) && (
                          <span className="tm-warn-tag">
                            <AlertTriangle size={12} aria-hidden="true" /> {row.hasConflict ? "Duplicate mapping" : "Missing rule"}
                          </span>
                        )}
                        {evalRes && (
                          <span className={"tm-eval-tag " + (evalRes.eligible ? "is-pass" : "is-fail")} title={evalRes.reason}>
                            {evalRes.eligible ? <CheckCircle2 size={12} aria-hidden="true" /> : <XCircle size={12} aria-hidden="true" />}
                            {evalRes.eligible ? "Eligible" : "Filtered out"}
                          </span>
                        )}
                      </div>
                      {evalRes && <p className="tm-eval-reason">{evalRes.reason}</p>}
                    </td>
                    <td>
                      <div className="tm-row-actions">
                        <button type="button" className="pzn-btn pzn-btn-sm" title="Move up" disabled={busy || row.rank === 1} onClick={() => void moveRow(row, -1)}>
                          <ArrowUp size={12} aria-hidden="true" />
                        </button>
                        <button type="button" className="pzn-btn pzn-btn-sm" title="Move down" disabled={busy || row.rank === row.context.attachments.length} onClick={() => void moveRow(row, 1)}>
                          <ArrowDown size={12} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="pzn-btn pzn-btn-sm"
                          title="Open in Full Simulator"
                          onClick={() => onJumpToSimulator(row.context.contextId, row.subcontextId || undefined)}
                        >
                          <Play size={12} aria-hidden="true" /> Test
                        </button>
                        <button type="button" className="pzn-btn pzn-btn-sm" title="Remove mapping" disabled={busy} onClick={() => void removeRow(row)}>
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
