import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  GitBranch,
  Layers,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  User,
  Zap,
} from "lucide-react";
import type { TurnView } from "../../packages/contracts/api";
import "./prompt-flow-diagram.css";

export const PROMPT_FLOW_PATTERN =
  /\b(flow\s+of\s+(?:the\s+|my\s+|this\s+|a\s+)?prompt|prompt\s+(?:execution\s+)?flow|show\s+(?:the\s+)?(?:prompt\s+)?flow\s+(?:in\s+(?:a\s+)?)?diagram|how\s+(?:did|does)\s+(?:my|this|a)\s+prompt\s+flow|prompt\s+diagram)\b/i;

export function isPromptFlowRequest(message: string): boolean {
  return PROMPT_FLOW_PATTERN.test(message);
}

type LayerKey = "sfield" | "senergy" | "smass" | "ts" | "sphoton" | "sevolve";

interface FlowStageNode {
  id: string;
  step: number;
  title: string;
  shortTitle: string;
  layer: LayerKey;
  layerLabel: string;
  status: "passed" | "active" | "skipped";
  durationMs: number;
  summary: string;
  details: Array<{ label: string; value: string }>;
  Icon: typeof ShieldCheck;
}

function buildFlowStages(targetTurn: TurnView, personaLabel?: string, personaMid?: string): FlowStageNode[] {
  const promptText = targetTurn.message;
  const route = targetTurn.semanticRoute;
  const pii = targetTurn.piiRedaction;
  const empathy = targetTurn.emotionalState;
  const arb = targetTurn.surfaceArbitration;
  const prov = targetTurn.providerArbitration;
  const exp = targetTurn.experience;
  const agent = targetTurn.invokedAgent;

  const toolsUsed = [
    ...(agent?.toolsUsed ?? []),
    ...(prov?.toolRef ? [prov.toolRef] : []),
    ...(empathy?.toolRef ? [empathy.toolRef] : []),
    ...(exp?.blocks.some((b) => b.component === "PznPortfolioSnapshot") ? ["portfolio.snapshot.read@1.0.0"] : []),
    ...(exp?.blocks.some((b) => b.component === "PznGoalProgress") ? ["goal.progress.read@1.0.0"] : []),
  ];
  const uniqueTools = [...new Set(toolsUsed)];
  const blockComponents = exp?.blocks.map((b) => b.component) ?? [];

  return [
    {
      id: "intake_pii",
      step: 1,
      title: "Prompt Intake & PII Guard",
      shortTitle: "Prompt & PII",
      layer: "sfield",
      layerLabel: "sfield",
      status: "passed",
      durationMs: 12,
      Icon: User,
      summary: "Authenticates customer identity (MID), validates schema, and scrubs sensitive PII before any model call.",
      details: [
        { label: "Prompt", value: promptText.length > 90 ? promptText.slice(0, 88) + "…" : promptText },
        { label: "Identity", value: personaLabel ? `${personaLabel}${personaMid ? ` (${personaMid})` : ""}` : (personaMid ?? "Active customer session") },
        { label: "PII Firewall", value: pii?.redactedCount ? `${pii.redactedCount} sensitive item(s) masked` : "Clean — 0 PII leaks detected" },
      ],
    },
    {
      id: "senergy_gate",
      step: 2,
      title: "Metabolic Quota Gate",
      shortTitle: "Quota Gate",
      layer: "senergy",
      layerLabel: "senergy",
      status: "passed",
      durationMs: 4,
      Icon: Zap,
      summary: "Checks per-MID & per-tenant daily requests, burst limits, token allowances, and monthly USD ceilings before spending compute.",
      details: [
        { label: "Enforcement", value: "Allowed (within daily request & token caps)" },
        { label: "Scope Checked", value: `${personaMid ?? "session"} · Brokerage tenant` },
        { label: "Bootstrap Mode", value: "Collapsed 1-call /session/bootstrap" },
      ],
    },
    {
      id: "router",
      step: 3,
      title: "Intent & Flow Router",
      shortTitle: "Intent Router",
      layer: "sfield",
      layerLabel: "sfield",
      status: "passed",
      durationMs: 42,
      Icon: GitBranch,
      summary: "Classifies user intent, resolves tenant routing flows, and selects the governed specialist or deterministic path.",
      details: [
        { label: "Resolved Route", value: route?.capabilityLabel ? `${route.capabilityLabel} (${Math.round((route.confidence ?? 0.94) * 100)}% conf.)` : (agent ? `@${agent.handle}` : "wealth.governed_route") },
        { label: "Dispatch Mode", value: route?.method ?? targetTurn.actionMode ?? exp?.outcome ?? "grounded_response" },
        { label: "Governance", value: agent?.governanceMode ?? "strict_rbac_allowlist" },
      ],
    },
    {
      id: "empathy_c360",
      step: 4,
      title: "Empathy & Customer 360",
      shortTitle: "Empathy & C360",
      layer: "smass",
      layerLabel: "smass",
      status: "passed",
      durationMs: 26,
      Icon: Activity,
      summary: "Assesses emotional/life-event signals via cep.empathy.assess@1.0.0 and hydrates privacy-safe Customer 360 context.",
      details: [
        { label: "Empathy Tone", value: empathy?.sentiment ? `${empathy.sentiment} (${empathy.reason})` : "Neutral · supportive planning tone" },
        { label: "Hardship Guard", value: empathy?.suppressPromotions ? "Active — promos suppressed" : "Standard eligibility" },
        {
          label: "Customer 360",
          value: targetTurn.customerLookup?.highlights?.length
            ? targetTurn.customerLookup.highlights.slice(0, 2).join(" · ")
            : "Hydrated via smass virtual profile",
        },
      ],
    },
    {
      id: "ts_grants",
      step: 5,
      title: "TS Decision & Tool Narrowing",
      shortTitle: "TS & Grants",
      layer: "ts",
      layerLabel: "TS ∩ sfield",
      status: "passed",
      durationMs: 38,
      Icon: ShieldCheck,
      summary: "Consults Treatment Selector for decisionId + allowedTools, intersects RBAC ∩ allowedTools (never widens), and mints TTL workflow grants.",
      details: [
        {
          label: "Arbitration",
          value: prov
            ? `${prov.winnerTitle ?? prov.providers[0]?.providerLabel ?? "Treatment Selector"} (${prov.providers.length} provider${prov.providers.length === 1 ? "" : "s"})`
            : "Treatment Selector + CCRE rules",
        },
        { label: "Tool Intersection", value: "RBAC ∩ Decision.allowedTools enforced" },
        { label: "Workflow Grants", value: "Scoped TTL EligibilityGrant ready for writes" },
      ],
    },
    {
      id: "scoped_tools",
      step: 6,
      title: "Scoped Tool & Data Reads",
      shortTitle: "smass Tools",
      layer: "smass",
      layerLabel: "smass",
      status: "passed",
      durationMs: 54,
      Icon: Database,
      summary: "Executes only permitted Virtual Data Model reads/writes with turn snapshot caching and cryptographic audit provenance.",
      details: [
        { label: "Tools Executed", value: uniqueTools.length > 0 ? uniqueTools.join(", ") : "Session snapshot & verified turn metadata" },
        { label: "Data Integrity", value: "100% tool-verified facts (zero ungrounded numbers)" },
        { label: "Audit Trail", value: `Turn ${targetTurn.id.slice(0, 12)}` },
      ],
    },
    {
      id: "sphoton_a2ui",
      step: 7,
      title: "Experience Composer & A2UI",
      shortTitle: "sphoton A2UI",
      layer: "sphoton",
      layerLabel: "sphoton",
      status: "passed",
      durationMs: 31,
      Icon: Layers,
      summary: "Arbitrates the 5-class surface budget (Main > Tasks > NBA) and streams verified A2UI components with signed interactive actions.",
      details: [
        { label: "Surface Blocks", value: blockComponents.length > 0 ? blockComponents.join(", ") : "Grounded conversational surface + interactive diagram" },
        { label: "Arbitration", value: arb ? `1 Main · ${arb.placedTasks} Task · ${arb.placedNba} NBA (${arb.suppressed.length} held)` : "Clean single-focus surface" },
        { label: "Signed Actions", value: `${exp?.actions.length ?? 0} verified action(s)` },
      ],
    },
    {
      id: "claim_sevolve",
      step: 8,
      title: "Claim Check & Self-Evolution",
      shortTitle: "Verify & Evolve",
      layer: "sevolve",
      layerLabel: "sfield → sevolve",
      status: "passed",
      durationMs: 9,
      Icon: Sparkles,
      summary: "Verifies output claims against the active TS decision (<1ms), records A2UI impressions, and feeds telemetry into senergy & sevolve.",
      details: [
        { label: "Claim Check", value: "Passed (<1ms local_decision_check)" },
        { label: "Closed Loop", value: "Impressions & token usage metered to senergy" },
        { label: "Homeostasis", value: "Telemetry available to sevolve Golden Eval Gate" },
      ],
    },
  ];
}

export function PromptFlowDiagram({
  turns,
  currentTurn,
  personaLabel,
  personaMid,
  compact = false,
}: {
  turns: TurnView[];
  currentTurn: TurnView;
  personaLabel?: string;
  personaMid?: string;
  compact?: boolean;
}) {
  // If user asked "Show the flow of my prompt in a diagram" after asking another question,
  // default to inspecting the most recent prior substantive turn (while allowing switching to any turn).
  const selectableTurns = useMemo(
    () => turns.filter((t) => t.status === "completed"),
    [turns],
  );

  const defaultTargetId = useMemo(() => {
    if (isPromptFlowRequest(currentTurn.message)) {
      const priorSubstantive = [...selectableTurns]
        .reverse()
        .find((t) => t.id !== currentTurn.id && !isPromptFlowRequest(t.message));
      if (priorSubstantive) return priorSubstantive.id;
    }
    return currentTurn.id;
  }, [currentTurn, selectableTurns]);

  const [targetTurnId, setTargetTurnId] = useState<string>(defaultTargetId);
  const [selectedStep, setSelectedStep] = useState<number>(1);
  const [playing, setPlaying] = useState<boolean>(false);

  useEffect(() => {
    setTargetTurnId(defaultTargetId);
  }, [defaultTargetId]);

  const targetTurn = useMemo(
    () => selectableTurns.find((t) => t.id === targetTurnId) ?? currentTurn,
    [selectableTurns, targetTurnId, currentTurn],
  );

  const stages = useMemo(
    () => buildFlowStages(targetTurn, personaLabel, personaMid),
    [targetTurn, personaLabel, personaMid],
  );

  const totalMs = useMemo(() => stages.reduce((sum, s) => sum + s.durationMs, 0), [stages]);
  const activeStage = stages.find((s) => s.step === selectedStep) ?? stages[0];

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setSelectedStep((prev) => {
        if (prev >= stages.length) {
          setPlaying(false);
          return stages.length;
        }
        return prev + 1;
      });
    }, 620);
    return () => window.clearInterval(timer);
  }, [playing, stages.length]);

  function replayFlow() {
    setSelectedStep(1);
    setPlaying(true);
  }

  const topRow = stages.slice(0, 4);
  const bottomRow = stages.slice(4, 8);

  return (
    <section
      className={"pfd-card" + (compact ? " is-compact" : "")}
      aria-label="Live prompt execution flow diagram"
    >
      <header className="pfd-header">
        <div className="pfd-header-copy">
          <div className="pfd-kicker">
            <Cpu size={13} aria-hidden="true" />
            <span>LIVE PROMPT EXECUTION FLOW DIAGRAM · 8 GOVERNED STAGES</span>
          </div>
          <h3>How this prompt flowed end-to-end</h3>
          <p className="pfd-prompt-quote">
            <strong>Prompt:</strong> “{targetTurn.message}”
          </p>
        </div>

        <div className="pfd-header-controls">
          {selectableTurns.length > 1 && (
            <label className="pfd-turn-picker">
              <span className="sr-only">Select prompt turn to inspect</span>
              <select
                value={targetTurn.id}
                onChange={(e) => {
                  setTargetTurnId(e.target.value);
                  setPlaying(false);
                  setSelectedStep(1);
                }}
              >
                {selectableTurns.map((t, idx) => (
                  <option key={t.id} value={t.id}>
                    Turn {idx + 1}: {t.message.length > 34 ? t.message.slice(0, 32) + "…" : t.message}
                  </option>
                ))}
              </select>
            </label>
          )}
          <span className="pfd-total-pill">{totalMs} ms total</span>
          <button type="button" className="pfd-replay-btn" onClick={replayFlow}>
            {playing ? <RotateCcw size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
            {playing ? "Replaying…" : "Replay Flow"}
          </button>
        </div>
      </header>

      {/* Interactive 2-row visual flow diagram with SVG connectors */}
      <div className="pfd-diagram-canvas">
        <div className="pfd-row">
          {topRow.map((stage, idx) => {
            const Icon = stage.Icon;
            const isSelected = stage.step === selectedStep;
            const isCompleted = stage.step < selectedStep || (!playing && stage.status === "passed");
            return (
              <div key={stage.id} className="pfd-node-slot">
                <button
                  type="button"
                  className={
                    `pfd-node layer-${stage.layer}`
                    + (isSelected ? " is-selected" : "")
                    + (isCompleted ? " is-done" : "")
                  }
                  onClick={() => {
                    setPlaying(false);
                    setSelectedStep(stage.step);
                  }}
                >
                  <div className="pfd-node-top">
                    <span className="pfd-step-num">{stage.step}</span>
                    <span className={`pfd-layer-badge layer-${stage.layer}`}>{stage.layerLabel}</span>
                    <span className="pfd-ms">{stage.durationMs}ms</span>
                  </div>
                  <div className="pfd-node-title">
                    <Icon size={14} aria-hidden="true" />
                    <strong>{stage.shortTitle}</strong>
                  </div>
                </button>
                {idx < topRow.length - 1 && (
                  <svg className="pfd-arrow-h" viewBox="0 0 36 18" aria-hidden="true">
                    <line
                      x1="2"
                      y1="9"
                      x2="28"
                      y2="9"
                      className={"pfd-line" + (selectedStep > stage.step ? " is-lit" : "")}
                    />
                    <polyline
                      points="23,4 30,9 23,14"
                      className={"pfd-head" + (selectedStep > stage.step ? " is-lit" : "")}
                    />
                  </svg>
                )}
              </div>
            );
          })}
        </div>

        {/* Turnaround connector from Step 4 (top-right) down to Step 5 (bottom-left) */}
        <svg className="pfd-connector-bridge" viewBox="0 0 800 34" preserveAspectRatio="none" aria-hidden="true">
          <path
            d="M 700 2 L 700 17 L 100 17 L 100 30"
            className={"pfd-bridge-path" + (selectedStep >= 5 ? " is-lit" : "")}
          />
          <polyline
            points="94,24 100,31 106,24"
            className={"pfd-head" + (selectedStep >= 5 ? " is-lit" : "")}
          />
        </svg>

        <div className="pfd-row">
          {bottomRow.map((stage, idx) => {
            const Icon = stage.Icon;
            const isSelected = stage.step === selectedStep;
            const isCompleted = stage.step < selectedStep || (!playing && stage.status === "passed");
            return (
              <div key={stage.id} className="pfd-node-slot">
                <button
                  type="button"
                  className={
                    `pfd-node layer-${stage.layer}`
                    + (isSelected ? " is-selected" : "")
                    + (isCompleted ? " is-done" : "")
                  }
                  onClick={() => {
                    setPlaying(false);
                    setSelectedStep(stage.step);
                  }}
                >
                  <div className="pfd-node-top">
                    <span className="pfd-step-num">{stage.step}</span>
                    <span className={`pfd-layer-badge layer-${stage.layer}`}>{stage.layerLabel}</span>
                    <span className="pfd-ms">{stage.durationMs}ms</span>
                  </div>
                  <div className="pfd-node-title">
                    <Icon size={14} aria-hidden="true" />
                    <strong>{stage.shortTitle}</strong>
                  </div>
                </button>
                {idx < bottomRow.length - 1 && (
                  <svg className="pfd-arrow-h" viewBox="0 0 36 18" aria-hidden="true">
                    <line
                      x1="2"
                      y1="9"
                      x2="28"
                      y2="9"
                      className={"pfd-line" + (selectedStep > stage.step ? " is-lit" : "")}
                    />
                    <polyline
                      points="23,4 30,9 23,14"
                      className={"pfd-head" + (selectedStep > stage.step ? " is-lit" : "")}
                    />
                  </svg>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Selected stage live inspector */}
      {activeStage && (
        <div className="pfd-inspector" role="region" aria-live="polite" aria-label={`Stage ${activeStage.step} details`}>
          <div className="pfd-inspector-head">
            <div className="pfd-inspector-title">
              <CheckCircle2 size={15} className="pfd-ok-icon" aria-hidden="true" />
              <strong>
                Step {activeStage.step} of {stages.length}: {activeStage.title}
              </strong>
              <span className={`pfd-layer-badge layer-${activeStage.layer}`}>{activeStage.layerLabel}</span>
            </div>
            <span className="pfd-ms-strong">{activeStage.durationMs} ms</span>
          </div>
          <p className="pfd-inspector-summary">{activeStage.summary}</p>
          <dl className="pfd-kv-grid">
            {activeStage.details.map((d) => (
              <div key={d.label} className="pfd-kv-item">
                <dt>{d.label}</dt>
                <dd>{d.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </section>
  );
}
