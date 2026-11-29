import type { ChatGovernedEditResult } from "../../packages/contracts/api";
import { formatPortfolioAmount } from "../../packages/contracts/portfolio";
import { findProfileById } from "../../packages/customer-profiles";
import type { ApprovalDispatcher } from "./approval-dispatcher";
import type { ApprovalStore } from "./approval-store";
import { executeGovernedUpdate } from "./capability-lineage";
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

function parseUsdAmountCents(message: string): number | null {
  // Match "$1,200", "$65k", "$1.5k", "to 1200", "to 65,000"
  const m = message.match(/\$\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*([kKmM])?\b/)
    ?? message.match(/\b(?:to|at)\s+\$?([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*([kKmM])?\b/i);
  if (!m) return null;
  const raw = Number(m[1]!.replaceAll(",", ""));
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const suffix = (m[2] ?? "").toLowerCase();
  const multiplier = suffix === "m" ? 1_000_000 : suffix === "k" ? 1_000 : 1;
  return Math.round(raw * multiplier * 100);
}

/**
 * Detects explicit conversational edit requests against governed Wealth data fields.
 * Intentionally avoids intercepting funding workflows ("Deposit $500", "Change it to $750"),
 * address updates ("update my address"), or read-only informational questions.
 */
export function detectChatGovernedEdit(message: string): DetectedChatGovernedEdit | null {
  const clean = message.trim();
  if (!clean || !EDIT_VERB_RE.test(clean)) return null;

  // 1. Read-only balance / portfolio holdings edit attempts
  const readOnlyMatch = clean.match(
    /\b(cash\s+balance|available\s+balance|current\s+balance|equity\s+balance|equities\s+balance|fixed[- ]income\s+balance|portfolio\s+balance|account\s+balance)\b/i,
  );
  if (readOnlyMatch) {
    const phrase = readOnlyMatch[1]!.toLowerCase();
    const isAccountBalance = phrase.includes("available") || phrase.includes("current");
    const cents = parseUsdAmountCents(clean);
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
  if (/\b(monthly\s+(?:savings?\s+)?contribution|monthly\s+savings?(?:\s+plan|\s+amount)?|monthly\s+goal\s+deposit)\b/i.test(clean)) {
    const cents = parseUsdAmountCents(clean);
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
    const cents = parseUsdAmountCents(clean);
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
