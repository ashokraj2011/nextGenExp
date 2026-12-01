import { useEffect, useState } from "react";
import {
  BellRing,
  CheckCircle2,
  Clock,
  Play,
  Plus,
  Radio,
  Sparkles,
  Trash2,
  Webhook,
  XCircle,
} from "lucide-react";
import type { PublicAgentCatalogItem } from "../../packages/contracts/custom-agents";
import type {
  AgentTriggerDelivery,
  AgentTriggerKind,
  AgentTriggerRecord,
  AgentTriggersView,
} from "../server/agent-trigger-store";
import { api, toolSetupErrorMessage } from "./api";
import "./proactive-triggers-studio.css";

const DELIVERY_LABELS: Record<AgentTriggerDelivery, string> = {
  inbox_alert: "Proactive Inbox + Live SSE",
  approval_queue: "Approvals Queue + SSE",
  session_summary_digest: "@session-summary Digest + SSE",
};

export function ProactiveTriggersStudio() {
  const [view, setView] = useState<AgentTriggersView | null>(null);
  const [agents, setAgents] = useState<PublicAgentCatalogItem[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  // Create form state
  const [name, setName] = useState("");
  const [kind, setKind] = useState<AgentTriggerKind>("webhook");
  const [agentHandle, setAgentHandle] = useState("wealth-coach");
  const [domainId, setDomainId] = useState<"wealth" | "it_ops" | "sales_revops">("wealth");
  const [cadenceLabel, setCadenceLabel] = useState("Every 60m");
  const [intervalMinutes, setIntervalMinutes] = useState(60);
  const [eventKey, setEventKey] = useState("portfolio.drift_alert");
  const [delivery, setDelivery] = useState<AgentTriggerDelivery>("inbox_alert");
  const [promptTemplate, setPromptTemplate] = useState(
    "Inspect live verified metrics for this event, summarize root causes and recommended actions, and highlight any items requiring approval.",
  );

  useEffect(() => {
    let alive = true;
    void Promise.all([
      api.agentTriggers(),
      api.agentsCatalog({ audience: "operator" }).catch(() => ({ agents: [] as PublicAgentCatalogItem[] })),
    ]).then(([trigView, agentRes]) => {
      if (!alive) return;
      setView(trigView);
      setAgents(agentRes.agents);
    }).catch((err) => {
      if (alive) setError(toolSetupErrorMessage(err));
    });
    return () => { alive = false; };
  }, []);

  async function createTrigger() {
    if (!name.trim() || !promptTemplate.trim()) return;
    setBusyId("__create__");
    setError("");
    setNotice("");
    try {
      const res = await api.saveAgentTrigger({
        name: name.trim(),
        kind,
        agentHandle: agentHandle.trim() || "wealth-coach",
        domainId,
        promptTemplate: promptTemplate.trim(),
        cadenceLabel: kind === "schedule" ? cadenceLabel.trim() || `Every ${intervalMinutes}m` : "On webhook event",
        intervalMinutes,
        ...(kind === "webhook" && eventKey.trim() ? { eventKey: eventKey.trim() } : {}),
        delivery,
        enabled: true,
      });
      setView(res.view);
      setName("");
      setShowCreate(false);
      setNotice(`Created ${kind} trigger "${res.trigger.name}" targeting @${res.trigger.agentHandle}.`);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function toggleTrigger(trig: AgentTriggerRecord) {
    setBusyId(trig.id);
    setError("");
    try {
      const res = await api.saveAgentTrigger({
        id: trig.id,
        name: trig.name,
        kind: trig.kind,
        agentHandle: trig.agentHandle,
        domainId: trig.domainId,
        promptTemplate: trig.promptTemplate,
        cadenceLabel: trig.cadenceLabel,
        intervalMinutes: trig.intervalMinutes,
        ...(trig.eventKey ? { eventKey: trig.eventKey } : {}),
        delivery: trig.delivery,
        personaId: trig.personaId,
        enabled: !trig.enabled,
      });
      setView(res.view);
      setNotice(`${!trig.enabled ? "Activated" : "Paused"} "${trig.name}".`);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function runNow(trig: AgentTriggerRecord) {
    setBusyId(trig.id);
    setError("");
    setNotice("");
    try {
      const res = await api.runAgentTrigger(
        trig.id,
        trig.kind === "webhook"
          ? { summary: `Simulated inbound webhook "${trig.eventKey}" from Triggers Studio` }
          : undefined,
      );
      setView(res.view);
      setNotice(
        `Ran "${trig.name}" via @${trig.agentHandle} (${res.run.durationMs}ms)`
        + (res.run.proactiveAlertId ? " — pushed live SSE alert to open Chat & Embed workspaces!" : "."),
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function removeTrigger(trig: AgentTriggerRecord) {
    setBusyId(trig.id);
    setError("");
    try {
      const res = await api.deleteAgentTrigger(trig.id);
      setView(res.view);
      setNotice(`Removed trigger "${trig.name}".`);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  const triggers = view?.triggers ?? [];
  const runs = view?.runs ?? [];

  return (
    <main className="pts-page">
      <header className="pts-header">
        <div>
          <span className="pts-kicker">
            <Radio size={13} aria-hidden="true" /> Autonomous Event-Driven Runtime
          </span>
          <h1>Proactive Triggers &amp; Scheduled @Agents</h1>
          <p className="pts-lead">
            Run any Saved <strong>@Agent</strong> automatically from inbound webhooks (<code>POST /api/triggers/webhook/:eventKey</code>)
            or recurring schedules — pushing live A2UI alert cards and <code>@session-summary</code> briefs over SSE without waiting for a user prompt.
          </p>
        </div>
        <button type="button" className="pts-primary-btn" onClick={() => setShowCreate((v) => !v)}>
          <Plus size={14} aria-hidden="true" /> {showCreate ? "Close Builder" : "New Trigger"}
        </button>
      </header>

      {notice && <div className="pts-alert is-ok" role="status"><CheckCircle2 size={15} /> {notice}</div>}
      {error && <div className="pts-alert is-error" role="alert"><XCircle size={15} /> {error}</div>}

      <div className="pts-kpi-strip">
        <div className="pts-kpi">
          <strong>{triggers.length}</strong>
          <span>Configured Triggers</span>
        </div>
        <div className="pts-kpi">
          <strong>{triggers.filter((t) => t.enabled).length}</strong>
          <span>Active Schedules &amp; Webhooks</span>
        </div>
        <div className="pts-kpi">
          <strong>{runs.length}</strong>
          <span>Autonomous Runs Logged</span>
        </div>
        <div className="pts-kpi">
          <strong>{runs.filter((r) => Boolean(r.proactiveAlertId)).length}</strong>
          <span>Live SSE Alerts Pushed</span>
        </div>
      </div>

      {showCreate && (
        <section className="pts-card pts-builder" aria-label="Create proactive trigger">
          <h2>Create Proactive Trigger or Scheduled @Agent</h2>
          <div className="pts-form-grid">
            <label>
              <span>Trigger Name</span>
              <input value={name} placeholder="e.g. Portfolio Drift Daily Brief" onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              <span>Trigger Type</span>
              <select value={kind} onChange={(e) => setKind(e.target.value as AgentTriggerKind)}>
                <option value="webhook">Inbound Webhook Event</option>
                <option value="schedule">Recurring Schedule (Cron / Interval)</option>
              </select>
            </label>
            <label>
              <span>Target Saved @Agent</span>
              <select value={agentHandle} onChange={(e) => setAgentHandle(e.target.value)}>
                {agents.length > 0 ? agents.map((a) => (
                  <option key={a.handle} value={a.handle}>@{a.handle} — {a.name}</option>
                )) : (
                  <>
                    <option value="wealth-coach">@wealth-coach</option>
                    <option value="ops-triage">@ops-triage</option>
                    <option value="recommendations">@recommendations</option>
                  </>
                )}
              </select>
            </label>
            <label>
              <span>Workspace Domain</span>
              <select value={domainId} onChange={(e) => setDomainId(e.target.value as "wealth" | "it_ops" | "sales_revops")}>
                <option value="wealth">Wealth Advisory</option>
                <option value="it_ops">IT Ops &amp; SRE</option>
                <option value="sales_revops">Sales &amp; RevOps</option>
              </select>
            </label>
            {kind === "webhook" ? (
              <label>
                <span>Webhook Event Key</span>
                <input value={eventKey} placeholder="e.g. ops.latency_breach" onChange={(e) => setEventKey(e.target.value)} />
              </label>
            ) : (
              <>
                <label>
                  <span>Schedule Label</span>
                  <input value={cadenceLabel} placeholder="e.g. Daily · 08:00 UTC" onChange={(e) => setCadenceLabel(e.target.value)} />
                </label>
                <label>
                  <span>Interval (minutes)</span>
                  <input type="number" min={1} max={10080} value={intervalMinutes} onChange={(e) => setIntervalMinutes(Number(e.target.value) || 60)} />
                </label>
              </>
            )}
            <label>
              <span>Delivery Target</span>
              <select value={delivery} onChange={(e) => setDelivery(e.target.value as AgentTriggerDelivery)}>
                <option value="inbox_alert">Proactive Inbox + Live SSE</option>
                <option value="approval_queue">Approvals Queue + SSE</option>
                <option value="session_summary_digest">@session-summary Digest + SSE</option>
              </select>
            </label>
            <label className="span-full">
              <span>Autonomous Agent Prompt Template</span>
              <textarea rows={3} value={promptTemplate} onChange={(e) => setPromptTemplate(e.target.value)} />
            </label>
          </div>
          <div className="pts-builder-foot">
            <button type="button" className="pts-primary-btn" disabled={busyId === "__create__" || !name.trim()} onClick={() => void createTrigger()}>
              <Sparkles size={14} aria-hidden="true" /> Save &amp; Activate Trigger
            </button>
          </div>
        </section>
      )}

      <div className="pts-two-col">
        {/* Left: Configured Triggers */}
        <section className="pts-card" aria-label="Configured triggers">
          <div className="pts-card-head">
            <h2>Active Schedules &amp; Webhooks ({triggers.length})</h2>
          </div>
          <div className="pts-trigger-list">
            {triggers.map((trig) => (
              <article key={trig.id} className={"pts-trigger-item" + (!trig.enabled ? " is-paused" : "")}>
                <div className="pts-trigger-top">
                  <div className="pts-trigger-title">
                    <span className={`pts-kind-pill is-${trig.kind}`}>
                      {trig.kind === "webhook" ? <Webhook size={11} aria-hidden="true" /> : <Clock size={11} aria-hidden="true" />}
                      {trig.kind}
                    </span>
                    <strong>{trig.name}</strong>
                  </div>
                  <label className="pts-switch">
                    <input type="checkbox" checked={trig.enabled} disabled={busyId === trig.id} onChange={() => void toggleTrigger(trig)} />
                    <span>{trig.enabled ? "Active" : "Paused"}</span>
                  </label>
                </div>

                <div className="pts-trigger-meta">
                  <span>Agent: <code>@{trig.agentHandle}</code></span>
                  <span>Cadence: <strong>{trig.cadenceLabel}</strong></span>
                  <span>Delivery: <strong>{DELIVERY_LABELS[trig.delivery]}</strong></span>
                  <span>Runs: <strong>{trig.runCount}</strong></span>
                </div>

                <p className="pts-trigger-prompt">{trig.promptTemplate}</p>

                {trig.kind === "webhook" && trig.eventKey && (
                  <code className="pts-curl-snippet">
                    curl -X POST {location.origin}/api/triggers/webhook/{trig.eventKey} -H &quot;Content-Type: application/json&quot; -d &apos;&#123;&quot;summary&quot;:&quot;Alert triggered&quot;&#125;&apos;
                  </code>
                )}

                <div className="pts-trigger-foot">
                  <span className="pts-last-note">
                    {trig.lastRunAt ? `Last run: ${new Date(trig.lastRunAt).toLocaleTimeString()}` : "Ready to trigger"}
                  </span>
                  <div className="pts-btn-group">
                    <button
                      type="button"
                      className="pts-run-btn"
                      disabled={busyId === trig.id}
                      onClick={() => void runNow(trig)}
                    >
                      <Play size={12} aria-hidden="true" />
                      {busyId === trig.id ? "Running…" : trig.kind === "webhook" ? "Simulate Webhook" : "Run Now"}
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busyId === trig.id}
                      title="Delete trigger"
                      onClick={() => void removeTrigger(trig)}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Right: Proactive Autonomous Run & A2UI Alert Feed */}
        <section className="pts-card" aria-label="Proactive autonomous run feed">
          <div className="pts-card-head">
            <h2><BellRing size={16} aria-hidden="true" /> Proactive A2UI Inbox &amp; Digest Feed ({runs.length})</h2>
          </div>

          {runs.length === 0 ? (
            <div className="pts-empty">
              <Radio size={24} aria-hidden="true" />
              <strong>No autonomous runs yet</strong>
              <p>
                Click <strong>Run Now</strong> or <strong>Simulate Webhook</strong> on any trigger to execute its Saved{" "}
                <code>@Agent</code>, capture verified facts, and push a live SSE alert card here.
              </p>
            </div>
          ) : (
            <div className="pts-run-list">
              {runs.map((run) => (
                <article key={run.runId} className="pts-run-card">
                  <div className="pts-run-head">
                    <span className={`pts-status-pill is-${run.status}`}>
                      {run.status === "alert_pushed" ? "SSE ALERT PUSHED" : run.status.toUpperCase()}
                    </span>
                    <strong>{run.triggerName}</strong>
                    <code>@{run.agentHandle}</code>
                    <span className="pts-run-time">{run.durationMs}ms · {new Date(run.ranAt).toLocaleTimeString()}</span>
                  </div>
                  {run.eventPayloadSummary && (
                    <div className="pts-event-note">Event: {run.eventPayloadSummary}</div>
                  )}
                  <p className="pts-run-summary">
                    {run.summary.split(/(\*\*[^*]+\*\*)/g).map((part, idx) =>
                      part.startsWith("**") && part.endsWith("**")
                        ? <strong key={idx}>{part.slice(2, -2)}</strong>
                        : <span key={idx}>{part}</span>,
                    )}
                  </p>
                  {run.verifiedFacts.length > 0 && (
                    <div className="pts-facts-grid">
                      {run.verifiedFacts.map((f, idx) => (
                        <div key={idx} className="pts-fact">
                          <span>{f.label}</span>
                          <strong>{f.value}</strong>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="pts-run-foot">
                    <span>Delivery: <strong>{DELIVERY_LABELS[run.delivery]}</strong></span>
                    {run.toolsUsed.length > 0 && (
                      <span>Tools: {run.toolsUsed.map((t) => <code key={t}>{t}</code>)}</span>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
