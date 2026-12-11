import { z } from "zod";

export const uccRefSchema = z.string().regex(
  /^[a-z][a-z0-9._-]{1,80}@\d+\.\d+\.\d+$/,
  "Expected canonical ref format <id>@<major>.<minor>.<patch>",
);

export const uccIdSchema = z.string().regex(/^[a-z][a-z0-9._-]{1,80}$/);
export const semverSchema = z.string().regex(/^\d+\.\d+\.\d+$/);

export const dataClassificationSchema = z.enum(["public", "internal", "confidential", "pii"]);
export type DataClassification = z.infer<typeof dataClassificationSchema>;

export const capabilityEffectSchema = z.enum(["read", "write", "destructive"]);
export type CapabilityEffect = z.infer<typeof capabilityEffectSchema>;

export const capabilityKindSchema = z.enum(["operation", "composite", "model", "surface"]);
export type CapabilityKind = z.infer<typeof capabilityKindSchema>;

export const semanticTypeDescriptorSchema = z.object({
  id: uccIdSchema,
  version: semverSchema,
  description: z.string().min(1),
  jsonSchema: z.record(z.string(), z.unknown()),
  unit: z.string().min(1).optional(),
  currency: z.string().min(1).optional(),
  identityNamespace: z.string().min(1).optional(),
  classification: dataClassificationSchema.default("internal"),
  /** Explicit older/source semantic type refs declared directionally compatible as producer -> this consumer. */
  compatibleFrom: z.array(uccRefSchema).default([]),
  /** Explicit registered conversion capability refs mapping another semantic type to this type. */
  adapters: z.array(z.object({
    fromTypeRef: uccRefSchema,
    capabilityRef: uccRefSchema,
    lossy: z.boolean().default(false),
  })).default([]),
});
export type SemanticTypeDescriptor = z.infer<typeof semanticTypeDescriptorSchema>;

export const portSpecSchema = z.object({
  typeRef: uccRefSchema,
  required: z.boolean().default(true),
  description: z.string().optional(),
});
export type PortSpec = z.infer<typeof portSpecSchema>;

export const bindingSourceSchema = z.union([
  z.object({
    from: z.string().min(1),
    pointer: z.string().optional(),
  }).strict(),
  z.object({
    literal: z.unknown(),
  }).strict(),
]);
export type BindingRef = { from: string; pointer?: string };
export type BindingLiteral = { literal?: unknown };
export type BindingSource = BindingRef | BindingLiteral;

export function isRefBinding(b: BindingSource): b is BindingRef {
  return "from" in b && typeof b.from === "string";
}

export const uccObligationSchema = z.object({
  id: z.string().min(1),
  statement: z.string().min(1),
  verification: z.array(z.enum(["contract", "property", "authorization", "integration", "human_review"])).min(1),
  hardSecurity: z.boolean().default(false),
});
export type UccObligation = z.infer<typeof uccObligationSchema>;

export const uccImplementationSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("sfield_tool"),
    ref: uccRefSchema,
    inputMap: z.record(z.string(), bindingSourceSchema).default({}),
    outputMap: z.record(z.string(), bindingSourceSchema).default({}),
  }),
  z.object({
    kind: z.literal("composition"),
    graphRef: uccRefSchema,
    lockDigest: z.string().min(8),
  }),
  z.object({
    kind: z.literal("smass_model"),
    modelId: z.string().min(1),
  }),
  z.object({
    kind: z.literal("sphoton_surface"),
    surfaceId: z.string().min(1),
  }),
]);
export type UccImplementation = z.infer<typeof uccImplementationSchema>;

export const uccManifestSchema = z.object({
  schemaVersion: z.literal("ucc/1"),
  id: uccIdSchema,
  version: semverSchema,
  kind: capabilityKindSchema,
  title: z.string().min(1),
  description: z.string().min(1),
  owner: z.string().min(1),
  visibility: z.enum(["tenant", "org", "public"]).default("tenant"),
  semanticTags: z.array(z.string()).default([]),
  effect: capabilityEffectSchema.default("read"),
  ports: z.object({
    inputs: z.record(z.string(), portSpecSchema).default({}),
    outputs: z.record(z.string(), portSpecSchema).default({}),
  }),
  behavior: z.object({
    deterministic: z.boolean().default(false),
    idempotency: z.enum(["read_only", "idempotent", "non_idempotent", "unknown"]).default("read_only"),
    consistency: z.enum(["strong", "source_defined", "eventual", "unknown"]).default("source_defined"),
    errors: z.array(z.string()).default([]),
  }).default({
    deterministic: false,
    idempotency: "read_only",
    consistency: "source_defined",
    errors: [],
  }),
  implementation: uccImplementationSchema,
  obligations: z.array(uccObligationSchema).default([]),
});
export type UccManifest = z.infer<typeof uccManifestSchema>;

/** Pure declarative predicate AST for CIR/1 switch nodes (generalized from PznRuleGroup). */
export const cirPredicateOpSchema = z.enum([
  "eq", "ne", "gt", "gte", "lt", "lte", "in", "not_in", "contains", "exists",
]);
export type CirPredicateOp = z.infer<typeof cirPredicateOpSchema>;

export const cirPredicateClauseSchema = z.object({
  kind: z.literal("clause"),
  binding: bindingSourceSchema,
  op: cirPredicateOpSchema,
  value: z.unknown().optional(),
});
export type CirPredicateClause = {
  kind: "clause";
  binding: BindingSource;
  op: CirPredicateOp;
  value?: unknown;
};

export type CirPredicateGroup = {
  kind: "group";
  combinator: "AND" | "OR";
  children: Array<CirPredicateClause | CirPredicateGroup>;
};

export const cirPredicateGroupSchema: z.ZodType<CirPredicateGroup, z.ZodTypeDef, unknown> = z.lazy(() =>
  z.object({
    kind: z.literal("group"),
    combinator: z.enum(["AND", "OR"]),
    children: z.array(z.union([cirPredicateClauseSchema, cirPredicateGroupSchema])).min(1),
  }),
) as z.ZodType<CirPredicateGroup, z.ZodTypeDef, unknown>;

export const cirOnErrorSchema = z.discriminatedUnion("strategy", [
  z.object({ strategy: z.literal("fail_fast") }),
  z.object({ strategy: z.literal("fallback_null") }),
  z.object({ strategy: z.literal("fallback_literal"), value: z.unknown() }),
]);
export type CirOnError = z.infer<typeof cirOnErrorSchema>;

export const cirCallNodeSchema = z.object({
  id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/),
  kind: z.literal("call"),
  capabilityRef: uccRefSchema,
  dependsOn: z.array(z.string()).default([]),
  bindings: z.record(z.string(), bindingSourceSchema).default({}),
  onError: cirOnErrorSchema.default({ strategy: "fail_fast" }),
});
export type CirCallNode = z.infer<typeof cirCallNodeSchema>;

export const cirSwitchNodeSchema = z.object({
  id: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/),
  kind: z.literal("switch"),
  dependsOn: z.array(z.string()).default([]),
  cases: z.array(z.object({
    name: z.string().min(1),
    when: cirPredicateGroupSchema,
    output: bindingSourceSchema,
  })).min(1),
  defaultOutput: bindingSourceSchema,
  outputTypeRef: uccRefSchema,
});
export type CirSwitchNode = z.infer<typeof cirSwitchNodeSchema>;

export const cirNodeSchema = z.discriminatedUnion("kind", [
  cirCallNodeSchema,
  cirSwitchNodeSchema,
]);
export type CirNode = z.infer<typeof cirNodeSchema>;

export const compositionIrSchema = z.object({
  schemaVersion: z.literal("cir/1"),
  id: uccIdSchema,
  version: semverSchema,
  title: z.string().min(1).optional(),
  description: z.string().optional(),
  owner: z.string().min(1).default("platform"),
  declaredEffect: capabilityEffectSchema.default("read"),
  inputs: z.record(z.string(), portSpecSchema).default({}),
  nodes: z.array(cirNodeSchema).min(1),
  outputs: z.record(z.string(), z.object({
    typeRef: uccRefSchema,
    required: z.boolean().default(true),
    binding: bindingSourceSchema,
  })),
  obligations: z.array(z.string()).default([]),
  limits: z.object({
    maxCalls: z.number().int().min(1).max(200).default(16),
    maxParallel: z.number().int().min(1).max(32).default(4),
    timeoutMs: z.number().int().min(100).max(300_000).default(10_000),
  }).default({ maxCalls: 16, maxParallel: 4, timeoutMs: 10_000 }),
});
export type CompositionIR = z.infer<typeof compositionIrSchema>;

export type UccDiagnosticCode =
  | "UCC_INVALID_SCHEMA"
  | "UCC_UNKNOWN_REF"
  | "UCC_UNKNOWN_TYPE"
  | "UCC_DUPLICATE_NODE"
  | "UCC_PORT_MISMATCH"
  | "UCC_UNIT_MISMATCH"
  | "UCC_IDENTITY_MISMATCH"
  | "UCC_CLASSIFICATION_DOWNGRADE"
  | "UCC_MISSING_BINDING"
  | "UCC_MISSING_DEPENDENCY"
  | "UCC_CYCLE"
  | "UCC_UNSAFE_EFFECT"
  | "UCC_SILENT_WRITE_FALLBACK"
  | "UCC_NON_INVOCABLE_CAPABILITY"
  | "UCC_LIMIT_EXCEEDED"
  | "UCC_STALE_EVIDENCE"
  | "UCC_NATIVE_SCHEMA_MISMATCH"
  | "UCC_DEPENDENCY_REVOKED"
  | "UCC_CATALOG_TAMPERED"
  | "UCC_TENANT_MISMATCH";

export interface UccDiagnostic {
  code: UccDiagnosticCode;
  severity: "error" | "warning";
  path: string;
  message: string;
  refs?: string[];
  remediation?: string;
}

export interface ExpandedCallStep {
  nodeId: string;
  originalNodeId: string;
  compositePrefix?: string;
  capabilityRef: string;
  sfieldToolRef: string;
  effect: CapabilityEffect;
  dependsOn: string[];
  bindings: Record<string, BindingSource>;
  toolInputMap: Record<string, BindingSource>;
  toolOutputMap: Record<string, BindingSource>;
  onError: CirOnError;
}

export interface ExpandedSwitchStep {
  nodeId: string;
  kind: "switch";
  dependsOn: string[];
  cases: CirSwitchNode["cases"];
  defaultOutput: BindingSource;
  outputTypeRef: string;
}

export type ExpandedStep =
  | ({ kind: "call" } & ExpandedCallStep)
  | ExpandedSwitchStep;

export interface CompilationLock {
  compilerVersion: string;
  canonicalDigest: string;
  capabilityDigests: Record<string, string>;
  typeDigests: Record<string, string>;
  allowedTools: string[];
  effectiveEffect: CapabilityEffect;
  worstCaseCalls: number;
}

export interface CompiledComposition {
  ok: true;
  ref: string;
  ir: CompositionIR;
  expandedSteps: ExpandedStep[];
  executionLevels: string[][];
  derivedManifest: UccManifest;
  lock: CompilationLock;
  diagnostics: UccDiagnostic[];
}

export interface FailedCompilation {
  ok: false;
  diagnostics: UccDiagnostic[];
}

export type CompilationResult = CompiledComposition | FailedCompilation;
