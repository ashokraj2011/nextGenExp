import {
  DEFAULT_MESH_CONFIG,
  meshTraceFeedbackSchema,
  neuralNodeManifestSchema,
  signalEnvelopeSchema,
  type ChainCoFiringRecord,
  type EligibilityGrantRecord,
  type MeshConfig,
  type MeshHopRecord,
  type MeshOutcomeKind,
  type MeshPropagationResult,
  type MeshStateSnapshot,
  type MeshTraceFeedback,
  type MyelinatedPathway,
  type NeuralNodeManifest,
  type NeuralNodeManifestInput,
  type SignalEnvelopeInput,
  type SynapseEdge,
  type SynapseState,
} from "./mesh-contracts";
import { compileMyelinatedPathway } from "./myelination-compiler";

export function makeEdgeId(sourceNodeId: string, signalUri: string, targetNodeId: string): string {
  return `${sourceNodeId}::${signalUri}::${targetNodeId}`;
}

function outcomeReward(outcome: MeshOutcomeKind): number {
  switch (outcome) {
    case "completed": return 1.0;
    case "accepted": return 0.6;
    case "clean_pass": return 0.1;
    case "dismissed": return -0.5;
    case "denied": return -1.0;
  }
}

function computeMetabolicEfficiency(tokens: number, latencyMs: number, config: MeshConfig): number {
  const denom = 1
    + config.alphaTokens * (tokens / Math.max(1, config.tokenRef))
    + config.betaLatency * (latencyMs / Math.max(1, config.latencyRefMs));
  return Math.min(1, Math.max(0.05, 1 / denom));
}

function intersectToolSets(a: readonly string[], b?: readonly string[]): string[] {
  if (!b) return [...new Set(a)].sort();
  const setB = new Set(b);
  return [...new Set(a.filter((x) => setB.has(x)))].sort();
}

export interface PropagateSignalOptions {
  grants?: EligibilityGrantRecord[];
  claimCheckPassed?: boolean;
  autoReinforceOutcome?: MeshOutcomeKind;
  nowIso?: string;
}

export interface ScanMyelinationOptions {
  shadowGoldenScorePct?: number;
  nowIso?: string;
}

export class NeuralMeshEngine {
  private config: MeshConfig;
  private readonly nodes = new Map<string, NeuralNodeManifest>();
  private readonly edges = new Map<string, SynapseEdge>();
  private readonly pathways = new Map<string, MyelinatedPathway>();
  private readonly coFirings = new Map<string, ChainCoFiringRecord>();
  private recentPropagations: MeshPropagationResult[] = [];
  private updatedAt: string = new Date().toISOString();

  constructor(config?: Partial<MeshConfig>, initialSnapshot?: MeshStateSnapshot) {
    this.config = { ...DEFAULT_MESH_CONFIG, ...(config ?? {}) };
    if (initialSnapshot) {
      this.importSnapshot(initialSnapshot);
    }
  }

  getConfig(): MeshConfig {
    return { ...this.config };
  }

  updateConfig(patch: Partial<MeshConfig>): MeshConfig {
    this.config = { ...this.config, ...patch };
    this.updatedAt = new Date().toISOString();
    return this.getConfig();
  }

  /**
   * Registers an independent app/capability neuron and automatically runs smass
   * signal-contract matching (`source.gives ⊇ target.receives.requiredFields`) to seed
   * nascent synapses (w = 0.30) without manual wiring.
   */
  registerNode(
    input: NeuralNodeManifestInput,
    nowIso: string = new Date().toISOString(),
  ): { node: NeuralNodeManifest; seededEdges: SynapseEdge[] } {
    const node = neuralNodeManifestSchema.parse(input);
    this.nodes.set(node.nodeId, node);
    const seededEdges: SynapseEdge[] = [];

    const tryWire = (source: NeuralNodeManifest, target: NeuralNodeManifest) => {
      if (source.nodeId === target.nodeId) return;
      if (source.status !== "active" || target.status !== "active") return;
      // Avoid self-looping a macro directly back into its own constituent chain
      if (source.parentChain?.includes(target.nodeId) || target.parentChain?.includes(source.nodeId)) {
        return;
      }
      // Static tenant boundary check: tenant-scoped nodes from different tenants cannot wire
      if (source.ownerTenant && target.ownerTenant && source.ownerTenant !== target.ownerTenant) {
        return;
      }

      for (const outPort of source.gives) {
        for (const inPort of target.receives) {
          if (outPort.signalUri !== inPort.signalUri) continue;
          // smass schema compatibility check: source gives all target requiredFields
          const outFields = new Set(outPort.requiredFields);
          const compatible = inPort.requiredFields.every((f) => outFields.has(f));
          if (!compatible) continue;

          const edgeId = makeEdgeId(source.nodeId, outPort.signalUri, target.nodeId);
          if (this.edges.has(edgeId)) continue;

          const edge: SynapseEdge = {
            edgeId,
            sourceNodeId: source.nodeId,
            targetNodeId: target.nodeId,
            signalUri: outPort.signalUri,
            weight: this.config.initialWeight,
            state: "nascent",
            stats: {
              totalFirings: 0,
              successfulFirings: 0,
              humanAccepts: 0,
              humanDismissals: 0,
              sfieldDenials: 0,
              claimFlags: 0,
              consecutiveDenials: 0,
              avgLatencyMs: target.estimatedCost.avgLatencyMs,
              avgTokens: target.estimatedCost.avgTokens,
              avgUsd: target.estimatedCost.avgUsd,
            },
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          this.edges.set(edgeId, edge);
          seededEdges.push(edge);
        }
      }
    };

    for (const existing of this.nodes.values()) {
      tryWire(existing, node);
      tryWire(node, existing);
    }

    this.updatedAt = nowIso;
    return { node, seededEdges };
  }

  getNode(nodeId: string): NeuralNodeManifest | undefined {
    return this.nodes.get(nodeId);
  }

  listNodes(): NeuralNodeManifest[] {
    return [...this.nodes.values()].sort((a, b) => a.nodeId.localeCompare(b.nodeId));
  }

  getEdge(edgeId: string): SynapseEdge | undefined {
    return this.edges.get(edgeId);
  }

  listEdges(): SynapseEdge[] {
    return [...this.edges.values()].sort((a, b) => b.weight - a.weight || a.edgeId.localeCompare(b.edgeId));
  }

  getPathway(pathwayId: string): MyelinatedPathway | undefined {
    return this.pathways.get(pathwayId);
  }

  listPathways(): MyelinatedPathway[] {
    return [...this.pathways.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  private classifyEdgeState(edge: SynapseEdge): SynapseState {
    if (edge.state === "quarantined") return "quarantined";
    if (edge.state === "myelinated") return "myelinated";
    if (
      edge.stats.consecutiveDenials >= 2
      || (edge.stats.totalFirings >= this.config.pruneMinTrials && edge.weight < this.config.pruneThreshold)
    ) {
      return "pruned";
    }
    if (
      edge.weight >= this.config.strongWeightThreshold
      && edge.stats.successfulFirings >= this.config.strongMinSuccesses
      && edge.stats.sfieldDenials === 0
    ) {
      return "strong";
    }
    if (edge.weight >= 0.50) return "active";
    return "nascent";
  }

  /**
   * Bounded Zero-Trust Signal Propagation across the Neural Capability Mesh.
   * Enforces all 5 sfield + senergy invariants:
   *  1. Monotone privilege narrowing (AllowedTools_j = AllowedTools_i ∩ RBAC ∩ Decision.allowedTools)
   *  2. Per-hop unexpired TTL EligibilityGrant check for write/regulated nodes
   *  3. Hard cycle (visitedNodeIds), hopCount >= maxHops, and senergy budget limits
   *  4. Verified provenance (sfieldRunId) required for sphoton UI projection
   *  5. Output claim verification check
   */
  propagateSignal(
    envelopeInput: SignalEnvelopeInput,
    options: PropagateSignalOptions = {},
  ): MeshPropagationResult {
    const envelope = signalEnvelopeSchema.parse(envelopeInput);
    const nowIso = options.nowIso ?? new Date().toISOString();
    const nowMs = Date.parse(nowIso);
    const grants = options.grants ?? [];
    const claimCheckPassed = options.claimCheckPassed ?? true;

    // Initial monotone privilege intersection
    let effectiveAllowedTools = intersectToolSets(
      envelope.securityContext.effectiveAllowedTools,
      envelope.securityContext.userRbacTools,
    );
    effectiveAllowedTools = intersectToolSets(
      effectiveAllowedTools,
      envelope.securityContext.decisionAllowedTools,
    );

    const remainingBudget = { ...envelope.energyBudget };
    const visited = new Set<string>([
      ...envelope.visitedNodeIds,
      envelope.verifiedProvenance.emittedByNodeId,
    ]);

    const hops: MeshHopRecord[] = [];
    const blockedHops: MeshHopRecord[] = [];
    const firedNodeIds: string[] = [envelope.verifiedProvenance.emittedByNodeId];
    const traversedEdgeIds: string[] = [];

    // BFS propagation prioritized by highest synaptic weight
    interface QueueItem {
      sourceNodeId: string;
      signalUri: string;
      hopCount: number;
      allowedTools: string[];
    }

    const queue: QueueItem[] = [
      {
        sourceNodeId: envelope.verifiedProvenance.emittedByNodeId,
        signalUri: envelope.signalUri,
        hopCount: envelope.hopCount,
        allowedTools: effectiveAllowedTools,
      },
    ];

    while (queue.length > 0) {
      const current = queue.shift()!;
      const outgoing = [...this.edges.values()]
        .filter((e) => e.sourceNodeId === current.sourceNodeId && e.signalUri === current.signalUri)
        .sort((a, b) => b.weight - a.weight);

      for (const edge of outgoing) {
        const target = this.nodes.get(edge.targetNodeId);
        if (!target || target.status !== "active") continue;

        const nextHop = current.hopCount + 1;

        // Pruned or quarantined edges do not route
        if (edge.state === "pruned" || edge.state === "quarantined") {
          const rec: MeshHopRecord = {
            hop: nextHop,
            edgeId: edge.edgeId,
            sourceNodeId: edge.sourceNodeId,
            targetNodeId: edge.targetNodeId,
            signalUri: edge.signalUri,
            status: edge.state === "quarantined" ? "blocked_drift" : "blocked_pruned",
            effectiveAllowedTools: current.allowedTools,
            reason: `Edge "${edge.edgeId}" is ${edge.state} (w=${edge.weight.toFixed(2)}).`,
            tokensConsumed: 0,
            latencyMs: 0,
            usdConsumed: 0,
            emittedSignals: [],
          };
          blockedHops.push(rec);
          continue;
        }

        // Invariant 3a: Hard cycle & maxHops guard
        if (visited.has(target.nodeId) || nextHop > envelope.maxHops) {
          const rec: MeshHopRecord = {
            hop: nextHop,
            edgeId: edge.edgeId,
            sourceNodeId: edge.sourceNodeId,
            targetNodeId: edge.targetNodeId,
            signalUri: edge.signalUri,
            status: "blocked_cycle",
            effectiveAllowedTools: current.allowedTools,
            reason: visited.has(target.nodeId)
              ? `Cycle prevented: "${target.nodeId}" already visited in trace ${envelope.traceId}.`
              : `Max hop guard (${envelope.maxHops}) reached.`,
            tokensConsumed: 0,
            latencyMs: 0,
            usdConsumed: 0,
            emittedSignals: [],
          };
          blockedHops.push(rec);
          continue;
        }

        // Invariant 3b: senergy ATP metabolic budget guard
        if (
          remainingBudget.remainingTokens < target.estimatedCost.avgTokens
          || remainingBudget.remainingLatencyMs < target.estimatedCost.avgLatencyMs
          || remainingBudget.remainingUsd < target.estimatedCost.avgUsd
        ) {
          const rec: MeshHopRecord = {
            hop: nextHop,
            edgeId: edge.edgeId,
            sourceNodeId: edge.sourceNodeId,
            targetNodeId: edge.targetNodeId,
            signalUri: edge.signalUri,
            status: "blocked_budget",
            effectiveAllowedTools: current.allowedTools,
            reason: `senergy budget exhausted before firing "${target.nodeId}" (need ${target.estimatedCost.avgTokens} tokens / ${target.estimatedCost.avgLatencyMs}ms).`,
            tokensConsumed: 0,
            latencyMs: 0,
            usdConsumed: 0,
            emittedSignals: [],
          };
          blockedHops.push(rec);
          continue;
        }

        // Invariant 4: Verified provenance required for sphoton UI surface projection
        if (target.kind === "ui_surface" && !envelope.verifiedProvenance.sfieldRunId.trim()) {
          const rec: MeshHopRecord = {
            hop: nextHop,
            edgeId: edge.edgeId,
            sourceNodeId: edge.sourceNodeId,
            targetNodeId: edge.targetNodeId,
            signalUri: edge.signalUri,
            status: "blocked_provenance",
            effectiveAllowedTools: current.allowedTools,
            reason: `sphoton UI node "${target.nodeId}" rejected unverified payload missing sfieldRunId.`,
            tokensConsumed: 0,
            latencyMs: 0,
            usdConsumed: 0,
            emittedSignals: [],
          };
          blockedHops.push(rec);
          continue;
        }

        // Invariant 1: Monotone privilege narrowing (downstream can never widen permissions)
        const narrowedTools = intersectToolSets(
          current.allowedTools,
          envelope.securityContext.userRbacTools,
        );
        const missingPerms = target.requiredPermissions.filter((perm) => !narrowedTools.includes(perm));
        if (missingPerms.length > 0) {
          const rec: MeshHopRecord = {
            hop: nextHop,
            edgeId: edge.edgeId,
            sourceNodeId: edge.sourceNodeId,
            targetNodeId: edge.targetNodeId,
            signalUri: edge.signalUri,
            status: "blocked_privilege",
            effectiveAllowedTools: narrowedTools,
            reason: `Monotone privilege narrowing denied "${target.nodeId}": missing [${missingPerms.join(", ")}] from narrowed scope [${narrowedTools.join(", ")}].`,
            tokensConsumed: 0,
            latencyMs: 0,
            usdConsumed: 0,
            emittedSignals: [],
          };
          blockedHops.push(rec);
          this.recordTrace({
            traceId: envelope.traceId,
            edgeIds: [edge.edgeId],
            nodeChain: [edge.sourceNodeId, edge.targetNodeId],
            outcome: "denied",
            tokensUsed: 0,
            latencyMs: 5,
            usdCost: 0,
            sfieldPassed: false,
            claimCheckPassed: true,
            schemaPassed: true,
            observedAt: nowIso,
          });
          continue;
        }

        // Invariant 2: Per-hop unexpired TTL EligibilityGrant check for regulated/write nodes
        if (target.requiresEligibilityGrant) {
          const activeGrantIds = new Set(envelope.securityContext.activeGrantIds);
          const matchingGrant = grants.find((g) => {
            if (!activeGrantIds.has(g.grantId)) return false;
            if (g.mid !== envelope.identity.mid) return false;
            if (g.toolRef !== target.endpointOrToolRef) return false;
            if (envelope.securityContext.activeDecisionId && g.decisionId && g.decisionId !== envelope.securityContext.activeDecisionId) {
              return false;
            }
            const expMs = Date.parse(g.expiresAt);
            return Number.isFinite(expMs) && expMs > nowMs;
          });
          if (!matchingGrant) {
            const rec: MeshHopRecord = {
              hop: nextHop,
              edgeId: edge.edgeId,
              sourceNodeId: edge.sourceNodeId,
              targetNodeId: edge.targetNodeId,
              signalUri: edge.signalUri,
              status: "blocked_grant",
              effectiveAllowedTools: narrowedTools,
              reason: `sfield EligibilityAuthority blocked "${target.nodeId}": no live unexpired TTL grant for mid="${envelope.identity.mid}" & toolRef="${target.endpointOrToolRef}".`,
              tokensConsumed: 0,
              latencyMs: 0,
              usdConsumed: 0,
              emittedSignals: [],
            };
            blockedHops.push(rec);
            this.recordTrace({
              traceId: envelope.traceId,
              edgeIds: [edge.edgeId],
              nodeChain: [edge.sourceNodeId, edge.targetNodeId],
              outcome: "denied",
              tokensUsed: 0,
              latencyMs: 5,
              usdCost: 0,
              sfieldPassed: false,
              claimCheckPassed: true,
              schemaPassed: true,
              observedAt: nowIso,
            });
            continue;
          }
        }

        // Node fires! Deduct metabolic energy and emit downstream signals
        visited.add(target.nodeId);
        remainingBudget.remainingTokens = Math.max(0, remainingBudget.remainingTokens - target.estimatedCost.avgTokens);
        remainingBudget.remainingLatencyMs = Math.max(0, remainingBudget.remainingLatencyMs - target.estimatedCost.avgLatencyMs);
        remainingBudget.remainingUsd = Number(Math.max(0, remainingBudget.remainingUsd - target.estimatedCost.avgUsd).toFixed(6));

        const emittedSignals = target.gives.map((g) => g.signalUri);
        const hopRec: MeshHopRecord = {
          hop: nextHop,
          edgeId: edge.edgeId,
          sourceNodeId: edge.sourceNodeId,
          targetNodeId: edge.targetNodeId,
          signalUri: edge.signalUri,
          status: "fired",
          effectiveAllowedTools: narrowedTools,
          reason: `Fired "${target.label}" under narrowed scope [${narrowedTools.join(", ")}].`,
          tokensConsumed: target.estimatedCost.avgTokens,
          latencyMs: target.estimatedCost.avgLatencyMs,
          usdConsumed: target.estimatedCost.avgUsd,
          emittedSignals,
        };
        hops.push(hopRec);
        firedNodeIds.push(target.nodeId);
        traversedEdgeIds.push(edge.edgeId);
        effectiveAllowedTools = narrowedTools;

        for (const outSig of emittedSignals) {
          queue.push({
            sourceNodeId: target.nodeId,
            signalUri: outSig,
            hopCount: nextHop,
            allowedTools: narrowedTools,
          });
        }
      }
    }

    // Optional immediate Hebbian reinforcement from propagation outcome
    if (options.autoReinforceOutcome && traversedEdgeIds.length > 0) {
      const totalTokens = hops.reduce((s, h) => s + h.tokensConsumed, 0);
      const totalLatency = hops.reduce((s, h) => s + h.latencyMs, 0);
      const totalUsd = hops.reduce((s, h) => s + h.usdConsumed, 0);
      this.recordTrace({
        traceId: envelope.traceId,
        edgeIds: traversedEdgeIds,
        nodeChain: firedNodeIds,
        outcome: claimCheckPassed ? options.autoReinforceOutcome : "denied",
        tokensUsed: totalTokens,
        latencyMs: totalLatency,
        usdCost: totalUsd,
        sfieldPassed: claimCheckPassed,
        claimCheckPassed,
        schemaPassed: true,
        observedAt: nowIso,
      });
    }

    const result: MeshPropagationResult = {
      traceId: envelope.traceId,
      entrySignalUri: envelope.signalUri,
      hops,
      firedNodeIds,
      traversedEdgeIds,
      blockedHops,
      finalAllowedTools: effectiveAllowedTools,
      remainingBudget,
      claimCheckPassed,
    };
    this.recentPropagations = [result, ...this.recentPropagations].slice(0, 20);
    this.updatedAt = nowIso;
    return result;
  }

  /**
   * Governed Hebbian Plasticity (LTP & LTD) driven jointly by:
   *  - sphoton human outcomes (R_outcome)
   *  - senergy metabolic efficiency E(e)
   *  - sfield safety/claim/schema compliance S(e)
   */
  recordTrace(feedbackInput: MeshTraceFeedback): {
    updatedEdges: SynapseEdge[];
    autoDemyelinated: string[];
  } {
    const fb = meshTraceFeedbackSchema.parse(feedbackInput);
    const nowIso = fb.observedAt ?? new Date().toISOString();
    const safetyOk = fb.sfieldPassed && fb.claimCheckPassed && fb.schemaPassed;
    const reward = safetyOk ? outcomeReward(fb.outcome) : -1.0;
    const perEdgeTokens = fb.tokensUsed / Math.max(1, fb.edgeIds.length);
    const perEdgeLatency = fb.latencyMs / Math.max(1, fb.edgeIds.length);
    const perEdgeUsd = fb.usdCost / Math.max(1, fb.edgeIds.length);
    const efficiency = computeMetabolicEfficiency(perEdgeTokens, perEdgeLatency, this.config);

    const updatedEdges: SynapseEdge[] = [];

    for (const edgeId of fb.edgeIds) {
      const edge = this.edges.get(edgeId);
      if (!edge) continue;

      const prevN = edge.stats.totalFirings;
      const nextN = prevN + 1;
      edge.stats.totalFirings = nextN;
      edge.stats.avgTokens = Number(((edge.stats.avgTokens * prevN + perEdgeTokens) / nextN).toFixed(1));
      edge.stats.avgLatencyMs = Number(((edge.stats.avgLatencyMs * prevN + perEdgeLatency) / nextN).toFixed(1));
      edge.stats.avgUsd = Number(((edge.stats.avgUsd * prevN + perEdgeUsd) / nextN).toFixed(6));

      if (safetyOk && reward > 0) {
        edge.stats.successfulFirings += 1;
        edge.stats.consecutiveDenials = 0;
        if (fb.outcome === "accepted" || fb.outcome === "completed") {
          edge.stats.humanAccepts += 1;
        }
        // LTP: w_{t+1} = min(1, w_t + eta_+ * (1 - w_t) * R * E)
        edge.weight = Number(
          Math.min(1, edge.weight + this.config.etaPositive * (1 - edge.weight) * reward * efficiency).toFixed(4),
        );
      } else {
        if (fb.outcome === "dismissed") edge.stats.humanDismissals += 1;
        if (!fb.sfieldPassed) {
          edge.stats.sfieldDenials += 1;
          edge.stats.consecutiveDenials += 1;
        }
        if (!fb.claimCheckPassed) edge.stats.claimFlags += 1;
        // LTD: harsher safety collapse eta_safety = 0.45 when S(e) = 0
        const eta = safetyOk ? this.config.etaNegative : this.config.etaSafety;
        edge.weight = Number(
          Math.max(0, edge.weight - eta * edge.weight * Math.abs(reward)).toFixed(4),
        );
      }

      edge.state = this.classifyEdgeState(edge);
      edge.lastFiredAt = nowIso;
      edge.updatedAt = nowIso;
      updatedEdges.push({ ...edge });
    }

    // Track multi-hop co-firing support for myelination scanner
    if (fb.nodeChain.length >= 2 && fb.edgeIds.length >= 1) {
      const chainKey = fb.nodeChain.join(" -> ");
      const existing = this.coFirings.get(chainKey) ?? {
        chainKey,
        nodeChain: [...fb.nodeChain],
        edgeIds: [...fb.edgeIds],
        totalRuns: 0,
        successfulRuns: 0,
        claimFlags: 0,
        sfieldDenials: 0,
        humanDismissals: 0,
        lastObservedAt: nowIso,
      };
      existing.totalRuns += 1;
      if (safetyOk && reward > 0) existing.successfulRuns += 1;
      if (!fb.claimCheckPassed) existing.claimFlags += 1;
      if (!fb.sfieldPassed) existing.sfieldDenials += 1;
      if (fb.outcome === "dismissed") existing.humanDismissals += 1;
      existing.lastObservedAt = nowIso;
      this.coFirings.set(chainKey, existing);
    }

    // Auto-demyelinate active pathways if >= 2 claim flags or sfield denials accumulate (§7.3)
    const autoDemyelinated: string[] = [];
    if (!safetyOk) {
      for (const pathway of this.pathways.values()) {
        if (pathway.status !== "active") continue;
        const touches = fb.edgeIds.some((id) => pathway.edgeIds.includes(id));
        if (!touches) continue;
        const chainStat = this.coFirings.get(pathway.nodeChain.join(" -> "));
        const totalFlags = (chainStat?.claimFlags ?? 0) + (chainStat?.sfieldDenials ?? 0);
        if (totalFlags >= 2) {
          this.demyelinate(
            pathway.pathwayId,
            `sfield immune system recorded ${totalFlags} safety/claim violations on active pathway`,
            nowIso,
          );
          autoDemyelinated.push(pathway.pathwayId);
        }
      }
    }

    this.updatedAt = nowIso;
    return { updatedEdges, autoDemyelinated };
  }

  /**
   * Time-based homeostatic decay (forgetting unused edges): w <- w * exp(-lambda * days).
   */
  applyHomeostaticDecay(daysElapsed: number, nowIso: string = new Date().toISOString()): SynapseEdge[] {
    if (daysElapsed <= 0) return [];
    const factor = Math.exp(-this.config.decayLambdaPerDay * daysElapsed);
    const decayed: SynapseEdge[] = [];
    for (const edge of this.edges.values()) {
      if (edge.state === "myelinated" || edge.state === "quarantined") continue;
      edge.weight = Number(Math.max(0, edge.weight * factor).toFixed(4));
      edge.state = this.classifyEdgeState(edge);
      edge.updatedAt = nowIso;
      decayed.push({ ...edge });
    }
    this.updatedAt = nowIso;
    return decayed;
  }

  /**
   * Scans co-fired strong chains and compiles eligible pathways through the Shadow Golden
   * Eval Gate (§7.1 & §7.2). Read-only low-risk chains may auto-promote; write chains queue
   * for HITL approval.
   */
  scanAndProposeMyelination(options: ScanMyelinationOptions = {}): MyelinatedPathway[] {
    const nowIso = options.nowIso ?? new Date().toISOString();
    const shadowGoldenScorePct = options.shadowGoldenScorePct ?? 96;
    const created: MyelinatedPathway[] = [];

    if (shadowGoldenScorePct < this.config.minGoldenPassRatePct) {
      return created;
    }

    for (const chain of this.coFirings.values()) {
      if (chain.nodeChain.length < 2) continue;
      if (chain.totalRuns < this.config.myelinationMinCoFirings) continue;
      const successRate = chain.successfulRuns / Math.max(1, chain.totalRuns);
      if (successRate < this.config.myelinationMinSuccessRate) continue;
      if (chain.claimFlags > 0 || chain.sfieldDenials > 0) continue;

      const nodes: NeuralNodeManifest[] = [];
      let valid = true;
      for (const nid of chain.nodeChain) {
        const n = this.nodes.get(nid);
        if (!n || n.status !== "active" || (n.driftedFields && n.driftedFields.length > 0)) {
          valid = false;
          break;
        }
        nodes.push(n);
      }
      if (!valid) continue;

      const edges: SynapseEdge[] = [];
      for (const eid of chain.edgeIds) {
        const e = this.edges.get(eid);
        if (!e || e.state !== "strong") {
          valid = false;
          break;
        }
        edges.push(e);
      }
      if (!valid || edges.length === 0) continue;

      const pathway = compileMyelinatedPathway({
        nodes,
        edges,
        verifiedRuns: chain.successfulRuns,
        shadowGoldenScorePct,
        nowIso,
      });

      const existing = this.pathways.get(pathway.pathwayId);
      if (existing && (existing.status === "active" || existing.status === "proposed")) {
        continue;
      }

      this.pathways.set(pathway.pathwayId, pathway);
      if (pathway.riskTier === "low" && this.config.autoPromoteLowRisk) {
        this.approveMyelination(pathway.pathwayId, nowIso);
      }
      created.push(this.pathways.get(pathway.pathwayId)!);
    }

    this.updatedAt = nowIso;
    return created;
  }

  /**
   * Approves and activates a myelinated macro-capability:
   *  - Marks constituent edges as `myelinated`
   *  - Publishes `emergentManifest` as a first-class neuron back into the mesh so future
   *    independent apps automatically wire into the emergent capability!
   */
  approveMyelination(
    pathwayId: string,
    nowIso: string = new Date().toISOString(),
  ): { ok: true; pathway: MyelinatedPathway; seededMacroEdges: SynapseEdge[] } | { ok: false; error: string } {
    const pathway = this.pathways.get(pathwayId);
    if (!pathway) return { ok: false, error: `Unknown pathway "${pathwayId}"` };
    if (pathway.status === "demyelinated") {
      return { ok: false, error: `Pathway "${pathwayId}" is demyelinated and cannot be re-activated without re-scanning.` };
    }
    if (pathway.metricsAtCompilation.shadowGoldenScorePct < this.config.minGoldenPassRatePct) {
      return {
        ok: false,
        error: `Shadow Golden Eval score (${pathway.metricsAtCompilation.shadowGoldenScorePct}%) is below gate (${this.config.minGoldenPassRatePct}%).`,
      };
    }

    for (const eid of pathway.edgeIds) {
      const edge = this.edges.get(eid);
      if (edge) {
        edge.state = "myelinated";
        edge.updatedAt = nowIso;
      }
    }

    pathway.status = "active";
    pathway.activatedAt = nowIso;

    // Publish emergent macro-capability into the live mesh as a higher-level neuron!
    const { seededEdges } = this.registerNode(
      { ...pathway.emergentManifest, status: "active" },
      nowIso,
    );

    this.updatedAt = nowIso;
    return { ok: true, pathway, seededMacroEdges: seededEdges };
  }

  rejectMyelination(
    pathwayId: string,
    reason = "Rejected by operator",
    nowIso: string = new Date().toISOString(),
  ): { ok: true; pathway: MyelinatedPathway } | { ok: false; error: string } {
    const pathway = this.pathways.get(pathwayId);
    if (!pathway) return { ok: false, error: `Unknown pathway "${pathwayId}"` };
    pathway.status = "demyelinated";
    pathway.demyelinatedAt = nowIso;
    pathway.demyelinatedReason = reason;
    this.updatedAt = nowIso;
    return { ok: true, pathway };
  }

  /**
   * Atomic zero-downtime demyelination (rollback): restores constituent edges from
   * `rollbackSnapshot` and deprecates the emergent macro neuron so traffic cleanly falls
   * back to exploratory node-by-node discovery (§7.3).
   */
  demyelinate(
    pathwayId: string,
    reason: string,
    nowIso: string = new Date().toISOString(),
  ): { ok: true; pathway: MyelinatedPathway } | { ok: false; error: string } {
    const pathway = this.pathways.get(pathwayId);
    if (!pathway) return { ok: false, error: `Unknown pathway "${pathwayId}"` };

    for (const snap of pathway.rollbackSnapshot.edgeSnapshots) {
      const edge = this.edges.get(snap.edgeId);
      if (edge && edge.state !== "quarantined") {
        edge.weight = snap.weight;
        edge.state = snap.state;
        edge.updatedAt = nowIso;
      }
    }

    const macroNode = this.nodes.get(pathway.emergentManifest.nodeId);
    if (macroNode) {
      macroNode.status = "deprecated";
    }

    pathway.status = "demyelinated";
    pathway.demyelinatedAt = nowIso;
    pathway.demyelinatedReason = reason;
    this.updatedAt = nowIso;
    return { ok: true, pathway };
  }

  /**
   * smass Schema-Drift Hook (§7.3): marks drift on a node, quarantines its edges, and
   * automatically demyelinates every active macro-capability depending on that node.
   */
  reportSchemaDrift(
    nodeId: string,
    driftedFields: string[],
    nowIso: string = new Date().toISOString(),
  ): { quarantinedEdgeIds: string[]; demyelinatedPathwayIds: string[] } {
    const node = this.nodes.get(nodeId);
    if (!node) return { quarantinedEdgeIds: [], demyelinatedPathwayIds: [] };
    node.driftedFields = [...new Set(driftedFields)];
    node.status = "quarantined";

    const quarantinedEdgeIds: string[] = [];
    for (const edge of this.edges.values()) {
      if (edge.sourceNodeId === nodeId || edge.targetNodeId === nodeId) {
        edge.state = "quarantined";
        edge.updatedAt = nowIso;
        quarantinedEdgeIds.push(edge.edgeId);
      }
    }

    const demyelinatedPathwayIds: string[] = [];
    for (const pathway of this.pathways.values()) {
      if (pathway.status === "active" && pathway.nodeChain.includes(nodeId)) {
        this.demyelinate(
          pathway.pathwayId,
          `smass schema drift detected on "${nodeId}" (${driftedFields.join(", ")})`,
          nowIso,
        );
        demyelinatedPathwayIds.push(pathway.pathwayId);
      }
    }

    this.updatedAt = nowIso;
    return { quarantinedEdgeIds, demyelinatedPathwayIds };
  }

  exportSnapshot(): MeshStateSnapshot {
    return {
      version: 1,
      config: this.getConfig(),
      nodes: this.listNodes(),
      edges: this.listEdges(),
      pathways: this.listPathways(),
      chainCoFirings: [...this.coFirings.values()],
      recentPropagations: [...this.recentPropagations],
      updatedAt: this.updatedAt,
    };
  }

  importSnapshot(snapshot: MeshStateSnapshot): void {
    this.config = { ...DEFAULT_MESH_CONFIG, ...(snapshot.config ?? {}) };
    this.nodes.clear();
    this.edges.clear();
    this.pathways.clear();
    this.coFirings.clear();
    for (const n of snapshot.nodes ?? []) this.nodes.set(n.nodeId, n);
    for (const e of snapshot.edges ?? []) this.edges.set(e.edgeId, e);
    for (const p of snapshot.pathways ?? []) this.pathways.set(p.pathwayId, p);
    for (const c of snapshot.chainCoFirings ?? []) this.coFirings.set(c.chainKey, c);
    this.recentPropagations = [...(snapshot.recentPropagations ?? [])].slice(0, 20);
    this.updatedAt = snapshot.updatedAt ?? new Date().toISOString();
  }
}
