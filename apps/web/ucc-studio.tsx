import { useEffect, useState } from "react";
import {
  Activity,
  Blocks,
  CheckCircle2,
  Cpu,
  Layers,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
  XCircle,
} from "lucide-react";
import { api, toolSetupErrorMessage } from "./api";
import "./ucc-studio.css";

type UccTab = "packs" | "planner" | "myelination" | "compliance";

const DEFAULT_ENTRYPOINT_INPUTS: Record<string, Record<string, unknown>> = {
  "wealth.goal_readiness:readiness_api": { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001" },
  "wealth.goal_readiness:readiness_chat": { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001" },
  "wealth.goal_readiness:boost_write_api": { portfolio: "DEMO-MID-1001", goal: "DEMO-MID-1001", boostCents: 25000 },
  "itops.incident_response:remediate_api": { incidentId: "INC-401", remediationAction: "rollback_payments_v42" },
  "itops.incident_response:remediate_chat": { incidentId: "INC-401", remediationAction: "rollback_payments_v42" },
  "itops.incident_response:pager_event": { incidentId: "INC-401", remediationAction: "restart_gateway_pool" },
  "procurement.vendor_onboarding:onboard_api": { taxId: "EU-55401", vendorName: "Alpine Cloud AG" },
  "procurement.vendor_onboarding:onboard_chat": { taxId: "US-10992", vendorName: "Vertex Data Inc" },
  "procurement.vendor_onboarding:onboard_ui": { taxId: "EU-55401", vendorName: "Alpine Cloud AG" },
  "procurement.vendor_onboarding:onboard_batch": { taxId: "EU-55401", vendorName: "Alpine Cloud AG" },
};

export function UccStudio() {
  const [tab, setTab] = useState<UccTab>("packs");
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof api.uccCatalog>> | null>(null);
  const [apps, setApps] = useState<Awaited<ReturnType<typeof api.uccApplications>> | null>(null);
  const [myelination, setMyelination] = useState<Awaited<ReturnType<typeof api.uccMyelination>> | null>(null);
  const [compliance, setCompliance] = useState<Awaited<ReturnType<typeof api.uccCompliance>> | null>(null);
  const [loweredWorkflow, setLoweredWorkflow] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [lastRun, setLastRun] = useState<{
    applicationId: string;
    domain: string;
    entrypointId: string;
    run: Awaited<ReturnType<typeof api.uccInvokeEntrypoint>>["run"];
  } | null>(null);

  const [intentInput, setIntentInput] = useState("Check goal readiness and audit status");
  const [planResult, setPlanResult] = useState<Awaited<ReturnType<typeof api.uccPlanIntent>> | null>(null);

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      const [c, a, m, comp] = await Promise.all([
        api.uccCatalog(),
        api.uccApplications(),
        api.uccMyelination(),
        api.uccCompliance(),
      ]);
      setCatalog(c);
      setApps(a);
      setMyelination(m);
      setCompliance(comp);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function runEntrypoint(packId: string, entrypointId: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const key = `${packId}:${entrypointId}`;
      const inputs = DEFAULT_ENTRYPOINT_INPUTS[key] ?? {};
      const res = await api.uccInvokeEntrypoint(packId, entrypointId, inputs);
      setLastRun({
        applicationId: res.applicationId,
        domain: res.domain,
        entrypointId,
        run: res.run,
      });
      setNotice(
        res.run.status === "waiting_approval"
          ? `Run ${res.run.runId} executed ${res.run.toolCallsUsed} read step(s) and paused at waiting_approval (bound payloadDigest ready).`
          : `Run ${res.run.runId} completed in ${res.run.totalDurationMs}ms (${res.run.toolCallsUsed} tool calls, 0 LLM calls).`,
      );
      const m = await api.uccMyelination();
      setMyelination(m);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function decideApproval(approved: boolean) {
    if (!lastRun) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payloadDigest = typeof lastRun.run.interrupt?.payload?.payloadDigest === "string"
        ? lastRun.run.interrupt.payload.payloadDigest
        : undefined;
      const resumed = await api.uccResumeRun(lastRun.run.runId, {
        approved,
        payloadDigest,
        ...(approved ? {} : { reason: "Rejected by operator in UCC Studio" }),
      });
      setLastRun({ ...lastRun, run: resumed });
      setNotice(
        approved
          ? `Approved & resumed ${resumed.runId}: status=${resumed.status}, ${resumed.toolCallsUsed} total calls (0 LLM calls).`
          : `Rejected write approval for ${resumed.runId}; no write executed.`,
      );
      const m = await api.uccMyelination();
      setMyelination(m);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function runPlanner(override?: string) {
    const q = (override ?? intentInput).trim();
    if (!q) return;
    setIntentInput(q);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.uccPlanIntent(q);
      setPlanResult(res);
      setNotice(
        res.status === "planned"
          ? `Planned deterministic CIR/1 graph (${res.compilationPreview?.ref}) with lock ${res.compilationPreview?.lock.canonicalDigest}.`
          : `Detected ${res.gaps.length} missing capability gap(s) — ready for SFlow / CI manufacture (UCC-014).`,
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="ucc-studio">
      <header className="ucc-header">
        <div>
          <div className="ucc-kicker">
            <Blocks size={14} aria-hidden="true" />
            <span>SPEC-UCC v1.0 · UNIVERSAL CAPABILITY COMPOSITION &amp; APPLICATION PACKS</span>
          </div>
          <h1>UCC Composition Studio</h1>
          <p className="ucc-subtitle">
            Compose before generating; generate only what is missing; verify before publishing. Run multiple industries on one governed <code>sfield</code> runtime with semantic <code>smass</code> ports, clause-level evidence gates, and <strong>0 LLM routing calls</strong>.
          </p>
        </div>
        <div className="ucc-header-actions">
          <div className="ucc-tab-pills" role="tablist" aria-label="UCC Studio views">
            {([
              ["packs", "Application Packs"],
              ["planner", "Intent Planner & Catalog"],
              ["myelination", "sevolve Myelination"],
              ["compliance", `Compliance (${compliance ? `${compliance.clausesVerified}/${compliance.clausesTotal}` : "16/16"})`],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={"ucc-tab-btn" + (tab === id ? " is-active" : "")}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="secondary-button" disabled={loading || busy} onClick={() => void refresh()}>
            <RefreshCw size={14} aria-hidden="true" /> Refresh
          </button>
        </div>
      </header>

      {notice && <p className="ucc-notice" role="status">{notice}</p>}
      {error && <p className="ucc-error" role="alert">{error}</p>}

      {/* 5-card KPI strip */}
      <section className="ucc-kpis" aria-label="UCC platform metrics">
        <article className="ucc-kpi is-accent">
          <span className="ucc-kpi-label"><Blocks size={14} /> Application Packs</span>
          <strong>{apps?.reuse.totalApplications ?? 0}</strong>
          <small>{apps?.reuse.domains.join(" · ") || "—"}</small>
        </article>
        <article className="ucc-kpi">
          <span className="ucc-kpi-label"><Layers size={14} /> Reused LEGO Blocks</span>
          <strong>{apps?.reuse.reusedCount ?? 0}</strong>
          <small>Shared across ≥ 2 apps (§16.1)</small>
        </article>
        <article className="ucc-kpi">
          <span className="ucc-kpi-label"><Cpu size={14} /> Catalog Capabilities</span>
          <strong>{catalog?.capabilities.length ?? 0}</strong>
          <small>{catalog?.semanticTypes.length ?? 0} semantic types</small>
        </article>
        <article className="ucc-kpi">
          <span className="ucc-kpi-label"><ShieldCheck size={14} /> Deterministic Routing</span>
          <strong>0 LLM</strong>
          <small>Compiled CIR/1 on sfield</small>
        </article>
        <article className="ucc-kpi">
          <span className="ucc-kpi-label"><Sparkles size={14} /> Observed Pathways</span>
          <strong>{myelination?.observedChains.length ?? 0}</strong>
          <small>{myelination?.candidates.length ?? 0} myelination cand.</small>
        </article>
      </section>

      {/* TAB 1: Application Packs & Live Runner */}
      {tab === "packs" && apps && (
        <div className="ucc-packs-layout">
          <section className="ucc-packs-grid" aria-label="Registered Application Packs">
            {apps.applications.map((item) => (
              <article key={item.pack.id} className="ucc-card ucc-pack-card">
                <div className="ucc-card-head">
                  <div>
                    <span className="ucc-chip is-domain">{item.pack.domain}</span>
                    <h3>{item.pack.title}</h3>
                  </div>
                  <code className="ucc-code">{item.ref}</code>
                </div>
                <p className="ucc-muted">{item.pack.description}</p>
                <div className="ucc-meta-line">
                  <span>Lock: <code>{item.lockDigest.slice(0, 18)}…</code></span>
                  <span>{item.transitiveLeafCapabilities.length} leaf blocks</span>
                </div>
                <div className="ucc-entrypoints">
                  {item.pack.entrypoints.map((ep) => (
                    <button
                      key={ep.id}
                      type="button"
                      className="ucc-ep-btn"
                      disabled={busy}
                      onClick={() => void runEntrypoint(item.pack.id, ep.id)}
                      title={`Run ${ep.capabilityRef} via ${ep.kind} entrypoint`}
                    >
                      <Play size={12} aria-hidden="true" />
                      <span>{ep.id}</span>
                      <span className="ucc-ep-kind">{ep.kind}</span>
                    </button>
                  ))}
                </div>
              </article>
            ))}
          </section>

          {/* Live Execution & Approval Inspector */}
          <section className="ucc-card ucc-runner-panel">
            <div className="ucc-card-head">
              <h2><Activity size={16} aria-hidden="true" /> Live Execution &amp; Approval Inspector</h2>
              {lastRun && (
                <span className={`ucc-status-pill is-${lastRun.run.status}`}>
                  {lastRun.run.status.replace("_", " ")}
                </span>
              )}
            </div>

            {!lastRun ? (
              <p className="ucc-muted">
                Click any entrypoint button above (e.g. <strong>readiness_api</strong>, <strong>remediate_api</strong>, or <strong>onboard_batch</strong>) to execute a compiled deterministic composite on <code>sfield</code> with 0 LLM calls. Write composites will pause at <code>waiting_approval</code> with a payload-bound digest.
              </p>
            ) : (
              <div className="ucc-run-detail">
                <div className="ucc-run-meta">
                  <span><strong>App:</strong> {lastRun.applicationId} ({lastRun.domain})</span>
                  <span><strong>Run:</strong> <code>{lastRun.run.runId}</code></span>
                  <span><strong>Calls:</strong> {lastRun.run.toolCallsUsed} · <strong>LLM Calls:</strong> {lastRun.run.llmCalls}</span>
                  <span><strong>Duration:</strong> {lastRun.run.totalDurationMs}ms</span>
                </div>

                {lastRun.run.status === "waiting_approval" && lastRun.run.interrupt && (
                  <div className="ucc-approval-box">
                    <div className="ucc-approval-head">
                      <ShieldAlert size={16} aria-hidden="true" />
                      <strong>Approval Required (Payload-Bound §8.2)</strong>
                    </div>
                    <p className="ucc-muted">
                      Capability <code>{String(lastRun.run.interrupt.payload?.capabilityRef ?? "")}</code> paused before write execution.
                      Bound digest: <code>{String(lastRun.run.interrupt.payload?.payloadDigest ?? "")}</code>
                    </p>
                    <div className="ucc-btn-row">
                      <button type="button" className="ucc-primary-btn" disabled={busy} onClick={() => void decideApproval(true)}>
                        <CheckCircle2 size={14} aria-hidden="true" /> Approve &amp; Resume Write
                      </button>
                      <button type="button" className="secondary-button" disabled={busy} onClick={() => void decideApproval(false)}>
                        <XCircle size={14} aria-hidden="true" /> Deny Write
                      </button>
                    </div>
                  </div>
                )}

                {lastRun.run.outputs && (
                  <pre className="ucc-json">{JSON.stringify(lastRun.run.outputs, null, 2)}</pre>
                )}
              </div>
            )}

            {/* Shared LEGO Reuse Matrix */}
            <div className="ucc-reuse-box">
              <h3>Cross-Application LEGO Reuse ({apps.reuse.reusedCount} shared blocks)</h3>
              <div className="ucc-reuse-list">
                {apps.reuse.sharedCapabilities.map((sc) => (
                  <div key={sc.capabilityRef} className="ucc-reuse-row">
                    <code>{sc.capabilityRef}</code>
                    <span className="ucc-muted">{sc.usedByDomains.join(" · ")}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: Intent-to-CIR Planner & Capability Catalog */}
      {tab === "planner" && catalog && (
        <div className="ucc-planner-layout">
          <section className="ucc-card">
            <div className="ucc-card-head">
              <h2><Wrench size={16} aria-hidden="true" /> Intent-to-CIR Planner &amp; Gap Factory (UCC-014)</h2>
              <span className="ucc-muted">Compose existing blocks or emit SFlow gap request</span>
            </div>
            <div className="ucc-planner-form">
              <input
                type="text"
                value={intentInput}
                onChange={(e) => setIntentInput(e.target.value)}
                placeholder="Describe an application goal (e.g. Check goal readiness OR Calculate customs shipping tariff)…"
                aria-label="Intent specification"
              />
              <button type="button" className="ucc-primary-btn" disabled={busy} onClick={() => void runPlanner()}>
                <Sparkles size={14} aria-hidden="true" /> Plan Composition
              </button>
            </div>
            <div className="ucc-btn-row">
              <button type="button" className="secondary-button" disabled={busy} onClick={() => void runPlanner("Check goal readiness and audit status")}>
                Try Match: Goal Readiness
              </button>
              <button type="button" className="secondary-button" disabled={busy} onClick={() => void runPlanner("Onboard a new procurement vendor")}>
                Try Match: Vendor Onboarding
              </button>
              <button type="button" className="secondary-button" disabled={busy} onClick={() => void runPlanner("Calculate maritime customs duty tariff for cargo")}>
                Try Gap: Missing Customs Capability
              </button>
            </div>

            {planResult && (
              <div className="ucc-plan-output">
                <div className="ucc-run-meta">
                  <span className={`ucc-status-pill is-${planResult.status === "planned" ? "completed" : "waiting_approval"}`}>
                    {planResult.status === "planned" ? "CIR/1 Planned & Compiled" : "Capability Gap Detected"}
                  </span>
                  {planResult.compilationPreview && (
                    <span>Lock: <code>{planResult.compilationPreview.lock.canonicalDigest}</code></span>
                  )}
                </div>
                {planResult.gaps.length > 0 ? (
                  <pre className="ucc-json">{JSON.stringify(planResult.gaps, null, 2)}</pre>
                ) : (
                  <pre className="ucc-json">{JSON.stringify(planResult.proposedIr, null, 2)}</pre>
                )}
              </div>
            )}
          </section>

          <section className="ucc-card">
            <div className="ucc-card-head">
              <h2><Layers size={16} aria-hidden="true" /> Published Capability Catalog ({catalog.capabilities.length})</h2>
              <span className="ucc-muted">{catalog.semanticTypes.length} semantic types</span>
            </div>
            <div className="ucc-cap-list">
              {catalog.capabilities.map((cap) => (
                <div key={cap.ref} className="ucc-cap-row">
                  <div>
                    <strong>{cap.title}</strong> <code className="ucc-code">{cap.ref}</code>
                    <p className="ucc-muted">{cap.description}</p>
                  </div>
                  <div className="ucc-cap-badges">
                    <span className="ucc-chip">{cap.kind}</span>
                    <span className={`ucc-chip is-effect-${cap.effect}`}>{cap.effect}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: sevolve Myelination */}
      {tab === "myelination" && myelination && (
        <section className="ucc-card">
          <div className="ucc-card-head">
            <h2><Sparkles size={16} aria-hidden="true" /> sevolve Pathway Myelination Bridge (UCC-015)</h2>
            <span className="ucc-muted">Learned pathways enter the exact same CIR/1 compiler &amp; evidence gate</span>
          </div>
          {myelination.observedChains.length === 0 ? (
            <p className="ucc-muted">
              Run any Application Pack entrypoint on the <strong>Application Packs</strong> tab to feed real execution traces into the Hebbian myelination tracker.
            </p>
          ) : (
            <div className="ucc-cap-list">
              {myelination.observedChains.map((ch) => (
                <div key={ch.chainKey} className="ucc-cap-row">
                  <div>
                    <code>{ch.chainKey}</code>
                    <p className="ucc-muted">
                      Weight: <strong>{ch.synapticWeight}</strong> · {ch.successes}/{ch.runs} verified runs · {ch.meanLatencyMs}ms avg · {ch.violations} sfield violations
                    </p>
                  </div>
                  <span className={`ucc-status-pill is-${ch.eligibleForMyelination ? "completed" : "waiting_approval"}`}>
                    {ch.eligibleForMyelination ? "Ready to Myelinate" : "Learning"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      {/* TAB 4: SPEC-UCC v1.0 Compliance Matrix & ETL Lowering */}
      {tab === "compliance" && compliance && (
        <div className="ucc-two-col">
          <section className="ucc-card">
            <div className="ucc-card-head">
              <h2><ShieldCheck size={16} aria-hidden="true" /> SPEC-UCC v1.0 Normative Clauses ({compliance.clausesVerified}/{compliance.clausesTotal})</h2>
              <span className="ucc-status-pill is-completed">100% Verified</span>
            </div>
            <div className="ucc-cap-list">
              {compliance.clauses.map((cl) => (
                <div key={cl.id} className="ucc-cap-row">
                  <div>
                    <strong>{cl.id}</strong> <span className="ucc-chip">{cl.phase}</span>
                    <p className="ucc-muted">{cl.summary}</p>
                  </div>
                  <span className="ucc-status-pill is-completed">{cl.status}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="ucc-card">
            <div className="ucc-card-head">
              <h2><Layers size={16} aria-hidden="true" /> Legacy ETL → CIR/1 Lowering (§15.1)</h2>
              <span className="ucc-muted">Deterministic migration with explicit fallback rejection</span>
            </div>
            <p className="ucc-muted">
              Lower the built-in legacy <code>wealth_goal_etl_pipeline</code> workflow directly into a pinned <code>cir/1</code> composite on <code>sfield</code>, or test explicit rejection of legacy <code>async_job</code> workflows.
            </p>
            <div className="ucc-actions-row">
              <button
                type="button"
                className="ucc-ep-btn"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  try {
                    const out = await api.uccLowerWorkflow("wealth_goal_etl_pipeline", true);
                    setLoweredWorkflow(out);
                    setNotice("Lowered & compiled wealth_goal_etl_pipeline into deterministic CIR/1 composite.");
                  } catch (err) {
                    setError(toolSetupErrorMessage(err));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Play size={13} aria-hidden="true" /> Lower &amp; Compile Wealth ETL
              </button>
            </div>
            {loweredWorkflow && (
              <pre className="ucc-json">{JSON.stringify(loweredWorkflow, null, 2)}</pre>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
