import { useEffect, useState } from "react";
import { BookmarkCheck, CheckCircle2, Play, Plus, Trash2, XCircle } from "lucide-react";
import type {
  GoldenEvalCase,
  GoldenEvalKind,
  GoldenEvalView,
} from "../server/golden-eval-store";
import { api, toolSetupErrorMessage } from "./api";

export function GoldenEvalPanel() {
  const [view, setView] = useState<GoldenEvalView | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  // Create form state
  const [name, setName] = useState("");
  const [kind, setKind] = useState<GoldenEvalKind>("treatment_map");
  const [domainId, setDomainId] = useState<"wealth" | "it_ops" | "sales_revops">("wealth");
  const [agentHandle, setAgentHandle] = useState("wealth-coach");
  const [prompt, setPrompt] = useState("");
  const [mid, setMid] = useState("DEMO-MID-1001");
  const [contextId, setContextId] = useState("wealth-next-best-offers");
  const [subcontextId, setSubcontextId] = useState("cash_optimization");
  const [expectedContentIds, setExpectedContentIds] = useState("cash_yield_sweep_offer");
  const [mustIncludeTools, setMustIncludeTools] = useState("portfolio.snapshot.read@1.0.0");
  const [expectWriteBlocked, setExpectWriteBlocked] = useState(false);

  useEffect(() => {
    let alive = true;
    void api.goldenEvals().then((data) => {
      if (alive) setView(data);
    }).catch((err) => {
      if (alive) setError(toolSetupErrorMessage(err));
    });
    return () => { alive = false; };
  }, []);

  async function runSuite(caseId?: string) {
    setRunningId(caseId ?? "__all__");
    setError("");
    setNotice("");
    try {
      const res = await api.runGoldenEvals(caseId);
      setView(res.view);
      setNotice(
        `Golden regression run ${res.report.runId}: ${res.report.passedCases}/${res.report.totalCases} passed (${res.report.passRatePct}%) in ${res.report.durationMs}ms.`,
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setRunningId(null);
    }
  }

  async function createCase() {
    if (!name.trim()) return;
    setError("");
    setNotice("");
    try {
      const res = await api.saveGoldenEval({
        name: name.trim(),
        domainId,
        kind,
        ...(kind === "treatment_map"
          ? {
              mid: mid.trim() || "DEMO-MID-1001",
              contextId: contextId.trim() || "wealth-next-best-offers",
              ...(subcontextId.trim() ? { subcontextId: subcontextId.trim() } : {}),
              expectedContentIds: expectedContentIds.split(",").map((s) => s.trim()).filter(Boolean),
            }
          : {
              agentHandle: agentHandle.trim() || "wealth-coach",
              prompt: prompt.trim() || "Summarize verified status",
              mustIncludeTools: mustIncludeTools.split(",").map((s) => s.trim()).filter(Boolean),
              expectWriteBlocked,
              minFacts: expectWriteBlocked ? 0 : 1,
            }),
      });
      setView((prev) => ({
        cases: res.cases,
        runs: prev?.runs ?? [],
        latest: prev?.latest ?? null,
      }));
      setName("");
      setShowCreate(false);
      setNotice(`Added Golden Eval case "${res.evalCase.name}".`);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    }
  }

  async function deleteCase(tc: GoldenEvalCase) {
    setError("");
    try {
      const res = await api.deleteGoldenEval(tc.id);
      setView(res.view);
      setNotice(`Removed Golden Eval case "${tc.name}".`);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    }
  }

  const latestByCase = new Map((view?.latest?.results ?? []).map((r) => [r.caseId, r]));

  return (
    <section className="admin-card" style={{ marginTop: 16 }} aria-label="Golden Turn Evaluation and Regression Suite">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h2 style={{ display: "inline-flex", alignItems: "center", gap: 8, margin: 0 }}>
            <BookmarkCheck size={18} aria-hidden="true" />
            Golden Turn &amp; Treatment Map Regression Suite
          </h2>
          <p style={{ margin: "6px 0 0", color: "var(--muted)", fontSize: "0.86rem" }}>
            Pin any real turn from <strong>Chat calls → Turn Trace Replay</strong> or define Treatment Map / Agent assertions here.
            Re-run anytime after editing rules, <code>smass</code> models, or swapping models in Gateway.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="secondary-button" onClick={() => setShowCreate((v) => !v)}>
            <Plus size={14} aria-hidden="true" /> {showCreate ? "Cancel" : "New Golden Case"}
          </button>
          <button
            type="button"
            className="eval-run-btn"
            disabled={runningId !== null || !view?.cases.length}
            onClick={() => void runSuite()}
          >
            <Play size={14} aria-hidden="true" />
            {runningId === "__all__" ? "Replaying Suite…" : `Run All Golden Evals (${view?.cases.length ?? 0})`}
          </button>
        </div>
      </div>

      {notice && <p role="status" style={{ marginTop: 12, color: "var(--teal-dark)", fontWeight: 600 }}>{notice}</p>}
      {error && <p className="request-notice" role="alert" style={{ marginTop: 12 }}>{error}</p>}

      {showCreate && (
        <div style={{ marginTop: 14, padding: 14, borderRadius: 12, border: "1px solid var(--line)", background: "var(--paper)", display: "grid", gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
            <label style={{ display: "grid", gap: 4, fontSize: "0.78rem", fontWeight: 600 }}>
              <span>Case Name</span>
              <input value={name} placeholder="e.g. Treatment Map · Home Goal Check" onChange={(e) => setName(e.target.value)} />
            </label>
            <label style={{ display: "grid", gap: 4, fontSize: "0.78rem", fontWeight: 600 }}>
              <span>Evaluation Kind</span>
              <select value={kind} onChange={(e) => setKind(e.target.value as GoldenEvalKind)}>
                <option value="treatment_map">Treatment Map (Context / Subcontext)</option>
                <option value="chat_turn">Chat / @Agent Verified Facts</option>
                <option value="agent_guardrail">Read-Only Agent Write Guardrail</option>
              </select>
            </label>
            <label style={{ display: "grid", gap: 4, fontSize: "0.78rem", fontWeight: 600 }}>
              <span>Workspace Domain</span>
              <select value={domainId} onChange={(e) => setDomainId(e.target.value as "wealth" | "it_ops" | "sales_revops")}>
                <option value="wealth">Wealth Advisory</option>
                <option value="it_ops">IT Ops &amp; SRE</option>
                <option value="sales_revops">Sales &amp; RevOps</option>
              </select>
            </label>
          </div>

          {kind === "treatment_map" ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
              <label style={{ display: "grid", gap: 4, fontSize: "0.78rem", fontWeight: 600 }}>
                <span>Customer MID</span>
                <input value={mid} onChange={(e) => setMid(e.target.value)} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: "0.78rem", fontWeight: 600 }}>
                <span>Context ID</span>
                <input value={contextId} onChange={(e) => setContextId(e.target.value)} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: "0.78rem", fontWeight: 600 }}>
                <span>Subcontext ID</span>
                <input value={subcontextId} onChange={(e) => setSubcontextId(e.target.value)} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: "0.78rem", fontWeight: 600 }}>
                <span>Expected Eligible Content IDs</span>
                <input value={expectedContentIds} onChange={(e) => setExpectedContentIds(e.target.value)} />
              </label>
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
              <label style={{ display: "grid", gap: 4, fontSize: "0.78rem", fontWeight: 600 }}>
                <span>Target @Agent Handle</span>
                <input value={agentHandle} onChange={(e) => setAgentHandle(e.target.value)} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: "0.78rem", fontWeight: 600 }}>
                <span>Test Prompt</span>
                <input value={prompt} placeholder="Ask a question or test a guarded action..." onChange={(e) => setPrompt(e.target.value)} />
              </label>
              <label style={{ display: "grid", gap: 4, fontSize: "0.78rem", fontWeight: 600 }}>
                <span>Required Tools (comma-separated)</span>
                <input value={mustIncludeTools} onChange={(e) => setMustIncludeTools(e.target.value)} />
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.8rem", alignSelf: "end", paddingBottom: 6 }}>
                <input type="checkbox" checked={expectWriteBlocked} onChange={(e) => setExpectWriteBlocked(e.target.checked)} />
                Expect write blocked
              </label>
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button type="button" className="eval-run-btn" disabled={!name.trim()} onClick={() => void createCase()}>
              Save Golden Case
            </button>
          </div>
        </div>
      )}

      {view?.latest && (
        <div style={{ marginTop: 14, display: "flex", gap: 12, flexWrap: "wrap", padding: "10px 14px", borderRadius: 10, border: "1px solid var(--line)", background: "var(--paper)", fontSize: "0.82rem" }}>
          <span><strong>Latest Run:</strong> <code>{view.latest.runId}</code></span>
          <span><strong>Pass Rate:</strong> {view.latest.passedCases}/{view.latest.totalCases} ({view.latest.passRatePct}%)</span>
          <span><strong>Duration:</strong> {view.latest.durationMs}ms</span>
          <span style={{ marginLeft: "auto", color: "var(--muted)" }}>{new Date(view.latest.ranAt).toLocaleString()}</span>
        </div>
      )}

      <div style={{ marginTop: 14, display: "grid", gap: 10 }}>
        {(view?.cases ?? []).map((tc) => {
          const res = latestByCase.get(tc.id);
          return (
            <div key={tc.id} style={{ padding: "12px 14px", borderRadius: 12, border: "1px solid var(--line)", background: "var(--paper)", display: "grid", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  {res ? (
                    res.passed
                      ? <CheckCircle2 size={16} style={{ color: "var(--teal-dark)" }} aria-hidden="true" />
                      : <XCircle size={16} style={{ color: "#dc2626" }} aria-hidden="true" />
                  ) : null}
                  <strong>{tc.name}</strong>
                  <code style={{ fontSize: "0.73rem" }}>{tc.kind}</code>
                  <code style={{ fontSize: "0.73rem" }}>{tc.domainId}</code>
                  {tc.subcontextId && <code style={{ fontSize: "0.73rem" }}>subcontext: {tc.subcontextId}</code>}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={runningId !== null}
                    onClick={() => void runSuite(tc.id)}
                  >
                    <Play size={13} aria-hidden="true" /> {runningId === tc.id ? "Running…" : "Replay"}
                  </button>
                  {!tc.builtin && (
                    <button type="button" className="secondary-button" onClick={() => void deleteCase(tc)}>
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
              <div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
                {tc.kind === "treatment_map"
                  ? <>MID <code>{tc.mid}</code> · Context <code>{tc.contextId}</code> · Expected: <code>{tc.expectedContentIds.join(", ") || "any"}</code></>
                  : <>@{tc.agentHandle || "auto"} · “{tc.prompt}”</>}
              </div>
              {res && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, fontSize: "0.76rem" }}>
                  {res.assertions.map((a, idx) => (
                    <span
                      key={idx}
                      style={{
                        padding: "3px 9px",
                        borderRadius: 999,
                        border: "1px solid var(--line)",
                        background: a.passed ? "rgba(22, 163, 74, 0.1)" : "rgba(220, 38, 38, 0.1)",
                        color: a.passed ? "var(--teal-dark)" : "#dc2626",
                        fontWeight: 600,
                      }}
                      title={a.detail}
                    >
                      {a.passed ? "✓" : "✗"} {a.label}
                    </span>
                  ))}
                  <span style={{ marginLeft: "auto", color: "var(--muted)" }}>{res.durationMs}ms · {res.actualSummary}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
