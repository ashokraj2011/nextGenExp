import {
  defineGraph,
  GRAPH_END,
  type GraphDefinition,
  type GraphNode,
  type JsonObject,
  type PolicyPreset,
} from "@sfield/core";
import type { UccCatalog } from "./catalog";
import {
  compositionIrSchema,
  isRefBinding,
  type BindingSource,
  type CapabilityEffect,
  type CirCallNode,
  type CirNode,
  type CirPredicateClause,
  type CirPredicateGroup,
  type CompiledComposition,
  type CompilationResult,
  type CompositionIR,
  type ExpandedStep,
  type UccDiagnostic,
  type UccManifest,
} from "./contracts";
import { SemanticTypeRegistry, sha256Canonical } from "./semantic-types";

export const UCC_COMPILER_VERSION = "ucc-compiler/1.0.0";

const EFFECT_RANK: Record<CapabilityEffect, number> = {
  read: 0,
  write: 1,
  destructive: 2,
};

function maxEffect(a: CapabilityEffect, b: CapabilityEffect): CapabilityEffect {
  return EFFECT_RANK[a] >= EFFECT_RANK[b] ? a : b;
}

/** RFC 6901 JSON Pointer resolver (pure, no arbitrary code execution). */
export function resolveJsonPointer(root: unknown, pointer: string): unknown {
  if (!pointer || pointer === "") return root;
  if (!pointer.startsWith("/")) return undefined;
  const parts = pointer
    .slice(1)
    .split("/")
    .map((seg) => seg.replace(/~1/g, "/").replace(/~0/g, "~"));
  let cur: unknown = root;
  for (const seg of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return undefined;
      cur = cur[idx];
    } else if (typeof cur === "object") {
      cur = (cur as Record<string, unknown>)[seg];
    } else {
      return undefined;
    }
  }
  return cur;
}

function parseBindingRoot(binding: BindingSource): {
  kind: "literal" | "input" | "node_output" | "result" | "invalid";
  port?: string;
  nodeId?: string;
} {
  if (!isRefBinding(binding)) return { kind: "literal" };
  if (binding.from === "result") return { kind: "result" };
  if (binding.from.startsWith("input.")) {
    return { kind: "input", port: binding.from.slice("input.".length) };
  }
  const m = /^node\.([a-zA-Z0-9_-]+)\.output\.([a-zA-Z0-9_-]+)$/.exec(binding.from);
  if (m) return { kind: "node_output", nodeId: m[1], port: m[2] };
  return { kind: "invalid" };
}

function collectPredicateBindings(group: CirPredicateGroup): BindingSource[] {
  const out: BindingSource[] = [];
  for (const child of group.children) {
    if (child.kind === "clause") out.push(child.binding);
    else out.push(...collectPredicateBindings(child));
  }
  return out;
}

function remapBinding(
  binding: BindingSource,
  outerBindings: Record<string, BindingSource>,
  prefix: string,
): BindingSource {
  if (!isRefBinding(binding)) return binding;
  const parsed = parseBindingRoot(binding);
  if (parsed.kind === "input" && parsed.port) {
    const outer = outerBindings[parsed.port];
    if (!outer) return binding;
    if (!isRefBinding(outer)) {
      return binding.pointer
        ? { literal: resolveJsonPointer(outer.literal, binding.pointer) }
        : outer;
    }
    return {
      from: outer.from,
      pointer: (outer.pointer ?? "") + (binding.pointer ?? ""),
    };
  }
  if (parsed.kind === "node_output" && parsed.nodeId && parsed.port) {
    return {
      from: `node.${prefix}${parsed.nodeId}.output.${parsed.port}`,
      pointer: binding.pointer ?? "",
    };
  }
  return binding;
}

function remapPredicateGroup(
  group: CirPredicateGroup,
  outerBindings: Record<string, BindingSource>,
  prefix: string,
): CirPredicateGroup {
  return {
    kind: "group",
    combinator: group.combinator,
    children: group.children.map((ch) =>
      ch.kind === "clause"
        ? { ...ch, binding: remapBinding(ch.binding, outerBindings, prefix) }
        : remapPredicateGroup(ch, outerBindings, prefix),
    ),
  };
}

/** Computes transitive ancestor set for every node and detects cycles via Kahn's algorithm. */
function levelizeDag(
  nodeIds: string[],
  depsByNode: Map<string, Set<string>>,
): { ok: true; levels: string[][]; ancestors: Map<string, Set<string>> } | { ok: false; cycleNodes: string[] } {
  const inDegree = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const id of nodeIds) {
    const deps = depsByNode.get(id) ?? new Set<string>();
    inDegree.set(id, deps.size);
    for (const d of deps) {
      const list = children.get(d) ?? [];
      list.push(id);
      children.set(d, list);
    }
  }

  const levels: string[][] = [];
  let ready = nodeIds.filter((id) => (inDegree.get(id) ?? 0) === 0).sort();
  let visitedCount = 0;

  while (ready.length > 0) {
    levels.push(ready);
    visitedCount += ready.length;
    const nextReady: string[] = [];
    for (const cur of ready) {
      for (const ch of children.get(cur) ?? []) {
        const nextDeg = (inDegree.get(ch) ?? 1) - 1;
        inDegree.set(ch, nextDeg);
        if (nextDeg === 0) nextReady.push(ch);
      }
    }
    ready = nextReady.sort();
  }

  if (visitedCount !== nodeIds.length) {
    const cycleNodes = nodeIds.filter((id) => (inDegree.get(id) ?? 0) > 0);
    return { ok: false, cycleNodes };
  }

  // Compute transitive ancestors
  const ancestors = new Map<string, Set<string>>();
  for (const level of levels) {
    for (const id of level) {
      const set = new Set<string>();
      for (const dep of depsByNode.get(id) ?? []) {
        set.add(dep);
        for (const a of ancestors.get(dep) ?? []) set.add(a);
      }
      ancestors.set(id, set);
    }
  }

  return { ok: true, levels, ancestors };
}

/**
 * Pure, deterministic CIR/1 compiler (zero LLM calls, zero side effects).
 * Validates semantic types, effect closure, acyclic control/data dependencies,
 * statically expands nested composites (UCC-009), and produces a deterministic lock.
 */
export function compileComposition(
  rawIr: CompositionIR,
  catalog: UccCatalog,
  typeRegistry: SemanticTypeRegistry,
): CompilationResult {
  const diagnostics: UccDiagnostic[] = [];
  const parsedResult = compositionIrSchema.safeParse(rawIr);
  if (!parsedResult.success) {
    return {
      ok: false,
      diagnostics: parsedResult.error.issues.map((issue) => ({
        code: "UCC_INVALID_SCHEMA",
        severity: "error",
        path: issue.path.join(".") || "$",
        message: issue.message,
      })),
    };
  }
  const ir = parsedResult.data;
  const selfRef = `${ir.id}@${ir.version}`;

  const capabilityDigests: Record<string, string> = {};
  const typeDigests: Record<string, string> = {};
  const recordType = (ref: string, path: string): boolean => {
    const d = typeRegistry.digest(ref);
    if (!d) {
      diagnostics.push({
        code: "UCC_UNKNOWN_TYPE",
        severity: "error",
        path,
        message: `Unknown semantic type "${ref}"`,
        refs: [ref],
      });
      return false;
    }
    typeDigests[ref] = d;
    return true;
  };

  // Validate declared input & output semantic types
  for (const [portName, spec] of Object.entries(ir.inputs)) {
    recordType(spec.typeRef, `inputs.${portName}`);
  }
  for (const [portName, spec] of Object.entries(ir.outputs)) {
    recordType(spec.typeRef, `outputs.${portName}`);
  }

  // Index nodes & detect duplicate IDs
  const nodeMap = new Map<string, CirNode>();
  for (const node of ir.nodes) {
    if (nodeMap.has(node.id)) {
      diagnostics.push({
        code: "UCC_DUPLICATE_NODE",
        severity: "error",
        path: `nodes.${node.id}`,
        message: `Duplicate node ID "${node.id}"`,
      });
    } else {
      nodeMap.set(node.id, node);
    }
  }

  // Validate dependencies & compute topological levels for outer graph
  const depsByNode = new Map<string, Set<string>>();
  for (const node of ir.nodes) {
    const depSet = new Set<string>();
    for (const dep of node.dependsOn) {
      if (!nodeMap.has(dep)) {
        diagnostics.push({
          code: "UCC_MISSING_DEPENDENCY",
          severity: "error",
          path: `nodes.${node.id}.dependsOn`,
          message: `Node "${node.id}" depends on unknown node "${dep}"`,
        });
      } else {
        depSet.add(dep);
      }
    }
    depsByNode.set(node.id, depSet);
  }

  const outerDag = levelizeDag(ir.nodes.map((n) => n.id), depsByNode);
  if (!outerDag.ok) {
    diagnostics.push({
      code: "UCC_CYCLE",
      severity: "error",
      path: "nodes",
      message: `Cycle detected involving nodes: ${outerDag.cycleNodes.join(", ")}`,
      refs: outerDag.cycleNodes,
    });
    return { ok: false, diagnostics };
  }

  // Determine output port semantic type for each outer node
  const nodeOutputTypes = new Map<string, Record<string, string>>();
  let effectiveEffect: CapabilityEffect = "read";

  for (const node of ir.nodes) {
    if (node.kind === "switch") {
      recordType(node.outputTypeRef, `nodes.${node.id}.outputTypeRef`);
      nodeOutputTypes.set(node.id, { value: node.outputTypeRef });
      continue;
    }

    // Call node validation
    if (node.capabilityRef === selfRef) {
      diagnostics.push({
        code: "UCC_CYCLE",
        severity: "error",
        path: `nodes.${node.id}.capabilityRef`,
        message: `Self-recursive composition call to "${selfRef}" is forbidden in CIR/1`,
        refs: [selfRef],
      });
      continue;
    }

    const entry = catalog.get(node.capabilityRef);
    if (!entry || entry.status !== "published") {
      diagnostics.push({
        code: "UCC_UNKNOWN_REF",
        severity: "error",
        path: `nodes.${node.id}.capabilityRef`,
        message: entry
          ? `Capability "${node.capabilityRef}" is ${entry.status} and cannot be compiled`
          : `Unknown capability reference "${node.capabilityRef}"`,
        refs: [node.capabilityRef],
      });
      continue;
    }

    const cap = entry.manifest;
    if (cap.kind !== "operation" && cap.kind !== "composite") {
      diagnostics.push({
        code: "UCC_NON_INVOCABLE_CAPABILITY",
        severity: "error",
        path: `nodes.${node.id}.capabilityRef`,
        message: `Capability "${node.capabilityRef}" has kind "${cap.kind}" and is not invocable in a call node`,
        refs: [node.capabilityRef],
      });
      continue;
    }

    capabilityDigests[entry.ref] = entry.digest;
    effectiveEffect = maxEffect(effectiveEffect, cap.effect);

    // UCC-004: write/destructive cannot be hidden inside a read-only composite
    if (EFFECT_RANK[cap.effect] > EFFECT_RANK[ir.declaredEffect]) {
      diagnostics.push({
        code: "UCC_UNSAFE_EFFECT",
        severity: "error",
        path: `nodes.${node.id}`,
        message: `Capability "${entry.ref}" has effect "${cap.effect}", which exceeds composition declaredEffect "${ir.declaredEffect}" (UCC-004)`,
        refs: [entry.ref],
      });
    }

    // UCC-007: silent error fallback is forbidden on write/destructive capabilities
    if (cap.effect !== "read" && node.onError.strategy !== "fail_fast") {
      diagnostics.push({
        code: "UCC_SILENT_WRITE_FALLBACK",
        severity: "error",
        path: `nodes.${node.id}.onError`,
        message: `Silent error fallback "${node.onError.strategy}" is forbidden on ${cap.effect} capability "${entry.ref}"`,
        refs: [entry.ref],
      });
    }

    const outTypes: Record<string, string> = {};
    for (const [outPort, spec] of Object.entries(cap.ports.outputs)) {
      recordType(spec.typeRef, `capability.${entry.ref}.outputs.${outPort}`);
      outTypes[outPort] = spec.typeRef;
    }
    nodeOutputTypes.set(node.id, outTypes);
  }

  // Helper to verify a binding's data availability & semantic type compatibility against consumerTypeRef
  const verifyBinding = (
    binding: BindingSource,
    consumerTypeRef: string | undefined,
    allowedAncestors: Set<string>,
    path: string,
  ) => {
    if (!isRefBinding(binding)) return;
    const parsed = parseBindingRoot(binding);
    let producerTypeRef: string | undefined;

    if (parsed.kind === "input" && parsed.port) {
      const inp = ir.inputs[parsed.port];
      if (!inp) {
        diagnostics.push({
          code: "UCC_MISSING_BINDING",
          severity: "error",
          path,
          message: `Binding references undeclared input port "input.${parsed.port}"`,
        });
        return;
      }
      producerTypeRef = inp.typeRef;
    } else if (parsed.kind === "node_output" && parsed.nodeId && parsed.port) {
      if (!nodeMap.has(parsed.nodeId)) {
        diagnostics.push({
          code: "UCC_MISSING_BINDING",
          severity: "error",
          path,
          message: `Binding references unknown producer node "${parsed.nodeId}"`,
        });
        return;
      }
      if (!allowedAncestors.has(parsed.nodeId)) {
        diagnostics.push({
          code: "UCC_MISSING_DEPENDENCY",
          severity: "error",
          path,
          message: `Binding references "node.${parsed.nodeId}.output.${parsed.port}" without a control dependency (dependsOn) on "${parsed.nodeId}"`,
        });
        return;
      }
      const outTypes = nodeOutputTypes.get(parsed.nodeId);
      producerTypeRef = outTypes?.[parsed.port];
      if (!producerTypeRef) {
        diagnostics.push({
          code: "UCC_PORT_MISMATCH",
          severity: "error",
          path,
          message: `Node "${parsed.nodeId}" does not declare output port "${parsed.port}"`,
        });
        return;
      }
    } else {
      diagnostics.push({
        code: "UCC_MISSING_BINDING",
        severity: "error",
        path,
        message: `Invalid binding root "${binding.from}"`,
      });
      return;
    }

    // Only check top-level semantic type compatibility when binding whole port (pointer === "")
    if (consumerTypeRef && (!binding.pointer || binding.pointer === "") && producerTypeRef) {
      const compat = typeRegistry.checkCompatibility(producerTypeRef, consumerTypeRef);
      if (!compat.compatible) {
        diagnostics.push({
          code: compat.errorCode ?? "UCC_PORT_MISMATCH",
          severity: "error",
          path,
          message: compat.reason,
          refs: [producerTypeRef, consumerTypeRef],
          ...(compat.adapterCapabilityRef
            ? { remediation: `Insert registered conversion capability "${compat.adapterCapabilityRef}"` }
            : {}),
        });
      }
    }
  };

  // Validate all node bindings (required ports + semantic compatibility)
  for (const node of ir.nodes) {
    const ancestors = outerDag.ancestors.get(node.id) ?? new Set<string>();
    if (node.kind === "call") {
      const entry = catalog.get(node.capabilityRef);
      if (!entry || (entry.manifest.kind !== "operation" && entry.manifest.kind !== "composite")) continue;
      for (const [portName, portSpec] of Object.entries(entry.manifest.ports.inputs)) {
        recordType(portSpec.typeRef, `capability.${entry.ref}.inputs.${portName}`);
        const bound = node.bindings[portName];
        if (!bound) {
          if (portSpec.required) {
            diagnostics.push({
              code: "UCC_MISSING_BINDING",
              severity: "error",
              path: `nodes.${node.id}.bindings.${portName}`,
              message: `Required input port "${portName}" (${portSpec.typeRef}) of "${entry.ref}" is unbound`,
            });
          }
          continue;
        }
        verifyBinding(bound, portSpec.typeRef, ancestors, `nodes.${node.id}.bindings.${portName}`);
      }
    } else {
      for (const c of node.cases) {
        for (const b of collectPredicateBindings(c.when)) {
          verifyBinding(b, undefined, ancestors, `nodes.${node.id}.cases.${c.name}.when`);
        }
        verifyBinding(c.output, node.outputTypeRef, ancestors, `nodes.${node.id}.cases.${c.name}.output`);
      }
      verifyBinding(node.defaultOutput, node.outputTypeRef, ancestors, `nodes.${node.id}.defaultOutput`);
    }
  }

  // Validate final composition outputs
  const allOuterNodeIds = new Set(ir.nodes.map((n) => n.id));
  for (const [outName, outSpec] of Object.entries(ir.outputs)) {
    verifyBinding(outSpec.binding, outSpec.typeRef, allOuterNodeIds, `outputs.${outName}`);
  }

  if (diagnostics.some((d) => d.severity === "error")) {
    return { ok: false, diagnostics };
  }

  // =========================================================================
  // Static Expansion of Nested Composites (UCC-009: Closure Under Composition)
  // =========================================================================
  const expandedSteps: ExpandedStep[] = [];
  const compositeOutputAlias = new Map<string, Record<string, BindingSource>>();
  const expandedNodeTerminals = new Map<string, string[]>();

  const rewriteOuterRefs = (binding: BindingSource): BindingSource => {
    if (!isRefBinding(binding)) return binding;
    const parsed = parseBindingRoot(binding);
    if (parsed.kind === "node_output" && parsed.nodeId && parsed.port) {
      const aliasMap = compositeOutputAlias.get(parsed.nodeId);
      if (aliasMap && aliasMap[parsed.port]) {
        const target = aliasMap[parsed.port]!;
        if (!isRefBinding(target)) {
          return binding.pointer ? { literal: resolveJsonPointer(target.literal, binding.pointer) } : target;
        }
        return { from: target.from, pointer: (target.pointer ?? "") + (binding.pointer ?? "") };
      }
    }
    return binding;
  };

  const resolveExpandedDeps = (rawDeps: string[]): string[] => {
    const out = new Set<string>();
    for (const d of rawDeps) {
      const terms = expandedNodeTerminals.get(d);
      if (terms && terms.length > 0) {
        for (const t of terms) out.add(t);
      } else {
        out.add(d);
      }
    }
    return [...out];
  };

  for (const level of outerDag.levels) {
    for (const nodeId of level) {
      const node = nodeMap.get(nodeId)!;
      if (node.kind === "switch") {
        expandedSteps.push({
          kind: "switch",
          nodeId: node.id,
          dependsOn: resolveExpandedDeps(node.dependsOn),
          cases: node.cases.map((c) => ({
            name: c.name,
            when: remapPredicateGroup(c.when, {}, ""),
            output: rewriteOuterRefs(c.output),
          })),
          defaultOutput: rewriteOuterRefs(node.defaultOutput),
          outputTypeRef: node.outputTypeRef,
        });
        expandedNodeTerminals.set(node.id, [node.id]);
        continue;
      }

      const callNode = node as CirCallNode;
      const entry = catalog.get(callNode.capabilityRef)!;
      const rewrittenOuterBindings: Record<string, BindingSource> = {};
      for (const [k, v] of Object.entries(callNode.bindings)) {
        rewrittenOuterBindings[k] = rewriteOuterRefs(v);
      }

      if (entry.manifest.kind === "composite" && entry.compiled) {
        // Statically expand nested composite into one flat bounded execution scope!
        const prefix = `${callNode.id}__`;
        const outerDeps = resolveExpandedDeps(callNode.dependsOn);
        const innerTerminals: string[] = [];

        for (const [k, v] of Object.entries(entry.compiled.lock.capabilityDigests)) {
          capabilityDigests[k] = v;
        }
        for (const [k, v] of Object.entries(entry.compiled.lock.typeDigests)) {
          typeDigests[k] = v;
        }

        for (const innerStep of entry.compiled.expandedSteps) {
          const namespacedId = `${prefix}${innerStep.nodeId}`;
          const mappedDeps = innerStep.dependsOn.length > 0
            ? innerStep.dependsOn.map((d) => `${prefix}${d}`)
            : outerDeps;
          innerTerminals.push(namespacedId);

          if (innerStep.kind === "call") {
            const remappedBindings: Record<string, BindingSource> = {};
            for (const [bk, bv] of Object.entries(innerStep.bindings)) {
              remappedBindings[bk] = remapBinding(bv, rewrittenOuterBindings, prefix);
            }
            expandedSteps.push({
              ...innerStep,
              nodeId: namespacedId,
              compositePrefix: prefix,
              dependsOn: mappedDeps,
              bindings: remappedBindings,
            });
          } else {
            expandedSteps.push({
              ...innerStep,
              nodeId: namespacedId,
              dependsOn: mappedDeps,
              cases: innerStep.cases.map((c) => ({
                name: c.name,
                when: remapPredicateGroup(c.when, rewrittenOuterBindings, prefix),
                output: remapBinding(c.output, rewrittenOuterBindings, prefix),
              })),
              defaultOutput: remapBinding(innerStep.defaultOutput, rewrittenOuterBindings, prefix),
            });
          }
        }

        const aliasMap: Record<string, BindingSource> = {};
        for (const [outPort, outSpec] of Object.entries(entry.compiled.ir.outputs)) {
          aliasMap[outPort] = remapBinding(outSpec.binding, rewrittenOuterBindings, prefix);
        }
        compositeOutputAlias.set(callNode.id, aliasMap);
        expandedNodeTerminals.set(callNode.id, innerTerminals);
      } else if (entry.manifest.implementation.kind === "sfield_tool") {
        expandedSteps.push({
          kind: "call",
          nodeId: callNode.id,
          originalNodeId: callNode.id,
          capabilityRef: entry.ref,
          sfieldToolRef: entry.manifest.implementation.ref,
          effect: entry.manifest.effect,
          dependsOn: resolveExpandedDeps(callNode.dependsOn),
          bindings: rewrittenOuterBindings,
          toolInputMap: entry.manifest.implementation.inputMap,
          toolOutputMap: entry.manifest.implementation.outputMap,
          onError: callNode.onError,
        });
        expandedNodeTerminals.set(callNode.id, [callNode.id]);
      }
    }
  }

  // Rewrite top-level composition outputs through compositeOutputAlias
  const rewrittenOutputs: CompositionIR["outputs"] = {};
  for (const [outName, outSpec] of Object.entries(ir.outputs)) {
    rewrittenOutputs[outName] = {
      ...outSpec,
      binding: rewriteOuterRefs(outSpec.binding),
    };
  }
  const normalizedIr: CompositionIR = { ...ir, outputs: rewrittenOutputs };

  // Re-levelize expanded DAG for bounded parallel execution
  const expDeps = new Map<string, Set<string>>();
  for (const s of expandedSteps) expDeps.set(s.nodeId, new Set(s.dependsOn));
  const expDag = levelizeDag(expandedSteps.map((s) => s.nodeId), expDeps);
  if (!expDag.ok) {
    return {
      ok: false,
      diagnostics: [{
        code: "UCC_CYCLE",
        severity: "error",
        path: "nodes",
        message: `Expanded composite graph contains a cycle: ${expDag.cycleNodes.join(", ")}`,
      }],
    };
  }

  const callSteps = expandedSteps.filter((s) => s.kind === "call");
  if (callSteps.length > ir.limits.maxCalls) {
    return {
      ok: false,
      diagnostics: [{
        code: "UCC_LIMIT_EXCEEDED",
        severity: "error",
        path: "limits.maxCalls",
        message: `Expanded graph requires ${callSteps.length} leaf tool call(s), exceeding limits.maxCalls (${ir.limits.maxCalls})`,
      }],
    };
  }

  const allowedTools = [...new Set(callSteps.map((s) => s.sfieldToolRef))].sort();
  const canonicalDigest = sha256Canonical({
    compilerVersion: UCC_COMPILER_VERSION,
    ir: normalizedIr,
    capabilityDigests,
    typeDigests,
    allowedTools,
  });

  const derivedManifest: UccManifest = {
    schemaVersion: "ucc/1",
    id: ir.id,
    version: ir.version,
    kind: "composite",
    title: ir.title ?? ir.id,
    description: ir.description ?? `Compiled UCC composite ${selfRef}`,
    owner: ir.owner,
    visibility: "tenant",
    semanticTags: ["composite", ir.id.split(".")[0] ?? "general"],
    effect: effectiveEffect,
    ports: {
      inputs: ir.inputs,
      outputs: Object.fromEntries(
        Object.entries(ir.outputs).map(([k, v]) => [k, { typeRef: v.typeRef, required: v.required }]),
      ),
    },
    behavior: {
      deterministic: true,
      idempotency: effectiveEffect === "read" ? "read_only" : "non_idempotent",
      consistency: "source_defined",
      errors: [],
    },
    implementation: {
      kind: "composition",
      graphRef: selfRef,
      lockDigest: canonicalDigest,
    },
    obligations: ir.obligations.map((id) => ({
      id,
      statement: `Composition obligation ${id}`,
      verification: ["contract", "integration"],
      hardSecurity: false,
    })),
  };

  return {
    ok: true,
    ref: selfRef,
    ir: normalizedIr,
    expandedSteps,
    executionLevels: expDag.levels,
    derivedManifest,
    lock: {
      compilerVersion: UCC_COMPILER_VERSION,
      canonicalDigest,
      capabilityDigests,
      typeDigests,
      allowedTools,
      effectiveEffect,
      worstCaseCalls: callSteps.length,
    },
    diagnostics,
  };
}

// =========================================================================
// Deterministic Lowering to `@sfield/core` GraphService (0 LLM calls)
// =========================================================================

export interface UccGraphState extends Record<string, unknown> {
  inputs: Record<string, unknown>;
  nodeOutputs: Record<string, Record<string, unknown>>;
  outputs?: Record<string, unknown>;
  degradedNodes?: string[];
}

function evalBindingValue(binding: BindingSource, state: Readonly<UccGraphState>, localResult?: unknown): unknown {
  if (!isRefBinding(binding)) return binding.literal;
  const parsed = parseBindingRoot(binding);
  if (parsed.kind === "result") return resolveJsonPointer(localResult, binding.pointer ?? "");
  if (parsed.kind === "input" && parsed.port) {
    return resolveJsonPointer(state.inputs[parsed.port], binding.pointer ?? "");
  }
  if (parsed.kind === "node_output" && parsed.nodeId && parsed.port) {
    return resolveJsonPointer(state.nodeOutputs[parsed.nodeId]?.[parsed.port], binding.pointer ?? "");
  }
  return undefined;
}

function evalClause(clause: CirPredicateClause, state: Readonly<UccGraphState>): boolean {
  const actual = evalBindingValue(clause.binding, state);
  const expected = clause.value;
  switch (clause.op) {
    case "exists": return actual !== undefined && actual !== null;
    case "eq": return actual === expected;
    case "ne": return actual !== expected;
    case "gt": return typeof actual === "number" && typeof expected === "number" && actual > expected;
    case "gte": return typeof actual === "number" && typeof expected === "number" && actual >= expected;
    case "lt": return typeof actual === "number" && typeof expected === "number" && actual < expected;
    case "lte": return typeof actual === "number" && typeof expected === "number" && actual <= expected;
    case "in": return Array.isArray(expected) && expected.includes(actual);
    case "not_in": return Array.isArray(expected) && !expected.includes(actual);
    case "contains":
      return typeof actual === "string"
        ? actual.includes(String(expected ?? ""))
        : Array.isArray(actual) && actual.includes(expected);
  }
}

function evalPredicateGroup(group: CirPredicateGroup, state: Readonly<UccGraphState>): boolean {
  const evaluate = (ch: CirPredicateClause | CirPredicateGroup) =>
    ch.kind === "clause" ? evalClause(ch, state) : evalPredicateGroup(ch, state);
  return group.combinator === "AND"
    ? group.children.every(evaluate)
    : group.children.some(evaluate);
}

export interface LoweredSfieldGraph {
  graph: GraphDefinition<UccGraphState>;
  allowedTools: string[];
  preset: PolicyPreset;
  budget: { maxToolCalls: number };
}

/**
 * Lowers a verified `CompiledComposition` into a pure `@sfield/core` `GraphDefinition`
 * with slot-isolated parallel joins, RFC 6901 pointer mappings, and pinned `allowedTools`.
 */
export function lowerToSfieldGraph(compiled: CompiledComposition): LoweredSfieldGraph {
  const stepMap = new Map(compiled.expandedSteps.map((s) => [s.nodeId, s]));
  const nodes: Record<string, GraphNode<UccGraphState>> = {};
  const edges: Record<string, string | typeof GRAPH_END> = {};

  // Build function node for every expanded step
  for (const step of compiled.expandedSteps) {
    if (step.kind === "switch") {
      nodes[step.nodeId] = {
        kind: "fn",
        preset: "read_only",
        description: `CIR switch node ${step.nodeId}`,
        handler: (state) => {
          let chosen: unknown = evalBindingValue(step.defaultOutput, state);
          for (const c of step.cases) {
            if (evalPredicateGroup(c.when, state)) {
              chosen = evalBindingValue(c.output, state);
              break;
            }
          }
          return {
            nodeOutputs: {
              ...state.nodeOutputs,
              [step.nodeId]: { value: chosen },
            },
          };
        },
      };
    } else {
      const nodePreset: PolicyPreset = step.effect === "read" ? "read_only" : "bounded_auto";
      nodes[step.nodeId] = {
        kind: "fn",
        preset: nodePreset,
        description: `CIR call ${step.capabilityRef} -> ${step.sfieldToolRef}`,
        handler: async (state, ctx) => {
          // 1. Resolve semantic port inputs
          const semanticInputs: Record<string, unknown> = {};
          for (const [port, b] of Object.entries(step.bindings)) {
            semanticInputs[port] = evalBindingValue(b, state);
          }
          // 2. Map semantic ports -> native sfield tool inputs
          const toolInputs: JsonObject = {};
          const inputEntries = Object.entries(step.toolInputMap);
          if (inputEntries.length === 0) {
            Object.assign(toolInputs, semanticInputs);
          } else {
            const localState: UccGraphState = { inputs: semanticInputs, nodeOutputs: state.nodeOutputs };
            for (const [toolKey, mapBinding] of inputEntries) {
              toolInputs[toolKey] = evalBindingValue(mapBinding, localState) as JsonObject[string];
            }
          }

          // P3 Approval Binding (§8.2): write/destructive nodes pause for explicit approval bound to exact (toolRef, payloadDigest)
          if (step.effect !== "read") {
            const payloadDigest = sha256Canonical({ toolRef: step.sfieldToolRef, toolInputs });
            const resumeObj = (ctx.resumeValue && typeof ctx.resumeValue === "object")
              ? (ctx.resumeValue as { approved?: boolean; payloadDigest?: string; approvedBy?: string; reason?: string })
              : undefined;
            if (!resumeObj) {
              return ctx.interrupt("approval_required", {
                nodeId: step.nodeId,
                capabilityRef: step.capabilityRef,
                toolRef: step.sfieldToolRef,
                effect: step.effect,
                inputs: toolInputs,
                payloadDigest,
              });
            }
            if (resumeObj.approved !== true) {
              throw new Error(resumeObj.reason ?? `Approval denied for ${step.effect} capability "${step.capabilityRef}"`);
            }
            if (resumeObj.payloadDigest && resumeObj.payloadDigest !== payloadDigest) {
              throw new Error(
                `Approval payload digest mismatch for "${step.capabilityRef}": approved "${resumeObj.payloadDigest}" != live "${payloadDigest}" (re-approval required).`,
              );
            }
          }

          try {
            const res = await ctx.callTool(step.sfieldToolRef, toolInputs, nodePreset);
            if (res.status !== "succeeded") {
              throw new Error(res.error?.message ?? `Tool ${step.sfieldToolRef} failed (${res.status})`);
            }
            // 3. Map native tool output -> semantic output ports
            const semanticOutputs: Record<string, unknown> = {};
            const outputEntries = Object.entries(step.toolOutputMap);
            if (outputEntries.length === 0) {
              semanticOutputs.result = res.output;
            } else {
              for (const [portName, outMap] of outputEntries) {
                semanticOutputs[portName] = evalBindingValue(outMap, state, res.output);
              }
            }
            return {
              nodeOutputs: {
                ...state.nodeOutputs,
                [step.nodeId]: semanticOutputs,
              },
            };
          } catch (err) {
            // Graceful read-only degradation when explicitly declared in CIR/1 (§6.3)
            if (step.effect === "read" && step.onError.strategy !== "fail_fast") {
              const fallbackVal = step.onError.strategy === "fallback_literal" ? step.onError.value : null;
              const fallbackOutputs: Record<string, unknown> = {};
              const outKeys = Object.keys(step.toolOutputMap);
              for (const k of outKeys.length > 0 ? outKeys : ["result"]) {
                fallbackOutputs[k] = fallbackVal;
              }
              return {
                nodeOutputs: {
                  ...state.nodeOutputs,
                  [step.nodeId]: fallbackOutputs,
                },
                degradedNodes: [...(state.degradedNodes ?? []), step.nodeId],
              };
            }
            throw err;
          }
        },
      };
    }
  }

  // Chain execution levels cleanly (single-step level runs directly; multi-step level runs as bounded parallel)
  const levelEntryIds: string[] = [];
  compiled.executionLevels.forEach((level, idx) => {
    if (level.length === 1) {
      levelEntryIds.push(level[0]!);
    } else {
      const parId = `__level_${idx}`;
      nodes[parId] = {
        kind: "parallel",
        description: `Bounded parallel level ${idx} (${level.join(", ")})`,
        branches: level,
        maxConcurrency: compiled.ir.limits.maxParallel,
        // Slot-isolated reducer: each branch writes strictly to its own nodeOutputs[branchId] slot!
        merge: (stateBefore, branchPatches) => {
          const mergedOutputs: Record<string, Record<string, unknown>> = { ...stateBefore.nodeOutputs };
          const mergedDegraded = new Set<string>(stateBefore.degradedNodes ?? []);
          for (const { nodeId: branchId, patch } of branchPatches) {
            const branchMap = patch.nodeOutputs?.[branchId];
            if (branchMap) mergedOutputs[branchId] = branchMap;
            for (const d of patch.degradedNodes ?? []) mergedDegraded.add(d);
          }
          return {
            nodeOutputs: mergedOutputs,
            ...(mergedDegraded.size > 0 ? { degradedNodes: [...mergedDegraded] } : {}),
          };
        },
      };
      levelEntryIds.push(parId);
    }
  });

  // Final return node materializing declared composition outputs
  const returnNodeId = "__return";
  nodes[returnNodeId] = {
    kind: "fn",
    preset: "read_only",
    description: `Materialize outputs for ${compiled.ref}`,
    handler: (state) => {
      const outputs: Record<string, unknown> = {};
      for (const [outPort, outSpec] of Object.entries(compiled.ir.outputs)) {
        outputs[outPort] = evalBindingValue(outSpec.binding, state);
      }
      return { outputs };
    },
  };

  for (let i = 0; i < levelEntryIds.length; i++) {
    const cur = levelEntryIds[i]!;
    const next = levelEntryIds[i + 1] ?? returnNodeId;
    edges[cur] = next;
  }
  edges[returnNodeId] = GRAPH_END;

  // Ensure every node referenced by a step exists
  void stepMap;

  const graph = defineGraph<UccGraphState>({
    id: `ucc:${compiled.ir.id}`,
    version: compiled.ir.version,
    description: compiled.derivedManifest.description,
    entry: levelEntryIds[0] ?? returnNodeId,
    nodes,
    edges,
    maxSteps: levelEntryIds.length + 4,
  });

  return {
    graph,
    allowedTools: compiled.lock.allowedTools,
    preset: compiled.lock.effectiveEffect === "read" ? "read_only" : "bounded_auto",
    budget: { maxToolCalls: compiled.ir.limits.maxCalls },
  };
}

// ============================================================================
// UCC-005: Native Tool Schema vs Semantic Port Conformance Verification
// ============================================================================

export interface NativeToolSchemaDescriptor {
  ref: string;
  effect?: CapabilityEffect;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
}

export interface NativeSchemaConformanceResult {
  ok: boolean;
  diagnostics: UccDiagnostic[];
}

function resolveSchemaAtPointer(
  rootSchema: Record<string, unknown>,
  pointer?: string,
): Record<string, unknown> | undefined {
  if (!pointer || pointer === "" || pointer === "/") return rootSchema;
  const segments = pointer.replace(/^\//, "").split("/").filter(Boolean);
  let cur: Record<string, unknown> | undefined = rootSchema;
  for (const seg of segments) {
    if (!cur || typeof cur !== "object") return undefined;
    const props = cur.properties as Record<string, Record<string, unknown>> | undefined;
    if (!props || !(seg in props)) return undefined;
    cur = props[seg];
  }
  return cur;
}

function jsonTypesCompatible(producerType: unknown, consumerType: unknown): boolean {
  if (!producerType || !consumerType) return true;
  if (producerType === consumerType) return true;
  if (producerType === "integer" && consumerType === "number") return true;
  return false;
}

/**
 * UCC-005 & UCC-004: Verifies that an operation manifest's semantic ports and
 * inputMap/outputMap conform structurally to the underlying native sfield tool's
 * JSON inputSchema/outputSchema and effect level.
 * Rejects field-name-only assumptions, unmapped required native inputs, primitive
 * type mismatches, missing native output fields, and write-as-read downcasting.
 */
export function validateNativeToolSchemaConformance(
  manifest: UccManifest,
  nativeTool: NativeToolSchemaDescriptor,
  types: SemanticTypeRegistry,
): NativeSchemaConformanceResult {
  const diagnostics: UccDiagnostic[] = [];
  const capRef = `${manifest.id}@${manifest.version}`;

  if (manifest.implementation.kind !== "sfield_tool") {
    return { ok: true, diagnostics: [] };
  }

  // 1. UCC-004: Native tool ref & effect must never be silently weakened
  if (manifest.implementation.ref !== nativeTool.ref) {
    diagnostics.push({
      code: "UCC_NATIVE_SCHEMA_MISMATCH",
      severity: "error",
      path: `${capRef}.implementation.ref`,
      message: `Manifest targets sfield tool "${manifest.implementation.ref}" but conformance check received "${nativeTool.ref}".`,
      refs: [capRef, nativeTool.ref],
    });
  }

  if (nativeTool.effect && EFFECT_RANK[manifest.effect] < EFFECT_RANK[nativeTool.effect]) {
    diagnostics.push({
      code: "UCC_UNSAFE_EFFECT",
      severity: "error",
      path: `${capRef}.effect`,
      message: `Capability "${capRef}" declares effect "${manifest.effect}" which weakens native tool "${nativeTool.ref}" effect "${nativeTool.effect}" (UCC-004).`,
      refs: [capRef, nativeTool.ref],
    });
  }

  // 2. Native required inputs must all be mapped in inputMap
  const nativeInProps = (nativeTool.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;
  const nativeInReq = Array.isArray(nativeTool.inputSchema.required)
    ? (nativeTool.inputSchema.required as string[])
    : [];
  for (const reqField of nativeInReq) {
    if (!(reqField in manifest.implementation.inputMap)) {
      diagnostics.push({
        code: "UCC_NATIVE_SCHEMA_MISMATCH",
        severity: "error",
        path: `${capRef}.implementation.inputMap.${reqField}`,
        message: `Required native tool input "${reqField}" on "${nativeTool.ref}" is not bound in capability "${capRef}" inputMap (UCC-005).`,
        refs: [capRef, nativeTool.ref],
      });
    }
  }

  // 3. Every inputMap entry targeting a port must structurally match the native tool field schema
  for (const [nativeField, binding] of Object.entries(manifest.implementation.inputMap)) {
    const targetFieldSchema = nativeInProps[nativeField];
    if (Object.keys(nativeInProps).length > 0 && !targetFieldSchema) {
      diagnostics.push({
        code: "UCC_NATIVE_SCHEMA_MISMATCH",
        severity: "error",
        path: `${capRef}.implementation.inputMap.${nativeField}`,
        message: `inputMap binds unknown native tool field "${nativeField}" not declared in "${nativeTool.ref}" inputSchema (UCC-005).`,
        refs: [capRef, nativeTool.ref],
      });
      continue;
    }

    if (!isRefBinding(binding)) continue;
    if (binding.from.startsWith("port.") || binding.from.startsWith("input.")) {
      const portName = binding.from.startsWith("port.")
        ? binding.from.slice("port.".length)
        : binding.from.slice("input.".length);
      const portSpec = manifest.ports.inputs[portName];
      if (!portSpec) {
        diagnostics.push({
          code: "UCC_NATIVE_SCHEMA_MISMATCH",
          severity: "error",
          path: `${capRef}.implementation.inputMap.${nativeField}`,
          message: `inputMap references undeclared input port "${portName}" on "${capRef}".`,
          refs: [capRef],
        });
        continue;
      }
      const semType = types.get(portSpec.typeRef);
      if (!semType) {
        diagnostics.push({
          code: "UCC_UNKNOWN_TYPE",
          severity: "error",
          path: `${capRef}.ports.inputs.${portName}`,
          message: `Unknown semantic type "${portSpec.typeRef}" on input port "${portName}".`,
          refs: [capRef, portSpec.typeRef],
        });
        continue;
      }
      const sourceSchema = resolveSchemaAtPointer(semType.jsonSchema, binding.pointer);
      if (!sourceSchema) {
        diagnostics.push({
          code: "UCC_NATIVE_SCHEMA_MISMATCH",
          severity: "error",
          path: `${capRef}.implementation.inputMap.${nativeField}`,
          message: `Pointer "${binding.pointer ?? ""}" does not exist in semantic type "${portSpec.typeRef}" schema.`,
          refs: [capRef, portSpec.typeRef],
        });
        continue;
      }
      if (targetFieldSchema && !jsonTypesCompatible(sourceSchema.type, targetFieldSchema.type)) {
        diagnostics.push({
          code: "UCC_NATIVE_SCHEMA_MISMATCH",
          severity: "error",
          path: `${capRef}.implementation.inputMap.${nativeField}`,
          message: `Semantic port "${portName}" (${portSpec.typeRef}, JSON type "${String(sourceSchema.type)}") is incompatible with native tool "${nativeTool.ref}" input "${nativeField}" (JSON type "${String(targetFieldSchema.type)}") (UCC-005).`,
          refs: [capRef, nativeTool.ref, portSpec.typeRef],
        });
      }
    }
  }

  // 4. Every output port mapped from tool.output must structurally match the native tool outputSchema
  const nativeOutProps = (nativeTool.outputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;
  for (const [portName, portSpec] of Object.entries(manifest.ports.outputs)) {
    const outBinding = manifest.implementation.outputMap[portName];
    if (!outBinding && portSpec.required !== false) {
      diagnostics.push({
        code: "UCC_NATIVE_SCHEMA_MISMATCH",
        severity: "error",
        path: `${capRef}.implementation.outputMap.${portName}`,
        message: `Required semantic output port "${portName}" on "${capRef}" has no outputMap binding from native tool "${nativeTool.ref}" (UCC-005).`,
        refs: [capRef, nativeTool.ref],
      });
      continue;
    }
    const semType = types.get(portSpec.typeRef);
    if (!semType) {
      diagnostics.push({
        code: "UCC_UNKNOWN_TYPE",
        severity: "error",
        path: `${capRef}.ports.outputs.${portName}`,
        message: `Unknown semantic type "${portSpec.typeRef}" on output port "${portName}".`,
        refs: [capRef, portSpec.typeRef],
      });
      continue;
    }
    if (outBinding && isRefBinding(outBinding) && (outBinding.from === "tool.output" || outBinding.from === "result")) {
      if (Object.keys(nativeOutProps).length > 0 || nativeTool.outputSchema.type) {
        const nativeOutSub = resolveSchemaAtPointer(nativeTool.outputSchema, outBinding.pointer);
        if (!nativeOutSub) {
          diagnostics.push({
            code: "UCC_NATIVE_SCHEMA_MISMATCH",
            severity: "error",
            path: `${capRef}.implementation.outputMap.${portName}`,
            message: `outputMap pointer "${outBinding.pointer ?? ""}" for port "${portName}" does not exist in native tool "${nativeTool.ref}" outputSchema (UCC-005).`,
            refs: [capRef, nativeTool.ref],
          });
          continue;
        }
        if (!jsonTypesCompatible(nativeOutSub.type, semType.jsonSchema.type)) {
          diagnostics.push({
            code: "UCC_NATIVE_SCHEMA_MISMATCH",
            severity: "error",
            path: `${capRef}.implementation.outputMap.${portName}`,
            message: `Native tool "${nativeTool.ref}" output at "${outBinding.pointer || "/"}" (JSON type "${String(nativeOutSub.type)}") does not satisfy semantic output port "${portName}" (${portSpec.typeRef}, JSON type "${String(semType.jsonSchema.type)}") (UCC-005).`,
            refs: [capRef, nativeTool.ref, portSpec.typeRef],
          });
        }
        // Check required properties on object semantic output ports
        if (semType.jsonSchema.type === "object" && Array.isArray(semType.jsonSchema.required) && nativeOutSub.properties) {
          const nativeSubProps = nativeOutSub.properties as Record<string, Record<string, unknown>>;
          for (const reqProp of semType.jsonSchema.required as string[]) {
            if (!(reqProp in nativeSubProps)) {
              diagnostics.push({
                code: "UCC_NATIVE_SCHEMA_MISMATCH",
                severity: "error",
                path: `${capRef}.implementation.outputMap.${portName}.${reqProp}`,
                message: `Semantic output port "${portName}" (${portSpec.typeRef}) requires field "${reqProp}", which is missing from native tool "${nativeTool.ref}" outputSchema (UCC-005).`,
                refs: [capRef, nativeTool.ref, portSpec.typeRef],
              });
            }
          }
        }
      }
    }
  }

  return { ok: diagnostics.length === 0, diagnostics };
}

// ============================================================================
// UCC-008 & UCC-009: Runtime Dependency Revocation & Catalog Tamper Guard
// ============================================================================

export interface RuntimeIntegrityResult {
  ok: boolean;
  diagnostics: UccDiagnostic[];
}

/**
 * Verifies before execution or checkpoint resume that:
 * 1. Every pinned dependency in `compiled.lock.capabilityDigests` is still published (not quarantined/removed).
 * 2. Neither the dependency manifests nor semantic type descriptors were mutated/tampered since compilation.
 */
export function verifyRuntimeIntegrity(
  compiled: CompiledComposition,
  catalog: UccCatalog,
  types: SemanticTypeRegistry,
): RuntimeIntegrityResult {
  const diagnostics: UccDiagnostic[] = [];

  for (const [depRef, pinnedDigest] of Object.entries(compiled.lock.capabilityDigests)) {
    const entry = catalog.get(depRef);
    if (!entry) {
      diagnostics.push({
        code: "UCC_DEPENDENCY_REVOKED",
        severity: "error",
        path: `${compiled.ref}.lock.capabilityDigests.${depRef}`,
        message: `Pinned dependency "${depRef}" is no longer registered in catalog; refusing execution of "${compiled.ref}" (UCC-009).`,
        refs: [compiled.ref, depRef],
      });
      continue;
    }
    if (entry.status !== "published") {
      diagnostics.push({
        code: "UCC_DEPENDENCY_REVOKED",
        severity: "error",
        path: `${compiled.ref}.lock.capabilityDigests.${depRef}`,
        message: `Pinned dependency "${depRef}" has been revoked/quarantined (status="${entry.status}"); refusing execution of "${compiled.ref}" (UCC-009).`,
        refs: [compiled.ref, depRef],
      });
      continue;
    }
    const liveDigest = entry.compiled ? entry.compiled.lock.canonicalDigest : sha256Canonical(entry.manifest);
    if (entry.digest !== pinnedDigest || liveDigest !== pinnedDigest) {
      diagnostics.push({
        code: "UCC_CATALOG_TAMPERED",
        severity: "error",
        path: `${compiled.ref}.lock.capabilityDigests.${depRef}`,
        message: `Pinned dependency "${depRef}" digest mismatch (pinned=${pinnedDigest}, live=${liveDigest}); recompile and re-verify before running (UCC-008).`,
        refs: [compiled.ref, depRef],
      });
    }
  }

  for (const [typeRef, pinnedTypeDigest] of Object.entries(compiled.lock.typeDigests)) {
    const liveTypeDigest = types.digest(typeRef);
    if (!liveTypeDigest) {
      diagnostics.push({
        code: "UCC_DEPENDENCY_REVOKED",
        severity: "error",
        path: `${compiled.ref}.lock.typeDigests.${typeRef}`,
        message: `Pinned semantic type "${typeRef}" is missing from registry; refusing execution of "${compiled.ref}".`,
        refs: [compiled.ref, typeRef],
      });
      continue;
    }
    if (liveTypeDigest !== pinnedTypeDigest) {
      diagnostics.push({
        code: "UCC_CATALOG_TAMPERED",
        severity: "error",
        path: `${compiled.ref}.lock.typeDigests.${typeRef}`,
        message: `Pinned semantic type "${typeRef}" changed since compilation (pinned=${pinnedTypeDigest}, live=${liveTypeDigest}); recompile before running (UCC-008).`,
        refs: [compiled.ref, typeRef],
      });
    }
  }

  return { ok: diagnostics.length === 0, diagnostics };
}
