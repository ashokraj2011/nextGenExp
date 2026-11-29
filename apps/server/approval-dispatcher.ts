/**
 * Outbound Approval Delivery Dispatcher, HMAC-SHA256 Signed One-Click Approve/Deny Callbacks,
 * SLA Escalation Engine, and Real-Time Approval Event Bus (SSE).
 */
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { EventEmitter } from "node:events";
import type {
  ApprovalResolverResult,
  EscalationEvent,
  OutboundApprovalDelivery,
  ResolvedApprover,
} from "../../packages/contracts/capability-lineage";
import type { ApprovalRecord } from "../../packages/contracts/approval";
import type { ApprovalStore } from "./approval-store";
import type { OmnichannelStore } from "./omnichannel-store";

export interface SignedApprovalTokenPayload {
  approvalId: string;
  decision: "approve" | "deny";
  approverName: string;
  exp: number;
}

export interface ApprovalRealtimeEvent {
  approvalId: string;
  status: string;
  eventType: "created" | "escalated" | "approved_executed" | "denied";
  resolvedApprover?: ResolvedApprover;
  decidedBy?: string;
  comment?: string;
  slaDeadlineAt?: string;
  escalationHistory?: EscalationEvent[];
  outboundDeliveries?: OutboundApprovalDelivery[];
  executionResult?: { summary: string; sfieldRunId: string; responsePreview?: string };
  updatedAt: string;
}

export class ApprovalDispatcher {
  private readonly secret: string;
  private readonly bus = new EventEmitter();
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly approvalStore: ApprovalStore,
    private readonly omnichannelStore?: OmnichannelStore,
    secret?: string,
  ) {
    this.secret = secret || process.env.PZN_APPROVAL_SIGNING_SECRET || randomBytes(24).toString("hex");
    this.bus.setMaxListeners(100);
  }

  signActionToken(input: { approvalId: string; decision: "approve" | "deny"; approverName: string; ttlMs?: number }): string {
    const payload: SignedApprovalTokenPayload = {
      approvalId: input.approvalId,
      decision: input.decision,
      approverName: input.approverName,
      exp: Date.now() + (input.ttlMs ?? 60 * 60 * 1000),
    };
    const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const sig = createHmac("sha256", this.secret).update(encoded).digest("base64url");
    return `${encoded}.${sig}`;
  }

  verifyActionToken(token: string): { ok: true; payload: SignedApprovalTokenPayload } | { ok: false; message: string } {
    const parts = token.split(".");
    if (parts.length !== 2) return { ok: false, message: "Malformed approval callback token." };
    const [encoded, sig] = parts;
    const expectedSig = createHmac("sha256", this.secret).update(encoded!).digest("base64url");
    const a = Buffer.from(sig!, "utf8");
    const b = Buffer.from(expectedSig, "utf8");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return { ok: false, message: "Invalid approval callback signature." };
    }
    try {
      const payload = JSON.parse(Buffer.from(encoded!, "base64url").toString("utf8")) as SignedApprovalTokenPayload;
      if (!payload.approvalId || (payload.decision !== "approve" && payload.decision !== "deny")) {
        return { ok: false, message: "Invalid approval callback payload." };
      }
      if (Date.now() > payload.exp) {
        return { ok: false, message: "Approval callback token has expired." };
      }
      return { ok: true, payload };
    } catch {
      return { ok: false, message: "Could not decode approval callback token." };
    }
  }

  subscribe(approvalId: string, listener: (event: ApprovalRealtimeEvent) => void): () => void {
    const wrapped = (ev: ApprovalRealtimeEvent) => {
      if (approvalId === "*" || ev.approvalId === approvalId) listener(ev);
    };
    this.bus.on("approval_change", wrapped);
    return () => this.bus.off("approval_change", wrapped);
  }

  emitChange(event: ApprovalRealtimeEvent): void {
    this.bus.emit("approval_change", event);
  }

  private resolveWebhookUrl(channel: string): string | undefined {
    const cfg = this.omnichannelStore?.getConfig();
    if (!cfg || !cfg.enabled || !cfg.webhookUrl?.startsWith("http")) return undefined;
    const lower = channel.toLowerCase();
    if (cfg.channel === "slack" && lower.includes("slack")) return cfg.webhookUrl;
    if (cfg.channel === "teams" && lower.includes("teams")) return cfg.webhookUrl;
    if (cfg.channel === "webhook") return cfg.webhookUrl;
    return undefined;
  }

  /**
   * Dispatches outbound notifications (Slack/Teams/PagerDuty/approvals-chat) with HMAC-signed 1-click
   * approve/deny callback URLs and persists delivery receipts on the approval record.
   */
  dispatchForApproval(
    record: ApprovalRecord,
    origin: string,
    eventType: "created" | "escalated" = "created",
  ): { record: ApprovalRecord; deliveries: OutboundApprovalDelivery[] } {
    const resolvedApprover = record.payload?._resolvedApprover as ResolvedApprover | undefined;
    const approverName = resolvedApprover?.name ?? "Domain Approver";
    const approverRole = resolvedApprover?.role ?? "Approver";
    const rawChannels = (resolvedApprover?.channel ?? "approvals-chat")
      .split(/[·,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const channels = rawChannels.length > 0 ? rawChannels : ["approvals-chat"];

    const approveToken = this.signActionToken({ approvalId: record.id, decision: "approve", approverName });
    const denyToken = this.signActionToken({ approvalId: record.id, decision: "deny", approverName });
    const base = origin.replace(/\/$/, "");
    const signedApproveUrl = `${base}/api/approvals/callback?token=${encodeURIComponent(approveToken)}`;
    const signedDenyUrl = `${base}/api/approvals/callback?token=${encodeURIComponent(denyToken)}`;
    const sentAt = new Date().toISOString();

    const newDeliveries: OutboundApprovalDelivery[] = channels.map((ch) => {
      const webhookUrl = this.resolveWebhookUrl(ch);
      if (webhookUrl) {
        // Non-blocking real webhook dispatch when operator configured an outbound Slack/Teams/HTTP webhook
        void fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: `[CEP ${eventType === "escalated" ? "ESCALATED" : "APPROVAL REQUIRED"}] ${record.title} — Assigned to ${approverName} (${approverRole})`,
            approvalId: record.id,
            eventType,
            toolRef: record.sfieldToolRef,
            summary: record.summary,
            approveUrl: signedApproveUrl,
            denyUrl: signedDenyUrl,
          }),
          signal: AbortSignal.timeout(4000),
        }).catch(() => undefined);
      }
      return {
        id: `del_${randomUUID().replaceAll("-", "").slice(0, 12)}`,
        approvalId: record.id,
        channel: ch,
        recipient: approverName,
        recipientRole: approverRole,
        eventType,
        status: webhookUrl ? "webhook_sent" : "delivered",
        signedApproveUrl,
        signedDenyUrl,
        ...(webhookUrl ? { webhookUrl } : {}),
        sentAt,
      };
    });

    const existingDeliveries = Array.isArray(record.payload?._outboundDeliveries)
      ? (record.payload._outboundDeliveries as OutboundApprovalDelivery[])
      : [];
    const allDeliveries = [...existingDeliveries, ...newDeliveries];
    const slaMinutes = resolvedApprover?.slaMinutes ?? 15;
    const slaDeadlineAt =
      typeof record.payload?._slaDeadlineAt === "string" && eventType === "created"
        ? record.payload._slaDeadlineAt
        : new Date(Date.now() + Math.max(1, slaMinutes) * 60_000).toISOString();

    const updated = this.approvalStore.updateRoutingMetadata(record.id, {
      _outboundDeliveries: allDeliveries,
      _slaDeadlineAt: slaDeadlineAt,
    }) ?? record;

    this.emitChange({
      approvalId: updated.id,
      status: updated.status,
      eventType,
      resolvedApprover,
      slaDeadlineAt,
      escalationHistory: Array.isArray(updated.payload?._escalationHistory)
        ? (updated.payload._escalationHistory as EscalationEvent[])
        : [],
      outboundDeliveries: allDeliveries,
      updatedAt: sentAt,
    });

    return { record: updated, deliveries: newDeliveries };
  }

  /**
   * Escalates a pending approval to the next person in its `escalationChain` (either on SLA breach
   * or manual operator trigger), dispatches a fresh signed notification, and broadcasts over SSE.
   */
  escalateApproval(
    approvalId: string,
    origin: string,
    reason = "SLA threshold exceeded — escalated to backup approver",
  ): { ok: true; record: ApprovalRecord; escalation: EscalationEvent; deliveries: OutboundApprovalDelivery[] } | { ok: false; status: number; code: string; message: string } {
    const existing = this.approvalStore.findById(approvalId);
    if (!existing) return { ok: false, status: 404, code: "approval_not_found", message: `Approval ${approvalId} not found.` };
    if (existing.status !== "pending") {
      return { ok: false, status: 409, code: "approval_not_pending", message: `Approval ${approvalId} is already ${existing.status}.` };
    }

    const currentApprover = existing.payload?._resolvedApprover as ResolvedApprover | undefined;
    const resolverTrace = existing.payload?._resolverTrace as ApprovalResolverResult | undefined;
    const chain = resolverTrace?.escalationChain ?? [];
    const priorHistory = Array.isArray(existing.payload?._escalationHistory)
      ? (existing.payload._escalationHistory as EscalationEvent[])
      : [];
    const nextIdx = priorHistory.length;
    const nextTarget = chain[nextIdx] ?? {
      id: "appr_exec_oncall",
      name: "Executive On-Call",
      role: "Escalation Officer",
    };

    const nextApprover: ResolvedApprover = {
      id: nextTarget.id,
      name: nextTarget.name,
      role: nextTarget.role,
      team: currentApprover?.team ? `${currentApprover.team} (Escalated)` : "Executive Governance",
      channel: currentApprover?.channel ?? "approvals-chat · pagerduty:exec-escalation",
      slaMinutes: Math.max(5, Math.round((currentApprover?.slaMinutes ?? 15) / 2)),
    };

    const escalation: EscalationEvent = {
      fromApprover: currentApprover ? `${currentApprover.name} (${currentApprover.role})` : "Primary Approver",
      toApprover: nextApprover.name,
      toRole: nextApprover.role,
      reason,
      escalatedAt: new Date().toISOString(),
    };

    const nextHistory = [...priorHistory, escalation];
    const nextDeadline = new Date(Date.now() + nextApprover.slaMinutes * 60_000).toISOString();
    const updated = this.approvalStore.updateRoutingMetadata(
      approvalId,
      {
        _resolvedApprover: nextApprover,
        _escalationHistory: nextHistory,
        _slaDeadlineAt: nextDeadline,
      },
      `[ESCALATED] ${existing.summary.replace(/^\[ESCALATED\]\s*/, "")} Now assigned to ${nextApprover.name} (${nextApprover.role}).`,
    );

    if (!updated) {
      return { ok: false, status: 409, code: "escalation_failed", message: "Could not update pending approval for escalation." };
    }

    const dispatched = this.dispatchForApproval(updated, origin, "escalated");
    return { ok: true, record: dispatched.record, escalation, deliveries: dispatched.deliveries };
  }

  /** Sweeps pending approvals whose SLA deadline has elapsed and escalates them automatically. */
  sweepSlaEscalations(origin: string): number {
    const nowIso = new Date().toISOString();
    let count = 0;
    for (const rec of this.approvalStore.pending()) {
      const deadline = rec.payload?._slaDeadlineAt;
      const prior = Array.isArray(rec.payload?._escalationHistory) ? rec.payload._escalationHistory.length : 0;
      if (typeof deadline === "string" && deadline <= nowIso && prior < 2) {
        const res = this.escalateApproval(rec.id, origin, "Automatic SLA timer escalation");
        if (res.ok) count++;
      }
    }
    return count;
  }

  startBackgroundSweep(origin: string, intervalMs = 30_000): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      try {
        this.sweepSlaEscalations(origin);
      } catch {
        // non-fatal background sweep
      }
    }, intervalMs);
    this.sweepTimer.unref();
  }

  stopBackgroundSweep(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }
}
