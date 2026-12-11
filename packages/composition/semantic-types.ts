import { createHash } from "node:crypto";
import {
  semanticTypeDescriptorSchema,
  type DataClassification,
  type SemanticTypeDescriptor,
  type UccDiagnosticCode,
} from "./contracts";

const CLASSIFICATION_RANK: Record<DataClassification, number> = {
  public: 0,
  internal: 1,
  confidential: 2,
  pii: 3,
};

function parseSemver(v: string): [number, number, number] {
  const [maj, min, pat] = v.split(".").map(Number);
  return [maj ?? 0, min ?? 0, pat ?? 0];
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function sha256Canonical(value: unknown): string {
  return "sha256:" + createHash("sha256").update(canonicalJson(value)).digest("hex").slice(0, 32);
}

export function semanticTypeRef(t: Pick<SemanticTypeDescriptor, "id" | "version">): string {
  return `${t.id}@${t.version}`;
}

export interface CompatibilityCheckResult {
  compatible: boolean;
  via: "exact" | "additive_minor" | "declared_compatible" | "adapter_available" | "incompatible";
  adapterCapabilityRef?: string;
  errorCode?: UccDiagnosticCode;
  reason: string;
}

/**
 * Checks whether a producer's JSON Schema satisfies all required properties of a consumer's
 * JSON Schema under the supported conservative structural subset (object properties + primitive types).
 */
function conservativeSchemaSatisfies(
  producerSchema: Record<string, unknown>,
  consumerSchema: Record<string, unknown>,
): { ok: boolean; reason?: string } {
  if (consumerSchema.type && producerSchema.type && consumerSchema.type !== producerSchema.type) {
    return {
      ok: false,
      reason: `JSON type mismatch: producer is "${String(producerSchema.type)}" but consumer expects "${String(consumerSchema.type)}"`,
    };
  }
  if (consumerSchema.type === "object" || consumerSchema.properties) {
    const req = Array.isArray(consumerSchema.required) ? (consumerSchema.required as string[]) : [];
    const prodProps = (producerSchema.properties ?? {}) as Record<string, Record<string, unknown>>;
    const consProps = (consumerSchema.properties ?? {}) as Record<string, Record<string, unknown>>;
    for (const field of req) {
      if (!(field in prodProps)) {
        return { ok: false, reason: `Required consumer field "${field}" is missing from producer schema` };
      }
      const pField = prodProps[field];
      const cField = consProps[field];
      if (pField?.type && cField?.type && pField.type !== cField.type) {
        return {
          ok: false,
          reason: `Field "${field}" type mismatch: producer "${String(pField.type)}" vs consumer "${String(cField.type)}"`,
        };
      }
    }
  }
  return { ok: true };
}

export class SemanticTypeRegistry {
  private readonly types = new Map<string, SemanticTypeDescriptor>();

  register(input: SemanticTypeDescriptor): string {
    const parsed = semanticTypeDescriptorSchema.parse(input);
    const ref = semanticTypeRef(parsed);
    this.types.set(ref, parsed);
    return ref;
  }

  get(ref: string): SemanticTypeDescriptor | undefined {
    return this.types.get(ref);
  }

  has(ref: string): boolean {
    return this.types.has(ref);
  }

  list(): SemanticTypeDescriptor[] {
    return [...this.types.values()].sort((a, b) => semanticTypeRef(a).localeCompare(semanticTypeRef(b)));
  }

  digest(ref: string): string | undefined {
    const t = this.types.get(ref);
    return t ? sha256Canonical(t) : undefined;
  }

  /**
   * UCC-006 Semantic Compatibility Check (producer output -> consumer input).
   * Never matches solely on JSON primitive shape when unit, currency, identityNamespace,
   * or data classification differ.
   */
  checkCompatibility(producerRef: string, consumerRef: string): CompatibilityCheckResult {
    const producer = this.types.get(producerRef);
    const consumer = this.types.get(consumerRef);
    if (!producer) {
      return {
        compatible: false,
        via: "incompatible",
        errorCode: "UCC_UNKNOWN_TYPE",
        reason: `Unknown producer semantic type "${producerRef}"`,
      };
    }
    if (!consumer) {
      return {
        compatible: false,
        via: "incompatible",
        errorCode: "UCC_UNKNOWN_TYPE",
        reason: `Unknown consumer semantic type "${consumerRef}"`,
      };
    }

    // 1. Exact ref match
    if (producerRef === consumerRef) {
      return { compatible: true, via: "exact", reason: `Exact semantic type match (${producerRef})` };
    }

    // Check data classification downgrade guard (never implicitly downgrade sensitive data)
    if (CLASSIFICATION_RANK[producer.classification] > CLASSIFICATION_RANK[consumer.classification]) {
      return {
        compatible: false,
        via: "incompatible",
        errorCode: "UCC_CLASSIFICATION_DOWNGRADE",
        reason: `Cannot implicitly downgrade classification from "${producer.classification}" (${producerRef}) to "${consumer.classification}" (${consumerRef}); register an explicit declassification/masking adapter`,
      };
    }

    // Check explicit unit / currency mismatch (UCC-006)
    if (producer.unit !== consumer.unit || producer.currency !== consumer.currency) {
      const adapter = consumer.adapters.find((a) => a.fromTypeRef === producerRef);
      return {
        compatible: false,
        via: adapter ? "adapter_available" : "incompatible",
        ...(adapter ? { adapterCapabilityRef: adapter.capabilityRef } : {}),
        errorCode: "UCC_UNIT_MISMATCH",
        reason: `Unit/currency mismatch between ${producerRef} (${producer.currency ?? ""}/${producer.unit ?? "none"}) and ${consumerRef} (${consumer.currency ?? ""}/${consumer.unit ?? "none"})${adapter ? ` — insert conversion capability ${adapter.capabilityRef}` : ""}`,
      };
    }

    // Check explicit identity namespace mismatch (UCC-006: customer_id != employee_id)
    if (producer.identityNamespace !== consumer.identityNamespace) {
      const adapter = consumer.adapters.find((a) => a.fromTypeRef === producerRef);
      return {
        compatible: false,
        via: adapter ? "adapter_available" : "incompatible",
        ...(adapter ? { adapterCapabilityRef: adapter.capabilityRef } : {}),
        errorCode: "UCC_IDENTITY_MISMATCH",
        reason: `Identity namespace mismatch between ${producerRef} (${producer.identityNamespace ?? "none"}) and ${consumerRef} (${consumer.identityNamespace ?? "none"})`,
      };
    }

    // 2. Explicit directional compatibility declaration
    if (consumer.compatibleFrom.includes(producerRef)) {
      const struct = conservativeSchemaSatisfies(producer.jsonSchema, consumer.jsonSchema);
      if (!struct.ok) {
        return {
          compatible: false,
          via: "incompatible",
          errorCode: "UCC_PORT_MISMATCH",
          reason: `Declared compatibility failed structural check: ${struct.reason}`,
        };
      }
      return {
        compatible: true,
        via: "declared_compatible",
        reason: `Explicitly registered directional compatibility ${producerRef} -> ${consumerRef}`,
      };
    }

    // 3. Safe additive minor-version evolution within the same canonical ID & major version (§5.1)
    if (producer.id === consumer.id) {
      const [pMaj, pMin, pPat] = parseSemver(producer.version);
      const [cMaj, cMin, cPat] = parseSemver(consumer.version);
      const isMinorOrPatchForward = pMaj === cMaj && (pMin > cMin || (pMin === cMin && pPat >= cPat));
      if (isMinorOrPatchForward) {
        const struct = conservativeSchemaSatisfies(producer.jsonSchema, consumer.jsonSchema);
        if (struct.ok) {
          return {
            compatible: true,
            via: "additive_minor",
            reason: `Safe additive evolution verified: ${producerRef} satisfies ${consumerRef}`,
          };
        }
        return {
          compatible: false,
          via: "incompatible",
          errorCode: "UCC_PORT_MISMATCH",
          reason: `Minor version ${producerRef} is not safely additive for ${consumerRef}: ${struct.reason}`,
        };
      }
    }

    // 4. Different semantic types — check if an explicit adapter is registered
    const adapter = consumer.adapters.find((a) => a.fromTypeRef === producerRef);
    return {
      compatible: false,
      via: adapter ? "adapter_available" : "incompatible",
      ...(adapter ? { adapterCapabilityRef: adapter.capabilityRef } : {}),
      errorCode: "UCC_PORT_MISMATCH",
      reason: `Incompatible semantic types: producer "${producerRef}" cannot bind directly to consumer "${consumerRef}"${adapter ? ` — insert registered adapter ${adapter.capabilityRef}` : ""}`,
    };
  }
}
