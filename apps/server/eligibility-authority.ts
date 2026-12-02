import { capabilityRef, type CapabilityManifest, type EligibilityGrant } from "../../packages/contracts/agentic";
import { DECISION_TTL } from "../../packages/contracts/domain";
import { makeId } from "../../packages/experience/compile";
import { requireCheck } from "../../packages/experience/verify";
import type { Recommendation } from "../../packages/ts-adapter/recommendations";
import type { Store, TurnRecord } from "./store";

export type EligibilityDecision = {
  id: string;
  contextId: string;
  customerRef: string;
  evaluatedAt: number;
  /** Optional provider-specified expiry (clamped to <= evaluatedAt + DECISION_TTL). */
  expiresAt?: number;
  recommendations: Recommendation[];
  contentIds: string[];
};

export interface WorkflowGrantInput {
  runId: string;
  decisionId: string;
  contextId: string;
  customerRef: string;
  capabilityId: string;
  version: string;
  tools: string[];
  expiresAt?: number;
}

export class EligibilityAuthority {
  constructor(private readonly store: Store, private readonly now: () => number) {}

  issue(turn: TurnRecord, runId: string, decision: EligibilityDecision, manifest: CapabilityManifest) {
    const { id: capabilityId, version, eligibility, tools } = manifest;
    const issuedAt = this.now();
    const effectiveExpiry = decision.expiresAt !== undefined
      ? Math.min(decision.expiresAt, decision.evaluatedAt + DECISION_TTL)
      : decision.evaluatedAt + DECISION_TTL;
    if (!manifest.discovery.contexts.includes(decision.contextId) || effectiveExpiry <= issuedAt
      || !decision.recommendations.some((entry) => (
        entry.kind === eligibility.kind && capabilityRef(entry) === capabilityRef(eligibility)
      ))) return;
    const grant: EligibilityGrant = {
      grantId: makeId("grant"),
      customerRef: decision.customerRef,
      runId,
      turnId: turn.public.id,
      decisionId: decision.id,
      contextId: decision.contextId,
      issuedAt,
      expiresAt: effectiveExpiry,
      allowedUses: [{ capabilityId, version, tools, operation: "preview" }],
    };
    this.store.axe.insert("eligibility_grants", turn.scope, grant.grantId, turn.public.id, grant);
    return grant;
  }

  /**
   * Step 16: Mint an sfield-governed TTL Eligibility Grant bound to a TS decisionId,
   * customer MID, and recommended workflow/tool set.
   */
  issueWorkflowGrant(turn: TurnRecord, input: WorkflowGrantInput): EligibilityGrant | undefined {
    const issuedAt = this.now();
    const maxExpiry = issuedAt + DECISION_TTL;
    const effectiveExpiry = input.expiresAt !== undefined ? Math.min(input.expiresAt, maxExpiry) : maxExpiry;
    if (effectiveExpiry <= issuedAt || input.tools.length === 0) return undefined;
    const grant: EligibilityGrant = {
      grantId: makeId("grant"),
      customerRef: input.customerRef,
      runId: input.runId,
      turnId: turn.public.id,
      decisionId: input.decisionId,
      contextId: input.contextId,
      issuedAt,
      expiresAt: effectiveExpiry,
      allowedUses: [{ capabilityId: input.capabilityId, version: input.version, tools: [...input.tools], operation: "preview" }],
    };
    this.store.axe.insert("eligibility_grants", turn.scope, grant.grantId, turn.public.id, grant);
    return grant;
  }

  require(turn: TurnRecord, expected: EligibilityGrant, toolRef: string, manifest: CapabilityManifest, mid: string) {
    const grant = this.store.axe.get("eligibility_grants", turn.scope, expected.grantId);
    requireCheck(grant?.runId === expected.runId && grant.turnId === turn.public.id && grant.customerRef === mid
      && grant.decisionId === expected.decisionId && grant.expiresAt > this.now()
      && manifest.discovery.contexts.includes(grant.contextId)
      && grant.allowedUses.some(({ capabilityId, version, operation, tools }) => (
        capabilityId === manifest.id && version === manifest.version && operation === "preview" && tools.includes(toolRef)
      )), "ELIGIBILITY_GRANT_REQUIRED");
    return grant;
  }

  /**
   * Step 23: Verify an sfield eligibility grant before executing a card-clicked child workflow.
   * Checks existence, non-expiration, customer MID match, and authorized tool match.
   */
  requireWorkflowGrant(
    scope: TurnRecord["scope"],
    grantId: string,
    toolRef: string,
    mid: string,
  ): EligibilityGrant {
    const grant = this.store.axe.get("eligibility_grants", scope, grantId);
    requireCheck(Boolean(grant), "ELIGIBILITY_GRANT_REQUIRED");
    requireCheck(grant!.expiresAt > this.now(), "ELIGIBILITY_GRANT_EXPIRED");
    requireCheck(
      grant!.customerRef === mid
      && grant!.allowedUses.some(({ tools }) => tools.includes(toolRef)),
      "ELIGIBILITY_GRANT_REQUIRED",
    );
    return grant!;
  }
}
