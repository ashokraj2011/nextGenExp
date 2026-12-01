import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bot,
  Braces,
  CheckCircle2,
  Code2,
  Copy,
  Database,
  FileCode2,
  GitBranch,
  Layers,
  MessageSquare,
  Play,
  Plus,
  Save,
  Send,
  ShieldCheck,
  SlidersHorizontal,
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
  WorkflowStep,
  WorkflowTransformMapping,
} from "../../packages/contracts/workflow-definition";
import {
  SFIELD_WORKFLOW_GRAMMAR_VERSION,
  sfieldWorkflowJsonSchema,
  validateWorkflowGrammar,
} from "../../packages/contracts/workflow-grammar";
import { api, toolSetupErrorMessage } from "./api";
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

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  meta?: {
    source: "copilot_llm" | "grammar_synthesizer";
    grammarVersion: string;
    grammarValid: boolean;
    stepCount: number;
    workflowName: string;
  };
}

type FilterMode = "all" | "data_pipeline" | "interactive";
type WorkbenchTab = "dag" | "steps" | "grammar";

function isDataPipeline(def: Pick<WorkflowDefinitionUpsertInput, "mode" | "steps">): boolean {
  return def.mode === "data_pipeline" || def.steps.some((s) => s.type === "extract_source" || s.type === "transform_data");
}

function makeNewDataPipeline(firstToolRef = "portfolio.snapshot.read@1.0.0"): WorkflowDefinitionUpsertInput {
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

function makeNewInteractiveWorkflow(): WorkflowDefinitionUpsertInput {
  const suffix = Date.now().toString(36).slice(-4);
  return {
    id: `approval_flow_${suffix}`,
    name: "Governed Approval Workflow",
    domain: "wealth",
    version: "1.0.0",
    mode: "interactive",
    exposeToSmass: false,
    description: "Collect request parameters, require SHA-256 HITL approval above threshold, and execute an async job.",
    triggerPhrases: [`start approval flow ${suffix}`],
    enabled: true,
    steps: [
      {
        id: "collect_request",
        type: "collect_input",
        title: "Collect Request Inputs",
        submitLabel: "Submit Request",
        fields: [
          { id: "subject", label: "Request Subject", type: "text", required: true, defaultValue: "Portfolio Rebalance" },
          { id: "amountUsd", label: "Amount ($ USD)", type: "currency", required: true, defaultValue: 12000 },
        ],
      },
      {
        id: "compliance_gate",
        type: "hitl_approval",
        title: "Compliance Gate (> $10k)",
        when: { field: "inputs.amountUsd", op: "gt", value: 10000 },
        riskLevel: "high",
        dualControl: false,
        approvalTitleTemplate: "Approve {{inputs.subject}} (${{inputs.amountUsd}})",
        approvalSummaryTemplate: "Amount ${{inputs.amountUsd}} exceeds $10,000 automated limit.",
        approveLabel: "Approve & Execute",
        rejectLabel: "Reject",
      },
      {
        id: "execute_job",
        type: "async_job",
        title: "Execute Processing Job",
        durationSeconds: 3,
        cancellable: true,
        runningLabel: "Executing {{inputs.subject}}...",
        completedTemplate: "Completed {{inputs.subject}} (${{inputs.amountUsd}}).",
      },
      {
        id: "notify_host",
        type: "emit_host_event",
        title: "Emit Host Portal Event",
        eventName: "cep:workflow_completed",
        messageTemplate: "Sent cep:workflow_completed to host portal.",
      },
    ],
  };
}

function domainForWorkflow(domain: WorkflowDefinition["domain"]): DomainPackId {
  if (domain === "operations") return "it_ops";
  if (domain === "sales") return "sales_revops";
  return "wealth";
}

function stepMeta(step: WorkflowDefinitionUpsertInput["steps"][number]): { badge: string; tone: string; summary: string } {
  switch (step.type) {
    case "extract_source":
      return {
        badge: "EXTRACT",
        tone: "extract",
        summary: `${step.toolRef} → ${step.outputAlias}`,
      };
    case "transform_data":
      return {
        badge: "TRANSFORM",
        tone: "transform",
        summary: `${step.mappings.length} typed field(s) · ${step.mappings.slice(0, 3).map((m) => m.targetKey).join(", ")}${step.mappings.length > 3 ? "…" : ""}`,
      };
    case "collect_input":
      return {
        badge: "COLLECT INPUT",
        tone: "collect",
        summary: `${step.fields.length} field(s): ${step.fields.map((f) => f.id).join(", ")}`,
      };
    case "compute":
      return {
        badge: "COMPUTE",
        tone: "compute",
        summary: `${step.evaluator} · ${step.outputTemplate}`,
      };
    case "hitl_approval":
      return {
        badge: step.dualControl ? "4-EYES HITL GATE" : "HITL APPROVAL",
        tone: "hitl",
        summary: `${(step.riskLevel ?? "high").toUpperCase()} risk · ${step.approvalTitleTemplate}`,
      };
    case "connector_call":
      return {
        badge: "CONNECTOR",
        tone: "connector",
        summary: `${step.connectorId} · ${step.action}`,
      };
    case "integration_task":
      return {
        badge: "INTEGRATION TASK",
        tone: "task",
        summary: `toolRef: ${step.toolRef}`,
      };
    case "async_job":
      return {
        badge: "ASYNC JOB",
        tone: "async",
        summary: `${step.durationSeconds ?? 4}s timer · ${(step.cancellable ?? true) ? "Cancellable" : "Non-cancellable"}`,
      };
    case "emit_host_event":
      return {
        badge: "HOST EVENT",
        tone: "event",
        summary: `postMessage("${step.eventName}")`,
      };
  }
}

function renderFormattedInline(text: string) {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith("`") && tok.endsWith("`")) {
      return <code key={i}>{tok.slice(1, -1)}</code>;
    }
    if (tok.startsWith("**") && tok.endsWith("**")) {
      return <strong key={i}>{tok.slice(2, -2)}</strong>;
    }
    return <Fragment key={i}>{tok}</Fragment>;
  });
}

const STARTER_CHIPS: Array<{ label: string; prompt: string; kind: "etl" | "hitl" | "edit" }> = [
  { label: "Wealth Portfolio ETL (for smass)", prompt: "Build a Wealth Portfolio & Goal ETL data pipeline exposed to smass", kind: "etl" },
  { label: "Insurance Claim (>$2.5k 4-Eyes HITL)", prompt: "Build an Insurance Claim Payout interactive workflow with 4-eyes dual-control HITL above $2500", kind: "hitl" },
  { label: "+ Add equityAllocationPct field", prompt: "Add equityAllocationPct computed field to this pipeline", kind: "edit" },
  { label: "Require 4-Eyes > $10k", prompt: "Require 4-eyes dual-control HITL approval above $10000", kind: "edit" },
];

export function WorkflowStudioPage() {
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [workbenchTab, setWorkbenchTab] = useState<WorkbenchTab>("dag");
  const [definitions, setDefinitions] = useState<WorkflowDefinition[]>([]);
  const [sources, setSources] = useState<SourceToolOption[]>([]);
  const [exposedTools, setExposedTools] = useState<ExposedWorkflowTool[]>([]);
  const [recentRuns, setRecentRuns] = useState<WorkflowRun[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [draft, setDraft] = useState<WorkflowDefinitionUpsertInput | null>(null);
  const [jsonText, setJsonText] = useState<string>("");
  const [showSchemaSpec, setShowSchemaSpec] = useState<boolean>(false);
  const [personaId, setPersonaId] = useState<string>("demo-learner");
  const [lastPipelineRun, setLastPipelineRun] = useState<PipelineRunResult | null>(null);
  const [lastInteractiveRun, setLastInteractiveRun] = useState<WorkflowRun | null>(null);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text:
        "Describe any **ETL Data Pipeline** (for `smass`) or **Interactive HITL Workflow** in plain English, or ask me to modify the currently selected workflow. Every change is strictly compiled & validated against the `sfield.workflow.v1` JSON Grammar.",
    },
  ]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  const grammarSchemaJson = useMemo(() => JSON.stringify(sfieldWorkflowJsonSchema, null, 2), []);

  const syncDraft = (next: WorkflowDefinitionUpsertInput) => {
    setDraft(next);
    setJsonText(JSON.stringify(next, null, 2));
  };

  function selectDef(def: WorkflowDefinition) {
    setSelectedId(def.id);
    setLastPipelineRun(null);
    setLastInteractiveRun(null);
    setError("");
    const clean: WorkflowDefinitionUpsertInput = {
      id: def.id,
      name: def.name,
      domain: def.domain,
      version: def.version,
      mode: def.mode ?? (isDataPipeline(def) ? "data_pipeline" : "interactive"),
      exposeToSmass: def.exposeToSmass ?? isDataPipeline(def),
      description: def.description,
      triggerPhrases: [...def.triggerPhrases],
      enabled: def.enabled,
      steps: structuredClone(def.steps),
    };
    syncDraft(clean);
  }

  async function refresh(keepId?: string) {
    setError("");
    try {
      const res = await api.workflowSources();
      setDefinitions(res.view.definitions);
      setRecentRuns(res.view.recentRuns);
      setSources(res.sources);
      setExposedTools(res.exposedWorkflowTools);
      const target =
        (keepId && res.view.definitions.find((d) => d.id === keepId))
        ?? res.view.definitions.find((d) => isDataPipeline(d))
        ?? res.view.definitions[0];
      if (target) selectDef(target);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages]);

  const filteredDefs = useMemo(() => {
    if (filterMode === "data_pipeline") return definitions.filter((d) => isDataPipeline(d));
    if (filterMode === "interactive") return definitions.filter((d) => !isDataPipeline(d));
    return definitions;
  }, [definitions, filterMode]);

  const etlCount = useMemo(() => definitions.filter((d) => isDataPipeline(d)).length, [definitions]);
  const hitlCount = definitions.length - etlCount;

  // Live client-side JSON Grammar validation (runs on every keystroke in JSON Grammar tab!)
  const liveGrammarCheck = useMemo(() => {
    if (!jsonText.trim()) {
      return { valid: false, issues: [{ path: "$", message: "JSON specification is empty." }], parsed: null as WorkflowDefinitionUpsertInput | null };
    }
    try {
      const raw = JSON.parse(jsonText);
      const checked = validateWorkflowGrammar(raw);
      return {
        valid: checked.valid,
        issues: checked.issues,
        parsed: checked.workflow ?? null,
      };
    } catch (err) {
      return {
        valid: false,
        issues: [{ path: "$", message: err instanceof Error ? `JSON syntax error: ${err.message}` : "Invalid JSON syntax." }],
        parsed: null as WorkflowDefinitionUpsertInput | null,
      };
    }
  }, [jsonText]);

  async function sendChat(overridePrompt?: string) {
    const prompt = (overridePrompt ?? chatInput).trim();
    if (prompt.length < 2 || chatBusy) return;
    setChatInput("");
    setChatBusy(true);
    setError("");
    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: "user", text: prompt };
    setMessages((prev) => [...prev, userMsg]);

    try {
      const modeHint: "auto" | "data_pipeline" | "interactive" =
        filterMode === "data_pipeline" ? "data_pipeline" : filterMode === "interactive" ? "interactive" : "auto";
      const res = await api.workflowCopilot({
        message: prompt,
        currentWorkflow: draft ?? undefined,
        modeHint,
      });
      setSelectedId(res.workflow.id);
      syncDraft(res.workflow);
      setLastPipelineRun(null);
      setLastInteractiveRun(null);
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          text: res.reply,
          meta: {
            source: res.source,
            grammarVersion: res.grammarVersion,
            grammarValid: res.grammarValid,
            stepCount: res.workflow.steps.length,
            workflowName: res.workflow.name,
          },
        },
      ]);
      setNotice(`Draft "${res.workflow.name}" updated via Chat Copilot (${res.grammarVersion} ✓). Click Save to persist in sfield.`);
    } catch (err) {
      const msg = toolSetupErrorMessage(err);
      setError(msg);
      setMessages((prev) => [
        ...prev,
        { id: `e_${Date.now()}`, role: "assistant", text: `Could not synthesize workflow: ${msg}` },
      ]);
    } finally {
      setChatBusy(false);
    }
  }

  async function saveDraft() {
    const toSave = workbenchTab === "grammar" && liveGrammarCheck.parsed ? liveGrammarCheck.parsed : draft;
    if (!toSave) return;
    if (workbenchTab === "grammar" && !liveGrammarCheck.valid) {
      setError("Fix the sfield.workflow.v1 JSON Grammar validation issues before saving.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await api.saveWorkflowPipeline(toSave);
      setDefinitions(res.view.definitions);
      setRecentRuns(res.view.recentRuns);
      setExposedTools(res.exposedWorkflowTools);
      setSelectedId(toSave.id);
      syncDraft(toSave);
      setNotice(
        `Saved sfield workflow "${toSave.name}"`
        + (toSave.exposeToSmass ? ` — live in smass Data Models as workflow.${toSave.id}@${toSave.version || "1.0.0"}!` : " — ready in sfield runtime."),
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function runActiveWorkflow() {
    if (!draft) return;
    setRunning(true);
    setError("");
    setNotice("");
    try {
      const saved = await api.saveWorkflowPipeline(draft);
      setDefinitions(saved.view.definitions);
      setExposedTools(saved.exposedWorkflowTools);

      if (isDataPipeline(draft)) {
        const res = await api.runWorkflowPipeline({
          workflowId: draft.id,
          domainId: domainForWorkflow(draft.domain),
          personaId,
        });
        setLastPipelineRun(res);
        setLastInteractiveRun(null);
        setRecentRuns(res.view.recentRuns);
        setNotice(
          `Executed ${res.toolRef} in ${res.durationMs}ms — extracted & transformed ${Object.keys(res.output).length} typed field(s) for smass.`,
        );
      } else {
        const started = await api.startWorkflow(draft.id, {});
        setLastInteractiveRun(started.run);
        setLastPipelineRun(null);
        const refreshed = await api.workflowSources();
        setRecentRuns(refreshed.view.recentRuns);
        setNotice(
          `Launched live HITL run ${started.run.runId} (status: ${started.run.status}). Trigger phrase: "${draft.triggerPhrases[0] ?? draft.id}".`,
        );
      }
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setRunning(false);
    }
  }

  function addStep(type: WorkflowStep["type"]) {
    if (!draft) return;
    const n = draft.steps.length + 1;
    let nextStep: WorkflowStep;
    if (type === "extract_source") {
      nextStep = {
        id: `extract_${n}`,
        type: "extract_source",
        title: `Extract Source #${n}`,
        description: "Reads live data from an sfield read tool.",
        toolRef: sources[0]?.ref ?? "portfolio.snapshot.read@1.0.0",
        outputAlias: `src_${n}`,
        inputMapping: {},
      };
    } else if (type === "transform_data") {
      nextStep = {
        id: `transform_${n}`,
        type: "transform_data",
        title: `Transform Stage #${n}`,
        description: "Maps & computes typed output fields for smass.",
        mappings: [{ targetKey: `metric_${n}`, label: `Computed Metric ${n}`, type: "number", expression: "0" }],
      };
    } else if (type === "collect_input") {
      nextStep = {
        id: `collect_${n}`,
        type: "collect_input",
        title: "Collect Parameters",
        submitLabel: "Continue",
        fields: [{ id: "amountUsd", label: "Amount ($ USD)", type: "currency", required: true, defaultValue: 5000 }],
      };
    } else if (type === "hitl_approval") {
      nextStep = {
        id: `hitl_gate_${n}`,
        type: "hitl_approval",
        title: "Governed HITL Approval (> $5,000)",
        when: { field: "inputs.amountUsd", op: "gt", value: 5000 },
        riskLevel: "high",
        dualControl: true,
        approvalTitleTemplate: "Approve request (${{inputs.amountUsd}})",
        approvalSummaryTemplate: "Requires governed sign-off before execution.",
        approveLabel: "Approve",
        rejectLabel: "Reject",
      };
    } else if (type === "async_job") {
      nextStep = {
        id: `async_${n}`,
        type: "async_job",
        title: "Execute Durable Job",
        durationSeconds: 3,
        cancellable: true,
        runningLabel: "Running durable job...",
        completedTemplate: "Durable job completed.",
      };
    } else {
      nextStep = {
        id: `host_event_${n}`,
        type: "emit_host_event",
        title: "Emit Host Event",
        eventName: "cep:workflow_completed",
        messageTemplate: "Dispatched completion event to host portal.",
      };
    }
    const nextSteps = [...draft.steps, nextStep];
    syncDraft({ ...draft, steps: nextSteps });
  }

  function updateStep(index: number, nextStep: WorkflowDefinitionUpsertInput["steps"][number]) {
    if (!draft) return;
    syncDraft({
      ...draft,
      steps: draft.steps.map((s, i) => (i === index ? nextStep : s)),
    });
  }

  function moveStep(index: number, delta: -1 | 1) {
    if (!draft) return;
    const target = index + delta;
    if (target < 0 || target >= draft.steps.length) return;
    const copy = draft.steps.slice();
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved!);
    syncDraft({ ...draft, steps: copy });
  }

  function removeStep(index: number) {
    if (!draft || draft.steps.length <= 1) return;
    syncDraft({ ...draft, steps: draft.steps.filter((_, i) => i !== index) });
  }

  const activeStepRuns = useMemo(() => {
    const map = new Map<string, WorkflowRun["steps"][number]>();
    const run = lastPipelineRun?.run ?? lastInteractiveRun;
    for (const s of run?.steps ?? []) map.set(s.stepId, s);
    return map;
  }, [lastPipelineRun, lastInteractiveRun]);

  const draftIsEtl = draft ? isDataPipeline(draft) : true;
  const totalOutputFields = useMemo(() => {
    if (!draft) return 0;
    return draft.steps.reduce((sum, s) => sum + (s.type === "transform_data" ? s.mappings.length : 0), 0);
  }, [draft]);

  function copyToClipboard(text: string, label: string) {
    void navigator.clipboard?.writeText(text);
    setNotice(`Copied ${label} to clipboard.`);
  }

  return (
    <main className="wsp-page">
      <header className="wsp-header">
        <div>
          <span className="wsp-kicker">
            <Workflow size={13} aria-hidden="true" /> sfield Workflow Runtime · {SFIELD_WORKFLOW_GRAMMAR_VERSION}
          </span>
          <h1>Workflow Studio</h1>
          <p className="wsp-lead">
            Design governed <strong>sfield</strong> workflows conversationally with Chat, inspect the live{" "}
            <strong>Visual DAG</strong>, or edit directly in the formal{" "}
            <code>{SFIELD_WORKFLOW_GRAMMAR_VERSION}</code> JSON Grammar — covering both{" "}
            <strong>ETL Data Pipelines</strong> (exposed to <strong>smass</strong>) and{" "}
            <strong>Interactive HITL Approvals</strong>.
          </p>
        </div>

        <div className="wsp-mode-tabs" role="tablist" aria-label="Filter workflow catalog">
          <button
            type="button"
            role="tab"
            aria-selected={filterMode === "all"}
            className={filterMode === "all" ? "is-active" : ""}
            onClick={() => setFilterMode("all")}
          >
            <Workflow size={14} aria-hidden="true" /> All ({definitions.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filterMode === "data_pipeline"}
            className={filterMode === "data_pipeline" ? "is-active" : ""}
            onClick={() => {
              setFilterMode("data_pipeline");
              const first = definitions.find((d) => isDataPipeline(d));
              if (first && draft && !isDataPipeline(draft)) selectDef(first);
            }}
          >
            <Database size={14} aria-hidden="true" /> Data Pipelines ({etlCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filterMode === "interactive"}
            className={filterMode === "interactive" ? "is-active" : ""}
            onClick={() => {
              setFilterMode("interactive");
              const first = definitions.find((d) => !isDataPipeline(d));
              if (first && draft && isDataPipeline(draft)) selectDef(first);
            }}
          >
            <GitBranch size={14} aria-hidden="true" /> Interactive HITL ({hitlCount})
          </button>
        </div>
      </header>

      {notice && (
        <div className="wsp-alert is-ok" role="status">
          <CheckCircle2 size={15} aria-hidden="true" /> <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="wsp-alert is-error" role="alert">
          <XCircle size={15} aria-hidden="true" /> <span>{error}</span>
        </div>
      )}

      <div className="wsp-studio-grid">
        {/* LEFT RAIL: Conversational Designer + Saved Workflows + smass Catalog */}
        <aside className="wsp-left-col">
          {/* 1. Chat-First Workflow Designer */}
          <section className="wsp-card wsp-chat-card" aria-label="Chat Workflow Designer">
            <div className="wsp-card-head">
              <div className="wsp-chat-title">
                <span className="wsp-chat-icon"><Bot size={15} aria-hidden="true" /></span>
                <div>
                  <h2>Design with Chat</h2>
                  <span className="wsp-chat-sub">Compiles to <code>{SFIELD_WORKFLOW_GRAMMAR_VERSION}</code></span>
                </div>
              </div>
              <span className="wsp-grammar-chip is-valid">
                <Braces size={11} aria-hidden="true" /> Grammar-Locked
              </span>
            </div>

            <div className="wsp-chat-thread" ref={chatScrollRef}>
              {messages.map((m) => (
                <div key={m.id} className={`wsp-msg is-${m.role}`}>
                  <div className="wsp-msg-bubble">{renderFormattedInline(m.text)}</div>
                  {m.meta && (
                    <div className="wsp-msg-meta">
                      <span>{m.meta.source === "copilot_llm" ? "Copilot LLM" : "Grammar Synthesizer"}</span>
                      <span>·</span>
                      <span className={m.meta.grammarValid ? "is-ok" : "is-bad"}>
                        {m.meta.grammarVersion} {m.meta.grammarValid ? "✓" : "✕"}
                      </span>
                      <span>·</span>
                      <span>{m.meta.stepCount} step(s)</span>
                    </div>
                  )}
                </div>
              ))}
              {chatBusy && (
                <div className="wsp-msg is-assistant">
                  <div className="wsp-msg-bubble is-thinking">Compiling workflow against {SFIELD_WORKFLOW_GRAMMAR_VERSION}…</div>
                </div>
              )}
            </div>

            <div className="wsp-starter-chips">
              {STARTER_CHIPS.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  className={`wsp-chip kind-${chip.kind}`}
                  disabled={chatBusy}
                  onClick={() => void sendChat(chip.prompt)}
                >
                  <Sparkles size={11} aria-hidden="true" /> {chip.label}
                </button>
              ))}
            </div>

            <form
              className="wsp-chat-form"
              onSubmit={(e) => {
                e.preventDefault();
                void sendChat();
              }}
            >
              <textarea
                rows={2}
                value={chatInput}
                placeholder='Ask to build or edit a workflow (e.g. "Add equityAllocationPct field" or "Build vendor onboarding with 4-eyes HITL > $10k")…'
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendChat();
                  }
                }}
              />
              <button type="submit" className="wsp-send-btn" disabled={chatBusy || chatInput.trim().length < 2} aria-label="Send workflow prompt">
                <Send size={14} aria-hidden="true" />
              </button>
            </form>
          </section>

          {/* 2. Saved sfield Workflows Catalog */}
          <section className="wsp-card">
            <div className="wsp-card-head">
              <h2>sfield Workflows ({filteredDefs.length})</h2>
              <div className="wsp-btn-row">
                <button
                  type="button"
                  className="wsp-small-btn"
                  onClick={() => {
                    const created = makeNewDataPipeline(sources[0]?.ref);
                    setSelectedId(created.id);
                    syncDraft(created);
                    setLastPipelineRun(null);
                    setLastInteractiveRun(null);
                    setNotice("Created blank ETL Data Pipeline draft.");
                  }}
                >
                  <Plus size={12} aria-hidden="true" /> ETL
                </button>
                <button
                  type="button"
                  className="wsp-small-btn"
                  onClick={() => {
                    const created = makeNewInteractiveWorkflow();
                    setSelectedId(created.id);
                    syncDraft(created);
                    setLastPipelineRun(null);
                    setLastInteractiveRun(null);
                    setNotice("Created blank Interactive HITL workflow draft.");
                  }}
                >
                  <Plus size={12} aria-hidden="true" /> HITL
                </button>
              </div>
            </div>

            <div className="wsp-list">
              {filteredDefs.map((wf) => {
                const etl = isDataPipeline(wf);
                return (
                  <button
                    key={wf.id}
                    type="button"
                    className={"wsp-list-item" + (selectedId === wf.id ? " is-selected" : "")}
                    onClick={() => selectDef(wf)}
                  >
                    <div className="wsp-list-top">
                      <strong>{wf.name}</strong>
                      <span className={etl ? "wsp-smass-pill" : "wsp-hitl-pill"}>
                        {etl ? (wf.exposeToSmass ? "smass ETL" : "ETL") : "HITL"}
                      </span>
                    </div>
                    <code>{etl ? `workflow.${wf.id}@${wf.version}` : `"${wf.triggerPhrases[0] ?? wf.id}"`}</code>
                    <span className="wsp-list-meta">{wf.domain} · {wf.steps.length} step(s)</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. Live in smass Catalog Bridge */}
          <section className="wsp-card wsp-smass-bridge">
            <div className="wsp-card-head">
              <h2><Layers size={15} aria-hidden="true" /> Live in smass ({exposedTools.length})</h2>
              <a href={adminPaths.dataModels} className="wsp-bridge-link">
                Data Models <ArrowRight size={13} aria-hidden="true" />
              </a>
            </div>
            <div className="wsp-exposed-list">
              {exposedTools.map((t) => {
                const count = Object.keys((t.outputs as { properties?: Record<string, unknown> })?.properties ?? {}).length;
                return (
                  <div key={t.ref} className="wsp-exposed-item">
                    <code>{t.ref}</code>
                    <span>{count} field(s)</span>
                  </div>
                );
              })}
            </div>
          </section>
        </aside>

        {/* RIGHT WORKBENCH: Visual DAG + Step Editor + Formal JSON Grammar */}
        {draft && (
          <section className="wsp-workbench" aria-label="Active workflow workbench">
            {/* Workbench Header & Toolbar */}
            <div className="wsp-card wsp-wb-header">
              <div className="wsp-wb-top">
                <div className="wsp-wb-title-block">
                  <div className="wsp-wb-badges">
                    <span className={draftIsEtl ? "wsp-smass-pill" : "wsp-hitl-pill"}>
                      {draftIsEtl ? "Data Pipeline → smass" : "Interactive HITL"}
                    </span>
                    <code className="wsp-ref-pill">workflow.{draft.id}@{draft.version || "1.0.0"}</code>
                    <span className={`wsp-grammar-chip ${liveGrammarCheck.valid ? "is-valid" : "is-invalid"}`}>
                      {liveGrammarCheck.valid ? (
                        <><CheckCircle2 size={11} aria-hidden="true" /> {SFIELD_WORKFLOW_GRAMMAR_VERSION} valid</>
                      ) : (
                        <><XCircle size={11} aria-hidden="true" /> {liveGrammarCheck.issues.length} grammar issue(s)</>
                      )}
                    </span>
                  </div>
                  <h2>{draft.name || "Untitled Workflow"}</h2>
                  <p className="wsp-muted">{draft.description}</p>
                </div>

                <div className="wsp-run-controls">
                  {draftIsEtl && (
                    <select aria-label="Test customer persona" value={personaId} onChange={(e) => setPersonaId(e.target.value)}>
                      <option value="demo-learner">Persona: Alice Morgan</option>
                      <option value="demo-returning">Persona: Jordan Lee</option>
                      <option value="demo-new-account">Persona: Marcus Reed</option>
                    </select>
                  )}
                  <button type="button" className="wsp-small-btn" disabled={saving} onClick={() => void saveDraft()}>
                    <Save size={13} aria-hidden="true" /> {saving ? "Saving…" : "Save to sfield"}
                  </button>
                  <button type="button" className="wsp-small-btn is-primary" disabled={running} onClick={() => void runActiveWorkflow()}>
                    <Play size={13} aria-hidden="true" />{" "}
                    {running ? "Running…" : draftIsEtl ? "Run & Inspect Live" : "Test Launch"}
                  </button>
                </div>
              </div>

              <div className="wsp-subtabs" role="tablist" aria-label="Workflow editor view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={workbenchTab === "dag"}
                  className={workbenchTab === "dag" ? "is-active" : ""}
                  onClick={() => setWorkbenchTab("dag")}
                >
                  <GitBranch size={14} aria-hidden="true" /> Visual DAG ({draft.steps.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={workbenchTab === "steps"}
                  className={workbenchTab === "steps" ? "is-active" : ""}
                  onClick={() => setWorkbenchTab("steps")}
                >
                  <SlidersHorizontal size={14} aria-hidden="true" /> Step Editor
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={workbenchTab === "grammar"}
                  className={workbenchTab === "grammar" ? "is-active" : ""}
                  onClick={() => setWorkbenchTab("grammar")}
                >
                  <Code2 size={14} aria-hidden="true" /> JSON Grammar ({SFIELD_WORKFLOW_GRAMMAR_VERSION})
                </button>
              </div>
            </div>

            {/* SUB-TAB 1: VISUAL DAG */}
            {workbenchTab === "dag" && (
              <div className="wsp-card wsp-dag-stage">
                <div className="wsp-dag-trigger-bar">
                  <span className="wsp-node-badge">TRIGGER</span>
                  <strong>{draft.name}</strong>
                  <div className="wsp-trigger-phrases">
                    {draft.triggerPhrases.map((p) => (
                      <code key={p}>"{p}"</code>
                    ))}
                  </div>
                </div>

                <div className="wsp-dag-flow" role="list" aria-label="Declarative workflow DAG">
                  {draft.steps.map((step, idx) => {
                    const meta = stepMeta(step);
                    const runStep = activeStepRuns.get(step.id);
                    return (
                      <div key={`${step.id}_${idx}`} className="wsp-dag-row" role="listitem">
                        <div className="wsp-dag-connector">
                          <span className="wsp-dag-line" />
                          {step.when && (
                            <div className="wsp-cond-pill">
                              <span>
                                IF{" "}
                                <code>
                                  {step.when.field} {step.when.op}
                                  {step.when.value !== undefined ? ` ${String(step.when.value)}` : ""}
                                </code>
                              </span>
                              <span className="is-true">TRUE → Execute</span>
                              <span className="is-false">FALSE → Skip</span>
                            </div>
                          )}
                        </div>

                        <div className={`wsp-dag-node tone-${meta.tone}${runStep ? ` status-${runStep.status}` : ""}`}>
                          <div className="wsp-dag-node-top">
                            <span className="wsp-step-index">#{idx + 1}</span>
                            <span className={`wsp-dag-badge tone-${meta.tone}`}>{meta.badge}</span>
                            <code className="wsp-dag-id">{step.id}</code>
                            {runStep && <span className={`wsp-run-pill status-${runStep.status}`}>{runStep.status}</span>}
                          </div>
                          <strong>{step.title}</strong>
                          <p className="wsp-dag-summary">{meta.summary}</p>
                          {step.type === "transform_data" && (
                            <div className="wsp-dag-field-pills">
                              {step.mappings.map((m) => (
                                <span key={m.targetKey} className="wsp-field-pill">
                                  <code>{m.targetKey}</code>
                                  <small>{m.type}</small>
                                </span>
                              ))}
                            </div>
                          )}
                          {step.type === "hitl_approval" && (
                            <div className="wsp-dag-field-pills">
                              <span className="wsp-field-pill is-risk">
                                <ShieldCheck size={11} aria-hidden="true" /> {(step.riskLevel ?? "high").toUpperCase()} Risk
                              </span>
                              <span className="wsp-field-pill">
                                {step.dualControl ? "4-Eyes Dual-Control" : "Single Approver"}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {draft.exposeToSmass && (
                    <div className="wsp-dag-row" role="listitem">
                      <div className="wsp-dag-connector">
                        <span className="wsp-dag-line" />
                      </div>
                      <div className="wsp-dag-node tone-smass">
                        <div className="wsp-dag-node-top">
                          <span className="wsp-dag-badge tone-smass">SMASS SOURCE OUTPUT</span>
                          <code className="wsp-dag-id">workflow.{draft.id}@{draft.version || "1.0.0"}</code>
                        </div>
                        <strong>Published to smass Virtual Data Models</strong>
                        <p className="wsp-dag-summary">
                          {totalOutputFields} typed output field(s) automatically consumable by smass models and sphoton UI Studio.
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Live Pipeline Execution Output */}
                {lastPipelineRun && (
                  <div className="wsp-live-result">
                    <div className="wsp-card-head">
                      <div>
                        <span className="wsp-step-kicker">Live sfield Execution → smass Output Payload</span>
                        <h3>{lastPipelineRun.toolRef} ({lastPipelineRun.durationMs}ms)</h3>
                      </div>
                      <span className="wsp-smass-pill">run: {lastPipelineRun.run.runId}</span>
                    </div>

                    <div className="wsp-output-kpis">
                      {Object.entries(lastPipelineRun.output).map(([k, v]) => (
                        <div key={k} className="wsp-output-kpi">
                          <span>{k}</span>
                          <strong>{typeof v === "number" ? v.toLocaleString("en-US") : String(v)}</strong>
                        </div>
                      ))}
                    </div>

                    <div className="wsp-trace-grid">
                      {lastPipelineRun.run.steps.map((s) => (
                        <details key={s.stepId} className="wsp-trace-step">
                          <summary>
                            <code>{s.stepId}</code> ({s.type}) · <strong>{s.status}</strong> — {s.summary ?? "ok"}
                          </summary>
                          <pre>{JSON.stringify(s.outputPreview ?? {}, null, 2)}</pre>
                        </details>
                      ))}
                    </div>
                  </div>
                )}

                {/* Live Interactive HITL Launch Result */}
                {lastInteractiveRun && (
                  <div className="wsp-live-result">
                    <div className="wsp-card-head">
                      <div>
                        <span className="wsp-step-kicker">Live Durable Workflow Run Started</span>
                        <h3>Run ID: {lastInteractiveRun.runId}</h3>
                      </div>
                      <span className="wsp-hitl-pill">{lastInteractiveRun.status}</span>
                    </div>
                    <p className="wsp-muted">
                      Active step index: <strong>#{lastInteractiveRun.currentStepIndex + 1}</strong> · Domain:{" "}
                      <strong>{lastInteractiveRun.domain}</strong> · Try typing{" "}
                      <code>"{draft.triggerPhrases[0] ?? draft.id}"</code> in Chat to drive this workflow interactively.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* SUB-TAB 2: STEP EDITOR */}
            {workbenchTab === "steps" && (
              <>
                <div className="wsp-card">
                  <div className="wsp-meta-grid">
                    <label>
                      <span>Workflow Name</span>
                      <input value={draft.name} onChange={(e) => syncDraft({ ...draft, name: e.target.value })} />
                    </label>
                    <label>
                      <span>Workflow ID</span>
                      <input
                        value={draft.id}
                        onChange={(e) => syncDraft({ ...draft, id: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") })}
                      />
                    </label>
                    <label>
                      <span>Workflow Mode</span>
                      <select
                        value={draft.mode ?? (draftIsEtl ? "data_pipeline" : "interactive")}
                        onChange={(e) => {
                          const mode = e.target.value as "data_pipeline" | "interactive";
                          syncDraft({ ...draft, mode, exposeToSmass: mode === "data_pipeline" ? true : draft.exposeToSmass });
                        }}
                      >
                        <option value="data_pipeline">Data Pipeline (ETL for smass)</option>
                        <option value="interactive">Interactive HITL Workflow</option>
                      </select>
                    </label>
                    <label>
                      <span>Domain</span>
                      <select
                        value={draft.domain}
                        onChange={(e) => syncDraft({ ...draft, domain: e.target.value as WorkflowDefinition["domain"] })}
                      >
                        <option value="wealth">Wealth Advisory</option>
                        <option value="operations">IT Ops &amp; SRE</option>
                        <option value="sales">Sales &amp; RevOps</option>
                        <option value="general">General</option>
                      </select>
                    </label>
                    <label className="wsp-span-2">
                      <span>Trigger Phrases (comma-separated)</span>
                      <input
                        value={draft.triggerPhrases.join(", ")}
                        onChange={(e) =>
                          syncDraft({
                            ...draft,
                            triggerPhrases: e.target.value
                              .split(",")
                              .map((s) => s.trim())
                              .filter(Boolean),
                          })
                        }
                      />
                    </label>
                    <label className="wsp-checkbox-field wsp-span-2">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.exposeToSmass)}
                        onChange={(e) => syncDraft({ ...draft, exposeToSmass: e.target.checked })}
                      />
                      <span>
                        Expose to <strong>smass Data Models</strong> as live read source{" "}
                        <code>workflow.{draft.id}@{draft.version || "1.0.0"}</code>
                      </span>
                    </label>
                  </div>
                </div>

                <div className="wsp-card">
                  <div className="wsp-card-head">
                    <h2>Steps ({draft.steps.length})</h2>
                    <div className="wsp-btn-row">
                      <button type="button" className="wsp-small-btn" onClick={() => addStep("extract_source")}>
                        <Plus size={12} /> Extract
                      </button>
                      <button type="button" className="wsp-small-btn" onClick={() => addStep("transform_data")}>
                        <Sparkles size={12} /> Transform
                      </button>
                      <button type="button" className="wsp-small-btn" onClick={() => addStep("collect_input")}>
                        <Plus size={12} /> Form Input
                      </button>
                      <button type="button" className="wsp-small-btn" onClick={() => addStep("hitl_approval")}>
                        <ShieldCheck size={12} /> HITL Gate
                      </button>
                      <button type="button" className="wsp-small-btn" onClick={() => addStep("async_job")}>
                        <Plus size={12} /> Async Job
                      </button>
                    </div>
                  </div>

                  <div className="wsp-steps-list">
                    {draft.steps.map((step, sIdx) => {
                      const meta = stepMeta(step);
                      return (
                        <div key={`${step.id}_${sIdx}`} className={`wsp-step-box tone-${meta.tone}`}>
                          <div className="wsp-step-top">
                            <span className={`wsp-dag-badge tone-${meta.tone}`}>
                              #{sIdx + 1} {meta.badge}
                            </span>
                            <input
                              className="wsp-step-title-input"
                              value={step.title}
                              onChange={(e) => updateStep(sIdx, { ...step, title: e.target.value })}
                            />
                            <div className="wsp-step-actions">
                              <button type="button" className="wsp-icon-btn" title="Move up" disabled={sIdx === 0} onClick={() => moveStep(sIdx, -1)}>
                                <ArrowUp size={13} />
                              </button>
                              <button
                                type="button"
                                className="wsp-icon-btn"
                                title="Move down"
                                disabled={sIdx === draft.steps.length - 1}
                                onClick={() => moveStep(sIdx, 1)}
                              >
                                <ArrowDown size={13} />
                              </button>
                              <button
                                type="button"
                                className="wsp-icon-btn is-danger"
                                title="Remove step"
                                disabled={draft.steps.length <= 1}
                                onClick={() => removeStep(sIdx)}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>

                          {step.type === "extract_source" && (
                            <>
                              <div className="wsp-extract-grid">
                                <label>
                                  <span>sfield Read Source Tool</span>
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
                                  <span>Output Alias (used in Transform formulas)</span>
                                  <input
                                    value={step.outputAlias}
                                    onChange={(e) =>
                                      updateStep(sIdx, { ...step, outputAlias: e.target.value.replace(/[^a-zA-Z0-9_]/g, "") })
                                    }
                                  />
                                </label>
                              </div>
                              {(() => {
                                const toolMeta = sources.find((t) => t.ref === step.toolRef);
                                return toolMeta && toolMeta.outputKeys.length > 0 ? (
                                  <div className="wsp-key-hints">
                                    <span>Extracted paths:</span>
                                    {toolMeta.outputKeys.slice(0, 8).map((k) => (
                                      <code key={k}>{step.outputAlias}.{k}</code>
                                    ))}
                                  </div>
                                ) : null;
                              })()}
                            </>
                          )}

                          {step.type === "transform_data" && (
                            <div className="wsp-mapping-table">
                              <div className="wsp-mapping-head">
                                <span>Target Key</span>
                                <span>Label</span>
                                <span>Type</span>
                                <span>Source Path or Formula Expression</span>
                                <span />
                              </div>
                              {step.mappings.map((m, mIdx) => {
                                const isExpr = Boolean(m.expression);
                                return (
                                  <div key={mIdx} className="wsp-mapping-row">
                                    <input
                                      placeholder="fieldName"
                                      value={m.targetKey}
                                      onChange={(e) => {
                                        const next = step.mappings.slice();
                                        next[mIdx] = { ...m, targetKey: e.target.value.replace(/[^a-zA-Z0-9_]/g, "") };
                                        updateStep(sIdx, { ...step, mappings: next });
                                      }}
                                    />
                                    <input
                                      placeholder="Display Label"
                                      value={m.label}
                                      onChange={(e) => {
                                        const next = step.mappings.slice();
                                        next[mIdx] = { ...m, label: e.target.value };
                                        updateStep(sIdx, { ...step, mappings: next });
                                      }}
                                    />
                                    <select
                                      value={m.type}
                                      onChange={(e) => {
                                        const next = step.mappings.slice();
                                        next[mIdx] = { ...m, type: e.target.value as WorkflowTransformMapping["type"] };
                                        updateStep(sIdx, { ...step, mappings: next });
                                      }}
                                    >
                                      <option value="number">number</option>
                                      <option value="string">string</option>
                                      <option value="boolean">boolean</option>
                                    </select>
                                    <input
                                      placeholder="e.g. round(portfolio.cashCents / 100) or goal.name"
                                      value={m.expression ?? m.sourcePath ?? ""}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        const looksLikeFormula = /[()+\-*/]/.test(val);
                                        const next = step.mappings.slice();
                                        next[mIdx] = looksLikeFormula || isExpr
                                          ? { targetKey: m.targetKey, label: m.label, type: m.type, expression: val }
                                          : { targetKey: m.targetKey, label: m.label, type: m.type, sourcePath: val };
                                        updateStep(sIdx, { ...step, mappings: next });
                                      }}
                                    />
                                    <button
                                      type="button"
                                      className="wsp-icon-btn is-danger"
                                      title="Remove field"
                                      disabled={step.mappings.length <= 1}
                                      onClick={() => updateStep(sIdx, { ...step, mappings: step.mappings.filter((_, i) => i !== mIdx) })}
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  </div>
                                );
                              })}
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
                                <Plus size={12} /> Add Output Field
                              </button>
                            </div>
                          )}

                          {step.type === "hitl_approval" && (
                            <div className="wsp-extract-grid">
                              <label>
                                <span>Risk Level</span>
                                <select
                                  value={step.riskLevel ?? "high"}
                                  onChange={(e) => updateStep(sIdx, { ...step, riskLevel: e.target.value as "low" | "medium" | "high" })}
                                >
                                  <option value="low">Low</option>
                                  <option value="medium">Medium</option>
                                  <option value="high">High</option>
                                </select>
                              </label>
                              <label>
                                <span>Approval Title Template</span>
                                <input
                                  value={step.approvalTitleTemplate}
                                  onChange={(e) => updateStep(sIdx, { ...step, approvalTitleTemplate: e.target.value })}
                                />
                              </label>
                              <label className="wsp-checkbox-field">
                                <input
                                  type="checkbox"
                                  checked={Boolean(step.dualControl)}
                                  onChange={(e) => updateStep(sIdx, { ...step, dualControl: e.target.checked })}
                                />
                                <span>Require 4-Eyes Dual-Control (2 distinct approvers)</span>
                              </label>
                            </div>
                          )}

                          {step.type !== "extract_source" && step.type !== "transform_data" && step.type !== "hitl_approval" && (
                            <p className="wsp-muted">
                              {meta.summary} · Edit full properties anytime via <strong>Design with Chat</strong> or the{" "}
                              <strong>JSON Grammar</strong> tab.
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* SUB-TAB 3: FORMAL JSON GRAMMAR */}
            {workbenchTab === "grammar" && (
              <div className="wsp-card wsp-grammar-card">
                <div className="wsp-card-head">
                  <div>
                    <span className="wsp-step-kicker">Declarative Workflow Specification · Draft 2020-12 JSON Schema</span>
                    <h2>{SFIELD_WORKFLOW_GRAMMAR_VERSION} Grammar Editor</h2>
                  </div>
                  <div className="wsp-btn-row">
                    <button
                      type="button"
                      className="wsp-small-btn"
                      onClick={() => {
                        if (liveGrammarCheck.parsed) {
                          setJsonText(JSON.stringify(liveGrammarCheck.parsed, null, 2));
                        }
                      }}
                      disabled={!liveGrammarCheck.valid}
                    >
                      Format JSON
                    </button>
                    <button
                      type="button"
                      className="wsp-small-btn"
                      onClick={() => copyToClipboard(jsonText, "workflow JSON")}
                    >
                      <Copy size={12} aria-hidden="true" /> Copy JSON
                    </button>
                    <button
                      type="button"
                      className="wsp-small-btn"
                      onClick={() => setShowSchemaSpec((v) => !v)}
                    >
                      <FileCode2 size={12} aria-hidden="true" /> {showSchemaSpec ? "Hide Schema Spec" : "View JSON Schema Spec"}
                    </button>
                    <button
                      type="button"
                      className="wsp-small-btn is-primary"
                      disabled={!liveGrammarCheck.valid || !liveGrammarCheck.parsed}
                      onClick={() => {
                        if (liveGrammarCheck.parsed) {
                          syncDraft(liveGrammarCheck.parsed);
                          setWorkbenchTab("dag");
                          setNotice("Applied validated sfield.workflow.v1 JSON to Visual DAG.");
                        }
                      }}
                    >
                      <CheckCircle2 size={12} aria-hidden="true" /> Apply to Visual DAG
                    </button>
                  </div>
                </div>

                {/* Live Grammar Validation Banner */}
                <div className={`wsp-grammar-status ${liveGrammarCheck.valid ? "is-valid" : "is-invalid"}`}>
                  {liveGrammarCheck.valid ? (
                    <>
                      <CheckCircle2 size={15} aria-hidden="true" />
                      <span>
                        Valid <code>{SFIELD_WORKFLOW_GRAMMAR_VERSION}</code> workflow —{" "}
                        <strong>{liveGrammarCheck.parsed?.steps.length ?? 0}</strong> step(s) verified.
                      </span>
                    </>
                  ) : (
                    <div>
                      <div className="wsp-grammar-err-head">
                        <XCircle size={15} aria-hidden="true" />
                        <strong>{liveGrammarCheck.issues.length} Grammar Violation(s)</strong>
                      </div>
                      <ul className="wsp-grammar-issues">
                        {liveGrammarCheck.issues.map((issue, idx) => (
                          <li key={idx}>
                            <code>{issue.path}</code> — {issue.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <textarea
                  className="wsp-json-editor"
                  aria-label="Workflow JSON Grammar Editor"
                  spellCheck={false}
                  value={jsonText}
                  onChange={(e) => {
                    const nextText = e.target.value;
                    setJsonText(nextText);
                    try {
                      const raw = JSON.parse(nextText);
                      const checked = validateWorkflowGrammar(raw);
                      if (checked.valid && checked.workflow) {
                        setDraft(checked.workflow);
                      }
                    } catch {
                      // Wait until user finishes valid JSON
                    }
                  }}
                />

                {showSchemaSpec && (
                  <div className="wsp-schema-drawer">
                    <div className="wsp-card-head">
                      <div>
                        <span className="wsp-step-kicker">Formal Machine-Readable Contract</span>
                        <h3>{SFIELD_WORKFLOW_GRAMMAR_VERSION} JSON Schema (GET /api/admin/workflow-grammar)</h3>
                      </div>
                      <button
                        type="button"
                        className="wsp-small-btn"
                        onClick={() => copyToClipboard(grammarSchemaJson, "JSON Schema")}
                      >
                        <Copy size={12} aria-hidden="true" /> Copy Schema
                      </button>
                    </div>
                    <pre className="wsp-schema-pre">{grammarSchemaJson}</pre>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
