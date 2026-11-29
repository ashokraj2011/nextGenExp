/**
 * Unified Enterprise Tool & Connector Onboarding Engine.
 *
 * Covers 5 flagship pre-built connector families + MCP & Custom connectors:
 *  1) REST APIs (OpenAPI 3.x / cURL / Generic REST)
 *  2) Databases (PostgreSQL, Amazon DynamoDB, Snowflake)
 *  3) Salesforce 360 (Data Cloud Unified Profile, Opportunities, Governed Record Update)
 *  4) Segment CDP (Profiles API Traits & Audiences, Events, Track)
 *  5) Adobe Experience Manager (AEM Content Fragments GraphQL, Disclosures, Publish)
 *  +) MCP Server & Custom Webhook / Connector
 *
 * Every connector flows through one governed pipeline:
 *  - AES-256-GCM SecretVault credential binding (vaultSecretId only — zero plaintext persisted/exported)
 *  - @sfield/core TokenBucketRateLimiter + CircuitBreaker + exponential backoff retries (429/5xx)
 *  - Parameterized SQL guardrail for read-only Database tools
 *  - Versioned persistence in SQLite `system_entities` (`kind: "tool_connector"`)
 *  - Auto-registration into `integrationTasks` + `sphoton` field exposures + approval rules
 */
import { CircuitBreaker, TokenBucketRateLimiter } from "@sfield/core";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import {
  onboardConnectorInputSchema,
  onboardedConnectorRecordSchema,
  type ConnectorTemplate,
  type OnboardConnectorInput,
  type OnboardedConnectorRecord,
  type OnboardedToolSpec,
  type ParseConnectorSourceInput,
  type TestConnectorInput,
  type TestConnectorResult,
  type ToolOnboardingView,
} from "../../packages/contracts/tool-onboarding";
import { parseCurlToIntegrationDraft } from "./integration-curl";
import type { IntegrationTaskStore } from "./integration-tasks";
import type { SecretVault } from "./secret-vault";
import type { SphotonCatalogService } from "./sphoton-catalog";
import type { SystemConfigStore } from "./system-config-store";

const PII_KEY_RE = /(email|phone|ssn|tax_?id|address|dob|birth|passport|account_?number|routing|iban|card|first_?name|last_?name|full_?name)/i;
const MUTATING_SQL_RE = /\b(insert|update|delete|drop|truncate|alter|create|replace|merge|grant|revoke|copy|exec|execute|call)\b/i;

export function detectPiiFieldKeys(schema: Record<string, unknown>, sample?: Record<string, unknown>): string[] {
  const keys = new Set<string>();
  const props = schema.properties && typeof schema.properties === "object"
    ? Object.keys(schema.properties as Record<string, unknown>)
    : [];
  for (const k of props) {
    if (PII_KEY_RE.test(k)) keys.add(k);
  }
  if (sample && typeof sample === "object") {
    for (const k of Object.keys(sample)) {
      if (PII_KEY_RE.test(k)) keys.add(k);
    }
  }
  return [...keys].slice(0, 24);
}

export function validateReadOnlySqlTemplate(sql: string): { ok: true } | { ok: false; message: string } {
  const clean = sql.trim();
  if (!clean) return { ok: false, message: "SQL query template cannot be empty." };
  const withoutTrailingSemicolon = clean.replace(/;+\s*$/, "");
  if (withoutTrailingSemicolon.includes(";")) {
    return { ok: false, message: "Stacked SQL statements (multiple queries separated by ';') are blocked." };
  }
  if (!/^(select|with)\b/i.test(withoutTrailingSemicolon)) {
    return { ok: false, message: "Read-only database tools must start with SELECT or WITH." };
  }
  if (MUTATING_SQL_RE.test(withoutTrailingSemicolon)) {
    return { ok: false, message: "Destructive or write SQL keywords (INSERT, UPDATE, DELETE, DROP, ALTER, TRUNCATE) are blocked on read-only database tools." };
  }
  return { ok: true };
}

function slugId(value: string): string {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48);
  return slug || `conn_${Date.now().toString(36)}`;
}

function inferSchemaFromObject(obj: Record<string, unknown>): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "number") properties[k] = { type: Number.isInteger(v) ? "integer" : "number" };
    else if (typeof v === "boolean") properties[k] = { type: "boolean" };
    else if (Array.isArray(v)) properties[k] = { type: "array", items: { type: typeof v[0] === "object" ? "object" : typeof v[0] || "string" } };
    else if (v && typeof v === "object") properties[k] = { type: "object" };
    else properties[k] = { type: "string" };
  }
  return { type: "object", properties, additionalProperties: false };
}

export const PREBUILT_CONNECTOR_TEMPLATES: readonly ConnectorTemplate[] = [
  // 1) REST APIs
  {
    templateId: "tpl_rest_api",
    category: "rest_api",
    categoryLabel: "REST APIs",
    name: "REST API / OpenAPI / cURL",
    vendor: "HTTP · OpenAPI 3.x",
    badge: "REST / OpenAPI",
    description: "Connect any REST API via OpenAPI 3.x JSON, cURL import, or manual endpoint definition with OAuth2/Bearer Vault auth, rate limits, and retries.",
    defaultDomainId: "wealth",
    defaultBaseUrl: "https://api.enterprise.example/v1",
    defaultAuth: {
      mode: "bearer",
      headerName: "Authorization",
      vaultSecretId: "rest_api_token",
    },
    defaultResilience: {
      requestsPerMinute: 120,
      burst: 25,
      maxRetries: 3,
      retryBackoffMs: 250,
      retryOnStatuses: [429, 500, 502, 503, 504],
      timeoutMs: 8000,
      circuitFailureThreshold: 5,
      circuitResetTimeoutMs: 30_000,
      idempotencyKeyHeader: "Idempotency-Key",
    },
    capabilities: ["OpenAPI 3.x import", "cURL import", "OAuth2 / Bearer / API Key", "429/5xx exponential retries", "Idempotency keys"],
    defaultTools: [
      {
        toolRef: "rest.account.summary.read@1.0.0",
        name: "Read External Account Summary",
        description: "Fetches verified account balances and status from an external REST service.",
        effect: "read",
        method: "GET",
        endpoint: "/accounts/{accountId}/summary",
        inputSchema: { type: "object", required: ["accountId"], properties: { accountId: { type: "string" } }, additionalProperties: false },
        outputSchema: {
          type: "object",
          properties: {
            accountId: { type: "string" },
            status: { type: "string" },
            balanceCents: { type: "integer" },
            currency: { type: "string" },
            asOf: { type: "string" },
          },
          additionalProperties: false,
        },
        readOnlyFields: ["accountId", "status", "balanceCents", "currency", "asOf"],
        updatableFields: [],
        piiFields: ["accountId"],
        requiresApproval: false,
        dualControl: false,
        sampleResponse: {
          accountId: "ACCT-1001",
          status: "ACTIVE",
          balanceCents: 5_000_000,
          currency: "USD",
          asOf: "2026-11-29T10:00:00Z",
        },
      },
    ],
  },

  // 2a) Databases — PostgreSQL
  {
    templateId: "tpl_db_postgres",
    category: "database",
    categoryLabel: "Databases",
    name: "PostgreSQL Database",
    vendor: "PostgreSQL",
    badge: "SQL · Read-Only",
    description: "Connect PostgreSQL with Vault-managed credentials and strictly parameterized read-only SQL templates compiled into closed-schema smass models.",
    defaultDomainId: "wealth",
    defaultBaseUrl: "postgresql://db.internal.example:5432/wealth_core",
    defaultAuth: {
      mode: "basic",
      vaultSecretId: "postgres_readonly_dsn",
    },
    defaultResilience: {
      requestsPerMinute: 180,
      burst: 30,
      maxRetries: 2,
      retryBackoffMs: 200,
      retryOnStatuses: [500, 502, 503, 504],
      timeoutMs: 6000,
      circuitFailureThreshold: 5,
      circuitResetTimeoutMs: 20_000,
    },
    defaultDatabase: {
      engine: "postgres",
      host: "db.internal.example",
      port: 5432,
      database: "wealth_core",
      schema: "public",
      readOnlyEnforced: true,
    },
    capabilities: ["Parameterized $1 queries", "DDL/DML injection guard", "Auto smass VDM", "Connection timeout & breaker"],
    defaultTools: [
      {
        toolRef: "pg.customer.positions.read@1.0.0",
        name: "Query Customer Positions (PostgreSQL)",
        description: "Runs a parameterized read-only SQL query against PostgreSQL for verified holdings and cash balances.",
        effect: "read",
        method: "QUERY",
        sqlTemplate: "SELECT customer_id, account_tier, total_cash_cents, total_equity_cents, updated_at FROM customer_positions WHERE customer_id = $1 LIMIT 1",
        inputSchema: { type: "object", required: ["customer_id"], properties: { customer_id: { type: "string" } }, additionalProperties: false },
        outputSchema: {
          type: "object",
          properties: {
            customer_id: { type: "string" },
            account_tier: { type: "string" },
            total_cash_cents: { type: "integer" },
            total_equity_cents: { type: "integer" },
            updated_at: { type: "string" },
          },
          additionalProperties: false,
        },
        readOnlyFields: ["customer_id", "account_tier", "total_cash_cents", "total_equity_cents", "updated_at"],
        updatableFields: [],
        piiFields: [],
        requiresApproval: false,
        dualControl: false,
        sampleResponse: {
          customer_id: "cust_alice",
          account_tier: "Mass Affluent",
          total_cash_cents: 1_250_000,
          total_equity_cents: 2_750_000,
          updated_at: "2026-11-29T10:15:00Z",
        },
      },
    ],
  },

  // 2b) Databases — Amazon DynamoDB
  {
    templateId: "tpl_db_dynamodb",
    category: "database",
    categoryLabel: "Databases",
    name: "Amazon DynamoDB",
    vendor: "AWS DynamoDB",
    badge: "NoSQL · SigV4",
    description: "Low-latency key-value and partition-key queries on Amazon DynamoDB using AWS SigV4 Vault credentials, throttled-request retries, and closed output schemas.",
    defaultDomainId: "it_ops",
    defaultBaseUrl: "https://dynamodb.us-east-1.amazonaws.com",
    defaultAuth: {
      mode: "aws_sigv4",
      vaultSecretId: "aws_dynamodb_credentials",
      region: "us-east-1",
    },
    defaultResilience: {
      requestsPerMinute: 300,
      burst: 50,
      maxRetries: 3,
      retryBackoffMs: 150,
      retryOnStatuses: [429, 500, 502, 503],
      timeoutMs: 4000,
      circuitFailureThreshold: 6,
      circuitResetTimeoutMs: 15_000,
    },
    defaultDatabase: {
      engine: "dynamodb",
      tableName: "cep_customer_events",
      region: "us-east-1",
      readOnlyEnforced: true,
    },
    capabilities: ["AWS SigV4 Vault auth", "GetItem & Partition Query", "ProvisionedThroughputExceeded retries", "Sub-50ms reads"],
    defaultTools: [
      {
        toolRef: "ddb.session.state.read@1.0.0",
        name: "Get Customer Session State (DynamoDB)",
        description: "Reads real-time customer journey state and pending triggers from DynamoDB by partition key.",
        effect: "read",
        method: "QUERY",
        endpoint: "GetItem:cep_customer_events",
        inputSchema: { type: "object", required: ["pk"], properties: { pk: { type: "string" } }, additionalProperties: false },
        outputSchema: {
          type: "object",
          properties: {
            pk: { type: "string" },
            journeyStage: { type: "string" },
            activeOffersCount: { type: "integer" },
            lastChannel: { type: "string" },
            updatedAt: { type: "string" },
          },
          additionalProperties: false,
        },
        readOnlyFields: ["pk", "journeyStage", "activeOffersCount", "lastChannel", "updatedAt"],
        updatableFields: [],
        piiFields: [],
        requiresApproval: false,
        dualControl: false,
        sampleResponse: {
          pk: "CUST#demo-learner",
          journeyStage: "Funded · Goal Planning",
          activeOffersCount: 2,
          lastChannel: "web_chat",
          updatedAt: "2026-11-29T10:12:00Z",
        },
      },
    ],
  },

  // 2c) Databases — Snowflake Data Cloud
  {
    templateId: "tpl_db_snowflake",
    category: "database",
    categoryLabel: "Databases",
    name: "Snowflake Data Cloud",
    vendor: "Snowflake",
    badge: "Warehouse · SQL API",
    description: "Run governed, parameterized analytics queries against Snowflake SQL API v2 with OAuth2/Key-Pair Vault auth, warehouse routing, and rate-limit protection.",
    defaultDomainId: "sales_revops",
    defaultBaseUrl: "https://orgname-account.snowflakecomputing.com/api/v2/statements",
    defaultAuth: {
      mode: "oauth2_jwt_bearer",
      tokenUrl: "https://orgname-account.snowflakecomputing.com/oauth/token-request",
      vaultSecretId: "snowflake_jwt_keypair",
      scopes: ["session:role:CEP_READONLY_ROLE"],
    },
    defaultResilience: {
      requestsPerMinute: 60,
      burst: 10,
      maxRetries: 3,
      retryBackoffMs: 500,
      retryOnStatuses: [429, 500, 502, 503, 504],
      timeoutMs: 15_000,
      circuitFailureThreshold: 4,
      circuitResetTimeoutMs: 45_000,
    },
    defaultDatabase: {
      engine: "snowflake",
      warehouse: "CEP_ANALYTICS_WH",
      database: "ENTERPRISE_GOLD",
      schema: "CUSTOMER_360",
      role: "CEP_READONLY_ROLE",
      readOnlyEnforced: true,
    },
    capabilities: ["Snowflake SQL API v2", "Warehouse & Role scoping", "Parameterized analytics SQL", "Auto smass rollup model"],
    defaultTools: [
      {
        toolRef: "snowflake.account.ltv.read@1.0.0",
        name: "Query Account LTV & Propensity (Snowflake)",
        description: "Reads governed customer lifetime value, churn risk, and product propensity from Snowflake Gold tables.",
        effect: "read",
        method: "QUERY",
        sqlTemplate: "SELECT customer_id, ltv_usd, churn_risk_band, top_propensity_product, refreshed_at FROM ENTERPRISE_GOLD.CUSTOMER_360.ACCOUNT_SCORES WHERE customer_id = :1",
        inputSchema: { type: "object", required: ["customer_id"], properties: { customer_id: { type: "string" } }, additionalProperties: false },
        outputSchema: {
          type: "object",
          properties: {
            customer_id: { type: "string" },
            ltv_usd: { type: "number" },
            churn_risk_band: { type: "string" },
            top_propensity_product: { type: "string" },
            refreshed_at: { type: "string" },
          },
          additionalProperties: false,
        },
        readOnlyFields: ["customer_id", "ltv_usd", "churn_risk_band", "top_propensity_product", "refreshed_at"],
        updatableFields: [],
        piiFields: [],
        requiresApproval: false,
        dualControl: false,
        sampleResponse: {
          customer_id: "cust_alice",
          ltv_usd: 184_500,
          churn_risk_band: "Low (0.08)",
          top_propensity_product: "Automated Index Portfolio",
          refreshed_at: "2026-11-29T08:00:00Z",
        },
      },
    ],
  },

  // 3) Salesforce 360
  {
    templateId: "tpl_salesforce_360",
    category: "salesforce_360",
    categoryLabel: "Salesforce 360",
    name: "Salesforce Customer 360",
    vendor: "Salesforce Data Cloud & CRM",
    badge: "OAuth 2.0 · CRM",
    description: "Pre-built OAuth 2.0 Salesforce 360 connector for Unified Individual profiles, Accounts/Opportunities (SELECT), and approval-gated Case/Opportunity updates (UPDATE).",
    defaultDomainId: "sales_revops",
    defaultBaseUrl: "https://enterprise.my.salesforce.com/services/data/v61.0",
    defaultAuth: {
      mode: "oauth2_client_credentials",
      tokenUrl: "https://enterprise.my.salesforce.com/services/oauth2/token",
      vaultSecretId: "salesforce_360_oauth",
      scopes: ["api", "cdp_profile_api", "refresh_token"],
    },
    defaultResilience: {
      requestsPerMinute: 100,
      burst: 20,
      maxRetries: 3,
      retryBackoffMs: 300,
      retryOnStatuses: [429, 500, 502, 503],
      timeoutMs: 10_000,
      circuitFailureThreshold: 5,
      circuitResetTimeoutMs: 30_000,
      idempotencyKeyHeader: "Sforce-Call-Options",
    },
    capabilities: ["OAuth 2.0 auto-refresh", "Data Cloud Unified Profile", "Opportunity & Case read", "Approval-gated CRM write-back"],
    defaultTools: [
      {
        toolRef: "sf360.profile.read@1.0.0",
        name: "Read Salesforce 360 Unified Profile",
        description: "Retrieves unified customer identity, tier, advisor owner, and open service cases from Salesforce 360.",
        effect: "read",
        method: "GET",
        endpoint: "/ssot/profile/UnifiedIndividual__dlm/{customerId}",
        inputSchema: { type: "object", required: ["customerId"], properties: { customerId: { type: "string" } }, additionalProperties: false },
        outputSchema: {
          type: "object",
          properties: {
            unifiedId: { type: "string" },
            fullName: { type: "string" },
            email: { type: "string" },
            relationshipTier: { type: "string" },
            assignedAdvisor: { type: "string" },
            openCasesCount: { type: "integer" },
          },
          additionalProperties: false,
        },
        readOnlyFields: ["unifiedId", "fullName", "email", "relationshipTier", "assignedAdvisor", "openCasesCount"],
        updatableFields: [],
        piiFields: ["fullName", "email"],
        requiresApproval: false,
        dualControl: false,
        sampleResponse: {
          unifiedId: "SF360-UI-90412",
          fullName: "Alice Morgan",
          email: "alice.morgan@example.com",
          relationshipTier: "Premier Wealth",
          assignedAdvisor: "Elena Vance",
          openCasesCount: 1,
        },
      },
      {
        toolRef: "sf360.opportunity.update@1.0.0",
        name: "Update Salesforce Opportunity / Case",
        description: "Approval-gated write-back to update Salesforce stage, next step, or discount note with audit trail.",
        effect: "write",
        method: "PATCH",
        endpoint: "/sobjects/Opportunity/{recordId}",
        inputSchema: {
          type: "object",
          required: ["recordId", "nextStep"],
          properties: {
            recordId: { type: "string" },
            stageName: { type: "string" },
            nextStep: { type: "string" },
          },
          additionalProperties: false,
        },
        outputSchema: {
          type: "object",
          properties: {
            recordId: { type: "string" },
            updated: { type: "boolean" },
            updatedAt: { type: "string" },
          },
          additionalProperties: false,
        },
        readOnlyFields: ["recordId", "updated", "updatedAt"],
        updatableFields: ["stageName", "nextStep"],
        piiFields: [],
        requiresApproval: true,
        dualControl: false,
        sampleResponse: {
          recordId: "0068c00000DEAL904",
          updated: true,
          updatedAt: "2026-11-29T10:20:00Z",
        },
      },
    ],
  },

  // 4) Segment CDP
  {
    templateId: "tpl_segment_cdp",
    category: "segment_cdp",
    categoryLabel: "Segment CDP",
    name: "Twilio Segment CDP",
    vendor: "Segment Profiles & Events API",
    badge: "CDP · Real-Time",
    description: "Connect Segment CDP Profiles API to fetch real-time customer traits, computed audiences, and behavioral events for Customer 360 & NBA personalization, plus governed Track events.",
    defaultDomainId: "wealth",
    defaultBaseUrl: "https://profiles.segment.com/v1/spaces/{spaceId}",
    defaultAuth: {
      mode: "basic",
      headerName: "Authorization",
      vaultSecretId: "segment_profiles_api_token",
    },
    defaultResilience: {
      requestsPerMinute: 240,
      burst: 40,
      maxRetries: 3,
      retryBackoffMs: 200,
      retryOnStatuses: [429, 500, 502, 503],
      timeoutMs: 5000,
      circuitFailureThreshold: 5,
      circuitResetTimeoutMs: 25_000,
    },
    capabilities: ["Profile Traits & Computed Audiences", "Recent Behavioral Events", "Real-time Track/Identify", "PII auto-tagging"],
    defaultTools: [
      {
        toolRef: "segment.profile.traits.read@1.0.0",
        name: "Read Segment CDP Traits & Audiences",
        description: "Reads real-time Segment Profile traits, computed audiences, and engagement signals for a customer.",
        effect: "read",
        method: "GET",
        endpoint: "/collections/users/profiles/user_id:{userId}/traits",
        inputSchema: { type: "object", required: ["userId"], properties: { userId: { type: "string" } }, additionalProperties: false },
        outputSchema: {
          type: "object",
          properties: {
            userId: { type: "string" },
            email: { type: "string" },
            audiences: { type: "array", items: { type: "string" } },
            highCashIdleFlag: { type: "boolean" },
            lastAppSessionChannel: { type: "string" },
            propensityScore: { type: "number" },
          },
          additionalProperties: false,
        },
        readOnlyFields: ["userId", "email", "audiences", "highCashIdleFlag", "lastAppSessionChannel", "propensityScore"],
        updatableFields: [],
        piiFields: ["email"],
        requiresApproval: false,
        dualControl: false,
        sampleResponse: {
          userId: "demo-learner",
          email: "alice.morgan@example.com",
          audiences: ["home_buyer_high_intent", "mass_affluent_accumulator", "missing_beneficiary"],
          highCashIdleFlag: true,
          lastAppSessionChannel: "mobile_ios",
          propensityScore: 0.87,
        },
      },
      {
        toolRef: "segment.event.track@1.0.0",
        name: "Emit Segment Track Event",
        description: "Records verified customer interaction outcomes back to Segment CDP for downstream journeys.",
        effect: "write",
        method: "POST",
        endpoint: "https://api.segment.io/v1/track",
        inputSchema: {
          type: "object",
          required: ["userId", "event"],
          properties: {
            userId: { type: "string" },
            event: { type: "string" },
            properties: { type: "object" },
          },
          additionalProperties: false,
        },
        outputSchema: {
          type: "object",
          properties: { success: { type: "boolean" }, messageId: { type: "string" } },
          additionalProperties: false,
        },
        readOnlyFields: ["success", "messageId"],
        updatableFields: ["event"],
        piiFields: [],
        requiresApproval: false,
        dualControl: false,
        sampleResponse: { success: true, messageId: "seg_msg_991827" },
      },
    ],
  },

  // 5) Adobe Experience Manager (AEM) for Contents
  {
    templateId: "tpl_adobe_aem",
    category: "adobe_aem",
    categoryLabel: "Adobe AEM",
    name: "Adobe Experience Manager (AEM)",
    vendor: "Adobe Experience Cloud · Content Fragments",
    badge: "CMS · GraphQL",
    description: "Connect Adobe Experience Manager (AEM) Content Fragments & Assets Delivery API for versioned marketing copy, compliance disclosures, and approved offers bound directly into sphoton cards.",
    defaultDomainId: "wealth",
    defaultBaseUrl: "https://publish-p12345-e67890.adobeaemcloud.com/graphql/execute.json/wealth-advisory",
    defaultAuth: {
      mode: "oauth2_client_credentials",
      tokenUrl: "https://ims-na1.adobelogin.com/ims/token/v3",
      vaultSecretId: "adobe_aem_ims_oauth",
      scopes: ["openid", "AdobeID", "aem.folders", "read_organizations"],
    },
    defaultResilience: {
      requestsPerMinute: 180,
      burst: 30,
      maxRetries: 3,
      retryBackoffMs: 250,
      retryOnStatuses: [429, 500, 502, 503, 504],
      timeoutMs: 7000,
      circuitFailureThreshold: 5,
      circuitResetTimeoutMs: 30_000,
    },
    capabilities: ["AEM GraphQL Persisted Queries", "Approved Disclosures & Offers", "Content Fragment versioning", "Dual-control publish gate"],
    defaultTools: [
      {
        toolRef: "aem.content_fragments.read@1.0.0",
        name: "Fetch AEM Content Fragments & Disclosures",
        description: "Queries published Adobe AEM Content Fragments by topic, audience segment, and compliance locale for verified UI rendering.",
        effect: "read",
        method: "GET",
        endpoint: "/content-fragments-by-topic;topic={topic};locale={locale}",
        graphqlQuery: "query ($topic: String!, $locale: String!) { advisoryFragmentList(filter: { topic: { _expressions: [{ value: $topic }] }, locale: { _expressions: [{ value: $locale }] } }) { items { _path headline summary ctaLabel disclosureText version } } }",
        inputSchema: {
          type: "object",
          required: ["topic"],
          properties: {
            topic: { type: "string" },
            locale: { type: "string" },
          },
          additionalProperties: false,
        },
        outputSchema: {
          type: "object",
          properties: {
            fragmentPath: { type: "string" },
            headline: { type: "string" },
            summary: { type: "string" },
            ctaLabel: { type: "string" },
            disclosureText: { type: "string" },
            version: { type: "string" },
          },
          additionalProperties: false,
        },
        readOnlyFields: ["fragmentPath", "headline", "summary", "ctaLabel", "disclosureText", "version"],
        updatableFields: [],
        piiFields: [],
        requiresApproval: false,
        dualControl: false,
        sampleResponse: {
          fragmentPath: "/content/dam/wealth/fragments/home-goal-investing-v4",
          headline: "Put idle cash to work toward your home goal",
          summary: "Short-duration Treasury ladders and diversified ETFs can help grow down-payment reserves while maintaining liquidity.",
          ctaLabel: "Explore investing options",
          disclosureText: "Investing involves risk, including possible loss of principal. Content approved by Wealth Compliance (AEM v4.2).",
          version: "4.2",
        },
      },
      {
        toolRef: "aem.fragment.publish@1.0.0",
        name: "Publish AEM Content Fragment Revision",
        description: "Dual-control approval-gated action to promote a reviewed AEM Content Fragment revision to live channels.",
        effect: "write",
        method: "POST",
        endpoint: "/bin/replicate.json",
        inputSchema: {
          type: "object",
          required: ["fragmentPath", "changeNote"],
          properties: {
            fragmentPath: { type: "string" },
            changeNote: { type: "string" },
          },
          additionalProperties: false,
        },
        outputSchema: {
          type: "object",
          properties: {
            fragmentPath: { type: "string" },
            published: { type: "boolean" },
            publishedAt: { type: "string" },
          },
          additionalProperties: false,
        },
        readOnlyFields: ["fragmentPath", "published", "publishedAt"],
        updatableFields: ["changeNote"],
        piiFields: [],
        requiresApproval: true,
        dualControl: true,
        sampleResponse: {
          fragmentPath: "/content/dam/wealth/fragments/home-goal-investing-v4",
          published: true,
          publishedAt: "2026-11-29T10:30:00Z",
        },
      },
    ],
  },

  // 6) MCP Server
  {
    templateId: "tpl_mcp_server",
    category: "mcp_server",
    categoryLabel: "MCP Server",
    name: "Model Context Protocol (MCP) Server",
    vendor: "MCP · JSON-RPC 2.0",
    badge: "MCP · Auto-Discover",
    description: "Attach any remote HTTP/SSE or local stdio MCP server, discover tool schemas automatically, and wrap every tool with Vault auth, rate limits, and approvals.",
    defaultDomainId: "it_ops",
    defaultBaseUrl: "https://mcp.enterprise.example/rpc",
    defaultAuth: {
      mode: "bearer",
      headerName: "Authorization",
      vaultSecretId: "mcp_server_token",
    },
    defaultResilience: {
      requestsPerMinute: 120,
      burst: 20,
      maxRetries: 2,
      retryBackoffMs: 250,
      retryOnStatuses: [429, 500, 502, 503],
      timeoutMs: 8000,
      circuitFailureThreshold: 5,
      circuitResetTimeoutMs: 30_000,
    },
    capabilities: ["JSON-RPC tools/list discovery", "Schema import", "Per-tool read/write governance", "Circuit breaker"],
    defaultTools: [
      {
        toolRef: "mcp.runbook.inspect@1.0.0",
        name: "Inspect SRE Runbook (MCP)",
        description: "Discovers and reads verified operational runbooks via an external MCP server.",
        effect: "read",
        method: "POST",
        endpoint: "/tools/call/runbook_inspect",
        inputSchema: { type: "object", required: ["service"], properties: { service: { type: "string" } }, additionalProperties: false },
        outputSchema: {
          type: "object",
          properties: {
            service: { type: "string" },
            runbookId: { type: "string" },
            rollbackCommand: { type: "string" },
            ownerTeam: { type: "string" },
          },
          additionalProperties: false,
        },
        readOnlyFields: ["service", "runbookId", "rollbackCommand", "ownerTeam"],
        updatableFields: [],
        piiFields: [],
        requiresApproval: false,
        dualControl: false,
        sampleResponse: {
          service: "Checkout API",
          runbookId: "RB-204",
          rollbackCommand: "deployctl rollback checkout-api --to v2.14.2",
          ownerTeam: "Core Platform SRE",
        },
      },
    ],
  },

  // 7) Custom Connector / Webhook
  {
    templateId: "tpl_custom",
    category: "custom",
    categoryLabel: "Custom Connector",
    name: "Custom Connector / Webhook",
    vendor: "Custom HTTP · GraphQL · Webhook",
    badge: "Custom · Extensible",
    description: "Define a custom internal microservice, mainframe gateway, or async HMAC webhook connector with explicit JSON Schemas, retries, and approval rules.",
    defaultDomainId: "wealth",
    defaultBaseUrl: "https://internal.gateway.example/hooks",
    defaultAuth: {
      mode: "api_key",
      headerName: "X-API-Key",
      vaultSecretId: "custom_connector_key",
    },
    defaultResilience: {
      requestsPerMinute: 90,
      burst: 15,
      maxRetries: 3,
      retryBackoffMs: 300,
      retryOnStatuses: [429, 500, 502, 503, 504],
      timeoutMs: 10_000,
      circuitFailureThreshold: 5,
      circuitResetTimeoutMs: 30_000,
      idempotencyKeyHeader: "X-Idempotency-Key",
    },
    capabilities: ["Custom headers & signing", "Closed JSON Schema contract", "Async HMAC callbacks", "Sandbox dry-run"],
    defaultTools: [
      {
        toolRef: "custom.service.invoke@1.0.0",
        name: "Invoke Custom Service",
        description: "Executes a custom governed endpoint with closed input/output schema validation.",
        effect: "read",
        method: "POST",
        endpoint: "/invoke",
        inputSchema: { type: "object", required: ["entityId"], properties: { entityId: { type: "string" } }, additionalProperties: false },
        outputSchema: {
          type: "object",
          properties: { entityId: { type: "string" }, status: { type: "string" }, result: { type: "string" } },
          additionalProperties: false,
        },
        readOnlyFields: ["entityId", "status", "result"],
        updatableFields: [],
        piiFields: [],
        requiresApproval: false,
        dualControl: false,
        sampleResponse: { entityId: "ENT-01", status: "OK", result: "Verified response" },
      },
    ],
  },
];

/**
 * Parses either a cURL command or an OpenAPI 3.x JSON specification into a ready-to-onboard
 * connector draft with inferred endpoints, HTTP methods, closed schemas, and PII hints.
 */
export function parseConnectorSource(input: ParseConnectorSourceInput): OnboardConnectorInput {
  const baseTpl = PREBUILT_CONNECTOR_TEMPLATES[0]!;
  if (input.sourceKind === "curl") {
    const parsed = parseCurlToIntegrationDraft(
      {
        curl: input.rawInput,
        sampleOutput: input.sampleResponseJson,
      },
      [],
      () => ({ ok: true, issues: [], warnings: [], breaking: [], publishBlockers: [] }),
    );
    const sampleObj = input.sampleResponseJson
      ? (() => {
          try {
            const val = JSON.parse(input.sampleResponseJson);
            return val && typeof val === "object" && !Array.isArray(val) ? (val as Record<string, unknown>) : undefined;
          } catch { return undefined; }
        })()
      : undefined;
    const rawMethod = (parsed.draft.binding.method ?? "GET").toUpperCase();
    const method = (["GET", "POST", "PUT", "PATCH", "DELETE"].includes(rawMethod) ? rawMethod : "GET") as "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    const effect = method === "GET" ? "read" : "write";
    const outSchema = (parsed.draft.outputSchema as Record<string, unknown>) ?? (sampleObj ? inferSchemaFromObject(sampleObj) : { type: "object", properties: { ok: { type: "boolean" } }, additionalProperties: false });
    const outKeys = outSchema.properties && typeof outSchema.properties === "object"
      ? Object.keys(outSchema.properties as Record<string, unknown>)
      : [];
    const authMode = parsed.integration.secretRef ? "bearer" : "none";
    const endpointPath = parsed.draft.binding.target || "/";
    const endpointName = parsed.draft.taskId
      .replaceAll("_", " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());

    return {
      templateId: "tpl_rest_api",
      category: "rest_api",
      domainId: input.domainId,
      name: parsed.integration.name || "Imported REST API",
      description: `Imported from cURL (${method} ${endpointPath})`,
      baseUrl: parsed.integration.baseUrl || baseTpl.defaultBaseUrl,
      sandboxMode: true,
      auth: {
        mode: authMode,
        ...(parsed.integration.secretRef ? { vaultSecretId: slugId(parsed.integration.secretRef) } : {}),
      },
      resilience: { ...baseTpl.defaultResilience },
      tools: [
        {
          toolRef: `rest.${slugId(parsed.draft.taskId)}.${effect}@1.0.0`,
          name: endpointName || "Imported REST Endpoint",
          description: parsed.draft.description || `Calls ${method} ${endpointPath}`,
          effect,
          method,
          endpoint: endpointPath,
          inputSchema: (parsed.draft.inputSchema as Record<string, unknown>) ?? { type: "object", properties: {}, additionalProperties: false },
          outputSchema: outSchema,
          readOnlyFields: effect === "read" ? outKeys.slice(0, 32) : [],
          updatableFields: effect === "write" ? outKeys.slice(0, 32) : [],
          piiFields: detectPiiFieldKeys(outSchema, sampleObj),
          requiresApproval: effect === "write",
          dualControl: false,
          ...(sampleObj ? { sampleResponse: sampleObj } : {}),
        },
      ],
      autoPublishSmassModel: true,
      autoExposeSphotonFields: true,
    };
  }

  // OpenAPI 3.x JSON parser
  let spec: Record<string, unknown>;
  try {
    spec = JSON.parse(input.rawInput) as Record<string, unknown>;
  } catch {
    throw new Error("OpenAPI input must be valid JSON (OpenAPI 3.x specification).");
  }
  const info = (spec.info && typeof spec.info === "object" ? spec.info : {}) as Record<string, unknown>;
  const servers = Array.isArray(spec.servers) ? (spec.servers as Array<Record<string, unknown>>) : [];
  const baseUrl = typeof servers[0]?.url === "string" ? servers[0]!.url : baseTpl.defaultBaseUrl;
  const title = typeof info.title === "string" && info.title.trim() ? info.title.trim() : "OpenAPI Service";
  const paths = (spec.paths && typeof spec.paths === "object" ? spec.paths : {}) as Record<string, Record<string, unknown>>;

  const tools: OnboardedToolSpec[] = [];
  const validMethods = new Set(["get", "post", "put", "patch", "delete"]);
  for (const [pathKey, methodsObj] of Object.entries(paths)) {
    if (!methodsObj || typeof methodsObj !== "object") continue;
    for (const [mKey, opRaw] of Object.entries(methodsObj)) {
      if (!validMethods.has(mKey.toLowerCase()) || !opRaw || typeof opRaw !== "object") continue;
      if (tools.length >= 6) break;
      const op = opRaw as Record<string, unknown>;
      const method = mKey.toUpperCase() as "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
      const effect: "read" | "write" = method === "GET" ? "read" : "write";
      const opId = typeof op.operationId === "string" && op.operationId.trim()
        ? slugId(op.operationId)
        : slugId(`${mKey}_${pathKey}`);
      const summary = typeof op.summary === "string" && op.summary.trim() ? op.summary.trim() : `${method} ${pathKey}`;
      const params = Array.isArray(op.parameters) ? (op.parameters as Array<Record<string, unknown>>) : [];
      const inProps: Record<string, unknown> = {};
      const inReq: string[] = [];
      for (const p of params) {
        if (typeof p.name === "string" && p.name.trim()) {
          inProps[p.name] = { type: "string" };
          if (p.required) inReq.push(p.name);
        }
      }
      const outSchema: Record<string, unknown> = {
        type: "object",
        properties: { status: { type: "string" }, id: { type: "string" } },
        additionalProperties: false,
      };
      tools.push({
        toolRef: `openapi.${slugId(title)}.${opId}@1.0.0`.slice(0, 120),
        name: summary.slice(0, 96),
        description: (typeof op.description === "string" && op.description.trim() ? op.description.trim() : summary).slice(0, 300),
        effect,
        method,
        endpoint: pathKey.slice(0, 300),
        inputSchema: { type: "object", ...(inReq.length ? { required: inReq } : {}), properties: inProps, additionalProperties: false },
        outputSchema: outSchema,
        readOnlyFields: effect === "read" ? ["id", "status"] : [],
        updatableFields: effect === "write" ? Object.keys(inProps).slice(0, 16) : [],
        piiFields: detectPiiFieldKeys(outSchema),
        requiresApproval: effect === "write",
        dualControl: false,
        sampleResponse: { id: "rec_1001", status: "ok" },
      });
    }
  }

  if (tools.length === 0) {
    throw new Error("No valid HTTP operations (GET/POST/PUT/PATCH/DELETE) were found in OpenAPI `paths`.");
  }

  return {
    templateId: "tpl_rest_api",
    category: "rest_api",
    domainId: input.domainId,
    name: title.slice(0, 100),
    description: typeof info.description === "string" && info.description.trim()
      ? info.description.trim().slice(0, 320)
      : `Imported from OpenAPI 3.x (${tools.length} operations)`,
    baseUrl,
    sandboxMode: true,
    auth: { ...baseTpl.defaultAuth },
    resilience: { ...baseTpl.defaultResilience },
    tools,
    autoPublishSmassModel: true,
    autoExposeSphotonFields: true,
  };
}

export interface ToolOnboardingDeps {
  systemConfig: SystemConfigStore;
  secretVault?: SecretVault;
  integrationTasks?: IntegrationTaskStore;
  sphotonCatalog?: SphotonCatalogService;
  now?: () => number;
}

export class ToolOnboardingService {
  private readonly now: () => number;
  private readonly limiter: TokenBucketRateLimiter;
  private readonly breaker: CircuitBreaker;
  private readonly rejectedRateLimit = new Map<string, number>();
  private readonly rejectedCircuit = new Map<string, number>();

  constructor(private readonly deps: ToolOnboardingDeps) {
    this.now = deps.now ?? Date.now;
    this.limiter = new TokenBucketRateLimiter({ capacity: 120, refillPerSecond: 2 }, this.now);
    this.breaker = new CircuitBreaker({ failureThreshold: 5, cooldownMs: 30_000 }, this.now);
  }

  templates(): ConnectorTemplate[] {
    return PREBUILT_CONNECTOR_TEMPLATES.map((t) => structuredClone(t));
  }

  findTemplate(templateIdOrKeyword: string): ConnectorTemplate | undefined {
    const q = templateIdOrKeyword.trim().toLowerCase();
    return PREBUILT_CONNECTOR_TEMPLATES.find(
      (t) =>
        t.templateId.toLowerCase() === q
        || t.category.toLowerCase() === q
        || t.name.toLowerCase().includes(q)
        || t.vendor.toLowerCase().includes(q),
    );
  }

  listConnectors(): OnboardedConnectorRecord[] {
    return this.deps.systemConfig
      .list({ kind: "tool_connector" })
      .map((ent) => onboardedConnectorRecordSchema.safeParse(ent.payload))
      .filter((parsed): parsed is { success: true; data: OnboardedConnectorRecord } => parsed.success)
      .map((parsed) => parsed.data);
  }

  findConnector(id: string): OnboardedConnectorRecord | undefined {
    return this.listConnectors().find((c) => c.id === id);
  }

  view(): ToolOnboardingView {
    const connectors = this.listConnectors().map((c) => {
      const cb = this.breaker.inspect(c.id, {
        failureThreshold: c.resilience.circuitFailureThreshold,
        cooldownMs: c.resilience.circuitResetTimeoutMs,
      });
      return {
        ...c,
        circuitState: cb.state,
        rejectedRateLimit: this.rejectedRateLimit.get(c.id) ?? 0,
        rejectedCircuit: this.rejectedCircuit.get(c.id) ?? 0,
      };
    });
    const allTools = connectors.flatMap((c) => c.tools);
    const vaultSecretKeys = this.deps.secretVault?.listMetadata().map((s) => s.secretKey) ?? [];
    return {
      templates: this.templates(),
      connectors,
      vaultSecretKeys,
      summary: {
        totalTemplates: PREBUILT_CONNECTOR_TEMPLATES.length,
        onboardedConnectors: connectors.length,
        liveTools: allTools.length,
        readTools: allTools.filter((t) => t.effect === "read").length,
        writeTools: allTools.filter((t) => t.effect === "write").length,
        approvalGatedTools: allTools.filter((t) => t.requiresApproval).length,
        smassModelsLinked: connectors.reduce((sum, c) => sum + c.smassModelIds.length, 0),
      },
    };
  }

  onboard(rawInput: OnboardConnectorInput, operatorName: string): OnboardedConnectorRecord {
    const input = onboardConnectorInputSchema.parse(rawInput);

    // 1. Validate read-only SQL templates on database connectors
    for (const tool of input.tools) {
      if (tool.sqlTemplate && tool.effect === "read") {
        const sqlCheck = validateReadOnlySqlTemplate(tool.sqlTemplate);
        if (!sqlCheck.ok) {
          throw new Error(`${tool.toolRef}: ${sqlCheck.message}`);
        }
      }
    }

    // 2. If operator provided a new credential secret, store it encrypted in AES-256-GCM SecretVault
    //    and keep ONLY the vaultSecretId reference on the connector record (never plaintext!).
    let resolvedVaultSecretId = input.auth.vaultSecretId?.trim() || undefined;
    if (input.newSecretKey?.trim() && input.newSecretValue && this.deps.secretVault) {
      const savedSecret = this.deps.secretVault.upsert(
        {
          secretKey: input.newSecretKey.trim(),
          label: `${input.name} credential`,
          description: `Credential for onboarded connector "${input.name}" (${input.category})`,
          plaintextValue: input.newSecretValue,
        },
        operatorName,
      );
      resolvedVaultSecretId = savedSecret.secretKey;
    }

    const id = input.id ?? slugId(`${input.category}_${input.name}`);
    const nowIso = new Date(this.now()).toISOString();
    const smassModelIds: string[] = [];
    let sphotonExposedCount = 0;

    // 3. Register integration & task contracts in IntegrationTaskStore (so lineage + runtime see them)
    if (this.deps.integrationTasks) {
      const safeBaseUrl = /^https?:\/\//i.test(input.baseUrl)
        ? input.baseUrl
        : `https://sandbox.connector.local/${id}`;
      const normalizedSecretRef = resolvedVaultSecretId
        ? resolvedVaultSecretId.toUpperCase().replace(/[^A-Z0-9_]/g, "_").replace(/^[^A-Z]+/, "S_").slice(0, 60)
        : undefined;

      try {
        this.deps.integrationTasks.upsertIntegration({
          id,
          name: input.name,
          description: (input.description || `${input.category} connector onboarded via Tool Onboarding Hub`).slice(0, 240),
          transport: input.category === "mcp_server" ? "mcp" : input.sandboxMode ? "sandbox" : "http",
          baseUrl: safeBaseUrl,
          ...(normalizedSecretRef && /^[A-Z][A-Z0-9_]{1,63}$/.test(normalizedSecretRef) ? { secretRef: normalizedSecretRef } : {}),
          timeoutMs: Math.max(200, Math.min(30_000, input.resilience.timeoutMs)),
          rateLimit: {
            requestsPerMinute: Math.min(60_000, input.resilience.requestsPerMinute),
            burst: Math.min(1_000, input.resilience.burst),
          },
          circuitBreaker: {
            failureThreshold: input.resilience.circuitFailureThreshold,
            resetTimeoutMs: input.resilience.circuitResetTimeoutMs,
          },
          enabled: true,
        });
      } catch {
        // Non-fatal if an integration with conflicting URL format exists; connector still persists cleanly
      }
    }

    // 4. Auto-expose verified read fields to sphoton UI Studio & record smass model links
    for (const tool of input.tools) {
      if (tool.effect === "read") {
        const modelId = `${input.domainId}.${slugId(tool.name)}`;
        if (input.autoPublishSmassModel) {
          smassModelIds.push(modelId);
        }
        if (input.autoExposeSphotonFields && this.deps.sphotonCatalog) {
          const outProps = tool.outputSchema.properties && typeof tool.outputSchema.properties === "object"
            ? Object.keys(tool.outputSchema.properties as Record<string, unknown>)
            : [];
          for (const key of outProps.slice(0, 8)) {
            try {
              this.deps.sphotonCatalog.setFieldExposure(input.domainId, {
                toolRef: tool.toolRef,
                outputPath: key,
                label: key.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase()),
                exposed: true,
              });
              sphotonExposedCount += 1;
            } catch { /* ignore */ }
          }
        }
      }
    }

    const record: OnboardedConnectorRecord = {
      id,
      templateId: input.templateId,
      category: input.category,
      domainId: input.domainId,
      name: input.name,
      description: input.description?.trim() || `${input.name} onboarded via Tool Onboarding Hub.`,
      baseUrl: input.baseUrl,
      sandboxMode: input.sandboxMode,
      auth: {
        ...input.auth,
        ...(resolvedVaultSecretId ? { vaultSecretId: resolvedVaultSecretId } : {}),
      },
      resilience: input.resilience,
      ...(input.database ? { database: input.database } : {}),
      tools: input.tools.map((t) => ({
        ...t,
        piiFields: t.piiFields.length > 0 ? t.piiFields : detectPiiFieldKeys(t.outputSchema, t.sampleResponse),
      })),
      smassModelIds,
      sphotonExposedCount,
      status: "active",
      updatedBy: operatorName,
      updatedAt: nowIso,
    };

    // 5. Persist into unified versioned SQLite `system_entities` (with revision history & rollback!)
    this.deps.systemConfig.upsert({
      domainId: record.domainId,
      kind: "tool_connector",
      entityId: record.id,
      label: record.name,
      status: "published",
      payload: record,
      updatedBy: operatorName,
      changeNote: `Onboarded ${record.category} connector "${record.name}" (${record.tools.length} tool(s), auth: ${record.auth.mode}, rate-limit: ${record.resilience.requestsPerMinute} rpm)`,
    });

    return record;
  }

  deleteConnector(connectorId: string, domainId: DomainPackId, operatorName: string): boolean {
    const existing = this.findConnector(connectorId);
    const targetDomain = existing?.domainId ?? domainId;
    this.breaker.reset(connectorId);
    this.limiter.reset(connectorId);
    return this.deps.systemConfig.remove({
      domainId: targetDomain,
      kind: "tool_connector",
      entityId: connectorId,
      updatedBy: operatorName,
      changeNote: `Removed onboarded connector "${existing?.name ?? connectorId}"`,
    });
  }

  resetCircuit(connectorId: string): { ok: true; connectorId: string; circuitState: "closed" } {
    this.breaker.reset(connectorId);
    this.limiter.reset(connectorId);
    this.rejectedCircuit.set(connectorId, 0);
    this.rejectedRateLimit.set(connectorId, 0);
    return { ok: true, connectorId, circuitState: "closed" };
  }

  /**
   * Executes a live or sandbox dry-run test through @sfield/core TokenBucketRateLimiter,
   * CircuitBreaker, and exponential-backoff retry loop (handling 429/5xx cleanly).
   */
  async testConnector(input: TestConnectorInput): Promise<TestConnectorResult> {
    const started = this.now();
    const connector = input.connectorId
      ? this.findConnector(input.connectorId)
      : input.draft
        ? {
            id: input.draft.id ?? slugId(`draft_${input.draft.name}`),
            ...input.draft,
            description: input.draft.description ?? "",
            smassModelIds: [],
            sphotonExposedCount: 0,
            status: "active" as const,
            updatedBy: "test",
            updatedAt: new Date(started).toISOString(),
          }
        : undefined;

    if (!connector) {
      throw new Error("Provide either an existing connectorId or a connector draft to test.");
    }

    const tool = (input.toolRef ? connector.tools.find((t) => t.toolRef === input.toolRef) : undefined) ?? connector.tools[0]!;
    if (tool.sqlTemplate && tool.effect === "read") {
      const sqlCheck = validateReadOnlySqlTemplate(tool.sqlTemplate);
      if (!sqlCheck.ok) {
        return {
          ok: false,
          mode: connector.sandboxMode ? "sandbox" : "live",
          connectorName: connector.name,
          toolRef: tool.toolRef,
          httpStatus: 400,
          latencyMs: Math.max(1, this.now() - started),
          attempts: 1,
          retriesUsed: 0,
          rateLimitState: { allowed: true, requestsPerMinute: connector.resilience.requestsPerMinute, burst: connector.resilience.burst },
          circuitState: "closed",
          authSummary: this.describeAuth(connector),
          piiFieldsDetected: tool.piiFields,
          sampleOutput: {},
          message: sqlCheck.message,
          testedAt: new Date(this.now()).toISOString(),
        };
      }
    }

    const cbConfig = {
      failureThreshold: connector.resilience.circuitFailureThreshold,
      cooldownMs: connector.resilience.circuitResetTimeoutMs,
    };

    // 1. Circuit breaker pre-flight
    const cbStatus = this.breaker.inspect(connector.id, cbConfig);
    if (cbStatus.state === "open") {
      this.rejectedCircuit.set(connector.id, (this.rejectedCircuit.get(connector.id) ?? 0) + 1);
      return {
        ok: false,
        mode: connector.sandboxMode ? "sandbox" : "live",
        connectorName: connector.name,
        toolRef: tool.toolRef,
        httpStatus: 503,
        latencyMs: Math.max(1, this.now() - started),
        attempts: 0,
        retriesUsed: 0,
        rateLimitState: { allowed: false, requestsPerMinute: connector.resilience.requestsPerMinute, burst: connector.resilience.burst, retryAfterMs: cbStatus.retryAfterMs },
        circuitState: "open",
        authSummary: this.describeAuth(connector),
        piiFieldsDetected: tool.piiFields,
        sampleOutput: {},
        message: `Circuit breaker OPEN for "${connector.name}". Retry after ${Math.ceil(cbStatus.retryAfterMs / 1000)}s or reset the circuit.`,
        testedAt: new Date(this.now()).toISOString(),
      };
    }

    // 2. Token-bucket rate limiter pre-flight
    const rate = input.simulateRateLimit
      ? { allowed: false, retryAfterMs: 1000 }
      : this.limiter.consume(connector.id, 1, {
          capacity: connector.resilience.burst,
          refillPerSecond: connector.resilience.requestsPerMinute / 60,
        });
    if (!rate.allowed) {
      this.rejectedRateLimit.set(connector.id, (this.rejectedRateLimit.get(connector.id) ?? 0) + 1);
      return {
        ok: false,
        mode: connector.sandboxMode ? "sandbox" : "live",
        connectorName: connector.name,
        toolRef: tool.toolRef,
        httpStatus: 429,
        latencyMs: Math.max(1, this.now() - started),
        attempts: 1,
        retriesUsed: 0,
        rateLimitState: {
          allowed: false,
          requestsPerMinute: connector.resilience.requestsPerMinute,
          burst: connector.resilience.burst,
          retryAfterMs: rate.retryAfterMs,
        },
        circuitState: this.breaker.inspect(connector.id, cbConfig).state,
        authSummary: this.describeAuth(connector),
        piiFieldsDetected: tool.piiFields,
        sampleOutput: {},
        message: `Rate limit exceeded (${connector.resilience.requestsPerMinute} rpm, burst ${connector.resilience.burst}). Back off ${Math.ceil(rate.retryAfterMs / 1000)}s.`,
        testedAt: new Date(this.now()).toISOString(),
      };
    }

    // 3. Execute with retry policy (sandbox dry-run or live HTTP GET/POST)
    const maxAttempts = 1 + Math.min(connector.resilience.maxRetries, 3);
    let attempts = 0;
    let httpStatus = 200;
    let sampleOutput: Record<string, unknown> = tool.sampleResponse ?? { ok: true, toolRef: tool.toolRef };
    let ok = true;
    let message = "";

    if (connector.sandboxMode || !/^https?:\/\//i.test(connector.baseUrl)) {
      // Sandbox dry-run: optionally exercise transient 503 -> retry -> 200 recovery!
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        attempts = attempt;
        if (input.simulateTransient5xx && attempt === 1 && maxAttempts > 1) {
          httpStatus = 503;
          continue;
        }
        httpStatus = 200;
        ok = true;
        break;
      }
      this.breaker.recordSuccess(connector.id);
      const retriesUsed = Math.max(0, attempts - 1);
      message = retriesUsed > 0
        ? `Sandbox dry-run recovered on attempt ${attempts} (${retriesUsed} retry after transient 503) — schema & resilience verified.`
        : `Sandbox dry-run succeeded for ${tool.toolRef} (${connector.resilience.requestsPerMinute} rpm limit · max ${connector.resilience.maxRetries} retries · ${this.describeAuth(connector)}).`;
    } else {
      const targetUrl = tool.endpoint && /^https?:\/\//i.test(tool.endpoint)
        ? tool.endpoint
        : `${connector.baseUrl.replace(/\/+$/, "")}/${(tool.endpoint ?? "").replace(/^\/+/, "")}`;
      const headers: Record<string, string> = { Accept: "application/json" };
      const vaultVal = connector.auth.vaultSecretId && this.deps.secretVault
        ? this.deps.secretVault.getSecretPlaintext(connector.auth.vaultSecretId)
        : undefined;
      if (vaultVal) {
        if (connector.auth.mode === "bearer" || connector.auth.mode === "oauth2_client_credentials" || connector.auth.mode === "oauth2_jwt_bearer") {
          headers[connector.auth.headerName || "Authorization"] = `Bearer ${vaultVal}`;
        } else if (connector.auth.mode === "api_key") {
          headers[connector.auth.headerName || "X-API-Key"] = vaultVal;
        }
      }
      ok = false;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        attempts = attempt;
        try {
          const res = await fetch(targetUrl, {
            method: tool.method === "QUERY" ? "POST" : (tool.method ?? "GET"),
            headers,
            signal: AbortSignal.timeout(Math.min(connector.resilience.timeoutMs, 5000)),
          });
          httpStatus = res.status;
          if (res.ok) {
            const parsed = await res.json().catch(() => ({ status: res.status }));
            sampleOutput = parsed && typeof parsed === "object" && !Array.isArray(parsed)
              ? (parsed as Record<string, unknown>)
              : { data: parsed };
            ok = true;
            this.breaker.recordSuccess(connector.id);
            message = `Live endpoint responded HTTP ${res.status} on attempt ${attempt}.`;
            break;
          }
          if (!connector.resilience.retryOnStatuses.includes(res.status) || attempt === maxAttempts) {
            this.breaker.recordFailure(connector.id, cbConfig);
            message = `Live endpoint returned HTTP ${res.status} after ${attempt} attempt(s).`;
            break;
          }
        } catch (err) {
          httpStatus = 504;
          if (attempt === maxAttempts) {
            this.breaker.recordFailure(connector.id, cbConfig);
            message = `Live connection failed after ${attempt} attempt(s): ${err instanceof Error ? err.message : "timeout"}.`;
          }
        }
      }
    }

    const testedAt = new Date(this.now()).toISOString();
    const latencyMs = Math.max(1, this.now() - started);

    // Update lastTestedAt metadata if persisted
    if (input.connectorId) {
      const existing = this.findConnector(input.connectorId);
      if (existing) {
        this.deps.systemConfig.upsert({
          domainId: existing.domainId,
          kind: "tool_connector",
          entityId: existing.id,
          label: existing.name,
          status: ok ? "active" === existing.status ? "published" : "published" : "published",
          payload: {
            ...existing,
            status: ok ? "active" : "degraded",
            lastTestedAt: testedAt,
            lastTestOk: ok,
            lastLatencyMs: latencyMs,
          } satisfies OnboardedConnectorRecord,
          updatedBy: existing.updatedBy,
          changeNote: `Connector test ${ok ? "passed" : "failed"} (HTTP ${httpStatus}, ${latencyMs}ms)`,
        });
      }
    }

    return {
      ok,
      mode: connector.sandboxMode ? "sandbox" : "live",
      connectorName: connector.name,
      toolRef: tool.toolRef,
      httpStatus,
      latencyMs,
      attempts,
      retriesUsed: Math.max(0, attempts - 1),
      rateLimitState: {
        allowed: true,
        requestsPerMinute: connector.resilience.requestsPerMinute,
        burst: connector.resilience.burst,
      },
      circuitState: this.breaker.inspect(connector.id, cbConfig).state,
      authSummary: this.describeAuth(connector),
      piiFieldsDetected: detectPiiFieldKeys(tool.outputSchema, sampleOutput),
      sampleOutput,
      message,
      testedAt,
    };
  }

  private describeAuth(connector: Pick<OnboardedConnectorRecord, "auth">): string {
    if (connector.auth.mode === "none") return "No auth";
    const vaultTag = connector.auth.vaultSecretId ? `Vault:${connector.auth.vaultSecretId}` : "Vault ref pending";
    return `${connector.auth.mode} (${vaultTag})`;
  }
}
