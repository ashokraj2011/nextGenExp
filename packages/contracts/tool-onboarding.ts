import { z } from "zod";
import { domainPackIds } from "./domain-packs";

export const onboardingCategorySchema = z.enum([
  "rest_api",
  "database",
  "salesforce_360",
  "segment_cdp",
  "adobe_aem",
  "mcp_server",
  "custom",
]);
export type OnboardingCategory = z.infer<typeof onboardingCategorySchema>;

export const connectorAuthModeSchema = z.enum([
  "none",
  "api_key",
  "bearer",
  "oauth2_client_credentials",
  "oauth2_jwt_bearer",
  "aws_sigv4",
  "basic",
]);
export type ConnectorAuthMode = z.infer<typeof connectorAuthModeSchema>;

export const connectorAuthConfigSchema = z.object({
  mode: connectorAuthModeSchema,
  vaultSecretId: z.string().trim().max(100).optional(),
  headerName: z.string().trim().max(64).optional(),
  tokenUrl: z.string().trim().max(300).optional(),
  scopes: z.array(z.string().trim().min(1).max(80)).max(12).optional(),
  region: z.string().trim().max(40).optional(),
}).strict();
export type ConnectorAuthConfig = z.infer<typeof connectorAuthConfigSchema>;

export const connectorResiliencePolicySchema = z.object({
  requestsPerMinute: z.number().int().min(1).max(10_000).default(120),
  burst: z.number().int().min(1).max(10_000).default(20),
  maxRetries: z.number().int().min(0).max(5).default(3),
  retryBackoffMs: z.number().int().min(50).max(10_000).default(250),
  retryOnStatuses: z.array(z.number().int().min(400).max(599)).max(8).default([429, 500, 502, 503, 504]),
  timeoutMs: z.number().int().min(500).max(60_000).default(8000),
  circuitFailureThreshold: z.number().int().min(1).max(50).default(5),
  circuitResetTimeoutMs: z.number().int().min(1000).max(300_000).default(30_000),
  idempotencyKeyHeader: z.string().trim().max(64).optional(),
}).strict();
export type ConnectorResiliencePolicy = z.infer<typeof connectorResiliencePolicySchema>;

export const databaseConnectionConfigSchema = z.object({
  engine: z.enum(["postgres", "dynamodb", "snowflake"]),
  host: z.string().trim().max(200).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  database: z.string().trim().max(120).optional(),
  schema: z.string().trim().max(120).optional(),
  warehouse: z.string().trim().max(120).optional(),
  role: z.string().trim().max(120).optional(),
  tableName: z.string().trim().max(120).optional(),
  region: z.string().trim().max(40).optional(),
  readOnlyEnforced: z.boolean().default(true),
}).strict();
export type DatabaseConnectionConfig = z.infer<typeof databaseConnectionConfigSchema>;

export const onboardedToolSpecSchema = z.object({
  toolRef: z.string().trim().min(3).max(120),
  name: z.string().trim().min(2).max(96),
  description: z.string().trim().min(4).max(300),
  effect: z.enum(["read", "write"]),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "QUERY"]).optional(),
  endpoint: z.string().trim().max(300).optional(),
  sqlTemplate: z.string().trim().max(1200).optional(),
  graphqlQuery: z.string().trim().max(1600).optional(),
  inputSchema: z.record(z.string(), z.unknown()),
  outputSchema: z.record(z.string(), z.unknown()),
  readOnlyFields: z.array(z.string().trim().min(1).max(64)).max(32).default([]),
  updatableFields: z.array(z.string().trim().min(1).max(64)).max(32).default([]),
  piiFields: z.array(z.string().trim().min(1).max(64)).max(24).default([]),
  requiresApproval: z.boolean().default(false),
  dualControl: z.boolean().default(false),
  sampleResponse: z.record(z.string(), z.unknown()).optional(),
}).strict();
export type OnboardedToolSpec = z.infer<typeof onboardedToolSpecSchema>;

export const connectorTemplateSchema = z.object({
  templateId: z.string().min(1).max(80),
  category: onboardingCategorySchema,
  categoryLabel: z.string(),
  name: z.string(),
  vendor: z.string(),
  badge: z.string(),
  description: z.string(),
  defaultDomainId: z.enum(domainPackIds),
  defaultBaseUrl: z.string(),
  defaultAuth: connectorAuthConfigSchema,
  defaultResilience: connectorResiliencePolicySchema,
  defaultDatabase: databaseConnectionConfigSchema.optional(),
  defaultTools: z.array(onboardedToolSpecSchema).min(1),
  capabilities: z.array(z.string()),
});
export type ConnectorTemplate = z.infer<typeof connectorTemplateSchema>;

export const onboardConnectorInputSchema = z.object({
  id: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{1,63}$/).optional(),
  templateId: z.string().trim().min(1).max(80),
  category: onboardingCategorySchema,
  domainId: z.enum(domainPackIds).default("wealth"),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(320).optional(),
  baseUrl: z.string().trim().max(400).default(""),
  sandboxMode: z.boolean().default(true),
  auth: connectorAuthConfigSchema,
  /** Optional raw secret stored directly into AES-256-GCM SecretVault (never persisted in entity payload). */
  newSecretKey: z.string().trim().min(2).max(80).optional(),
  newSecretValue: z.string().min(1).max(4096).optional(),
  resilience: connectorResiliencePolicySchema,
  database: databaseConnectionConfigSchema.optional(),
  tools: z.array(onboardedToolSpecSchema).min(1).max(12),
  autoPublishSmassModel: z.boolean().default(true),
  autoExposeSphotonFields: z.boolean().default(true),
}).strict();
export type OnboardConnectorInput = z.infer<typeof onboardConnectorInputSchema>;

export const onboardedConnectorRecordSchema = z.object({
  id: z.string(),
  templateId: z.string(),
  category: onboardingCategorySchema,
  domainId: z.enum(domainPackIds),
  name: z.string(),
  description: z.string(),
  baseUrl: z.string(),
  sandboxMode: z.boolean(),
  auth: connectorAuthConfigSchema,
  resilience: connectorResiliencePolicySchema,
  database: databaseConnectionConfigSchema.optional(),
  tools: z.array(onboardedToolSpecSchema),
  smassModelIds: z.array(z.string()),
  sphotonExposedCount: z.number().int().min(0),
  status: z.enum(["active", "degraded", "paused"]),
  lastTestedAt: z.string().optional(),
  lastTestOk: z.boolean().optional(),
  lastLatencyMs: z.number().optional(),
  updatedBy: z.string(),
  updatedAt: z.string(),
});
export type OnboardedConnectorRecord = z.infer<typeof onboardedConnectorRecordSchema>;

export const parseConnectorSourceInputSchema = z.object({
  sourceKind: z.enum(["curl", "openapi"]),
  rawInput: z.string().trim().min(4).max(120_000),
  sampleResponseJson: z.string().trim().max(60_000).optional(),
  domainId: z.enum(domainPackIds).default("wealth"),
}).strict();
export type ParseConnectorSourceInput = z.infer<typeof parseConnectorSourceInputSchema>;

export const testConnectorInputSchema = z.object({
  connectorId: z.string().trim().min(1).max(80).optional(),
  draft: onboardConnectorInputSchema.optional(),
  toolRef: z.string().trim().min(1).max(120).optional(),
  simulateRateLimit: z.boolean().optional(),
  simulateTransient5xx: z.boolean().optional(),
}).strict();
export type TestConnectorInput = z.infer<typeof testConnectorInputSchema>;

export interface TestConnectorResult {
  ok: boolean;
  mode: "sandbox" | "live";
  connectorName: string;
  toolRef: string;
  httpStatus: number;
  latencyMs: number;
  attempts: number;
  retriesUsed: number;
  rateLimitState: {
    allowed: boolean;
    requestsPerMinute: number;
    burst: number;
    retryAfterMs?: number;
  };
  circuitState: "closed" | "open" | "half_open";
  authSummary: string;
  piiFieldsDetected: string[];
  sampleOutput: Record<string, unknown>;
  message: string;
  testedAt: string;
}

export interface ToolOnboardingView {
  templates: ConnectorTemplate[];
  connectors: Array<
    OnboardedConnectorRecord & {
      circuitState: "closed" | "open" | "half_open";
      rejectedRateLimit: number;
      rejectedCircuit: number;
    }
  >;
  vaultSecretKeys: string[];
  summary: {
    totalTemplates: number;
    onboardedConnectors: number;
    liveTools: number;
    readTools: number;
    writeTools: number;
    approvalGatedTools: number;
    smassModelsLinked: number;
  };
}
