import { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Coins,
  Gauge,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  Zap,
} from "lucide-react";
import type {
  SenergyBudgetPolicy,
  SenergyEnforcementMode,
  SenergyQuotaCheckResult,
  SenergyScope,
  SenergySummary,
} from "../../packages/senergy";
import { api, toolSetupErrorMessage } from "./api";
import "./senergy-studio.css";

function blankPolicy(defaultTenant: string): SenergyBudgetPolicy {
  return {
    id: `pol_custom_${Date.now().toString(36)}`,
    label: "",
    scope: "mid",
    subjectId: defaultTenant === "recommendations" ? "local-operator" : "DEMO-MID-1002",
    enabled: true,
    maxRequestsPerDay: 40,
    maxTokensPerDay: 100_000,
    maxTokensPerMonth: 1_500_000,
    maxTokensPerRequest: 32_000,
    maxUsdPerMonth: 20,
    burstRequestsPerMinute: 12,
    alertThresholdPct: 80,
  };
}

function fmtNum(n: number): string {
  return Math.round(n).toLocaleString();
}

function fmtUsd(n: number): string {
  return `$${n.toFixed(n < 1 ? 4 : 2)}`;
}

export function SenergyStudio() {
  const tenantParam = new URLSearchParams(location.search).get("tenant") === "recommendations"
    ? "recommendations"
    : "brokerage";

  const [summary, setSummary] = useState<SenergySummary | null>(null);
  const [scopeFilter, setScopeFilter] = useState<"all" | "brokerage" | "recommendations">(
    tenantParam === "recommendations" ? "recommendations" : "all",
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  // Policy editor state
  const [draft, setDraft] = useState<SenergyBudgetPolicy>(() => blankPolicy(tenantParam));
  const [editingId, setEditingId] = useState<string | null>(null);

  // Simulator state
  const [simTenant, setSimTenant] = useState<string>(tenantParam);
  const [simUserId, setSimUserId] = useState("demo-learner");
  const [simMid, setSimMid] = useState("DEMO-MID-1001");
  const [simModel, setSimModel] = useState("copilot-acp/auto");
  const [simInTokens, setSimInTokens] = useState(1400);
  const [simOutTokens, setSimOutTokens] = useState(800);
  const [lastCheck, setLastCheck] = useState<SenergyQuotaCheckResult | null>(null);

  async function refresh(filterOverride?: "all" | "brokerage" | "recommendations") {
    const activeFilter = filterOverride ?? scopeFilter;
    setLoading(true);
    setError("");
    try {
      const data = await api.senergySummary(activeFilter === "all" ? undefined : activeFilter);
      setSummary(data);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, [scopeFilter]);

  async function changeEnforcement(mode: SenergyEnforcementMode) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await api.saveSenergyConfig({ enforcementMode: mode });
      setSummary(updated);
      setNotice(`Global senergy enforcement set to "${mode}".`);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function savePolicy(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.label.trim() || !draft.subjectId.trim()) {
      setError("Policy label and target subject/MID are required.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await api.saveSenergyPolicy({
        ...draft,
        id: draft.id.trim() || `pol_${Date.now().toString(36)}`,
        label: draft.label.trim(),
        subjectId: draft.subjectId.trim(),
      });
      setSummary(updated);
      setNotice(`Saved senergy budget policy "${draft.label}".`);
      setEditingId(null);
      setDraft(blankPolicy(tenantParam));
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function removePolicy(id: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await api.deleteSenergyPolicy(id);
      setSummary(updated);
      if (editingId === id) {
        setEditingId(null);
        setDraft(blankPolicy(tenantParam));
      }
      setNotice("Deleted custom budget policy.");
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function runSimulation() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.simulateSenergyUsage({
        tenantId: simTenant,
        userId: simUserId.trim() || "demo-learner",
        ...(simMid.trim() ? { mid: simMid.trim() } : {}),
        model: simModel,
        stage: simTenant === "recommendations" ? "pzn_copilot" : "chat",
        inputTokens: Number(simInTokens) || 0,
        outputTokens: Number(simOutTokens) || 0,
      });
      setLastCheck(res.check);
      setSummary(res.summary);
      setNotice(
        res.check.allowed
          ? `Simulated request ${res.check.action.toUpperCase()} (${fmtNum(res.event.totalTokens)} tokens · ${fmtUsd(res.event.estimatedCostUsd)}).`
          : `BLOCKED (429): ${res.check.reason}`,
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function resetCounters(subjectId?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.resetSenergyUsage(subjectId);
      setSummary(res.summary);
      setLastCheck(null);
      setNotice(`Cleared ${res.cleared} metered ledger entr${res.cleared === 1 ? "y" : "ies"}.`);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="senergy-studio">
      <header className="senergy-header">
        <div>
          <div className="senergy-kicker">
            <Zap size={14} aria-hidden="true" />
            <span>senergy · Token Metering, User Energy Budgets &amp; Request Quotas</span>
          </div>
          <h1>senergy Budgets &amp; Metering</h1>
          <p className="senergy-subtitle">
            Track real-time token usage per user/MID and tenant, allocate daily request caps, token budgets, monthly USD limits, and burst rate limits cleanly alongside <code>smass</code>, <code>sfield</code>, and <code>sphoton</code>.
          </p>
        </div>
        <div className="senergy-header-actions">
          <div className="senergy-mode-group" role="group" aria-label="Enforcement mode">
            {(["enforce", "warn_only", "off"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className={"senergy-mode-btn" + (summary?.config.enforcementMode === mode ? " is-active" : "")}
                disabled={busy}
                onClick={() => void changeEnforcement(mode)}
              >
                {mode === "enforce" ? "Enforce (429)" : mode === "warn_only" ? "Warn Only" : "Meter Off"}
              </button>
            ))}
          </div>
          <button type="button" className="secondary-button" disabled={loading || busy} onClick={() => void refresh()}>
            <RefreshCw size={14} aria-hidden="true" /> Refresh
          </button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void resetCounters()}>
            <RotateCcw size={14} aria-hidden="true" /> Reset Ledger
          </button>
        </div>
      </header>

      {notice && <p className="senergy-notice" role="status">{notice}</p>}
      {error && <p className="senergy-error" role="alert">{error}</p>}

      {summary && (
        <>
          {/* Scope filter pills */}
          <div className="senergy-scope-row">
            <div className="senergy-scope-pills" role="group" aria-label="Filter usage by tenant">
              {([
                ["all", "All Tenants"],
                ["brokerage", "Tenant 1 · Brokerage"],
                ["recommendations", "Tenant 2 · PZN / TS"],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={"senergy-scope-pill" + (scopeFilter === key ? " is-active" : "")}
                  onClick={() => setScopeFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="senergy-asof">Day: <code>{summary.dayKey}</code> · Month: <code>{summary.monthKey}</code></span>
          </div>

          {/* KPI Summary Strip */}
          <section className="senergy-kpis" aria-label="Energy overview">
            <article className="senergy-kpi">
              <div className="senergy-kpi-label"><Activity size={14} /> Requests Today</div>
              <strong>{fmtNum(summary.totals.requestsToday)}</strong>
              <small>{summary.totals.deniedToday} blocked · {summary.totals.warnedToday} warned</small>
            </article>
            <article className="senergy-kpi">
              <div className="senergy-kpi-label"><Zap size={14} /> Tokens Today</div>
              <strong>{fmtNum(summary.totals.tokensToday)}</strong>
              <small>Month total: {fmtNum(summary.totals.tokensThisMonth)} tokens</small>
            </article>
            <article className="senergy-kpi">
              <div className="senergy-kpi-label"><Coins size={14} /> Est. Monthly Spend</div>
              <strong>{fmtUsd(summary.totals.estimatedCostUsdMonth)}</strong>
              <small>Across {summary.byModel.length || 1} active model(s)</small>
            </article>
            <article className="senergy-kpi">
              <div className="senergy-kpi-label"><Gauge size={14} /> Active Policies</div>
              <strong>{summary.totals.activePolicies}</strong>
              <small>Mode: <code>{summary.config.enforcementMode}</code></small>
            </article>
          </section>

          {/* Main 2-column layout: Consumption & Simulator | Budget Policies */}
          <div className="senergy-grid">
            <div className="senergy-col">
              {/* Per-User / Per-MID Energy Consumption */}
              <section className="senergy-card">
                <div className="senergy-card-head">
                  <h2><Users size={16} aria-hidden="true" /> Per-User &amp; Per-MID Token Consumption</h2>
                  <span className="senergy-muted">{summary.bySubject.length} active subject(s)</span>
                </div>
                {summary.bySubject.length === 0 ? (
                  <p className="senergy-empty">No metered requests yet for this scope. Send a Brokerage or PZN chat message, or use the Live Quota Simulator below.</p>
                ) : (
                  <div className="senergy-table-wrap">
                    <table className="senergy-table">
                      <thead>
                        <tr>
                          <th>User / MID</th>
                          <th>Policy</th>
                          <th>Req / Day</th>
                          <th>Tokens / Day</th>
                          <th>Monthly USD</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {summary.bySubject.map((row) => (
                          <tr key={row.subjectKey}>
                            <td>
                              <strong>{row.mid ?? row.userId}</strong>
                              <small className="senergy-cell-sub">{row.tenantId}{row.mid ? ` · ${row.userId}` : ""}</small>
                            </td>
                            <td><span className="senergy-policy-tag">{row.policyLabel}</span></td>
                            <td>
                              <div className="senergy-meter-cell">
                                <span>{fmtNum(row.requestsToday)} / {fmtNum(row.maxRequestsPerDay)}</span>
                                <div className="senergy-bar"><div className={`senergy-bar-fill is-${row.status}`} style={{ width: `${Math.min(100, row.utilizationPct.requestsToday)}%` }} /></div>
                              </div>
                            </td>
                            <td>
                              <div className="senergy-meter-cell">
                                <span>{fmtNum(row.tokensToday)} / {fmtNum(row.maxTokensPerDay)}</span>
                                <div className="senergy-bar"><div className={`senergy-bar-fill is-${row.status}`} style={{ width: `${Math.min(100, row.utilizationPct.tokensToday)}%` }} /></div>
                              </div>
                            </td>
                            <td>{fmtUsd(row.estimatedCostUsdMonth)} / {fmtUsd(row.maxUsdPerMonth)}</td>
                            <td>
                              <span className={`senergy-status-pill is-${row.status}`}>
                                {row.status === "ok" ? <CheckCircle2 size={12} /> : row.status === "warning" ? <AlertTriangle size={12} /> : <ShieldAlert size={12} />}
                                {row.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Live Quota & Metering Simulator */}
              <section className="senergy-card">
                <div className="senergy-card-head">
                  <h2><Play size={16} aria-hidden="true" /> Live Quota &amp; Burst Simulator</h2>
                  <span className="senergy-muted">Test pre-flight allow / warn / 429 deny</span>
                </div>
                <div className="senergy-form-grid">
                  <label>
                    <span>Tenant</span>
                    <select value={simTenant} onChange={(e) => setSimTenant(e.target.value)}>
                      <option value="brokerage">Tenant 1 · Brokerage</option>
                      <option value="recommendations">Tenant 2 · PZN / TS</option>
                    </select>
                  </label>
                  <label>
                    <span>User ID</span>
                    <input value={simUserId} onChange={(e) => setSimUserId(e.target.value)} />
                  </label>
                  <label>
                    <span>Customer MID (optional)</span>
                    <input value={simMid} onChange={(e) => setSimMid(e.target.value)} placeholder="DEMO-MID-1001" />
                  </label>
                  <label>
                    <span>Model</span>
                    <select value={simModel} onChange={(e) => setSimModel(e.target.value)}>
                      <option value="copilot-acp/auto">copilot-acp/auto</option>
                      <option value="gpt-4o">gpt-4o</option>
                      <option value="gpt-4o-mini">gpt-4o-mini</option>
                      <option value="claude-sonnet">claude-sonnet</option>
                      <option value="gemini-2.5-pro">gemini-2.5-pro</option>
                    </select>
                  </label>
                  <label>
                    <span>Input Tokens</span>
                    <input type="number" min={0} step={100} value={simInTokens} onChange={(e) => setSimInTokens(Number(e.target.value))} />
                  </label>
                  <label>
                    <span>Output Tokens</span>
                    <input type="number" min={0} step={100} value={simOutTokens} onChange={(e) => setSimOutTokens(Number(e.target.value))} />
                  </label>
                </div>
                <div className="senergy-form-actions">
                  <button type="button" className="senergy-primary-btn" disabled={busy} onClick={() => void runSimulation()}>
                    <Play size={14} aria-hidden="true" /> Meter Request
                  </button>
                  {lastCheck && (
                    <span className={`senergy-status-pill is-${lastCheck.action === "deny" ? "exceeded" : lastCheck.action === "warn" ? "warning" : "ok"}`}>
                      {lastCheck.action.toUpperCase()} · {fmtNum(lastCheck.remaining.requestsToday)} req left today · {fmtNum(lastCheck.remaining.tokensToday)} tok left
                    </span>
                  )}
                </div>
              </section>
            </div>

            <div className="senergy-col">
              {/* Budget Allocation Policies */}
              <section className="senergy-card">
                <div className="senergy-card-head">
                  <h2><ShieldCheck size={16} aria-hidden="true" /> Budget Allocation Policies</h2>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => { setEditingId(null); setDraft(blankPolicy(tenantParam)); }}
                  >
                    <Plus size={13} aria-hidden="true" /> New Policy
                  </button>
                </div>

                <div className="senergy-policy-list">
                  {summary.policies.map((p) => (
                    <div key={p.id} className={"senergy-policy-row" + (editingId === p.id ? " is-editing" : "")}>
                      <div className="senergy-policy-main">
                        <div className="senergy-policy-title">
                          <strong>{p.label}</strong>
                          <span className="senergy-scope-chip">{p.scope}: <code>{p.subjectId}</code></span>
                        </div>
                        <div className="senergy-policy-specs">
                          <span><strong>{fmtNum(p.maxRequestsPerDay)}</strong> req/day</span>
                          <span><strong>{fmtNum(p.maxTokensPerDay)}</strong> tok/day</span>
                          <span><strong>{fmtNum(p.maxTokensPerMonth)}</strong> tok/mo</span>
                          <span><strong>{fmtUsd(p.maxUsdPerMonth)}</strong>/mo</span>
                          <span><strong>{p.burstRequestsPerMinute}</strong>/min burst</span>
                        </div>
                      </div>
                      <div className="senergy-policy-actions">
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => { setEditingId(p.id); setDraft({ ...p }); }}
                        >
                          Edit
                        </button>
                        {p.scope !== "default" && (
                          <button
                            type="button"
                            className="senergy-icon-danger"
                            aria-label={`Delete ${p.label}`}
                            onClick={() => void removePolicy(p.id)}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <form className="senergy-policy-form" onSubmit={(e) => void savePolicy(e)}>
                  <h3>{editingId ? `Edit Policy · ${editingId}` : "Create Custom Allocation Policy"}</h3>
                  <div className="senergy-form-grid">
                    <label>
                      <span>Policy Name</span>
                      <input
                        value={draft.label}
                        onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
                        placeholder="e.g. Jordan Lee · Standard Tier"
                      />
                    </label>
                    <label>
                      <span>Scope</span>
                      <select
                        value={draft.scope}
                        disabled={draft.scope === "default" && editingId !== null}
                        onChange={(e) => setDraft((d) => ({ ...d, scope: e.target.value as SenergyScope }))}
                      >
                        <option value="mid">Customer MID</option>
                        <option value="user">User / Principal</option>
                        <option value="tenant">Tenant Pool</option>
                        {draft.scope === "default" && <option value="default">Default Fallback</option>}
                      </select>
                    </label>
                    <label>
                      <span>Target ID (MID / User / Tenant)</span>
                      <input
                        value={draft.subjectId}
                        disabled={draft.scope === "default"}
                        onChange={(e) => setDraft((d) => ({ ...d, subjectId: e.target.value }))}
                        placeholder="DEMO-MID-1002"
                      />
                    </label>
                    <label>
                      <span>Max Requests / Day</span>
                      <input
                        type="number"
                        min={1}
                        value={draft.maxRequestsPerDay}
                        onChange={(e) => setDraft((d) => ({ ...d, maxRequestsPerDay: Number(e.target.value) }))}
                      />
                    </label>
                    <label>
                      <span>Max Tokens / Day</span>
                      <input
                        type="number"
                        min={100}
                        step={1000}
                        value={draft.maxTokensPerDay}
                        onChange={(e) => setDraft((d) => ({ ...d, maxTokensPerDay: Number(e.target.value) }))}
                      />
                    </label>
                    <label>
                      <span>Max Tokens / Month</span>
                      <input
                        type="number"
                        min={100}
                        step={10000}
                        value={draft.maxTokensPerMonth}
                        onChange={(e) => setDraft((d) => ({ ...d, maxTokensPerMonth: Number(e.target.value) }))}
                      />
                    </label>
                    <label>
                      <span>Max USD / Month</span>
                      <input
                        type="number"
                        min={0.01}
                        step={1}
                        value={draft.maxUsdPerMonth}
                        onChange={(e) => setDraft((d) => ({ ...d, maxUsdPerMonth: Number(e.target.value) }))}
                      />
                    </label>
                    <label>
                      <span>Burst Req / Min</span>
                      <input
                        type="number"
                        min={1}
                        value={draft.burstRequestsPerMinute}
                        onChange={(e) => setDraft((d) => ({ ...d, burstRequestsPerMinute: Number(e.target.value) }))}
                      />
                    </label>
                    <label>
                      <span>Alert Threshold (%)</span>
                      <input
                        type="number"
                        min={10}
                        max={100}
                        value={draft.alertThresholdPct}
                        onChange={(e) => setDraft((d) => ({ ...d, alertThresholdPct: Number(e.target.value) }))}
                      />
                    </label>
                  </div>
                  <div className="senergy-form-actions">
                    <button type="submit" className="senergy-primary-btn" disabled={busy}>
                      <ShieldCheck size={14} aria-hidden="true" /> {editingId ? "Update Policy" : "Save Policy"}
                    </button>
                  </div>
                </form>
              </section>
            </div>
          </div>

          {/* Recent Token Ledger */}
          <section className="senergy-card">
            <div className="senergy-card-head">
              <h2>Recent Metered Token Ledger</h2>
              <span className="senergy-muted">Latest {summary.recentEvents.length} events</span>
            </div>
            {summary.recentEvents.length === 0 ? (
              <p className="senergy-empty">No events recorded yet.</p>
            ) : (
              <div className="senergy-table-wrap">
                <table className="senergy-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Tenant</th>
                      <th>User / MID</th>
                      <th>Stage</th>
                      <th>Model</th>
                      <th>Tokens (In / Out)</th>
                      <th>Est. USD</th>
                      <th>Decision</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.recentEvents.slice(0, 15).map((ev) => (
                      <tr key={ev.id}>
                        <td><code>{new Date(ev.at).toLocaleTimeString()}</code></td>
                        <td>{ev.tenantId}</td>
                        <td><strong>{ev.mid ?? ev.userId}</strong></td>
                        <td><code>{ev.stage}</code></td>
                        <td><code>{ev.model}</code></td>
                        <td>{fmtNum(ev.totalTokens)} <small className="senergy-muted">({fmtNum(ev.inputTokens)} / {fmtNum(ev.outputTokens)})</small></td>
                        <td>{fmtUsd(ev.estimatedCostUsd)}</td>
                        <td>
                          <span className={`senergy-status-pill is-${ev.outcome === "denied" ? "exceeded" : ev.outcome === "warned" ? "warning" : "ok"}`}>
                            {ev.outcome}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}
