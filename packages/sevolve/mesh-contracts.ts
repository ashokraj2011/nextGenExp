import { z } from "zod";

export const neuralNodeKindSchema = z.enum([
  "app",
  "tool_capability",
  "decision_engine",
  "ui_surface",
  "myelinated_macro",
]);
export type NeuralNodeKind = z.infer<typeof neuralNodeKindSchema>;

export const neuralNodeEffectSchema = z.enum(["read", "write", "render", "decide"]);
export type NeuralNodeEffect = z.infer<typeof neuralNodeEffectSchema>;

export const neuralNodeStatusSchema = z.enum(["active", "quarantined", "deprecated"]);
export type NeuralNodeStatus = z.infer<typeof neuralNodeStatusSchema>;

export const signalPortSchema = z.object({
  signalUri: z.string().regex(/^sig:\/\/[a-z0-9._-]+@v\d+$/, "Expected signal URI format sig://<name>@v<N>"),
  requiredFields: z.array(z.string().min(1)).default([]),
  optional: z.boolean().default(false),
  description: z.string().min(1),
});
export type SignalPort = z.infer<typeof signalPortSchema>;

export const neuralNodeManifestSchema = z.object({
  nodeId: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,79}$/),
  version: z.string().min(1).default("1.0.0"),
  label: z.string().min(1).max(120),
  kind: neuralNodeKindSchema,
  ownerTenant: z.string().min(1).optional(),
  effect: neuralNodeEffectSchema,
  receives: z.array(signalPortSchema).default([]),
  gives: z.array(signalPortSchema).default([]),
  requiredPermissions: z.array(z.string().min(1)).default([]),
  requiresEligibilityGrant: z.boolean().default(false),
  estimatedCost: z.object({
    avgLatencyMs: z.number().nonnegative().default(120),
    avgTokens: z.number().nonnegative().default(0),
    avgUsd: z.number().nonnegative().default(0),
  }).default({ avgLatencyMs: 120, avgTokens: 0, avgUsd: 0 }),
  endpointOrToolRef: z.string().min(1),
  status: neuralNodeStatusSchema.default("active"),
  parentChain: z.array(z.string().min(1)).optional(),
  driftedFields: z.array(z.string().min(1)).optional(),
});
export type NeuralNodeManifest = z.infer<typeof neuralNodeManifestSchema>;
export type NeuralNodeManifestInput = z.input<typeof neuralNodeManifestSchema>;

export const synapseStateSchema = z.enum([
  "nascent",
  "active",
  "strong",
  "myelinated",
  "pruned",
  "quarantined",
]);
export type SynapseState = z.infer<typeof synapseStateSchema>;

export const synapseStatsSchema = z.object({
  totalFirings: z.number().int().nonnegative().default(0),
  successfulFirings: z.number().int().nonnegative().default(0),
  humanAccepts: z.number().int().nonnegative().default(0),
  humanDismissals: z.number().int().nonnegative().default(0),
  sfieldDenials: z.number().int().nonnegative().default(0),
  claimFlags: z.number().int().nonnegative().default(0),
  consecutiveDenials: z.number().int().nonnegative().default(0),
  avgLatencyMs: z.number().nonnegative().default(0),
  avgTokens: z.number().nonnegative().default(0),
  avgUsd: z.number().nonnegative().default(0),
});
export type SynapseStats = z.infer<typeof synapseStatsSchema>;

export const synapseEdgeSchema = z.object({
  edgeId: z.string().min(1),
  sourceNodeId: z.string().min(1),
  targetNodeId: z.string().min(1),
  signalUri: z.string().min(1),
  weight: z.number().min(0).max(1),
  state: synapseStateSchema,
  stats: synapseStatsSchema,
  lastFiredAt: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SynapseEdge = z.infer<typeof synapseEdgeSchema>;

export const eligibilityGrantRecordSchema = z.object({
  grantId: z.string().min(1),
  mid: z.string().min(1),
  decisionId: z.string().min(1).optional(),
  toolRef: z.string().min(1),
  expiresAt: z.string(),
});
export type EligibilityGrantRecord = z.infer<typeof eligibilityGrantRecordSchema>;

export const signalEnvelopeSchema = z.object({
  traceId: z.string().min(1),
  hopCount: z.number().int().nonnegative().default(0),
  maxHops: z.number().int().min(1).max(16).default(6),
  visitedNodeIds: z.array(z.string().min(1)).default([]),
  identity: z.object({
    userId: z.string().min(1),
    mid: z.string().min(1),
    tenantId: z.string().min(1),
  }),
  securityContext: z.object({
    effectiveAllowedTools: z.array(z.string().min(1)).default([]),
    userRbacTools: z.array(z.string().min(1)).optional(),
    decisionAllowedTools: z.array(z.string().min(1)).optional(),
    activeDecisionId: z.string().min(1).optional(),
    activeGrantIds: z.array(z.string().min(1)).default([]),
  }),
  energyBudget: z.object({
    remainingTokens: z.number().nonnegative().default(12_000),
    remainingLatencyMs: z.number().nonnegative().default(5_000),
    remainingUsd: z.number().nonnegative().default(0.25),
  }),
  signalUri: z.string().min(1),
  payload: z.record(z.string(), z.unknown()).default({}),
  verifiedProvenance: z.object({
    emittedByNodeId: z.string().min(1),
    sfieldRunId: z.string().min(1),
    emittedAt: z.string(),
  }),
});
export type SignalEnvelope = z.infer<typeof signalEnvelopeSchema>;
export type SignalEnvelopeInput = z.input<typeof signalEnvelopeSchema>;

export const compiledMeshWorkflowStepSchema = z.object({
  stepId: z.string().min(1),
  nodeId: z.string().min(1),
  label: z.string().min(1),
  endpointOrToolRef: z.string().min(1),
  effect: neuralNodeEffectSchema,
  requiresEligibilityGrant: z.boolean(),
  requiredPermissions: z.array(z.string()),
  inputSignalUris: z.array(z.string()),
  outputSignalUris: z.array(z.string()),
});
export type CompiledMeshWorkflowStep = z.infer<typeof compiledMeshWorkflowStepSchema>;

export const compiledMeshWorkflowSchema = z.object({
  grammarVersion: z.literal("sfield.workflow.v1"),
  workflowId: z.string().min(1),
  version: z.string().min(1),
  name: z.string().min(1),
  deterministic: z.literal(true),
  llmRoutingCalls: z.literal(0),
  steps: z.array(compiledMeshWorkflowStepSchema).min(2),
});
export type CompiledMeshWorkflow = z.infer<typeof compiledMeshWorkflowSchema>;

export const myelinatedPathwayStatusSchema = z.enum([
  "proposed",
  "shadow_testing",
  "active",
  "demyelinated",
]);
export type MyelinatedPathwayStatus = z.infer<typeof myelinatedPathwayStatusSchema>;

export const myelinatedPathwaySchema = z.object({
  pathwayId: z.string().min(1),
  label: z.string().min(1),
  nodeChain: z.array(z.string().min(1)).min(2),
  edgeIds: z.array(z.string().min(1)).min(1),
  compiledWorkflowId: z.string().min(1),
  compiledWorkflow: compiledMeshWorkflowSchema,
  emergentManifest: neuralNodeManifestSchema,
  riskTier: z.enum(["low", "medium", "high"]),
  metricsAtCompilation: z.object({
    minEdgeWeight: z.number().min(0).max(1),
    meanEdgeWeight: z.number().min(0).max(1),
    verifiedRuns: z.number().int().nonnegative(),
    shadowGoldenScorePct: z.number().min(0).max(100),
    estimatedTokenSavingsPct: z.number().min(0).max(100),
    estimatedLatencySavingsMs: z.number().nonnegative(),
  }),
  status: myelinatedPathwayStatusSchema,
  rollbackSnapshot: z.object({
    edgeSnapshots: z.array(z.object({
      edgeId: z.string(),
      weight: z.number(),
      state: synapseStateSchema,
    })),
  }),
  createdAt: z.string(),
  activatedAt: z.string().optional(),
  demyelinatedAt: z.string().optional(),
  demyelinatedReason: z.string().optional(),
});
export type MyelinatedPathway = z.infer<typeof myelinatedPathwaySchema>;

export const meshOutcomeKindSchema = z.enum([
  "completed",
  "accepted",
  "clean_pass",
  "dismissed",
  "denied",
]);
export type MeshOutcomeKind = z.infer<typeof meshOutcomeKindSchema>;

export const meshTraceFeedbackSchema = z.object({
  traceId: z.string().min(1),
  edgeIds: z.array(z.string().min(1)).min(1),
  nodeChain: z.array(z.string().min(1)).min(2),
  outcome: meshOutcomeKindSchema,
  tokensUsed: z.number().nonnegative().default(0),
  latencyMs: z.number().nonnegative().default(120),
  usdCost: z.number().nonnegative().default(0),
  sfieldPassed: z.boolean().default(true),
  claimCheckPassed: z.boolean().default(true),
  schemaPassed: z.boolean().default(true),
  observedAt: z.string().optional(),
});
export type MeshTraceFeedback = z.infer<typeof meshTraceFeedbackSchema>;

export interface MeshHopRecord {
  hop: number;
  edgeId: string;
  sourceNodeId: string;
  targetNodeId: string;
  signalUri: string;
  status: "fired" | "blocked_privilege" | "blocked_grant" | "blocked_cycle" | "blocked_budget" | "blocked_provenance" | "blocked_pruned" | "blocked_drift";
  effectiveAllowedTools: string[];
  reason: string;
  tokensConsumed: number;
  latencyMs: number;
  usdConsumed: number;
  emittedSignals: string[];
}

export interface MeshPropagationResult {
  traceId: string;
  entrySignalUri: string;
  hops: MeshHopRecord[];
  firedNodeIds: string[];
  traversedEdgeIds: string[];
  blockedHops: MeshHopRecord[];
  finalAllowedTools: string[];
  remainingBudget: {
    remainingTokens: number;
    remainingLatencyMs: number;
    remainingUsd: number;
  };
  claimCheckPassed: boolean;
}

export interface MeshConfig {
  initialWeight: number;
  etaPositive: number;
  etaNegative: number;
  etaSafety: number;
  decayLambdaPerDay: number;
  tokenRef: number;
  latencyRefMs: number;
  alphaTokens: number;
  betaLatency: number;
  pruneThreshold: number;
  pruneMinTrials: number;
  strongWeightThreshold: number;
  strongMinSuccesses: number;
  myelinationMinCoFirings: number;
  myelinationMinSuccessRate: number;
  minGoldenPassRatePct: number;
  autoPromoteLowRisk: boolean;
}

export const DEFAULT_MESH_CONFIG: MeshConfig = {
  initialWeight: 0.30,
  etaPositive: 0.12,
  etaNegative: 0.18,
  etaSafety: 0.45,
  decayLambdaPerDay: 0.02,
  tokenRef: 2000,
  latencyRefMs: 500,
  alphaTokens: 0.5,
  betaLatency: 0.3,
  pruneThreshold: 0.15,
  pruneMinTrials: 3,
  strongWeightThreshold: 0.80,
  strongMinSuccesses: 10,
  myelinationMinCoFirings: 10,
  myelinationMinSuccessRate: 0.85,
  minGoldenPassRatePct: 85,
  autoPromoteLowRisk: true,
};

export interface ChainCoFiringRecord {
  chainKey: string;
  nodeChain: string[];
  edgeIds: string[];
  totalRuns: number;
  successfulRuns: number;
  claimFlags: number;
  sfieldDenials: number;
  humanDismissals: number;
  lastObservedAt: string;
}

export interface MeshStateSnapshot {
  version: 1;
  config: MeshConfig;
  nodes: NeuralNodeManifest[];
  edges: SynapseEdge[];
  pathways: MyelinatedPathway[];
  chainCoFirings: ChainCoFiringRecord[];
  recentPropagations: MeshPropagationResult[];
  updatedAt: string;
}
