import { z } from "zod";
import { domainPackIds } from "./domain-packs";
import type { AnimatedTimeseriesNode } from "./dynamic-canvas";

const domainPackIdSchema = z.enum(domainPackIds);

/**
 * Governed Saved @Agent Contracts
 *
 * A CustomAgentProfile is a reusable, least-privilege capability bundle persisted in
 * `system_entities` (`kind: "agent_profile"`). Users invoke it in chat via `@handle`
 * (with RBAC audience scoping, tool allowlisting, connector bindings, and write guardrails).
 */

export const agentHandleSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((v) => v.replace(/^@+/, ""))
  .refine((v) => /^[a-z][a-z0-9_-]{1,31}$/.test(v), {
    message: "Handle must be 2–32 chars: lowercase letters, numbers, '-' or '_', starting with a letter.",
  });

export const agentAudienceSchema = z.enum(["customer", "advisor", "operator"]);
export type AgentAudience = z.infer<typeof agentAudienceSchema>;

export const agentGovernanceModeSchema = z.enum(["read_only", "governed_write", "dual_control"]);
export type AgentGovernanceMode = z.infer<typeof agentGovernanceModeSchema>;

export const agentIconKeySchema = z.enum([
  "wealth",
  "crm",
  "analytics",
  "content",
  "ops",
  "shield",
  "spark",
  "globe",
  "code",
]);
export type AgentIconKey = z.infer<typeof agentIconKeySchema>;

export const agentToneSchema = z.enum([
  "emerald",
  "cobalt",
  "amber",
  "sky",
  "azure",
  "teal",
  "rose",
  "violet",
  "slate",
]);
export type AgentTone = z.infer<typeof agentToneSchema>;

export const saveAgentInputSchema = z.object({
  id: z.string().trim().min(2).max(64).optional(),
  handle: agentHandleSchema,
  name: z.string().trim().min(2).max(80),
  tagline: z.string().trim().min(2).max(140).default("Specialized governed assistant"),
  description: z.string().trim().max(500).default(""),
  domainId: domainPackIdSchema.default("wealth"),
  iconKey: agentIconKeySchema.default("spark"),
  tone: agentToneSchema.default("emerald"),
  instructions: z.string().trim().min(4).max(4000),
  audiences: z.array(agentAudienceSchema).min(1).max(3).default(["customer", "advisor", "operator"]),
  governanceMode: agentGovernanceModeSchema.default("read_only"),
  connectorIds: z.array(z.string().trim().min(1).max(80)).max(24).default([]),
  toolRefs: z.array(z.string().trim().min(1).max(120)).max(32).default([]),
  delegateHandles: z.array(agentHandleSchema).max(8).default([]),
  smassModelIds: z.array(z.string().trim().min(1).max(100)).max(24).default([]),
  preferredModel: z.string().trim().max(80).default("default"),
  starterPrompts: z.array(z.string().trim().min(2).max(200)).max(6).default([]),
  enabled: z.boolean().default(true),
});
export type SaveAgentInput = z.infer<typeof saveAgentInputSchema>;

export const customAgentProfileSchema = saveAgentInputSchema.extend({
  id: z.string(),
  builtin: z.boolean().default(false),
  version: z.number().int().positive().default(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  updatedBy: z.string(),
});
export type CustomAgentProfile = z.infer<typeof customAgentProfileSchema>;

/** Lightweight public catalog entry returned to the chat `@` autocomplete picker. */
export interface PublicAgentCatalogItem {
  id: string;
  handle: string;
  name: string;
  tagline: string;
  domainId: z.infer<typeof domainPackIdSchema>;
  iconKey: AgentIconKey;
  tone: AgentTone;
  governanceMode: AgentGovernanceMode;
  audiences: AgentAudience[];
  toolCount: number;
  connectorCount: number;
  starterPrompts: string[];
}

export interface InvokedAgentFact {
  label: string;
  value: string;
  source: string;
}

export interface AgentHandoffStep {
  fromHandle: string;
  toHandle: string;
  toName: string;
  toIconKey: AgentIconKey;
  toTone: AgentTone;
  reason: string;
  toolsUsed: string[];
  summary: string;
  latencyMs: number;
}

/** Structured attribution attached to TurnView whenever a saved `@agent` handles a turn. */
export interface InvokedAgentSummary {
  agentId: string;
  handle: string;
  name: string;
  tagline: string;
  iconKey: AgentIconKey;
  tone: AgentTone;
  domainId: z.infer<typeof domainPackIdSchema>;
  governanceMode: AgentGovernanceMode;
  toolsUsed: string[];
  connectorsUsed: string[];
  verifiedFacts: InvokedAgentFact[];
  handoffTrace?: AgentHandoffStep[];
  animatedChart?: AnimatedTimeseriesNode;
  blockedWriteNotice?: string;
  accessDeniedNotice?: string;
  approvalId?: string;
}

export const testAgentInputSchema = z.object({
  agentId: z.string().trim().min(1).max(80).optional(),
  draft: saveAgentInputSchema.optional(),
  prompt: z.string().trim().min(1).max(1000),
  personaId: z.string().trim().max(64).default("demo-learner"),
  audience: agentAudienceSchema.default("operator"),
});
export type TestAgentInput = z.infer<typeof testAgentInputSchema>;

export interface TestAgentResult {
  ok: boolean;
  replyText: string;
  invokedAgent: InvokedAgentSummary;
  latencyMs: number;
}

export interface AgentStudioView {
  agents: CustomAgentProfile[];
  availableConnectors: Array<{
    id: string;
    name: string;
    category: string;
    domainId: string;
    toolRefs: string[];
  }>;
  availableTools: Array<{
    toolRef: string;
    label: string;
    effect: "read" | "write";
    category: string;
  }>;
  summary: {
    totalAgents: number;
    enabledAgents: number;
    customerFacingAgents: number;
    readOnlyAgents: number;
    governedWriteAgents: number;
    boundConnectorLinks: number;
  };
}
