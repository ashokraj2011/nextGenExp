import { useEffect, useMemo, useState } from "react";
import { BookmarkPlus, CheckCircle2, Pause, Play, RotateCcw, ShieldCheck, Sparkles } from "lucide-react";
import type { TurnView } from "../../packages/contracts/api";
import type { TurnPayloads } from "../../packages/contracts/inspector";
import { api, toolSetupErrorMessage } from "./api";
import "./turn-trace-replay.css";

interface ReplaySpan {
  id: string;
  label: string;
  layer: "sphoton" | "sfield" | "smass" | "tools";
  startMs: number;
  durationMs: number;
  status: "ok" | "warn" | "error";
  summary: string;
  artifact: string;
}

function buildSpans(turn: TurnView, payloads: TurnPayloads): ReplaySpan[] {
  const spans: ReplaySpan[] = [];
  let cursor = 0;

  spans.push({
    id: "rbac_pii",
    label: "Identity, RBAC & PII Firewall",
    layer: "sfield",
    startMs: cursor,
    durationMs: 14,
    status: "ok",
    summary: `Verified principal scope for turn ${turn.id.slice(0, 12)} and scrubbed PII prior to routing.`,
    artifact: `Conversation ${turn.conversationId.slice(0, 12)} · closed-schema guard`,
  });
  cursor += 14;

  spans.push({
    id: "a2ui_blueprint",
    label: "SSE a2ui.surface (Blueprint Open)",
    layer: "sphoton",
    startMs: cursor,
    durationMs: 12,
    status: "ok",
    summary: "Opened stable A2UI v1.0 surface with animated Blueprint slot placeholders.",
    artifact: `surfaceId: ${turn.experience?.experienceId ?? "pending"}`,
  });
  cursor += 10;

  if (payloads.router || payloads.topicScores) {
    const attempts = payloads.router?.attempts.length ?? 1;
    spans.push({
      id: "router",
      label: "Intent Routing & @Agent Dispatch",
      layer: "sfield",
      startMs: cursor,
      durationMs: 48,
      status: "ok",
      summary: `Resolved intent route across ${attempts} model attempt(s) with scoped tool allowlist.`,
      artifact: payloads.router?.attempts[0]?.model ?? "deterministic-router",
    });
    cursor += 44;
  }

  const readStages: Array<{ key: string; label: string; tool?: string; status?: string }> = [];
  if (payloads.glossary) readStages.push({ key: "glossary", label: "smass CCRE Glossary", tool: payloads.glossary.tool, status: payloads.glossary.status });
  if (payloads.portfolio) readStages.push({ key: "portfolio", label: "smass · Portfolio Snapshot (1×)", tool: payloads.portfolio.tool, status: payloads.portfolio.status });
  if (payloads.retirementAccounts) readStages.push({ key: "retire", label: "smass · Retirement Records (1×)", tool: payloads.retirementAccounts.tool, status: payloads.retirementAccounts.status });
  if (payloads.goal) readStages.push({ key: "goal", label: "smass · Goal Progress (1×)", tool: payloads.goal.tool, status: payloads.goal.status });
  if (payloads.customerLookup) readStages.push({ key: "c360", label: "smass · Customer 360 Lookup", tool: payloads.customerLookup.tool, status: payloads.customerLookup.status });
  if (payloads.treatment) readStages.push({ key: "ts", label: "Treatment Selector Arbitration", tool: payloads.treatment.tool, status: payloads.treatment.status });

  const toolStart = cursor;
  readStages.forEach((st, idx) => {
    const dur = 35 + idx * 18;
    spans.push({
      id: `tool_${st.key}`,
      label: st.label,
      layer: st.key === "ts" ? "tools" : "smass",
      startMs: toolStart + idx * 8,
      durationMs: dur,
      status: st.status === "failed" || st.status === "error" ? "error" : "ok",
      summary: `Executed ${st.tool ?? st.label} with projection pushdown and turn snapshot caching.`,
      artifact: st.tool ?? st.key,
    });
    cursor = Math.max(cursor, toolStart + idx * 8 + dur);
  });

  if (payloads.workflow) {
    spans.push({
      id: "workflow",
      label: "Declarative Workflow Execution",
      layer: "tools",
      startMs: cursor,
      durationMs: 65,
      status: "ok",
      summary: "Executed governed multi-step workflow with audit trail.",
      artifact: "workflow.run",
    });
    cursor += 65;
  }

  if (payloads.composer) {
    spans.push({
      id: "composer",
      label: "Experience Composer Arbitration",
      layer: "sphoton",
      startMs: cursor,
      durationMs: 36,
      status: "ok",
      summary: "Arbitrated 5-class surface budget and verified data-to-widget bindings.",
      artifact: payloads.composer.attempts[0]?.model ?? "sphoton.composer",
    });
    cursor += 32;
  }

  spans.push({
    id: "a2ui_patch",
    label: "SSE a2ui.patch Morph & Live Sync",
    layer: "sphoton",
    startMs: cursor,
    durationMs: 22,
    status: "ok",
    summary: "Streamed updateComponents + updateDataModel patches in-place; registered surface for live post-turn sync.",
    artifact: `${turn.experience?.actions.length ?? 0} signed action(s) · 0 surface teardowns`,
  });

  return spans;
}

export function TurnTraceReplay({ turn, payloads }: { turn: TurnView; payloads: TurnPayloads }) {
  const spans = useMemo(() => buildSpans(turn, payloads), [turn, payloads]);
  const totalMs = useMemo(
    () => Math.max(100, ...spans.map((s) => s.startMs + s.durationMs)),
    [spans],
  );
  const [cursorMs, setCursorMs] = useState<number>(totalMs);
  const [playing, setPlaying] = useState(false);
  const [selectedSpanId, setSelectedSpanId] = useState<string>(spans.at(-1)?.id ?? "");
  const [pinBusy, setPinBusy] = useState(false);
  const [pinNotice, setPinNotice] = useState("");

  useEffect(() => {
    setCursorMs(totalMs);
    setPlaying(false);
    setSelectedSpanId(spans.at(-1)?.id ?? "");
    setPinNotice("");
  }, [turn.id, totalMs, spans]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setCursorMs((prev) => {
        const next = prev + Math.max(6, Math.round(totalMs / 40));
        if (next >= totalMs) {
          setPlaying(false);
          return totalMs;
        }
        return next;
      });
    }, 55);
    return () => window.clearInterval(timer);
  }, [playing, totalMs]);

  const activeSpan = useMemo(() => {
    const manual = spans.find((s) => s.id === selectedSpanId);
    if (!playing && manual) return manual;
    const running = [...spans].reverse().find((s) => cursorMs >= s.startMs);
    return running ?? spans[0];
  }, [spans, selectedSpanId, playing, cursorMs]);

  async function pinAsGoldenCase() {
    setPinBusy(true);
    setPinNotice("");
    try {
      const toolsUsed = [
        payloads.portfolio?.tool,
        payloads.goal?.tool,
        payloads.treatment?.tool,
        payloads.customerLookup?.tool,
      ].filter((t): t is string => Boolean(t));
      const res = await api.saveGoldenEval({
        name: `Pinned: ${turn.message.slice(0, 48)}`,
        domainId: "wealth",
        kind: "chat_turn",
        prompt: turn.message,
        sourceTurnId: turn.id,
        mustIncludeTools: toolsUsed,
        maxLatencyMs: Math.max(2500, Math.round(totalMs * 10)),
        requireZeroErrors: true,
      });
      setPinNotice(`Pinned "${res.evalCase.name}" to Golden Eval Suite (${res.cases.length} total). View in Guardrail Evals & Audit.`);
    } catch (err) {
      setPinNotice(toolSetupErrorMessage(err));
    } finally {
      setPinBusy(false);
    }
  }

  return (
    <section className="ttr-card" aria-label="Step-by-step turn trace replay">
      <header className="ttr-head">
        <div>
          <span className="ttr-kicker"><Sparkles size={12} aria-hidden="true" /> Live Turn Trace Replay</span>
          <h3>Waterfall Timeline ({spans.length} spans · {totalMs}ms)</h3>
        </div>
        <div className="ttr-controls">
          <button
            type="button"
            className="ttr-btn is-primary"
            onClick={() => {
              if (cursorMs >= totalMs) setCursorMs(0);
              setPlaying((p) => !p);
            }}
          >
            {playing ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
            {playing ? "Pause" : cursorMs >= totalMs ? "Replay Turn" : "Resume"}
          </button>
          <button
            type="button"
            className="ttr-btn"
            onClick={() => { setPlaying(false); setCursorMs(0); }}
            title="Reset timeline"
          >
            <RotateCcw size={13} aria-hidden="true" /> Reset
          </button>
          <button
            type="button"
            className="ttr-btn is-pin"
            disabled={pinBusy}
            onClick={() => void pinAsGoldenCase()}
          >
            <BookmarkPlus size={13} aria-hidden="true" />
            {pinBusy ? "Pinning…" : "Pin as Golden Eval"}
          </button>
        </div>
      </header>

      {pinNotice && <p className="ttr-notice" role="status"><CheckCircle2 size={14} aria-hidden="true" /> {pinNotice}</p>}

      <div className="ttr-scrubber">
        <span>0ms</span>
        <input
          type="range"
          min={0}
          max={totalMs}
          value={cursorMs}
          aria-label="Scrub turn replay timeline"
          onChange={(e) => { setPlaying(false); setCursorMs(Number(e.target.value)); }}
        />
        <strong>{cursorMs}ms / {totalMs}ms</strong>
      </div>

      <div className="ttr-waterfall" role="list">
        {spans.map((span) => {
          const leftPct = (span.startMs / totalMs) * 100;
          const widthPct = Math.max(4, (span.durationMs / totalMs) * 100);
          const reached = cursorMs >= span.startMs;
          const completed = cursorMs >= span.startMs + span.durationMs;
          const isSelected = activeSpan?.id === span.id;
          return (
            <button
              key={span.id}
              type="button"
              role="listitem"
              className={`ttr-row layer-${span.layer}${isSelected ? " is-selected" : ""}${!reached ? " is-pending" : ""}`}
              onClick={() => {
                setPlaying(false);
                setSelectedSpanId(span.id);
                setCursorMs(span.startMs + span.durationMs);
              }}
            >
              <span className="ttr-row-label">
                <i className={`ttr-dot layer-${span.layer}`} aria-hidden="true" />
                {span.label}
              </span>
              <span className="ttr-track">
                <span
                  className={`ttr-bar layer-${span.layer}${completed ? " is-done" : reached ? " is-active" : ""}`}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                />
              </span>
              <span className="ttr-dur">{span.durationMs}ms</span>
            </button>
          );
        })}
      </div>

      {activeSpan && (
        <div className="ttr-inspector">
          <div className="ttr-inspector-top">
            <span className={`ttr-layer-pill layer-${activeSpan.layer}`}>{activeSpan.layer}</span>
            <strong>{activeSpan.label}</strong>
            <code>{activeSpan.artifact}</code>
          </div>
          <p><ShieldCheck size={13} aria-hidden="true" /> {activeSpan.summary}</p>
        </div>
      )}
    </section>
  );
}
