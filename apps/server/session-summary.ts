import type { TurnView } from "../../packages/contracts/api";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import type { DynamicCanvasNode, DynamicCanvasProps } from "../../packages/contracts/dynamic-canvas";
import { formatPortfolioAmount } from "../../packages/contracts/portfolio";

export interface SessionSummaryResult {
  intro: string;
  canvas: DynamicCanvasProps;
  verifiedFacts: Array<{ label: string; value: string; source: string }>;
  toolsUsed: string[];
  markdown: string;
}

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const clockFormat = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
});

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
}

function summarizeTurnOutcome(turn: TurnView): {
  title: string;
  detail: string;
  status: "done" | "active" | "pending";
} {
  const prompt = truncate(turn.message, 68);
  const parts: string[] = [];

  if (turn.invokedAgent) {
    const chain = turn.invokedAgent.handoffTrace?.length
      ? ` → ${turn.invokedAgent.handoffTrace.map((h) => `@${h.toHandle}`).join(" → ")}`
      : "";
    parts.push(`@${turn.invokedAgent.handle}${chain}`);
    if (turn.invokedAgent.verifiedFacts.length > 0) {
      const topFacts = turn.invokedAgent.verifiedFacts
        .slice(0, 2)
        .map((f) => `${f.label}: ${f.value}`)
        .join(", ");
      parts.push(topFacts);
    }
    if (turn.invokedAgent.blockedWriteNotice) {
      parts.push("Write blocked by read-only guard");
    }
  }

  if (turn.governedEdit) {
    parts.push(`${turn.governedEdit.fieldLabel} → ${turn.governedEdit.requestedValueLabel} (${turn.governedEdit.status.replace(/_/g, " ")})`);
  }

  if (turn.experience?.blocks?.length) {
    for (const block of turn.experience.blocks) {
      if (block.component === "PznPortfolioSnapshot") {
        const total = block.props.equityCents + block.props.fixedIncomeCents + block.props.cashCents;
        parts.push(`Portfolio ${formatPortfolioAmount(total)} (Cash ${formatPortfolioAmount(block.props.cashCents)})`);
      } else if (block.component === "PznGoalProgress") {
        const saved = block.props.goal.history.at(-1)?.savedCents ?? 0;
        const target = block.props.goal.targetCents;
        const pct = target > 0 ? Math.round((saved / target) * 100) : 0;
        parts.push(`Goal ${usd.format(saved / 100)} / ${usd.format(target / 100)} (${pct}%)`);
      } else if (block.component === "PznMetricSummary") {
        const metrics = block.props.values.map((v) => `${v.metricKey}: ${v.displayValue}`).join(", ");
        if (metrics) parts.push(metrics);
      } else if (block.component === "PznDynamicCanvas") {
        parts.push(block.props.title);
      } else if (block.component === "PznContentCard") {
        parts.push(block.props.title);
      }
    }
  }

  if (turn.liveSync) {
    parts.push(`Live synced (${turn.liveSync.reason})`);
  }

  const detail = parts.length > 0
    ? truncate(parts.join(" · "), 150)
    : truncate(turn.experience?.intro || "Completed conversational turn.", 150);

  const status: "done" | "active" | "pending" =
    turn.governedEdit?.status === "pending_approval" ? "pending" : "done";

  return { title: prompt, detail, status };
}

/**
 * Domain-agnostic session summarizer: synthesizes everything accomplished in the
 * current conversation, all verified numbers & decisions, live updates, agents/tools
 * run, key takeaways, and open next steps — strictly grounded in completed turns.
 */
export function buildSessionSummary(input: {
  conversationTitle: string;
  domainId: DomainPackId;
  domainLabel: string;
  personaName?: string;
  turns: TurnView[];
  currentTurnId: string;
}): SessionSummaryResult {
  const priorTurns = input.turns.filter(
    (t) =>
      t.id !== input.currentTurnId
      && t.status === "completed"
      && t.invokedAgent?.handle !== "session-summary",
  );

  if (priorTurns.length === 0) {
    const emptyCanvas: DynamicCanvasProps = {
      title: "Session Summary & Takeaways",
      badge: "Session Summary",
      subtitle: `${input.domainLabel} · No completed activity yet`,
      generatedBy: "synthesizer",
      dataSource: "session.summary.read@1.0.0",
      nodes: [
        {
          type: "callout",
          tone: "info",
          title: "Ready to track this session",
          body: "Ask a question, invoke any @agent specialist, or review live data first — then run @session-summary or /summary anytime for a structured recap of everything accomplished and next steps.",
        },
      ],
      disclaimer: "Grounded strictly in verified turns recorded in this session.",
    };
    return {
      intro: "There are no completed turns in this session yet. Once you explore data, run tools, or review recommendations, I'll synthesize everything accomplished, verified takeaways, and next steps.",
      canvas: emptyCanvas,
      verifiedFacts: [
        { label: "Completed Turns", value: "0", source: "session.summary.read@1.0.0" },
        { label: "Workspace", value: input.domainLabel, source: "session.summary.read@1.0.0" },
      ],
      toolsUsed: ["session.summary.read@1.0.0"],
      markdown: `# Session Summary (${input.domainLabel})\n\nNo completed turns recorded yet.`,
    };
  }

  const toolsSet = new Set<string>(["session.summary.read@1.0.0"]);
  const agentsSet = new Set<string>();
  const handoffs: string[] = [];
  const factsByLabel = new Map<string, { label: string; value: string; source: string }>();
  const takeaways: string[] = [];
  const nextStepPrompts = new Map<string, string>();
  let governedEditCount = 0;
  let pendingApprovalCount = 0;
  let liveSyncCount = 0;

  const timelineEvents: Array<{ time: string; title: string; detail?: string; status: "done" | "active" | "pending" }> = [];

  for (const turn of priorTurns) {
    const summary = summarizeTurnOutcome(turn);
    timelineEvents.push({
      time: clockFormat.format(new Date(turn.createdAt)),
      title: summary.title,
      detail: summary.detail,
      status: summary.status,
    });

    if (turn.invokedAgent) {
      agentsSet.add(`@${turn.invokedAgent.handle}`);
      for (const tool of turn.invokedAgent.toolsUsed) toolsSet.add(tool);
      for (const step of turn.invokedAgent.handoffTrace ?? []) {
        agentsSet.add(`@${step.toHandle}`);
        handoffs.push(`@${step.fromHandle} → @${step.toHandle}`);
        for (const t of step.toolsUsed) toolsSet.add(t);
      }
      for (const f of turn.invokedAgent.verifiedFacts) {
        factsByLabel.set(f.label.toLowerCase(), f);
      }
      if (turn.invokedAgent.blockedWriteNotice) {
        takeaways.push(`Guardrail enforced by @${turn.invokedAgent.handle}: ${truncate(turn.invokedAgent.blockedWriteNotice, 130)}`);
      }
    }

    if (turn.governedEdit) {
      governedEditCount += 1;
      if (turn.governedEdit.status === "pending_approval") {
        pendingApprovalCount += 1;
        takeaways.push(`Pending approval: ${turn.governedEdit.fieldLabel} → ${turn.governedEdit.requestedValueLabel}.`);
      } else if (turn.governedEdit.status === "executed") {
        takeaways.push(`Completed update: ${turn.governedEdit.fieldLabel} changed to ${turn.governedEdit.requestedValueLabel}.`);
      } else {
        takeaways.push(`Read-only guardrail: ${turn.governedEdit.fieldLabel} could not be modified directly.`);
      }
    }

    if (turn.liveSync) {
      liveSyncCount += 1;
      takeaways.push(`Live post-turn sync applied: ${turn.liveSync.reason} (rev ${turn.liveSync.revision}).`);
    }

    if (turn.nextBestAction) {
      if (turn.nextBestAction.prompt) {
        nextStepPrompts.set(turn.nextBestAction.ctaLabel, turn.nextBestAction.prompt);
      }
      takeaways.push(`Recommended next action: ${turn.nextBestAction.title} — ${truncate(turn.nextBestAction.reason, 100)}`);
    }

    for (const block of turn.experience?.blocks ?? []) {
      if (block.component === "PznPortfolioSnapshot") {
        toolsSet.add("portfolio.snapshot.read@1.0.0");
        const total = block.props.equityCents + block.props.fixedIncomeCents + block.props.cashCents;
        factsByLabel.set("total portfolio", {
          label: "Total Portfolio",
          value: formatPortfolioAmount(total),
          source: "portfolio.snapshot.read@1.0.0",
        });
        factsByLabel.set("cash available", {
          label: "Cash Available",
          value: formatPortfolioAmount(block.props.cashCents),
          source: "portfolio.snapshot.read@1.0.0",
        });
      } else if (block.component === "PznGoalProgress") {
        toolsSet.add("goal.progress.read@1.0.0");
        const saved = block.props.goal.history.at(-1)?.savedCents ?? 0;
        const target = block.props.goal.targetCents;
        const pct = target > 0 ? Math.round((saved / target) * 100) : 0;
        factsByLabel.set("savings goal", {
          label: "Savings Goal",
          value: `${usd.format(saved / 100)} / ${usd.format(target / 100)} (${pct}%)`,
          source: "goal.progress.read@1.0.0",
        });
      } else if (block.component === "PznMetricSummary") {
        toolsSet.add("demo.balance.read@1.0.0");
        for (const v of block.props.values) {
          factsByLabel.set(v.metricKey.toLowerCase(), {
            label: v.metricKey === "available" ? "Available Balance" : "Current Balance",
            value: v.displayValue,
            source: "demo.balance.read@1.0.0",
          });
        }
      } else if (block.component === "PznDynamicCanvas") {
        for (const node of block.props.nodes) {
          if (node.type === "metrics") {
            for (const item of node.items.slice(0, 4)) {
              factsByLabel.set(item.label.toLowerCase(), {
                label: item.label,
                value: item.value,
                source: block.props.dataSource ?? "dynamic_canvas",
              });
            }
          }
        }
      }
    }

    for (const action of turn.experience?.actions ?? []) {
      if (nextStepPrompts.size < 3) {
        nextStepPrompts.set(action.label, action.label);
      }
    }
  }

  // Synthesize crisp grounded takeaways from verified facts & session activity
  const keyFacts = [...factsByLabel.values()].slice(0, 6);
  if (keyFacts.length > 0) {
    const factLine = keyFacts.slice(0, 3).map((f) => `${f.label}: ${f.value}`).join(" · ");
    takeaways.unshift(`Verified figures reviewed: ${factLine}.`);
  }
  if (handoffs.length > 0) {
    takeaways.push(`Multi-agent collaboration executed: ${[...new Set(handoffs)].join(", ")}.`);
  }
  if (takeaways.length === 0) {
    takeaways.push(`Completed ${priorTurns.length} verified interaction${priorTurns.length === 1 ? "" : "s"} in ${input.domainLabel}.`);
  }

  const dedupTakeaways = [...new Set(takeaways)].map((item) => truncate(item, 152)).slice(0, 7);
  const nextStepsList = [...nextStepPrompts.entries()].slice(0, 3);
  const nextStepSummary = nextStepsList.length > 0
    ? `Suggested follow-ups based on this session: ${nextStepsList.map(([label]) => label).join(" · ")}.`
    : pendingApprovalCount > 0
      ? `You have ${pendingApprovalCount} pending approval request${pendingApprovalCount === 1 ? "" : "s"} awaiting review — live updates will patch this thread automatically once decided.`
      : `All actions in this session are up to date. Ask a follow-up or invoke another @agent anytime to dive deeper.`;

  const boundedTimeline = timelineEvents.slice(-7);
  if (boundedTimeline.length === 1) {
    boundedTimeline.push({
      time: clockFormat.format(new Date()),
      title: "Session summary compiled",
      detail: "Synthesized verified facts, tools, and next steps for this session.",
      status: "active",
    });
  }

  const nodes: DynamicCanvasNode[] = [
    {
      type: "metrics",
      items: [
        { label: "Turns Completed", value: String(priorTurns.length), delta: truncate(input.domainLabel, 30) },
        {
          label: "Tools & @Agents",
          value: String(toolsSet.size + agentsSet.size),
          delta: truncate(agentsSet.size > 0 ? [...agentsSet].slice(0, 2).join(", ") : `${toolsSet.size} tools`, 30),
        },
        {
          label: "Edits & Live Syncs",
          value: String(governedEditCount + liveSyncCount),
          delta: truncate(pendingApprovalCount > 0 ? `${pendingApprovalCount} pending` : liveSyncCount > 0 ? `${liveSyncCount} live synced` : "Read-only", 30),
        },
        { label: "Key Takeaways", value: String(dedupTakeaways.length), delta: "Verified" },
      ],
    },
    {
      type: "timeline",
      title: "What Happened in This Session",
      events: boundedTimeline,
    },
    {
      type: "checklist",
      title: "Key Takeaways & Verified Findings",
      items: dedupTakeaways,
    },
    {
      type: "callout",
      tone: pendingApprovalCount > 0 ? "caution" : "highlight",
      title: pendingApprovalCount > 0 ? "Pending Items & Next Steps" : "Recommended Next Steps",
      body: truncate(nextStepSummary, 550),
    },
  ];

  const canvas: DynamicCanvasProps = {
    title: truncate(`Session Summary · ${input.conversationTitle || input.domainLabel}`, 88),
    badge: "Session Summary",
    subtitle: truncate(`${input.personaName ? `${input.personaName} · ` : ""}${priorTurns.length} completed turn${priorTurns.length === 1 ? "" : "s"} across ${toolsSet.size} verified tool${toolsSet.size === 1 ? "" : "s"}`, 150),
    generatedBy: "synthesizer",
    dataSource: truncate([...toolsSet].slice(0, 4).join(" + "), 110),
    nodes,
    disclaimer: "Synthesized strictly from verified turns, tool outputs, and decisions recorded in this session.",
  };

  const intro = `Here is your **Session Summary** covering **${priorTurns.length} completed turn${priorTurns.length === 1 ? "" : "s"}**${agentsSet.size > 0 ? ` (${[...agentsSet].join(", ")})` : ""}${liveSyncCount > 0 ? ` and ${liveSyncCount} live post-turn update${liveSyncCount === 1 ? "" : "s"}` : ""}.`;

  const markdownLines = [
    `# Session Summary — ${input.conversationTitle || input.domainLabel}`,
    "",
    `- **Workspace:** ${input.domainLabel}`,
    ...(input.personaName ? [`- **Profile:** ${input.personaName}`] : []),
    `- **Turns Completed:** ${priorTurns.length}`,
    `- **Tools & @Agents:** ${[...agentsSet, ...toolsSet].join(", ")}`,
    "",
    "## Key Takeaways",
    ...dedupTakeaways.map((t) => `- ${t}`),
    "",
    "## Session Timeline",
    ...timelineEvents.map((e) => `- **${e.time}** — ${e.title}: ${e.detail ?? ""}`),
    "",
    "## Recommended Next Steps",
    nextStepSummary,
  ];

  const verifiedFacts: Array<{ label: string; value: string; source: string }> = [
    { label: "Turns Summarized", value: String(priorTurns.length), source: "session.summary.read@1.0.0" },
    { label: "Agents Involved", value: agentsSet.size > 0 ? [...agentsSet].join(", ") : "Assistant", source: "session.summary.read@1.0.0" },
    ...keyFacts.slice(0, 4),
  ];

  return {
    intro,
    canvas,
    verifiedFacts,
    toolsUsed: [...toolsSet],
    markdown: markdownLines.join("\n"),
  };
}
