import { z } from "zod";
import type { UccCatalog } from "./catalog";
import { compileComposition } from "./compiler";
import {
  capabilityEffectSchema,
  portSpecSchema,
  uccManifestSchema,
  type CapabilityEffect,
  type CompiledComposition,
  type CompositionIR,
  type UccDiagnostic,
  type UccManifest,
} from "./contracts";
import type { SemanticTypeRegistry } from "./semantic-types";
import { evidenceRecordSchema, type EvidenceRecord } from "./verification";

export const capabilityGapKindSchema = z.enum([
  "missing_capability",
  "missing_adapter",
  "ambiguous_intent",
  "insufficient_authority",
  "unsatisfied_obligation",
]);
export type CapabilityGapKind = z.infer<typeof capabilityGapKindSchema>;

export const capabilityGapRequestSchema = z.object({
  gapId: z.string().min(1),
  kind: capabilityGapKindSchema,
  intent: z.string().min(1),
  summary: z.string().min(1),
  requiredInputs: z.record(z.string(), portSpecSchema).default({}),
  requiredOutputs: z.record(z.string(), portSpecSchema).default({}),
  effectCeiling: capabilityEffectSchema.default("read"),
  obligations: z.array(z.string()).default([]),
  targetAdapter: z.string().default("sfield_tool"),
  status: z.enum(["open", "submitted", "manufactured", "verified", "rejected"]).default("open"),
  createdAt: z.string().min(1),
});
export type CapabilityGapRequest = z.infer<typeof capabilityGapRequestSchema>;

export const capabilityCandidateSchema = z.object({
  candidateId: z.string().min(1),
  gapId: z.string().optional(),
  manifest: uccManifestSchema,
  artifactDigest: z.string().min(8),
  evidence: z.array(evidenceRecordSchema).default([]),
  provenance: z.object({
    factoryId: z.string().min(1),
    jobId: z.string().min(1),
    buildDigest: z.string().min(8),
    createdAt: z.string().min(1),
  }),
});
export type CapabilityCandidate = z.infer<typeof capabilityCandidateSchema>;

export interface FactoryJobRef {
  factoryId: string;
  jobId: string;
  gapId: string;
  submittedAt: string;
}

export interface FactoryJobStatus {
  jobId: string;
  state: "queued" | "running" | "completed" | "failed";
  message?: string;
}

/** Provider-neutral capability manufacturing bridge (SFlow or manual CI — SPEC-UCC §11). */
export interface CapabilityFactory {
  readonly factoryId: string;
  submit(request: CapabilityGapRequest): Promise<FactoryJobRef>;
  inspect(job: FactoryJobRef): Promise<FactoryJobStatus>;
  collect(job: FactoryJobRef): Promise<CapabilityCandidate>;
}

export interface IntentPlanResult {
  status: "planned" | "gaps_detected";
  intent: string;
  matchedCapabilities: string[];
  proposedIr?: CompositionIR;
  compilationPreview?: CompiledComposition;
  gaps: CapabilityGapRequest[];
}

/**
 * Deterministic Intent-to-CIR planner (UCC-014):
 * Discovers matching capabilities from `UccCatalog` and never invents nonexistent refs.
 * If required behavior is absent, emits an actionable `CapabilityGapRequest` for SFlow / CI manufacture.
 */
export function planFromIntent(
  intent: string,
  catalog: UccCatalog,
  types: SemanticTypeRegistry,
  options?: { maxEffect?: CapabilityEffect; domainHint?: string },
): IntentPlanResult {
  const cleaned = intent.trim();
  const lower = cleaned.toLowerCase();
  const maxEffect = options?.maxEffect ?? "write";

  const tokens = lower
    .replace(/[^a-z0-9\s_-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !["the", "and", "for", "with", "from", "that", "this", "want", "need", "please", "build", "create", "run"].includes(w));

  const published = catalog.discover({ maxEffect });
  const scored = published
    .map((entry) => {
      const hay = `${entry.ref} ${entry.manifest.title} ${entry.manifest.description} ${entry.manifest.semanticTags.join(" ")}`.toLowerCase();
      let score = 0;
      for (const tok of tokens) {
        if (hay.includes(tok)) score += 2;
      }
      if (entry.manifest.kind === "composite" && score > 0) score += 2;
      return { entry, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.ref.localeCompare(b.entry.ref));

  const matched = scored.map((s) => s.entry.ref);

  // If we have a strong composite or single operation match, emit a reviewable CIR/1 proposal
  const top = scored[0];
  if (top && top.score >= 4 && (top.entry.manifest.kind === "composite" || top.entry.manifest.kind === "operation")) {
    const cap = top.entry.manifest;
    const slug = (cleaned.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32) || "plan");
    const inputs: CompositionIR["inputs"] = {};
    const callBindings: Record<string, { from: string; pointer: string }> = {};
    for (const [portName, portSpec] of Object.entries(cap.ports.inputs)) {
      inputs[portName] = { typeRef: portSpec.typeRef, required: portSpec.required };
      callBindings[portName] = { from: `input.${portName}`, pointer: "" };
    }
    const outputs: CompositionIR["outputs"] = {};
    for (const [portName, portSpec] of Object.entries(cap.ports.outputs)) {
      outputs[portName] = {
        typeRef: portSpec.typeRef,
        required: portSpec.required,
        binding: { from: `node.primary.output.${portName}`, pointer: "" },
      };
    }

    const proposedIr: CompositionIR = {
      schemaVersion: "cir/1",
      id: `${options?.domainHint ?? "planned"}.${slug}`,
      version: "1.0.0",
      title: `Planned: ${cleaned.slice(0, 72)}`,
      description: `Deterministically proposed from intent "${cleaned}" using ${top.entry.ref}.`,
      owner: "planner",
      declaredEffect: cap.effect,
      inputs,
      nodes: [
        {
          id: "primary",
          kind: "call",
          capabilityRef: top.entry.ref,
          dependsOn: [],
          onError: { strategy: "fail_fast" },
          bindings: callBindings,
        },
      ],
      outputs,
      obligations: cap.obligations.map((o) => o.id),
      limits: {
        maxCalls: Math.max(4, top.entry.compiled?.lock.worstCaseCalls ?? 2),
        maxParallel: 2,
        timeoutMs: 8_000,
      },
    };

    const compiled = compileComposition(proposedIr, catalog, types);
    if (compiled.ok) {
      return {
        status: "planned",
        intent: cleaned,
        matchedCapabilities: matched.slice(0, 6),
        proposedIr,
        compilationPreview: compiled,
        gaps: [],
      };
    }
  }

  // Missing capability -> return structured CapabilityGapRequest (never fabricate a capability ref — UCC-014!)
  const gap: CapabilityGapRequest = {
    gapId: `gap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    kind: "missing_capability",
    intent: cleaned,
    summary: `No verified capability in UccCatalog satisfies "${cleaned}". Submit this gap to SFlow or an engineering CI pipeline to manufacture & verify a new ucc/1 capability.`,
    requiredInputs: {
      request: { typeRef: "shared.text_label@1.0.0", required: true },
    },
    requiredOutputs: {
      result: { typeRef: "shared.status_card@1.0.0", required: true },
    },
    effectCeiling: maxEffect,
    obligations: ["CONTRACT-001", "AUTH-001"],
    targetAdapter: "sfield_tool",
    status: "open",
    createdAt: new Date().toISOString(),
  };

  return {
    status: "gaps_detected",
    intent: cleaned,
    matchedCapabilities: matched.slice(0, 6),
    gaps: [gap],
  };
}

export interface CandidateImportResult {
  ok: boolean;
  ref?: string;
  diagnostics: UccDiagnostic[];
}

/**
 * Verifies a manufactured `CapabilityCandidate` from SFlow or manual CI before registering it (UCC-014, UCC-016).
 * Neither SFlow completion status nor LLM self-attestation is sufficient:
 * - Manifest schema must validate;
 * - All declared input/output semantic types must exist in `SemanticTypeRegistry`;
 * - Every declared obligation must have passing evidence bound to `candidate.artifactDigest`,
 *   with zero failed hard-security clauses!
 */
export function verifyAndImportCandidate(
  rawCandidate: CapabilityCandidate,
  catalog: UccCatalog,
  types: SemanticTypeRegistry,
): CandidateImportResult {
  const parsed = capabilityCandidateSchema.safeParse(rawCandidate);
  if (!parsed.success) {
    return {
      ok: false,
      diagnostics: parsed.error.issues.map((i) => ({
        code: "UCC_INVALID_SCHEMA",
        severity: "error",
        path: i.path.join(".") || "$",
        message: i.message,
      })),
    };
  }
  const candidate = parsed.data;
  const diagnostics: UccDiagnostic[] = [];

  for (const [k, p] of Object.entries(candidate.manifest.ports.inputs)) {
    if (!types.has(p.typeRef)) {
      diagnostics.push({
        code: "UCC_UNKNOWN_TYPE",
        severity: "error",
        path: `manifest.ports.inputs.${k}`,
        message: `Unknown semantic type "${p.typeRef}"`,
        refs: [p.typeRef],
      });
    }
  }
  for (const [k, p] of Object.entries(candidate.manifest.ports.outputs)) {
    if (!types.has(p.typeRef)) {
      diagnostics.push({
        code: "UCC_UNKNOWN_TYPE",
        severity: "error",
        path: `manifest.ports.outputs.${k}`,
        message: `Unknown semantic type "${p.typeRef}"`,
        refs: [p.typeRef],
      });
    }
  }

  const byOb = new Map<string, EvidenceRecord>();
  for (const ev of candidate.evidence) byOb.set(ev.obligationId, ev);

  for (const ob of candidate.manifest.obligations) {
    const ev = byOb.get(ob.id);
    if (!ev) {
      diagnostics.push({
        code: "UCC_STALE_EVIDENCE",
        severity: "error",
        path: `evidence.${ob.id}`,
        message: `Manufactured candidate missing required verification evidence for obligation "${ob.id}" (UCC-014).`,
        refs: [ob.id],
      });
      continue;
    }
    if (ev.lockDigest !== candidate.artifactDigest) {
      diagnostics.push({
        code: "UCC_STALE_EVIDENCE",
        severity: "error",
        path: `evidence.${ob.id}`,
        message: `Evidence digest "${ev.lockDigest}" does not match candidate artifactDigest "${candidate.artifactDigest}".`,
      });
      continue;
    }
    if (ev.status !== "passed") {
      diagnostics.push({
        code: "UCC_STALE_EVIDENCE",
        severity: "error",
        path: `evidence.${ob.id}`,
        message: ob.hardSecurity
          ? `Hard security obligation "${ob.id}" failed (${ev.status}) — candidate rejected (UCC-016).`
          : `Obligation "${ob.id}" status is "${ev.status}" — candidate rejected (UCC-014).`,
      });
    }
  }

  for (const ev of candidate.evidence) {
    if (ev.hardSecurity && ev.status !== "passed") {
      diagnostics.push({
        code: "UCC_STALE_EVIDENCE",
        severity: "error",
        path: `evidence.${ev.obligationId}`,
        message: `Hard security evidence "${ev.obligationId}" did not pass (${ev.status}) — candidate rejected.`,
      });
    }
  }

  if (diagnostics.length > 0) {
    return { ok: false, diagnostics };
  }

  const entry = catalog.registerOperation(candidate.manifest);
  return { ok: true, ref: entry.ref, diagnostics: [] };
}

export function isCandidateManifestValid(manifest: UccManifest): boolean {
  return uccManifestSchema.safeParse(manifest).success;
}
