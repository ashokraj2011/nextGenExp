import { useEffect, useState } from "react";
import { CheckCircle2, Clock, Edit3, Lock, ShieldAlert, XCircle, Zap } from "lucide-react";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import type { CapabilityLineageEntry, ResolvedApprover } from "../../packages/contracts/capability-lineage";
import { api, toolSetupErrorMessage } from "./api";

interface LiveApprovalState {
  approvalId: string;
  status: string;
  eventType: string;
  resolvedApprover?: ResolvedApprover;
  decidedBy?: string;
  comment?: string;
  slaDeadlineAt?: string;
  escalationCount: number;
  executionSummary?: string;
  sfieldRunId?: string;
}

const capabilityCache = new Map<string, Promise<CapabilityLineageEntry[]>>();

function loadDomainCapabilities(domainId: DomainPackId): Promise<CapabilityLineageEntry[]> {
  let cached = capabilityCache.get(domainId);
  if (!cached) {
    cached = api.chatCapabilities(domainId).then((res) => res.entries).catch(() => []);
    capabilityCache.set(domainId, cached);
  }
  return cached;
}

export function InlineGovernedEditBar({
  domainId,
  modelId,
  recordId = "cust_alice",
  uxSurfaceId,
}: {
  domainId: DomainPackId;
  modelId: string;
  recordId?: string;
  uxSurfaceId?: string;
}) {
  const [entry, setEntry] = useState<CapabilityLineageEntry | null>(null);
  const [editing, setEditing] = useState(false);
  const [selectedFieldKey, setSelectedFieldKey] = useState("");
  const [rawValue, setRawValue] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [directSuccess, setDirectSuccess] = useState("");
  const [liveApproval, setLiveApproval] = useState<LiveApprovalState | null>(null);

  useEffect(() => {
    let active = true;
    void loadDomainCapabilities(domainId).then((entries) => {
      if (!active) return;
      const found = entries.find((e) => e.modelId === modelId) ?? null;
      setEntry(found);
      const firstEditable = found?.fields.find((f) => f.access === "updatable");
      if (firstEditable) setSelectedFieldKey(firstEditable.key);
    });
    return () => { active = false; };
  }, [domainId, modelId]);

  // Subscribe to real-time SSE approval updates whenever an inline edit enters the Approval Loop!
  useEffect(() => {
    if (!liveApproval?.approvalId) return;
    if (liveApproval.status === "executed" || liveApproval.status === "denied") return;

    const es = new EventSource(`/api/chat-approvals-stream?approvalId=${encodeURIComponent(liveApproval.approvalId)}`);
    const onUpdate = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(String(ev.data)) as {
          approvalId: string;
          status: string;
          eventType: string;
          resolvedApprover?: ResolvedApprover;
          decidedBy?: string;
          comment?: string;
          slaDeadlineAt?: string;
          escalationHistory?: unknown[];
          executionResult?: { summary: string; sfieldRunId: string };
        };
        setLiveApproval({
          approvalId: data.approvalId,
          status: data.status,
          eventType: data.eventType,
          resolvedApprover: data.resolvedApprover,
          decidedBy: data.decidedBy,
          comment: data.comment,
          slaDeadlineAt: data.slaDeadlineAt,
          escalationCount: data.escalationHistory?.length ?? 0,
          executionSummary: data.executionResult?.summary,
          sfieldRunId: data.executionResult?.sfieldRunId,
        });
      } catch {
        // ignore malformed frames
      }
    };
    es.addEventListener("approval_update", onUpdate as EventListener);
    return () => {
      es.removeEventListener("approval_update", onUpdate as EventListener);
      es.close();
    };
  }, [liveApproval?.approvalId, liveApproval?.status]);

  if (!entry) return null;
  const editableFields = entry.fields.filter((f) => f.access === "updatable" && f.updateToolRef);
  if (editableFields.length === 0) return null;

  const activeField = editableFields.find((f) => f.key === selectedFieldKey) ?? editableFields[0]!;

  async function submitEdit() {
    if (!entry || !activeField.updateToolRef) return;
    setBusy(true);
    setError("");
    setDirectSuccess("");
    try {
      const inputKey = activeField.updateInputField ?? activeField.key;
      const isNumeric = activeField.type === "integer" || activeField.type === "number";
      const parsedVal = isNumeric ? Number(rawValue.replace(/[$,\s]/g, "")) : rawValue.trim();
      if (isNumeric && (!Number.isFinite(parsedVal) || rawValue.trim() === "")) {
        throw new Error(`Enter a valid numeric value for ${activeField.label}.`);
      }
      if (!isNumeric && !parsedVal) {
        throw new Error(`Enter a value for ${activeField.label}.`);
      }
      const valueToSend =
        isNumeric && inputKey.toLowerCase().includes("cents") && Number(parsedVal) < 10_000
          ? Math.round(Number(parsedVal) * 100)
          : parsedVal;

      const res = await api.chatGovernedUpdate({
        domainId,
        toolRef: activeField.updateToolRef,
        entityId: entry.modelId,
        recordId,
        action: activeField.key === "transferAmountCents" ? "funding_transfer" : "update",
        payload: {
          [inputKey]: valueToSend,
          ...(reason.trim() ? { note: reason.trim() } : {}),
        },
        metadata: {
          channel: "customer_chat_inline_edit",
          fieldKey: activeField.key,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        },
        uxSurfaceId: uxSurfaceId ?? `chat_${modelId}`,
      });

      if (res.status === "executed") {
        setDirectSuccess(`Updated via ${activeField.updateToolRef} (${res.executionResult.sfieldRunId})`);
        setLiveApproval(null);
      } else {
        setLiveApproval({
          approvalId: res.approval.id,
          status: res.approval.status,
          eventType: "created",
          resolvedApprover: res.approval.resolvedApprover,
          slaDeadlineAt: res.approval.slaDeadlineAt,
          escalationCount: res.approval.escalationHistory?.length ?? 0,
        });
      }
      setEditing(false);
      setRawValue("");
      setReason("");
    } catch (e) {
      setError(toolSetupErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      data-testid={`inline-governed-edit-${modelId}`}
      style={{
        marginTop: "10px",
        paddingTop: "8px",
        borderTop: "1px dashed rgba(15, 36, 23, 0.14)",
        display: "grid",
        gap: "6px",
        fontSize: "0.75rem",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", color: "var(--muted, #475569)" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "3px", padding: "1px 6px", borderRadius: "999px", background: "#f1f5f9", color: "#475569", fontSize: "0.68rem" }}>
            <Lock size={10} /> {entry.readOnlyCount} read-only
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "3px", padding: "1px 6px", borderRadius: "999px", background: "#fef3c7", color: "#92400e", fontSize: "0.68rem", fontWeight: 600 }}>
            <Edit3 size={10} /> {editableFields.length} editable
          </span>
        </div>
        <button
          type="button"
          className="secondary-button"
          onClick={() => setEditing((v) => !v)}
          style={{ padding: "3px 9px", fontSize: "0.72rem", display: "inline-flex", alignItems: "center", gap: "4px" }}
        >
          <Edit3 size={11} /> {editing ? "Cancel edit" : "Edit updatable fields"}
        </button>
      </div>

      {editing && (
        <div style={{ display: "grid", gap: "6px", padding: "8px 10px", borderRadius: "9px", background: "var(--paper, #f8faf9)", border: "1px solid #cbd5e1" }}>
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
            <select
              aria-label="Editable field"
              value={activeField.key}
              onChange={(e) => setSelectedFieldKey(e.target.value)}
              style={{ padding: "5px 8px", borderRadius: "7px", border: "1px solid #cbd5e1", fontSize: "0.76rem", background: "#fff" }}
            >
              {editableFields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label} ({f.requiresApproval ? "Approval loop" : "Direct write"})
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label={`New value for ${activeField.label}`}
              value={rawValue}
              onChange={(e) => setRawValue(e.target.value)}
              placeholder={activeField.type === "integer" ? "Amount (e.g. 15000 or 500)" : `New ${activeField.label}`}
              style={{ flex: "1 1 150px", padding: "5px 8px", borderRadius: "7px", border: "1px solid #cbd5e1", fontSize: "0.76rem", background: "#fff" }}
            />
            <input
              type="text"
              aria-label="Reason or note"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Optional note…"
              style={{ flex: "1 1 140px", padding: "5px 8px", borderRadius: "7px", border: "1px solid #cbd5e1", fontSize: "0.76rem", background: "#fff" }}
            />
            <button
              type="button"
              className="primary-button"
              disabled={busy}
              onClick={() => void submitEdit()}
              style={{ padding: "5px 11px", fontSize: "0.75rem", fontWeight: 600 }}
            >
              {busy ? "Submitting…" : activeField.requiresApproval ? "Submit for Approval" : "Save Change"}
            </button>
          </div>
          {activeField.approvalHint && (
            <div style={{ fontSize: "0.7rem", color: "#92400e", display: "inline-flex", alignItems: "center", gap: "4px" }}>
              <ShieldAlert size={11} /> {activeField.approvalHint}
            </div>
          )}
          {error && <p role="alert" style={{ margin: 0, color: "#991b1b", fontSize: "0.74rem" }}>{error}</p>}
        </div>
      )}

      {directSuccess && (
        <div role="status" style={{ display: "inline-flex", alignItems: "center", gap: "5px", padding: "5px 9px", borderRadius: "8px", background: "#dcfce7", color: "#155331", fontWeight: 600 }}>
          <CheckCircle2 size={13} /> {directSuccess}
        </div>
      )}

      {liveApproval && (
        <div
          role="status"
          data-testid="live-approval-status"
          style={{
            display: "grid",
            gap: "3px",
            padding: "7px 10px",
            borderRadius: "8px",
            border:
              liveApproval.status === "executed"
                ? "1px solid #86efac"
                : liveApproval.status === "denied"
                  ? "1px solid #fca5a5"
                  : "1px solid #fcd34d",
            background:
              liveApproval.status === "executed"
                ? "#dcfce7"
                : liveApproval.status === "denied"
                  ? "#fee2e2"
                  : "#fffbeb",
            color:
              liveApproval.status === "executed"
                ? "#155331"
                : liveApproval.status === "denied"
                  ? "#991b1b"
                  : "#92400e",
          }}
        >
          <div style={{ display: "inline-flex", alignItems: "center", gap: "5px", fontWeight: 700 }}>
            {liveApproval.status === "executed" ? (
              <>
                <CheckCircle2 size={13} /> Approved by {liveApproval.decidedBy ?? liveApproval.resolvedApprover?.name ?? "Approver"} &amp; Executed
              </>
            ) : liveApproval.status === "denied" ? (
              <>
                <XCircle size={13} /> Denied by {liveApproval.decidedBy ?? "Approver"} (No Data Mutated)
              </>
            ) : liveApproval.escalationCount > 0 ? (
              <>
                <Zap size={13} /> Escalated to {liveApproval.resolvedApprover?.name ?? "Backup Approver"} ({liveApproval.resolvedApprover?.role})
              </>
            ) : (
              <>
                <Clock size={13} /> Pending Approval from {liveApproval.resolvedApprover?.name ?? "Approver"} ({liveApproval.resolvedApprover?.role})
              </>
            )}
          </div>
          <div style={{ fontSize: "0.71rem", opacity: 0.9 }}>
            <code>{liveApproval.approvalId}</code>
            {liveApproval.sfieldRunId && <> · <code>{liveApproval.sfieldRunId}</code></>}
            {liveApproval.executionSummary && <> · {liveApproval.executionSummary}</>}
            {liveApproval.status === "pending" && liveApproval.resolvedApprover && (
              <> · SLA {liveApproval.resolvedApprover.slaMinutes}m · Live SSE connected</>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
