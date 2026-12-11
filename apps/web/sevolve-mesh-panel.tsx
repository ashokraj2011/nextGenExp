import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Network,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import type { NeuralNodeManifest, SynapseEdge } from "../../packages/sevolve";
import { api, toolSetupErrorMessage } from "./api";

type MeshView = Awaited<ReturnType<typeof api.sevolveMesh>>;

function computeNodePositions(nodes: NeuralNodeManifest[], edges: SynapseEdge[]) {
  const depth = new Map<string, number>();
  for (const n of nodes) depth.set(n.nodeId, 0);
  // Relax longest DAG depth up to 6 passes
  for (let pass = 0; pass < 6; pass++) {
    for (const e of edges) {
      const sd = depth.get(e.sourceNodeId) ?? 0;
      const td = depth.get(e.targetNodeId) ?? 0;
      if (sd + 1 > td && sd + 1 <= 5) {
        depth.set(e.targetNodeId, sd + 1);
      }
    }
  }
  const columns = new Map<number, NeuralNodeManifest[]>();
  for (const n of nodes) {
    const col = n.kind === "myelinated_macro" ? 2 : (depth.get(n.nodeId) ?? 0);
    const list = columns.get(col) ?? [];
    list.push(n);
    columns.set(col, list);
  }
  const sortedCols = [...columns.keys()].sort((a, b) => a - b);
  const pos = new Map<string, { x: number; y: number }>();
  const colSpacing = 235;

  sortedCols.forEach((col, ci) => {
    const colNodes = columns.get(col)!;
    colNodes.sort((a, b) => (a.kind === "myelinated_macro" ? -1 : b.kind === "myelinated_macro" ? 1 : a.nodeId.localeCompare(b.nodeId)));
    const x = 105 + ci * colSpacing;
    const totalH = Math.max(1, colNodes.length - 1) * 116;
    const startY = Math.max(66, 175 - totalH / 2);
    colNodes.forEach((n, ri) => {
      pos.set(n.nodeId, { x, y: startY + ri * 116 });
    });
  });

  const width = Math.max(1060, 140 + sortedCols.length * colSpacing);
  const maxRows = Math.max(2, ...[...columns.values()].map((l) => l.length));
  const height = Math.max(330, 100 + maxRows * 116);
  return { pos, width, height };
}

export function SevolveMeshPanel() {
  const [mesh, setMesh] = useState<MeshView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [lastProp, setLastProp] = useState<Awaited<ReturnType<typeof api.sevolveMeshInjectSignal>>["lastPropagation"] | null>(null);

  // Register independent app form
  const [newNodeId, setNewNodeId] = useState("node.tax.optimizer");
  const [newLabel, setNewLabel] = useState("Tax Optimizer");
  const [newReceives, setNewReceives] = useState("sig://funding.transfer.completed@v1");
  const [newGives, setNewGives] = useState("sig://tax.lot.optimized@v1");

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      const v = await api.sevolveMesh();
      setMesh(v);
      if (v.snapshot.recentPropagations.length > 0 && !lastProp) {
        setLastProp(v.snapshot.recentPropagations[0]!);
      }
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function fireSignal(
    label: string,
    payload: Parameters<typeof api.sevolveMeshInjectSignal>[0],
  ) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.sevolveMeshInjectSignal(payload);
      setMesh(res.view);
      setLastProp(res.lastPropagation);
      const propInfo = res.newPathways.length > 0
        ? ` Emergent macro-capability detected: ${res.newPathways.map((p) => p.label).join(", ")}!`
        : "";
      setNotice(
        `${label}: ${res.runsExecuted} run(s) · ${res.lastPropagation.firedNodeIds.length} nodes fired · ${res.lastPropagation.blockedHops.length} blocked.${propInfo}`,
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function registerIndependentApp() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.sevolveMeshRegisterNode({
        nodeId: newNodeId.trim(),
        version: "1.0.0",
        label: newLabel.trim(),
        kind: "app",
        effect: "read",
        receives: [
          {
            signalUri: newReceives.trim(),
            requiredFields: ["mid"],
            description: `Receptor for ${newReceives.trim()}`,
          },
        ],
        gives: [
          {
            signalUri: newGives.trim(),
            requiredFields: ["mid", "status"],
            description: `Emitter for ${newGives.trim()}`,
          },
        ],
        requiredPermissions: [],
        requiresEligibilityGrant: false,
        estimatedCost: { avgLatencyMs: 90, avgTokens: 110, avgUsd: 0.0003 },
        endpointOrToolRef: `${newNodeId.trim().replace(/^node\./, "")}@1.0.0`,
        status: "active",
      });
      setMesh(res.view);
      setNotice(
        `Registered independent app "${res.node.label}" — smass auto-wired ${res.seededEdges.length} nascent synapse(s) with zero manual glue code.`,
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function decidePathway(pathwayId: string, action: "approve" | "reject" | "demyelinate") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.sevolveMeshDecidePathway(pathwayId, action);
      setMesh(res.view);
      setNotice(
        action === "approve"
          ? `Myelinated "${pathwayId}" — emergent macro-capability is now live as a reusable neuron in the mesh.`
          : action === "demyelinate"
            ? `Atomically demyelinated "${pathwayId}" — traffic returned to live node-by-node discovery.`
            : `Rejected myelination proposal "${pathwayId}".`,
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function triggerDrift(nodeId: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.sevolveMeshTriggerDrift(nodeId, ["gapUsd", "targetMonth"]);
      setMesh(res.view);
      setNotice(
        `smass schema drift reported on "${nodeId}" — quarantined ${res.quarantinedEdgeIds.length} edge(s) and auto-demyelinated ${res.demyelinatedPathwayIds.length} active macro(s).`,
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function resetMesh() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const view = await api.sevolveMeshReset();
      setMesh(view);
      setLastProp(null);
      setNotice("Neural Capability Mesh reset to clean Day-1 independent apps.");
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const graphLayout = useMemo(() => {
    if (!mesh) return null;
    return computeNodePositions(mesh.snapshot.nodes, mesh.snapshot.edges);
  }, [mesh]);

  return (
    <div className="mesh-panel">
      {notice && <p className="sevolve-notice" role="status">{notice}</p>}
      {error && <p className="sevolve-error" role="alert">{error}</p>}

      {mesh && (
        <>
          {/* 5 KPI Summary Strip */}
          <section className="sevolve-pillars" aria-label="Neural Capability Mesh KPIs">
            <article className="sevolve-pillar-card is-overall">
              <div className="sevolve-pillar-head">
                <span className="sevolve-pillar-name"><Network size={15} aria-hidden="true" /> App Neurons</span>
                <span className="sevolve-score-pill">{mesh.summary.activeNodes}/{mesh.summary.totalNodes}</span>
              </div>
              <p className="sevolve-pillar-role">Independent (receives / gives)</p>
              <p className="sevolve-pillar-signal">{mesh.summary.macroNodes} active myelinated macro(s)</p>
            </article>

            <article className="sevolve-pillar-card">
              <div className="sevolve-pillar-head">
                <span className="sevolve-pillar-name"><GitBranch size={15} aria-hidden="true" /> Synapses</span>
                <span className="sevolve-score-pill">{mesh.summary.totalEdges}</span>
              </div>
              <p className="sevolve-pillar-role">Hebbian Plasticity Ledger</p>
              <p className="sevolve-pillar-signal">
                {mesh.summary.nascentEdges} nascent · {mesh.summary.activeEdges} active · {mesh.summary.strongEdges} strong
              </p>
            </article>

            <article className="sevolve-pillar-card">
              <div className="sevolve-pillar-head">
                <span className="sevolve-pillar-name"><Sparkles size={15} aria-hidden="true" /> Myelinated</span>
                <span className="sevolve-score-pill">{mesh.summary.activePathways}</span>
              </div>
              <p className="sevolve-pillar-role">Emergent Macro-Capabilities</p>
              <p className="sevolve-pillar-signal">
                {mesh.summary.proposedPathways} queued HITL · {mesh.summary.demyelinatedPathways} rolled back
              </p>
            </article>

            <article className="sevolve-pillar-card">
              <div className="sevolve-pillar-head">
                <span className="sevolve-pillar-name"><ShieldCheck size={15} aria-hidden="true" /> Immune Pruned</span>
                <span className="sevolve-score-pill">{mesh.summary.prunedEdges + mesh.summary.quarantinedEdges}</span>
              </div>
              <p className="sevolve-pillar-role">sfield &amp; smass Guardrails</p>
              <p className="sevolve-pillar-signal">
                {mesh.summary.prunedEdges} pruned · {mesh.summary.quarantinedEdges} drift-quarantined
              </p>
            </article>

            <article className="sevolve-pillar-card">
              <div className="sevolve-pillar-head">
                <span className="sevolve-pillar-name"><Zap size={15} aria-hidden="true" /> ATP Economy</span>
                <span className="sevolve-score-pill">senergy</span>
              </div>
              <p className="sevolve-pillar-role">Metabolic Efficiency</p>
              <p className="sevolve-pillar-signal">
                {lastProp ? `${lastProp.remainingBudget.remainingTokens} tok left · 0 loops` : "Bounded maxHops=6"}
              </p>
            </article>
          </section>

          {/* Interactive Signal Simulator Bar */}
          <section className="sevolve-card">
            <div className="sevolve-card-head">
              <h2><Play size={15} aria-hidden="true" /> Signal Propagation &amp; Neuroplasticity Simulator</h2>
              <button type="button" className="secondary-button" disabled={busy || loading} onClick={() => void resetMesh()}>
                <RotateCcw size={13} aria-hidden="true" /> Reset Day-1 Mesh
              </button>
            </div>
            <div className="mesh-sim-bar">
              <button
                type="button"
                className="sevolve-primary-btn"
                disabled={busy}
                onClick={() => void fireSignal("Verified Goal-Funding Run", { outcome: "completed", repeatCount: 1, includeValidGrant: true })}
              >
                <Play size={13} aria-hidden="true" /> Fire Verified Signal (+LTP)
              </button>
              <button
                type="button"
                className="sevolve-primary-btn"
                disabled={busy}
                onClick={() => void fireSignal("Day 1 → Day 14 Burst", { outcome: "completed", repeatCount: 14, includeValidGrant: true, shadowGoldenScorePct: 98 })}
              >
                <Sparkles size={13} aria-hidden="true" /> Simulate Day 1 → 14 (×14 &amp; Myelinate)
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => void fireSignal("Dismiss Speculative Promo", {
                  directFeedbackEdge: {
                    sourceNodeId: "node.brokerage.holdings",
                    targetNodeId: "node.promo.banner",
                    signalUri: "sig://wealth.cash.excess@v1",
                  },
                  outcome: "dismissed",
                  repeatCount: 8,
                })}
              >
                <AlertTriangle size={13} aria-hidden="true" /> Dismiss Promo Banner (Prune)
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => void fireSignal("Expired sfield TTL Grant", {
                  outcome: "completed",
                  repeatCount: 1,
                  includeValidGrant: true,
                  grantExpired: true,
                })}
              >
                <ShieldAlert size={13} aria-hidden="true" /> Test Expired Grant (sfield Block)
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => void triggerDrift("node.wealth.goal_planner")}
              >
                <RefreshCw size={13} aria-hidden="true" /> Trigger smass Drift (Auto-Demyelinate)
              </button>
            </div>
          </section>

          {/* Interactive SVG Synaptic Graph */}
          {graphLayout && (
            <section className="sevolve-card">
              <div className="sevolve-card-head">
                <h2><Network size={16} aria-hidden="true" /> Live Synaptic Graph (Independent Apps → Emergent Macro-Capabilities)</h2>
                <div className="mesh-legend">
                  <span className="mesh-legend-item is-nascent">Nascent</span>
                  <span className="mesh-legend-item is-active">Active</span>
                  <span className="mesh-legend-item is-strong">Strong (≥0.80)</span>
                  <span className="mesh-legend-item is-myelinated">Myelinated</span>
                  <span className="mesh-legend-item is-pruned">Pruned / Drift</span>
                </div>
              </div>
              <div className="mesh-svg-wrap">
                <svg
                  className="mesh-svg"
                  viewBox={`0 0 ${graphLayout.width} ${graphLayout.height}`}
                  role="img"
                  aria-label="sevolve Neural Capability Mesh synaptic graph"
                >
                  <defs>
                    <marker id="mesh-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="currentColor" />
                    </marker>
                  </defs>
                  {mesh.snapshot.edges.map((edge) => {
                    const from = graphLayout.pos.get(edge.sourceNodeId);
                    const to = graphLayout.pos.get(edge.targetNodeId);
                    if (!from || !to) return null;
                    const x1 = from.x + 76;
                    const y1 = from.y;
                    const x2 = to.x - 76;
                    const y2 = to.y;
                    const mx = (x1 + x2) / 2;
                    const my = (y1 + y2) / 2 - (Math.abs(y1 - y2) < 10 ? 22 : 0);
                    const pathD = `M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`;
                    return (
                      <g key={edge.edgeId} className={`mesh-edge is-${edge.state}`}>
                        <title>{`${edge.sourceNodeId} → ${edge.targetNodeId} (${edge.signalUri}): w=${edge.weight.toFixed(2)} [${edge.state}]`}</title>
                        {edge.state === "myelinated" && (
                          <path d={pathD} className="mesh-edge-halo" fill="none" />
                        )}
                        <path d={pathD} className="mesh-edge-line" fill="none" markerEnd="url(#mesh-arrow)" />
                      </g>
                    );
                  })}
                  {mesh.snapshot.nodes.map((node) => {
                    const p = graphLayout.pos.get(node.nodeId);
                    if (!p) return null;
                    return (
                      <g key={node.nodeId} transform={`translate(${p.x - 76}, ${p.y - 32})`} className={`mesh-node is-${node.kind} is-status-${node.status}`}>
                        <rect width="152" height="64" rx="12" className="mesh-node-box" />
                        <text x="76" y="23" textAnchor="middle" className="mesh-node-title">
                          {node.label.length > 20 ? node.label.slice(0, 19) + "…" : node.label}
                        </text>
                        <text x="76" y="40" textAnchor="middle" className="mesh-node-meta">
                          {node.effect.toUpperCase()} · {node.requiresEligibilityGrant ? "TTL Grant" : node.kind.replace("_", " ")}
                        </text>
                        <text x="76" y="54" textAnchor="middle" className="mesh-node-sig">
                          {node.status !== "active" ? node.status.toUpperCase() : (node.gives[0]?.signalUri.replace("sig://", "") ?? "terminal")}
                        </text>
                      </g>
                    );
                  })}
                  {/* Edge weight pills rendered on top layer so labels never clip under node boxes */}
                  {mesh.snapshot.edges.map((edge) => {
                    const from = graphLayout.pos.get(edge.sourceNodeId);
                    const to = graphLayout.pos.get(edge.targetNodeId);
                    if (!from || !to) return null;
                    const x1 = from.x + 76;
                    const y1 = from.y;
                    const x2 = to.x - 76;
                    const y2 = to.y;
                    const mx = (x1 + x2) / 2;
                    const my = (y1 + y2) / 2 - (Math.abs(y1 - y2) < 10 ? 16 : 0);
                    return (
                      <g key={`lbl_${edge.edgeId}`} transform={`translate(${mx - 28}, ${my - 10})`} className={`mesh-edge-pill is-${edge.state}`}>
                        <rect width="56" height="19" rx="9" className="mesh-edge-pill-bg" />
                        <text x="28" y="13" textAnchor="middle" className="mesh-edge-label">
                          w={edge.weight.toFixed(2)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </section>
          )}

          {/* 2-Column Bottom: Myelination Queue | Register Independent App & Last Propagation */}
          <div className="sevolve-grid">
            <section className="sevolve-card">
              <div className="sevolve-card-head">
                <h2><Sparkles size={16} aria-hidden="true" /> Emergent Macro-Capabilities (Myelination Queue)</h2>
                <span className="sevolve-muted">{mesh.snapshot.pathways.length} pathway(s)</span>
              </div>
              {mesh.snapshot.pathways.length === 0 ? (
                <div className="sevolve-empty-box">
                  <Sparkles size={18} aria-hidden="true" />
                  <div>
                    <strong>No pathways myelinated yet.</strong>
                    <p>
                      Click <strong>Simulate Day 1 → 14 (×14 &amp; Myelinate)</strong> above to watch independent apps strengthen past <code>w ≥ 0.80</code>, pass the Shadow Golden Eval Gate, and compile into a deterministic <code>sfield.workflow.v1</code> macro-capability.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="sevolve-proposals">
                  {mesh.snapshot.pathways.map((pw) => (
                    <article key={pw.pathwayId} className={`sevolve-proposal is-${pw.status}`}>
                      <div className="sevolve-proposal-top">
                        <span className={`sevolve-chip is-risk-${pw.riskTier}`}>{pw.riskTier} risk</span>
                        <span className="sevolve-chip">{pw.status}</span>
                        <span className="sevolve-chip is-gate">✓ Shadow Eval {pw.metricsAtCompilation.shadowGoldenScorePct}%</span>
                        <span className="sevolve-chip">0 LLM routing calls</span>
                      </div>
                      <h3>{pw.label}</h3>
                      <p className="sevolve-hypothesis">
                        Chain: <code>{pw.nodeChain.join(" → ")}</code>
                      </p>
                      <div className="sevolve-impact">
                        <span>-{pw.metricsAtCompilation.estimatedTokenSavingsPct}% tokens</span>
                        <span>-{pw.metricsAtCompilation.estimatedLatencySavingsMs}ms latency</span>
                        <span>min w={pw.metricsAtCompilation.minEdgeWeight}</span>
                        <span>{pw.metricsAtCompilation.verifiedRuns} verified runs</span>
                      </div>
                      {pw.demyelinatedReason && (
                        <p className="sevolve-evidence"><strong>Demyelinated:</strong> {pw.demyelinatedReason}</p>
                      )}
                      <div className="sevolve-proposal-actions">
                        {pw.status === "proposed" && (
                          <>
                            <button type="button" className="sevolve-primary-btn" disabled={busy} onClick={() => void decidePathway(pw.pathwayId, "approve")}>
                              <CheckCircle2 size={13} aria-hidden="true" /> Approve &amp; Myelinate
                            </button>
                            <button type="button" className="secondary-button" disabled={busy} onClick={() => void decidePathway(pw.pathwayId, "reject")}>
                              Reject
                            </button>
                          </>
                        )}
                        {pw.status === "active" && (
                          <button type="button" className="secondary-button" disabled={busy} onClick={() => void decidePathway(pw.pathwayId, "demyelinate")}>
                            <RotateCcw size={13} aria-hidden="true" /> Demyelinate (Atomic Rollback)
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section className="sevolve-card">
              <div className="sevolve-card-head">
                <h2><Plus size={16} aria-hidden="true" /> Plug In an Independent App Neuron</h2>
                <span className="sevolve-muted">Zero glue code · smass auto-wiring</span>
              </div>
              <div className="mesh-form">
                <label>
                  <span>Node ID</span>
                  <input value={newNodeId} onChange={(e) => setNewNodeId(e.target.value)} />
                </label>
                <label>
                  <span>App Label</span>
                  <input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
                </label>
                <label>
                  <span>Receives Signal URI</span>
                  <input value={newReceives} onChange={(e) => setNewReceives(e.target.value)} />
                </label>
                <label>
                  <span>Gives Signal URI</span>
                  <input value={newGives} onChange={(e) => setNewGives(e.target.value)} />
                </label>
                <button type="button" className="sevolve-primary-btn" disabled={busy} onClick={() => void registerIndependentApp()}>
                  <Plus size={13} aria-hidden="true" /> Register App &amp; Auto-Wire Synapses
                </button>
              </div>

              {lastProp && (
                <div className="mesh-trace-box">
                  <h3>Last Propagation Trace ({lastProp.traceId})</h3>
                  <p className="sevolve-muted">
                    Fired: <strong>{lastProp.firedNodeIds.join(" → ")}</strong>
                  </p>
                  {lastProp.blockedHops.length > 0 && (
                    <ul className="mesh-blocked-list">
                      {lastProp.blockedHops.map((b) => (
                        <li key={b.edgeId + b.hop}>
                          <code>{b.status}</code>: {b.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
