import { EventEmitter } from "node:events";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import { findProfileById } from "../../packages/customer-profiles";
import { readDemoBalance } from "../../packages/experience/content";
import { buildSurface, diffSurfaceToA2uiPatches } from "../../packages/experience/compile";
import {
  validatePznPatch,
  type A2uiPatchMessage,
  type DisplayBlock,
  type DisplayExperience,
} from "../../packages/contracts/surface";
import type { GoalProgressProvider } from "../../packages/goal-progress";
import type { PortfolioSnapshotProvider } from "../../packages/portfolio-snapshot";
import type { OpsIncidentStore } from "./ops-store";
import type { SalesDealStore } from "./sales-store";

const usdCompact = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

export interface LiveSurfaceChangeEvent {
  domain: DomainPackId | "all";
  personaId?: string;
  recordId?: string;
  reason: string;
  sourceTool: string;
  timestamp: number;
}

export interface LiveSurfacePatchPush {
  turnId: string;
  surfaceId: string;
  reason: string;
  sourceTool: string;
  updatedAt: string;
  revision: number;
  messages: A2uiPatchMessage[];
  experience: DisplayExperience;
}

export interface LiveSurfaceRefreshDeps {
  portfolioSnapshots: PortfolioSnapshotProvider;
  goalProgressProvider: GoalProgressProvider;
  opsStore?: OpsIncidentStore;
  salesStore?: SalesDealStore;
  now: () => number;
}

/**
 * Domain-agnostic pub/sub bus that broadcasts backend state changes (goal edits,
 * trade settlements, approvals, IT Ops incident updates, Sales deal changes) so
 * already-completed A2UI surfaces receive live `updateComponents` + `updateDataModel`
 * patches over SSE without a page refresh.
 */
export class LiveSurfacePushBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(120);
  }

  notifyChange(event: Omit<LiveSurfaceChangeEvent, "timestamp"> & { timestamp?: number }): void {
    const payload: LiveSurfaceChangeEvent = {
      ...event,
      timestamp: event.timestamp ?? Date.now(),
    };
    this.emitter.emit("change", payload);
  }

  subscribe(handler: (event: LiveSurfaceChangeEvent) => void): () => void {
    this.emitter.on("change", handler);
    return () => {
      this.emitter.off("change", handler);
    };
  }
}

export function isLiveRefreshableExperience(exp?: DisplayExperience): boolean {
  if (!exp?.blocks?.length) return false;
  return exp.blocks.some((b) =>
    b.component === "PznPortfolioSnapshot"
    || b.component === "PznGoalProgress"
    || b.component === "PznMetricSummary"
    || b.component === "PznDynamicCanvas",
  );
}

/**
 * Re-reads live domain providers for a completed `DisplayExperience` and computes
 * authentic A2UI v1.0 incremental patches (`updateComponents` + `updateDataModel`)
 * on the exact same `experienceId` / `surfaceId`.
 */
export async function recomputeLiveSurfacePatch(
  experience: DisplayExperience,
  opts: {
    domainId: DomainPackId;
    personaId?: string;
    deps: LiveSurfaceRefreshDeps;
    reason: string;
    sourceTool: string;
    previousRevision?: number;
  },
): Promise<{
  changed: boolean;
  nextExperience: DisplayExperience;
  patches: A2uiPatchMessage[];
  updatedAt: string;
  revision: number;
} | null> {
  if (!isLiveRefreshableExperience(experience)) return null;
  const { deps, domainId, personaId, reason, sourceTool } = opts;
  const nowMs = deps.now();
  const updatedAt = new Date(nowMs).toISOString();
  const profile = personaId ? findProfileById(personaId) : undefined;
  const nextBlocks: DisplayBlock[] = [];
  let blockModified = false;

  for (const block of experience.blocks) {
    if (block.component === "PznPortfolioSnapshot" && profile) {
      const fresh = await deps.portfolioSnapshots.read(profile.syntheticMid).catch(() => null);
      if (fresh) {
        if (JSON.stringify(fresh) !== JSON.stringify(block.props)) blockModified = true;
        nextBlocks.push({ component: "PznPortfolioSnapshot", props: fresh });
        continue;
      }
    }

    if (block.component === "PznGoalProgress" && profile) {
      const fresh = await deps.goalProgressProvider.read(profile.syntheticMid).catch(() => null);
      if (fresh) {
        if (JSON.stringify(fresh) !== JSON.stringify(block.props.goal)) blockModified = true;
        nextBlocks.push({ component: "PznGoalProgress", props: { ...block.props, goal: fresh } });
        continue;
      }
    }

    if (block.component === "PznMetricSummary" && profile) {
      const fresh = readDemoBalance(profile.personaId, profile.syntheticMid, nowMs);
      if (JSON.stringify(fresh.values) !== JSON.stringify(block.props.values)) blockModified = true;
      nextBlocks.push({
        component: "PznMetricSummary",
        props: { ...block.props, observedAt: fresh.observedAt, values: fresh.values },
      });
      continue;
    }

    if (block.component === "PznDynamicCanvas") {
      // Skip static session summaries from live metric overwriting
      if (block.props.badge?.toLowerCase().includes("session summary")) {
        nextBlocks.push(block);
        continue;
      }
      let nextNodes = block.props.nodes;

      if (domainId === "wealth" && profile) {
        const [freshPort, freshGoal] = await Promise.all([
          deps.portfolioSnapshots.read(profile.syntheticMid).catch(() => null),
          deps.goalProgressProvider.read(profile.syntheticMid).catch(() => null),
        ]);
        nextNodes = block.props.nodes.map((node) => {
          if (node.type === "progress" && freshGoal && freshGoal.targetCents > 0) {
            const savedCents = freshGoal.history.at(-1)?.savedCents ?? 0;
            return {
              ...node,
              current: Math.round(savedCents / 100),
              target: Math.round(freshGoal.targetCents / 100),
              currentDisplay: usdCompact.format(savedCents / 100),
              targetDisplay: usdCompact.format(freshGoal.targetCents / 100),
            };
          }
          if (node.type === "metrics" && freshPort) {
            const totalCents = freshPort.equityCents + freshPort.fixedIncomeCents + freshPort.cashCents;
            return {
              ...node,
              items: node.items.map((item) => {
                const k = item.label.toLowerCase();
                if (k.includes("total portfolio")) return { ...item, value: usdCompact.format(totalCents / 100) };
                if (k.includes("equit")) return { ...item, value: usdCompact.format(freshPort.equityCents / 100) };
                if (k.includes("fixed")) return { ...item, value: usdCompact.format(freshPort.fixedIncomeCents / 100) };
                if (k.includes("cash")) return { ...item, value: usdCompact.format(freshPort.cashCents / 100) };
                return item;
              }),
            };
          }
          return node;
        });
      } else if (domainId === "it_ops" && deps.opsStore) {
        const incident = (block.props.recordId && deps.opsStore.findById(block.props.recordId))
          || deps.opsStore.primaryIncident();
        if (incident) {
          nextNodes = block.props.nodes.map((node) => {
            if (node.type !== "metrics") return node;
            return {
              ...node,
              items: node.items.map((item) => {
                const k = item.label.toLowerCase();
                if (k.includes("error")) return { ...item, value: `${incident.errorRatePct}%` };
                if (k.includes("latency") || k.includes("p95")) return { ...item, value: `${incident.p95LatencyMs} ms` };
                if (k.includes("rollback")) return { ...item, value: incident.rollbackStatus };
                if (k.includes("severity")) return { ...item, value: incident.severity };
                if (k.includes("status")) return { ...item, value: incident.status };
                return item;
              }),
            };
          });
        }
      } else if (domainId === "sales_revops" && deps.salesStore) {
        const deal = (block.props.recordId && deps.salesStore.list().find((d) => d.id === block.props.recordId))
          || deps.salesStore.primaryDeal();
        if (deal) {
          nextNodes = block.props.nodes.map((node) => {
            if (node.type !== "metrics") return node;
            return {
              ...node,
              items: node.items.map((item) => {
                const k = item.label.toLowerCase();
                if (k.includes("arr") || k.includes("deal value")) return { ...item, value: usdCompact.format(deal.arrUsd) };
                if (k.includes("discount") && k.includes("status")) return { ...item, value: deal.discountStatus };
                if (k.includes("discount")) return { ...item, value: `${deal.discountPct}%` };
                if (k.includes("prob") || k.includes("win")) return { ...item, value: `${deal.winProbabilityPct}%` };
                if (k.includes("stage")) return { ...item, value: deal.stage };
                return item;
              }),
            };
          });
        }
      }

      if (JSON.stringify(nextNodes) !== JSON.stringify(block.props.nodes)) {
        blockModified = true;
      }
      nextBlocks.push({
        component: "PznDynamicCanvas",
        props: { ...block.props, nodes: nextNodes },
      });
      continue;
    }

    nextBlocks.push(block);
  }

  if (!blockModified) return { changed: false, nextExperience: experience, patches: [], updatedAt, revision: opts.previousRevision ?? 0 };

  const rebuilt = buildSurface(
    {
      status: experience.status,
      outcome: experience.outcome,
      intro: experience.intro,
      question: experience.question,
      partial: experience.partial,
      expiresAt: experience.expiresAt,
      ...(experience.layout ? { layout: experience.layout } : {}),
      ...(experience.theme ? { theme: experience.theme } : {}),
    },
    nextBlocks,
    experience.actions.map((a) => ({ ...a, userMessage: a.label, followUpId: a.actionId })),
    { experienceId: experience.experienceId, messageId: experience.messageId },
  ).display;

  const componentPatches = diffSurfaceToA2uiPatches(experience.messages[0], rebuilt.messages[0]);
  const revision = (opts.previousRevision ?? 0) + 1;
  const dataModelPatch = validatePznPatch(
    {
      version: "1.0",
      updateDataModel: {
        surfaceId: rebuilt.experienceId,
        path: "/liveSync",
        value: { updatedAt, reason, sourceTool, revision },
      },
    },
    rebuilt.experienceId,
  );
  const patches: A2uiPatchMessage[] = [...componentPatches, dataModelPatch];

  return {
    changed: true,
    nextExperience: rebuilt,
    patches,
    updatedAt,
    revision,
  };
}
