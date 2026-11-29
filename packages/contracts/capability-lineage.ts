import { z } from "zod";
import { domainPackIds } from "./domain-packs";

export const domainPackIdSchema = z.enum(domainPackIds);

export const toolOperationSchema = z.enum(["select", "update"]);
export type ToolOperation = z.infer<typeof toolOperationSchema>;

export const fieldAccessSchema = z.enum(["read_only", "updatable"]);
export type FieldAccess = z.infer<typeof fieldAccessSchema>;

export const approvalPolicyModeSchema = z.enum(["none", "conditional", "always", "tool_resolved"]);
export type ApprovalPolicyMode = z.infer<typeof approvalPolicyModeSchema>;

export const fieldCapabilitySchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  type: z.string().min(1),
  access: fieldAccessSchema,
  selectToolRef: z.string().min(1),
  outputPath: z.string().min(1),
  updateToolRef: z.string().min(1).optional(),
  updateInputField: z.string().min(1).optional(),
  requiresApproval: z.boolean(),
  approvalResolverToolRef: z.string().min(1).optional(),
  approvalHint: z.string().optional(),
  exposedToUi: z.boolean(),
});
export type FieldCapability = z.infer<typeof fieldCapabilitySchema>;

export const toolLineageNodeSchema = z.object({
  toolRef: z.string().min(1),
  operation: toolOperationSchema,
  label: z.string().min(1),
  description: z.string(),
  source: z.enum(["sfield_builtin", "smass_virtual", "integration_task"]),
  inputFields: z.array(z.object({ path: z.string(), type: z.string(), required: z.boolean().optional() })),
  outputFields: z.array(z.object({ path: z.string(), type: z.string() })),
  requiresApproval: z.boolean(),
  approvalPolicyMode: approvalPolicyModeSchema,
  approvalResolverToolRef: z.string().optional(),
  approvalRuleSummary: z.string(),
  samplePayload: z.record(z.string(), z.unknown()).optional(),
});
export type ToolLineageNode = z.infer<typeof toolLineageNodeSchema>;

export const uxLineageNodeSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(["published_layout", "widget", "ccre_rule", "builtin_experience"]),
  name: z.string().min(1),
  target: z.string().optional(),
  boundFields: z.array(z.string()),
  readOnlyFields: z.array(z.string()),
  updatableFields: z.array(z.string()),
});
export type UxLineageNode = z.infer<typeof uxLineageNodeSchema>;

export const capabilityLineageEntrySchema = z.object({
  id: z.string().min(1),
  domainId: domainPackIdSchema,
  modelId: z.string().min(1),
  modelLabel: z.string().min(1),
  modelMode: z.enum(["tool_backed", "store_backed", "virtual", "integration"]),
  uxSurfaces: z.array(uxLineageNodeSchema),
  fields: z.array(fieldCapabilitySchema),
  selectTools: z.array(toolLineageNodeSchema),
  updateTools: z.array(toolLineageNodeSchema),
  readOnlyCount: z.number().int().nonnegative(),
  updatableCount: z.number().int().nonnegative(),
  gatedUpdateCount: z.number().int().nonnegative(),
});
export type CapabilityLineageEntry = z.infer<typeof capabilityLineageEntrySchema>;

export const resolvedApproverSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: z.string().min(1),
  team: z.string().min(1),
  channel: z.string().min(1),
  slaMinutes: z.number().int().nonnegative(),
});
export type ResolvedApprover = z.infer<typeof resolvedApproverSchema>;

export const approvalResolverContextSchema = z.object({
  domainId: domainPackIdSchema,
  toolRef: z.string().trim().min(1).max(120),
  entityId: z.string().trim().min(1).max(120),
  recordId: z.string().trim().min(1).max(120).default("default"),
  action: z.string().trim().min(1).max(80).default("update"),
  operation: z.literal("update").default("update"),
  requestedBy: z.string().trim().min(1).max(80).default("operator"),
  payload: z.record(z.string(), z.unknown()).default({}),
  riskSignals: z.object({
    amountCents: z.number().optional(),
    severity: z.string().optional(),
    discountPct: z.number().optional(),
    fieldPaths: z.array(z.string()).optional(),
  }).optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});
export type ApprovalResolverContext = z.infer<typeof approvalResolverContextSchema>;

export const approvalResolverResultSchema = z.object({
  resolverToolRef: z.string().min(1),
  requiresApproval: z.boolean(),
  riskLevel: z.enum(["low", "medium", "high"]),
  approver: resolvedApproverSchema,
  escalationChain: z.array(z.object({ id: z.string(), name: z.string(), role: z.string() })),
  dualControl: z.boolean(),
  policyRef: z.string().min(1),
  reason: z.string().min(1),
  metadata: z.record(z.string(), z.unknown()),
  evaluatedAt: z.string().min(1),
});
export type ApprovalResolverResult = z.infer<typeof approvalResolverResultSchema>;

export const llmUiCapabilityManifestSchema = z.object({
  generatedAt: z.string().min(1),
  tenantId: z.string().min(1),
  approverResolverToolRef: z.string().min(1),
  entities: z.array(z.object({
    domainId: domainPackIdSchema,
    modelId: z.string(),
    modelLabel: z.string(),
    uxSurfaces: z.array(z.string()),
    readOnlyFields: z.array(z.object({ key: z.string(), label: z.string(), type: z.string(), selectToolRef: z.string() })),
    updatableFields: z.array(z.object({
      key: z.string(),
      label: z.string(),
      type: z.string(),
      selectToolRef: z.string(),
      updateToolRef: z.string(),
      updateInputField: z.string().optional(),
      requiresApproval: z.boolean(),
      approvalHint: z.string().optional(),
    })),
    selectTools: z.array(z.string()),
    updateTools: z.array(z.object({
      toolRef: z.string(),
      requiresApproval: z.boolean(),
      approvalResolverToolRef: z.string().optional(),
      approvalRuleSummary: z.string(),
    })),
  })),
  promptBlock: z.string(),
});
export type LlmUiCapabilityManifest = z.infer<typeof llmUiCapabilityManifestSchema>;

export const governedUpdateRequestSchema = z.object({
  domainId: domainPackIdSchema,
  toolRef: z.string().trim().min(1).max(120),
  entityId: z.string().trim().min(1).max(120),
  recordId: z.string().trim().min(1).max(120).default("default"),
  action: z.string().trim().min(1).max(80).default("update"),
  payload: z.record(z.string(), z.unknown()).default({}),
  metadata: z.record(z.string(), z.unknown()).default({}),
  uxSurfaceId: z.string().trim().max(120).optional(),
  requestedBy: z.string().trim().max(80).optional(),
});
export type GovernedUpdateRequest = z.infer<typeof governedUpdateRequestSchema>;

export const governedApprovalDecisionSchema = z.object({
  approvalId: z.string().trim().min(1).max(80),
  decision: z.enum(["approve", "deny"]),
  actor: z.string().trim().min(1).max(80).optional(),
  comment: z.string().trim().max(240).optional(),
});
export type GovernedApprovalDecision = z.infer<typeof governedApprovalDecisionSchema>;

export const outboundApprovalDeliverySchema = z.object({
  id: z.string(),
  approvalId: z.string(),
  channel: z.string(),
  recipient: z.string(),
  recipientRole: z.string(),
  eventType: z.enum(["created", "escalated"]),
  status: z.enum(["delivered", "webhook_sent", "webhook_failed"]),
  signedApproveUrl: z.string(),
  signedDenyUrl: z.string(),
  webhookUrl: z.string().optional(),
  sentAt: z.string(),
});
export type OutboundApprovalDelivery = z.infer<typeof outboundApprovalDeliverySchema>;

export const escalationEventSchema = z.object({
  fromApprover: z.string(),
  toApprover: z.string(),
  toRole: z.string(),
  reason: z.string(),
  escalatedAt: z.string(),
});
export type EscalationEvent = z.infer<typeof escalationEventSchema>;

export const approvalResolverRuleInputSchema = z.object({
  domainId: domainPackIdSchema,
  toolRef: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(120).optional(),
  requiresApproval: z.boolean().default(true),
  minAmountCents: z.number().int().nonnegative().optional(),
  minDiscountPct: z.number().min(0).max(100).optional(),
  severities: z.array(z.string()).optional(),
  riskLevel: z.enum(["low", "medium", "high"]).default("high"),
  dualControl: z.boolean().default(false),
  approverId: z.string().trim().min(1).max(80).optional(),
  approverName: z.string().trim().min(1).max(80),
  approverRole: z.string().trim().min(1).max(80),
  approverTeam: z.string().trim().min(1).max(80).default("Tenant Governance"),
  channel: z.string().trim().min(1).max(140).default("approvals-chat · slack:#approvals"),
  slaMinutes: z.number().int().min(1).max(1440).default(15),
  escalationName: z.string().trim().max(80).optional(),
  escalationRole: z.string().trim().max(80).optional(),
  reason: z.string().trim().max(240).optional(),
});
export type ApprovalResolverRuleInput = z.infer<typeof approvalResolverRuleInputSchema>;

export interface CapabilityLineageResponse {
  tenantId: string;
  generatedAt: string;
  approverResolverToolRef: string;
  summary: {
    totalModels: number;
    totalUxSurfaces: number;
    totalSelectTools: number;
    totalUpdateTools: number;
    readOnlyFields: number;
    updatableFields: number;
    approvalGatedTools: number;
    pendingApprovals: number;
  };
  entries: CapabilityLineageEntry[];
  llmManifest: LlmUiCapabilityManifest;
  pendingApprovals: Array<{
    id: string;
    status: string;
    riskLevel: string;
    domain: string;
    sfieldToolRef: string;
    recordId: string;
    action: string;
    title: string;
    summary: string;
    payloadDigest: string;
    payload: Record<string, unknown>;
    requester: string;
    dualControl: boolean;
    createdAt: string;
    expiresAt: string;
    decidedBy?: string;
    decidedAt?: string;
    comment?: string;
    executionResult?: {
      summary: string;
      sfieldRunId: string;
      responsePreview?: string;
    };
    resolvedApprover?: ResolvedApprover;
    approvalContext?: Record<string, unknown>;
    resolverTrace?: ApprovalResolverResult;
    slaDeadlineAt?: string;
    escalationHistory?: EscalationEvent[];
    outboundDeliveries?: OutboundApprovalDelivery[];
  }>;
}
