import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowUp,
  BookOpen,
  CheckCircle2,
  FileText,
  Layers,
  MessageSquare,
  PanelLeft,
  Play,
  Plus,
  Rocket,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import type {
  PznCopilotActionLog,
  PznCopilotCard,
  PznRuleClause,
  PznStudioWorkspaceState,
} from "../../packages/contracts/self-service-pzn";
import { pznOperatorLabels, recommendationContextLabel, wealthRecommendationsTopic } from "../../packages/contracts/self-service-pzn";
import { api, toolSetupErrorMessage } from "./api";
import { ContextMatrixWidget, RuleBuilderWidget, RulesCatalogWidget } from "./recommendation-widgets";
import { ApprovalQueueWidget, ApprovalRequestCard } from "./recommendation-approvals";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp?: string;
  generatedBy?: "copilot_llm" | "deterministic";
  actionsExecuted?: PznCopilotActionLog[];
  cards?: PznCopilotCard[];
  suggestedPrompts?: string[];
  error?: boolean;
};

type PznChatThread = {
  id: string;
  title: string;
  updatedAt: number;
  activeContextId?: string;
  messages: ChatMessage[];
};

const PZN_THREADS_STORAGE_KEY = "cep-rec-workspace-threads-v1";
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function loadStoredPznThreads(): PznChatThread[] {
  try {
    const raw = localStorage.getItem(PZN_THREADS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
  } catch {
    return [];
  }
}

function saveStoredPznThreads(threads: PznChatThread[]) {
  try {
    localStorage.setItem(PZN_THREADS_STORAGE_KEY, JSON.stringify(threads.slice(0, 20)));
  } catch { /* ignore storage quota */ }
}

const STARTER_PROMPTS = [
  {
    icon: Layers,
    title: "1. Context & Treatment Map Creator",
    subtitle: "Create a context, inspect subcontexts, and view all attached contents & rules",
    prompt: "Show all contexts with attached contents and rules",
  },
  {
    icon: FileText,
    title: "2. Content Creator & Rule Publish",
    subtitle: "Create enriched Treasury Ladder content, bind a TS rule (cash > $20k), attach & publish v1",
    prompt: "Create a Treasury Ladder recommendation for customers with cash over $20,000, attach it to a new context treasury-nudge, and publish it",
  },
  {
    icon: SlidersHorizontal,
    title: "3. Treatment Selector Rule Builder",
    subtitle: "Open the interactive TS rule builder widget bound to live Data Dictionary attributes",
    prompt: "Open the interactive rule builder widget",
  },
  {
    icon: Play,
    title: "4. Test Live Treatment Resolver (MID)",
    subtitle: "Send Alice Morgan & Jordan Lee MIDs to TS + Treatment Resolver and compare resolved content",
    prompt: `Test ${wealthRecommendationsTopic.displayName} for Alice Morgan and Jordan Lee`,
  },
];

function formatRichText(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={idx} className="pzn-code">{part.slice(1, -1)}</code>;
    }
    return <span key={idx}>{part}</span>;
  });
}

export function InlineCard({
  card,
  workspace,
  activeMid,
  busy,
  onWorkspaceChange,
  onSendPrompt,
}: {
  card: PznCopilotCard;
  workspace: PznStudioWorkspaceState;
  activeMid?: string;
  busy: boolean;
  onWorkspaceChange?: (ws: PznStudioWorkspaceState) => void;
  onSendPrompt: (prompt: string) => void;
}) {
  const effectiveMid = activeMid ?? workspace.customers[0]?.syntheticMid ?? "DEMO-MID-1001";

  if (card.kind === "approval_request") {
    return (
      <ApprovalRequestCard
        approval={card.approval}
        onWorkspaceChange={onWorkspaceChange}
        onRunPrompt={onSendPrompt}
      />
    );
  }

  if (card.kind === "approvals_queue_widget") {
    return <ApprovalQueueWidget onWorkspaceChange={onWorkspaceChange} onRunPrompt={onSendPrompt} />;
  }

  if (card.kind === "rule_builder_widget") {
    return (
      <RuleBuilderWidget
        workspace={workspace}
        activeMid={effectiveMid}
        initialNamespaceId={card.initialNamespaceId}
        initialAttributeId={card.initialAttributeId}
        onWorkspaceChange={(ws) => onWorkspaceChange?.(ws)}
        onRunPrompt={onSendPrompt}
      />
    );
  }

  if (card.kind === "rules_catalog_widget") {
    return (
      <RulesCatalogWidget
        workspace={workspace}
        activeMid={effectiveMid}
        onRunPrompt={onSendPrompt}
      />
    );
  }

  if (card.kind === "context_matrix_widget") {
    return (
      <ContextMatrixWidget
        workspace={workspace}
        activeMid={effectiveMid}
        onWorkspaceChange={(ws) => onWorkspaceChange?.(ws)}
        onRunPrompt={onSendPrompt}
      />
    );
  }

  if (card.kind === "dictionary") {
    return (
      <div className="pzn-chat-card">
        <div className="pzn-chat-card-head">
          <span className="pzn-stage-kicker"><BookOpen size={13} /> Data Dictionary &amp; Business Definitions</span>
          <span className="pzn-badge">{card.namespaces.length} namespace(s)</span>
        </div>
        <div className="pzn-list">
          {card.namespaces.map((ns) => (
            <div key={ns.id} className="pzn-chat-ns-block">
              <div className="pzn-attr-head">
                <div>
                  <strong>{ns.displayName}</strong> <span className="pzn-code">{ns.id}.*</span>
                </div>
                <span className="pzn-badge">Owner: {ns.owner}</span>
              </div>
              <p className="pzn-subtitle" style={{ fontSize: "0.82rem", margin: "2px 0 6px" }}>{ns.businessDefinition}</p>
              <div className="pzn-chat-attr-grid">
                {ns.attributes.map((attr) => {
                  const fullKey = `${ns.id}.${attr.id}`;
                  const isHighlight = card.highlightKey === fullKey;
                  return (
                    <div key={attr.id} className={"pzn-attr-card" + (isHighlight ? " is-highlight" : "")}>
                      <div className="pzn-attr-head">
                        <span className="pzn-code">{fullKey}</span>
                        <span className="pzn-badge">{attr.dataType}{attr.unit ? ` (${attr.unit})` : ""}</span>
                      </div>
                      <strong style={{ fontSize: "0.86rem" }}>{attr.displayName}</strong>
                      <p className="pzn-subtitle" style={{ fontSize: "0.79rem", color: "var(--text)" }}>{attr.businessDefinition}</p>
                      <div className="pzn-list-meta" style={{ fontSize: "0.73rem" }}>
                        <span>Ops: {attr.allowedOperators.join(", ")}</span>
                        <span>Resolver: {attr.resolverPath}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (card.kind === "content") {
    const c = card.content;
    return (
      <div className="pzn-exp-card">
        <div className="pzn-attr-head">
          <span className="pzn-stage-kicker"><FileText size={13} /> Text Content · Experience Preview</span>
          <div className="pzn-btn-row">
            <span className="pzn-code">{c.contentId}</span>
            <span className="pzn-badge is-published">{c.status} v{c.version}</span>
          </div>
        </div>
        <h4>{c.title}</h4>
        {c.headline && <p className="pzn-exp-headline">{c.headline}</p>}
        <p className="pzn-exp-body">{c.body}</p>
        {c.ctaLabel && (
          <div className="pzn-btn-row" style={{ marginTop: 4 }}>
            <span className="pzn-badge is-published">{c.ctaLabel}</span>
          </div>
        )}
        {c.disclosureText && <p className="pzn-exp-disclosure">{c.disclosureText}</p>}
      </div>
    );
  }

  if (card.kind === "rule") {
    const r = card.rule;
    const clauses = r.rootGroup.children.filter((ch): ch is PznRuleClause => ch.kind === "clause");
    const attrMap = new Map<string, (typeof workspace.dictionary.namespaces)[number]["attributes"][number]>(
      workspace.dictionary.namespaces.flatMap((ns) => ns.attributes.map((a) => [`${ns.id}.${a.id}`, a] as const)),
    );
    return (
      <div className="pzn-chat-card">
        <div className="pzn-chat-card-head">
          <span className="pzn-stage-kicker"><SlidersHorizontal size={13} /> Data Dictionary Rule ({r.rootGroup.combinator})</span>
          <div className="pzn-btn-row">
            <span className="pzn-code">{r.ruleId}</span>
            <span className={"pzn-badge " + (r.effect === "include_when_true" ? "is-published" : "is-warn")}>
              {r.effect === "include_when_true" ? "Include when TRUE" : "Suppress when TRUE"}
            </span>
          </div>
        </div>
        <strong>{r.name}</strong>
        <p className="pzn-subtitle" style={{ fontSize: "0.83rem" }}>{r.businessDescription}</p>
        <div className="pzn-list">
          {clauses.map((cl) => {
            const key = `${cl.namespaceId}.${cl.attributeId}`;
            const attr = attrMap.get(key);
            return (
              <div key={cl.id} className="pzn-biz-def">
                <strong>{key}</strong> {pznOperatorLabels[cl.operator]} <strong>{String(cl.value ?? "")}</strong>
                {attr && <span> — {attr.businessDefinition}</span>}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (card.kind === "context") {
    const ctx = card.context;
    const contentMap = new Map(card.contents.map((c) => [c.contentId, c]));
    const ruleMap = new Map(card.rules.map((r) => [r.ruleId, r]));
    return (
      <div className="pzn-chat-card">
        <div className="pzn-chat-card-head">
          <span className="pzn-stage-kicker"><Layers size={13} /> Context Definition</span>
          <div className="pzn-btn-row">
            <span className="pzn-code">{ctx.contextId}</span>
            <span className={"pzn-badge " + (ctx.status === "published" ? "is-published" : "is-draft")}>
              {ctx.status === "published" ? `Published v${ctx.publishedVersion}` : "Draft"}
            </span>
          </div>
        </div>
        <strong>{recommendationContextLabel(ctx.contextId, ctx.displayName)}</strong>
        <p className="pzn-subtitle" style={{ fontSize: "0.83rem" }}>{ctx.description}</p>
        <div className="pzn-list">
          {ctx.attachments.map((att) => {
            const c = contentMap.get(att.contentId);
            return (
              <div key={att.contentId} className="pzn-attr-card">
                <div className="pzn-attr-head">
                  <div className="pzn-btn-row">
                    <span className="pzn-rank-pill">#{att.rank}</span>
                    <strong>{c?.title ?? att.contentId}</strong>
                  </div>
                  <span className="pzn-badge">{att.ruleIds.length ? `${att.ruleIds.length} rule(s) (${att.ruleMatchMode.toUpperCase()})` : "Always eligible"}</span>
                </div>
                {att.ruleIds.length > 0 && (
                  <div className="pzn-list-meta" style={{ fontSize: "0.78rem" }}>
                    Rules: {att.ruleIds.map((rId) => ruleMap.get(rId)?.name ?? rId).join(", ")}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="pzn-btn-row" style={{ marginTop: 4 }}>
          {ctx.status !== "published" || ctx.hasUnpublishedChanges ? (
            <button type="button" className="pzn-btn pzn-btn-primary pzn-btn-sm" disabled={busy} onClick={() => onSendPrompt(`Publish ${recommendationContextLabel(ctx.contextId)}`)}>
              <Rocket size={13} /> Publish to Treatment Selector
            </button>
          ) : (
            <button type="button" className="pzn-btn pzn-btn-sm" disabled={busy} onClick={() => onSendPrompt(`Unpublish ${recommendationContextLabel(ctx.contextId)}`)}>
              Unpublish
            </button>
          )}
          <button type="button" className="pzn-btn pzn-btn-sm" disabled={busy} onClick={() => onSendPrompt(`Test ${recommendationContextLabel(ctx.contextId)} for Alice Morgan and Jordan Lee`)}>
            <Play size={13} /> Run Live TS (Alice &amp; Jordan)
          </button>
        </div>
      </div>
    );
  }

  if (card.kind === "ts_evaluation") {
    const ev = card.evaluation;
    return (
      <div className="pzn-chat-card pzn-ts-trace-card">
        <div className="pzn-chat-card-head">
          <span className="pzn-stage-kicker"><Play size={13} /> Live Treatment Selector Run</span>
          <div className="pzn-btn-row">
            <strong>{ev.customerDisplayName}</strong>
            <span className="pzn-code">{ev.mid}</span>
            <span className="pzn-badge is-published">
              {ev.sourceMode === "published" ? `Published v${ev.publicationVersion}` : "Draft Preview"}
            </span>
            <span className="pzn-badge">{ev.durationMs}ms</span>
          </div>
        </div>

        {/* Rule Engine Results */}
        {ev.ruleResults.length > 0 && (
          <div className="pzn-list">
            {ev.ruleResults.map((r) => (
              <div key={r.ruleId} className="pzn-attr-card">
                <div className="pzn-attr-head">
                  <strong style={{ fontSize: "0.86rem" }}>Rule Engine · {r.ruleName}</strong>
                  <span className={"pzn-badge " + (r.effectiveAllow ? "is-pass" : "is-fail")}>
                    {r.matched ? "TRUE" : "FALSE"} → {r.effectiveAllow ? "ALLOW" : "FILTER OUT"}
                  </span>
                </div>
                {r.clauses.map((cl) => (
                  <div key={cl.clauseId} className="pzn-biz-def" style={{ fontSize: "0.78rem" }}>
                    {cl.passed ? "✓" : "✗"} {cl.reason}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}

        {/* Experience Layer Eligible vs Filtered Out */}
        <div className="pzn-pipeline-grid">
          <div className="pzn-list">
            <span className="pzn-stage-kicker" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <CheckCircle2 size={14} /> Eligible → Experience Layer ({ev.eligibleContents.length})
            </span>
            {ev.eligibleContents.length === 0 ? (
              <p className="pzn-subtitle" style={{ fontSize: "0.82rem" }}>0 eligible contents returned — Experience Layer suppresses placement.</p>
            ) : (
              ev.eligibleContents.map((item) => (
                <article key={item.contentId} className="pzn-exp-card">
                  <div className="pzn-attr-head">
                    <span className="pzn-rank-pill">#{item.rank}</span>
                    <span className="pzn-badge is-pass">ELIGIBLE</span>
                  </div>
                  <h4>{item.title}</h4>
                  {item.headline && <p className="pzn-exp-headline">{item.headline}</p>}
                  <p className="pzn-exp-body">{item.renderedBody}</p>
                  {item.ctaLabel && (
                    <div className="pzn-btn-row"><span className="pzn-badge is-published">{item.ctaLabel}</span></div>
                  )}
                </article>
              ))
            )}
          </div>

          <div className="pzn-list">
            <span className="pzn-stage-kicker" style={{ color: "#b45309", display: "inline-flex", alignItems: "center", gap: 5 }}>
              <XCircle size={14} /> Filtered Out ({ev.filteredOutContents.length})
            </span>
            {ev.filteredOutContents.length === 0 ? (
              <p className="pzn-subtitle" style={{ fontSize: "0.82rem" }}>All attached contents passed rule evaluation.</p>
            ) : (
              ev.filteredOutContents.map((item) => (
                <div key={item.contentId} className="pzn-filtered-card">
                  <div className="pzn-attr-head">
                    <strong style={{ fontSize: "0.86rem" }}>{item.title}</strong>
                    <span className="pzn-badge is-fail">{item.reasonCode}</span>
                  </div>
                  <p className="pzn-subtitle" style={{ fontSize: "0.78rem", color: "var(--text)" }}>{item.reason}</p>
                </div>
              ))
            )}
          </div>
        </div>

        <details>
          <summary style={{ cursor: "pointer", fontSize: "0.78rem", fontWeight: 600, color: "var(--muted)" }}>
            Inspect Hydrated Attributes &amp; Experience JSON Payload
          </summary>
          <div className="pzn-attr-kv-grid" style={{ marginTop: 8 }}>
            {Object.entries(ev.resolvedAttributes)
              .filter(([, v]) => v !== undefined && v !== null)
              .map(([k, v]) => (
                <div key={k} className="pzn-attr-kv">
                  <span>{k}</span>
                  <strong>{String(v)}</strong>
                </div>
              ))}
          </div>
          <pre style={{ fontSize: "0.73rem", overflowX: "auto", padding: 10, borderRadius: 8, background: "var(--surface-2)", marginTop: 8 }}>
            {JSON.stringify(ev.experiencePayload, null, 2)}
          </pre>
        </details>

        <div className="pzn-btn-row">
          <button
            type="button"
            className="pzn-btn pzn-btn-sm"
            disabled={busy}
            onClick={() => onSendPrompt(`Simulate ${recommendationContextLabel(ev.contextId)} for ${ev.customerDisplayName} with portfolio.cash_usd = 5000`)}
          >
            What-if: Cash = $5,000
          </button>
          {workspace.customers
            .filter((c) => c.syntheticMid !== ev.mid)
            .slice(0, 2)
            .map((c) => (
              <button
                key={c.syntheticMid}
                type="button"
                className="pzn-btn pzn-btn-sm"
                disabled={busy}
                onClick={() => onSendPrompt(`Test ${recommendationContextLabel(ev.contextId)} for ${c.displayName}`)}
              >
                Run for {c.displayName}
              </button>
            ))}
        </div>
      </div>
    );
  }

  // catalog_summary
  return (
    <div className="pzn-chat-card">
      <div className="pzn-chat-card-head">
        <span className="pzn-stage-kicker"><Layers size={13} /> Recommendation Self-Service Catalog</span>
        <span className="pzn-badge">{card.contexts.length} Contexts · {card.contentsCount} Contents · {card.rulesCount} Rules · {card.attrCount} Dictionary Attrs</span>
      </div>
      <div className="pzn-list">
        {card.contexts.map((ctx) => (
          <div key={ctx.contextId} className="pzn-attr-card">
            <div className="pzn-attr-head">
              <div className="pzn-btn-row">
                <strong>{recommendationContextLabel(ctx.contextId, ctx.displayName)}</strong>
                <span className="pzn-code">{ctx.contextId}</span>
                <span className={"pzn-badge " + (ctx.status === "published" ? "is-published" : "is-draft")}>
                  {ctx.status === "published" ? `Published v${ctx.publishedVersion}` : "Draft"}
                </span>
              </div>
              <div className="pzn-btn-row">
                {ctx.status !== "published" && (
                  <button type="button" className="pzn-btn pzn-btn-primary pzn-btn-sm" disabled={busy} onClick={() => onSendPrompt(`Publish ${recommendationContextLabel(ctx.contextId)}`)}>
                    Publish
                  </button>
                )}
                <button type="button" className="pzn-btn pzn-btn-sm" disabled={busy} onClick={() => onSendPrompt(`Test ${recommendationContextLabel(ctx.contextId)} for Alice Morgan and Jordan Lee`)}>
                  <Play size={12} /> Run TS
                </button>
              </div>
            </div>
            <p className="pzn-subtitle" style={{ fontSize: "0.8rem" }}>{ctx.description}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function RecommendationChatExperience({
  workspace,
  onWorkspaceChange,
  onOpenClassic,
}: {
  workspace: PznStudioWorkspaceState;
  onWorkspaceChange: (ws: PznStudioWorkspaceState) => void;
  onOpenClassic: () => void;
}) {
  const [threads, setThreads] = useState<PznChatThread[]>(() => loadStoredPznThreads());
  const [activeThreadId, setActiveThreadId] = useState<string | null>(() => loadStoredPznThreads()[0]?.id ?? null);
  const [threadsRailOpen, setThreadsRailOpen] = useState(true);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeContextId, setActiveContextId] = useState<string | undefined>(workspace.contexts[0]?.contextId);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId],
  );
  const messages = activeThread?.messages ?? [];

  useEffect(() => {
    saveStoredPznThreads(threads);
  }, [threads]);

  useEffect(() => {
    if (messages.length > 0 || busy) {
      scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, busy, activeThreadId]);

  function startNewChat() {
    if (busy) return;
    const blankThread: PznChatThread = {
      id: "pzn_chat_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      title: "New Chat",
      updatedAt: Date.now(),
      activeContextId: workspace.contexts[0]?.contextId,
      messages: [],
    };
    setThreads((prev) => {
      // Reuse existing empty draft at top if user clicks New Chat twice in a row
      if (prev[0] && prev[0].messages.length === 0) {
        setActiveThreadId(prev[0].id);
        return prev;
      }
      setActiveThreadId(blankThread.id);
      return [blankThread, ...prev].slice(0, 20);
    });
    setInput("");
    setActiveContextId(workspace.contexts[0]?.contextId);
    setTimeout(() => inputRef.current?.focus(), 20);
  }

  function deleteThread(id: string) {
    if (busy) return;
    setThreads((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (activeThreadId === id) {
        setActiveThreadId(next[0]?.id ?? null);
      }
      return next;
    });
  }

  async function send(textOverride?: string) {
    const trimmed = (textOverride ?? input).trim();
    if (!trimmed || busy) return;
    setInput("");
    const nowLabel = timeFormat.format(new Date());
    const userMsg: ChatMessage = { id: "u_" + Date.now(), role: "user", text: trimmed, timestamp: nowLabel };

    let targetThreadId = activeThreadId;
    const existing = threads.find((t) => t.id === targetThreadId);
    const priorMessages = existing?.messages ?? [];
    const nextHistory = [...priorMessages, userMsg].slice(-10).map((m) => ({ role: m.role, text: m.text }));
    const shortTitle = trimmed.length > 48 ? trimmed.slice(0, 46).trimEnd() + "…" : trimmed;

    if (!existing) {
      targetThreadId = "pzn_chat_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
      const created: PznChatThread = {
        id: targetThreadId,
        title: shortTitle,
        updatedAt: Date.now(),
        activeContextId,
        messages: [userMsg],
      };
      setThreads((prev) => [created, ...prev].slice(0, 20));
      setActiveThreadId(targetThreadId);
    } else {
      setThreads((prev) =>
        prev
          .map((t) =>
            t.id === targetThreadId
              ? {
                  ...t,
                  title: t.messages.length === 0 ? shortTitle : t.title,
                  updatedAt: Date.now(),
                  messages: [...t.messages, userMsg],
                }
              : t,
          )
          .sort((a, b) => b.updatedAt - a.updatedAt),
      );
    }

    setBusy(true);
    try {
      const res = await api.pznCopilot({
        message: trimmed,
        history: nextHistory,
        ...(activeContextId ? { activeContextId } : {}),
      });
      onWorkspaceChange(res.workspace);
      if (res.activeContextId) setActiveContextId(res.activeContextId);
      const assistantMsg: ChatMessage = {
        id: "a_" + Date.now(),
        role: "assistant",
        text: res.reply,
        timestamp: timeFormat.format(new Date()),
        generatedBy: res.generatedBy,
        actionsExecuted: res.actionsExecuted,
        cards: res.cards,
        suggestedPrompts: res.suggestedPrompts,
      };
      setThreads((prev) =>
        prev.map((t) =>
          t.id === targetThreadId
            ? {
                ...t,
                updatedAt: Date.now(),
                activeContextId: res.activeContextId ?? t.activeContextId,
                messages: [...t.messages, assistantMsg],
              }
            : t,
        ),
      );
    } catch (err) {
      const errMsg: ChatMessage = {
        id: "e_" + Date.now(),
        role: "assistant",
        text: toolSetupErrorMessage(err),
        timestamp: timeFormat.format(new Date()),
        error: true,
      };
      setThreads((prev) =>
        prev.map((t) =>
          t.id === targetThreadId
            ? { ...t, updatedAt: Date.now(), messages: [...t.messages, errMsg] }
            : t,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  }

  const publishedCount = workspace.contexts.filter((c) => c.status === "published" && c.publishedVersion > 0).length;
  const totalAttrs = workspace.dictionary.namespaces.reduce((acc, ns) => acc + ns.attributes.length, 0);

  return (
    <div className="pzn-chat-shell">
      <header className="pzn-chat-topbar">
        <div className="pzn-chat-topbar-left">
          <div className="pzn-chat-title-row">
            <Sparkles size={18} className="pzn-chat-spark" aria-hidden="true" />
            <h1>Recommendation Self-Service Copilot</h1>
          </div>
          <div className="pzn-chat-stat-pills">
            <span className="pzn-badge is-published">{publishedCount} Published Contexts</span>
            <span className="pzn-badge">{workspace.contents.length} Contents</span>
            <span className="pzn-badge">{workspace.rules.length} Rules</span>
            <span className="pzn-badge">{totalAttrs} Dictionary Attrs</span>
          </div>
        </div>
        <div className="pzn-btn-row">
          <button
            type="button"
            className="pzn-btn pzn-btn-sm"
            onClick={() => setThreadsRailOpen((o) => !o)}
            aria-pressed={threadsRailOpen}
            title="Toggle chat history"
          >
            <PanelLeft size={13} /> Chats ({threads.length})
          </button>
          <button
            type="button"
            className="pzn-btn pzn-btn-sm pzn-btn-primary"
            disabled={busy}
            onClick={startNewChat}
          >
            <Plus size={13} /> New Chat
          </button>
          <a href="/recommendations" className="pzn-btn pzn-btn-sm" style={{ textDecoration: "none" }}>
            <Layers size={13} /> Open Full Workspace
          </a>
          <div className="pzn-mode-switch" role="group" aria-label="Studio mode">
            <button type="button" className="is-active" aria-pressed="true">
              <MessageSquare size={13} /> Chat Studio
            </button>
            <button type="button" onClick={onOpenClassic} aria-pressed="false">
              <Layers size={13} /> Treatment Map &amp; Forms
            </button>
          </div>
        </div>
      </header>

      <div className="pzn-chat-body">
        {threadsRailOpen && (
          <aside className="pzn-chat-threads-rail" aria-label="Recommendation chats">
            <button
              type="button"
              className="pzn-threads-new-btn"
              disabled={busy}
              onClick={startNewChat}
            >
              <Plus size={14} aria-hidden="true" />
              <span>New Chat</span>
            </button>
            <div className="pzn-threads-list">
              {threads.length === 0 ? (
                <p className="pzn-threads-empty">No saved chats yet. Click <strong>New Chat</strong> or pick a starter card.</p>
              ) : (
                threads.map((t) => {
                  const isActive = t.id === activeThreadId;
                  return (
                    <div key={t.id} className={"pzn-thread-item" + (isActive ? " is-active" : "")}>
                      <button
                        type="button"
                        className="pzn-thread-select"
                        onClick={() => {
                          setActiveThreadId(t.id);
                          if (t.activeContextId) setActiveContextId(t.activeContextId);
                        }}
                        title={t.title}
                      >
                        <MessageSquare size={13} aria-hidden="true" />
                        <span className="pzn-thread-copy">
                          <strong>{t.title}</strong>
                          <small>{t.messages.length === 0 ? "Draft · empty" : `${t.messages.length} msg${t.messages.length === 1 ? "" : "s"}`}</small>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="pzn-thread-delete"
                        aria-label={`Delete chat ${t.title}`}
                        title="Delete chat"
                        onClick={() => deleteThread(t.id)}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}

        <div className="pzn-chat-main">
          <div className="pzn-chat-scroll">
        <div className="pzn-chat-thread">
          {messages.length === 0 ? (
            <div className="pzn-chat-welcome">
              <div className="pzn-chat-welcome-badge">
                <Sparkles size={14} /> Tenant 2 · Chat-First Recommendation Self-Service
              </div>
              <h2>Author Contexts, Enriched Content, TS Rules &amp; Treatment Resolver — all by chat.</h2>
              <p>
                Every command runs through governed <code>sfield</code> tools against the Recommendation Platform: create contexts, author resolved content, build Data Dictionary rules, publish versions, and test live MID evaluations.
              </p>

              <div className="pzn-starter-grid">
                {STARTER_PROMPTS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.title}
                      type="button"
                      className="pzn-starter-card"
                      disabled={busy}
                      onClick={() => void send(item.prompt)}
                    >
                      <div className="pzn-starter-head">
                        <Icon size={16} />
                        <strong>{item.title}</strong>
                      </div>
                      <span>{item.subtitle}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => (
              <div key={msg.id} className={"pzn-msg pzn-msg-" + msg.role}>
                {msg.role === "user" ? (
                  <div className="pzn-user-bubble">{msg.text}</div>
                ) : (
                  <div className={"pzn-assistant-bubble" + (msg.error ? " is-error" : "")}>
                    {msg.actionsExecuted && msg.actionsExecuted.length > 0 && (
                      <div className="pzn-action-pills">
                        <span className="pzn-badge">
                          {msg.generatedBy === "copilot_llm" ? "Copilot ACP" : "Self-Service Engine"}
                        </span>
                        {msg.actionsExecuted.map((a, aIdx) => (
                          <span
                            key={aIdx}
                            className={"pzn-badge " + (a.status === "ok" ? "is-pass" : a.status === "pending" ? "is-warn" : "is-fail")}
                            title={a.sfieldRunId ? `sfield run ${a.sfieldRunId} · ${a.summary}` : a.summary}
                          >
                            {a.status === "ok" ? "✓" : a.status === "pending" ? "⏳" : "✗"} {a.sfieldToolRef ?? a.tool}
                          </span>
                        ))}
                      </div>
                    )}
                    <p className="pzn-assistant-text">{formatRichText(msg.text)}</p>
                    {msg.cards && msg.cards.length > 0 && (
                      <div className="pzn-chat-cards">
                        {msg.cards.map((card, cIdx) => (
                          <InlineCard
                            key={cIdx}
                            card={card}
                            workspace={workspace}
                            busy={busy}
                            onWorkspaceChange={onWorkspaceChange}
                            onSendPrompt={(p) => void send(p)}
                          />
                        ))}
                      </div>
                    )}
                    {idx === messages.length - 1 && msg.suggestedPrompts && msg.suggestedPrompts.length > 0 && (
                      <div className="pzn-followups">
                        {msg.suggestedPrompts.map((sp) => (
                          <button key={sp} type="button" className="pzn-followup-chip" disabled={busy} onClick={() => void send(sp)}>
                            <Sparkles size={12} /> {sp}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
          {busy && (
            <div className="pzn-msg pzn-msg-assistant">
              <div className="pzn-assistant-bubble">
                <span className="pzn-subtitle">Running Self-Service tools, Data Dictionary checks, and Treatment Selector…</span>
              </div>
            </div>
          )}
          <div ref={scrollEndRef} />
        </div>
      </div>

      <footer className="pzn-chat-composer-wrap">
        <form
          className="pzn-chat-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            ref={inputRef}
            id="pzn-copilot-input"
            rows={1}
            value={input}
            disabled={busy}
            onKeyDown={onKeyDown}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Describe a context, text content, Data Dictionary rule, publish action, or live MID test…"
            aria-label="Ask Recommendation Self-Service Copilot"
          />
          <button type="submit" className="pzn-send-btn" disabled={busy || !input.trim()} aria-label="Send message">
            <ArrowUp size={17} />
          </button>
        </form>
      </footer>
        </div>
      </div>
    </div>
  );
}
