import { useEffect, useState } from "react";
import {
  ArrowRight, AtSign, CheckCircle2, GitMerge, LayoutGrid, Lock, Play, Plus, RefreshCw, ShieldCheck, Sparkles, Trash2, XCircle,
} from "lucide-react";
import { adminPaths } from "../../packages/contracts/admin-paths";
import type {
  AgentAudience,
  AgentGovernanceMode,
  AgentIconKey,
  AgentStudioView,
  AgentTone,
  CustomAgentProfile,
  SaveAgentInput,
  TestAgentResult,
} from "../../packages/contracts/custom-agents";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import { AgentDagCanvas } from "./agent-dag-canvas";
import { AgentIconBadge } from "./agent-icons";
import { api, toolSetupErrorMessage } from "./api";
import "./agent-studio.css";

const ICON_OPTIONS: Array<{ value: AgentIconKey; label: string }> = [
  { value: "spark", label: "Spark" },
  { value: "wealth", label: "Wealth" },
  { value: "crm", label: "CRM 360" },
  { value: "analytics", label: "Analytics" },
  { value: "content", label: "Content" },
  { value: "ops", label: "Ops Pulse" },
  { value: "shield", label: "Guard" },
  { value: "globe", label: "API" },
  { value: "code", label: "Code" },
];

const TONE_OPTIONS: AgentTone[] = ["emerald", "cobalt", "amber", "sky", "azure", "teal", "rose", "violet", "slate"];

const GOV_LABELS: Record<AgentGovernanceMode, string> = {
  read_only: "Read-Only",
  governed_write: "Governed Write",
  dual_control: "Dual-Control",
};

function blankDraft(): SaveAgentInput {
  return {
    handle: "",
    name: "",
    tagline: "",
    description: "",
    domainId: "wealth",
    iconKey: "spark",
    tone: "emerald",
    instructions: "Act as a focused domain specialist. Only rely on verified data returned by your assigned tools and connectors.",
    audiences: ["customer", "advisor", "operator"],
    governanceMode: "read_only",
    connectorIds: [],
    toolRefs: ["portfolio.snapshot.read@1.0.0"],
    smassModelIds: [],
    delegateHandles: [],
    preferredModel: "default",
    starterPrompts: [],
    enabled: true,
  };
}

function draftFromAgent(a: CustomAgentProfile): SaveAgentInput {
  return {
    id: a.id,
    handle: a.handle,
    name: a.name,
    tagline: a.tagline,
    description: a.description,
    domainId: a.domainId,
    iconKey: a.iconKey,
    tone: a.tone,
    instructions: a.instructions,
    audiences: [...a.audiences],
    governanceMode: a.governanceMode,
    connectorIds: [...a.connectorIds],
    toolRefs: [...a.toolRefs],
    smassModelIds: [...a.smassModelIds],
    delegateHandles: [...(a.delegateHandles ?? [])],
    preferredModel: a.preferredModel,
    starterPrompts: [...a.starterPrompts],
    enabled: a.enabled,
  };
}

export function AgentStudio() {
  const [view, setView] = useState<AgentStudioView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [domainFilter, setDomainFilter] = useState<"all" | DomainPackId>("all");
  const [catalogMode, setCatalogMode] = useState<"cards" | "dag">("cards");
  const [draft, setDraft] = useState<SaveAgentInput | null>(null);
  const [startersText, setStartersText] = useState("");
  const [testPrompt, setTestPrompt] = useState("Summarize my verified portfolio and top sector exposure");
  const [testAudience, setTestAudience] = useState<AgentAudience>("customer");
  const [testResult, setTestResult] = useState<TestAgentResult | null>(null);

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      setView(await api.adminAgentsView());
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  function openNew() {
    const next = blankDraft();
    setDraft(next);
    setStartersText("");
    setTestResult(null);
    setError("");
    setNotice("");
  }

  function openEdit(agent: CustomAgentProfile) {
    setDraft(draftFromAgent(agent));
    setStartersText(agent.starterPrompts.join("\n"));
    setTestPrompt(agent.starterPrompts[0]?.replace(/^@[a-z0-9_-]+\s*/i, "") || "Summarize current verified highlights");
    setTestResult(null);
    setError("");
    setNotice("");
  }

  function toggleAudience(aud: AgentAudience) {
    if (!draft) return;
    const has = draft.audiences.includes(aud);
    if (has && draft.audiences.length === 1) return;
    setDraft({
      ...draft,
      audiences: has ? draft.audiences.filter((x) => x !== aud) : [...draft.audiences, aud],
    });
  }

  function toggleTool(toolRef: string) {
    if (!draft) return;
    const has = draft.toolRefs.includes(toolRef);
    setDraft({
      ...draft,
      toolRefs: has ? draft.toolRefs.filter((t) => t !== toolRef) : [...draft.toolRefs, toolRef],
    });
  }

  function toggleConnector(connectorId: string) {
    if (!draft) return;
    const has = draft.connectorIds.includes(connectorId);
    setDraft({
      ...draft,
      connectorIds: has ? draft.connectorIds.filter((c) => c !== connectorId) : [...draft.connectorIds, connectorId],
    });
  }

  function toggleDelegate(handle: string) {
    if (!draft) return;
    const current = draft.delegateHandles ?? [];
    const has = current.includes(handle);
    setDraft({
      ...draft,
      delegateHandles: has ? current.filter((h) => h !== handle) : [...current, handle].slice(0, 6),
    });
  }

  function buildPayload(): SaveAgentInput | null {
    if (!draft) return null;
    const starterPrompts = startersText
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s.length >= 2)
      .slice(0, 6);
    return {
      ...draft,
      handle: draft.handle.trim().toLowerCase().replace(/^@+/, ""),
      starterPrompts,
    };
  }

  async function handleSave() {
    const payload = buildPayload();
    if (!payload) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.adminAgentSave(payload);
      setView(res.view);
      setNotice(`Saved @${res.agent.handle} (${res.agent.name}) — immediately callable in chat via @${res.agent.handle}.`);
      setDraft(draftFromAgent(res.agent));
      setStartersText(res.agent.starterPrompts.join("\n"));
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleTest(agentId?: string, overridePrompt?: string) {
    setBusy(true);
    setError("");
    try {
      const payload = agentId ? undefined : buildPayload();
      const res = await api.adminAgentTest({
        ...(agentId ? { agentId } : { draft: payload ?? undefined }),
        prompt: (overridePrompt ?? testPrompt).trim() || "Summarize verified status",
        personaId: "demo-learner",
        audience: testAudience,
      });
      setTestResult(res);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(agent: CustomAgentProfile) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.adminAgentDelete(agent.id);
      setView(res.view);
      if (draft?.id === agent.id) setDraft(null);
      setNotice(`Removed @${agent.handle}.`);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="agent-studio">
      <header className="agent-studio-header">
        <div>
          <span className="agent-studio-kicker">
            <AtSign size={13} aria-hidden="true" /> Governed Specialist Agents
          </span>
          <h1>Saved @Agents Studio</h1>
          <p className="agent-studio-sub">
            Create reusable, least-privilege specialist agents bound to your onboarded connectors and <code>sfield</code> tools.
            Invoke any enabled agent directly in chat by typing <code>@handle</code> — with automatic RBAC audience scoping and write guardrails.
          </p>
        </div>
        <div className="agent-studio-actions">
          <a href={adminPaths.onboarding} className="secondary-button" style={{ textDecoration: "none" }}>
            Tool Onboarding
          </a>
          <a href="/chat" className="secondary-button" style={{ textDecoration: "none" }}>
            Try @ in Chat
          </a>
          <button type="button" className="secondary-button" disabled={loading} onClick={() => void refresh()}>
            <RefreshCw size={14} aria-hidden="true" /> Refresh
          </button>
          <button type="button" className="agent-primary-btn" onClick={openNew}>
            <Plus size={14} aria-hidden="true" /> New @Agent
          </button>
        </div>
      </header>

      {error && <div className="agent-alert is-error" role="alert"><XCircle size={15} /> {error}</div>}
      {notice && <div className="agent-alert is-ok" role="status"><CheckCircle2 size={15} /> {notice}</div>}

      {view && (
        <section className="agent-kpi-strip" aria-label="Saved agents summary">
          <div className="agent-kpi">
            <span>Saved @Agents</span>
            <strong>{view.summary.totalAgents}</strong>
          </div>
          <div className="agent-kpi">
            <span>Customer-Callable</span>
            <strong>{view.summary.customerFacingAgents}</strong>
          </div>
          <div className="agent-kpi">
            <span>Strictly Read-Only</span>
            <strong>{view.summary.readOnlyAgents}</strong>
          </div>
          <div className="agent-kpi">
            <span>Governed / Dual-Control</span>
            <strong>{view.summary.governedWriteAgents}</strong>
          </div>
          <div className="agent-kpi">
            <span>Onboarded Connectors</span>
            <strong>{view.availableConnectors.length}</strong>
          </div>
        </section>
      )}

      {/* Create / Edit Agent Panel */}
      {draft && (
        <section className="agent-editor" aria-label="Agent editor">
          <div className="agent-editor-head">
            <div className="agent-editor-title">
              <AgentIconBadge iconKey={draft.iconKey} tone={draft.tone} size="lg" />
              <div>
                <span className="agent-handle-pill">@{draft.handle || "new-agent"}</span>
                <h2>{draft.id ? `Edit ${draft.name || "Agent"}` : "Create Saved @Agent"}</h2>
              </div>
            </div>
            <button type="button" className="secondary-button" onClick={() => { setDraft(null); setTestResult(null); }}>
              Close editor
            </button>
          </div>

          <div className="agent-form-grid">
            <label>
              <span>@Handle (invoked in chat as @handle)</span>
              <input
                value={draft.handle}
                placeholder="e.g. tax-analyst"
                onChange={(e) => setDraft({ ...draft, handle: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") })}
              />
            </label>
            <label>
              <span>Display name</span>
              <input
                value={draft.name}
                placeholder="e.g. Tax & Sector Analyst"
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label className="span-2">
              <span>Short tagline (shown in chat @ autocomplete)</span>
              <input
                value={draft.tagline}
                placeholder="e.g. Read-only portfolio tax-loss and sector breakdown specialist"
                onChange={(e) => setDraft({ ...draft, tagline: e.target.value })}
              />
            </label>
            <label>
              <span>Primary domain</span>
              <select value={draft.domainId} onChange={(e) => setDraft({ ...draft, domainId: e.target.value as DomainPackId })}>
                <option value="wealth">Wealth Advisory (wealth)</option>
                <option value="it_ops">IT Operations &amp; SRE (it_ops)</option>
                <option value="sales_revops">Sales &amp; RevOps (sales_revops)</option>
              </select>
            </label>
            <label>
              <span>Governance mode</span>
              <select
                value={draft.governanceMode}
                onChange={(e) => setDraft({ ...draft, governanceMode: e.target.value as AgentGovernanceMode })}
              >
                <option value="read_only">Read-Only (blocks all writes &amp; mutations)</option>
                <option value="governed_write">Governed Write (approval-gated edits)</option>
                <option value="dual_control">Dual-Control (two-person approval required)</option>
              </select>
            </label>

            <div className="agent-field-block">
              <span>Icon motif (copyright-safe geometric)</span>
              <div className="agent-chip-row">
                {ICON_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={"agent-select-chip" + (draft.iconKey === opt.value ? " is-selected" : "")}
                    onClick={() => setDraft({ ...draft, iconKey: opt.value })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="agent-field-block">
              <span>Color tone</span>
              <div className="agent-chip-row">
                {TONE_OPTIONS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={"agent-select-chip" + (draft.tone === t ? " is-selected" : "")}
                    onClick={() => setDraft({ ...draft, tone: t })}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div className="agent-field-block span-2">
              <span>Allowed audiences (RBAC visibility in chat @ menu)</span>
              <div className="agent-chip-row">
                {(["customer", "advisor", "operator"] as AgentAudience[]).map((aud) => (
                  <button
                    key={aud}
                    type="button"
                    className={"agent-select-chip" + (draft.audiences.includes(aud) ? " is-selected" : "")}
                    onClick={() => toggleAudience(aud)}
                  >
                    {aud}
                  </button>
                ))}
              </div>
            </div>

            <label className="span-2">
              <span>System instructions &amp; persona rules</span>
              <textarea
                rows={3}
                value={draft.instructions}
                onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
              />
            </label>

            <div className="agent-field-block span-2">
              <span>Scoped sfield tools ({draft.toolRefs.length} allowed)</span>
              <div className="agent-chip-row">
                {(view?.availableTools ?? []).map((tool) => {
                  const selected = draft.toolRefs.includes(tool.toolRef);
                  return (
                    <button
                      key={tool.toolRef}
                      type="button"
                      className={"agent-select-chip" + (selected ? " is-selected" : "")}
                      onClick={() => toggleTool(tool.toolRef)}
                      title={tool.toolRef}
                    >
                      {tool.label} <small>({tool.effect})</small>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="agent-field-block span-2">
              <span>Bound onboarded connectors ({draft.connectorIds.length} linked)</span>
              {view?.availableConnectors.length ? (
                <div className="agent-chip-row">
                  {view.availableConnectors.map((conn) => {
                    const selected = draft.connectorIds.includes(conn.id);
                    return (
                      <button
                        key={conn.id}
                        type="button"
                        className={"agent-select-chip" + (selected ? " is-selected" : "")}
                        onClick={() => toggleConnector(conn.id)}
                      >
                        {conn.name} <small>({conn.category})</small>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="agent-muted-note">
                  No external connectors onboarded yet — add Salesforce 360, Segment CDP, Adobe AEM, or DBs in{" "}
                  <a href={adminPaths.onboarding}>Tool Onboarding</a> to bind them here.
                </p>
              )}
            </div>

            <div className="agent-field-block span-2">
              <span>Permitted downstream handoffs (@agent-a &rarr; @agent-b · {(draft.delegateHandles ?? []).length} allowed)</span>
              <div className="agent-chip-row">
                {(view?.agents ?? [])
                  .filter((other) => other.handle !== draft.handle)
                  .map((other) => {
                    const selected = (draft.delegateHandles ?? []).includes(other.handle);
                    return (
                      <button
                        key={other.id}
                        type="button"
                        className={"agent-select-chip" + (selected ? " is-selected" : "")}
                        onClick={() => toggleDelegate(other.handle)}
                        title={`Allow @${draft.handle || "agent"} to delegate to @${other.handle} (${other.name})`}
                      >
                        @{other.handle} <small>({other.domainId})</small>
                      </button>
                    );
                  })}
              </div>
            </div>

            <label className="span-2">
              <span>Starter prompts (one per line, optional)</span>
              <textarea
                rows={2}
                value={startersText}
                placeholder={`@${draft.handle || "agent"} Summarize my portfolio mix`}
                onChange={(e) => setStartersText(e.target.value)}
              />
            </label>
          </div>

          {/* Built-in Sandbox Test Runner */}
          <div className="agent-test-box">
            <div className="agent-test-controls">
              <input
                aria-label="Test prompt"
                value={testPrompt}
                onChange={(e) => setTestPrompt(e.target.value)}
                placeholder="Type a test prompt for this @agent…"
              />
              <select
                aria-label="Test audience"
                value={testAudience}
                onChange={(e) => setTestAudience(e.target.value as AgentAudience)}
              >
                <option value="customer">As Customer</option>
                <option value="advisor">As Advisor</option>
                <option value="operator">As Operator</option>
              </select>
              <button type="button" className="secondary-button" disabled={busy || !draft.handle} onClick={() => void handleTest()}>
                <Play size={13} /> Test @Agent
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={busy || !draft.handle}
                onClick={() => void handleTest(undefined, "Change my monthly savings to $2,500")}
                title="Verify how this agent handles a write/mutation request"
              >
                <Lock size={13} /> Test Write Guard
              </button>
            </div>
            {testResult && (
              <div className={"agent-test-result " + (testResult.ok ? "is-ok" : "is-fail")}>
                <div className="agent-test-result-head">
                  <strong>
                    @{testResult.invokedAgent.handle} · {testResult.latencyMs}ms · Tools: {testResult.invokedAgent.toolsUsed.join(", ") || "none"}
                  </strong>
                  <span>{GOV_LABELS[testResult.invokedAgent.governanceMode]}</span>
                </div>
                <p>{testResult.replyText}</p>
                {testResult.invokedAgent.handoffTrace && testResult.invokedAgent.handoffTrace.length > 0 && (
                  <div className="agent-facts-mini">
                    {testResult.invokedAgent.handoffTrace.map((step, i) => (
                      <div key={i} className="agent-fact-chip">
                        <span>Handoff #{i + 1} · {step.latencyMs}ms</span>
                        <strong style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          @{step.fromHandle} <ArrowRight size={11} aria-hidden="true" /> @{step.toHandle}
                        </strong>
                      </div>
                    ))}
                  </div>
                )}
                {testResult.invokedAgent.verifiedFacts.length > 0 && (
                  <div className="agent-facts-mini">
                    {testResult.invokedAgent.verifiedFacts.map((f, i) => (
                      <div key={i} className="agent-fact-chip">
                        <span>{f.label}</span>
                        <strong>{f.value}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <footer className="agent-editor-foot">
            <label className="agent-checkbox">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
              />
              <span>Enabled in chat <code>@</code> autocomplete</span>
            </label>
            <button
              type="button"
              className="agent-primary-btn"
              disabled={busy || !draft.handle.trim() || !draft.name.trim()}
              onClick={() => void handleSave()}
            >
              <Sparkles size={14} /> Save &amp; Publish @{draft.handle || "agent"}
            </button>
          </footer>
        </section>
      )}

      {/* Saved Agents Catalog Grid / Visual DAG */}
      <section className="agent-section" aria-label="Saved agents catalog">
        <div className="agent-section-head">
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h2>Active Saved @Agents ({(view?.agents ?? []).filter((a) => domainFilter === "all" || a.domainId === domainFilter).length})</h2>
            <div className="agent-view-toggle" role="group" aria-label="Saved agents view mode">
              <button type="button" aria-pressed={catalogMode === "cards"} className={catalogMode === "cards" ? "is-active" : ""} onClick={() => setCatalogMode("cards")}>
                <LayoutGrid size={13} aria-hidden="true" /> Cards
              </button>
              <button type="button" aria-pressed={catalogMode === "dag"} className={catalogMode === "dag" ? "is-active" : ""} onClick={() => setCatalogMode("dag")}>
                <GitMerge size={13} aria-hidden="true" /> Visual DAG
              </button>
            </div>
          </div>
          <div className="agent-chip-row" role="tablist" aria-label="Filter agents by domain">
            {([
              { id: "all", label: "All Domains" },
              { id: "wealth", label: "Wealth Advisory" },
              { id: "sales_revops", label: "Sales & RevOps" },
              { id: "it_ops", label: "IT Ops & SRE" },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={domainFilter === tab.id}
                className={"agent-select-chip" + (domainFilter === tab.id ? " is-selected" : "")}
                onClick={() => setDomainFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {catalogMode === "dag" && view ? (
          <AgentDagCanvas
            agents={view.agents.filter((a) => domainFilter === "all" || a.domainId === domainFilter)}
            busy={busy}
            onToggleDelegation={async (payload, msg) => {
              setBusy(true);
              setError("");
              try {
                const res = await api.adminAgentSave(payload);
                setView(res.view);
                setNotice(msg);
              } catch (err) {
                setError(toolSetupErrorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
            onEditAgent={(agent) => openEdit(agent)}
            onTestAgent={(agent) => {
              openEdit(agent);
              void handleTest(agent.id, agent.starterPrompts[0] ?? "Summarize verified status");
            }}
          />
        ) : (

        <div className="agent-grid">
          {(view?.agents ?? [])
            .filter((a) => domainFilter === "all" || a.domainId === domainFilter)
            .map((agent) => (
            <article key={agent.id} className="agent-card">
              <div className="agent-card-top">
                <div className="agent-card-id">
                  <AgentIconBadge iconKey={agent.iconKey} tone={agent.tone} size="md" />
                  <div>
                    <span className="agent-handle-pill">@{agent.handle}</span>
                    <h3>{agent.name}</h3>
                  </div>
                </div>
                <span className={`agent-gov-badge mode-${agent.governanceMode}`}>
                  {agent.governanceMode === "read_only" ? <ShieldCheck size={11} /> : <Lock size={11} />}
                  {GOV_LABELS[agent.governanceMode]}
                </span>
              </div>

              <p className="agent-card-tagline">{agent.tagline}</p>
              {agent.description && <p className="agent-card-desc">{agent.description}</p>}

              <div className="agent-card-chips">
                <span className="agent-meta-chip">Domain: {agent.domainId}</span>
                <span className="agent-meta-chip">{agent.toolRefs.length} tools</span>
                <span className="agent-meta-chip">RBAC: {agent.audiences.join(", ")}</span>
                {agent.connectorIds.length > 0 && (
                  <span className="agent-meta-chip">{agent.connectorIds.length} connector(s)</span>
                )}
                {(agent.delegateHandles?.length ?? 0) > 0 && (
                  <span className="agent-meta-chip" title={`Delegates to: ${agent.delegateHandles.map((h) => `@${h}`).join(", ")}`}>
                    {agent.delegateHandles.length} handoff{agent.delegateHandles.length === 1 ? "" : "s"}
                  </span>
                )}
              </div>

              <div className="agent-card-foot">
                <button type="button" className="secondary-button" onClick={() => openEdit(agent)}>
                  Configure &amp; Test
                </button>
                {!agent.builtin && (
                  <button type="button" className="secondary-button" disabled={busy} onClick={() => void handleDelete(agent)}>
                    <Trash2 size={12} /> Remove
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
        )}
      </section>
    </main>
  );
}
