import type { JsonObject } from "@sfield/core";
import type { WorkflowDefinition, WorkflowTransformMapping } from "../../packages/contracts/workflow-definition";
import type { BindingSource, CirNode, CompositionIR, PortSpec } from "../../packages/composition";
import type { UccRuntime } from "./ucc-runtime";

export interface LegacySourceMapping {
  capabilityRef: string;
  outputPort: string;
  requiredInputs: Record<string, { inputKey: string; typeRef: string }>;
}

export const DEFAULT_LEGACY_TOOL_TO_UCC_MAP: Record<string, LegacySourceMapping> = {
  "portfolio.snapshot.read@1.0.0": {
    capabilityRef: "finance.portfolio.read@1.0.0",
    outputPort: "snapshot",
    requiredInputs: {
      portfolio: { inputKey: "portfolio", typeRef: "finance.portfolio_id@1.0.0" },
    },
  },
  "goal.progress.read@1.0.0": {
    capabilityRef: "finance.goal.read@1.0.0",
    outputPort: "goal",
    requiredInputs: {
      goal: { inputKey: "goal", typeRef: "finance.goal_id@1.0.0" },
    },
  },
  "ops.incident.read@1.0.0": {
    capabilityRef: "ops.incident.read@1.0.0",
    outputPort: "incident",
    requiredInputs: {
      incidentId: { inputKey: "incidentId", typeRef: "ops.incident_id@1.0.0" },
    },
  },
};

export interface LoweredWorkflowSuccess {
  ok: true;
  ir: CompositionIR;
  workflowId: string;
  loweredSteps: string[];
}

export interface LoweredWorkflowRejected {
  ok: false;
  workflowId: string;
  fallbackReason: string;
  unsupportedSteps: Array<{ stepId: string; type: string; reason: string }>;
}

export type LowerLegacyWorkflowResult = LoweredWorkflowSuccess | LoweredWorkflowRejected;

function extractJsonPath(root: Record<string, unknown>, path: string): unknown {
  const tokens: Array<string | number> = [];
  const regex = /([^.[\]]+)|\[(-?\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(path.trim())) !== null) {
    if (match[1] !== undefined) tokens.push(match[1]);
    else if (match[2] !== undefined) tokens.push(Number(match[2]));
  }
  let current: unknown = root;
  for (const token of tokens) {
    if (current === null || current === undefined) return undefined;
    if (typeof token === "number") {
      if (!Array.isArray(current)) return undefined;
      const idx = token < 0 ? current.length + token : token;
      current = current[idx];
    } else if (typeof current === "object") {
      current = (current as Record<string, unknown>)[token];
    } else {
      return undefined;
    }
  }
  return current;
}

function evalSafeArithmetic(expr: string): number | undefined {
  const tokens = expr.match(/\d+(?:\.\d+)?|[()+\-*/,]|[a-zA-Z_][a-zA-Z0-9_]*/g);
  if (!tokens) return undefined;
  let pos = 0;

  const parseExpr = (): number => {
    let val = parseTerm();
    while (tokens[pos] === "+" || tokens[pos] === "-") {
      const op = tokens[pos++];
      const rhs = parseTerm();
      val = op === "+" ? val + rhs : val - rhs;
    }
    return val;
  };

  const parseTerm = (): number => {
    let val = parseFactor();
    while (tokens[pos] === "*" || tokens[pos] === "/") {
      const op = tokens[pos++];
      const rhs = parseFactor();
      val = op === "*" ? val * rhs : rhs === 0 ? 0 : val / rhs;
    }
    return val;
  };

  const parseFactor = (): number => {
    if (tokens[pos] === "-") {
      pos++;
      return -parseFactor();
    }
    if (tokens[pos] === "(") {
      pos++;
      const inner = parseExpr();
      if (tokens[pos] === ")") pos++;
      return inner;
    }
    const tok = tokens[pos++];
    if (!tok) return 0;
    if (/^\d/.test(tok)) return Number(tok);
    if (tokens[pos] === "(") {
      pos++;
      const args: number[] = [];
      if (tokens[pos] !== ")") {
        args.push(parseExpr());
        while (tokens[pos] === ",") {
          pos++;
          args.push(parseExpr());
        }
      }
      if (tokens[pos] === ")") pos++;
      switch (tok.toLowerCase()) {
        case "round": return Math.round(args[0] ?? 0);
        case "floor": return Math.floor(args[0] ?? 0);
        case "ceil": return Math.ceil(args[0] ?? 0);
        case "abs": return Math.abs(args[0] ?? 0);
        case "max": return args.length ? Math.max(...args) : 0;
        case "min": return args.length ? Math.min(...args) : 0;
        default: return args[0] ?? 0;
      }
    }
    return 0;
  };

  const out = parseExpr();
  return Number.isFinite(out) ? out : undefined;
}

function evaluateTransformExpression(
  expr: string,
  context: Record<string, unknown>,
  targetType: "string" | "number" | "boolean",
): unknown {
  const trimmed = expr.trim();
  const fnMatch = trimmed.match(/^(upper|lower|coalesce|concat)\((.*)\)$/i);
  if (fnMatch) {
    const fn = fnMatch[1]!.toLowerCase();
    const rawArgs = fnMatch[2]!.split(",").map((s) => s.trim()).filter(Boolean);
    const vals = rawArgs.map((arg) => {
      if ((arg.startsWith('"') && arg.endsWith('"')) || (arg.startsWith("'") && arg.endsWith("'"))) {
        return arg.slice(1, -1);
      }
      if (/^-?\d+(?:\.\d+)?$/.test(arg)) return Number(arg);
      return extractJsonPath(context, arg);
    });
    if (fn === "upper") return String(vals[0] ?? "").toUpperCase();
    if (fn === "lower") return String(vals[0] ?? "").toLowerCase();
    if (fn === "coalesce") return vals.find((v) => v !== undefined && v !== null && v !== "");
    if (fn === "concat") return vals.map((v) => String(v ?? "")).join("");
  }

  const substituted = trimmed.replace(/[a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+|\[-?\d+\])+/g, (pathToken) => {
    const resolved = extractJsonPath(context, pathToken);
    const num = typeof resolved === "number" ? resolved : Number(resolved);
    return Number.isFinite(num) ? String(num) : "0";
  });

  const computed = evalSafeArithmetic(substituted);
  if (targetType === "boolean") return Boolean(computed);
  if (targetType === "string") return computed !== undefined ? String(computed) : "";
  return computed;
}

export function applyEtlTransformMappings(
  context: Record<string, unknown>,
  mappings: WorkflowTransformMapping[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const m of mappings) {
    let val: unknown;
    if (m.expression) {
      val = evaluateTransformExpression(m.expression, context, m.type);
    } else if (m.sourcePath) {
      val = extractJsonPath(context, m.sourcePath);
    }
    if (val === undefined || val === null) {
      val = m.defaultValue ?? (m.type === "number" ? 0 : m.type === "boolean" ? false : "");
    }
    if (m.type === "number") {
      const n = typeof val === "number" ? val : Number(val);
      out[m.targetKey] = Number.isFinite(n) ? n : Number(m.defaultValue ?? 0);
    } else if (m.type === "boolean") {
      out[m.targetKey] = Boolean(val);
    } else {
      out[m.targetKey] = String(val);
    }
  }
  return out;
}

/**
 * Registers the deterministic `shared.etl.transform@1.0.0` operation and semantic
 * types in the UCC runtime so legacy `data_pipeline` workflows compile onto sfield.
 */
export function registerUccEtlTransformCapability(runtime: UccRuntime): void {
  const compatibleRecords = [
    "finance.portfolio_snapshot@1.0.0",
    "finance.goal_progress@1.0.0",
    "ops.incident_record@1.0.0",
  ].filter((ref) => runtime.types.has(ref));

  runtime.types.register({
    id: "shared.etl_alias",
    version: "1.0.0",
    description: "Source record alias name inside an ETL projection context.",
    jsonSchema: { type: "string" },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });

  runtime.types.register({
    id: "shared.etl_usd_record",
    version: "1.0.0",
    description: "Explicitly compatible USD-cents structured source record entering deterministic ETL projection.",
    jsonSchema: { type: "object" },
    currency: "USD",
    unit: "cents",
    classification: "confidential",
    compatibleFrom: compatibleRecords,
    adapters: [],
  });

  runtime.types.register({
    id: "shared.etl_mappings",
    version: "1.0.0",
    description: "Declarative list of ETL field extraction and safe arithmetic transform mappings.",
    jsonSchema: { type: "array" },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });

  runtime.types.register({
    id: "shared.etl_output",
    version: "1.0.0",
    description: "Deterministic flattened KPI record emitted by a compiled ETL composition.",
    jsonSchema: { type: "object" },
    classification: "confidential",
    compatibleFrom: [],
    adapters: [],
  });

  const closedSourceRecordSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      currency: { type: "string" },
      asOf: { type: "string" },
      cashCents: { type: "integer" },
      equityCents: { type: "integer" },
      fixedIncomeCents: { type: "integer" },
      goalId: { type: "string" },
      targetCents: { type: "integer" },
      savedCents: { type: "integer" },
      monthlyContributionCents: { type: "integer" },
      history: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["month", "savedCents"],
          properties: {
            month: { type: "string" },
            savedCents: { type: "integer" },
          },
        },
      },
      id: { type: "string" },
      incidentId: { type: "string" },
      service: { type: "string" },
      severity: { type: "string" },
      status: { type: "string" },
      errorRatePct: { type: "number" },
      p95LatencyMs: { type: "number" },
      releaseVersion: { type: "string" },
    },
  } as const;

  runtime.sf.registerTool({
    id: "shared.etl.transform",
    version: "1.0.0",
    description: "Deterministically applies path extractions and safe arithmetic transforms over extracted source records.",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["alias1", "source1", "mappings"],
      properties: {
        alias1: { type: "string" },
        source1: closedSourceRecordSchema,
        alias2: { type: "string" },
        source2: closedSourceRecordSchema,
        mappings: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["targetKey", "label", "type"],
            properties: {
              targetKey: { type: "string" },
              label: { type: "string" },
              type: { type: "string" },
              sourcePath: { type: "string" },
              expression: { type: "string" },
              defaultValue: { type: "string" },
            },
          },
        },
      },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["record"],
      properties: {
        record: {
          type: "object",
          additionalProperties: false,
          properties: {
            totalPortfolioUsd: { type: "number" },
            cashReserveUsd: { type: "number" },
            cashAllocationPct: { type: "number" },
            homeGoalSavedUsd: { type: "number" },
            homeGoalTargetUsd: { type: "number" },
            homeGoalGapUsd: { type: "number" },
            goalFundedPct: { type: "number" },
            latestGoalMonth: { type: "string" },
            incidentId: { type: "string" },
            service: { type: "string" },
            severity: { type: "string" },
            status: { type: "string" },
            errorRatePct: { type: "number" },
            p95LatencyMs: { type: "number" },
            sloHeadroomMs: { type: "number" },
            releaseVersion: { type: "string" },
          },
        },
      },
    },
    policy: { effect: "read", action: "shared.etl.transform", classification: "confidential" },
    handler: async (input: JsonObject) => {
      const alias1 = String(input.alias1 ?? "source1");
      const source1 = (input.source1 ?? {}) as Record<string, unknown>;
      const alias2 = typeof input.alias2 === "string" && input.alias2 ? input.alias2 : undefined;
      const source2 = (input.source2 ?? undefined) as Record<string, unknown> | undefined;
      const mappings = (Array.isArray(input.mappings) ? input.mappings : []) as WorkflowTransformMapping[];
      const context: Record<string, unknown> = { [alias1]: source1 };
      if (alias2 && source2) context[alias2] = source2;
      const record = applyEtlTransformMappings(context, mappings);
      return { record: record as JsonObject };
    },
  });

  runtime.catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "shared.etl.transform",
    version: "1.0.0",
    kind: "operation",
    title: "Deterministic ETL Transform",
    description: "Pure read-only path extraction and safe arithmetic KPI projection over extracted UCC records.",
    owner: "platform-core",
    visibility: "org",
    semanticTags: ["shared", "etl", "transform", "pure", "migration"],
    effect: "read",
    ports: {
      inputs: {
        alias1: { typeRef: "shared.etl_alias@1.0.0", required: true },
        source1: { typeRef: "shared.etl_usd_record@1.0.0", required: true },
        alias2: { typeRef: "shared.etl_alias@1.0.0", required: false },
        source2: { typeRef: "shared.etl_usd_record@1.0.0", required: false },
        mappings: { typeRef: "shared.etl_mappings@1.0.0", required: true },
      },
      outputs: {
        record: { typeRef: "shared.etl_output@1.0.0", required: true },
      },
    },
    behavior: {
      deterministic: true,
      idempotency: "read_only",
      consistency: "strong",
      errors: [],
    },
    obligations: [],
    implementation: {
      kind: "sfield_tool",
      ref: "shared.etl.transform@1.0.0",
      inputMap: {
        alias1: { from: "input.alias1", pointer: "" },
        source1: { from: "input.source1", pointer: "" },
        alias2: { from: "input.alias2", pointer: "" },
        source2: { from: "input.source2", pointer: "" },
        mappings: { from: "input.mappings", pointer: "" },
      },
      outputMap: {
        record: { from: "result", pointer: "/record" },
      },
    },
  });
}

/**
 * SPEC-UCC §15.1 & §15.2 Migration Rule 5:
 * Deterministically lowers supported legacy `sfield.workflow.v1` ETL data pipelines
 * (`extract_source` + `transform_data`) into a `cir/1` CompositionIR.
 * Rejects unsupported legacy features (including simulated `async_job`, `template_summary`,
 * or interactive steps) with an explicit fallback reason instead of silently faking execution.
 */
export function lowerLegacyWorkflowToCir(
  workflow: WorkflowDefinition,
  sourceMap: Record<string, LegacySourceMapping> = DEFAULT_LEGACY_TOOL_TO_UCC_MAP,
): LowerLegacyWorkflowResult {
  const unsupportedSteps: Array<{ stepId: string; type: string; reason: string }> = [];

  for (const step of workflow.steps) {
    if (step.type === "extract_source") {
      if (!sourceMap[step.toolRef]) {
        unsupportedSteps.push({
          stepId: step.id,
          type: step.type,
          reason: `Legacy toolRef "${step.toolRef}" has no registered UCC capability mapping.`,
        });
      }
      if (step.when) {
        unsupportedSteps.push({
          stepId: step.id,
          type: step.type,
          reason: `Conditional legacy "when" guard on extract_source requires explicit CIR switch lowering.`,
        });
      }
    } else if (step.type === "transform_data") {
      if (step.when) {
        unsupportedSteps.push({
          stepId: step.id,
          type: step.type,
          reason: `Conditional legacy "when" guard on transform_data is not supported in deterministic ETL lowering.`,
        });
      }
    } else if (step.type === "async_job") {
      unsupportedSteps.push({
        stepId: step.id,
        type: step.type,
        reason: `Simulated legacy "async_job" step must not masquerade as a production UCC operation (§15.1); keep on legacy engine until replaced with a real governed capability.`,
      });
    } else if (step.type === "compute" && step.evaluator === "template_summary") {
      unsupportedSteps.push({
        stepId: step.id,
        type: step.type,
        reason: `Legacy "template_summary" compute step must not masquerade as a verified operation (§15.1).`,
      });
    } else {
      unsupportedSteps.push({
        stepId: step.id,
        type: step.type,
        reason: `Legacy step type "${step.type}" is outside the supported deterministic ETL lowering subset; execute via legacy workflow engine.`,
      });
    }
  }

  if (unsupportedSteps.length > 0) {
    return {
      ok: false,
      workflowId: workflow.id,
      fallbackReason: `Legacy workflow "${workflow.id}" contains ${unsupportedSteps.length} unsupported step(s) for deterministic CIR/1 lowering; retain legacy executor until migrated.`,
      unsupportedSteps,
    };
  }

  const extractSteps = workflow.steps.filter((s) => s.type === "extract_source");
  const transformSteps = workflow.steps.filter((s) => s.type === "transform_data");
  if (extractSteps.length === 0 || extractSteps.length > 2 || transformSteps.length !== 1) {
    return {
      ok: false,
      workflowId: workflow.id,
      fallbackReason: `Deterministic ETL lowering expects 1–2 extract_source steps and 1 transform_data step (got ${extractSteps.length} extract, ${transformSteps.length} transform).`,
      unsupportedSteps: [],
    };
  }

  const inputs: Record<string, PortSpec> = {};
  const nodes: CirNode[] = [];
  const extractedRefs: Array<{ nodeId: string; alias: string; outputPort: string }> = [];

  for (const step of extractSteps) {
    const mapping = sourceMap[step.toolRef]!;
    const bindings: Record<string, BindingSource> = {};
    for (const [portName, req] of Object.entries(mapping.requiredInputs)) {
      inputs[req.inputKey] = { typeRef: req.typeRef, required: true };
      bindings[portName] = { from: `input.${req.inputKey}`, pointer: "" };
    }
    nodes.push({
      id: step.id,
      kind: "call",
      capabilityRef: mapping.capabilityRef,
      dependsOn: [],
      onError: { strategy: "fail_fast" },
      bindings,
    });
    extractedRefs.push({
      nodeId: step.id,
      alias: step.outputAlias,
      outputPort: mapping.outputPort,
    });
  }

  const transformStep = transformSteps[0]!;
  const transformBindings: Record<string, BindingSource> = {
    alias1: { literal: extractedRefs[0]!.alias },
    source1: { from: `node.${extractedRefs[0]!.nodeId}.output.${extractedRefs[0]!.outputPort}`, pointer: "" },
    mappings: { literal: transformStep.mappings },
  };
  if (extractedRefs[1]) {
    transformBindings.alias2 = { literal: extractedRefs[1].alias };
    transformBindings.source2 = {
      from: `node.${extractedRefs[1].nodeId}.output.${extractedRefs[1].outputPort}`,
      pointer: "",
    };
  }

  nodes.push({
    id: transformStep.id,
    kind: "call",
    capabilityRef: "shared.etl.transform@1.0.0",
    dependsOn: extractedRefs.map((r) => r.nodeId),
    onError: { strategy: "fail_fast" },
    bindings: transformBindings,
  });

  const safeId = workflow.id.replace(/[^a-z0-9._-]/gi, "_").toLowerCase();
  const ir: CompositionIR = {
    schemaVersion: "cir/1",
    id: `workflow.lowered.${safeId}`,
    version: workflow.version || "1.0.0",
    title: `${workflow.name} (Lowered CIR/1)`,
    description: `Deterministically lowered from legacy sfield.workflow.v1 "${workflow.id}" onto governed UCC/sfield GraphService.`,
    owner: `workflow-migration:${workflow.domain}`,
    declaredEffect: "read",
    inputs,
    nodes,
    outputs: {
      record: {
        typeRef: "shared.etl_output@1.0.0",
        required: true,
        binding: { from: `node.${transformStep.id}.output.record`, pointer: "" },
      },
    },
    obligations: ["ETL-DIFF-001"],
    limits: {
      maxCalls: nodes.length + 1,
      maxParallel: Math.max(1, extractSteps.length),
      timeoutMs: 5_000,
    },
  };

  return {
    ok: true,
    ir,
    workflowId: workflow.id,
    loweredSteps: workflow.steps.map((s) => s.id),
  };
}
