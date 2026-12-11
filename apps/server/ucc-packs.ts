import type { JsonObject } from "@sfield/core";
import type { ApplicationPack, CompositionIR } from "../../packages/composition";
import type { UccRuntime } from "./ucc-runtime";

/**
 * Registers the 5 shared cross-domain LEGO capabilities + 3 POC Application Packs
 * (Wealth Goal Readiness, IT Incident Response, and Procurement Vendor Onboarding)
 * on one unified `UccRuntime` — proving §16 (Software LEGO) & UCC-013.
 */
export function registerBuiltInUccPacks(ucc: UccRuntime): void {
  const { sf, types, catalog, packs } = ucc;

  // =========================================================================
  // 1. Shared Domain-Neutral Semantic Types
  // =========================================================================
  types.register({
    id: "shared.text_label",
    version: "1.0.0",
    description: "Short domain-neutral label or identifier string",
    jsonSchema: { type: "string" },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  types.register({
    id: "shared.risk_score",
    version: "1.0.0",
    description: "Normalized integer score (0-100) for policy threshold evaluation",
    jsonSchema: { type: "integer" },
    unit: "score_0_100",
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  types.register({
    id: "shared.minutes",
    version: "1.0.0",
    description: "Elapsed or target duration in minutes",
    jsonSchema: { type: "integer" },
    unit: "minutes",
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  types.register({
    id: "shared.policy_decision",
    version: "1.0.0",
    description: "Deterministic threshold policy evaluation verdict",
    jsonSchema: {
      type: "object",
      required: ["decision", "score", "threshold", "reason"],
      properties: {
        decision: { type: "string" },
        score: { type: "integer" },
        threshold: { type: "integer" },
        reason: { type: "string" },
      },
    },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  types.register({
    id: "shared.sla_verdict",
    version: "1.0.0",
    description: "Deterministic SLA headroom and urgency evaluation",
    jsonSchema: {
      type: "object",
      required: ["withinSla", "remainingMinutes", "urgency"],
      properties: {
        withinSla: { type: "boolean" },
        remainingMinutes: { type: "integer" },
        urgency: { type: "string" },
      },
    },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  types.register({
    id: "shared.audit_receipt",
    version: "1.0.0",
    description: "Tamper-evident audit record receipt",
    jsonSchema: {
      type: "object",
      required: ["auditId", "domain", "subjectId", "action", "recordedAt"],
      properties: {
        auditId: { type: "string" },
        domain: { type: "string" },
        subjectId: { type: "string" },
        action: { type: "string" },
        summary: { type: "string" },
        recordedAt: { type: "string" },
      },
    },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  types.register({
    id: "shared.notification_receipt",
    version: "1.0.0",
    description: "Stakeholder notification dispatch receipt (sandbox-labeled)",
    jsonSchema: {
      type: "object",
      required: ["notificationId", "channel", "recipient", "dispatchedAt"],
      properties: {
        notificationId: { type: "string" },
        channel: { type: "string" },
        recipient: { type: "string" },
        subject: { type: "string" },
        sandboxSimulated: { type: "boolean" },
        dispatchedAt: { type: "string" },
      },
    },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  types.register({
    id: "shared.status_card",
    version: "1.0.0",
    description: "sphoton-compatible normalized status card projection",
    jsonSchema: {
      type: "object",
      required: ["surfaceClass", "domain", "title", "status", "detail"],
      properties: {
        surfaceClass: { type: "string" },
        domain: { type: "string" },
        title: { type: "string" },
        status: { type: "string" },
        detail: { type: "string" },
        generatedAt: { type: "string" },
      },
    },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });

  // =========================================================================
  // 2. Five Shared Cross-Domain LEGO Capabilities (Reused Across 2–3 Apps!)
  // =========================================================================
  sf.registerTool({
    id: "shared.policy.evaluate",
    version: "1.0.0",
    description: "Pure domain-neutral policy threshold evaluator.",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["score", "threshold", "subjectLabel"],
      properties: {
        score: { type: "integer" },
        threshold: { type: "integer" },
        subjectLabel: { type: "string" },
      },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["decision", "score", "threshold", "reason"],
      properties: {
        decision: { type: "string" },
        score: { type: "integer" },
        threshold: { type: "integer" },
        reason: { type: "string" },
      },
    },
    policy: { effect: "read", action: "shared.policy.evaluate", classification: "internal" },
    handler: async (inputs: JsonObject) => {
      const score = Number(inputs.score ?? 0);
      const threshold = Number(inputs.threshold ?? 70);
      const label = String(inputs.subjectLabel ?? "item");
      const decision = score >= threshold ? "escalate_for_approval" : "standard_approval";
      return {
        decision,
        score,
        threshold,
        reason: `${label}: score ${score} vs policy threshold ${threshold} -> ${decision}`,
      };
    },
  });

  sf.registerTool({
    id: "shared.sla.check",
    version: "1.0.0",
    description: "Pure domain-neutral SLA/freshness evaluator.",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["elapsedMinutes", "targetMinutes"],
      properties: {
        elapsedMinutes: { type: "integer" },
        targetMinutes: { type: "integer" },
      },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["withinSla", "remainingMinutes", "urgency"],
      properties: {
        withinSla: { type: "boolean" },
        remainingMinutes: { type: "integer" },
        urgency: { type: "string" },
      },
    },
    policy: { effect: "read", action: "shared.sla.check", classification: "internal" },
    handler: async (inputs: JsonObject) => {
      const elapsed = Number(inputs.elapsedMinutes ?? 0);
      const target = Number(inputs.targetMinutes ?? 60);
      const remaining = target - elapsed;
      const withinSla = remaining >= 0;
      const urgency = !withinSla ? "breached" : remaining <= Math.round(target * 0.25) ? "high" : "normal";
      return { withinSla, remainingMinutes: remaining, urgency };
    },
  });

  sf.registerTool({
    id: "shared.audit.record",
    version: "1.0.0",
    description: "Record a normalized compliance audit receipt across any domain.",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["domain", "subjectId", "action", "summary"],
      properties: {
        domain: { type: "string" },
        subjectId: { type: "string" },
        action: { type: "string" },
        summary: { type: "string" },
      },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["auditId", "domain", "subjectId", "action", "summary", "recordedAt"],
      properties: {
        auditId: { type: "string" },
        domain: { type: "string" },
        subjectId: { type: "string" },
        action: { type: "string" },
        summary: { type: "string" },
        recordedAt: { type: "string" },
      },
    },
    policy: { effect: "read", action: "shared.audit.record", classification: "internal" },
    handler: async (inputs: JsonObject, ctx) => ({
      auditId: `aud_${ctx.callId.slice(0, 12)}`,
      domain: String(inputs.domain ?? "general"),
      subjectId: String(inputs.subjectId ?? ""),
      action: String(inputs.action ?? ""),
      summary: String(inputs.summary ?? ""),
      recordedAt: new Date().toISOString(),
    }),
  });

  sf.registerTool({
    id: "shared.notification.dispatch",
    version: "1.0.0",
    description: "Emit a sandbox-labeled stakeholder notification across any domain.",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["channel", "recipient", "subject"],
      properties: {
        channel: { type: "string" },
        recipient: { type: "string" },
        subject: { type: "string" },
      },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["notificationId", "channel", "recipient", "subject", "sandboxSimulated", "dispatchedAt"],
      properties: {
        notificationId: { type: "string" },
        channel: { type: "string" },
        recipient: { type: "string" },
        subject: { type: "string" },
        sandboxSimulated: { type: "boolean" },
        dispatchedAt: { type: "string" },
      },
    },
    policy: { effect: "read", action: "shared.notification.dispatch", classification: "internal" },
    handler: async (inputs: JsonObject, ctx) => ({
      notificationId: `ntf_${ctx.callId.slice(0, 12)}`,
      channel: String(inputs.channel ?? "inbox"),
      recipient: String(inputs.recipient ?? "ops-team"),
      subject: String(inputs.subject ?? ""),
      sandboxSimulated: true,
      dispatchedAt: new Date().toISOString(),
    }),
  });

  sf.registerTool({
    id: "shared.status.project",
    version: "1.0.0",
    description: "Project verified run outputs into a domain-neutral sphoton status card.",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["domain", "title", "status", "detail"],
      properties: {
        domain: { type: "string" },
        title: { type: "string" },
        status: { type: "string" },
        detail: { type: "string" },
      },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["surfaceClass", "domain", "title", "status", "detail", "generatedAt"],
      properties: {
        surfaceClass: { type: "string" },
        domain: { type: "string" },
        title: { type: "string" },
        status: { type: "string" },
        detail: { type: "string" },
        generatedAt: { type: "string" },
      },
    },
    policy: { effect: "read", action: "shared.status.project", classification: "internal" },
    handler: async (inputs: JsonObject) => ({
      surfaceClass: "status_card",
      domain: String(inputs.domain ?? "general"),
      title: String(inputs.title ?? ""),
      status: String(inputs.status ?? "ready"),
      detail: String(inputs.detail ?? ""),
      generatedAt: new Date().toISOString(),
    }),
  });

  catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "shared.policy.evaluate",
    version: "1.0.0",
    kind: "operation",
    title: "Evaluate Policy Threshold",
    description: "Domain-neutral risk/threshold policy evaluator.",
    owner: "platform-core",
    visibility: "public",
    semanticTags: ["shared", "policy", "governance"],
    effect: "read",
    ports: {
      inputs: {
        score: { typeRef: "shared.risk_score@1.0.0", required: true },
        threshold: { typeRef: "shared.risk_score@1.0.0", required: true },
        subjectLabel: { typeRef: "shared.text_label@1.0.0", required: true },
      },
      outputs: { verdict: { typeRef: "shared.policy_decision@1.0.0", required: true } },
    },
    behavior: { deterministic: true, idempotency: "read_only", consistency: "strong", errors: [] },
    implementation: {
      kind: "sfield_tool",
      ref: "shared.policy.evaluate@1.0.0",
      inputMap: {
        score: { from: "input.score", pointer: "" },
        threshold: { from: "input.threshold", pointer: "" },
        subjectLabel: { from: "input.subjectLabel", pointer: "" },
      },
      outputMap: { verdict: { from: "result", pointer: "" } },
    },
    obligations: [],
  });

  catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "shared.sla.check",
    version: "1.0.0",
    kind: "operation",
    title: "Check SLA Headroom",
    description: "Domain-neutral SLA timer and urgency check.",
    owner: "platform-core",
    visibility: "public",
    semanticTags: ["shared", "sla", "operations"],
    effect: "read",
    ports: {
      inputs: {
        elapsedMinutes: { typeRef: "shared.minutes@1.0.0", required: true },
        targetMinutes: { typeRef: "shared.minutes@1.0.0", required: true },
      },
      outputs: { sla: { typeRef: "shared.sla_verdict@1.0.0", required: true } },
    },
    behavior: { deterministic: true, idempotency: "read_only", consistency: "strong", errors: [] },
    implementation: {
      kind: "sfield_tool",
      ref: "shared.sla.check@1.0.0",
      inputMap: {
        elapsedMinutes: { from: "input.elapsedMinutes", pointer: "" },
        targetMinutes: { from: "input.targetMinutes", pointer: "" },
      },
      outputMap: { sla: { from: "result", pointer: "" } },
    },
    obligations: [],
  });

  catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "shared.audit.record",
    version: "1.0.0",
    kind: "operation",
    title: "Record Audit Evidence",
    description: "Domain-neutral audit trail receipt generator.",
    owner: "platform-core",
    visibility: "public",
    semanticTags: ["shared", "audit", "compliance"],
    effect: "read",
    ports: {
      inputs: {
        domain: { typeRef: "shared.text_label@1.0.0", required: true },
        subjectId: { typeRef: "shared.text_label@1.0.0", required: true },
        action: { typeRef: "shared.text_label@1.0.0", required: true },
        summary: { typeRef: "shared.text_label@1.0.0", required: true },
      },
      outputs: { audit: { typeRef: "shared.audit_receipt@1.0.0", required: true } },
    },
    behavior: { deterministic: false, idempotency: "read_only", consistency: "strong", errors: [] },
    implementation: {
      kind: "sfield_tool",
      ref: "shared.audit.record@1.0.0",
      inputMap: {
        domain: { from: "input.domain", pointer: "" },
        subjectId: { from: "input.subjectId", pointer: "" },
        action: { from: "input.action", pointer: "" },
        summary: { from: "input.summary", pointer: "" },
      },
      outputMap: { audit: { from: "result", pointer: "" } },
    },
    obligations: [],
  });

  catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "shared.notification.dispatch",
    version: "1.0.0",
    kind: "operation",
    title: "Dispatch Stakeholder Notification",
    description: "Domain-neutral notification dispatcher (sandbox-simulated).",
    owner: "platform-core",
    visibility: "public",
    semanticTags: ["shared", "notification"],
    effect: "read",
    ports: {
      inputs: {
        channel: { typeRef: "shared.text_label@1.0.0", required: true },
        recipient: { typeRef: "shared.text_label@1.0.0", required: true },
        subject: { typeRef: "shared.text_label@1.0.0", required: true },
      },
      outputs: { notification: { typeRef: "shared.notification_receipt@1.0.0", required: true } },
    },
    behavior: { deterministic: false, idempotency: "read_only", consistency: "eventual", errors: [] },
    implementation: {
      kind: "sfield_tool",
      ref: "shared.notification.dispatch@1.0.0",
      inputMap: {
        channel: { from: "input.channel", pointer: "" },
        recipient: { from: "input.recipient", pointer: "" },
        subject: { from: "input.subject", pointer: "" },
      },
      outputMap: { notification: { from: "result", pointer: "" } },
    },
    obligations: [],
  });

  catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "shared.status.project",
    version: "1.0.0",
    kind: "operation",
    title: "Project sphoton Status Surface",
    description: "Projects verified workflow outputs into a normalized sphoton status card.",
    owner: "platform-core",
    visibility: "public",
    semanticTags: ["shared", "sphoton", "surface"],
    effect: "read",
    ports: {
      inputs: {
        domain: { typeRef: "shared.text_label@1.0.0", required: true },
        title: { typeRef: "shared.text_label@1.0.0", required: true },
        status: { typeRef: "shared.text_label@1.0.0", required: true },
        detail: { typeRef: "shared.text_label@1.0.0", required: true },
      },
      outputs: { card: { typeRef: "shared.status_card@1.0.0", required: true } },
    },
    behavior: { deterministic: true, idempotency: "read_only", consistency: "strong", errors: [] },
    implementation: {
      kind: "sfield_tool",
      ref: "shared.status.project@1.0.0",
      inputMap: {
        domain: { from: "input.domain", pointer: "" },
        title: { from: "input.title", pointer: "" },
        status: { from: "input.status", pointer: "" },
        detail: { from: "input.detail", pointer: "" },
      },
      outputMap: { card: { from: "result", pointer: "" } },
    },
    obligations: [],
  });

  // =========================================================================
  // 3. Domain 1 Pack: Wealth Goal Readiness (reuses shared.audit + shared.status)
  // =========================================================================
  const wealthReadinessBriefIr: CompositionIR = {
    schemaVersion: "cir/1",
    id: "wealth.goal_readiness_brief",
    version: "1.0.0",
    title: "Wealth Goal Readiness Brief (with Audit & Status Surface)",
    description: "Composes finance.goal_readiness with shared audit and sphoton status projection.",
    owner: "wealth-platform",
    declaredEffect: "read",
    inputs: {
      portfolio: { typeRef: "finance.portfolio_id@1.0.0", required: true },
      goal: { typeRef: "finance.goal_id@1.0.0", required: true },
    },
    nodes: [
      {
        id: "readiness",
        kind: "call",
        capabilityRef: "finance.goal_readiness@1.0.0",
        dependsOn: [],
        onError: { strategy: "fail_fast" },
        bindings: {
          portfolio: { from: "input.portfolio", pointer: "" },
          goal: { from: "input.goal", pointer: "" },
        },
      },
      {
        id: "audit",
        kind: "call",
        capabilityRef: "shared.audit.record@1.0.0",
        dependsOn: ["readiness"],
        onError: { strategy: "fail_fast" },
        bindings: {
          domain: { literal: "wealth" },
          subjectId: { literal: "wealth:goal_readiness" },
          action: { literal: "goal_readiness_checked" },
          summary: { from: "node.readiness.output.readiness", pointer: "/status" },
        },
      },
      {
        id: "card",
        kind: "call",
        capabilityRef: "shared.status.project@1.0.0",
        dependsOn: ["readiness"],
        onError: { strategy: "fail_fast" },
        bindings: {
          domain: { literal: "wealth" },
          title: { literal: "Home Savings Goal Readiness" },
          status: { from: "node.readiness.output.readiness", pointer: "/status" },
          detail: { literal: "Computed deterministically via UCC with 0 LLM calls" },
        },
      },
    ],
    outputs: {
      readiness: { typeRef: "finance.goal_readiness@1.0.0", required: true, binding: { from: "node.readiness.output.readiness", pointer: "" } },
      audit: { typeRef: "shared.audit_receipt@1.0.0", required: true, binding: { from: "node.audit.output.audit", pointer: "" } },
      card: { typeRef: "shared.status_card@1.0.0", required: true, binding: { from: "node.card.output.card", pointer: "" } },
    },
    obligations: ["GR-001", "GR-002", "GR-003"],
    limits: { maxCalls: 6, maxParallel: 2, timeoutMs: 5_000 },
  };
  const wPub = ucc.publishDraft(wealthReadinessBriefIr, { persist: false });
  if (!wPub.ok) throw new Error(`Failed wealth pack composite: ${JSON.stringify(wPub.diagnostics)}`);

  const wealthPack: ApplicationPack = {
    schemaVersion: "ucc.application/1",
    id: "wealth.goal_readiness",
    version: "1.0.0",
    domain: "wealth",
    title: "Wealth Goal Readiness & Boost",
    description: "Portfolio + goal readiness evaluation and approval-gated contribution boost built from shared UCC blocks.",
    owner: "wealth-platform",
    models: ["finance.portfolio_snapshot@1.0.0", "finance.goal_progress@1.0.0"],
    capabilities: [
      "wealth.goal_readiness_brief@1.0.0",
      "finance.goal_boost_plan@1.0.0",
    ],
    policies: ["wealth.read_only_policy@1.0.0"],
    surfaces: ["shared.status_card@1.0.0"],
    entrypoints: [
      { id: "readiness_api", kind: "api", capabilityRef: "wealth.goal_readiness_brief@1.0.0", authPolicyRef: "wealth.api_access@1.0.0" },
      { id: "readiness_chat", kind: "chat", capabilityRef: "wealth.goal_readiness_brief@1.0.0", surfaceRef: "shared.status_card@1.0.0", authPolicyRef: "wealth.chat_access@1.0.0" },
      { id: "boost_write_api", kind: "api", capabilityRef: "finance.goal_boost_plan@1.0.0", authPolicyRef: "wealth.operator_write@1.0.0" },
    ],
  };
  packs.register(wealthPack, catalog);

  // =========================================================================
  // 4. Domain 2 Pack: IT Incident Response (domain: "it_ops")
  // =========================================================================
  types.register({
    id: "itops.incident_id",
    version: "1.0.0",
    description: "ITSM incident identifier",
    jsonSchema: { type: "string" },
    identityNamespace: "itops.incident",
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  types.register({
    id: "itops.incident_record",
    version: "1.0.0",
    description: "IT incident record with severity score and SLA timing",
    jsonSchema: {
      type: "object",
      required: ["incidentId", "service", "severity", "severityScore", "elapsedMinutes", "slaTargetMinutes"],
      properties: {
        incidentId: { type: "string" },
        service: { type: "string" },
        severity: { type: "string" },
        severityScore: { type: "integer" },
        elapsedMinutes: { type: "integer" },
        slaTargetMinutes: { type: "integer" },
      },
    },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });
  types.register({
    id: "itops.remediation_receipt",
    version: "1.0.0",
    description: "Sandbox ITSM incident remediation receipt",
    jsonSchema: {
      type: "object",
      required: ["ticketId", "incidentId", "actionTaken", "status", "sandboxSimulated"],
      properties: {
        ticketId: { type: "string" },
        incidentId: { type: "string" },
        actionTaken: { type: "string" },
        status: { type: "string" },
        sandboxSimulated: { type: "boolean" },
      },
    },
    classification: "internal",
    compatibleFrom: [],
    adapters: [],
  });

  const INCIDENT_FIXTURES: Record<string, { service: string; severity: string; severityScore: number; elapsedMinutes: number; slaTargetMinutes: number }> = {
    "INC-401": { service: "payments-gateway", severity: "P1", severityScore: 92, elapsedMinutes: 42, slaTargetMinutes: 60 },
    "INC-402": { service: "reporting-batch", severity: "P3", severityScore: 38, elapsedMinutes: 25, slaTargetMinutes: 240 },
  };

  sf.registerTool({
    id: "itops.incident.read",
    version: "1.0.0",
    description: "Read ITSM incident metadata and SLA metrics (sandbox fixture adapter).",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["incidentId"],
      properties: { incidentId: { type: "string" } },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["incidentId", "service", "severity", "severityScore", "elapsedMinutes", "slaTargetMinutes"],
      properties: {
        incidentId: { type: "string" },
        service: { type: "string" },
        severity: { type: "string" },
        severityScore: { type: "integer" },
        elapsedMinutes: { type: "integer" },
        slaTargetMinutes: { type: "integer" },
      },
    },
    policy: { effect: "read", action: "itops.incident.read", classification: "internal" },
    handler: async (inputs: JsonObject) => {
      const incidentId = String(inputs.incidentId ?? "INC-401");
      const fx = INCIDENT_FIXTURES[incidentId] ?? { service: "core-api", severity: "P2", severityScore: 76, elapsedMinutes: 50, slaTargetMinutes: 90 };
      return { incidentId, ...fx };
    },
  });

  sf.registerTool({
    id: "itops.incident.remediate",
    version: "1.0.0",
    description: "Execute approval-gated ITSM incident remediation action (sandbox-simulated write).",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["incidentId", "actionTaken"],
      properties: {
        incidentId: { type: "string" },
        actionTaken: { type: "string" },
      },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["ticketId", "incidentId", "actionTaken", "status", "sandboxSimulated"],
      properties: {
        ticketId: { type: "string" },
        incidentId: { type: "string" },
        actionTaken: { type: "string" },
        status: { type: "string" },
        sandboxSimulated: { type: "boolean" },
      },
    },
    policy: { effect: "write", action: "itops.incident.remediate", classification: "internal" },
    resource: { type: "incident", id: { ref: "inputs.incidentId" } },
    handler: async (inputs: JsonObject, ctx) => ({
      ticketId: `itsm_${ctx.callId.slice(0, 10)}`,
      incidentId: String(inputs.incidentId ?? ""),
      actionTaken: String(inputs.actionTaken ?? "rollback_deploy"),
      status: "remediated",
      sandboxSimulated: true,
    }),
  });

  catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "itops.incident.read",
    version: "1.0.0",
    kind: "operation",
    title: "Read IT Incident",
    description: "Reads incident severity, service, and SLA elapsed time.",
    owner: "itops-team",
    visibility: "tenant",
    semanticTags: ["it_ops", "incident", "itsm"],
    effect: "read",
    ports: {
      inputs: { incidentId: { typeRef: "itops.incident_id@1.0.0", required: true } },
      outputs: { incident: { typeRef: "itops.incident_record@1.0.0", required: true } },
    },
    behavior: { deterministic: false, idempotency: "read_only", consistency: "source_defined", errors: ["NOT_FOUND"] },
    implementation: {
      kind: "sfield_tool",
      ref: "itops.incident.read@1.0.0",
      inputMap: { incidentId: { from: "input.incidentId", pointer: "" } },
      outputMap: { incident: { from: "result", pointer: "" } },
    },
    obligations: [],
  });

  catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "itops.incident.remediate",
    version: "1.0.0",
    kind: "operation",
    title: "Remediate IT Incident",
    description: "Approval-gated remediation write against ITSM (sandbox-simulated).",
    owner: "itops-team",
    visibility: "tenant",
    semanticTags: ["it_ops", "incident", "write"],
    effect: "write",
    ports: {
      inputs: {
        incidentId: { typeRef: "itops.incident_id@1.0.0", required: true },
        actionTaken: { typeRef: "shared.text_label@1.0.0", required: true },
      },
      outputs: { receipt: { typeRef: "itops.remediation_receipt@1.0.0", required: true } },
    },
    behavior: { deterministic: false, idempotency: "idempotent", consistency: "strong", errors: ["APPROVAL_DENIED"] },
    implementation: {
      kind: "sfield_tool",
      ref: "itops.incident.remediate@1.0.0",
      inputMap: {
        incidentId: { from: "input.incidentId", pointer: "" },
        actionTaken: { from: "input.actionTaken", pointer: "" },
      },
      outputMap: { receipt: { from: "result", pointer: "" } },
    },
    obligations: [
      { id: "OPS-AUTH-001", statement: "Remediation write requires operator approval.", verification: ["authorization"], hardSecurity: true },
    ],
  });

  const itOpsFlowIr: CompositionIR = {
    schemaVersion: "cir/1",
    id: "itops.incident_response",
    version: "1.0.0",
    title: "IT Incident Triage & Governed Remediation",
    description: "Reads incident, evaluates policy + SLA in parallel, pauses for approval on remediation write, then records audit, notification & status card.",
    owner: "itops-team",
    declaredEffect: "write",
    inputs: {
      incidentId: { typeRef: "itops.incident_id@1.0.0", required: true },
      remediationAction: { typeRef: "shared.text_label@1.0.0", required: true },
    },
    nodes: [
      {
        id: "read_inc",
        kind: "call",
        capabilityRef: "itops.incident.read@1.0.0",
        dependsOn: [],
        onError: { strategy: "fail_fast" },
        bindings: { incidentId: { from: "input.incidentId", pointer: "" } },
      },
      {
        id: "triage_policy",
        kind: "call",
        capabilityRef: "shared.policy.evaluate@1.0.0",
        dependsOn: ["read_inc"],
        onError: { strategy: "fail_fast" },
        bindings: {
          score: { from: "node.read_inc.output.incident", pointer: "/severityScore" },
          threshold: { literal: 70 },
          subjectLabel: { from: "node.read_inc.output.incident", pointer: "/service" },
        },
      },
      {
        id: "sla_check",
        kind: "call",
        capabilityRef: "shared.sla.check@1.0.0",
        dependsOn: ["read_inc"],
        onError: { strategy: "fail_fast" },
        bindings: {
          elapsedMinutes: { from: "node.read_inc.output.incident", pointer: "/elapsedMinutes" },
          targetMinutes: { from: "node.read_inc.output.incident", pointer: "/slaTargetMinutes" },
        },
      },
      {
        id: "remediate",
        kind: "call",
        capabilityRef: "itops.incident.remediate@1.0.0",
        dependsOn: ["triage_policy", "sla_check"],
        onError: { strategy: "fail_fast" },
        bindings: {
          incidentId: { from: "input.incidentId", pointer: "" },
          actionTaken: { from: "input.remediationAction", pointer: "" },
        },
      },
      {
        id: "audit",
        kind: "call",
        capabilityRef: "shared.audit.record@1.0.0",
        dependsOn: ["remediate"],
        onError: { strategy: "fail_fast" },
        bindings: {
          domain: { literal: "it_ops" },
          subjectId: { from: "node.read_inc.output.incident", pointer: "/incidentId" },
          action: { from: "input.remediationAction", pointer: "" },
          summary: { from: "node.triage_policy.output.verdict", pointer: "/reason" },
        },
      },
      {
        id: "notify",
        kind: "call",
        capabilityRef: "shared.notification.dispatch@1.0.0",
        dependsOn: ["remediate"],
        onError: { strategy: "fail_fast" },
        bindings: {
          channel: { literal: "oncall-pager" },
          recipient: { literal: "sre-oncall" },
          subject: { from: "node.read_inc.output.incident", pointer: "/service" },
        },
      },
      {
        id: "card",
        kind: "call",
        capabilityRef: "shared.status.project@1.0.0",
        dependsOn: ["remediate"],
        onError: { strategy: "fail_fast" },
        bindings: {
          domain: { literal: "it_ops" },
          title: { from: "node.read_inc.output.incident", pointer: "/service" },
          status: { from: "node.remediate.output.receipt", pointer: "/status" },
          detail: { from: "node.triage_policy.output.verdict", pointer: "/reason" },
        },
      },
    ],
    outputs: {
      verdict: { typeRef: "shared.policy_decision@1.0.0", required: true, binding: { from: "node.triage_policy.output.verdict", pointer: "" } },
      sla: { typeRef: "shared.sla_verdict@1.0.0", required: true, binding: { from: "node.sla_check.output.sla", pointer: "" } },
      receipt: { typeRef: "itops.remediation_receipt@1.0.0", required: true, binding: { from: "node.remediate.output.receipt", pointer: "" } },
      audit: { typeRef: "shared.audit_receipt@1.0.0", required: true, binding: { from: "node.audit.output.audit", pointer: "" } },
      notification: { typeRef: "shared.notification_receipt@1.0.0", required: true, binding: { from: "node.notify.output.notification", pointer: "" } },
      card: { typeRef: "shared.status_card@1.0.0", required: true, binding: { from: "node.card.output.card", pointer: "" } },
    },
    obligations: ["OPS-AUTH-001"],
    limits: { maxCalls: 8, maxParallel: 3, timeoutMs: 8_000 },
  };
  const itPub = ucc.publishDraft(itOpsFlowIr, { persist: false });
  if (!itPub.ok) throw new Error(`Failed itops pack composite: ${JSON.stringify(itPub.diagnostics)}`);

  const itOpsPack: ApplicationPack = {
    schemaVersion: "ucc.application/1",
    id: "itops.incident_response",
    version: "1.0.0",
    domain: "it_ops",
    title: "IT Incident Response Pack",
    description: "Zero-LLM deterministic incident triage, SLA check, approval-gated remediation, audit & notification.",
    owner: "itops-team",
    models: ["itops.incident_record@1.0.0"],
    capabilities: ["itops.incident_response@1.0.0"],
    policies: ["itops.remediation_policy@1.0.0"],
    surfaces: ["shared.status_card@1.0.0"],
    entrypoints: [
      { id: "remediate_api", kind: "api", capabilityRef: "itops.incident_response@1.0.0", authPolicyRef: "itops.api_access@1.0.0" },
      { id: "remediate_chat", kind: "chat", capabilityRef: "itops.incident_response@1.0.0", surfaceRef: "shared.status_card@1.0.0", authPolicyRef: "itops.chat_access@1.0.0" },
      { id: "pager_event", kind: "event", capabilityRef: "itops.incident_response@1.0.0", authPolicyRef: "itops.webhook_auth@1.0.0" },
    ],
  };
  packs.register(itOpsPack, catalog);

  // =========================================================================
  // 5. Domain 3 Pack: Procurement Vendor Onboarding (domain: "procurement" — UCC-013!)
  // =========================================================================
  types.register({
    id: "procurement.vendor_tax_id",
    version: "1.0.0",
    description: "Vendor tax/registration identifier",
    jsonSchema: { type: "string" },
    identityNamespace: "procurement.vendor",
    classification: "confidential",
    compatibleFrom: [],
    adapters: [],
  });
  types.register({
    id: "procurement.vendor_profile",
    version: "1.0.0",
    description: "Verified vendor compliance profile",
    jsonSchema: {
      type: "object",
      required: ["taxId", "vendorName", "riskScore", "onboardingElapsedMinutes", "slaTargetMinutes"],
      properties: {
        taxId: { type: "string" },
        vendorName: { type: "string" },
        riskScore: { type: "integer" },
        onboardingElapsedMinutes: { type: "integer" },
        slaTargetMinutes: { type: "integer" },
      },
    },
    classification: "confidential",
    compatibleFrom: [],
    adapters: [],
  });
  types.register({
    id: "procurement.vendor_receipt",
    version: "1.0.0",
    description: "Sandbox ERP vendor registration receipt",
    jsonSchema: {
      type: "object",
      required: ["vendorRecordId", "taxId", "vendorName", "status", "sandboxSimulated"],
      properties: {
        vendorRecordId: { type: "string" },
        taxId: { type: "string" },
        vendorName: { type: "string" },
        status: { type: "string" },
        sandboxSimulated: { type: "boolean" },
      },
    },
    classification: "confidential",
    compatibleFrom: [],
    adapters: [],
  });

  sf.registerTool({
    id: "procurement.vendor.verify",
    version: "1.0.0",
    description: "Verify vendor tax registration and compute deterministic risk score (sandbox fixture adapter).",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["taxId", "vendorName"],
      properties: {
        taxId: { type: "string" },
        vendorName: { type: "string" },
      },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["taxId", "vendorName", "riskScore", "onboardingElapsedMinutes", "slaTargetMinutes"],
      properties: {
        taxId: { type: "string" },
        vendorName: { type: "string" },
        riskScore: { type: "integer" },
        onboardingElapsedMinutes: { type: "integer" },
        slaTargetMinutes: { type: "integer" },
      },
    },
    policy: { effect: "read", action: "procurement.vendor.verify", classification: "confidential" },
    handler: async (inputs: JsonObject) => {
      const taxId = String(inputs.taxId ?? "");
      const vendorName = String(inputs.vendorName ?? "Acme Cloud Ltd");
      const riskScore = taxId.startsWith("US-") ? 28 : 82;
      return {
        taxId,
        vendorName,
        riskScore,
        onboardingElapsedMinutes: 45,
        slaTargetMinutes: 180,
      };
    },
  });

  sf.registerTool({
    id: "procurement.vendor.register",
    version: "1.0.0",
    description: "Register an approved vendor in ERP master directory (sandbox-simulated write).",
    inputs: {
      type: "object",
      additionalProperties: false,
      required: ["taxId", "vendorName"],
      properties: {
        taxId: { type: "string" },
        vendorName: { type: "string" },
      },
    },
    outputs: {
      type: "object",
      additionalProperties: false,
      required: ["vendorRecordId", "taxId", "vendorName", "status", "sandboxSimulated"],
      properties: {
        vendorRecordId: { type: "string" },
        taxId: { type: "string" },
        vendorName: { type: "string" },
        status: { type: "string" },
        sandboxSimulated: { type: "boolean" },
      },
    },
    policy: { effect: "write", action: "procurement.vendor.register", classification: "confidential" },
    resource: { type: "vendor", id: { ref: "inputs.taxId" } },
    handler: async (inputs: JsonObject, ctx) => ({
      vendorRecordId: `vnd_${ctx.callId.slice(0, 10)}`,
      taxId: String(inputs.taxId ?? ""),
      vendorName: String(inputs.vendorName ?? ""),
      status: "onboarded",
      sandboxSimulated: true,
    }),
  });

  catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "procurement.vendor.verify",
    version: "1.0.0",
    kind: "operation",
    title: "Verify Vendor Compliance",
    description: "Verifies vendor tax ID and returns compliance risk score.",
    owner: "procurement-team",
    visibility: "tenant",
    semanticTags: ["procurement", "vendor", "compliance"],
    effect: "read",
    ports: {
      inputs: {
        taxId: { typeRef: "procurement.vendor_tax_id@1.0.0", required: true },
        vendorName: { typeRef: "shared.text_label@1.0.0", required: true },
      },
      outputs: { profile: { typeRef: "procurement.vendor_profile@1.0.0", required: true } },
    },
    behavior: { deterministic: true, idempotency: "read_only", consistency: "strong", errors: [] },
    implementation: {
      kind: "sfield_tool",
      ref: "procurement.vendor.verify@1.0.0",
      inputMap: {
        taxId: { from: "input.taxId", pointer: "" },
        vendorName: { from: "input.vendorName", pointer: "" },
      },
      outputMap: { profile: { from: "result", pointer: "" } },
    },
    obligations: [],
  });

  catalog.registerOperation({
    schemaVersion: "ucc/1",
    id: "procurement.vendor.register",
    version: "1.0.0",
    kind: "operation",
    title: "Register Vendor in ERP",
    description: "Approval-gated write registering a verified vendor (sandbox-simulated).",
    owner: "procurement-team",
    visibility: "tenant",
    semanticTags: ["procurement", "vendor", "write"],
    effect: "write",
    ports: {
      inputs: {
        taxId: { typeRef: "procurement.vendor_tax_id@1.0.0", required: true },
        vendorName: { typeRef: "shared.text_label@1.0.0", required: true },
      },
      outputs: { receipt: { typeRef: "procurement.vendor_receipt@1.0.0", required: true } },
    },
    behavior: { deterministic: false, idempotency: "idempotent", consistency: "strong", errors: ["APPROVAL_DENIED"] },
    implementation: {
      kind: "sfield_tool",
      ref: "procurement.vendor.register@1.0.0",
      inputMap: {
        taxId: { from: "input.taxId", pointer: "" },
        vendorName: { from: "input.vendorName", pointer: "" },
      },
      outputMap: { receipt: { from: "result", pointer: "" } },
    },
    obligations: [
      { id: "PROC-AUTH-001", statement: "Vendor ERP registration requires explicit operator approval.", verification: ["authorization"], hardSecurity: true },
    ],
  });

  const procurementOnboardIr: CompositionIR = {
    schemaVersion: "cir/1",
    id: "procurement.onboard_vendor",
    version: "1.0.0",
    title: "Procurement Vendor Onboarding",
    description: "Verifies vendor compliance, checks risk policy + SLA in parallel, pauses for approval on ERP registration, then emits audit, notification & status card.",
    owner: "procurement-team",
    declaredEffect: "write",
    inputs: {
      taxId: { typeRef: "procurement.vendor_tax_id@1.0.0", required: true },
      vendorName: { typeRef: "shared.text_label@1.0.0", required: true },
    },
    nodes: [
      {
        id: "verify_vendor",
        kind: "call",
        capabilityRef: "procurement.vendor.verify@1.0.0",
        dependsOn: [],
        onError: { strategy: "fail_fast" },
        bindings: {
          taxId: { from: "input.taxId", pointer: "" },
          vendorName: { from: "input.vendorName", pointer: "" },
        },
      },
      {
        id: "risk_policy",
        kind: "call",
        capabilityRef: "shared.policy.evaluate@1.0.0",
        dependsOn: ["verify_vendor"],
        onError: { strategy: "fail_fast" },
        bindings: {
          score: { from: "node.verify_vendor.output.profile", pointer: "/riskScore" },
          threshold: { literal: 65 },
          subjectLabel: { from: "input.vendorName", pointer: "" },
        },
      },
      {
        id: "sla_check",
        kind: "call",
        capabilityRef: "shared.sla.check@1.0.0",
        dependsOn: ["verify_vendor"],
        onError: { strategy: "fail_fast" },
        bindings: {
          elapsedMinutes: { from: "node.verify_vendor.output.profile", pointer: "/onboardingElapsedMinutes" },
          targetMinutes: { from: "node.verify_vendor.output.profile", pointer: "/slaTargetMinutes" },
        },
      },
      {
        id: "register_vendor",
        kind: "call",
        capabilityRef: "procurement.vendor.register@1.0.0",
        dependsOn: ["risk_policy", "sla_check"],
        onError: { strategy: "fail_fast" },
        bindings: {
          taxId: { from: "input.taxId", pointer: "" },
          vendorName: { from: "input.vendorName", pointer: "" },
        },
      },
      {
        id: "audit",
        kind: "call",
        capabilityRef: "shared.audit.record@1.0.0",
        dependsOn: ["register_vendor"],
        onError: { strategy: "fail_fast" },
        bindings: {
          domain: { literal: "procurement" },
          subjectId: { from: "node.verify_vendor.output.profile", pointer: "/taxId" },
          action: { literal: "vendor_onboarded" },
          summary: { from: "node.risk_policy.output.verdict", pointer: "/reason" },
        },
      },
      {
        id: "notify",
        kind: "call",
        capabilityRef: "shared.notification.dispatch@1.0.0",
        dependsOn: ["register_vendor"],
        onError: { strategy: "fail_fast" },
        bindings: {
          channel: { literal: "procurement-desk" },
          recipient: { literal: "ap-finance" },
          subject: { from: "input.vendorName", pointer: "" },
        },
      },
      {
        id: "card",
        kind: "call",
        capabilityRef: "shared.status.project@1.0.0",
        dependsOn: ["register_vendor"],
        onError: { strategy: "fail_fast" },
        bindings: {
          domain: { literal: "procurement" },
          title: { from: "input.vendorName", pointer: "" },
          status: { from: "node.register_vendor.output.receipt", pointer: "/status" },
          detail: { from: "node.risk_policy.output.verdict", pointer: "/reason" },
        },
      },
    ],
    outputs: {
      verdict: { typeRef: "shared.policy_decision@1.0.0", required: true, binding: { from: "node.risk_policy.output.verdict", pointer: "" } },
      sla: { typeRef: "shared.sla_verdict@1.0.0", required: true, binding: { from: "node.sla_check.output.sla", pointer: "" } },
      receipt: { typeRef: "procurement.vendor_receipt@1.0.0", required: true, binding: { from: "node.register_vendor.output.receipt", pointer: "" } },
      audit: { typeRef: "shared.audit_receipt@1.0.0", required: true, binding: { from: "node.audit.output.audit", pointer: "" } },
      notification: { typeRef: "shared.notification_receipt@1.0.0", required: true, binding: { from: "node.notify.output.notification", pointer: "" } },
      card: { typeRef: "shared.status_card@1.0.0", required: true, binding: { from: "node.card.output.card", pointer: "" } },
    },
    obligations: ["PROC-AUTH-001"],
    limits: { maxCalls: 8, maxParallel: 3, timeoutMs: 8_000 },
  };
  const pPub = ucc.publishDraft(procurementOnboardIr, { persist: false });
  if (!pPub.ok) throw new Error(`Failed procurement pack composite: ${JSON.stringify(pPub.diagnostics)}`);

  const procurementPack: ApplicationPack = {
    schemaVersion: "ucc.application/1",
    id: "procurement.vendor_onboarding",
    version: "1.0.0",
    domain: "procurement",
    title: "Procurement Vendor Onboarding",
    description: "Brand-new procurement domain assembled entirely from shared UCC blocks + 2 vendor adapters with zero core code changes.",
    owner: "procurement-team",
    models: ["procurement.vendor_profile@1.0.0"],
    capabilities: ["procurement.onboard_vendor@1.0.0"],
    policies: ["procurement.vendor_policy@1.0.0"],
    surfaces: ["shared.status_card@1.0.0"],
    entrypoints: [
      { id: "onboard_api", kind: "api", capabilityRef: "procurement.onboard_vendor@1.0.0", authPolicyRef: "procurement.api_access@1.0.0" },
      { id: "onboard_chat", kind: "chat", capabilityRef: "procurement.onboard_vendor@1.0.0", surfaceRef: "shared.status_card@1.0.0", authPolicyRef: "procurement.chat_access@1.0.0" },
      { id: "onboard_ui", kind: "ui", capabilityRef: "procurement.onboard_vendor@1.0.0", surfaceRef: "shared.status_card@1.0.0", authPolicyRef: "procurement.portal_access@1.0.0" },
      { id: "onboard_batch", kind: "batch", capabilityRef: "procurement.onboard_vendor@1.0.0", authPolicyRef: "procurement.batch_service@1.0.0" },
    ],
  };
  packs.register(procurementPack, catalog);
}
