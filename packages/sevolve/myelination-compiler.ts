import {
  myelinatedPathwaySchema,
  type CompiledMeshWorkflow,
  type CompiledMeshWorkflowStep,
  type MyelinatedPathway,
  type NeuralNodeEffect,
  type NeuralNodeManifest,
  type SignalPort,
  type SynapseEdge,
} from "./mesh-contracts";

export interface CompileMyelinationInput {
  nodes: NeuralNodeManifest[];
  edges: SynapseEdge[];
  verifiedRuns: number;
  shadowGoldenScorePct: number;
  label?: string;
  nowIso?: string;
}

function slugifyChain(nodeChain: string[]): string {
  const joined = nodeChain
    .map((id) => id.replace(/^node\./, "").replace(/[^a-z0-9]+/gi, "_"))
    .join("_to_")
    .toLowerCase();
  return joined.slice(0, 56).replace(/_+$/, "");
}

function aggregateEffect(nodes: NeuralNodeManifest[]): NeuralNodeEffect {
  if (nodes.some((n) => n.effect === "write")) return "write";
  if (nodes.some((n) => n.effect === "decide")) return "decide";
  if (nodes.some((n) => n.effect === "render")) return "render";
  return "read";
}

/**
 * Compiles a verified strong multi-hop neural chain (N1 -> N2 -> ... -> Nk) into:
 * 1. A deterministic `sfield.workflow.v1` blueprint (0 intermediate LLM routing calls), and
 * 2. An emergent higher-order `NeuralNodeManifest` (`kind: "myelinated_macro"`) whose
 *    `receives` exposes unsatisfied external inputs and `gives` exposes terminal outputs,
 *    preserving every constituent node's RBAC & EligibilityGrant requirements.
 */
export function compileMyelinatedPathway(input: CompileMyelinationInput): MyelinatedPathway {
  if (input.nodes.length < 2) {
    throw new Error("Myelination requires a chain of at least 2 neural nodes.");
  }
  const nowIso = input.nowIso ?? new Date().toISOString();
  const nodeChain = input.nodes.map((n) => n.nodeId);
  const edgeIds = input.edges.map((e) => e.edgeId);
  const slug = slugifyChain(nodeChain);
  const pathwayId = `macro_${slug}`;
  const compiledWorkflowId = `wf_myelinated_${slug}`;

  const first = input.nodes[0]!;
  const last = input.nodes[input.nodes.length - 1]!;
  const label = input.label ?? `${first.label} → ${last.label}`;

  // Collect signals produced internally along the chain so emergent `receives` only exposes
  // truly external unsatisfied receptors.
  const producedInternally = new Set<string>();
  const externalReceivesMap = new Map<string, SignalPort>();
  for (const node of input.nodes) {
    for (const port of node.receives) {
      if (!producedInternally.has(port.signalUri) && !externalReceivesMap.has(port.signalUri)) {
        externalReceivesMap.set(port.signalUri, port);
      }
    }
    for (const out of node.gives) {
      producedInternally.add(out.signalUri);
    }
  }

  const emergentEffect = aggregateEffect(input.nodes);
  const requiresEligibilityGrant = input.nodes.some((n) => n.requiresEligibilityGrant);
  const requiredPermissions = [
    ...new Set(input.nodes.flatMap((n) => n.requiredPermissions)),
  ].sort();

  const totalTokens = input.nodes.reduce((sum, n) => sum + n.estimatedCost.avgTokens, 0);
  const totalLatencyMs = input.nodes.reduce((sum, n) => sum + n.estimatedCost.avgLatencyMs, 0);
  const totalUsd = input.nodes.reduce((sum, n) => sum + n.estimatedCost.avgUsd, 0);

  // Myelination skips intermediate LLM discovery/routing hops while keeping deterministic tool execution.
  const hopSavingsRatio = Math.min(0.75, 0.35 + (input.nodes.length - 1) * 0.12);
  const estimatedTokenSavingsPct = Math.round(hopSavingsRatio * 100);
  const estimatedLatencySavingsMs = Math.round(totalLatencyMs * 0.48);

  const steps: CompiledMeshWorkflowStep[] = input.nodes.map((node, index) => ({
    stepId: `step_${index + 1}_${node.nodeId.replace(/[^a-z0-9_]+/gi, "_")}`,
    nodeId: node.nodeId,
    label: node.label,
    endpointOrToolRef: node.endpointOrToolRef,
    effect: node.effect,
    requiresEligibilityGrant: node.requiresEligibilityGrant,
    requiredPermissions: [...node.requiredPermissions],
    inputSignalUris: node.receives.map((p) => p.signalUri),
    outputSignalUris: node.gives.map((p) => p.signalUri),
  }));

  const compiledWorkflow: CompiledMeshWorkflow = {
    grammarVersion: "sfield.workflow.v1",
    workflowId: compiledWorkflowId,
    version: "1.0.0",
    name: `Myelinated Macro: ${label}`,
    deterministic: true,
    llmRoutingCalls: 0,
    steps,
  };

  const emergentManifest: NeuralNodeManifest = {
    nodeId: `node.${pathwayId}`,
    version: "1.0.0",
    label: `Macro: ${label}`,
    kind: "myelinated_macro",
    effect: emergentEffect,
    receives: [...externalReceivesMap.values()],
    gives: last.gives.map((p) => ({ ...p })),
    requiredPermissions,
    requiresEligibilityGrant,
    estimatedCost: {
      avgLatencyMs: Math.max(20, Math.round(totalLatencyMs - estimatedLatencySavingsMs)),
      avgTokens: Math.max(0, Math.round(totalTokens * (1 - hopSavingsRatio))),
      avgUsd: Number(Math.max(0, totalUsd * (1 - hopSavingsRatio)).toFixed(6)),
    },
    endpointOrToolRef: `workflow.${compiledWorkflowId}@1.0.0`,
    status: "active",
    parentChain: nodeChain,
  };

  const weights = input.edges.map((e) => e.weight);
  const minEdgeWeight = weights.length > 0 ? Number(Math.min(...weights).toFixed(4)) : 0;
  const meanEdgeWeight = weights.length > 0
    ? Number((weights.reduce((s, w) => s + w, 0) / weights.length).toFixed(4))
    : 0;

  const riskTier: "low" | "medium" | "high" =
    emergentEffect === "write" || requiresEligibilityGrant
      ? "high"
      : emergentEffect === "decide"
        ? "medium"
        : "low";

  return myelinatedPathwaySchema.parse({
    pathwayId,
    label,
    nodeChain,
    edgeIds,
    compiledWorkflowId,
    compiledWorkflow,
    emergentManifest,
    riskTier,
    metricsAtCompilation: {
      minEdgeWeight,
      meanEdgeWeight,
      verifiedRuns: input.verifiedRuns,
      shadowGoldenScorePct: Number(input.shadowGoldenScorePct.toFixed(1)),
      estimatedTokenSavingsPct,
      estimatedLatencySavingsMs,
    },
    status: "proposed",
    rollbackSnapshot: {
      edgeSnapshots: input.edges.map((e) => ({
        edgeId: e.edgeId,
        weight: e.weight,
        state: e.state,
      })),
    },
    createdAt: nowIso,
  });
}
