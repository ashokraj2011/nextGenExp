import { z } from "zod";
import { domainPackIds } from "./domain-packs";

export const authEnforcementModeSchema = z.enum(["poc_demo", "enforced"]);
export type AuthEnforcementMode = z.infer<typeof authEnforcementModeSchema>;

export const identityPlaneSchema = z.enum(["workforce_sso", "customer_idp"]);
export type IdentityPlane = z.infer<typeof identityPlaneSchema>;

export const rbacRoleSchema = z.enum([
  "tenant_admin",
  "domain_builder",
  "approver",
  "workspace_user",
  "advisor_obo",
  "customer",
]);
export type RbacRole = z.infer<typeof rbacRoleSchema>;

export const rbacPermissionSchema = z.enum([
  "admin:system_config",
  "admin:identity_vault",
  "admin:models_write",
  "admin:integrations_write",
  "approvals:decide",
  "approvals:escalate",
  "chat:internal_workspace",
  "chat:customer_experience",
  "chat:advisor_obo",
  "governed_update:submit",
]);
export type RbacPermission = z.infer<typeof rbacPermissionSchema>;

export const domainScopeSchema = z.union([z.literal("*"), z.enum(domainPackIds)]);
export type DomainScope = z.infer<typeof domainScopeSchema>;

export const workforceIdpConfigSchema = z.object({
  plane: z.literal("workforce_sso").default("workforce_sso"),
  enabled: z.boolean().default(true),
  provider: z.enum(["okta", "entra_id", "ping", "oidc_generic"]).default("okta"),
  displayName: z.string().trim().min(1).max(80).default("Enterprise Workforce SSO (Okta)"),
  issuer: z.string().trim().min(1).max(240).default("https://corp.okta.com/oauth2/default"),
  clientId: z.string().trim().min(1).max(120).default("cep-workforce-client"),
  audience: z.string().trim().min(1).max(160).default("cep-control-plane"),
  groupClaim: z.string().trim().min(1).max(64).default("groups"),
  jwksUri: z.string().trim().max(240).optional(),
  clientSecretRef: z.string().trim().max(160).optional(),
  allowedWorkspaces: z.array(z.string().trim().min(1)).default([
    "control_plane",
    "recommendations",
    "it_ops",
    "sales_revops",
    "integrations",
    "wealth_advisor_obo",
  ]),
});
export type WorkforceIdpConfig = z.infer<typeof workforceIdpConfigSchema>;

export const customerIdpConfigSchema = z.object({
  plane: z.literal("customer_idp").default("customer_idp"),
  enabled: z.boolean().default(true),
  provider: z.enum(["host_signed_jwt", "auth0", "cognito", "oidc_ciam"]).default("host_signed_jwt"),
  displayName: z.string().trim().min(1).max(80).default("External Customer CIAM / Host JWT"),
  issuer: z.string().trim().min(1).max(240).default("https://wealth-portal.example.bank"),
  audience: z.string().trim().min(1).max(160).default("cep-customer-chat"),
  identifierClaim: z.string().trim().min(1).max(64).default("mid"),
  jwksUri: z.string().trim().max(240).optional(),
  signingSecretRef: z.string().trim().max(160).optional(),
  allowedWorkspaces: z.array(z.string().trim().min(1)).default(["wealth"]),
  forbidControlPlane: z.literal(true).default(true),
  forbidSelfApproval: z.literal(true).default(true),
});
export type CustomerIdpConfig = z.infer<typeof customerIdpConfigSchema>;

export const rbacGroupMappingSchema = z.object({
  id: z.string().trim().min(1).max(64),
  idpGroup: z.string().trim().min(1).max(120),
  description: z.string().trim().max(200).default(""),
  roles: z.array(rbacRoleSchema).min(1).max(6),
  domains: z.array(domainScopeSchema).min(1).max(6),
});
export type RbacGroupMapping = z.infer<typeof rbacGroupMappingSchema>;

export const rbacPolicySchema = z.object({
  defaultWorkforceRoles: z.array(rbacRoleSchema).default(["workspace_user"]),
  allowEmployeeDualBuildAndChat: z.boolean().default(true),
  allowAdvisorOboInCustomerChat: z.boolean().default(true),
  groupMappings: z.array(rbacGroupMappingSchema).max(50),
});
export type RbacPolicy = z.infer<typeof rbacPolicySchema>;

export const secretMetadataSchema = z.object({
  secretKey: z.string().trim().min(1).max(100),
  secretUri: z.string().trim().min(1).max(140),
  label: z.string().trim().min(1).max(120),
  description: z.string().trim().max(240).default(""),
  provider: z.enum(["local_aes256_gcm", "aws_kms", "hashicorp_vault", "gcp_secret_manager"]).default("local_aes256_gcm"),
  maskedPreview: z.string(),
  keyVersion: z.number().int().positive(),
  updatedBy: z.string(),
  updatedAt: z.string(),
});
export type SecretMetadata = z.infer<typeof secretMetadataSchema>;

export const secretUpsertInputSchema = z.object({
  secretKey: z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,80}$/, "Use letters, numbers, underscores, hyphens, or dots."),
  label: z.string().trim().min(1).max(120),
  description: z.string().trim().max(240).optional(),
  plaintextValue: z.string().min(1).max(4096),
});
export type SecretUpsertInput = z.infer<typeof secretUpsertInputSchema>;

export const identitySimulateInputSchema = z.object({
  plane: identityPlaneSchema,
  subject: z.string().trim().min(1).max(120),
  displayName: z.string().trim().min(1).max(120),
  groups: z.array(z.string().trim().min(1).max(120)).default([]),
  identifiers: z.record(z.string(), z.string()).default({}),
  actingFor: z.string().trim().max(120).optional(),
  domainId: z.enum(domainPackIds).optional(),
});
export type IdentitySimulateInput = z.infer<typeof identitySimulateInputSchema>;

export interface AuthenticatedPrincipal {
  plane: IdentityPlane;
  subject: string;
  displayName: string;
  groups: string[];
  roles: RbacRole[];
  domains: DomainScope[];
  identifiers: Record<string, string>;
  actingFor?: string;
  bypassedByPocDemo: boolean;
}

export interface PermissionEvaluation {
  permission: RbacPermission;
  allowedUnderEnforced: boolean;
  allowedNow: boolean;
  reason: string;
}

export interface IdentitySecurityView {
  tenantId: string;
  authMode: AuthEnforcementMode;
  pocDemoActive: boolean;
  productionLockActive: boolean;
  workforceIdp: WorkforceIdpConfig;
  customerIdp: CustomerIdpConfig;
  rbacPolicy: RbacPolicy;
  vaultProvider: "local_aes256_gcm" | "aws_kms" | "hashicorp_vault" | "gcp_secret_manager";
  secrets: SecretMetadata[];
}
