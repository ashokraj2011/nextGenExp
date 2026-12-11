import {
  uccManifestSchema,
  type CapabilityEffect,
  type CapabilityKind,
  type CompiledComposition,
  type UccManifest,
} from "./contracts";
import { sha256Canonical } from "./semantic-types";

export function capabilityRef(m: Pick<UccManifest, "id" | "version">): string {
  return `${m.id}@${m.version}`;
}

export interface DiscoveryQuery {
  kind?: CapabilityKind;
  inputTypeRef?: string;
  outputTypeRef?: string;
  tag?: string;
  text?: string;
  maxEffect?: CapabilityEffect;
}

const EFFECT_RANK: Record<CapabilityEffect, number> = {
  read: 0,
  write: 1,
  destructive: 2,
};

export interface CatalogEntry {
  ref: string;
  manifest: UccManifest;
  digest: string;
  status: "published" | "quarantined";
  compiled?: CompiledComposition;
  publishedAt: string;
}

export class UccCatalog {
  private readonly entries = new Map<string, CatalogEntry>();

  registerOperation(manifestInput: UccManifest): CatalogEntry {
    const manifest = uccManifestSchema.parse(manifestInput);
    const ref = capabilityRef(manifest);
    const entry: CatalogEntry = {
      ref,
      manifest,
      digest: sha256Canonical(manifest),
      status: "published",
      publishedAt: new Date().toISOString(),
    };
    this.entries.set(ref, entry);
    return entry;
  }

  publishComposite(compiled: CompiledComposition): CatalogEntry {
    const manifest = uccManifestSchema.parse(compiled.derivedManifest);
    const ref = capabilityRef(manifest);
    const entry: CatalogEntry = {
      ref,
      manifest,
      digest: compiled.lock.canonicalDigest,
      status: "published",
      compiled,
      publishedAt: new Date().toISOString(),
    };
    this.entries.set(ref, entry);
    return entry;
  }

  quarantine(ref: string): boolean {
    const entry = this.entries.get(ref);
    if (!entry) return false;
    entry.status = "quarantined";
    return true;
  }

  get(ref: string): CatalogEntry | undefined {
    return this.entries.get(ref);
  }

  list(): CatalogEntry[] {
    return [...this.entries.values()].sort((a, b) => a.ref.localeCompare(b.ref));
  }

  discover(query: DiscoveryQuery = {}): CatalogEntry[] {
    const qText = query.text?.trim().toLowerCase();
    return this.list().filter((entry) => {
      if (entry.status !== "published") return false;
      const m = entry.manifest;
      if (query.kind && m.kind !== query.kind) return false;
      if (query.maxEffect && EFFECT_RANK[m.effect] > EFFECT_RANK[query.maxEffect]) return false;
      if (query.inputTypeRef && !Object.values(m.ports.inputs).some((p) => p.typeRef === query.inputTypeRef)) {
        return false;
      }
      if (query.outputTypeRef && !Object.values(m.ports.outputs).some((p) => p.typeRef === query.outputTypeRef)) {
        return false;
      }
      if (query.tag && !m.semanticTags.includes(query.tag)) return false;
      if (qText) {
        const hay = `${m.id} ${m.title} ${m.description} ${m.semanticTags.join(" ")}`.toLowerCase();
        if (!hay.includes(qText)) return false;
      }
      return true;
    });
  }
}
