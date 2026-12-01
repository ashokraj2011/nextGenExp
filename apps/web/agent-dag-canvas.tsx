import { useMemo, useState } from "react";
import { ArrowRight, GitMerge, Link2, Play, ShieldCheck, Unlink2, Wrench } from "lucide-react";
import type { CustomAgentProfile, SaveAgentInput } from "../../packages/contracts/custom-agents";

interface PositionedNode {
  agent: CustomAgentProfile;
  x: number;
  y: number;
  col: number;
}

const NODE_W = 216;
const NODE_H = 92;

function toSaveInput(a: CustomAgentProfile, nextDelegates: string[]): SaveAgentInput {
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
    delegateHandles: nextDelegates,
    preferredModel: a.preferredModel,
    starterPrompts: [...a.starterPrompts],
    enabled: a.enabled,
  };
}

export function AgentDagCanvas({
  agents,
  busy,
  onToggleDelegation,
  onEditAgent,
  onTestAgent,
}: {
  agents: CustomAgentProfile[];
  busy: boolean;
  onToggleDelegation: (sourcePayload: SaveAgentInput, label: string) => Promise<void>;
  onEditAgent: (agent: CustomAgentProfile) => void;
  onTestAgent: (agent: CustomAgentProfile) => void;
}) {
  const [selectedId, setSelectedId] = useState<string>(agents[0]?.id ?? "");
  const [wireMode, setWireMode] = useState(false);
  const [wireSourceId, setWireSourceId] = useState<string>("");

  const byHandle = useMemo(() => new Map(agents.map((a) => [a.handle, a])), [agents]);

  // Organize agents into 3 clean columns:
  // Col 0: Orchestrators (agents that delegate to others)
  // Col 1: Specialists (general / read_only specialists)
  // Col 2: Governed Writers & Utility Specialists (governed_write / dual_control / session-summary)
  const layout = useMemo(() => {
    const col0: CustomAgentProfile[] = [];
    const col1: CustomAgentProfile[] = [];
    const col2: CustomAgentProfile[] = [];
    for (const a of agents) {
      if ((a.delegateHandles?.length ?? 0) > 0) col0.push(a);
      else if (a.governanceMode !== "read_only" || a.handle === "session-summary") col2.push(a);
      else col1.push(a);
    }
    const cols = [col0, col1, col2].filter((c) => c.length > 0);
    const positioned: PositionedNode[] = [];
    const colX = cols.length === 1 ? [440] : cols.length === 2 ? [140, 680] : [48, 430, 812];
    let maxRows = 1;
    cols.forEach((colAgents, cIdx) => {
      maxRows = Math.max(maxRows, colAgents.length);
      colAgents.forEach((agent, rIdx) => {
        positioned.push({
          agent,
          col: cIdx,
          x: colX[cIdx] ?? 48 + cIdx * 380,
          y: 38 + rIdx * 116,
        });
      });
    });
    const height = Math.max(360, 56 + maxRows * 116);
    return { nodes: positioned, height };
  }, [agents]);

  const posByHandle = useMemo(() => new Map(layout.nodes.map((n) => [n.agent.handle, n])), [layout.nodes]);

  const edges = useMemo(() => {
    const list: Array<{ from: PositionedNode; to: PositionedNode; key: string }> = [];
    for (const node of layout.nodes) {
      for (const targetHandle of node.agent.delegateHandles ?? []) {
        const target = posByHandle.get(targetHandle);
        if (!target || target.agent.id === node.agent.id) continue;
        list.push({ from: node, to: target, key: `${node.agent.handle}->${target.agent.handle}` });
      }
    }
    return list;
  }, [layout.nodes, posByHandle]);

  const selected = agents.find((a) => a.id === selectedId) ?? agents[0] ?? null;
  const wireSource = agents.find((a) => a.id === wireSourceId) ?? null;

  const incomingForSelected = useMemo(() => {
    if (!selected) return [];
    return agents.filter((a) => a.delegateHandles?.includes(selected.handle));
  }, [agents, selected]);

  async function handleNodeClick(agent: CustomAgentProfile) {
    if (!wireMode) {
      setSelectedId(agent.id);
      return;
    }
    if (!wireSource) {
      setWireSourceId(agent.id);
      setSelectedId(agent.id);
      return;
    }
    if (wireSource.id === agent.id) {
      setWireSourceId("");
      return;
    }
    const existing = wireSource.delegateHandles ?? [];
    const exists = existing.includes(agent.handle);
    const next = exists ? existing.filter((h) => h !== agent.handle) : [...existing, agent.handle];
    await onToggleDelegation(
      toSaveInput(wireSource, next),
      exists
        ? `Removed handoff edge @${wireSource.handle} → @${agent.handle}.`
        : `Wired live handoff @${wireSource.handle} → @${agent.handle}.`,
    );
    setWireSourceId("");
    setWireMode(false);
    setSelectedId(wireSource.id);
  }

  return (
    <section className="dag-shell" aria-label="Visual multi-agent delegation DAG">
      <div className="dag-toolbar">
        <div>
          <h2><GitMerge size={16} aria-hidden="true" /> Visual Multi-Agent Delegation &amp; Workflow DAG</h2>
          <p>
            {wireMode
              ? wireSource
                ? `Click a target @Agent to wire or remove handoff from @${wireSource.handle}.`
                : "Wire Mode active — click a source @Agent, then click a downstream target @Agent."
              : `${agents.length} Saved @Agents · ${edges.length} active @a → @b delegation edge(s). Click any node to inspect or wire new handoffs.`}
          </p>
        </div>
        <div className="dag-toolbar-actions">
          <button
            type="button"
            className={"dag-wire-btn" + (wireMode ? " is-active" : "")}
            disabled={busy || agents.length < 2}
            onClick={() => {
              setWireMode((v) => !v);
              setWireSourceId("");
            }}
          >
            {wireMode ? <Unlink2 size={14} aria-hidden="true" /> : <Link2 size={14} aria-hidden="true" />}
            {wireMode ? "Cancel Wiring" : "Wire / Unwire Handoff"}
          </button>
        </div>
      </div>

      <div className="dag-svg-wrap">
        <svg className="dag-svg" viewBox={`0 0 1080 ${layout.height}`} role="img" aria-label="Saved agents handoff graph">
          <defs>
            <marker id="dag-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
              <path d="M 0 1 L 9 5 L 0 9 z" fill="var(--dag-edge, #2563eb)" />
            </marker>
            <marker id="dag-arrow-hi" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 1 L 9 5 L 0 9 z" fill="var(--teal-dark, #1e6f1d)" />
            </marker>
          </defs>

          {/* Delegation Edges */}
          {edges.map(({ from, to, key }) => {
            const isHighlighted = selected && (from.agent.id === selected.id || to.agent.id === selected.id);
            const sx = from.x + (to.x >= from.x ? NODE_W : 0);
            const sy = from.y + NODE_H / 2;
            const tx = to.x + (to.x > from.x ? 0 : to.x < from.x ? NODE_W : NODE_W);
            const ty = to.y + NODE_H / 2;
            const d = from.col === to.col
              ? `M ${from.x + NODE_W} ${sy} C ${from.x + NODE_W + 64} ${sy}, ${to.x + NODE_W + 64} ${ty}, ${to.x + NODE_W} ${ty}`
              : `M ${sx} ${sy} C ${(sx + tx) / 2} ${sy}, ${(sx + tx) / 2} ${ty}, ${tx} ${ty}`;
            return (
              <path
                key={key}
                d={d}
                className={"dag-edge" + (isHighlighted ? " is-highlighted" : "")}
                markerEnd={isHighlighted ? "url(#dag-arrow-hi)" : "url(#dag-arrow)"}
              />
            );
          })}

          {/* Agent Nodes */}
          {layout.nodes.map(({ agent, x, y }) => {
            const isSelected = selected?.id === agent.id;
            const isWireSource = wireSource?.id === agent.id;
            const govLabel = agent.governanceMode === "dual_control" ? "DUAL-CONTROL" : agent.governanceMode === "governed_write" ? "GOVERNED WRITE" : "READ-ONLY";
            return (
              <g
                key={agent.id}
                className={`dag-node gov-${agent.governanceMode}${isSelected ? " is-selected" : ""}${isWireSource ? " is-wire-source" : ""}${!agent.enabled ? " is-disabled" : ""}`}
                role="button"
                tabIndex={0}
                aria-label={`Agent @${agent.handle} (${agent.name})`}
                onClick={() => void handleNodeClick(agent)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") void handleNodeClick(agent); }}
              >
                <rect x={x} y={y} width={NODE_W} height={NODE_H} rx="13" className="dag-node-box" />
                <text x={x + 14} y={y + 23} className="dag-node-handle">@{agent.handle}</text>
                <text x={x + NODE_W - 12} y={y + 22} textAnchor="end" className={`dag-gov-txt gov-${agent.governanceMode}`}>
                  {govLabel}
                </text>
                <text x={x + 14} y={y + 44} className="dag-node-name">
                  {agent.name.length > 24 ? `${agent.name.slice(0, 23)}…` : agent.name}
                </text>
                <text x={x + 14} y={y + 64} className="dag-node-meta">
                  {agent.domainId} · {agent.toolRefs.length} tool(s) · {(agent.delegateHandles?.length ?? 0)} handoff(s)
                </text>
                <text x={x + 14} y={y + 81} className="dag-node-hint">
                  {isWireSource ? "Source selected — click target →" : wireMode ? "Click to wire edge" : "Click to inspect"}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected Agent Inspector Footer */}
      {selected && (
        <div className="dag-inspector">
          <div className="dag-inspector-main">
            <div className="dag-inspector-head">
              <strong>@{selected.handle}</strong>
              <span>{selected.name}</span>
              <span className={`agent-gov-badge mode-${selected.governanceMode}`}>
                <ShieldCheck size={12} aria-hidden="true" /> {selected.governanceMode.replace("_", " ")}
              </span>
            </div>
            <p>{selected.tagline || selected.description}</p>
            <div className="dag-inspector-chains">
              <div>
                <span className="dag-chain-label">Delegates to ({selected.delegateHandles?.length ?? 0}):</span>
                {(selected.delegateHandles?.length ?? 0) === 0 ? (
                  <span className="dag-muted">None</span>
                ) : selected.delegateHandles!.map((h) => (
                  <button
                    key={h}
                    type="button"
                    className="dag-chip"
                    onClick={() => {
                      const target = byHandle.get(h);
                      if (target) setSelectedId(target.id);
                    }}
                  >
                    @{h} <ArrowRight size={11} aria-hidden="true" />
                  </button>
                ))}
              </div>
              <div>
                <span className="dag-chain-label">Called by ({incomingForSelected.length}):</span>
                {incomingForSelected.length === 0 ? (
                  <span className="dag-muted">Direct user @mention</span>
                ) : incomingForSelected.map((caller) => (
                  <button key={caller.id} type="button" className="dag-chip" onClick={() => setSelectedId(caller.id)}>
                    @{caller.handle}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="dag-inspector-actions">
            <button type="button" className="secondary-button" onClick={() => onEditAgent(selected)}>
              <Wrench size={14} aria-hidden="true" /> Edit Agent
            </button>
            <button type="button" className="agent-primary-btn" onClick={() => onTestAgent(selected)}>
              <Play size={14} aria-hidden="true" /> Test Live
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
