/**
 * Chat message primitives: StarterPrompts, UserMessage, NbaCompanionCard, AssistantMessage.
 * Extracted from `apps/web/main.tsx` for clean UI separation of concerns.
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { MessagePrimitive, useAui, useAuiState } from "@assistant-ui/react";
import {
  ArrowRight, ArrowUpRight, BookOpenText, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, Columns2, Compass, GitBranch, GraduationCap, House, Layers, ListChecks, Lock, MapPin,
  PanelRightOpen, Pin, RotateCcw, ThumbsDown, ThumbsUp, X, XCircle,
} from "lucide-react";
import {
  progressLabels,
  type ChatGovernedEditResult,
  type ContextualContinuityCard,
  type NextBestActionCard,
  type SurfaceArbitrationTrace,
  type TurnView,
} from "../../../packages/contracts/api";
import type { InvokedAgentSummary } from "../../../packages/contracts/custom-agents";
import { AgentIconBadge } from "../agent-icons";
import { AnimatedTimeseriesChart } from "../animated-timeseries";
import { api } from "../api";
import { TurnRichActions } from "../chat-rich-ux";
import { SpeakButton } from "../composer-extras";
import { ProfileAvatar } from "../demo-profiles";
import { LabMark } from "../lab-mark";
import { LiveGroundingBar } from "../live-grounding";
import { ExpertiseTurnBanner } from "../nextgen-chat-features";
import { PortfolioHistory } from "../portfolio-history";
import { isPromptFlowRequest, PromptFlowDiagram } from "../prompt-flow-diagram";
import { ReasoningPanel } from "../reasoning-panel";
import { LiveReplyContext } from "../surface";
import { LiveCardHandoffContext, staggerIndexStyle, useCardEntrance } from "./card-motion";
import { ReplyBlueprint, SmoothResizeFrame, SmoothSurfaceHost } from "./smooth-surface";
import { ConversationControls, homeGoalPrompt, timeFormat } from "./chat-context";

export function StarterPrompts({ disabled, adminChat }: { disabled: boolean; adminChat: boolean }) {
  const aui = useAui();
  const [expanded, setExpanded] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);

  const starters = [
    ...(adminChat ? [{ Icon: BookOpenText, label: "Create a rule", message: "Create a rule" }] : []),
    ...(!adminChat ? [{ Icon: GitBranch, label: "Prompt flow diagram", message: "Show the flow of my prompt in a diagram." }] : []),
    { Icon: BookOpenText, label: "Explain a concept", message: "Explain the balance labels." },
    { Icon: Columns2, label: "Compare two terms", message: "Compare available and current balance." },
    { Icon: ListChecks, label: "Guide me through a task", message: "Walk me through the transfer steps." },
    { Icon: ListChecks, label: "My retirement accounts", message: "Show my retirement accounts." },
    { Icon: GraduationCap, label: "Learn about retirement", message: "I'd like to learn about retirement." },
    { Icon: House, label: "Home-buying goal", message: homeGoalPrompt },
    { Icon: House, label: "Explore a savings plan", message: "I want to buy a house in two years. Show me how close I am and help me explore a savings plan." },
    { Icon: MapPin, label: "Update mailing address", message: "I need to update my mailing address." },
  ];

  const primaryStarters = starters.slice(0, 3);
  const extraStarters = starters.slice(3);

  const syncScrollState = () => {
    const el = viewportRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    syncScrollState();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncScrollState) : null;
    ro?.observe(el);
    const timer = window.setTimeout(syncScrollState, 380);
    return () => {
      ro?.disconnect();
      window.clearTimeout(timer);
    };
  }, [expanded, starters.length]);

  const expandBar = () => {
    setExpanded(true);
    window.setTimeout(syncScrollState, 390);
  };

  const collapseBar = () => {
    const el = viewportRef.current;
    if (el && el.scrollLeft > 0) {
      el.scrollTo({ left: 0, behavior: "smooth" });
    }
    setExpanded(false);
  };

  const slideBy = (delta: number) => {
    viewportRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  };

  return (
    <div
      className={"starter-touchbar" + (expanded ? " is-expanded" : "")}
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded) {
          event.preventDefault();
          collapseBar();
        }
      }}
    >
      <div
        ref={viewportRef}
        className={
          "starter-touchbar-viewport" +
          (canScrollLeft ? " has-fade-left" : "") +
          (canScrollRight ? " has-fade-right" : "")
        }
        onScroll={syncScrollState}
      >
        <div className="composer-starters starter-touchbar-track" role="group" aria-label="Suggested questions">
          {primaryStarters.map(({ Icon, label, message }) => (
            <button
              key={label}
              type="button"
              className="starter"
              disabled={disabled}
              onClick={() => aui.thread().append(message)}
            >
              <Icon size={13} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
          {extraStarters.length > 0 && (
            <div
              className={"starter-touchbar-drawer" + (expanded ? " is-open" : "")}
              aria-hidden={!expanded}
            >
              <div className="starter-touchbar-drawer-inner">
                {extraStarters.map(({ Icon, label, message }) => (
                  <button
                    key={label}
                    type="button"
                    className="starter"
                    disabled={disabled}
                    tabIndex={expanded ? 0 : -1}
                    onClick={() => aui.thread().append(message)}
                  >
                    <Icon size={13} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {extraStarters.length > 0 && (
        <div className="starter-touchbar-controls">
          {expanded && (canScrollLeft || canScrollRight) && (
            <div className="touchbar-nav" aria-label="Slide suggested questions">
              <button
                type="button"
                className="touchbar-nudge"
                disabled={!canScrollLeft}
                aria-label="Slide suggestions left"
                title="Slide left"
                onClick={() => slideBy(-240)}
              >
                <ChevronLeft size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="touchbar-nudge"
                disabled={!canScrollRight}
                aria-label="Slide suggestions right"
                title="Slide right"
                onClick={() => slideBy(240)}
              >
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </div>
          )}
          <span className="touchbar-divider" aria-hidden="true" />
          {!expanded ? (
            <button
              type="button"
              className="touchbar-toggle is-expand"
              aria-expanded={false}
              aria-label="Show more suggested questions"
              title={`Show ${extraStarters.length} more suggestions`}
              onClick={expandBar}
            >
              <span className="touchbar-more-count">+{extraStarters.length}</span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className="touchbar-toggle is-close"
              aria-expanded={true}
              aria-label="Collapse suggested questions"
              title="Collapse back to top 3"
              onClick={collapseBar}
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function UserMessage() {
  const createdAt = useAuiState((state) => state.message.createdAt);
  const { activeProfile } = useContext(ConversationControls);
  const displayName = activeProfile?.displayName ?? "You";
  return (
    <MessagePrimitive.Root className="user-message">
      <div className="stream-user-row">
        <ProfileAvatar name={displayName} />
        <div className="stream-user-body">
          <div className="stream-meta-line">
            <strong>{displayName}</strong>
            <span className="turn-meta">{createdAt ? timeFormat.format(createdAt) : "Just now"}</span>
          </div>
          <div className="user-bubble"><MessagePrimitive.Parts /></div>
        </div>
      </div>
    </MessagePrimitive.Root>
  );
}

export function NbaCompanionCard({ nba, personaId, disabled, arbitratedBySphoton, onRunPrompt, onPreviewFunding, onDismissed }: {
  nba: NextBestActionCard;
  personaId?: string;
  disabled: boolean;
  arbitratedBySphoton?: boolean;
  onRunPrompt: (prompt: string) => void;
  onPreviewFunding: () => void;
  onDismissed?: (nbaId: string) => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const { mounted, visible, liveMotion } = useCardEntrance(60);

  if (!mounted) return null;
  if (dismissed) {
    return (
      <p className="nba-dismissed-note" role="status">
        Dismissed — we&rsquo;ll show your next relevant recommendation on your next turn.
      </p>
    );
  }

  async function dismiss() {
    if (!personaId || dismissing) return;
    setDismissing(true);
    try {
      await api.dismissNba(personaId, nba.id);
      setDismissed(true);
      onDismissed?.(nba.id);
    } catch {
      setDismissed(true);
      onDismissed?.(nba.id);
    } finally {
      setDismissing(false);
    }
  }

  const motionClass = liveMotion ? " card-motion-enter" + (visible ? " is-visible" : "") : "";
  return (
    <section className={"content-card nba-companion-card" + motionClass} aria-label="Next best action">
      <div className="nba-companion-top">
        <span className="nba-companion-kicker">{nba.kicker}</span>
        {arbitratedBySphoton && (
          <span className="nba-sphoton-tag" title="Placed by sphoton 5-class chat_turn surface budget">
            <Layers size={11} aria-hidden="true" /> sphoton · NBA
          </span>
        )}
      </div>
      <h3>{nba.title}</h3>
      <p className="content-body">{nba.body}</p>
      <p className="nba-companion-reason">Why you&rsquo;re seeing this: {nba.reason}</p>
      <div className="nba-companion-actions">
        <button
          type="button"
          className="axe-primary-button"
          disabled={disabled}
          onClick={() => {
            if (nba.actionKind === "preview_funding") onPreviewFunding();
            else if (nba.prompt) onRunPrompt(nba.prompt);
          }}
        >
          {nba.ctaLabel} <ArrowUpRight size={14} aria-hidden="true" />
        </button>
        <button type="button" className="secondary-button" disabled={dismissing} onClick={() => void dismiss()}>
          Not now
        </button>
      </div>
    </section>
  );
}

export function ContextualContinuitySection({
  continuity,
  disabled,
  onRunPrompt,
  onPreviewFunding,
  onSelectConversation,
}: {
  continuity: ContextualContinuityCard;
  disabled: boolean;
  onRunPrompt: (prompt: string) => void;
  onPreviewFunding: () => void;
  onSelectConversation?: (conversationId: string) => void;
}) {
  const { mounted, visible, liveMotion } = useCardEntrance();
  const hasRecent = continuity.recentTopics.length > 0;
  const hasPending = continuity.pendingItems.length > 0;
  const hasElse = continuity.somethingElse.length > 0;
  if (!mounted || (!hasRecent && !hasPending && !hasElse)) return null;

  const cardMotionClass = liveMotion ? " card-motion-enter" + (visible ? " is-visible" : "") : "";
  const itemMotionClass = liveMotion ? " card-stagger-item" + (visible ? " is-visible" : "") : "";
  let itemIdx = 0;

  return (
    <section className={"content-card contextual-continuity-card" + cardMotionClass} aria-label="Suggested topics and pending items">
      <div className="continuity-header">
        <span className="continuity-kicker">
          <Compass size={13} aria-hidden="true" />
          Customer 360 &amp; recent context
        </span>
        {continuity.customerSummary && (
          <span className="continuity-profile-pill">{continuity.customerSummary}</span>
        )}
      </div>
      <p className="continuity-headline">{continuity.headline}</p>

      <div className={"continuity-columns" + (hasRecent && hasPending ? " is-two-col" : "")}>
        {hasRecent && (
          <div className="continuity-group" aria-label="Recent topics">
            <div className="continuity-group-title">
              <Clock size={12} aria-hidden="true" />
              Continue a recent topic
            </div>
            <div className="continuity-list">
              {continuity.recentTopics.map((item) => {
                const idx = itemIdx++;
                return (
                  <div
                    key={item.id}
                    className={"continuity-row" + itemMotionClass}
                    style={liveMotion ? staggerIndexStyle(idx) : undefined}
                  >
                    <button
                      type="button"
                      className="continuity-item-btn"
                      disabled={disabled}
                      onClick={() => onRunPrompt(item.prompt)}
                    >
                      <span className="continuity-item-main">
                        <span className="continuity-item-label">{item.label}</span>
                        {item.detail && <span className="continuity-item-detail">{item.detail}</span>}
                      </span>
                      <ArrowUpRight size={14} className="continuity-item-arrow" aria-hidden="true" />
                    </button>
                    {item.conversationId && onSelectConversation && (
                      <button
                        type="button"
                        className="continuity-open-thread"
                        disabled={disabled}
                        title="Open original conversation thread"
                        onClick={() => onSelectConversation(item.conversationId!)}
                      >
                        Open
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {hasPending && (
          <div className="continuity-group" aria-label="Pending items">
            <div className="continuity-group-title">
              <ListChecks size={12} aria-hidden="true" />
              Pending items to review
            </div>
            <div className="continuity-list">
              {continuity.pendingItems.map((item) => {
                const idx = itemIdx++;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={"continuity-item-btn" + itemMotionClass}
                    style={liveMotion ? staggerIndexStyle(idx) : undefined}
                    disabled={disabled}
                    onClick={() => {
                      if (item.actionKind === "preview_funding") onPreviewFunding();
                      else onRunPrompt(item.prompt);
                    }}
                  >
                    <span className="continuity-item-main">
                      <span className="continuity-item-top">
                        <span className="continuity-item-label">{item.label}</span>
                        {item.badge && <span className="continuity-badge">{item.badge}</span>}
                      </span>
                      {item.detail && <span className="continuity-item-detail">{item.detail}</span>}
                    </span>
                    <ArrowUpRight size={14} className="continuity-item-arrow" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {hasElse && (
        <div className="continuity-else">
          <span className="continuity-else-label">Looking for something else?</span>
          <div className="continuity-else-chips">
            {continuity.somethingElse.map((item) => {
              const idx = itemIdx++;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={"continuity-chip" + itemMotionClass}
                  style={liveMotion ? staggerIndexStyle(idx) : undefined}
                  disabled={disabled}
                  onClick={() => onRunPrompt(item.prompt)}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

export function ChatGovernedEditCard({
  edit,
  disabled,
  onRunPrompt,
}: {
  edit: ChatGovernedEditResult;
  disabled: boolean;
  onRunPrompt: (prompt: string) => void;
}) {
  const { mounted, visible, liveMotion } = useCardEntrance();
  const [liveStatus, setLiveStatus] = useState<string>(edit.status);
  const [liveSummary, setLiveSummary] = useState<string>(edit.summary);
  const [decidedBy, setDecidedBy] = useState<string | undefined>(undefined);
  const [comment, setComment] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!edit.approvalId || liveStatus === "executed" || liveStatus === "denied") return;
    const es = new EventSource(`/api/chat-approvals-stream?approvalId=${encodeURIComponent(edit.approvalId)}`);
    const onUpdate = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(String(ev.data)) as {
          status?: string;
          decidedBy?: string;
          comment?: string;
        };
        if (data.status === "executed" || data.status === "approved") {
          setLiveStatus("executed");
          setDecidedBy(data.decidedBy);
          setComment(data.comment);
          setLiveSummary(`Approved and applied: ${edit.fieldLabel} updated to ${edit.requestedValueLabel}.`);
        } else if (data.status === "denied") {
          setLiveStatus("denied");
          setDecidedBy(data.decidedBy);
          setComment(data.comment);
          setLiveSummary(`Request declined${data.comment ? `: ${data.comment}` : "."}`);
        }
      } catch { /* ignore malformed event */ }
    };
    es.addEventListener("approval_update", onUpdate as EventListener);
    return () => {
      es.removeEventListener("approval_update", onUpdate as EventListener);
      es.close();
    };
  }, [edit.approvalId, edit.fieldLabel, edit.requestedValueLabel, liveStatus]);

  if (!mounted) return null;
  const motionClass = liveMotion ? " card-motion-enter" + (visible ? " is-visible" : "") : "";
  const tone = liveStatus === "executed"
    ? "is-approved"
    : liveStatus === "denied"
      ? "is-denied"
      : liveStatus === "read_only_blocked"
        ? "is-readonly"
        : "is-pending";

  const statusLabel = liveStatus === "executed"
    ? "Updated"
    : liveStatus === "denied"
      ? "Declined"
      : liveStatus === "read_only_blocked"
        ? "Read-only field"
        : "Pending review";

  const StatusIcon = liveStatus === "executed"
    ? CheckCircle2
    : liveStatus === "denied"
      ? XCircle
      : liveStatus === "read_only_blocked"
        ? Lock
        : Clock;

  return (
    <section
      className={`content-card governed-edit-card ${tone}${motionClass}`}
      aria-label={`Change request status: ${statusLabel}`}
    >
      <div className="governed-edit-head">
        <span className="governed-edit-status">
          <StatusIcon size={14} aria-hidden="true" />
          {statusLabel}
        </span>
        <span className="governed-edit-value">{edit.fieldLabel} · {edit.requestedValueLabel}</span>
      </div>
      <p className="governed-edit-summary">{liveSummary}</p>
      {liveStatus === "pending_approval" && edit.slaDeadlineAt && (
        <p className="governed-edit-meta">
          Live updates active · Target review by {new Date(edit.slaDeadlineAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
        </p>
      )}
      {decidedBy && (
        <p className="governed-edit-meta">
          Reviewed by {decidedBy}{comment ? ` — “${comment}”` : ""}
        </p>
      )}
      {edit.alternatives && edit.alternatives.length > 0 && (
        <div className="continuity-else-chips">
          {edit.alternatives.map((alt, idx) => (
            <button
              key={alt.label}
              type="button"
              className={"continuity-chip" + (liveMotion ? " card-stagger-item" + (visible ? " is-visible" : "") : "")}
              style={liveMotion ? staggerIndexStyle(idx) : undefined}
              disabled={disabled}
              onClick={() => onRunPrompt(alt.prompt)}
            >
              {alt.label}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function SurfaceArbitrationDrawer({ trace, dismissedNbaId }: {
  trace: SurfaceArbitrationTrace;
  dismissedNbaId?: string;
}) {
  const effectiveEntries = dismissedNbaId
    ? [
        ...trace.arbitrationLog,
        {
          uiClass: "nba",
          outcome: "dismissed",
          itemId: dismissedNbaId,
          reason: "Dismissed by customer in live chat — suppressed across channels; next eligible NBA will promote on next turn.",
        },
      ]
    : trace.arbitrationLog;
  return (
    <section className="sphoton-arb-drawer" aria-label="sphoton 5-class surface arbitration">
      <header className="sphoton-arb-head">
        <strong><Layers size={13} aria-hidden="true" /> sphoton Surface Policy</strong>
        <span>
          Channel <code>{trace.channelId}</code> · max {trace.maxCompanionTotal} companion (Tasks &gt; NBA)
        </span>
      </header>
      <ul className="sphoton-arb-list">
        {effectiveEntries.map((entry, idx) => (
          <li key={`${entry.uiClass}-${entry.itemId}-${idx}`} className="sphoton-arb-row">
            <span className={`sphoton-arb-class is-${entry.uiClass}`}>{entry.uiClass.toUpperCase()}</span>
            <span className={`sphoton-arb-outcome is-${entry.outcome}`}>{entry.outcome}</span>
            <span className="sphoton-arb-reason">
              <code>{entry.itemId}</code> — {entry.reason}
            </span>
          </li>
        ))}
      </ul>
      {trace.suppressed.length > 0 && (
        <div className="sphoton-arb-suppressed">
          <strong>Held by budget ({trace.suppressed.length}):</strong>{" "}
          {trace.suppressed.map((s) => `${s.title} (${s.reason})`).join(" · ")}
        </div>
      )}
    </section>
  );
}

function ReplyIndicator({ label }: { label: string }) {
  return <div className="reply-indicator" role="status">
    <span className="sr-only">{label}</span>
    <span className="reply-dots" aria-hidden="true"><span /><span /><span /></span>
  </div>;
}

function ReplyLoading() {
  const [showPlaceholder, setShowPlaceholder] = useState(false);
  useEffect(() => {
    // A fast answer can replace the indicator without flashing a blueprint.
    const timer = setTimeout(() => setShowPlaceholder(true), 160);
    return () => clearTimeout(timer);
  }, []);
  return <div className="reply-loading">
    <ReplyIndicator label="Preparing your reply." />
    {showPlaceholder && <ReplyBlueprint />}
  </div>;
}

function ReplyText() {
  const text = useAuiState(({ part }) => part.type === "text" ? part.text : "");
  return text ? <p className="assistant-reply-text">{text}</p> : null;
}

const replyParts = { Text: ReplyText };

function InvokedAgentFactsCard({
  agent,
  live,
  onRunPrompt,
}: {
  agent: InvokedAgentSummary;
  live?: boolean;
  onRunPrompt?: (prompt: string) => void;
}) {
  const hasFacts = agent.verifiedFacts.length > 0;
  const hasGuard = Boolean(agent.blockedWriteNotice || agent.accessDeniedNotice);
  const hasHandoffs = Boolean(agent.handoffTrace && agent.handoffTrace.length > 0);
  const hasChart = Boolean(agent.animatedChart);
  if (!hasFacts && !hasGuard && !hasHandoffs && !hasChart && agent.toolsUsed.length === 0) return null;

  return (
    <section className="invoked-agent-card" aria-label={`Specialist @${agent.handle} verified output`}>
      {hasGuard && (
        <div className="invoked-agent-guardrail" role="status">
          <Lock size={14} aria-hidden="true" />
          <span>{agent.blockedWriteNotice ?? agent.accessDeniedNotice}</span>
        </div>
      )}
      {hasHandoffs && agent.handoffTrace && (
        <div className="invoked-agent-handoffs" aria-label="Multi-agent handoff trace">
          <div className="invoked-agent-handoffs-head">
            <span>Multi-Agent Handoff Trace</span>
            <span className="invoked-agent-handoff-count">
              {agent.handoffTrace.length} delegation{agent.handoffTrace.length === 1 ? "" : "s"}
            </span>
          </div>
          {agent.handoffTrace.map((step, idx) => (
            <div key={`${step.fromHandle}-${step.toHandle}-${idx}`} className="invoked-agent-handoff-row">
              <div className="invoked-agent-handoff-chain">
                <span className="invoked-agent-handoff-handle">@{step.fromHandle}</span>
                <ArrowRight size={12} aria-hidden="true" className="invoked-agent-handoff-arrow" />
                <AgentIconBadge iconKey={step.toIconKey} tone={step.toTone} size="sm" />
                <span className="invoked-agent-handoff-handle is-target">@{step.toHandle}</span>
                <span className="invoked-agent-handoff-name">{step.toName}</span>
              </div>
              <div className="invoked-agent-handoff-detail">
                <span>{step.reason}</span>
                <span className="invoked-agent-handoff-meta">
                  {step.toolsUsed.length > 0 && <code>{step.toolsUsed.join(" · ")}</code>}
                  <span>{step.latencyMs}ms</span>
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
      {hasChart && agent.animatedChart && (
        <div className="invoked-agent-chart-wrap">
          <AnimatedTimeseriesChart node={agent.animatedChart} live={live} onFollowUp={onRunPrompt} />
        </div>
      )}
      {hasFacts && (
        <div className="invoked-agent-facts">
          {agent.verifiedFacts.map((fact, idx) => (
            <div key={idx} className="invoked-agent-fact">
              <span className="invoked-agent-fact-label">{fact.label}</span>
              <strong className="invoked-agent-fact-val">{fact.value}</strong>
              <span className="invoked-agent-fact-src">{fact.source}</span>
            </div>
          ))}
        </div>
      )}
      {(agent.toolsUsed.length > 0 || agent.connectorsUsed.length > 0) && (
        <div className="invoked-agent-meta">
          <span>
            Scoped tools: <code>{agent.toolsUsed.join(" · ") || "none"}</code>
          </span>
          {agent.connectorsUsed.length > 0 && (
            <span>
              Connectors: <strong>{agent.connectorsUsed.join(", ")}</strong>
            </span>
          )}
        </div>
      )}
    </section>
  );
}

export function AssistantMessage() {
  const turn = useAuiState((state) => state.message.metadata.custom?.turn as TurnView | undefined);
  const {
    latest, turns: conversationTurns, pending, adminChat, activeProfile, progressHistory, expertiseMode, pinnedTurnId, pinnedMenuTurnIds,
    pinCanvas, clipToMenu, branchTurn, retry, feedback, followTurn, runPrompt, previewFunding, selectConversation,
  } = useContext(ConversationControls);
  const element = useRef<HTMLDivElement>(null);
  const [arrivedLive] = useState(turn?.status === "working");
  const isLiveReply = arrivedLive && !adminChat;
  const [introTextDone, setIntroTextDone] = useState(!isLiveReply);
  const [arbOpen, setArbOpen] = useState(false);
  const [flowDiagramOpen, setFlowDiagramOpen] = useState(false);
  const [dismissedNbaId, setDismissedNbaId] = useState<string>();
  const [liveSyncPulse, setLiveSyncPulse] = useState(false);
  const lastLiveSyncRev = useRef(turn?.liveSync?.revision ?? 0);
  useEffect(() => {
    const rev = turn?.liveSync?.revision ?? 0;
    if (rev > lastLiveSyncRev.current) {
      lastLiveSyncRev.current = rev;
      setLiveSyncPulse(true);
      const t = window.setTimeout(() => setLiveSyncPulse(false), 1800);
      return () => window.clearTimeout(t);
    }
  }, [turn?.liveSync?.revision]);
  const turnId = turn?.id;
  const latestId = latest?.id;
  const replyReady = Boolean(turn && (turn.status !== "working" || turn.previewExperience));
  const goalSourceTurnId = turn?.goalScenario?.sourceTurnId;
  const notifyTextDone = useCallback(() => setIntroTextDone(true), []);
  const hasStreamingIntro = Boolean(
    turn?.experience?.intro?.trim() && !turn.experience.question,
  );
  useEffect(() => {
    if (!isLiveReply) {
      setIntroTextDone(true);
      return;
    }
    if (turn?.status === "completed" && !hasStreamingIntro) {
      setIntroTextDone(true);
    }
  }, [isLiveReply, turn?.status, hasStreamingIntro]);
  const handoffContext = useMemo(
    () => ({ live: isLiveReply, textDone: introTextDone, notifyTextDone }),
    [isLiveReply, introTextDone, notifyTextDone],
  );
  useEffect(() => {
    if (!element.current || !turnId || turnId !== latestId) return;
    return followTurn(turnId, element.current, replyReady, goalSourceTurnId);
  }, [followTurn, latestId, turnId, replyReady, goalSourceTurnId]);
  if (!turn) return null;
  const experience = turn.experience;
  const steps = progressHistory[turn.id] ?? [turn.progress];
  const recommendation = experience?.blocks.some((block) => block.component === "PznContentCard" && block.props.recommendation);
  const arb = turn.surfaceArbitration;
  const effectivePlacedNba = arb ? Math.max(0, arb.placedNba - (dismissedNbaId ? 1 : 0)) : 0;
  const companion = !adminChat && turn.status === "completed" && turn.nextBestAction && (
    <NbaCompanionCard
      nba={turn.nextBestAction}
      personaId={activeProfile?.personaId}
      disabled={pending}
      arbitratedBySphoton={false}
      onRunPrompt={runPrompt}
      onPreviewFunding={previewFunding}
      onDismissed={(id) => setDismissedNbaId(id)}
    />
  );
  const continuityCard = !adminChat && turn.status === "completed" && turn.contextualContinuity && (
    <ContextualContinuitySection
      continuity={turn.contextualContinuity}
      disabled={pending}
      onRunPrompt={runPrompt}
      onPreviewFunding={previewFunding}
      onSelectConversation={selectConversation}
    />
  );
  const governedEditCard = !adminChat && turn.status === "completed" && turn.governedEdit && (
    <ChatGovernedEditCard
      edit={turn.governedEdit}
      disabled={pending}
      onRunPrompt={runPrompt}
    />
  );
  const invokedAgent = turn.invokedAgent;
  const invokedAgentCard = turn.status === "completed" && invokedAgent && (
    <InvokedAgentFactsCard agent={invokedAgent} live={isLiveReply} onRunPrompt={runPrompt} />
  );
  const portfolioHistory = activeProfile?.overview?.portfolioHistory;
  const alreadyShowsPortfolio = Boolean(
    experience?.blocks.some((block) => block.component === "PznPortfolioSnapshot"),
  );
  const askedForGrowthGraph =
    /\b(growth|grow(?:ing)?|over\s+time|history|timeline|trend|progress\s+graph|portfolio\s+graph|portfolio\s+chart)\b/i.test(turn.message)
    && /\b(portfolio|growth|value|graph|chart|wealth|invest|balance)\b/i.test(turn.message);
  const showStandaloneGrowthGraph =
    !adminChat
    && turn.status === "completed"
    && !alreadyShowsPortfolio
    && !invokedAgent?.animatedChart
    && invokedAgent?.handle !== "session-summary"
    && Boolean(portfolioHistory && portfolioHistory.length >= 2)
    && (askedForGrowthGraph || Boolean(invokedAgent?.toolsUsed.includes("portfolio.snapshot.read@1.0.0")));
  const askedForPromptFlow = isPromptFlowRequest(turn.message);
  const showPromptFlowDiagram =
    !adminChat
    && turn.status === "completed"
    && (askedForPromptFlow || flowDiagramOpen);

  return (
    <MessagePrimitive.Root ref={element} className="assistant-message"
      data-live-reply={arrivedLive && (turn.previewExperience || turn.status === "completed") && !adminChat ? "" : undefined}>
      <div className="stream-assistant-row">
        {invokedAgent ? (
          <AgentIconBadge iconKey={invokedAgent.iconKey} tone={invokedAgent.tone} size="sm" />
        ) : (
          <LabMark small />
        )}
        <div className={"assistant-content" + (liveSyncPulse ? " is-live-sync-pulse" : "")}>
          <header className="stream-meta-line">
            <strong>{invokedAgent ? `@${invokedAgent.handle} · ${invokedAgent.name}` : "Your assistant"}</strong>
            {invokedAgent && (
              <span className={`agent-gov-badge mode-${invokedAgent.governanceMode}`}>
                {invokedAgent.governanceMode === "read_only"
                  ? "Read-Only"
                  : invokedAgent.governanceMode === "dual_control"
                    ? "Dual-Control"
                    : "Governed"}
              </span>
            )}
            {turn.a2uiStream && turn.status === "working" && (
              <span className="a2ui-stream-pill" title={`Streaming A2UI v1.0 patches on surface ${turn.a2uiStream.surfaceId}`}>
                A2UI · {turn.a2uiStream.patchCount} patch{turn.a2uiStream.patchCount === 1 ? "" : "es"}
                {turn.a2uiStream.activeSlots > 0 ? ` · ${turn.a2uiStream.activeSlots} live` : ""}
              </span>
            )}
            {turn.liveSync && turn.status === "completed" && (
              <span
                className={"a2ui-live-sync-pill" + (liveSyncPulse ? " is-pulsing" : "")}
                title={`Live pushed via A2UI updateComponents + updateDataModel (${turn.liveSync.sourceTool}) at ${new Date(turn.liveSync.updatedAt).toLocaleTimeString()}`}
              >
                <span className="a2ui-live-dot" aria-hidden="true" />
                Live synced · {turn.liveSync.reason}
              </span>
            )}
            <span className="turn-meta">{timeFormat.format(new Date(turn.createdAt))}</span>
          </header>

          {turn.status === "working" && (
            adminChat ? <>
              <span className="sr-only" role="status">{progressLabels[turn.progress]}</span>
              <ReasoningPanel status={turn.status} progress={turn.progress} history={steps} />
            </> : (
              <LiveGroundingBar steps={steps} working={true} hasPreview={Boolean(turn.previewExperience)} />
            )
          )}
          {!adminChat && arrivedLive && turn.status === "completed" && steps.length > 1 && (
            <LiveGroundingBar steps={steps} working={false} />
          )}
          {adminChat && steps.length > 0 && turn.status === "completed" && (
            <ReasoningPanel
              status={turn.status}
              progress={turn.progress}
              history={steps}
              experience={experience}
              actionMode={turn.actionMode}
              semanticRoute={turn.semanticRoute}
              customerLookup={turn.customerLookup}
              emotionalState={turn.emotionalState}
              providerArbitration={turn.providerArbitration}
              surfaceArbitration={turn.surfaceArbitration}
              piiRedaction={turn.piiRedaction}
            />
          )}
          {!adminChat && turn.status === "completed" && (
            <ExpertiseTurnBanner mode={expertiseMode} turn={turn} />
          )}
          <LiveReplyContext.Provider value={isLiveReply}>
            <LiveCardHandoffContext.Provider value={handoffContext}>
              <SmoothResizeFrame live={isLiveReply} settled={turn.status === "completed"}>
                <SmoothSurfaceHost live={isLiveReply}>
                  {!adminChat && turn.status === "working" && !turn.previewExperience && <ReplyLoading />}
                  {(turn.status !== "working" || turn.previewExperience) && <MessagePrimitive.Parts components={replyParts} />}
                  {!adminChat && turn.status === "working" && turn.previewExperience
                    && !turn.previewExperience.blocks.some((b) => b.component === "PznBlueprintSlot")
                    && <ReplyIndicator label="Checking for recommendations." />}
                  {!recommendation && companion}
                  {invokedAgentCard}
                  {showStandaloneGrowthGraph && portfolioHistory && (
                    <PortfolioHistory history={portfolioHistory} autoPlay={isLiveReply} title="Portfolio growth over time" />
                  )}
                  {showPromptFlowDiagram && (
                    <PromptFlowDiagram
                      turns={conversationTurns ?? [turn]}
                      currentTurn={turn}
                      personaLabel={activeProfile?.displayName}
                      personaMid={activeProfile?.personaId}
                      compact={!askedForPromptFlow}
                    />
                  )}
                  {governedEditCard}
                  {continuityCard}
                </SmoothSurfaceHost>
              </SmoothResizeFrame>
            </LiveCardHandoffContext.Provider>
          </LiveReplyContext.Provider>

          {turn.status === "completed" && latest?.id === turn.id && <span className="sr-only" role="status">Response ready.</span>}
          {(turn.status === "failed" || turn.status === "cancelled") && latest?.id === turn.id && (
            <button type="button" disabled={pending} className="secondary-button retry" onClick={() => retry(turn.id)}>
              <RotateCcw size={15} />Retry
            </button>
          )}
          {experience?.status === "ready" && experience.outcome !== "create_rule" && (
            <footer className="reply-footer">
              <div style={{ display: "inline-flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                {experience.blocks.length > 0 && (
                  <>
                    <button
                      type="button"
                      className={"reply-canvas-btn" + (pinnedTurnId === turn.id ? " is-active" : "")}
                      aria-pressed={pinnedTurnId === turn.id}
                      onClick={() => pinCanvas(turn)}
                    >
                      <PanelRightOpen size={13} aria-hidden="true" />
                      {pinnedTurnId === turn.id ? "In Living Canvas" : "Open in Canvas"}
                    </button>
                    {!adminChat && clipToMenu && (() => {
                      const alreadyPinned = Boolean(pinnedMenuTurnIds?.has(turn.id));
                      return (
                        <button
                          type="button"
                          className={"reply-canvas-btn" + (alreadyPinned ? " is-active" : "")}
                          aria-pressed={alreadyPinned}
                          title={alreadyPinned ? "Pinned permanently in your Main Menu as a live card" : "Clip this UI card permanently to your Main Menu (stays live)"}
                          onClick={() => clipToMenu(turn)}
                        >
                          {alreadyPinned ? <Check size={13} aria-hidden="true" /> : <Pin size={13} aria-hidden="true" />}
                          {alreadyPinned ? "Pinned to Menu" : "Pin to Menu"}
                        </button>
                      );
                    })()}
                  </>
                )}
                {!adminChat && !askedForPromptFlow && (
                  <button
                    type="button"
                    className={"reply-canvas-btn" + (flowDiagramOpen ? " is-active" : "")}
                    aria-pressed={flowDiagramOpen}
                    title="Show the live end-to-end execution flow diagram for this prompt"
                    onClick={() => setFlowDiagramOpen((v) => !v)}
                  >
                    <GitBranch size={13} aria-hidden="true" />
                    {flowDiagramOpen ? "Hide flow diagram" : "Flow diagram"}
                  </button>
                )}
                {adminChat && arb && (
                  <button
                    type="button"
                    className={"reply-canvas-btn sphoton-arb-pill" + (arbOpen ? " is-active" : "")}
                    aria-expanded={arbOpen}
                    title="Inspect sphoton 5-class surface arbitration (Main > Tasks > NBA)"
                    onClick={() => setArbOpen((open) => !open)}
                  >
                    <Layers size={12} aria-hidden="true" />
                    sphoton · 1 Main
                    {arb.placedTasks > 0 ? ` · ${arb.placedTasks} Task` : ""}
                    {effectivePlacedNba > 0 ? ` · ${effectivePlacedNba} NBA` : ""}
                    {dismissedNbaId ? " · NBA dismissed" : arb.suppressed.length > 0 ? ` · ${arb.suppressed.length} held` : ""}
                  </button>
                )}
                <TurnRichActions
                  turn={turn}
                  pending={pending}
                  pinnedInCanvas={pinnedTurnId === turn.id}
                  onPinCanvas={pinCanvas}
                  onReframe={runPrompt}
                  onBranch={branchTurn}
                >{recommendation && companion}</TurnRichActions>
              </div>
              <div className="feedback-controls" role="group" aria-label="Response feedback">
                <SpeakButton text={experience.question ?? experience.intro} />
                <span className="feedback-label">Was this helpful?</span>
                <button className="icon-button" type="button" aria-label="Helpful" aria-pressed={turn.feedback === "helpful"}
                  onClick={() => feedback(turn.id, experience.experienceId, "helpful")}><ThumbsUp size={15} /></button>
                <button className="icon-button" type="button" aria-label="Unhelpful" aria-pressed={turn.feedback === "unhelpful"}
                  onClick={() => feedback(turn.id, experience.experienceId, "unhelpful")}><ThumbsDown size={15} /></button>
              </div>
            </footer>
          )}
          {adminChat && arb && arbOpen && <SurfaceArbitrationDrawer trace={arb} dismissedNbaId={dismissedNbaId} />}
        </div>
      </div>
    </MessagePrimitive.Root>
  );
}
