import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Database,
  GitBranch,
  Layers,
  Play,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Workflow,
  XCircle,
} from "lucide-react";
import { adminPaths } from "../../packages/contracts/admin-paths";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import type {
  ExtractSourceStep,
  TransformDataStep,
  WorkflowDefinition,
  WorkflowDefinitionUpsertInput,
  WorkflowRun,
  WorkflowTransformMapping,
} from "../../packages/contracts/workflow-definition";
import { api, toolSetupErrorMessage } from "./api";
import { WorkflowStudioPanel } from "./workflow-studio-panel";
import "./workflow-studio-page.css";

interface SourceToolOption {
  ref: string;
  description: string;
  outputKeys: string[];
}

interface ExposedWorkflowTool {
  ref: string;
  id: string;
  version: string;
  description?: string;
  outputs: Record<string, unknown>;
}

interface PipelineRunResult {
  run: WorkflowRun;
  output: Record<string, unknown>;
  toolRef: string;
  outputSchema: Record<string, unknown>;
  durationMs: number;
}

type EditablePipelineDraft = Omit<WorkflowDefinition, "updatedAt" | "isBuiltIn">;

function makeNewDataPipeline(firstToolRef = "portfolio.snapshot.read@1.0.0"): EditablePipelineDraft {
  const suffix = Date.now().toString(36).slice(-4);
  return {
    id: `custom_etl_${suffix}`,
    name: "Custom Data Extraction Pipeline",
    domain: "wealth",
    version: "1.0.0",
    mode: "data_pipeline",
    exposeToSmass: true,
    description: "Extracts live sfield source data and transforms it into clean typed fields for smass Virtual Data Models.",
    triggerPhrases: [`run custom_etl_${suffix}`],
    enabled: true,
    steps: [
      {
        id: "extract_primary",
        type: "extract_source",
        title: "Extract Primary Source",
        description: "Reads verified source payload via sfield.",
        toolRef: firstToolRef,
        outputAlias: "src",
        inputMapping: {},
      },
      {
        id: "transform_output",
        type: "transform_data",
        title: "Transform & Shape Output for smass",
        description: "Maps and computes typed fields exposed to smass Virtual Data Models.",
        mappings: [
          { targetKey: "cashReserveUsd", label: "Cash Reserve ($)", type: "number", expression: "round(src.cashCents / 100)" },
        ],
      },
    ],
  };
}

function domainForWorkflow(domain: WorkflowDefinition["domain"]): DomainPackId {
  if (domain === "operations") return "it_ops";
  if (domain === "sales") return "sales_revops";
  return "wealth";
}

export function WorkflowStudioPage() {
  const [studioTab, setStudioTab] = useState<"etl" | "hitl">("etl");
  const [definitions, setDefinitions] = useState<WorkflowDefinition[]>([]);
  const [sources, setSources] = useState<SourceToolOption[]>([]);
  const [exposedTools, setExposedTools] = useState<ExposedWorkflowTool[]>([]);
  const [recentRuns, setRecentRuns] = useState<WorkflowRun[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [draft, setDraft] = useState<EditablePipelineDraft | null>(null);
  const [personaId, setPersonaId] = useState<string>("demo-learner");
  const [lastRun, setLastRun] = useState<PipelineRunResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const dataPipelines = useMemo(
    () => definitions.filter((d) => d.mode === "data_pipeline" || d.steps.some((s) => s.type === "extract_source" || s.type === "transform_data")),
    [definitions],
  );

  function selectDef(def: WorkflowDefinition) {
    setSelectedId(def.id);
    setLastRun(null);
    setDraft({
      id: def.id,
      name: def.name,
      domain: def.domain,
      version: def.version,
      mode: "data_pipeline",
      exposeToSmass: def.exposeToSmass ?? true,
      description: def.description,
      triggerPhrases: [...def.triggerPhrases],
      enabled: def.enabled,
      steps: structuredClone(def.steps),
    });
  }

  async function refresh(keepId?: string) {
    setError("");
    try {
      const res = await api.workflowSources();
      setDefinitions(res.view.definitions);
      setRecentRuns(res.view.recentRuns);
      setSources(res.sources);
      setExposedTools(res.exposedWorkflowTools);
      const etls = res.view.definitions.filter(
        (d) => d.mode === "data_pipeline" || d.steps.some((s) => s.type === "extract_source" || s.type === "transform_data"),
      );
      const target = (keepId && etls.find((d) => d.id === keepId)) ?? etls[0];
      if (target) selectDef(target);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function saveDraft() {
    if (!draft) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await api.saveWorkflowPipeline(draft);
      setDefinitions(res.view.definitions);
      setRecentRuns(res.view.recentRuns);
      setExposedTools(res.exposedWorkflowTools);
      setSelectedId(draft.id);
      setNotice(
        `Saved sfield workflow "${draft.name}"`
        + (draft.exposeToSmass ? ` — live in smass Data Models as workflow.${draft.id}@${draft.version || "1.0.0"}!` : "."),
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function runPipeline() {
    if (!draft) return;
    setRunning(true);
    setError("");
    setNotice("");
    try {
      // Save latest draft first so live execution reflects any step/formula edits
      const saved = await api.saveWorkflowPipeline(draft);
      setDefinitions(saved.view.definitions);
      setExposedTools(saved.exposedWorkflowTools);
      const res = await api.runWorkflowPipeline({
        workflowId: draft.id,
        domainId: domainForWorkflow(draft.domain),
        personaId,
      });
      setLastRun(res);
      setRecentRuns(res.view.recentRuns);
      setNotice(
        `Executed ${res.toolRef} in ${res.durationMs}ms — extracted & transformed ${Object.keys(res.output).length} typed field(s) ready for smass.`,
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setRunning(false);
    }
  }

  function addExtractStep() {
    if (!draft) return;
    const count = draft.steps.filter((s) => s.type === "extract_source").length + 1;
    const nextStep: ExtractSourceStep = {
      id: `extract_${count}`,
      type: "extract_source",
      title: `Extract Source #${count}`,
      description: "Reads live data from an sfield read tool.",
      toolRef: sources[0]?.ref ?? "portfolio.snapshot.read@1.0.0",
      outputAlias: `source_${count}`,
      inputMapping: {},
    };
    // Insert extract step before first transform_data step so DAG flows Extract -> Transform cleanly
    const tIdx = draft.steps.findIndex((s) => s.type === "transform_data");
    const steps = draft.steps.slice();
    if (tIdx >= 0) steps.splice(tIdx, 0, nextStep);
    else steps.push(nextStep);
    setDraft({ ...draft, steps });
  }

  function addTransformStep() {
    if (!draft) return;
    const count = draft.steps.filter((s) => s.type === "transform_data").length + 1;
    const nextStep: TransformDataStep = {
      id: `transform_${count}`,
      type: "transform_data",
      title: `Transform Stage #${count}`,
      description: "Maps and computes clean typed fields for smass.",
      mappings: [{ targetKey: `metric_${count}`, label: `Computed Metric ${count}`, type: "number", expression: "0" }],
    };
    setDraft({ ...draft, steps: [...draft.steps, nextStep] });
  }

  function updateStep(index: number, patch: ExtractSourceStep | TransformDataStep) {
    if (!draft) return;
    setDraft({
      ...draft,
      steps: draft.steps.map((s, i) => (i === index ? patch : s)),
    });
  }

  function removeStep(index: number) {
    if (!draft || draft.steps.length <= 1) return;
    setDraft({ ...draft, steps: draft.steps.filter((_, i) => i !== index) });
  }

  const pipelineStepRuns = useMemo(() => {
    const map = new Map<string, WorkflowRun["steps"][number]>();
    for (const s of lastRun?.run.steps ?? []) map.set(s.stepId, s);
    return map;
  }, [lastRun]);

  const totalOutputFields = useMemo(() => {
    if (!draft) return 0;
    return draft.steps.reduce((sum, s) => sum + (s.type === "transform_data" ? s.mappings.length : 0), 0);
  }, [draft]);

  return (
    <main className="wsp-page">
      <header className="wsp-header">
        <div>
          <span className="wsp-kicker">
            <Workflow size={13} aria-hidden="true" /> sfield Workflow Runtime · Data Extraction &amp; Automation
          </span>
          <h1>Workflow Studio</h1>
          <p className="wsp-lead">
            Workflows live inside <strong>sfield</strong> for governed execution and auditability — build{" "}
            <strong>Data Extraction &amp; Transformation (ETL)</strong> pipelines exposed directly to{" "}
            <strong>smass</strong> as <code>workflow.&lt;id&gt;@1.0.0</code> read sources, or author interactive HITL workflows.
          </p>
        </div>
        <div className="wsp-mode-tabs" role="tablist" aria-label="Workflow Studio mode">
          <button
            type="button"
            role="tab"
            aria-selected={studioTab === "etl"}
            className={studioTab === "etl" ? "is-active" : ""}
            onClick={() => setStudioTab("etl")}
          >
            <Database size={14} aria-hidden="true" /> Data Pipelines (for smass)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={studioTab === "hitl"}
            className={studioTab === "hitl" ? "is-active" : ""}
            onClick={() => setStudioTab("hitl")}
          >
            <GitBranch size={14} aria-hidden="true" /> Interactive HITL Workflows
          </button>
        </div>
      </header>

      {studioTab === "hitl" ? (
        <section className="wsp-hitl-wrap">
          <WorkflowStudioPanel />
        </section>
      ) : (
        <>
          {notice && <div className="wsp-alert is-ok" role="status"><CheckCircle2 size={15} /> {notice}</div>}
          {error && <div className="wsp-alert is-error" role="alert"><XCircle size={15} /> {error}</div>}

          <div className="wsp-kpi-strip">
            <div className="wsp-kpi">
              <strong>{dataPipelines.length}</strong>
              <span>sfield Data Pipelines</span>
            </div>
            <div className="wsp-kpi">
              <strong>{exposedTools.length}</strong>
              <span>Exposed to smass (workflow.*)</span>
            </div>
            <div className="wsp-kpi">
              <strong>{sources.length}</strong>
              <span>sfield Source Read Tools</span>
            </div>
            <div className="wsp-kpi">
              <strong>{recentRuns.length}</strong>
              <span>Recorded Workflow Runs</span>
            </div>
          </div>

          <div className="wsp-workspace">
            {/* Left Rail: Pipeline List & smass Exposure Catalog */}
            <aside className="wsp-rail">
              <div className="wsp-card">
                <div className="wsp-card-head">
                  <h2>Data Pipelines ({dataPipelines.length})</h2>
                  <button
                    type="button"
                    className="wsp-small-btn is-primary"
                    onClick={() => {
                      const created = makeNewDataPipeline(sources[0]?.ref);
                      setSelectedId(created.id);
                      setDraft(created);
                      setLastRun(null);
                      setNotice("");
                    }}
                  >
                    <Plus size={13} aria-hidden="true" /> New Pipeline
                  </button>
                </div>
                <div className="wsp-list">
                  {dataPipelines.map((wf) => (
                    <button
                      key={wf.id}
                      type="button"
                      className={"wsp-list-item" + (selectedId === wf.id ? " is-selected" : "")}
                      onClick={() => selectDef(wf)}
                    >
                      <div className="wsp-list-top">
                        <strong>{wf.name}</strong>
                        {wf.exposeToSmass && <span className="wsp-smass-pill">smass</span>}
                      </div>
                      <code>workflow.{wf.id}@{wf.version}</code>
                      <span className="wsp-list-meta">{wf.domain} · {wf.steps.length} step(s)</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="wsp-card wsp-smass-bridge">
                <div className="wsp-card-head">
                  <h2><Layers size={15} aria-hidden="true" /> Live in smass Catalog</h2>
                </div>
                <p className="wsp-muted">
                  Every enabled <code>sfield</code> pipeline with <strong>Expose to smass</strong> checked is automatically discoverable as a typed source inside <strong>smass Data Models</strong>.
                </p>
                <div className="wsp-exposed-list">
                  {exposedTools.map((t) => {
                    const count = Object.keys((t.outputs as { properties?: Record<string, unknown> })?.properties ?? {}).length;
                    return (
                      <div key={t.ref} className="wsp-exposed-item">
                        <code>{t.ref}</code>
                        <span>{count} output field(s)</span>
                      </div>
                    );
                  })}
                </div>
                <a href={adminPaths.dataModels} className="wsp-bridge-link">
                  Open smass Data Models <ArrowRight size={14} aria-hidden="true" />
                </a>
              </div>
            </aside>

            {/* Right Main Area: Visual Pipeline DAG, Step Authoring & Live Test Runner */}
            {draft && (
              <section className="wsp-main" aria-label="Data pipeline editor">
                {/* Visual Pipeline Flow Strip */}
                <div className="wsp-card wsp-dag-card">
                  <div className="wsp-card-head">
                    <div>
                      <span className="wsp-step-kicker">Visual sfield → smass Pipeline Flow</span>
                      <h2>{draft.name || "Untitled Pipeline"}</h2>
                    </div>
                    <div className="wsp-run-controls">
                      <select aria-label="Test customer persona" value={personaId} onChange={(e) => setPersonaId(e.target.value)}>
                        <option value="demo-learner">Test as: Alice Morgan</option>
                        <option value="demo-returning">Test as: Jordan Lee</option>
                        <option value="demo-new-account">Test as: Marcus Reed</option>
                      </select>
                      <button type="button" className="wsp-small-btn" disabled={saving} onClick={() => void saveDraft()}>
                        <Save size={13} aria-hidden="true" /> {saving ? "Saving…" : "Save"}
                      </button>
                      <button type="button" className="wsp-small-btn is-primary" disabled={running} onClick={() => void runPipeline()}>
                        <Play size={13} aria-hidden="true" /> {running ? "Running…" : "Run & Inspect Live"}
                      </button>
                    </div>
                  </div>

                  <div className="wsp-flow-strip" role="list" aria-label="Pipeline execution graph">
                    {draft.steps.map((step, idx) => {
                      const runStep = pipelineStepRuns.get(step.id);
                      return (
                        <div key={step.id} className="wsp-flow-node-wrap" role="listitem">
                          <div className={`wsp-flow-node type-${step.type}${runStep ? ` status-${runStep.status}` : ""}`}>
                            <span className="wsp-node-badge">
                              {step.type === "extract_source" ? "EXTRACT" : step.type === "transform_data" ? "TRANSFORM" : step.type}
                            </span>
                            <strong>{step.title}</strong>
                            <code>
                              {step.type === "extract_source"
                                ? `${step.toolRef} → ${step.outputAlias}`
                                : step.type === "transform_data"
                                  ? `${step.mappings.length} typed field(s)`
                                  : step.id}
                            </code>
                            {runStep && <span className="wsp-node-status">{runStep.status}</span>}
                          </div>
                          {idx < draft.steps.length - 1 && <ArrowRight size={16} className="wsp-flow-arrow" aria-hidden="true" />}
                        </div>
                      );
                    })}
                    {draft.exposeToSmass && (
                      <div className="wsp-flow-node-wrap" role="listitem">
                        <ArrowRight size={16} className="wsp-flow-arrow" aria-hidden="true" />
                        <div className="wsp-flow-node type-smass_out">
                          <span className="wsp-node-badge">SMASS SOURCE</span>
                          <strong>workflow.{draft.id}</strong>
                          <code>{totalOutputFields} schema field(s)</code>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Metadata & smass Exposure Settings */}
                <div className="wsp-card">
                  <div className="wsp-meta-grid">
                    <label>
                      <span>Pipeline Name</span>
                      <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                    </label>
                    <label>
                      <span>Workflow ID (becomes workflow.&lt;id&gt;@1.0.0)</span>
                      <input
                        value={draft.id}
                        onChange={(e) => setDraft({ ...draft, id: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") })}
                      />
                    </label>
                    <label>
                      <span>Domain</span>
                      <select value={draft.domain} onChange={(e) => setDraft({ ...draft, domain: e.target.value as WorkflowDefinition["domain"] })}>
                        <option value="wealth">Wealth Advisory</option>
                        <option value="operations">IT Ops &amp; SRE</option>
                        <option value="sales">Sales &amp; RevOps</option>
                        <option value="general">General</option>
                      </select>
                    </label>
                    <label className="wsp-checkbox-field">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.exposeToSmass)}
                        onChange={(e) => setDraft({ ...draft, exposeToSmass: e.target.checked })}
                      />
                      <span>Expose to <strong>smass</strong> as live read source</span>
                    </label>
                  </div>
                </div>

                {/* Pipeline Steps Editor */}
                <div className="wsp-card">
                  <div className="wsp-card-head">
                    <h2>Pipeline Steps ({draft.steps.length})</h2>
                    <div className="wsp-btn-row">
                      <button type="button" className="wsp-small-btn" onClick={addExtractStep}>
                        <Plus size={13} aria-hidden="true" /> Add Extract Step
                      </button>
                      <button type="button" className="wsp-small-btn" onClick={addTransformStep}>
                        <Sparkles size={13} aria-hidden="true" /> Add Transform Step
                      </button>
                    </div>
                  </div>

                  <div className="wsp-steps-list">
                    {draft.steps.map((step, sIdx) => {
                      if (step.type === "extract_source") {
                        const toolMeta = sources.find((t) => t.ref === step.toolRef);
                        return (
                          <div key={step.id} className="wsp-step-box is-extract">
                            <div className="wsp-step-top">
                              <span className="wsp-node-badge">STEP {sIdx + 1} · EXTRACT</span>
                              <input
                                className="wsp-step-title-input"
                                value={step.title}
                                aria-label="Extract step title"
                                onChange={(e) => updateStep(sIdx, { ...step, title: e.target.value })}
                              />
                              <button type="button" className="wsp-icon-btn" title="Remove step" disabled={draft.steps.length <= 1} onClick={() => removeStep(sIdx)}>
                                <Trash2 size={13} aria-hidden="true" />
                              </button>
                            </div>
                            <div className="wsp-extract-grid">
                              <label>
                                <span>sfield Source Read Tool</span>
                                <select
                                  value={step.toolRef}
                                  onChange={(e) => updateStep(sIdx, { ...step, toolRef: e.target.value })}
                                >
                                  {sources.map((src) => (
                                    <option key={src.ref} value={src.ref}>{src.ref}</option>
                                  ))}
                                  {!sources.some((src) => src.ref === step.toolRef) && (
                                    <option value={step.toolRef}>{step.toolRef}</option>
                                  )}
                                </select>
                              </label>
                              <label>
                                <span>Output Alias (used in transforms)</span>
                                <input
                                  value={step.outputAlias}
                                  onChange={(e) => updateStep(sIdx, { ...step, outputAlias: e.target.value.replace(/[^a-zA-Z0-9_]/g, "") || "src" })}
                                />
                              </label>
                            </div>
                            {toolMeta && toolMeta.outputKeys.length > 0 && (
                              <div className="wsp-key-hints">
                                <span>Available paths:</span>
                                {toolMeta.outputKeys.slice(0, 8).map((k) => (
                                  <code key={k}>{step.outputAlias}.{k}</code>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      }

                      if (step.type === "transform_data") {
                        const updateMapping = (mIdx: number, patch: Partial<WorkflowTransformMapping>) => {
                          const nextMappings = step.mappings.map((m, i) => (i === mIdx ? { ...m, ...patch } : m));
                          updateStep(sIdx, { ...step, mappings: nextMappings });
                        };
                        return (
                          <div key={step.id} className="wsp-step-box is-transform">
                            <div className="wsp-step-top">
                              <span className="wsp-node-badge">STEP {sIdx + 1} · TRANSFORM</span>
                              <input
                                className="wsp-step-title-input"
                                value={step.title}
                                aria-label="Transform step title"
                                onChange={(e) => updateStep(sIdx, { ...step, title: e.target.value })}
                              />
                              <button
                                type="button"
                                className="wsp-small-btn"
                                onClick={() =>
                                  updateStep(sIdx, {
                                    ...step,
                                    mappings: [
                                      ...step.mappings,
                                      { targetKey: `field_${step.mappings.length + 1}`, label: "New Field", type: "number", expression: "0" },
                                    ],
                                  })
                                }
                              >
                                <Plus size={12} aria-hidden="true" /> Add Field
                              </button>
                              <button type="button" className="wsp-icon-btn" title="Remove step" disabled={draft.steps.length <= 1} onClick={() => removeStep(sIdx)}>
                                <Trash2 size={13} aria-hidden="true" />
                              </button>
                            </div>

                            <div className="wsp-mapping-table-wrap">
                              <table className="wsp-mapping-table">
                                <thead>
                                  <tr>
                                    <th>Output Key</th>
                                    <th>Label</th>
                                    <th>Type</th>
                                    <th>Source Path or Expression</th>
                                    <th />
                                  </tr>
                                </thead>
                                <tbody>
                                  {step.mappings.map((m, mIdx) => (
                                    <tr key={`${m.targetKey}-${mIdx}`}>
                                      <td>
                                        <input
                                          value={m.targetKey}
                                          aria-label="Target field key"
                                          onChange={(e) => updateMapping(mIdx, { targetKey: e.target.value.replace(/[^a-zA-Z0-9_]/g, "") })}
                                        />
                                      </td>
                                      <td>
                                        <input
                                          value={m.label}
                                          aria-label="Target field label"
                                          onChange={(e) => updateMapping(mIdx, { label: e.target.value })}
                                        />
                                      </td>
                                      <td>
                                        <select
                                          value={m.type}
                                          aria-label="Target field type"
                                          onChange={(e) => updateMapping(mIdx, { type: e.target.value as WorkflowTransformMapping["type"] })}
                                        >
                                          <option value="number">number</option>
                                          <option value="string">string</option>
                                          <option value="boolean">boolean</option>
                                        </select>
                                      </td>
                                      <td>
                                        <input
                                          value={m.expression ?? m.sourcePath ?? ""}
                                          placeholder="e.g. round(portfolio.cashCents / 100) or goal.history[-1].month"
                                          aria-label="Source path or formula"
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            const isFormula = /[()+\-*/]/.test(val);
                                            updateMapping(mIdx, isFormula ? { expression: val, sourcePath: undefined } : { sourcePath: val, expression: undefined });
                                          }}
                                        />
                                      </td>
                                      <td>
                                        <button
                                          type="button"
                                          className="wsp-icon-btn"
                                          disabled={step.mappings.length <= 1}
                                          onClick={() => updateStep(sIdx, { ...step, mappings: step.mappings.filter((_, i) => i !== mIdx) })}
                                        >
                                          <Trash2 size={12} aria-hidden="true" />
                                        </button>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        );
                      }

                      return null;
                    })}
                  </div>
                </div>

                {/* Live Execution Output & Step-by-Step Inspection */}
                {lastRun && (
                  <div className="wsp-card wsp-output-card" aria-label="Live pipeline execution output">
                    <div className="wsp-card-head">
                      <div>
                        <span className="wsp-step-kicker">Live sfield Execution Result · {lastRun.durationMs}ms</span>
                        <h2>smass-Ready Transformed Output (<code>{lastRun.toolRef}</code>)</h2>
                      </div>
                      <a href={adminPaths.dataModels} className="wsp-bridge-link">
                        Map in smass Data Models <ArrowRight size={14} aria-hidden="true" />
                      </a>
                    </div>

                    <div className="wsp-output-kpis">
                      {Object.entries(lastRun.output).map(([k, v]) => (
                        <div key={k} className="wsp-output-tile">
                          <span>{k}</span>
                          <strong>{typeof v === "number" ? v.toLocaleString("en-US") : String(v)}</strong>
                        </div>
                      ))}
                    </div>

                    <div className="wsp-step-traces">
                      {lastRun.run.steps.map((st) => (
                        <details key={st.stepId} className="wsp-trace-item">
                          <summary>
                            <span className={`wsp-trace-status is-${st.status}`}>{st.status}</span>
                            <strong>{st.title}</strong>
                            <span>{st.summary}</span>
                          </summary>
                          {st.outputPreview && (
                            <pre><code>{JSON.stringify(st.outputPreview, null, 2)}</code></pre>
                          )}
                        </details>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>
        </>
      )}
    </main>
  );
}
