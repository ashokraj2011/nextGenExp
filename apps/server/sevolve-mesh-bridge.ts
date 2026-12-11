import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  NeuralMeshEngine,
  type EligibilityGrantRecord,
  type MeshOutcomeKind,
  type MeshPropagationResult,
  type MeshStateSnapshot,
  type MyelinatedPathway,
  type NeuralNodeManifestInput,
  type SynapseEdge,
} from "../../packages/sevolve";

export const BUILT_IN_MESH_NODES: NeuralNodeManifestInput[] = [
  {
    nodeId: "node.brokerage.holdings",
    version: "1.0.0",
    label: "Brokerage Holdings",
    kind: "app",
    effect: "read",
    receives: [
      {
        signalUri: "sig://customer.identity@v1",
        requiredFields: ["mid", "tenantId"],
        description: "Verified customer identity (MID) entering the mesh.",
      },
    ],
    gives: [
      {
        signalUri: "sig://wealth.cash.excess@v1",
        requiredFields: ["mid", "excessUsd", "accountId"],
        description: "Detects idle brokerage cash exceeding liquidity reserve.",
      },
    ],
    requiredPermissions: ["portfolio.read"],
    requiresEligibilityGrant: false,
    estimatedCost: { avgLatencyMs: 85, avgTokens: 120, avgUsd: 0.0004 },
    endpointOrToolRef: "portfolio.snapshot.read@1.0.0",
    status: "active",
  },
  {
    nodeId: "node.wealth.goal_planner",
    version: "1.0.0",
    label: "Goal Planner",
    kind: "app",
    effect: "read",
    receives: [
      {
        signalUri: "sig://wealth.cash.excess@v1",
        requiredFields: ["mid", "excessUsd"],
        description: "Evaluates idle cash against open savings/home goals.",
      },
    ],
    gives: [
      {
        signalUri: "sig://wealth.goal.shortfall@v1",
        requiredFields: ["mid", "goalId", "gapUsd", "targetMonth"],
        description: "Emits verified goal funding shortfall.",
      },
    ],
    requiredPermissions: ["goal.read"],
    requiresEligibilityGrant: false,
    estimatedCost: { avgLatencyMs: 95, avgTokens: 180, avgUsd: 0.0006 },
    endpointOrToolRef: "goal.progress.read@1.0.0",
    status: "active",
  },
  {
    nodeId: "node.pzn.treatment_selector",
    version: "1.0.0",
    label: "PZN / Treatment Selector",
    kind: "decision_engine",
    effect: "decide",
    receives: [
      {
        signalUri: "sig://wealth.goal.shortfall@v1",
        requiredFields: ["mid", "goalId", "gapUsd"],
        description: "Evaluates CCRE eligibility rules for a goal shortfall.",
      },
    ],
    gives: [
      {
        signalUri: "sig://pzn.treatment.decision@v1",
        requiredFields: ["decisionId", "treatmentId", "allowedTools", "expiresAt"],
        description: "Emits eligible treatment decision with narrowed allowedTools.",
      },
    ],
    requiredPermissions: ["ts.decide"],
    requiresEligibilityGrant: false,
    estimatedCost: { avgLatencyMs: 110, avgTokens: 240, avgUsd: 0.0008 },
    endpointOrToolRef: "recommendation.arbitrate@1.0.0",
    status: "active",
  },
  {
    nodeId: "node.funding.portal",
    version: "1.0.0",
    label: "Funding Portal",
    kind: "tool_capability",
    effect: "write",
    receives: [
      {
        signalUri: "sig://pzn.treatment.decision@v1",
        requiredFields: ["decisionId", "treatmentId", "allowedTools"],
        description: "Executes governed funding transfer under a live sfield TTL grant.",
      },
    ],
    gives: [
      {
        signalUri: "sig://funding.transfer.completed@v1",
        requiredFields: ["mid", "transferId", "amountUsd", "status"],
        description: "Emits confirmed funding transfer receipt.",
      },
    ],
    requiredPermissions: ["funding.transfer"],
    requiresEligibilityGrant: true,
    estimatedCost: { avgLatencyMs: 140, avgTokens: 80, avgUsd: 0.0003 },
    endpointOrToolRef: "funding.transfer@1.0.0",
    status: "active",
  },
  {
    nodeId: "node.sphoton.verified_ui",
    version: "1.0.0",
    label: "sphoton Verified Surface",
    kind: "ui_surface",
    effect: "render",
    receives: [
      {
        signalUri: "sig://funding.transfer.completed@v1",
        requiredFields: ["mid", "transferId", "status"],
        description: "Projects verified transfer confirmation & captures human outcome.",
      },
    ],
    gives: [
      {
        signalUri: "sig://ui.surface.rendered@v1",
        requiredFields: ["surfaceId", "verifiedTurnId"],
        description: "Emits verified A2UI surface render event.",
      },
    ],
    requiredPermissions: [],
    requiresEligibilityGrant: false,
    estimatedCost: { avgLatencyMs: 45, avgTokens: 0, avgUsd: 0 },
    endpointOrToolRef: "sphoton.surface.render@1.0.0",
    status: "active",
  },
  {
    nodeId: "node.promo.banner",
    version: "1.0.0",
    label: "Speculative Promo Banner",
    kind: "ui_surface",
    effect: "render",
    receives: [
      {
        signalUri: "sig://wealth.cash.excess@v1",
        requiredFields: ["mid", "excessUsd"],
        description: "Speculative generic promotional card competing on idle cash signals.",
      },
    ],
    gives: [
      {
        signalUri: "sig://ui.surface.rendered@v1",
        requiredFields: ["surfaceId", "verifiedTurnId"],
        description: "Emits promo impression surface.",
      },
    ],
    requiredPermissions: [],
    requiresEligibilityGrant: false,
    estimatedCost: { avgLatencyMs: 190, avgTokens: 650, avgUsd: 0.0022 },
    endpointOrToolRef: "promo.banner.render@1.0.0",
    status: "active",
  },
];

export interface InjectMeshSignalInput {
  emittedByNodeId?: string;
  signalUri?: string;
  mid?: string;
  userId?: string;
  tenantId?: string;
  allowedTools?: string[];
  userRbacTools?: string[];
  decisionAllowedTools?: string[];
  includeValidGrant?: boolean;
  grantExpired?: boolean;
  remainingTokens?: number;
  remainingLatencyMs?: number;
  remainingUsd?: number;
  maxHops?: number;
  outcome?: MeshOutcomeKind;
  claimCheckPassed?: boolean;
  repeatCount?: number;
  shadowGoldenScorePct?: number;
  payload?: Record<string, unknown>;
  /** Direct sphoton human-outcome feedback on a single edge (e.g., user dismissed a promo card). */
  directFeedbackEdge?: {
    sourceNodeId: string;
    targetNodeId: string;
    signalUri: string;
  };
}

export class SevolveMeshService {
  readonly engine: NeuralMeshEngine;
  private readonly filePath?: string;

  constructor(dataDir?: string) {
    this.filePath = dataDir ? join(dataDir, "sevolve-mesh.json") : undefined;
    const saved = this.loadFromDisk();
    this.engine = new NeuralMeshEngine(undefined, saved);
    if (this.engine.listNodes().length === 0) {
      this.seedBuiltInNodes();
    }
  }

  private loadFromDisk(): MeshStateSnapshot | undefined {
    if (!this.filePath || !existsSync(this.filePath)) return undefined;
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as MeshStateSnapshot;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.nodes)) {
        return parsed;
      }
    } catch {
      // Fall back to clean seed if persisted file is corrupted
    }
    return undefined;
  }

  private persist(): void {
    if (!this.filePath) return;
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(this.engine.exportSnapshot(), null, 2), "utf8");
  }

  private seedBuiltInNodes(): void {
    const nowIso = new Date().toISOString();
    for (const node of BUILT_IN_MESH_NODES) {
      this.engine.registerNode(node, nowIso);
    }
    this.persist();
  }

  resetDemo() {
    this.engine.importSnapshot({
      version: 1,
      config: this.engine.getConfig(),
      nodes: [],
      edges: [],
      pathways: [],
      chainCoFirings: [],
      recentPropagations: [],
      updatedAt: new Date().toISOString(),
    });
    this.seedBuiltInNodes();
    return this.view();
  }

  view() {
    const snapshot = this.engine.exportSnapshot();
    const edges = snapshot.edges;
    const nodes = snapshot.nodes;
    const pathways = snapshot.pathways;
    return {
      snapshot,
      summary: {
        totalNodes: nodes.length,
        activeNodes: nodes.filter((n) => n.status === "active").length,
        macroNodes: nodes.filter((n) => n.kind === "myelinated_macro" && n.status === "active").length,
        totalEdges: edges.length,
        nascentEdges: edges.filter((e) => e.state === "nascent").length,
        activeEdges: edges.filter((e) => e.state === "active").length,
        strongEdges: edges.filter((e) => e.state === "strong").length,
        myelinatedEdges: edges.filter((e) => e.state === "myelinated").length,
        prunedEdges: edges.filter((e) => e.state === "pruned").length,
        quarantinedEdges: edges.filter((e) => e.state === "quarantined").length,
        proposedPathways: pathways.filter((p) => p.status === "proposed").length,
        activePathways: pathways.filter((p) => p.status === "active").length,
        demyelinatedPathways: pathways.filter((p) => p.status === "demyelinated").length,
      },
    };
  }

  registerNode(input: NeuralNodeManifestInput): {
    node: ReturnType<NeuralMeshEngine["registerNode"]>["node"];
    seededEdges: SynapseEdge[];
    view: ReturnType<SevolveMeshService["view"]>;
  } {
    const res = this.engine.registerNode(input);
    this.persist();
    return { ...res, view: this.view() };
  }

  injectSignal(input: InjectMeshSignalInput): {
    runsExecuted: number;
    lastPropagation: MeshPropagationResult;
    newPathways: MyelinatedPathway[];
    view: ReturnType<SevolveMeshService["view"]>;
  } {
    const repeat = Math.max(1, Math.min(25, Math.floor(input.repeatCount ?? 1)));
    const emittedByNodeId = input.emittedByNodeId ?? "node.brokerage.holdings";
    const signalUri = input.signalUri ?? "sig://wealth.cash.excess@v1";
    const mid = input.mid ?? "DEMO-MID-1001";
    const userId = input.userId ?? "demo-learner";
    const tenantId = input.tenantId ?? "demo-wealth";
    const includeValidGrant = input.includeValidGrant ?? true;
    const nowMs = Date.now();

    if (input.directFeedbackEdge) {
      const { sourceNodeId, targetNodeId, signalUri } = input.directFeedbackEdge;
      const edgeId = `${sourceNodeId}::${signalUri}::${targetNodeId}`;
      const targetNode = this.engine.getNode(targetNodeId);
      for (let i = 0; i < repeat; i++) {
        const ts = new Date(nowMs + i * 1000).toISOString();
        this.engine.recordTrace({
          traceId: `mesh_fb_${nowMs}_${i + 1}`,
          edgeIds: [edgeId],
          nodeChain: [sourceNodeId, targetNodeId],
          outcome: input.outcome ?? "dismissed",
          tokensUsed: targetNode?.estimatedCost.avgTokens ?? 400,
          latencyMs: targetNode?.estimatedCost.avgLatencyMs ?? 150,
          usdCost: targetNode?.estimatedCost.avgUsd ?? 0.001,
          sfieldPassed: true,
          claimCheckPassed: input.claimCheckPassed ?? true,
          schemaPassed: true,
          observedAt: ts,
        });
      }
      const newPathways = this.engine.scanAndProposeMyelination({
        shadowGoldenScorePct: input.shadowGoldenScorePct ?? 98,
      });
      this.persist();
      return {
        runsExecuted: repeat,
        lastPropagation: {
          traceId: `mesh_fb_${nowMs}_${repeat}`,
          entrySignalUri: signalUri,
          hops: [],
          firedNodeIds: [sourceNodeId, targetNodeId],
          traversedEdgeIds: [edgeId],
          blockedHops: [],
          finalAllowedTools: [],
          remainingBudget: {
            remainingTokens: input.remainingTokens ?? 12_000,
            remainingLatencyMs: input.remainingLatencyMs ?? 5_000,
            remainingUsd: input.remainingUsd ?? 0.25,
          },
          claimCheckPassed: input.claimCheckPassed ?? true,
        },
        newPathways,
        view: this.view(),
      };
    }

    const defaultTools = ["portfolio.read", "goal.read", "ts.decide", "funding.transfer"];
    const effectiveAllowedTools = input.allowedTools ?? defaultTools;
    const grants: EligibilityGrantRecord[] = includeValidGrant
      ? [
          {
            grantId: "grant_funding_live",
            mid,
            decisionId: "dec_goal_boost_001",
            toolRef: "funding.transfer@1.0.0",
            expiresAt: new Date(input.grantExpired ? nowMs - 60_000 : nowMs + 5 * 60_000).toISOString(),
          },
        ]
      : [];

    let lastPropagation!: MeshPropagationResult;
    for (let i = 0; i < repeat; i++) {
      const ts = new Date(nowMs + i * 1000).toISOString();
      lastPropagation = this.engine.propagateSignal(
        {
          traceId: `mesh_trace_${nowMs}_${i + 1}`,
          hopCount: 0,
          maxHops: input.maxHops ?? 6,
          visitedNodeIds: [],
          identity: { userId, mid, tenantId },
          securityContext: {
            effectiveAllowedTools,
            ...(input.userRbacTools ? { userRbacTools: input.userRbacTools } : {}),
            ...(input.decisionAllowedTools ? { decisionAllowedTools: input.decisionAllowedTools } : {}),
            activeDecisionId: "dec_goal_boost_001",
            activeGrantIds: includeValidGrant ? ["grant_funding_live"] : [],
          },
          energyBudget: {
            remainingTokens: input.remainingTokens ?? 12_000,
            remainingLatencyMs: input.remainingLatencyMs ?? 5_000,
            remainingUsd: input.remainingUsd ?? 0.25,
          },
          signalUri,
          payload: input.payload ?? { mid, excessUsd: 12_000, accountId: "BRK-1001" },
          verifiedProvenance: {
            emittedByNodeId,
            sfieldRunId: `sfrun_mesh_${nowMs}_${i + 1}`,
            emittedAt: ts,
          },
        },
        {
          grants,
          claimCheckPassed: input.claimCheckPassed ?? true,
          autoReinforceOutcome: input.outcome ?? "completed",
          nowIso: ts,
        },
      );
    }

    const newPathways = this.engine.scanAndProposeMyelination({
      shadowGoldenScorePct: input.shadowGoldenScorePct ?? 98,
    });
    this.persist();
    return {
      runsExecuted: repeat,
      lastPropagation,
      newPathways,
      view: this.view(),
    };
  }

  decidePathway(pathwayId: string, action: "approve" | "reject" | "demyelinate", reason?: string) {
    const result = action === "approve"
      ? this.engine.approveMyelination(pathwayId)
      : action === "reject"
        ? this.engine.rejectMyelination(pathwayId, reason)
        : this.engine.demyelinate(pathwayId, reason ?? "Manual operator demyelination");
    this.persist();
    return { ...result, view: this.view() };
  }

  triggerSchemaDrift(nodeId: string, driftedFields: string[]) {
    const result = this.engine.reportSchemaDrift(nodeId, driftedFields);
    this.persist();
    return { ...result, view: this.view() };
  }
}
