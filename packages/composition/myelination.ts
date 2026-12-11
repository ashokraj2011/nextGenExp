import type { UccCatalog } from "./catalog";
import { compileComposition } from "./compiler";
import type { CompiledComposition, CompositionIR, UccDiagnostic } from "./contracts";
import type { SemanticTypeRegistry } from "./semantic-types";
import { evaluatePublicationGate, type EvidenceRecord, type PublicationGateResult } from "./verification";

export interface SubgraphTraceObservation {
  traceId: string;
  capabilityChain: string[];
  succeeded: boolean;
  humanAccepted: boolean;
  sfieldViolations: number;
  tokensUsed: number;
  latencyMs: number;
  observedAt: string;
}

export interface MyelinationCandidate {
  candidateId: string;
  chainKey: string;
  capabilityChain: string[];
  synapticWeight: number;
  verifiedRuns: number;
  meanLatencyMs: number;
  estimatedTokenSavingsPct: number;
  proposedIr: CompositionIR;
  status: "proposed" | "rejected_by_gate" | "published" | "quarantined";
  lockDigest?: string;
  gateResult?: PublicationGateResult;
  diagnostics: UccDiagnostic[];
  createdAt: string;
  publishedRef?: string;
}

/**
 * P6 sevolve Myelination Bridge (UCC-015):
 * - Observes repeated successful capability chains using governed Hebbian weighting
 *   (strengthened by verified success & human accepts, collapsed rapidly by sfield safety violations).
 * - Synthesizes candidate `CIR/1` composites and MUST pass them through the EXACT SAME
 *   `compileComposition()` + `evaluatePublicationGate()` pipeline as manually authored compositions.
 * - `sevolve` can NEVER bypass the compiler, shadow/clause evidence gate, or hard-security checks.
 */
export class SevolveMyelinationEngine {
  private readonly stats = new Map<string, {
    chain: string[];
    weight: number;
    runs: number;
    successes: number;
    violations: number;
    totalLatencyMs: number;
    totalTokens: number;
  }>();
  private readonly candidates = new Map<string, MyelinationCandidate>();

  recordObservation(obs: SubgraphTraceObservation): { chainKey: string; weight: number; eligibleForMyelination: boolean } {
    const chainKey = obs.capabilityChain.join(" -> ");
    const cur = this.stats.get(chainKey) ?? {
      chain: [...obs.capabilityChain],
      weight: 0.35,
      runs: 0,
      successes: 0,
      violations: 0,
      totalLatencyMs: 0,
      totalTokens: 0,
    };

    cur.runs += 1;
    cur.totalLatencyMs += obs.latencyMs;
    cur.totalTokens += obs.tokensUsed;

    if (obs.sfieldViolations > 0) {
      // Safety collapse: sfield violations rapidly depress synaptic weight
      cur.violations += obs.sfieldViolations;
      cur.weight = Math.max(0, Number((cur.weight * 0.45).toFixed(4)));
    } else if (obs.succeeded) {
      cur.successes += 1;
      const reward = obs.humanAccepted ? 1.0 : 0.65;
      const efficiency = 1 / (1 + 0.3 * (obs.tokensUsed / 2000) + 0.2 * (obs.latencyMs / 500));
      cur.weight = Math.min(1, Number((cur.weight + 0.16 * (1 - cur.weight) * reward * efficiency).toFixed(4)));
    } else {
      cur.weight = Math.max(0, Number((cur.weight - 0.18 * cur.weight).toFixed(4)));
    }

    this.stats.set(chainKey, cur);
    const eligibleForMyelination = cur.weight >= 0.72 && cur.successes >= 3 && cur.violations === 0;
    return { chainKey, weight: cur.weight, eligibleForMyelination };
  }

  listObservedChains() {
    return [...this.stats.entries()]
      .map(([chainKey, s]) => ({
        chainKey,
        capabilityChain: s.chain,
        synapticWeight: s.weight,
        runs: s.runs,
        successes: s.successes,
        violations: s.violations,
        meanLatencyMs: s.runs > 0 ? Math.round(s.totalLatencyMs / s.runs) : 0,
        eligibleForMyelination: s.weight >= 0.72 && s.successes >= 3 && s.violations === 0,
      }))
      .sort((a, b) => b.synapticWeight - a.synapticWeight);
  }

  listCandidates(): MyelinationCandidate[] {
    return [...this.candidates.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * Proposes a myelinated composite candidate from an observed high-weight chain,
   * validating it through the deterministic `compileComposition()` compiler immediately.
   */
  proposeMyelination(
    chainKey: string,
    proposedIr: CompositionIR,
    catalog: UccCatalog,
    types: SemanticTypeRegistry,
  ): MyelinationCandidate {
    const stat = this.stats.get(chainKey);
    const compiled = compileComposition(proposedIr, catalog, types);
    const candidateId = `myel_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;

    const cand: MyelinationCandidate = {
      candidateId,
      chainKey,
      capabilityChain: stat?.chain ?? [chainKey],
      synapticWeight: stat?.weight ?? 0,
      verifiedRuns: stat?.successes ?? 0,
      meanLatencyMs: stat && stat.runs > 0 ? Math.round(stat.totalLatencyMs / stat.runs) : 0,
      estimatedTokenSavingsPct: 60,
      proposedIr,
      status: compiled.ok ? "proposed" : "rejected_by_gate",
      ...(compiled.ok ? { lockDigest: compiled.lock.canonicalDigest } : {}),
      diagnostics: compiled.diagnostics,
      createdAt: new Date().toISOString(),
    };
    this.candidates.set(candidateId, cand);
    return cand;
  }

  /**
   * UCC-015 Enforcement: Promotes a `sevolve` candidate ONLY if it passes deterministic compilation
   * AND clause-level verification (`evaluatePublicationGate`), with zero hard-security failures.
   */
  promoteCandidate(
    candidateId: string,
    evidence: EvidenceRecord[],
    catalog: UccCatalog,
    types: SemanticTypeRegistry,
    hardSecurityObligations: readonly string[] = [],
  ): { ok: true; candidate: MyelinationCandidate; compiled: CompiledComposition; gate: PublicationGateResult }
    | { ok: false; candidate?: MyelinationCandidate; diagnostics: UccDiagnostic[]; gate?: PublicationGateResult } {
    const cand = this.candidates.get(candidateId);
    if (!cand) {
      return {
        ok: false,
        diagnostics: [{
          code: "UCC_UNKNOWN_REF",
          severity: "error",
          path: "candidateId",
          message: `Unknown myelination candidate "${candidateId}"`,
        }],
      };
    }

    const compiled = compileComposition(cand.proposedIr, catalog, types);
    if (!compiled.ok) {
      cand.status = "rejected_by_gate";
      cand.diagnostics = compiled.diagnostics;
      return { ok: false, candidate: cand, diagnostics: compiled.diagnostics };
    }

    const gate = evaluatePublicationGate(compiled, evidence, hardSecurityObligations);
    cand.gateResult = gate;
    cand.lockDigest = compiled.lock.canonicalDigest;
    if (!gate.allowed) {
      cand.status = "rejected_by_gate";
      cand.diagnostics = gate.diagnostics;
      return { ok: false, candidate: cand, diagnostics: gate.diagnostics, gate };
    }

    catalog.publishComposite(compiled);
    cand.status = "published";
    cand.publishedRef = compiled.ref;
    cand.diagnostics = [];
    return { ok: true, candidate: cand, compiled, gate };
  }

  quarantineCandidate(candidateId: string, catalog: UccCatalog): boolean {
    const cand = this.candidates.get(candidateId);
    if (!cand) return false;
    cand.status = "quarantined";
    if (cand.publishedRef) catalog.quarantine(cand.publishedRef);
    return true;
  }
}
