import type {
  ContextualContinuityCard,
  ContextualContinuityItem,
  CustomerLookupSummary,
} from "../../packages/contracts/api";
import { formatPortfolioAmount } from "../../packages/contracts/portfolio";
import { findProfileById } from "../../packages/customer-profiles";
import type { ApprovalStore } from "./approval-store";
import type { CustomerGoalStore } from "./goal-store";
import type { OpsIncidentStore } from "./ops-store";
import type { SalesDealStore } from "./sales-store";
import type { ConversationRecord, Store } from "./store";

const TRIVIAL_SMALL_TALK = new Set([
  "hi", "hello", "hey", "hey there", "hi there", "good morning", "good afternoon", "good evening",
  "how are you", "how are you doing", "how's it going", "hows it going", "what's up", "whats up",
  "thanks", "thank you", "ok", "okay", "cool", "nice", "great", "new conversation",
]);

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/[?!.,]+$/g, "").replace(/\s+/g, " ");
}

function isTrivialMessage(text: string): boolean {
  const norm = normalizeText(text);
  if (!norm || norm.length <= 2) return true;
  return TRIVIAL_SMALL_TALK.has(norm);
}

function truncate(value: string, max = 56): string {
  const clean = value.trim().replace(/\s+/g, " ");
  if (clean.length <= max) return clean;
  return clean.slice(0, max - 1).trimEnd() + "…";
}

function formatRelativeTime(timestampMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.round((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay === 1) return "Yesterday";
  return `${diffDay}d ago`;
}

export interface ContextualContinuityInput {
  conversation: ConversationRecord;
  currentTurnId: string;
  principalId: string;
  operatorName?: string;
  fundingStatus: "funded" | "unfunded";
  now: number;
  store: Store;
  customerLookup?: CustomerLookupSummary;
  approvalStore?: ApprovalStore;
  goalStore?: CustomerGoalStore;
  opsStore?: OpsIncidentStore;
  salesStore?: SalesDealStore;
}

/**
 * Builds a Customer 360 + past-interaction continuity card for unmapped or
 * conversational turns (e.g. "how are you", small talk, or unmatched prompts).
 * Only verified Customer 360 flags, real goals, real pending approvals, real
 * domain queues, and real prior threads are surfaced — never fabricated values.
 */
export function buildContextualContinuity(input: ContextualContinuityInput): ContextualContinuityCard | undefined {
  const {
    conversation,
    currentTurnId,
    principalId,
    operatorName,
    fundingStatus,
    now,
    store,
    customerLookup,
    approvalStore,
    goalStore,
    opsStore,
    salesStore,
  } = input;

  if (conversation.audience === "admin") return undefined;

  const domainId = conversation.domainId ?? "wealth";
  const persona = domainId === "wealth" ? findProfileById(conversation.personaId) : undefined;
  const recentTopics: ContextualContinuityItem[] = [];
  const pendingItems: ContextualContinuityItem[] = [];
  const seenPrompts = new Set<string>();

  const pushRecent = (item: ContextualContinuityItem) => {
    if (recentTopics.length >= 3) return;
    const key = normalizeText(item.label);
    if (!key || recentTopics.some((existing) => normalizeText(existing.label) === key)) return;
    recentTopics.push(item);
    seenPrompts.add(normalizeText(item.prompt));
  };

  const pushPending = (item: ContextualContinuityItem) => {
    if (pendingItems.length >= 4) return;
    const key = normalizeText(item.label);
    if (!key || pendingItems.some((existing) => normalizeText(existing.label) === key)) return;
    pendingItems.push(item);
    seenPrompts.add(normalizeText(item.prompt));
  };

  // 1. Check earlier substantive turns inside the CURRENT conversation first
  const currentTurns = store
    .conversationTurns(conversation.id)
    .filter((t) => t.public.id !== currentTurnId && t.public.status === "completed");
  const lastSubstantiveTurn = [...currentTurns]
    .reverse()
    .find((t) => !isTrivialMessage(t.public.message) && (t.trace.intentId || (t.public.experience?.blocks.length ?? 0) > 0));
  if (lastSubstantiveTurn) {
    const topicLabel = truncate(lastSubstantiveTurn.public.message, 52);
    pushRecent({
      id: `current-thread:${lastSubstantiveTurn.public.id}`,
      label: topicLabel,
      detail: "Earlier in this conversation",
      badge: "This chat",
      prompt: `Let's continue with: ${lastSubstantiveTurn.public.message}`,
    });
  }

  // 2. Check past conversations for this user / persona in the same domain
  const viewer = domainId === "wealth"
    ? { customer: conversation.personaId, operator: operatorName }
    : { operator: operatorName };
  const pastConversations = store
    .conversations(principalId, Boolean(operatorName), viewer)
    .filter((c) =>
      c.id !== conversation.id
      && c.archivedAt === undefined
      && c.audience !== "admin"
      && (c.domainId ?? "wealth") === domainId
      && (domainId !== "wealth" || c.personaId === conversation.personaId),
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);

  for (const past of pastConversations) {
    if (recentTopics.length >= 3) break;
    const turns = store.conversationTurns(past.id);
    const substantiveTurns = turns.filter((t) => !isTrivialMessage(t.public.message));
    const meaningfulTitle = !isTrivialMessage(past.title) ? past.title : substantiveTurns[substantiveTurns.length - 1]?.public.message;
    if (!meaningfulTitle || isTrivialMessage(meaningfulTitle)) continue;

    const cleanLabel = truncate(meaningfulTitle, 52);
    const turnCount = turns.length;
    const rel = formatRelativeTime(past.updatedAt, now);
    const detail = turnCount > 0
      ? `Last active ${rel} · ${turnCount} ${turnCount === 1 ? "turn" : "turns"}`
      : `Last active ${rel}`;
    const lastPrompt = substantiveTurns[substantiveTurns.length - 1]?.public.message ?? meaningfulTitle;
    pushRecent({
      id: `past-thread:${past.id}`,
      label: cleanLabel,
      detail,
      badge: "Past chat",
      conversationId: past.id,
      prompt: `Continue our previous conversation about: ${truncate(lastPrompt, 90)}`,
    });
  }

  // 3. Gather verified pending items from Customer 360 & domain stores
  const pendingApprovals = approvalStore?.pending() ?? [];

  if (domainId === "wealth" && persona) {
    // 3a. Any pending governed approvals belonging to this customer
    const customerApprovals = pendingApprovals.filter(
      (rec) =>
        rec.recordId === persona.personaId
        || (
          (rec.domain === "customer360" || rec.domain === "stock_trade" || rec.domain === "workflow")
          && rec.requester?.toLowerCase() === persona.displayName.toLowerCase()
        ),
    );
    for (const rec of customerApprovals.slice(0, 2)) {
      pushPending({
        id: `approval:${rec.id}`,
        label: truncate(`Pending approval: ${rec.title}`, 58),
        detail: `${rec.riskLevel.toUpperCase()} risk · Awaiting review`,
        badge: "Approval",
        prompt: "Check the status of my pending approval requests.",
      });
    }

    // 3b. Unfunded account
    if (fundingStatus === "unfunded") {
      pushPending({
        id: "c360:unfunded",
        label: "Complete your first account deposit",
        detail: "Account is awaiting initial funding before investing",
        badge: "Action needed",
        prompt: "Walk me through funding my account.",
        actionKind: "preview_funding",
      });
    }

    // 3c. Missing beneficiaries in Customer 360
    if (persona.beneficiaryStatus === "missing") {
      pushPending({
        id: "c360:beneficiary-missing",
        label: "Add account beneficiaries",
        detail: "No beneficiaries currently on file in your Customer 360 profile",
        badge: "Pending",
        prompt: "Help me review and add beneficiaries for my account.",
      });
    }

    // 3d. Active savings / financial goals (prefer goalStore, fall back to Customer 360 home goal)
    const goals = goalStore?.list(persona.personaId) ?? [];
    const incompleteGoals = goals.filter((g) => g.targetCents > 0 && g.savedCents < g.targetCents);
    if (incompleteGoals.length > 0) {
      for (const goal of incompleteGoals.slice(0, 2)) {
        const pct = Math.min(100, Math.round((goal.savedCents / Math.max(goal.targetCents, 1)) * 100));
        const isHome = goal.category === "home" || goal.name.toLowerCase().includes("home");
        pushPending({
          id: `goal:${goal.id}`,
          label: `${truncate(goal.name, 36)} (${pct}% funded)`,
          detail: `${formatPortfolioAmount(goal.savedCents)} of ${formatPortfolioAmount(goal.targetCents)} saved`,
          badge: "Goal",
          prompt: isHome
            ? "Show my home-buying goal and savings progress."
            : `Show my ${goal.name} savings progress and plan.`,
        });
      }
    } else if (persona.homeGoalTargetCents > 0 && persona.homeGoalSavedCents < persona.homeGoalTargetCents) {
      const pct = Math.min(100, Math.round((persona.homeGoalSavedCents / Math.max(persona.homeGoalTargetCents, 1)) * 100));
      pushPending({
        id: "c360:home-goal",
        label: `Home-buying goal (${pct}% funded)`,
        detail: `${formatPortfolioAmount(persona.homeGoalSavedCents)} of ${formatPortfolioAmount(persona.homeGoalTargetCents)} saved`,
        badge: "Goal",
        prompt: "Show my home-buying goal and savings progress.",
      });
    }

    // 3e. Elevated cash balance in Customer 360
    if (fundingStatus === "funded" && persona.cashCents >= 10_000_00) {
      pushPending({
        id: "c360:idle-cash",
        label: `Review ${formatPortfolioAmount(persona.cashCents)} cash balance`,
        detail: "Available cash ready for portfolio allocation or savings goals",
        badge: "Portfolio",
        prompt: "Show my portfolio summary.",
      });
    }
  } else if (domainId === "it_ops") {
    const openIncidents = (opsStore?.list() ?? []).filter((inc) => inc.status !== "resolved");
    for (const inc of openIncidents.slice(0, 2)) {
      pushPending({
        id: `ops:${inc.id}`,
        label: truncate(`${inc.id}: ${inc.title}`, 56),
        detail: `${inc.service} · ${inc.status}`,
        badge: inc.severity,
        prompt: `Inspect incident ${inc.id} and check rollback readiness.`,
      });
    }
    const opsApprovals = pendingApprovals.filter((rec) => rec.domain === "ops_incident");
    if (opsApprovals.length > 0) {
      pushPending({
        id: `ops-approvals:${opsApprovals.length}`,
        label: `${opsApprovals.length} pending rollback/ops ${opsApprovals.length === 1 ? "approval" : "approvals"}`,
        detail: truncate(opsApprovals[0]!.title, 60),
        badge: "Approval",
        prompt: "Show pending approvals.",
      });
    }
  } else if (domainId === "sales_revops") {
    const pendingDeals = (salesStore?.list() ?? []).filter((d) => d.discountStatus === "pending");
    for (const deal of pendingDeals.slice(0, 2)) {
      pushPending({
        id: `sales:${deal.id}`,
        label: truncate(`${deal.accountName} (${deal.discountPct}% discount)`, 56),
        detail: `${deal.stage} · Awaiting Deal Desk approval`,
        badge: "Deal Desk",
        prompt: `Review deal ${deal.id} for ${deal.accountName}.`,
      });
    }
    const salesApprovals = pendingApprovals.filter((rec) => rec.domain === "sales_deal");
    if (salesApprovals.length > 0) {
      pushPending({
        id: `sales-approvals:${salesApprovals.length}`,
        label: `${salesApprovals.length} pending sales ${salesApprovals.length === 1 ? "approval" : "approvals"}`,
        detail: truncate(salesApprovals[0]!.title, 60),
        badge: "Approval",
        prompt: "Show pending approvals.",
      });
    }
  }

  // 4. "Looking for something else?" quick options (deduplicated against pending/recent prompts)
  const rawSomethingElse: ContextualContinuityItem[] =
    domainId === "it_ops"
      ? [
          { id: "else:ops-incidents", label: "Active incidents", prompt: "Show active P1 and P2 production incidents." },
          { id: "else:ops-approvals", label: "Approval queue", prompt: "Show pending approvals." },
        ]
      : domainId === "sales_revops"
        ? [
            { id: "else:sales-pipeline", label: "Active deals & pipeline", prompt: "Show active enterprise deals and pending discounts." },
            { id: "else:sales-approvals", label: "Approval queue", prompt: "Show pending approvals." },
          ]
        : [
            { id: "else:portfolio", label: "Portfolio summary", prompt: "Show my portfolio summary." },
            { id: "else:balances", label: "Compare balance types", prompt: "Compare available and current balance." },
            { id: "else:retirement", label: "Retirement accounts", prompt: "Show my retirement accounts." },
            { id: "else:address", label: "Update mailing address", prompt: "I need to update my mailing address." },
          ];

  const somethingElse = rawSomethingElse
    .filter((item) => !seenPrompts.has(normalizeText(item.prompt)))
    .slice(0, 3);

  // 5. Verified Customer 360 summary line
  const summaryParts: string[] = [];
  if (persona) {
    summaryParts.push(persona.displayName);
    if (customerLookup?.highlights?.length) {
      summaryParts.push(...customerLookup.highlights.slice(0, 3));
    } else {
      summaryParts.push(fundingStatus === "funded" ? "Account funded" : "Awaiting first deposit");
      summaryParts.push(persona.beneficiaryStatus === "missing" ? "Beneficiaries missing" : "Beneficiaries on file");
    }
  }

  const headline =
    recentTopics.length > 0 && pendingItems.length > 0
      ? "Would you like to continue a recent topic, take a look at these pending items, or are you looking for something else?"
      : pendingItems.length > 0
        ? "Would you like to take a look at these pending items from your profile, or are you looking for something else?"
        : recentTopics.length > 0
          ? "Would you like to continue a recent topic, or are you looking for something else?"
          : "Here are a few things I can help with — or let me know if you're looking for something else.";

  return {
    headline,
    ...(summaryParts.length > 0 ? { customerSummary: summaryParts.join(" · ") } : {}),
    recentTopics,
    pendingItems,
    somethingElse,
  };
}
