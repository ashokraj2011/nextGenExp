import { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Database,
  HeartPulse,
  Layers,
  Network,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  XCircle,
  Zap,
} from "lucide-react";
import type {
  SevolveMode,
  SevolvePillar,
  SevolveStateView,
  SevolveTelemetrySnapshot,
} from "../../packages/sevolve";
import { api, toolSetupErrorMessage } from "./api";
import { SevolveMeshPanel } from "./sevolve-mesh-panel";
import "./sevolve-studio.css";

const PILLAR_ICONS: Record<SevolvePillar, typeof Zap> = {
  smass: Database,
  sfield: ShieldCheck,
  sphoton: Layers,
  senergy: Zap,
};

export function SevolveStudio() {
  const [activeView, setActiveView] = useState<"homeostasis" | "mesh">("homeostasis");
  const [state, setState] = useState<SevolveStateView | null>(null);
  const [snapshot, setSnapshot] = useState<SevolveTelemetrySnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      const res = await api.sevolveState();
      setState(res.state);
      setSnapshot(res.snapshot);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function setMode(mode: SevolveMode) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.saveSevolveConfig({ mode });
      setState(res.state);
      setSnapshot(res.snapshot);
      setNotice(`sevolve autonomy mode updated to "${mode}".`);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function runCycle() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.runSevolveCycle();
      setState(res.state);
      setSnapshot(res.snapshot);
      setNotice(
        `Evolution cycle ${res.cycle.id} inspected ${res.cycle.signalsInspected} live signals -> `
        + `${res.cycle.proposalsGenerated} new proposal(s), ${res.cycle.autoApplied} auto-applied, `
        + `${res.cycle.pendingApproval} awaiting review (Health ${res.state.healthScore}/100).`,
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function decide(id: string, action: "apply" | "reject" | "rollback") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.decideSevolveProposal(id, action);
      setState(res.state);
      setSnapshot(res.snapshot);
      setNotice(
        action === "apply"
          ? `Applied evolution mutation "${res.proposal.title}" with atomic rollback snapshot.`
          : action === "rollback"
            ? `Self-healed: rolled back "${res.proposal.title}" cleanly.`
            : `Dismissed proposal "${res.proposal.title}".`,
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="sevolve-studio">
      <header className="sevolve-header">
        <div>
          <div className="sevolve-kicker">
            <Sparkles size={14} aria-hidden="true" />
            <span>sevolve · Autonomous Homeostasis Across smass · sfield · sphoton · senergy</span>
          </div>
          <h1>Self-Evolution Loop</h1>
          <p className="sevolve-subtitle">
            Continuously senses live signals across all 4 independent layers, synthesizes improvement hypotheses, validates against the <strong>sfield Golden Eval Gate</strong>, auto-promotes safe low-risk optimizations, queues medium/high-risk changes for HITL approval, and preserves atomic rollback snapshots.
          </p>
        </div>
        <div className="sevolve-actions">
          <div className="sevolve-mode-group" role="tablist" aria-label="sevolve views">
            <button
              type="button"
              role="tab"
              aria-selected={activeView === "homeostasis"}
              className={"sevolve-mode-btn" + (activeView === "homeostasis" ? " is-active" : "")}
              onClick={() => setActiveView("homeostasis")}
            >
              <HeartPulse size={12} aria-hidden="true" /> Homeostasis Loop
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeView === "mesh"}
              className={"sevolve-mode-btn" + (activeView === "mesh" ? " is-active" : "")}
              onClick={() => setActiveView("mesh")}
            >
              <Network size={12} aria-hidden="true" /> Neural Capability Mesh
            </button>
          </div>
          {activeView === "homeostasis" && (
            <>
              <div className="sevolve-mode-group" role="group" aria-label="Autonomy mode">
                {([
                  ["autonomous_low_risk", "Autonomous (Low-Risk)"],
                  ["propose_only", "Propose Only"],
                  ["off", "Paused"],
                ] as const).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    className={"sevolve-mode-btn" + (state?.config.mode === mode ? " is-active" : "")}
                    disabled={busy}
                    onClick={() => void setMode(mode)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button type="button" className="sevolve-primary-btn" disabled={busy} onClick={() => void runCycle()}>
                <Play size={14} aria-hidden="true" /> Run Evolution Cycle
              </button>
              <button type="button" className="secondary-button" disabled={loading || busy} onClick={() => void refresh()}>
                <RefreshCw size={14} aria-hidden="true" /> Refresh
              </button>
            </>
          )}
        </div>
      </header>

      {activeView === "mesh" ? (
        <SevolveMeshPanel />
      ) : (
        <>
          {notice && <p className="sevolve-notice" role="status">{notice}</p>}
          {error && <p className="sevolve-error" role="alert">{error}</p>}

      {state && (
        <>
          {/* Organism Health Score + 4 Pillars */}
          <section className="sevolve-pillars" aria-label="Four-layer homeostasis health">
            <article className="sevolve-pillar-card is-overall">
              <div className="sevolve-pillar-head">
                <span className="sevolve-pillar-name"><HeartPulse size={16} aria-hidden="true" /> Organism Health</span>
                <span className="sevolve-score-pill">{state.healthScore} / 100</span>
              </div>
              <p className="sevolve-pillar-role">Closed-Loop Homeostasis</p>
              <p className="sevolve-pillar-signal">
                Gate: Golden Evals ≥ <strong>{state.config.minGoldenPassRatePct}%</strong> (live: <strong>{snapshot?.goldenEvalPassRatePct ?? 96}%</strong>) · {state.counts.autoApplied} auto-applied · {state.counts.proposed} pending
              </p>
            </article>

            {state.pillars.map((p) => {
              const Icon = PILLAR_ICONS[p.pillar];
              return (
                <article key={p.pillar} className={`sevolve-pillar-card is-${p.status}`}>
                  <div className="sevolve-pillar-head">
                    <span className="sevolve-pillar-name"><Icon size={15} aria-hidden="true" /> {p.label}</span>
                    <span className={`sevolve-score-pill is-${p.status}`}>{p.score}</span>
                  </div>
                  <p className="sevolve-pillar-role">{p.role}</p>
                  <p className="sevolve-pillar-signal">{p.signalSummary}</p>
                </article>
              );
            })}
          </section>

          {/* Main 2-column grid: Evolution Proposals | Cycle History */}
          <div className="sevolve-grid">
            <section className="sevolve-card">
              <div className="sevolve-card-head">
                <h2><Sparkles size={16} aria-hidden="true" /> Evolution Proposals &amp; Applied Mutations</h2>
                <span className="sevolve-muted">
                  {state.counts.proposed} proposed · {state.counts.autoApplied + state.counts.applied} active · {state.counts.rolledBack} rolled back
                </span>
              </div>

              {state.proposals.length === 0 ? (
                <div className="sevolve-empty-box">
                  <CheckCircle2 size={20} aria-hidden="true" />
                  <div>
                    <strong>System is in equilibrium.</strong>
                    <p>
                      Click <strong>Run Evolution Cycle</strong> to scan live telemetry across <code>smass</code>, <code>sfield</code>, <code>sphoton</code>, and <code>senergy</code>. Toggle a setting in Tool Setup (e.g. switch Bootstrap to <em>Individual</em> or Claim Verification to <em>Off</em>) or meter a hot user in <code>senergy</code> to watch <code>sevolve</code> detect and self-heal it automatically.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="sevolve-proposals">
                  {state.proposals.map((prop) => {
                    const Icon = PILLAR_ICONS[prop.pillar];
                    return (
                      <article key={prop.id} className={`sevolve-proposal is-${prop.status}`}>
                        <div className="sevolve-proposal-top">
                          <span className="sevolve-chip"><Icon size={12} aria-hidden="true" /> {prop.pillar}</span>
                          <span className={`sevolve-chip is-risk-${prop.riskTier}`}>{prop.riskTier} risk</span>
                          <span className={`sevolve-chip is-status-${prop.status}`}>{prop.status.replace("_", " ")}</span>
                          <span className="sevolve-chip is-gate">
                            {prop.shadowEval.passed ? "✓" : "⚠"} Shadow Gate {prop.shadowEval.goldenScorePct}%
                          </span>
                        </div>
                        <h3>{prop.title}</h3>
                        <p className="sevolve-hypothesis">{prop.hypothesis}</p>
                        <p className="sevolve-evidence"><strong>Signal:</strong> {prop.evidence}</p>
                        <div className="sevolve-impact">
                          {prop.estimatedImpact.tokenSavingsPct ? <span>-{prop.estimatedImpact.tokenSavingsPct}% tokens</span> : null}
                          {prop.estimatedImpact.latencySavingsMs ? <span>-{prop.estimatedImpact.latencySavingsMs}ms latency</span> : null}
                          {prop.estimatedImpact.safetyGain ? <span>{prop.estimatedImpact.safetyGain}</span> : null}
                        </div>
                        <div className="sevolve-proposal-actions">
                          {prop.status === "proposed" && (
                            <>
                              <button type="button" className="sevolve-primary-btn" disabled={busy} onClick={() => void decide(prop.id, "apply")}>
                                <CheckCircle2 size={13} aria-hidden="true" /> Approve &amp; Apply
                              </button>
                              <button type="button" className="secondary-button" disabled={busy} onClick={() => void decide(prop.id, "reject")}>
                                <XCircle size={13} aria-hidden="true" /> Reject
                              </button>
                            </>
                          )}
                          {(prop.status === "applied" || prop.status === "auto_applied") && (
                            <button type="button" className="secondary-button" disabled={busy} onClick={() => void decide(prop.id, "rollback")}>
                              <RotateCcw size={13} aria-hidden="true" /> Rollback (Self-Heal)
                            </button>
                          )}
                          {prop.appliedBy && <span className="sevolve-muted">by {prop.appliedBy}</span>}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="sevolve-card">
              <div className="sevolve-card-head">
                <h2><Activity size={16} aria-hidden="true" /> Evolution Cycle Log</h2>
                <span className="sevolve-muted">{state.cycles.length} cycle(s)</span>
              </div>
              {state.cycles.length === 0 ? (
                <p className="sevolve-muted">No cycles executed yet. Click <strong>Run Evolution Cycle</strong> above.</p>
              ) : (
                <ol className="sevolve-cycles">
                  {state.cycles.slice(0, 15).map((c) => (
                    <li key={c.id} className="sevolve-cycle-row">
                      <div className="sevolve-cycle-head">
                        <strong>{new Date(c.ranAt).toLocaleTimeString()}</strong>
                        <span className="sevolve-chip">{c.trigger}</span>
                        <span className="sevolve-score-pill">Health {c.healthScore}</span>
                      </div>
                      <small>
                        {c.signalsInspected} signals · {c.proposalsGenerated} new · {c.autoApplied} auto-applied · {c.pendingApproval} pending
                      </small>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </>
      )}
        </>
      )}
    </main>
  );
}
