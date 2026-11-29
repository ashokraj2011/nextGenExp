import type { ChatGovernedEditResult } from "../../packages/contracts/api";
import { formatPortfolioAmount } from "../../packages/contracts/portfolio";
import { findProfileById } from "../../packages/customer-profiles";
import type { ApprovalDispatcher } from "./approval-dispatcher";
import type { ApprovalStore } from "./approval-store";
import { executeGovernedUpdate } from "./capability-lineage";
import type { CustomerGoalStore } from "./goal-store";
import type { OpsIncidentStore } from "./ops-store";
import type { SalesDealStore } from "./sales-store";
import type { SystemConfigStore } from "./system-config-store";
import type { WriteAuditStore } from "./write-audit";

export type DetectedChatGovernedEdit =
  | {
      kind: "updatable";
      modelId: "wealth.home_goal";
      fieldKey: "monthlyContributionCents" | "targetCents";
      fieldLabel: string;
      toolRef: string;
      action: string;
      amountCents: number;
      formattedAmount: string;
    }
  | {
      kind: "read_only";
      modelId: "wealth.portfolio" | "wealth.balances";
      fieldKey: string;
      fieldLabel: string;
      formattedAmount?: string;
    };

const EDIT_VERB_RE = /\b(change|update|set|edit|modify|adjust|increase|raise|lower|decrease|bump)\b/i;

// Hypothetical, what-if, or exploratory questions must NEVER execute a mutation
const HYPOTHETICAL_OR_QUESTION_RE = /\b(what\s+if|what\s+happens\s+if|what\s+would|if\s+i\s+(?:change|update|increase|raise|lower|decrease|set|adjust|bump|modify)|suppose\s+i|how\s+(?:would|will|much|long|soon)|should\s+i|could\s+i|would\s+it|simulate|model\s+(?:a|an|the|what)|hypothetical|scenario|preview\s+(?:changing|updating|increasing))\b/i;
const DIRECT_POLITE_REQUEST_RE = /^\s*(?:can|could|would|will)\s+you\s+(?:please\s+)?(?:change|update|set|edit|modify|adjust|increase|raise|lower|decrease|bump)\b/i;

function toCents(amountStr: string, suffixStr?: string): number | null {
  const raw = Number(amountStr.replaceAll(",", ""));
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const suffix = (suffixStr ?? "").toLowerCase();
  const multiplier = suffix === "m" ? 1_000_000 : suffix === "k" ? 1_000 : 1;
  return Math.round(raw * multiplier * 100);
}

/**
 * Parses the intended TARGET USD amount from an edit instruction.
 * - Handles "from $500 to $750" -> ALWAYS returns $750 (the destination), never $500!
 * - If "from $500" appears without a destination ("to $..."), returns null.
 * - Prefers explicit destination prepositions ("to $X", "at $X", "into $X") over bare amounts.
 */
export function parseTargetUsdAmountCents(message: string): number | null {
  // 1. Explicit "from $OLD to $NEW" -> always take $NEW
  const fromTo = message.match(
    /\bfrom\s+\$?\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?\s*[kKmM]?\s+(?:to|up\s+to|down\s+to|into)\s+\$?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*([kKmM])?\b/i,
  );
  if (fromTo) return toCents(fromTo[1]!, fromTo[2]);

  // 2. Explicit destination ("to $750", "up to $1,200", "at $65k")
  const dest = message.match(
    /\b(?:to|up\s+to|down\s+to|at|into)\s+\$?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*([kKmM])?\b/i,
  );
  if (dest) return toCents(dest[1]!, dest[2]);

  // 3. If the message only mentions "from $500" without a target, do NOT pick the old value
  if (/\bfrom\s+\$?\s*[0-9]/i.test(message)) return null;

  // 4. Single bare currency amount (e.g., "set monthly contribution $1,200")
  const bareMatches = [...message.matchAll(/\$\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*([kKmM])?\b/g)];
  if (bareMatches.length === 1) {
    return toCents(bareMatches[0]![1]!, bareMatches[0]![2]);
  }
  return null;
}

/**
 * Detects explicit conversational edit requests against governed Wealth data fields.
 * Never triggers on what-if / hypothetical / exploratory questions, funding workflows,
 * or address updates.
 */
export function detectChatGovernedEdit(message: string): DetectedChatGovernedEdit | null {
  const clean = message.trim();
  if (!clean || !EDIT_VERB_RE.test(clean)) return null;

  // Block what-if, hypothetical, and general interrogative questions from mutating data
  if (HYPOTHETICAL_OR_QUESTION_RE.test(clean)) return null;
  if (clean.endsWith("?") && !DIRECT_POLITE_REQUEST_RE.test(clean)) return null;

  // 1. Read-only balance / portfolio holdings edit attempts
  const readOnlyMatch = clean.match(
    /\b(cash\s+balance|available\s+balance|current\s+balance|equity\s+balance|equities\s+balance|fixed[- ]income\s+balance|portfolio\s+balance|account\s+balance)\b/i,
  );
  if (readOnlyMatch) {
    const phrase = readOnlyMatch[1]!.toLowerCase();
    const isAccountBalance = phrase.includes("available") || phrase.includes("current");
    const cents = parseTargetUsdAmountCents(clean);
    const fieldLabel = phrase.replace(/\b\w/g, (c) => c.toUpperCase());
    return {
      kind: "read_only",
      modelId: isAccountBalance ? "wealth.balances" : "wealth.portfolio",
      fieldKey: phrase.includes("available") ? "available"
        : phrase.includes("current") ? "current"
          : phrase.includes("equity") || phrase.includes("equities") ? "equityCents"
            : phrase.includes("fixed") ? "fixedIncomeCents"
              : "cashCents",
      fieldLabel,
      ...(cents ? { formattedAmount: formatPortfolioAmount(cents) } : {}),
    };
  }

  // 2. Home goal monthly contribution update
  if (/\b(monthly\s+(?:savings?\s+)?contribution|monthly\s+savings?(?:\s+plan|\s+amount)?|monthly\s+goal\s+deposit|(?:my\s+)?contribution)\b/i.test(clean)) {
    const cents = parseTargetUsdAmountCents(clean);
    if (!cents) return null;
    return {
      kind: "updatable",
      modelId: "wealth.home_goal",
      fieldKey: "monthlyContributionCents",
      fieldLabel: "Monthly savings contribution",
      toolRef: "goal.contribution.update@1.0.0",
      action: "update_monthly_contribution",
      amountCents: cents,
      formattedAmount: `${formatPortfolioAmount(cents)}/mo`,
    };
  }

  // 3. Home goal target amount update
  if (/\b((?:home|house|down\s*payment)\s+goal\s+target|down\s*payment\s+target|savings?\s+goal\s+target|goal\s+target)\b/i.test(clean)) {
    const cents = parseTargetUsdAmountCents(clean);
    if (!cents) return null;
    return {
      kind: "updatable",
      modelId: "wealth.home_goal",
      fieldKey: "targetCents",
      fieldLabel: "Home goal target",
      toolRef: "goal.target.update@1.0.0",
      action: "update_goal_target",
      amountCents: cents,
      formattedAmount: formatPortfolioAmount(cents),
    };
  }

  return null;
}

export interface ChatGovernedEditDeps {
  approvalStore: ApprovalStore;
  systemConfig: SystemConfigStore;
  goalStore?: CustomerGoalStore;
  opsStore?: OpsIncidentStore;
  salesStore?: SalesDealStore;
  writeAudit: WriteAuditStore;
  dispatcher?: ApprovalDispatcher;
}

export function runChatGovernedEdit(input: {
  detected: DetectedChatGovernedEdit;
  personaId: string;
  actorName?: string;
  message: string;
  deps: ChatGovernedEditDeps;
}): { replyText: string; result: ChatGovernedEditResult } {
  const { detected, personaId, actorName, message, deps } = input;
  const persona = findProfileById(personaId);
  const requester = actorName ?? persona?.displayName ?? "Customer";

  if (detected.kind === "read_only") {
    const replyText =
      `Your ${detected.fieldLabel.toLowerCase()} is a read-only balance reported directly from your account ledger, so it can't be edited manually. ` +
      `If you'd like to move money or adjust your savings plan, I can help you start a transfer or update your monthly savings contribution instead.`;
    return {
      replyText,
      result: {
        status: "read_only_blocked",
        modelId: detected.modelId,
        fieldKey: detected.fieldKey,
        fieldLabel: detected.fieldLabel,
        requestedValueLabel: detected.formattedAmount ?? "Manual edit",
        summary: `${detected.fieldLabel} is read-only and synced directly from your account ledger.`,
        alternatives: [
          { label: "Update monthly savings to $1,000/mo", prompt: "Update my monthly savings contribution to $1,000" },
          { label: "Preview account funding", prompt: "Preview funding from my linked bank." },
          { label: "Show my portfolio summary", prompt: "Show my portfolio summary." },
        ],
      },
    };
  }

  const outcome = executeGovernedUpdate(
    {
      domainId: "wealth",
      entityId: detected.modelId,
      toolRef: detected.toolRef,
      recordId: personaId,
      action: detected.action,
      payload: {
        [detected.fieldKey]: detected.amountCents,
        requestedVia: "customer_chat",
        note: message.slice(0, 180),
      },
      metadata: {
        channel: "customer_chat_conversational_edit",
        fieldKey: detected.fieldKey,
      },
      uxSurfaceId: "chat_conversational_edit",
      requestedBy: requester,
    },
    {
      approvalStore: deps.approvalStore,
      systemConfig: deps.systemConfig,
      goalStore: deps.goalStore,
      opsStore: deps.opsStore,
      salesStore: deps.salesStore,
      writeAudit: deps.writeAudit,
      dispatcher: deps.dispatcher,
    },
    requester,
  );

  if (outcome.status === "executed") {
    const replyText = `Done — I've updated your ${detected.fieldLabel.toLowerCase()} to ${detected.formattedAmount}.`;
    return {
      replyText,
      result: {
        status: "executed",
        modelId: detected.modelId,
        fieldKey: detected.fieldKey,
        fieldLabel: detected.fieldLabel,
        requestedValueLabel: detected.formattedAmount,
        summary: `Updated ${detected.fieldLabel.toLowerCase()} to ${detected.formattedAmount}.`,
      },
    };
  }

  const approverName = outcome.approval.resolvedApprover?.name;
  const approverRole = outcome.approval.resolvedApprover?.role;
  const reviewerPhrase = approverName
    ? `${approverName}${approverRole ? ` (${approverRole})` : ""}`
    : "an advisor";
  const replyText =
    `I've submitted your request to update your ${detected.fieldLabel.toLowerCase()} to ${detected.formattedAmount}. ` +
    `Because this change requires review, it's currently pending approval from ${reviewerPhrase}. I'll update the status below automatically as soon as it's reviewed.`;

  return {
    replyText,
    result: {
      status: "pending_approval",
      modelId: detected.modelId,
      fieldKey: detected.fieldKey,
      fieldLabel: detected.fieldLabel,
      requestedValueLabel: detected.formattedAmount,
      summary: `Waiting for review by ${reviewerPhrase}.`,
      approvalId: outcome.approval.id,
      ...(approverName ? { approverName } : {}),
      ...(approverRole ? { approverRole } : {}),
      ...(outcome.approval.slaDeadlineAt ? { slaDeadlineAt: outcome.approval.slaDeadlineAt } : {}),
    },
  };
}
