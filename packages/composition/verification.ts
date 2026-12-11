import { z } from "zod";
import type { CompiledComposition, UccDiagnostic } from "./contracts";

export const evidenceStatusSchema = z.enum(["passed", "failed", "skipped", "stale", "missing"]);
export type EvidenceStatus = z.infer<typeof evidenceStatusSchema>;

export const evidenceRecordSchema = z.object({
  obligationId: z.string().min(1),
  status: evidenceStatusSchema,
  hardSecurity: z.boolean().default(false),
  lockDigest: z.string().min(8),
  compilerVersion: z.string().min(1).optional(),
  testIdentity: z.string().min(1),
  verifiedAt: z.string().min(1),
  note: z.string().optional(),
});
export type EvidenceRecord = z.infer<typeof evidenceRecordSchema>;

export interface PublicationGateResult {
  allowed: boolean;
  ref: string;
  lockDigest: string;
  totalRequired: number;
  passedCount: number;
  aggregatePassRatePct: number;
  hardSecurityFailures: string[];
  diagnostics: UccDiagnostic[];
}

/**
 * UCC-008 & UCC-016 Clause-Level Publication Gate.
 * - Refuses publication if any required obligation is missing, skipped, stale, or bound to a mismatched lockDigest.
 * - Refuses publication if ANY hard-security obligation failed, regardless of high aggregate pass rate.
 */
export function evaluatePublicationGate(
  compiled: CompiledComposition,
  evidenceList: EvidenceRecord[],
  hardSecurityObligationIds: readonly string[] = [],
): PublicationGateResult {
  const diagnostics: UccDiagnostic[] = [];
  const hardSecSet = new Set<string>(hardSecurityObligationIds);
  for (const ob of compiled.derivedManifest.obligations) {
    if (ob.hardSecurity) hardSecSet.add(ob.id);
  }

  const requiredIds = [...new Set(compiled.ir.obligations)];
  const byObligation = new Map<string, EvidenceRecord>();
  for (const raw of evidenceList) {
    const ev = evidenceRecordSchema.parse(raw);
    if (ev.hardSecurity) hardSecSet.add(ev.obligationId);
    byObligation.set(ev.obligationId, ev);
  }

  let passedCount = 0;
  const hardSecurityFailures: string[] = [];

  for (const obId of requiredIds) {
    const ev = byObligation.get(obId);
    const isHardSec = hardSecSet.has(obId);
    if (!ev) {
      if (isHardSec) hardSecurityFailures.push(obId);
      diagnostics.push({
        code: "UCC_STALE_EVIDENCE",
        severity: "error",
        path: `obligations.${obId}`,
        message: `Required obligation "${obId}" has no verification evidence (missing).`,
        refs: [obId],
      });
      continue;
    }

    if (ev.lockDigest !== compiled.lock.canonicalDigest) {
      if (isHardSec) hardSecurityFailures.push(obId);
      diagnostics.push({
        code: "UCC_STALE_EVIDENCE",
        severity: "error",
        path: `obligations.${obId}`,
        message: `Evidence for "${obId}" is bound to stale lockDigest "${ev.lockDigest}" (expected "${compiled.lock.canonicalDigest}").`,
        refs: [obId, ev.lockDigest, compiled.lock.canonicalDigest],
      });
      continue;
    }

    if (ev.status === "passed") {
      passedCount++;
      continue;
    }

    if (isHardSec) hardSecurityFailures.push(obId);
    diagnostics.push({
      code: "UCC_STALE_EVIDENCE",
      severity: "error",
      path: `obligations.${obId}`,
      message: isHardSec
        ? `Hard security obligation "${obId}" did not pass (status=${ev.status}); aggregate score cannot mask security failure (UCC-016).`
        : `Required obligation "${obId}" cannot pass with status "${ev.status}" (UCC-008).`,
      refs: [obId],
    });
  }

  // Also check any extra hard-security evidence items submitted even if not listed in ir.obligations
  for (const ev of byObligation.values()) {
    if (ev.hardSecurity && ev.status !== "passed" && !hardSecurityFailures.includes(ev.obligationId)) {
      hardSecurityFailures.push(ev.obligationId);
      diagnostics.push({
        code: "UCC_STALE_EVIDENCE",
        severity: "error",
        path: `obligations.${ev.obligationId}`,
        message: `Hard security obligation "${ev.obligationId}" failed (status=${ev.status}) — blocks publication regardless of aggregate pass rate (UCC-016).`,
        refs: [ev.obligationId],
      });
    }
  }

  const totalRequired = requiredIds.length;
  const aggregatePassRatePct = totalRequired > 0 ? Math.round((passedCount / totalRequired) * 100) : 100;
  const allowed = diagnostics.length === 0 && hardSecurityFailures.length === 0;

  return {
    allowed,
    ref: compiled.ref,
    lockDigest: compiled.lock.canonicalDigest,
    totalRequired,
    passedCount,
    aggregatePassRatePct,
    hardSecurityFailures,
    diagnostics,
  };
}
