import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import type { CustomAgentService } from "./custom-agents";
import type { ProactiveEventStore } from "./proactive-engine";

export const agentTriggerKindSchema = z.enum(["schedule", "webhook"]);
export type AgentTriggerKind = z.infer<typeof agentTriggerKindSchema>;

export const agentTriggerDeliverySchema = z.enum(["inbox_alert", "approval_queue", "session_summary_digest"]);
export type AgentTriggerDelivery = z.infer<typeof agentTriggerDeliverySchema>;

export const agentTriggerInputSchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(2).max(120),
  kind: agentTriggerKindSchema,
  agentHandle: z.string().trim().min(1).max(64),
  domainId: z.enum(["wealth", "it_ops", "sales_revops"]).default("wealth"),
  promptTemplate: z.string().trim().min(4).max(800),
  cadenceLabel: z.string().trim().max(80).default("Every 60m"),
  intervalMinutes: z.number().int().min(1).max(10080).default(60),
  eventKey: z.string().trim().max(80).optional(),
  delivery: agentTriggerDeliverySchema.default("inbox_alert"),
  personaId: z.string().trim().max(64).default("demo-learner"),
  enabled: z.boolean().default(true),
}).strict();

export type AgentTriggerInput = z.infer<typeof agentTriggerInputSchema>;

export interface AgentTriggerRecord extends Omit<AgentTriggerInput, "id"> {
  id: string;
  runCount: number;
  lastRunAt?: string;
  lastStatus?: "alert_pushed" | "ok" | "error";
  lastSummary?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentTriggerRunRecord {
  runId: string;
  triggerId: string;
  triggerName: string;
  kind: AgentTriggerKind;
  agentHandle: string;
  domainId: DomainPackId;
  delivery: AgentTriggerDelivery;
  status: "alert_pushed" | "ok" | "error";
  ranAt: string;
  durationMs: number;
  summary: string;
  verifiedFacts: Array<{ label: string; value: string }>;
  toolsUsed: string[];
  eventPayloadSummary?: string;
  proactiveAlertId?: string;
}

export interface AgentTriggersView {
  triggers: AgentTriggerRecord[];
  runs: AgentTriggerRunRecord[];
}

export const triggerWebhookBodySchema = z.object({
  personaId: z.string().trim().max(64).optional(),
  summary: z.string().trim().max(400).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
}).strict();

interface PersistedTriggers {
  triggers: AgentTriggerRecord[];
  runs: AgentTriggerRunRecord[];
}

function defaultTriggers(nowIso: string): AgentTriggerRecord[] {
  return [
    {
      id: "trig_wealth_daily_digest",
      name: "Daily Portfolio & Goal Drift Brief",
      kind: "schedule",
      agentHandle: "wealth-coach",
      domainId: "wealth",
      promptTemplate: "Check verified portfolio balance, cash reserve, and home savings goal gap and summarize recommended next actions.",
      cadenceLabel: "Daily · 08:00 UTC",
      intervalMinutes: 1440,
      delivery: "session_summary_digest",
      personaId: "demo-learner",
      enabled: true,
      runCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: "trig_ops_latency_webhook",
      name: "P1 Edge Latency Breach Webhook",
      kind: "webhook",
      agentHandle: "ops-triage",
      domainId: "it_ops",
      promptTemplate: "Triage incoming edge latency spike event, inspect current P1 incident health, and prepare rollback recommendation.",
      cadenceLabel: "On webhook event",
      intervalMinutes: 60,
      eventKey: "ops.latency_breach",
      delivery: "inbox_alert",
      personaId: "demo-learner",
      enabled: true,
      runCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: "trig_rec_treatment_audit",
      name: "Recommendation Treatment Map Audit",
      kind: "schedule",
      agentHandle: "recommendations",
      domainId: "wealth",
      promptTemplate: "Evaluate active recommendations and highlight eligible high-priority customer offers requiring review.",
      cadenceLabel: "Every 6 hours",
      intervalMinutes: 360,
      delivery: "approval_queue",
      personaId: "demo-learner",
      enabled: false,
      runCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}

export class AgentTriggerStore {
  private readonly filePath: string;
  private state: PersistedTriggers;
  private timer: NodeJS.Timeout | null = null;

  constructor(dataDir: string) {
    this.filePath = join(dataDir, "agent-triggers.json");
    this.state = this.load();
  }

  private load(): PersistedTriggers {
    const nowIso = new Date().toISOString();
    if (existsSync(this.filePath)) {
      try {
        const raw = JSON.parse(readFileSync(this.filePath, "utf8")) as Partial<PersistedTriggers>;
        if (Array.isArray(raw.triggers) && raw.triggers.length > 0) {
          return {
            triggers: raw.triggers,
            runs: Array.isArray(raw.runs) ? raw.runs.slice(0, 40) : [],
          };
        }
      } catch { /* fall through */ }
    }
    const seeded: PersistedTriggers = { triggers: defaultTriggers(nowIso), runs: [] };
    this.save(seeded);
    return seeded;
  }

  private save(next: PersistedTriggers) {
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(next, null, 2), "utf8");
    this.state = next;
  }

  view(): AgentTriggersView {
    return { triggers: this.state.triggers, runs: this.state.runs };
  }

  upsert(raw: AgentTriggerInput): { trigger: AgentTriggerRecord; view: AgentTriggersView } {
    const input = agentTriggerInputSchema.parse(raw);
    const nowIso = new Date().toISOString();
    const id = input.id ?? `trig_${randomUUID().replaceAll("-", "").slice(0, 10)}`;
    const existing = this.state.triggers.find((t) => t.id === id);
    const record: AgentTriggerRecord = {
      ...input,
      eventKey: input.kind === "webhook"
        ? (input.eventKey?.trim() || input.name.toLowerCase().replace(/[^a-z0-9.]+/g, ".").replace(/^\.+|\.+$/g, "").slice(0, 48) || `event.${id}`)
        : input.eventKey,
      id,
      runCount: existing?.runCount ?? 0,
      lastRunAt: existing?.lastRunAt,
      lastStatus: existing?.lastStatus,
      lastSummary: existing?.lastSummary,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
    const triggers = existing
      ? this.state.triggers.map((t) => (t.id === id ? record : t))
      : [record, ...this.state.triggers];
    this.save({ ...this.state, triggers });
    return { trigger: record, view: this.view() };
  }

  remove(id: string): AgentTriggersView {
    const triggers = this.state.triggers.filter((t) => t.id !== id);
    this.save({ ...this.state, triggers });
    return this.view();
  }

  findByIdOrEventKey(idOrKey: string): AgentTriggerRecord | undefined {
    return this.state.triggers.find((t) => t.id === idOrKey || (t.kind === "webhook" && t.eventKey === idOrKey));
  }

  startScheduler(deps: { customAgents?: CustomAgentService; proactiveStore?: ProactiveEventStore }) {
    if (this.timer) return;
    this.timer = setInterval(() => {
      const nowMs = Date.now();
      for (const trig of this.state.triggers) {
        if (!trig.enabled || trig.kind !== "schedule") continue;
        const lastMs = trig.lastRunAt ? Date.parse(trig.lastRunAt) : 0;
        if (lastMs && nowMs - lastMs < trig.intervalMinutes * 60_000) continue;
        // Avoid firing immediately on cold start; wait one cadence unless run manually
        if (!lastMs && nowMs - Date.parse(trig.createdAt) < trig.intervalMinutes * 60_000) continue;
        void this.fireTrigger(trig.id, deps);
      }
    }, 60_000);
    this.timer.unref();
  }

  stopScheduler() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async fireTrigger(
    idOrEventKey: string,
    deps: { customAgents?: CustomAgentService; proactiveStore?: ProactiveEventStore },
    webhookPayload?: { personaId?: string; summary?: string; payload?: Record<string, unknown> },
  ): Promise<{ run: AgentTriggerRunRecord; view: AgentTriggersView }> {
    const trig = this.findByIdOrEventKey(idOrEventKey);
    if (!trig) {
      throw new Error(`Trigger "${idOrEventKey}" not found.`);
    }

    const t0 = performance.now();
    const personaId = webhookPayload?.personaId || trig.personaId || "demo-learner";
    const eventNote = webhookPayload?.summary || (webhookPayload?.payload ? JSON.stringify(webhookPayload.payload).slice(0, 180) : "");
    const effectivePrompt = eventNote
      ? `${trig.promptTemplate}\n\nIncoming Event Context: ${eventNote}`
      : trig.promptTemplate;

    let summary = "";
    let verifiedFacts: Array<{ label: string; value: string }> = [];
    let toolsUsed: string[] = [];
    let status: AgentTriggerRunRecord["status"] = "ok";

    try {
      const agent = deps.customAgents?.listAgents().find((a) => a.handle === trig.agentHandle);
      if (deps.customAgents && agent) {
        const res = await deps.customAgents.executeAgentTurn({
          agent,
          prompt: effectivePrompt,
          personaId,
          audience: "operator",
          actorName: `trigger:${trig.id}`,
        });
        summary = res.replyText || `Autonomous run completed for @${trig.agentHandle}.`;
        verifiedFacts = (res.invokedAgent.verifiedFacts ?? []).slice(0, 6);
        toolsUsed = res.invokedAgent.toolsUsed ?? [];
        status = "alert_pushed";
      } else {
        summary = `Executed proactive trigger "${trig.name}" targeting @${trig.agentHandle}.`;
        status = "alert_pushed";
      }
    } catch (err) {
      status = "error";
      summary = err instanceof Error ? err.message : String(err);
    }

    let proactiveAlertId: string | undefined;
    if (status !== "error" && deps.proactiveStore) {
      const eventType = trig.domainId === "it_ops" ? "ops.latency_spike"
        : trig.domainId === "sales_revops" ? "sales.deal_at_risk"
        : "portfolio.large_deposit";
      const pushed = deps.proactiveStore.trigger({
        eventType,
        personaId,
        title: `${trig.name} (@${trig.agentHandle})`,
        summary: summary.slice(0, 260),
        metricLabel: verifiedFacts[0]?.label ?? "Trigger Run",
        metricValue: verifiedFacts[0]?.value ?? `@${trig.agentHandle}`,
        ctaLabel: `Open @${trig.agentHandle}`,
        ctaPrompt: `@${trig.agentHandle} ${trig.promptTemplate.slice(0, 120)}`,
      });
      proactiveAlertId = pushed.alert.id;
    }

    const nowIso = new Date().toISOString();
    const run: AgentTriggerRunRecord = {
      runId: `trun_${randomUUID().replaceAll("-", "").slice(0, 10)}`,
      triggerId: trig.id,
      triggerName: trig.name,
      kind: trig.kind,
      agentHandle: trig.agentHandle,
      domainId: trig.domainId,
      delivery: trig.delivery,
      status,
      ranAt: nowIso,
      durationMs: Math.max(1, Math.round(performance.now() - t0)),
      summary,
      verifiedFacts,
      toolsUsed,
      ...(eventNote ? { eventPayloadSummary: eventNote } : {}),
      ...(proactiveAlertId ? { proactiveAlertId } : {}),
    };

    const triggers = this.state.triggers.map((t) =>
      t.id === trig.id
        ? { ...t, runCount: t.runCount + 1, lastRunAt: nowIso, lastStatus: status, lastSummary: summary.slice(0, 220), updatedAt: nowIso }
        : t,
    );
    const runs = [run, ...this.state.runs].slice(0, 40);
    this.save({ triggers, runs });
    return { run, view: this.view() };
  }
}
