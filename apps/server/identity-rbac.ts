/**
 * Dual-Plane Enterprise Identity (`workforce_sso` + `customer_idp`), RBAC Policy Engine,
 * and 1-Click `poc_demo` <-> `enforced` Mode Switch.
 *
 * Design:
 * - Plane A (`workforce_sso`): Employees via Enterprise SSO (Okta / Entra ID / Ping).
 *   The same employee can hold BOTH `domain_builder` AND `workspace_user` roles (e.g.
 *   building & using the self-service Recommendation platform, IT Ops, RevOps, or Advisor OBO).
 * - Plane B (`customer_idp`): External end-customers (e.g. Wealth clients via CIAM or Host
 *   Portal signed JWT). Strictly isolated from `/admin/*` and unable to approve gated writes.
 * - POC Demo Mode (`authMode: "poc_demo"`): Switches OFF all enforcement for instant demos,
 *   while still letting operators run the live Enterprise Access Simulator to verify policies.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import {
  authEnforcementModeSchema,
  customerIdpConfigSchema,
  identitySimulateInputSchema,
  rbacPermissionSchema,
  rbacPolicySchema,
  workforceIdpConfigSchema,
  type AuthenticatedPrincipal,
  type AuthEnforcementMode,
  type CustomerIdpConfig,
  type DomainScope,
  type IdentitySecurityView,
  type IdentitySimulateInput,
  type PermissionEvaluation,
  type RbacPermission,
  type RbacPolicy,
  type RbacRole,
  type WorkforceIdpConfig,
} from "../../packages/contracts/identity-vault";
import type { SecretVault } from "./secret-vault";
import type { SystemConfigStore } from "./system-config-store";

const ALL_PERMISSIONS = rbacPermissionSchema.options;

const ROLE_PERMISSIONS: Record<RbacRole, ReadonlySet<RbacPermission>> = {
  tenant_admin: new Set<RbacPermission>(ALL_PERMISSIONS),
  domain_builder: new Set<RbacPermission>([
    "admin:models_write",
    "admin:integrations_write",
    "chat:internal_workspace",
    "governed_update:submit",
  ]),
  approver: new Set<RbacPermission>([
    "approvals:decide",
    "approvals:escalate",
    "chat:internal_workspace",
  ]),
  workspace_user: new Set<RbacPermission>([
    "chat:internal_workspace",
    "governed_update:submit",
  ]),
  advisor_obo: new Set<RbacPermission>([
    "chat:internal_workspace",
    "chat:customer_experience",
    "chat:advisor_obo",
    "governed_update:submit",
  ]),
  customer: new Set<RbacPermission>([
    "chat:customer_experience",
    "governed_update:submit",
  ]),
};

export const DEFAULT_WORKFORCE_IDP: WorkforceIdpConfig = workforceIdpConfigSchema.parse({});
export const DEFAULT_CUSTOMER_IDP: CustomerIdpConfig = customerIdpConfigSchema.parse({});
export const DEFAULT_RBAC_POLICY: RbacPolicy = rbacPolicySchema.parse({
  defaultWorkforceRoles: ["workspace_user"],
  allowEmployeeDualBuildAndChat: true,
  allowAdvisorOboInCustomerChat: true,
  groupMappings: [
    {
      id: "grp_platform_admins",
      idpGroup: "okta:platform-admins",
      description: "Full Control Plane, Identity/Vault, and Tenant Promotion access",
      roles: ["tenant_admin"],
      domains: ["*"],
    },
    {
      id: "grp_pzn_builders",
      idpGroup: "okta:pzn-builders",
      description: "Employees who BOTH configure AND use Self-Service Recommendations, IT Ops, & RevOps chat",
      roles: ["domain_builder", "workspace_user"],
      domains: ["wealth", "it_ops", "sales_revops"],
    },
    {
      id: "grp_compliance_approvers",
      idpGroup: "okta:wealth-compliance",
      description: "Workforce approvers who decide & escalate gated customer or internal updates",
      roles: ["approver"],
      domains: ["*"],
    },
    {
      id: "grp_wealth_advisors",
      idpGroup: "okta:wealth-advisors",
      description: "Workforce advisors assisting external Wealth customers via On-Behalf-Of (actingFor)",
      roles: ["advisor_obo", "workspace_user"],
      domains: ["wealth"],
    },
  ],
});

interface SignedIdentityJwtPayload {
  plane: "workforce_sso" | "customer_idp";
  sub: string;
  name: string;
  tenantId: string;
  groups: string[];
  identifiers: Record<string, string>;
  actingFor?: string;
  exp: number;
}

export class IdentityRbacService {
  private readonly signingKey: string;
  private authMode: AuthEnforcementMode;
  private workforceIdp: WorkforceIdpConfig;
  private customerIdp: CustomerIdpConfig;
  private rbacPolicy: RbacPolicy;

  constructor(
    private readonly systemConfig: SystemConfigStore,
    private readonly vault: SecretVault,
    options?: { defaultMode?: AuthEnforcementMode; signingKey?: string },
  ) {
    this.signingKey = options?.signingKey || process.env.PZN_IDENTITY_SIGNING_KEY || randomBytes(24).toString("hex");
    const defaultMode: AuthEnforcementMode =
      options?.defaultMode ??
      (process.env.NODE_ENV === "production" && process.env.PZN_ALLOW_POC_DEMO !== "true" ? "enforced" : "poc_demo");
    this.authMode = defaultMode;
    this.workforceIdp = DEFAULT_WORKFORCE_IDP;
    this.customerIdp = DEFAULT_CUSTOMER_IDP;
    this.rbacPolicy = DEFAULT_RBAC_POLICY;
    this.bootstrapFromSystemConfig(defaultMode);
  }

  private bootstrapFromSystemConfig(defaultMode: AuthEnforcementMode) {
    const storedMode = this.systemConfig.get("tenant", "auth_mode", "default");
    if (storedMode && storedMode.payload && typeof storedMode.payload === "object") {
      const parsed = authEnforcementModeSchema.safeParse((storedMode.payload as { mode?: unknown }).mode);
      if (parsed.success) this.authMode = parsed.data;
    } else {
      this.systemConfig.upsert({
        domainId: "tenant",
        kind: "auth_mode",
        entityId: "default",
        label: "Auth Enforcement Mode",
        status: "published",
        payload: { mode: defaultMode },
        updatedBy: "system",
        changeNote: `Initialized auth mode (${defaultMode})`,
      });
    }

    const storedWorkforce = this.systemConfig.get("tenant", "identity_provider", "workforce_sso");
    if (storedWorkforce) {
      const parsed = workforceIdpConfigSchema.safeParse(storedWorkforce.payload);
      if (parsed.success) this.workforceIdp = parsed.data;
    } else {
      this.systemConfig.upsert({
        domainId: "tenant",
        kind: "identity_provider",
        entityId: "workforce_sso",
        label: this.workforceIdp.displayName,
        status: "published",
        payload: this.workforceIdp,
        updatedBy: "system",
        changeNote: "Initialized Workforce SSO plane config",
      });
    }

    const storedCustomer = this.systemConfig.get("tenant", "identity_provider", "customer_idp");
    if (storedCustomer) {
      const parsed = customerIdpConfigSchema.safeParse(storedCustomer.payload);
      if (parsed.success) this.customerIdp = parsed.data;
    } else {
      this.systemConfig.upsert({
        domainId: "tenant",
        kind: "identity_provider",
        entityId: "customer_idp",
        label: this.customerIdp.displayName,
        status: "published",
        payload: this.customerIdp,
        updatedBy: "system",
        changeNote: "Initialized External Customer CIAM / Host JWT plane config",
      });
    }

    const storedRbac = this.systemConfig.get("tenant", "rbac_policy", "default");
    if (storedRbac) {
      const parsed = rbacPolicySchema.safeParse(storedRbac.payload);
      if (parsed.success) this.rbacPolicy = parsed.data;
    } else {
      this.systemConfig.upsert({
        domainId: "tenant",
        kind: "rbac_policy",
        entityId: "default",
        label: "Tenant RBAC Group Mappings",
        status: "published",
        payload: this.rbacPolicy,
        updatedBy: "system",
        changeNote: "Initialized dual-plane RBAC group mappings",
      });
    }
  }

  reloadFromSystemConfig(): void {
    const storedMode = this.systemConfig.get("tenant", "auth_mode", "default");
    if (storedMode?.payload && typeof storedMode.payload === "object") {
      const parsed = authEnforcementModeSchema.safeParse((storedMode.payload as { mode?: unknown }).mode);
      if (parsed.success) this.authMode = parsed.data;
    }
    const storedWorkforce = this.systemConfig.get("tenant", "identity_provider", "workforce_sso");
    if (storedWorkforce) {
      const parsed = workforceIdpConfigSchema.safeParse(storedWorkforce.payload);
      if (parsed.success) this.workforceIdp = parsed.data;
    }
    const storedCustomer = this.systemConfig.get("tenant", "identity_provider", "customer_idp");
    if (storedCustomer) {
      const parsed = customerIdpConfigSchema.safeParse(storedCustomer.payload);
      if (parsed.success) this.customerIdp = parsed.data;
    }
    const storedRbac = this.systemConfig.get("tenant", "rbac_policy", "default");
    if (storedRbac) {
      const parsed = rbacPolicySchema.safeParse(storedRbac.payload);
      if (parsed.success) this.rbacPolicy = parsed.data;
    }
  }

  getAuthMode(): AuthEnforcementMode {
    return this.authMode;
  }

  isPocDemoMode(): boolean {
    return this.authMode === "poc_demo";
  }

  setAuthMode(mode: AuthEnforcementMode, updatedBy = "operator"): IdentitySecurityView {
    const parsed = authEnforcementModeSchema.parse(mode);
    if (parsed === "poc_demo" && process.env.NODE_ENV === "production" && process.env.PZN_ALLOW_POC_DEMO !== "true") {
      throw new Error("POC Demo Mode is disabled in NODE_ENV=production unless PZN_ALLOW_POC_DEMO=true is explicitly set.");
    }
    this.authMode = parsed;
    this.systemConfig.upsert({
      domainId: "tenant",
      kind: "auth_mode",
      entityId: "default",
      label: "Auth Enforcement Mode",
      status: "published",
      payload: { mode: parsed },
      updatedBy,
      changeNote: parsed === "poc_demo"
        ? "Switched OFF auth & RBAC enforcement (POC Demo Mode)"
        : "Switched ON strict dual-plane SSO/CIAM + RBAC enforcement",
    });
    return this.view();
  }

  saveWorkforceIdp(raw: unknown, updatedBy = "operator"): IdentitySecurityView {
    const next = workforceIdpConfigSchema.parse(raw);
    this.workforceIdp = next;
    this.systemConfig.upsert({
      domainId: "tenant",
      kind: "identity_provider",
      entityId: "workforce_sso",
      label: next.displayName,
      status: "published",
      payload: next,
      updatedBy,
      changeNote: `Updated Workforce SSO provider (${next.provider})`,
    });
    return this.view();
  }

  saveCustomerIdp(raw: unknown, updatedBy = "operator"): IdentitySecurityView {
    const next = customerIdpConfigSchema.parse(raw);
    this.customerIdp = next;
    this.systemConfig.upsert({
      domainId: "tenant",
      kind: "identity_provider",
      entityId: "customer_idp",
      label: next.displayName,
      status: "published",
      payload: next,
      updatedBy,
      changeNote: `Updated Customer CIAM / Host JWT provider (${next.provider})`,
    });
    return this.view();
  }

  saveRbacPolicy(raw: unknown, updatedBy = "operator"): IdentitySecurityView {
    const next = rbacPolicySchema.parse(raw);
    this.rbacPolicy = next;
    this.systemConfig.upsert({
      domainId: "tenant",
      kind: "rbac_policy",
      entityId: "default",
      label: "Tenant RBAC Group Mappings",
      status: "published",
      payload: next,
      updatedBy,
      changeNote: `Updated RBAC policy (${next.groupMappings.length} group mappings)`,
    });
    return this.view();
  }

  view(): IdentitySecurityView {
    return {
      tenantId: this.systemConfig.tenantId,
      authMode: this.authMode,
      pocDemoActive: this.authMode === "poc_demo",
      productionLockActive: process.env.NODE_ENV === "production" && process.env.PZN_ALLOW_POC_DEMO !== "true",
      workforceIdp: this.workforceIdp,
      customerIdp: this.customerIdp,
      rbacPolicy: this.rbacPolicy,
      vaultProvider: this.vault.provider,
      secrets: this.vault.listMetadata(),
    };
  }

  /** Resolves roles and domain scopes for a principal from either plane. */
  resolvePrincipal(input: {
    plane: "workforce_sso" | "customer_idp";
    subject: string;
    displayName: string;
    groups?: string[];
    identifiers?: Record<string, string>;
    actingFor?: string;
  }): AuthenticatedPrincipal {
    const groups = input.groups ?? [];
    if (input.plane === "customer_idp") {
      // Plane B hard invariant: external customers ONLY ever receive the `customer` role and customer workspaces!
      return {
        plane: "customer_idp",
        subject: input.subject,
        displayName: input.displayName,
        groups: [],
        roles: ["customer"],
        domains: ["wealth"],
        identifiers: input.identifiers ?? {},
        bypassedByPocDemo: this.authMode === "poc_demo",
      };
    }

    const roleSet = new Set<RbacRole>();
    const domainSet = new Set<DomainScope>();
    const lowerGroups = new Set(groups.map((g) => g.toLowerCase()));
    for (const mapping of this.rbacPolicy.groupMappings) {
      if (lowerGroups.has(mapping.idpGroup.toLowerCase())) {
        for (const r of mapping.roles) roleSet.add(r);
        for (const d of mapping.domains) domainSet.add(d);
      }
    }
    if (roleSet.size === 0) {
      for (const r of this.rbacPolicy.defaultWorkforceRoles) roleSet.add(r);
      domainSet.add("*");
    }
    // If employee dual build+chat is enabled and they have domain_builder, also ensure workspace_user
    if (this.rbacPolicy.allowEmployeeDualBuildAndChat && roleSet.has("domain_builder")) {
      roleSet.add("workspace_user");
    }

    return {
      plane: "workforce_sso",
      subject: input.subject,
      displayName: input.displayName,
      groups,
      roles: [...roleSet],
      domains: [...domainSet],
      identifiers: input.identifiers ?? {},
      ...(input.actingFor ? { actingFor: input.actingFor } : {}),
      bypassedByPocDemo: this.authMode === "poc_demo",
    };
  }

  /** Issues a real HMAC-SHA256 signed JWT (HS256) for either plane (for testing, Embed SDK, or demo SSO). */
  issueSignedToken(input: IdentitySimulateInput, ttlSeconds = 3600): string {
    const parsed = identitySimulateInputSchema.parse(input);
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" }), "utf8").toString("base64url");
    const payloadObj: SignedIdentityJwtPayload = {
      plane: parsed.plane,
      sub: parsed.subject,
      name: parsed.displayName,
      tenantId: this.systemConfig.tenantId,
      groups: parsed.groups,
      identifiers: parsed.identifiers,
      ...(parsed.actingFor ? { actingFor: parsed.actingFor } : {}),
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    };
    const payload = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64url");
    const sig = createHmac("sha256", this.signingKey).update(`${header}.${payload}`).digest("base64url");
    return `${header}.${payload}.${sig}`;
  }

  verifySignedToken(token: string): { ok: true; principal: AuthenticatedPrincipal } | { ok: false; message: string } {
    const parts = token.split(".");
    if (parts.length !== 3) return { ok: false, message: "Malformed bearer JWT." };
    const [header, payload, sig] = parts;
    const expected = createHmac("sha256", this.signingKey).update(`${header}.${payload}`).digest("base64url");
    const a = Buffer.from(sig!, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return { ok: false, message: "Invalid JWT signature." };
    }
    try {
      const claims = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8")) as SignedIdentityJwtPayload;
      if (claims.exp && Math.floor(Date.now() / 1000) > claims.exp) {
        return { ok: false, message: "Identity token has expired." };
      }
      if (claims.tenantId && claims.tenantId !== this.systemConfig.tenantId) {
        return { ok: false, message: `Token tenant "${claims.tenantId}" does not match "${this.systemConfig.tenantId}".` };
      }
      const principal = this.resolvePrincipal({
        plane: claims.plane,
        subject: claims.sub,
        displayName: claims.name,
        groups: claims.groups,
        identifiers: claims.identifiers,
        actingFor: claims.actingFor,
      });
      return { ok: true, principal };
    } catch {
      return { ok: false, message: "Could not decode JWT payload." };
    }
  }

  /** Extracts a verified dual-plane principal from `X-CEP-Identity-Token` or `Authorization: Bearer <jwt>`. */
  authenticateRequest(req: IncomingMessage): { ok: true; principal: AuthenticatedPrincipal } | { ok: false; missing: boolean; message: string } {
    const customHeader = req.headers["x-cep-identity-token"];
    const authHeader = req.headers.authorization;
    const token =
      typeof customHeader === "string" && customHeader.trim()
        ? customHeader.trim()
        : typeof authHeader === "string" && authHeader.startsWith("Bearer ")
          ? authHeader.slice(7).trim()
          : "";
    if (!token) return { ok: false, missing: true, message: "No Workforce SSO or Customer CIAM bearer token provided." };
    const verified = this.verifySignedToken(token);
    if (!verified.ok) return { ok: false, missing: false, message: verified.message };
    return verified;
  }

  /** Evaluates a single permission strictly under RBAC rules (independent of poc_demo mode). */
  evaluateStrict(
    principal: AuthenticatedPrincipal,
    permission: RbacPermission,
    domainId?: DomainPackId,
  ): { allowed: boolean; reason: string } {
    // Hard cross-plane security invariant: Plane B (Customer CIAM) can NEVER access admin or approval decision APIs!
    if (principal.plane === "customer_idp") {
      if (permission.startsWith("admin:") || permission.startsWith("approvals:") || permission === "chat:internal_workspace" || permission === "chat:advisor_obo") {
        return {
          allowed: false,
          reason: `Blocked by Dual-Plane Isolation: External Customer (Plane B) cannot invoke "${permission}".`,
        };
      }
    }

    if (permission === "chat:advisor_obo" && !this.rbacPolicy.allowAdvisorOboInCustomerChat) {
      return { allowed: false, reason: "Advisor On-Behalf-Of (actingFor) is disabled in RBAC policy." };
    }

    const grantedByRole = principal.roles.find((role) => ROLE_PERMISSIONS[role].has(permission));
    if (!grantedByRole) {
      return {
        allowed: false,
        reason: `Missing required RBAC permission "${permission}" (active roles: ${principal.roles.join(", ") || "none"}).`,
      };
    }

    if (domainId && !principal.domains.includes("*") && !principal.domains.includes(domainId)) {
      return {
        allowed: false,
        reason: `Role "${grantedByRole}" is scoped to [${principal.domains.join(", ")}], not "${domainId}".`,
      };
    }

    return {
      allowed: true,
      reason: `Granted via ${principal.plane} role "${grantedByRole}"${principal.actingFor ? ` (actingFor: ${principal.actingFor})` : ""}.`,
    };
  }

  /** Runtime authorization check: bypasses cleanly when `authMode === "poc_demo"`, enforces strictly when `"enforced"`. */
  authorize(
    principal: AuthenticatedPrincipal | null,
    permission: RbacPermission,
    domainId?: DomainPackId,
  ): { allowed: boolean; status: number; code: string; reason: string } {
    if (this.authMode === "poc_demo") {
      return {
        allowed: true,
        status: 200,
        code: "poc_demo_bypass",
        reason: "Allowed (POC Demo Mode — all SSO/CIAM/RBAC checks switched off).",
      };
    }
    if (!principal) {
      return {
        allowed: false,
        status: 401,
        code: "identity_token_required",
        reason: `Enterprise Auth is ENFORCED: provide a valid ${permission.startsWith("chat:customer") ? "Customer CIAM / Host JWT or Workforce Advisor" : "Workforce SSO"} Bearer token for "${permission}".`,
      };
    }
    const check = this.evaluateStrict(principal, permission, domainId);
    if (!check.allowed) {
      return { allowed: false, status: 403, code: "rbac_forbidden", reason: check.reason };
    }
    return { allowed: true, status: 200, code: "ok", reason: check.reason };
  }

  /** Simulates a Workforce SSO or Customer CIAM login, mints a real signed token, and evaluates the full permission matrix. */
  simulate(rawInput: IdentitySimulateInput): {
    token: string;
    principal: AuthenticatedPrincipal;
    authMode: AuthEnforcementMode;
    evaluations: PermissionEvaluation[];
  } {
    const input = identitySimulateInputSchema.parse(rawInput);
    const token = this.issueSignedToken(input);
    const principal = this.resolvePrincipal(input);
    const evaluations: PermissionEvaluation[] = ALL_PERMISSIONS.map((permission) => {
      const strict = this.evaluateStrict(principal, permission, input.domainId);
      const effective = this.authMode === "poc_demo" ? true : strict.allowed;
      return {
        permission,
        allowedUnderEnforced: strict.allowed,
        allowedNow: effective,
        reason: this.authMode === "poc_demo" && !strict.allowed
          ? `${strict.reason} (Currently bypassed because POC Demo Mode is ON.)`
          : strict.reason,
      };
    });
    return { token, principal, authMode: this.authMode, evaluations };
  }
}
