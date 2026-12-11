import { z } from "zod";
import type { UccCatalog } from "./catalog";
import { semverSchema, uccIdSchema, uccRefSchema, type UccDiagnostic } from "./contracts";
import { sha256Canonical } from "./semantic-types";

/** Open domain identifier (no hardcoded vertical enum — UCC-013). */
export const domainIdSchema = z.string().regex(
  /^[a-z][a-z0-9_-]{1,40}$/,
  "Domain ID must be lowercase alphanumeric/underscore/hyphen",
);

export const entrypointKindSchema = z.enum(["api", "chat", "ui", "event", "schedule", "batch"]);
export type EntrypointKind = z.infer<typeof entrypointKindSchema>;

export const applicationEntrypointSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_-]{1,60}$/),
  kind: entrypointKindSchema,
  capabilityRef: uccRefSchema,
  surfaceRef: uccRefSchema.optional(),
  authPolicyRef: uccRefSchema,
  description: z.string().optional(),
});
export type ApplicationEntrypoint = z.infer<typeof applicationEntrypointSchema>;

export const applicationPackSchema = z.object({
  schemaVersion: z.literal("ucc.application/1"),
  id: uccIdSchema,
  version: semverSchema,
  domain: domainIdSchema,
  title: z.string().min(1),
  description: z.string().min(1),
  owner: z.string().min(1).default("platform"),
  models: z.array(uccRefSchema).default([]),
  capabilities: z.array(uccRefSchema).min(1),
  policies: z.array(uccRefSchema).default([]),
  surfaces: z.array(uccRefSchema).default([]),
  entrypoints: z.array(applicationEntrypointSchema).min(1),
});
export type ApplicationPack = z.infer<typeof applicationPackSchema>;

export interface RegisteredApplicationPack {
  ref: string;
  pack: ApplicationPack;
  lockDigest: string;
  capabilityDigests: Record<string, string>;
  transitiveLeafCapabilities: string[];
  registeredAt: string;
}

export type PackRegistrationResult =
  | { ok: true; entry: RegisteredApplicationPack }
  | { ok: false; diagnostics: UccDiagnostic[] };

export interface PackReuseReport {
  totalApplications: number;
  domains: string[];
  sharedCapabilities: Array<{
    capabilityRef: string;
    usedByApplications: string[];
    usedByDomains: string[];
  }>;
  reusedCount: number;
}

export class ApplicationPackRegistry {
  private readonly packs = new Map<string, RegisteredApplicationPack>();

  register(rawPack: ApplicationPack, catalog: UccCatalog): PackRegistrationResult {
    const parsed = applicationPackSchema.safeParse(rawPack);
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

    const pack = parsed.data;
    const diagnostics: UccDiagnostic[] = [];
    const capabilityDigests: Record<string, string> = {};
    const leafSet = new Set<string>();

    const checkCap = (ref: string, path: string) => {
      const entry = catalog.get(ref);
      if (!entry || entry.status !== "published") {
        diagnostics.push({
          code: "UCC_UNKNOWN_REF",
          severity: "error",
          path,
          message: entry
            ? `Application pack "${pack.id}" references capability "${ref}" which is ${entry.status}`
            : `Application pack "${pack.id}" references unknown capability "${ref}"`,
          refs: [ref],
        });
        return;
      }
      capabilityDigests[ref] = entry.digest;
      leafSet.add(ref);
      if (entry.compiled) {
        for (const step of entry.compiled.expandedSteps) {
          if (step.kind === "call") leafSet.add(step.capabilityRef);
        }
        for (const capRef of Object.keys(entry.compiled.lock.capabilityDigests)) {
          leafSet.add(capRef);
        }
      }
    };

    for (let i = 0; i < pack.capabilities.length; i++) {
      checkCap(pack.capabilities[i]!, `capabilities[${i}]`);
    }

    const seenEntrypoints = new Set<string>();
    for (let i = 0; i < pack.entrypoints.length; i++) {
      const ep = pack.entrypoints[i]!;
      if (seenEntrypoints.has(ep.id)) {
        diagnostics.push({
          code: "UCC_DUPLICATE_NODE",
          severity: "error",
          path: `entrypoints[${i}].id`,
          message: `Duplicate entrypoint ID "${ep.id}" in application pack "${pack.id}"`,
        });
      }
      seenEntrypoints.add(ep.id);
      checkCap(ep.capabilityRef, `entrypoints[${i}].capabilityRef`);
    }

    if (diagnostics.length > 0) {
      return { ok: false, diagnostics };
    }

    const ref = `${pack.id}@${pack.version}`;
    const lockDigest = sha256Canonical({
      pack,
      capabilityDigests,
    });
    const entry: RegisteredApplicationPack = {
      ref,
      pack,
      lockDigest,
      capabilityDigests,
      transitiveLeafCapabilities: [...leafSet].sort(),
      registeredAt: new Date().toISOString(),
    };
    this.packs.set(pack.id, entry);
    return { ok: true, entry };
  }

  get(packId: string): RegisteredApplicationPack | undefined {
    return this.packs.get(packId);
  }

  list(): RegisteredApplicationPack[] {
    return [...this.packs.values()].sort((a, b) => a.pack.id.localeCompare(b.pack.id));
  }

  reuseReport(): PackReuseReport {
    const all = this.list();
    const byCap = new Map<string, { apps: Set<string>; domains: Set<string> }>();
    for (const item of all) {
      for (const capRef of item.transitiveLeafCapabilities) {
        const cur = byCap.get(capRef) ?? { apps: new Set<string>(), domains: new Set<string>() };
        cur.apps.add(item.pack.id);
        cur.domains.add(item.pack.domain);
        byCap.set(capRef, cur);
      }
    }
    const sharedCapabilities = [...byCap.entries()]
      .filter(([, v]) => v.apps.size >= 2)
      .map(([capabilityRef, v]) => ({
        capabilityRef,
        usedByApplications: [...v.apps].sort(),
        usedByDomains: [...v.domains].sort(),
      }))
      .sort((a, b) => b.usedByApplications.length - a.usedByApplications.length || a.capabilityRef.localeCompare(b.capabilityRef));

    return {
      totalApplications: all.length,
      domains: [...new Set(all.map((p) => p.pack.domain))].sort(),
      sharedCapabilities,
      reusedCount: sharedCapabilities.length,
    };
  }
}
