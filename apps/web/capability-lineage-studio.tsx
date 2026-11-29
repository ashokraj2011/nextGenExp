import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Edit3,
  Eye,
  GitMerge,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
  XCircle,
  Zap,
} from "lucide-react";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import type {
  ApprovalResolverResult,
  CapabilityLineageEntry,
  CapabilityLineageResponse,
  ToolLineageNode,
} from "../../packages/contracts/capability-lineage";
import { adminPaths } from "../../packages/contracts/admin-paths";
import { api, toolSetupErrorMessage } from "./api";

type StudioTab = "lineage" | "approvals" | "llm";

export function CapabilityLineageSummaryCard({
  lineage,
  onOpenApprovals,
}: {
  lineage: CapabilityLineageResponse;
  onOpenApprovals?: () => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(lineage.entries[0]?.id ?? null);
  return (
    <section className="admin-card" aria-label="UX to Data Model to Tools Lineage" style={{ display: "grid", gap: "10px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        <div>
          <span style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", color: "var(--teal-dark)" }}>
            UX → Data Model → Tools · Mutability &amp; Approval Map
          </span>
          <h3 style={{ margin: "2px 0 0", fontSize: "0.95rem" }}>
            {lineage.summary.totalModels} Models · {lineage.summary.totalSelectTools} SELECT · {lineage.summary.totalUpdateTools} UPDATE ({lineage.summary.approvalGatedTools} approval-gated)
          </h3>
        </div>
        <div style={{ display: "inline-flex", gap: "6px", flexWrap: "wrap" }}>
          {onOpenApprovals && (
            <button type="button" className="secondary-button" style={{ padding: "4px 9px", fontSize: "0.74rem" }} onClick={onOpenApprovals}>
              Approval Loop ({lineage.summary.pendingApprovals} pending)
            </button>
          )}
          <a href={adminPaths.lineage} className="secondary-button" style={{ padding: "4px 9px", fontSize: "0.74rem", textDecoration: "none" }}>
            Open full Lineage Studio →
          </a>
        </div>
      </div>

      <div style={{ display: "grid", gap: "6px" }}>
        {lineage.entries.slice(0, 6).map((entry) => {
          const open = expandedId === entry.id;
          return (
            <div key={entry.id} style={{ border: "1px solid var(--border, #d8e4dc)", borderRadius: "9px", padding: "8px 10px", background: "var(--paper, #f8faf9)" }}>
              <div
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", cursor: "pointer", flexWrap: "wrap" }}
                onClick={() => setExpandedId(open ? null : entry.id)}
              >
                <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "0.82rem", fontWeight: 600 }}>
                  {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <span>{entry.modelLabel}</span>
                  <code style={{ fontSize: "0.72rem", color: "var(--muted)" }}>{entry.modelId}</code>
                  <span style={{ fontSize: "0.68rem", padding: "1px 6px", borderRadius: "999px", background: "#e0f2fe", color: "#075985" }}>{entry.domainId}</span>
                </div>
                <div style={{ display: "inline-flex", gap: "6px", fontSize: "0.7rem" }}>
                  <span style={{ padding: "1px 7px", borderRadius: "999px", background: "#f1f5f9", color: "#334155", fontWeight: 600 }}>
                    {entry.readOnlyCount} read-only
                  </span>
                  <span style={{ padding: "1px 7px", borderRadius: "999px", background: entry.updatableCount > 0 ? "#fef3c7" : "#f1f5f9", color: entry.updatableCount > 0 ? "#92400e" : "#64748b", fontWeight: 600 }}>
                    {entry.updatableCount} updatable
                  </span>
                  <span style={{ padding: "1px 7px", borderRadius: "999px", background: "#dcfce7", color: "#155331", fontWeight: 600 }}>
                    {entry.selectTools.length} SELECT · {entry.updateTools.length} UPDATE
                  </span>
                </div>
              </div>
              {open && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1.2fr 1.2fr", gap: "8px", marginTop: "8px", paddingTop: "8px", borderTop: "1px dashed var(--border)", fontSize: "0.74rem" }}>
                  <div>
                    <strong style={{ fontSize: "0.7rem", textTransform: "uppercase", color: "var(--muted)" }}>1. UX Surfaces</strong>
                    <ul style={{ margin: "4px 0 0", paddingLeft: "15px" }}>
                      {entry.uxSurfaces.length > 0 ? entry.uxSurfaces.map((u) => <li key={u.id}>{u.name}</li>) : <li style={{ color: "var(--muted)" }}>Dynamic UI eligible</li>}
                    </ul>
                  </div>
                  <div>
                    <strong style={{ fontSize: "0.7rem", textTransform: "uppercase", color: "var(--muted)" }}>2. Data Model Fields</strong>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "4px" }}>
                      {entry.fields.slice(0, 8).map((f) => (
                        <span
                          key={f.key}
                          style={{
                            padding: "1px 6px",
                            borderRadius: "6px",
                            fontSize: "0.69rem",
                            background: f.access === "updatable" ? "#fef3c7" : "#eef2f6",
                            color: f.access === "updatable" ? "#92400e" : "#334155",
                            border: f.access === "updatable" ? "1px solid #fcd34d" : "1px solid #cbd5e1",
                          }}
                        >
                          {f.access === "updatable" ? "✎" : "🔒"} {f.key}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div>
                    <strong style={{ fontSize: "0.7rem", textTransform: "uppercase", color: "var(--muted)" }}>3. Tools Called</strong>
                    <div style={{ display: "grid", gap: "3px", marginTop: "4px" }}>
                      {entry.selectTools.map((t) => (
                        <div key={t.toolRef}><span style={{ color: "#0369a1", fontWeight: 700 }}>SELECT</span> <code>{t.toolRef}</code></div>
                      ))}
                      {entry.updateTools.map((t) => (
                        <div key={t.toolRef}>
                          <span style={{ color: "#b45309", fontWeight: 700 }}>UPDATE</span> <code>{t.toolRef}</code>
                          {t.requiresApproval && <span style={{ marginLeft: "4px", color: "#991b1b", fontWeight: 600 }}>[Approval]</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function ApprovalLoopCard({
  approverResolverToolRef,
  approvals: initialApprovals,
  onChanged,
}: {
  approverResolverToolRef: string;
  approvals: CapabilityLineageResponse["pendingApprovals"];
  onChanged?: () => void;
}) {
  const [approvals, setApprovals] = useState(initialApprovals);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [commentById, setCommentById] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setApprovals(initialApprovals);
  }, [initialApprovals]);

  async function decide(approvalId: string, decision: "approve" | "deny", approverName?: string) {
    setBusyId(approvalId);
    setError("");
    setNotice("");
    try {
      const res = await api.decideCapabilityApproval({
        approvalId,
        decision,
        ...(approverName ? { actor: approverName } : {}),
        ...(commentById[approvalId]?.trim() ? { comment: commentById[approvalId].trim() } : {}),
      });
      setApprovals((prev) => prev.map((a) => (a.id === approvalId ? res.approval : a)));
      setNotice(
        decision === "approve"
          ? `Approved by ${res.approval.decidedBy ?? "approver"} & executed (${res.approval.executionResult?.sfieldRunId ?? "ok"}).`
          : `Denied approval ${approvalId} — no data was mutated.`,
      );
      onChanged?.();
    } catch (e) {
      setError(toolSetupErrorMessage(e));
    } finally {
      setBusyId(null);
    }
  }

  async function escalate(approvalId: string) {
    setBusyId(approvalId);
    setError("");
    setNotice("");
    try {
      const res = await api.escalateCapabilityApproval(approvalId, "SLA escalation triggered from Approval Loop");
      setApprovals((prev) => prev.map((a) => (a.id === approvalId ? res.approval : a)));
      setNotice(`Escalated ${approvalId} to ${res.escalation.toApprover} (${res.escalation.toRole}) and sent ${res.deliveries.length} signed notification(s).`);
      onChanged?.();
    } catch (e) {
      setError(toolSetupErrorMessage(e));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="admin-card" aria-label="Approval Loop Queue" style={{ display: "grid", gap: "10px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        <div>
          <span style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", color: "var(--teal-dark)" }}>
            Approval Loop · Resolved via {approverResolverToolRef}
          </span>
          <h3 style={{ margin: "2px 0 0", fontSize: "0.95rem" }}>
            {approvals.filter((a) => a.status === "pending").length} Pending · {approvals.length} Total Approval Request(s)
          </h3>
        </div>
        <a href={adminPaths.lineage} className="secondary-button" style={{ padding: "4px 9px", fontSize: "0.74rem", textDecoration: "none" }}>
          Test Approver Tool →
        </a>
      </div>

      {notice && <p role="status" style={{ margin: 0, fontSize: "0.78rem", color: "#155331", fontWeight: 600 }}>{notice}</p>}
      {error && <p className="admin-error" role="alert">{error}</p>}

      {approvals.length === 0 ? (
        <p style={{ margin: 0, fontSize: "0.8rem", color: "var(--muted)" }}>
          No approval requests yet. Trigger a gated <code>UPDATE</code> tool from the Lineage tab or Approval Tester to see the resolver tool route it here.
        </p>
      ) : (
        <div style={{ display: "grid", gap: "8px" }}>
          {approvals.map((item) => {
            const isPending = item.status === "pending";
            return (
              <div
                key={item.id}
                style={{
                  border: isPending ? "1px solid #f59e0b" : "1px solid var(--border, #d8e4dc)",
                  borderRadius: "10px",
                  padding: "10px 12px",
                  background: isPending ? "#fffbeb" : "var(--paper, #f8faf9)",
                  display: "grid",
                  gap: "6px",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                    <strong style={{ fontSize: "0.84rem" }}>{item.title}</strong>
                    <code style={{ fontSize: "0.72rem", color: "var(--muted)" }}>{item.id}</code>
                    <span
                      style={{
                        fontSize: "0.69rem",
                        padding: "1px 7px",
                        borderRadius: "999px",
                        fontWeight: 700,
                        background:
                          item.status === "executed" ? "#dcfce7" : item.status === "denied" ? "#fee2e2" : isPending ? "#fef3c7" : "#e2e8f0",
                        color:
                          item.status === "executed" ? "#155331" : item.status === "denied" ? "#991b1b" : isPending ? "#92400e" : "#334155",
                      }}
                    >
                      {item.status} · {item.riskLevel} risk
                    </span>
                    {item.dualControl && (
                      <span style={{ fontSize: "0.68rem", padding: "1px 6px", borderRadius: "999px", background: "#ede9fe", color: "#5b21b6", fontWeight: 700 }}>
                        dual control
                      </span>
                    )}
                  </div>
                  <span style={{ fontSize: "0.7rem", fontFamily: "monospace", color: "var(--muted)" }}>
                    sha256:{item.payloadDigest.slice(0, 12)}
                  </span>
                </div>

                <p style={{ margin: 0, fontSize: "0.8rem" }}>{item.summary}</p>

                {item.resolvedApprover && (
                  <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", fontSize: "0.74rem", background: "rgba(255,255,255,0.75)", border: "1px solid var(--border)", borderRadius: "8px", padding: "6px 9px" }}>
                    <span><strong>Approver (from tool):</strong> {item.resolvedApprover.name} ({item.resolvedApprover.role})</span>
                    <span><strong>Team:</strong> {item.resolvedApprover.team}</span>
                    <span><strong>Channel:</strong> {item.resolvedApprover.channel}</span>
                    <span><strong>SLA:</strong> {item.resolvedApprover.slaMinutes}m</span>
                    {item.resolverTrace?.policyRef && <span><strong>Policy:</strong> <code>{item.resolverTrace.policyRef}</code></span>}
                  </div>
                )}

                {item.escalationHistory && item.escalationHistory.length > 0 && (
                  <div style={{ fontSize: "0.73rem", background: "#fef3c7", border: "1px solid #fcd34d", borderRadius: "7px", padding: "5px 9px", color: "#92400e" }}>
                    <strong>SLA Escalations ({item.escalationHistory.length}):</strong>{" "}
                    {item.escalationHistory.map((e, i) => (
                      <span key={i}>{i > 0 ? " → " : ""}{e.fromApprover} → <strong>{e.toApprover}</strong> ({e.toRole})</span>
                    ))}
                  </div>
                )}

                {item.outboundDeliveries && item.outboundDeliveries.length > 0 && (
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center", fontSize: "0.71rem" }}>
                    <span style={{ color: "var(--muted)", fontWeight: 600 }}>Dispatched:</span>
                    {item.outboundDeliveries.slice(-3).map((d) => (
                      <span key={d.id} style={{ padding: "2px 7px", borderRadius: "999px", background: "#e0f2fe", color: "#075985" }}>
                        {d.channel} ({d.status})
                      </span>
                    ))}
                    {isPending && item.outboundDeliveries[item.outboundDeliveries.length - 1] && (
                      <a
                        href={item.outboundDeliveries[item.outboundDeliveries.length - 1]!.signedApproveUrl}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: "var(--teal-dark)", fontWeight: 600 }}
                      >
                        Signed 1-click Approve link ↗
                      </a>
                    )}
                  </div>
                )}

                {item.approvalContext && (
                  <details style={{ fontSize: "0.73rem" }}>
                    <summary style={{ cursor: "pointer", color: "var(--teal-dark)", fontWeight: 600 }}>
                      Inspect Approval Context &amp; Resolver Tool Trace
                    </summary>
                    <pre style={{ margin: "5px 0 0", padding: "8px", borderRadius: "7px", background: "#0f172a", color: "#e2e8f0", fontSize: "0.71rem", overflowX: "auto", maxHeight: "190px" }}>
                      {JSON.stringify({ approvalContext: item.approvalContext, resolverTrace: item.resolverTrace }, null, 2)}
                    </pre>
                  </details>
                )}

                {item.executionResult && (
                  <div style={{ fontSize: "0.75rem", color: "#155331", background: "#dcfce7", padding: "6px 9px", borderRadius: "7px" }}>
                    <strong>Executed ({item.executionResult.sfieldRunId}):</strong> {item.executionResult.summary}
                  </div>
                )}

                {isPending && (
                  <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", marginTop: "2px" }}>
                    <input
                      type="text"
                      value={commentById[item.id] ?? ""}
                      onChange={(e) => setCommentById((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      placeholder="Optional approver comment…"
                      style={{ flex: "1 1 200px", padding: "5px 8px", borderRadius: "7px", border: "1px solid var(--border)", fontSize: "0.76rem" }}
                    />
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busyId === item.id}
                      onClick={() => void decide(item.id, "approve", item.resolvedApprover?.name)}
                      style={{ padding: "5px 11px", fontSize: "0.75rem", background: "#15803d", color: "#fff", borderColor: "#15803d", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "4px" }}
                    >
                      <CheckCircle2 size={13} />
                      {busyId === item.id ? "Executing…" : `Approve as ${item.resolvedApprover?.name ?? "Approver"} & Execute`}
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busyId === item.id}
                      onClick={() => void escalate(item.id)}
                      style={{ padding: "5px 10px", fontSize: "0.75rem", color: "#92400e", borderColor: "#fcd34d", display: "inline-flex", alignItems: "center", gap: "4px" }}
                    >
                      <Zap size={13} /> Escalate SLA
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busyId === item.id}
                      onClick={() => void decide(item.id, "deny", item.resolvedApprover?.name)}
                      style={{ padding: "5px 10px", fontSize: "0.75rem", color: "#991b1b", borderColor: "#fca5a5", display: "inline-flex", alignItems: "center", gap: "4px" }}
                    >
                      <XCircle size={13} /> Deny
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function CapabilityLineageStudio() {
  const [data, setData] = useState<CapabilityLineageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [domainFilter, setDomainFilter] = useState<"all" | DomainPackId>("all");
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<StudioTab>("lineage");
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  // Interactive Approver Resolver & Governed Update Sandbox state
  const [selectedTool, setSelectedTool] = useState<{ entry: CapabilityLineageEntry; tool: ToolLineageNode } | null>(null);
  const [recordId, setRecordId] = useState("inc_checkout_5xx");
  const [actionName, setActionName] = useState("update");
  const [payloadText, setPayloadText] = useState('{\n  "amountCents": 1500000,\n  "fundingMethod": "ach_checking"\n}');
  const [metadataText, setMetadataText] = useState('{\n  "channel": "web_chat",\n  "customerTier": "private_wealth",\n  "reason": "Customer requested portfolio funding"\n}');
  const [sandboxBusy, setSandboxBusy] = useState(false);
  const [sandboxError, setSandboxError] = useState("");
  const [resolverPreview, setResolverPreview] = useState<ApprovalResolverResult | null>(null);
  const [updateOutcome, setUpdateOutcome] = useState<string>("");

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      const res = await api.capabilityLineage();
      setData(res);
      if (!selectedTool) {
        const firstEntry = res.entries.find((e) => e.updateTools.length > 0);
        if (firstEntry && firstEntry.updateTools[0]) {
          selectUpdateTool(firstEntry, firstEntry.updateTools[0], false);
        }
      }
    } catch (e) {
      setError(toolSetupErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  function selectUpdateTool(entry: CapabilityLineageEntry, tool: ToolLineageNode, switchToApprovals = true) {
    setSelectedTool({ entry, tool });
    setRecordId(
      entry.domainId === "it_ops" ? "INC-4012" : entry.domainId === "sales_revops" ? "DEAL-904" : "cust_alice",
    );
    setActionName(
      tool.samplePayload && typeof tool.samplePayload.action === "string"
        ? tool.samplePayload.action
        : tool.toolRef.includes("transfer")
          ? "funding_transfer"
          : "update",
    );
    setPayloadText(JSON.stringify(tool.samplePayload ?? { note: "Sample governed update" }, null, 2));
    setMetadataText(
      JSON.stringify(
        {
          channel: "dynamic_ui_chat",
          uxSurfaceId: entry.uxSurfaces[0]?.id ?? "dynamic_surface",
          reason: `Operator/UI test for ${tool.label}`,
        },
        null,
        2,
      ),
    );
    setResolverPreview(null);
    setUpdateOutcome("");
    setSandboxError("");
    if (switchToApprovals) setTab("approvals");
  }

  const allUpdateOptions = useMemo(() => {
    if (!data) return [];
    const list: Array<{ entry: CapabilityLineageEntry; tool: ToolLineageNode }> = [];
    for (const entry of data.entries) {
      for (const tool of entry.updateTools) list.push({ entry, tool });
    }
    return list;
  }, [data]);

  const filteredEntries = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.entries.filter((e) => {
      if (domainFilter !== "all" && e.domainId !== domainFilter) return false;
      if (!q) return true;
      return (
        e.modelId.toLowerCase().includes(q) ||
        e.modelLabel.toLowerCase().includes(q) ||
        e.uxSurfaces.some((u) => u.name.toLowerCase().includes(q)) ||
        e.fields.some((f) => f.key.toLowerCase().includes(q) || f.label.toLowerCase().includes(q)) ||
        e.selectTools.some((t) => t.toolRef.toLowerCase().includes(q)) ||
        e.updateTools.some((t) => t.toolRef.toLowerCase().includes(q))
      );
    });
  }, [data, domainFilter, search]);

  async function runResolverPreview() {
    if (!selectedTool) return;
    setSandboxBusy(true);
    setSandboxError("");
    setUpdateOutcome("");
    try {
      const payload = JSON.parse(payloadText) as Record<string, unknown>;
      const metadata = JSON.parse(metadataText) as Record<string, unknown>;
      const resolved = await api.testApprovalResolver({
        domainId: selectedTool.entry.domainId,
        toolRef: selectedTool.tool.toolRef,
        entityId: selectedTool.entry.modelId,
        recordId,
        action: actionName,
        operation: "update",
        requestedBy: "local-operator",
        payload,
        metadata,
      });
      setResolverPreview(resolved);
    } catch (e) {
      setSandboxError(toolSetupErrorMessage(e));
    } finally {
      setSandboxBusy(false);
    }
  }

  async function runGovernedUpdate() {
    if (!selectedTool) return;
    setSandboxBusy(true);
    setSandboxError("");
    setUpdateOutcome("");
    try {
      const payload = JSON.parse(payloadText) as Record<string, unknown>;
      const metadata = JSON.parse(metadataText) as Record<string, unknown>;
      const res = await api.executeCapabilityUpdate({
        domainId: selectedTool.entry.domainId,
        toolRef: selectedTool.tool.toolRef,
        entityId: selectedTool.entry.modelId,
        recordId,
        action: actionName,
        payload,
        metadata,
        uxSurfaceId: selectedTool.entry.uxSurfaces[0]?.id,
      });
      setResolverPreview(res.resolverTrace);
      if (res.status === "executed") {
        setUpdateOutcome(`Executed immediately (auto-approved): ${res.executionResult.summary} [${res.executionResult.sfieldRunId}]`);
      } else {
        setUpdateOutcome(
          `Paused for approval (${res.approval.id}) — routed by ${res.resolverTrace.resolverToolRef} to ${res.resolverTrace.approver.name} (${res.resolverTrace.approver.role}). Approve or Deny in the queue below!`,
        );
      }
      await refresh();
    } catch (e) {
      setSandboxError(toolSetupErrorMessage(e));
    } finally {
      setSandboxBusy(false);
    }
  }

  return (
    <main className="admin-page" style={{ display: "grid", gap: "14px", maxWidth: "1260px", margin: "0 auto", padding: "18px" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", flexWrap: "wrap" }}>
        <div>
          <span style={{ fontSize: "0.74rem", fontWeight: 700, color: "var(--teal-dark)", textTransform: "uppercase", letterSpacing: "0.04em", display: "inline-flex", alignItems: "center", gap: "5px" }}>
            <GitMerge size={13} aria-hidden="true" />
            End-to-End Capability Lineage · Read/Write Mutability · Tool-Driven Approval Loop
          </span>
          <h1 style={{ margin: "2px 0 4px", fontSize: "1.45rem" }}>UX → Data Model → Tools Lineage</h1>
          <p style={{ margin: 0, fontSize: "0.86rem", color: "var(--muted)" }}>
            Inspect every configured UX surface, its <code>smass</code> data model fields (<strong>read-only</strong> vs <strong>updatable</strong>), backing <code>SELECT</code> / <code>UPDATE</code> tools, Dynamic UI LLM context, and live <code>approval.resolver.resolve@1.0.0</code> approval loop.
          </p>
        </div>
        <div style={{ display: "inline-flex", gap: "6px", flexWrap: "wrap" }}>
          <button type="button" className="secondary-button" onClick={() => void refresh()} style={{ padding: "6px 11px", fontSize: "0.78rem", display: "inline-flex", alignItems: "center", gap: "5px" }}>
            <RefreshCw size={13} /> Refresh
          </button>
          <a href={adminPaths.system} className="secondary-button" style={{ padding: "6px 11px", fontSize: "0.78rem", textDecoration: "none" }}>
            System Config Chat
          </a>
        </div>
      </header>

      {error && <p className="admin-error" role="alert">{error}</p>}

      {data && (
        <>
          {/* Summary KPI Strip */}
          <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "8px" }}>
            {[
              { label: "Data Models", value: data.summary.totalModels, sub: `${data.summary.totalUxSurfaces} UX surfaces`, color: "#0f766e" },
              { label: "SELECT Tools", value: data.summary.totalSelectTools, sub: "Read-only queries", color: "#0369a1" },
              { label: "UPDATE Tools", value: data.summary.totalUpdateTools, sub: `${data.summary.approvalGatedTools} approval-gated`, color: "#b45309" },
              { label: "Read-Only Fields", value: data.summary.readOnlyFields, sub: "Locked in UI & LLM", color: "#475569" },
              { label: "Updatable Fields", value: data.summary.updatableFields, sub: "Editable via UPDATE tools", color: "#15803d" },
              { label: "Pending Approvals", value: data.summary.pendingApprovals, sub: "In Approval Loop", color: data.summary.pendingApprovals > 0 ? "#dc2626" : "#15803d" },
            ].map((kpi) => (
              <div key={kpi.label} className="admin-card" style={{ padding: "10px 12px" }}>
                <div style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", color: "var(--muted)" }}>{kpi.label}</div>
                <div style={{ fontSize: "1.35rem", fontWeight: 700, color: kpi.color, marginTop: "2px" }}>{kpi.value}</div>
                <div style={{ fontSize: "0.71rem", color: "var(--muted)" }}>{kpi.sub}</div>
              </div>
            ))}
          </section>

          {/* Navigation Tabs & Filters */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <div style={{ display: "inline-flex", gap: "6px", flexWrap: "wrap" }}>
              {[
                { id: "lineage" as const, label: "UX → Data Model → Tools", Icon: GitMerge },
                { id: "approvals" as const, label: `Approval Loop (${data.summary.pendingApprovals} pending)`, Icon: ShieldAlert },
                { id: "llm" as const, label: "Dynamic UI LLM Context", Icon: Sparkles },
              ].map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  className={tab === id ? "primary-button" : "secondary-button"}
                  onClick={() => setTab(id)}
                  style={{
                    padding: "6px 12px",
                    fontSize: "0.8rem",
                    fontWeight: 600,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  <Icon size={14} /> {label}
                </button>
              ))}
            </div>

            {tab === "lineage" && (
              <div style={{ display: "inline-flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                {(["all", "wealth", "it_ops", "sales_revops"] as const).map((dom) => (
                  <button
                    key={dom}
                    type="button"
                    className="secondary-button"
                    onClick={() => setDomainFilter(dom)}
                    style={{
                      padding: "4px 9px",
                      fontSize: "0.74rem",
                      background: domainFilter === dom ? "#0f172a" : undefined,
                      color: domainFilter === dom ? "#fff" : undefined,
                    }}
                  >
                    {dom === "all" ? "All domains" : dom}
                  </button>
                ))}
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter model, field, or tool…"
                  style={{ padding: "5px 9px", borderRadius: "8px", border: "1px solid var(--border)", fontSize: "0.78rem", width: "210px" }}
                />
              </div>
            )}
          </div>

          {/* TAB 1: UX -> DATA MODEL -> TOOLS FLOW */}
          {tab === "lineage" && (
            <div style={{ display: "grid", gap: "12px" }}>
              {filteredEntries.map((entry) => (
                <section key={entry.id} className="admin-card" style={{ display: "grid", gap: "10px", padding: "14px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    <div style={{ display: "inline-flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <Database size={16} color="var(--teal)" />
                      <strong style={{ fontSize: "0.96rem" }}>{entry.modelLabel}</strong>
                      <code style={{ fontSize: "0.76rem", color: "var(--muted)" }}>{entry.modelId}</code>
                      <span style={{ fontSize: "0.7rem", padding: "2px 8px", borderRadius: "999px", background: "#e0f2fe", color: "#075985", fontWeight: 600 }}>
                        {entry.domainId}
                      </span>
                      <span style={{ fontSize: "0.7rem", padding: "2px 8px", borderRadius: "999px", background: "#f1f5f9", color: "#334155" }}>
                        {entry.modelMode}
                      </span>
                    </div>
                    <div style={{ display: "inline-flex", gap: "6px", fontSize: "0.72rem" }}>
                      <span style={{ padding: "2px 8px", borderRadius: "999px", background: "#f1f5f9", color: "#334155", display: "inline-flex", alignItems: "center", gap: "4px" }}>
                        <Lock size={11} /> {entry.readOnlyCount} read-only
                      </span>
                      <span style={{ padding: "2px 8px", borderRadius: "999px", background: entry.updatableCount > 0 ? "#fef3c7" : "#f1f5f9", color: entry.updatableCount > 0 ? "#92400e" : "#64748b", display: "inline-flex", alignItems: "center", gap: "4px", fontWeight: 600 }}>
                        <Edit3 size={11} /> {entry.updatableCount} updatable
                      </span>
                    </div>
                  </div>

                  {/* 3-Column Visual Flow: UX -> Data Model -> Tools */}
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(210px, 0.95fr) 24px minmax(260px, 1.15fr) 24px minmax(280px, 1.25fr)", gap: "8px", alignItems: "stretch" }}>
                    {/* Col 1: UX Surfaces */}
                    <div style={{ border: "1px solid var(--border)", borderRadius: "10px", padding: "10px", background: "var(--paper)", display: "grid", gap: "6px", alignContent: "start" }}>
                      <div style={{ fontSize: "0.71rem", fontWeight: 700, textTransform: "uppercase", color: "var(--teal-dark)", display: "inline-flex", alignItems: "center", gap: "5px" }}>
                        <Eye size={12} /> 1. UX Surfaces ({entry.uxSurfaces.length})
                      </div>
                      {entry.uxSurfaces.length === 0 ? (
                        <p style={{ margin: 0, fontSize: "0.75rem", color: "var(--muted)" }}>
                          Available to Dynamic UI LLM &amp; sphoton UI Studio.
                        </p>
                      ) : (
                        entry.uxSurfaces.map((ux) => (
                          <div key={ux.id} style={{ border: "1px solid var(--border)", borderRadius: "8px", padding: "7px 8px", background: "var(--surface, #fff)", fontSize: "0.76rem" }}>
                            <div style={{ fontWeight: 600 }}>{ux.name}</div>
                            <div style={{ fontSize: "0.69rem", color: "var(--muted)", marginTop: "2px" }}>
                              {ux.kind}{ux.target ? ` · ${ux.target}` : ""}
                            </div>
                            <div style={{ display: "flex", gap: "4px", flexWrap: "wrap", marginTop: "4px" }}>
                              <span style={{ fontSize: "0.67rem", padding: "1px 5px", borderRadius: "5px", background: "#f1f5f9", color: "#334155" }}>
                                {ux.readOnlyFields.length} read-only
                              </span>
                              {ux.updatableFields.length > 0 && (
                                <span style={{ fontSize: "0.67rem", padding: "1px 5px", borderRadius: "5px", background: "#fef3c7", color: "#92400e", fontWeight: 600 }}>
                                  {ux.updatableFields.length} editable
                                </span>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", color: "var(--teal)" }}>
                      <ArrowRight size={18} />
                    </div>

                    {/* Col 2: Data Model Fields (Read-Only vs Updatable) */}
                    <div style={{ border: "1px solid var(--border)", borderRadius: "10px", padding: "10px", background: "var(--paper)", display: "grid", gap: "6px", alignContent: "start" }}>
                      <div style={{ fontSize: "0.71rem", fontWeight: 700, textTransform: "uppercase", color: "var(--teal-dark)", display: "inline-flex", alignItems: "center", gap: "5px" }}>
                        <Database size={12} /> 2. Data Model Fields ({entry.fields.length})
                      </div>
                      <div style={{ display: "grid", gap: "4px", maxHeight: "230px", overflowY: "auto" }}>
                        {entry.fields.map((f) => (
                          <div
                            key={f.key}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "6px",
                              padding: "5px 8px",
                              borderRadius: "7px",
                              background: f.access === "updatable" ? "#fffbeb" : "var(--surface, #fff)",
                              border: f.access === "updatable" ? "1px solid #fcd34d" : "1px solid var(--border)",
                              fontSize: "0.74rem",
                            }}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 600, display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
                                <code>{f.key}</code>
                                <span style={{ fontSize: "0.67rem", color: "var(--muted)" }}>{f.type}</span>
                              </div>
                              {f.updateToolRef && (
                                <div style={{ fontSize: "0.67rem", color: "#92400e" }}>
                                  via <code>{f.updateToolRef}</code>
                                </div>
                              )}
                            </div>
                            <div style={{ display: "inline-flex", gap: "4px", flexShrink: 0, alignItems: "center" }}>
                              {f.access === "updatable" ? (
                                <span style={{ fontSize: "0.66rem", padding: "1px 6px", borderRadius: "999px", background: "#fef3c7", color: "#92400e", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: "3px" }}>
                                  <Edit3 size={10} /> UPDATABLE
                                </span>
                              ) : (
                                <span style={{ fontSize: "0.66rem", padding: "1px 6px", borderRadius: "999px", background: "#f1f5f9", color: "#475569", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "3px" }}>
                                  <Lock size={10} /> READ-ONLY
                                </span>
                              )}
                              {f.requiresApproval && (
                                <span title={f.approvalHint} style={{ fontSize: "0.66rem", padding: "1px 5px", borderRadius: "999px", background: "#fee2e2", color: "#991b1b", fontWeight: 700 }}>
                                  Approval
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", color: "var(--teal)" }}>
                      <ArrowRight size={18} />
                    </div>

                    {/* Col 3: Tools Called (SELECT vs UPDATE + Approval Policy) */}
                    <div style={{ border: "1px solid var(--border)", borderRadius: "10px", padding: "10px", background: "var(--paper)", display: "grid", gap: "6px", alignContent: "start" }}>
                      <div style={{ fontSize: "0.71rem", fontWeight: 700, textTransform: "uppercase", color: "var(--teal-dark)", display: "inline-flex", alignItems: "center", gap: "5px" }}>
                        <Wrench size={12} /> 3. Tools Called (SELECT / UPDATE)
                      </div>

                      {entry.selectTools.map((t) => (
                        <div key={t.toolRef} style={{ border: "1px solid #bae6fd", borderRadius: "8px", padding: "7px 9px", background: "#f0f9ff", fontSize: "0.75rem" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
                            <code style={{ fontWeight: 700, color: "#0369a1" }}>{t.toolRef}</code>
                            <span style={{ fontSize: "0.66rem", padding: "1px 6px", borderRadius: "999px", background: "#0284c7", color: "#fff", fontWeight: 700 }}>
                              SELECT · READ
                            </span>
                          </div>
                          <div style={{ fontSize: "0.71rem", color: "#334155", marginTop: "2px" }}>{t.description}</div>
                        </div>
                      ))}

                      {entry.updateTools.map((t) => (
                        <div key={t.toolRef} style={{ border: "1px solid #fcd34d", borderRadius: "8px", padding: "8px 9px", background: "#fffbeb", fontSize: "0.75rem", display: "grid", gap: "4px" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                            <code style={{ fontWeight: 700, color: "#92400e" }}>{t.toolRef}</code>
                            <div style={{ display: "inline-flex", gap: "4px" }}>
                              <span style={{ fontSize: "0.66rem", padding: "1px 6px", borderRadius: "999px", background: "#d97706", color: "#fff", fontWeight: 700 }}>
                                UPDATE · WRITE
                              </span>
                              {t.requiresApproval && (
                                <span style={{ fontSize: "0.66rem", padding: "1px 6px", borderRadius: "999px", background: "#dc2626", color: "#fff", fontWeight: 700 }}>
                                  APPROVAL LOOP
                                </span>
                              )}
                            </div>
                          </div>
                          <div style={{ fontSize: "0.71rem", color: "#451a03" }}>{t.approvalRuleSummary}</div>
                          {t.approvalResolverToolRef && (
                            <div style={{ fontSize: "0.69rem", color: "#78350f" }}>
                              Approver Resolver Tool: <code>{t.approvalResolverToolRef}</code>
                            </div>
                          )}
                          <div>
                            <button
                              type="button"
                              className="secondary-button"
                              onClick={() => selectUpdateTool(entry, t, true)}
                              style={{ padding: "3px 9px", fontSize: "0.71rem", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "4px" }}
                            >
                              <Play size={11} /> Try Update &amp; Approval Loop
                            </button>
                          </div>
                        </div>
                      ))}

                      {entry.updateTools.length === 0 && (
                        <div style={{ fontSize: "0.72rem", color: "var(--muted)", fontStyle: "italic" }}>
                          No UPDATE tools registered — UI &amp; LLM treat this model as strictly read-only.
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              ))}
            </div>
          )}

          {/* TAB 2: APPROVAL LOOP & APPROVER RESOLVER TOOL */}
          {tab === "approvals" && (
            <div style={{ display: "grid", gap: "14px" }}>
              <section className="admin-card" style={{ display: "grid", gap: "10px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <div>
                    <span style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", color: "var(--teal-dark)" }}>
                      Tool-Driven Approver Resolution · {data.approverResolverToolRef}
                    </span>
                    <h2 style={{ margin: "2px 0 0", fontSize: "1.02rem" }}>Test Governed Update &amp; Approver Resolver Tool</h2>
                  </div>
                  <select
                    aria-label="Choose update tool"
                    value={selectedTool ? `${selectedTool.entry.id}::${selectedTool.tool.toolRef}` : ""}
                    onChange={(e) => {
                      const found = allUpdateOptions.find((o) => `${o.entry.id}::${o.tool.toolRef}` === e.target.value);
                      if (found) selectUpdateTool(found.entry, found.tool, false);
                    }}
                    style={{ padding: "6px 10px", borderRadius: "8px", border: "1px solid var(--border)", fontSize: "0.8rem" }}
                  >
                    {allUpdateOptions.map((o) => (
                      <option key={`${o.entry.id}::${o.tool.toolRef}`} value={`${o.entry.id}::${o.tool.toolRef}`}>
                        [{o.entry.domainId}] {o.tool.toolRef} ({o.entry.modelId})
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                  <div style={{ display: "grid", gap: "8px" }}>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                      <label style={{ fontSize: "0.75rem", fontWeight: 600, display: "grid", gap: "4px" }}>
                        <span>Record ID</span>
                        <input value={recordId} onChange={(e) => setRecordId(e.target.value)} style={{ padding: "6px 9px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "var(--surface, #fff)", fontSize: "0.8rem" }} />
                      </label>
                      <label style={{ fontSize: "0.75rem", fontWeight: 600, display: "grid", gap: "4px" }}>
                        <span>Action</span>
                        <input value={actionName} onChange={(e) => setActionName(e.target.value)} style={{ padding: "6px 9px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "var(--surface, #fff)", fontSize: "0.8rem" }} />
                      </label>
                    </div>
                    <label style={{ fontSize: "0.75rem", fontWeight: 600, display: "grid", gap: "4px" }}>
                      <span>Update Payload (JSON)</span>
                      <textarea
                        rows={5}
                        value={payloadText}
                        onChange={(e) => setPayloadText(e.target.value)}
                        style={{ fontFamily: "monospace", fontSize: "0.74rem", padding: "8px 10px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "var(--surface, #fff)" }}
                      />
                    </label>
                  </div>
                  <div style={{ display: "grid", gap: "6px" }}>
                    <label style={{ fontSize: "0.75rem", fontWeight: 600, display: "grid", gap: "4px" }}>
                      <span>Approval Context Metadata (JSON — supports <code>forceApproval</code>, <code>mockApproverName</code>, <code>mockApproverRole</code>)</span>
                      <textarea
                        rows={8}
                        value={metadataText}
                        onChange={(e) => setMetadataText(e.target.value)}
                        style={{ fontFamily: "monospace", fontSize: "0.74rem", padding: "8px 10px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "var(--surface, #fff)" }}
                      />
                    </label>
                  </div>
                </div>

                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={sandboxBusy || !selectedTool}
                    onClick={() => void runResolverPreview()}
                    style={{ padding: "6px 12px", fontSize: "0.78rem", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "5px" }}
                  >
                    <ShieldCheck size={14} /> Preview Approver Tool Call
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={sandboxBusy || !selectedTool}
                    onClick={() => void runGovernedUpdate()}
                    style={{ padding: "6px 13px", fontSize: "0.78rem", background: "var(--teal)", color: "#fff", borderColor: "var(--teal)", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "5px" }}
                  >
                    <Play size={14} /> Run Governed Update
                  </button>
                </div>

                {sandboxError && <p className="admin-error" role="alert">{sandboxError}</p>}
                {updateOutcome && <p role="status" style={{ margin: 0, fontSize: "0.8rem", fontWeight: 600, color: "#155331" }}>{updateOutcome}</p>}

                {resolverPreview && (
                  <div style={{ border: "1px solid var(--border)", borderRadius: "10px", padding: "10px 12px", background: "var(--paper)", display: "grid", gap: "6px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <strong style={{ fontSize: "0.84rem" }}>
                        Tool Output: <code>{resolverPreview.resolverToolRef}</code>
                      </strong>
                      <span
                        style={{
                          fontSize: "0.72rem",
                          padding: "2px 8px",
                          borderRadius: "999px",
                          fontWeight: 700,
                          background: resolverPreview.requiresApproval ? "#fee2e2" : "#dcfce7",
                          color: resolverPreview.requiresApproval ? "#991b1b" : "#155331",
                        }}
                      >
                        {resolverPreview.requiresApproval ? `Approval Required (${resolverPreview.riskLevel} risk)` : "Auto-Approved (Direct Write)"}
                      </span>
                    </div>
                    <div style={{ fontSize: "0.8rem" }}>
                      <strong>Resolved Approver:</strong> {resolverPreview.approver.name} — {resolverPreview.approver.role} ({resolverPreview.approver.team}) · Channel: <code>{resolverPreview.approver.channel}</code> · SLA: {resolverPreview.approver.slaMinutes}m
                    </div>
                    <div style={{ fontSize: "0.76rem", color: "var(--muted)" }}>
                      <strong>Policy:</strong> <code>{resolverPreview.policyRef}</code> — {resolverPreview.reason}
                    </div>
                    <pre style={{ margin: 0, padding: "8px", borderRadius: "8px", background: "#0f172a", color: "#e2e8f0", fontSize: "0.71rem", overflowX: "auto", maxHeight: "170px" }}>
                      {JSON.stringify(resolverPreview, null, 2)}
                    </pre>
                  </div>
                )}
              </section>

              <ApprovalLoopCard
                approverResolverToolRef={data.approverResolverToolRef}
                approvals={data.pendingApprovals}
                onChanged={() => void refresh()}
              />
            </div>
          )}

          {/* TAB 3: DYNAMIC UI LLM CONTEXT */}
          {tab === "llm" && (
            <section className="admin-card" style={{ display: "grid", gap: "10px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <div>
                  <span style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", color: "var(--teal-dark)" }}>
                    Auto-Injected Into Dynamic UI Generation (ui-layout-generator.ts)
                  </span>
                  <h2 style={{ margin: "2px 0 0", fontSize: "1.02rem" }}>LLM Mutability &amp; Approval Capability Prompt</h2>
                </div>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    void navigator.clipboard.writeText(data.llmManifest.promptBlock);
                    setCopiedPrompt(true);
                    setTimeout(() => setCopiedPrompt(false), 1500);
                  }}
                  style={{ padding: "5px 10px", fontSize: "0.75rem", display: "inline-flex", alignItems: "center", gap: "4px" }}
                >
                  <Copy size={12} /> {copiedPrompt ? "Copied" : "Copy LLM Prompt Block"}
                </button>
              </div>
              <p style={{ margin: 0, fontSize: "0.8rem", color: "var(--muted)" }}>
                When the LLM generates dynamic UI cards or forms, this exact contract tells it which fields are strictly <code>READ_ONLY</code> (display only), which are <code>UPDATABLE</code> (editable form controls), which <code>SELECT</code> / <code>UPDATE</code> tool backs each field, and which writes require the <code>{data.approverResolverToolRef}</code> approval loop.
              </p>
              <pre style={{ margin: 0, padding: "12px", borderRadius: "9px", background: "#0f172a", color: "#e2e8f0", fontSize: "0.74rem", overflowX: "auto", maxHeight: "360px", whiteSpace: "pre-wrap" }}>
                {data.llmManifest.promptBlock}
              </pre>
              <details>
                <summary style={{ cursor: "pointer", fontSize: "0.78rem", fontWeight: 600, color: "var(--teal-dark)" }}>
                  Inspect Structured JSON Manifest ({data.llmManifest.entities.length} entities)
                </summary>
                <pre style={{ margin: "6px 0 0", padding: "12px", borderRadius: "9px", background: "#0f172a", color: "#cbd5e1", fontSize: "0.71rem", overflowX: "auto", maxHeight: "300px" }}>
                  {JSON.stringify(data.llmManifest, null, 2)}
                </pre>
              </details>
            </section>
          )}
        </>
      )}

      {loading && !data && <p role="status" style={{ color: "var(--muted)" }}>Loading UX → Data Model → Tools lineage…</p>}
    </main>
  );
}
