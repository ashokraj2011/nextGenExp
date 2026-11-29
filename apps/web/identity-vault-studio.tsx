import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
  Users,
  XCircle,
} from "lucide-react";
import type {
  AuthEnforcementMode,
  AuthenticatedPrincipal,
  IdentitySecurityView,
  IdentitySimulateInput,
  PermissionEvaluation,
} from "../../packages/contracts/identity-vault";
import { adminPaths } from "../../packages/contracts/admin-paths";
import { api, toolSetupErrorMessage } from "./api";

type IdentityTab = "planes" | "rbac" | "vault";

const SIMULATOR_PRESETS: Array<{ label: string; desc: string; input: IdentitySimulateInput }> = [
  {
    label: "Employee: PZN Builder + Chat User (Plane A)",
    desc: "Same employee builds models/rules AND uses Self-Service Recommendations / IT Ops / RevOps chat",
    input: {
      plane: "workforce_sso",
      subject: "emp_rachel_pzn",
      displayName: "Rachel Green (Product Builder)",
      groups: ["okta:pzn-builders"],
      identifiers: { employeeId: "EMP-4421" },
      domainId: "wealth",
    },
  },
  {
    label: "External Wealth Customer (Plane B CIAM / Host JWT)",
    desc: "Retail/private bank customer in Wealth chat — strictly blocked from /admin/* & approvals",
    input: {
      plane: "customer_idp",
      subject: "cust_alice",
      displayName: "Alice Morgan",
      groups: [],
      identifiers: { mid: "MID-ALICE-001" },
      domainId: "wealth",
    },
  },
  {
    label: "Workforce Compliance Approver (Plane A)",
    desc: "Decides & escalates gated customer or internal writes in the Approval Loop",
    input: {
      plane: "workforce_sso",
      subject: "emp_elena_compliance",
      displayName: "Elena Vance (Compliance Officer)",
      groups: ["okta:wealth-compliance"],
      identifiers: { employeeId: "EMP-1088" },
      domainId: "wealth",
    },
  },
  {
    label: "Workforce Advisor On-Behalf-Of (Plane A → B OBO)",
    desc: "Advisor authenticated via Workforce SSO assisting Alice Morgan via Principal.actingFor",
    input: {
      plane: "workforce_sso",
      subject: "emp_clara_advisor",
      displayName: "Clara Osei (Senior Advisor)",
      groups: ["okta:wealth-advisors"],
      identifiers: { employeeId: "EMP-2040" },
      actingFor: "MID-ALICE-001",
      domainId: "wealth",
    },
  },
  {
    label: "Platform Tenant Admin (Plane A)",
    desc: "Full Control Plane, IdP, RBAC, Secret Vault, and dev → prod bundle promotion",
    input: {
      plane: "workforce_sso",
      subject: "emp_admin_ops",
      displayName: "Samir Rao (Platform Admin)",
      groups: ["okta:platform-admins"],
      identifiers: { employeeId: "EMP-0001" },
      domainId: "wealth",
    },
  },
];

export function IdentitySecuritySummaryCard({
  security: initialSecurity,
  onChanged,
}: {
  security: IdentitySecurityView;
  onChanged?: (next: IdentitySecurityView) => void;
}) {
  const [security, setSecurity] = useState(initialSecurity);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setSecurity(initialSecurity);
  }, [initialSecurity]);

  async function toggleMode(nextMode: AuthEnforcementMode) {
    setBusy(true);
    setError("");
    try {
      const updated = await api.setIdentityMode(nextMode);
      setSecurity(updated);
      onChanged?.(updated);
    } catch (e) {
      setError(toolSetupErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-card" aria-label="Identity, RBAC & Secret Vault Summary" style={{ display: "grid", gap: "10px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        <div>
          <span style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", color: "var(--teal-dark)" }}>
            Dual-Plane Identity · RBAC · AES-256-GCM Secret Vault
          </span>
          <h3 style={{ margin: "2px 0 0", fontSize: "0.95rem" }}>
            {security.pocDemoActive ? "POC Demo Mode (All Auth & RBAC Switched OFF)" : "Enterprise Auth Enforced (Workforce SSO + Customer CIAM)"}
          </h3>
        </div>
        <div style={{ display: "inline-flex", gap: "6px", flexWrap: "wrap" }}>
          <button
            type="button"
            className={security.pocDemoActive ? "secondary-button" : "primary-button"}
            disabled={busy || security.productionLockActive}
            onClick={() => void toggleMode(security.pocDemoActive ? "enforced" : "poc_demo")}
            style={{ padding: "5px 10px", fontSize: "0.75rem", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "4px" }}
          >
            {security.pocDemoActive ? <Lock size={12} /> : <Unlock size={12} />}
            {security.pocDemoActive ? "Switch ON Enterprise Auth" : "Switch OFF for POC Demo"}
          </button>
          <a href={adminPaths.identity} className="secondary-button" style={{ padding: "5px 10px", fontSize: "0.75rem", textDecoration: "none" }}>
            Open Identity &amp; Vault Studio →
          </a>
        </div>
      </div>

      {error && <p className="admin-error" role="alert">{error}</p>}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px", fontSize: "0.76rem" }}>
        <div style={{ border: "1px solid var(--border, #d8e4dc)", borderRadius: "8px", padding: "8px 10px", background: "var(--paper)" }}>
          <strong>Plane A: Workforce SSO</strong>
          <div style={{ color: "var(--muted)", marginTop: "2px" }}>{security.workforceIdp.displayName}</div>
          <div style={{ fontSize: "0.7rem", marginTop: "4px" }}><code>{security.workforceIdp.provider}</code> · {security.rbacPolicy.groupMappings.length} RBAC groups</div>
        </div>
        <div style={{ border: "1px solid var(--border, #d8e4dc)", borderRadius: "8px", padding: "8px 10px", background: "var(--paper)" }}>
          <strong>Plane B: Customer CIAM</strong>
          <div style={{ color: "var(--muted)", marginTop: "2px" }}>{security.customerIdp.displayName}</div>
          <div style={{ fontSize: "0.7rem", marginTop: "4px" }}><code>{security.customerIdp.provider}</code> · Admin blocked</div>
        </div>
        <div style={{ border: "1px solid var(--border, #d8e4dc)", borderRadius: "8px", padding: "8px 10px", background: "var(--paper)" }}>
          <strong>Secret Vault</strong>
          <div style={{ color: "var(--muted)", marginTop: "2px" }}>{security.secrets.length} encrypted secret(s)</div>
          <div style={{ fontSize: "0.7rem", marginTop: "4px" }}><code>{security.vaultProvider}</code> · Never exported in bundles</div>
        </div>
      </div>
    </section>
  );
}

export function IdentityVaultStudio() {
  const [view, setView] = useState<IdentitySecurityView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<IdentityTab>("planes");

  // Workforce & Customer IdP form drafts
  const [wfIssuer, setWfIssuer] = useState("");
  const [wfClientId, setWfClientId] = useState("");
  const [wfProvider, setWfProvider] = useState<IdentitySecurityView["workforceIdp"]["provider"]>("okta");
  const [custIssuer, setCustIssuer] = useState("");
  const [custProvider, setCustProvider] = useState<IdentitySecurityView["customerIdp"]["provider"]>("host_signed_jwt");
  const [custIdClaim, setCustIdClaim] = useState("mid");

  // Simulator state
  const [selectedPresetIdx, setSelectedPresetIdx] = useState(0);
  const [simResult, setSimResult] = useState<{
    token: string;
    principal: AuthenticatedPrincipal;
    authMode: AuthEnforcementMode;
    evaluations: PermissionEvaluation[];
  } | null>(null);

  // Secret Vault form
  const [secretKey, setSecretKey] = useState("");
  const [secretLabel, setSecretLabel] = useState("");
  const [secretDesc, setSecretDesc] = useState("");
  const [secretPlaintext, setSecretPlaintext] = useState("");
  const [copiedUri, setCopiedUri] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await api.identitySecurity();
      setView(data);
      setWfIssuer(data.workforceIdp.issuer);
      setWfClientId(data.workforceIdp.clientId);
      setWfProvider(data.workforceIdp.provider);
      setCustIssuer(data.customerIdp.issuer);
      setCustProvider(data.customerIdp.provider);
      setCustIdClaim(data.customerIdp.identifierClaim);
    } catch (e) {
      setError(toolSetupErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function switchMode(mode: AuthEnforcementMode) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await api.setIdentityMode(mode);
      setView(updated);
      setNotice(
        mode === "poc_demo"
          ? "POC Demo Mode ON — all SSO, CIAM, and RBAC checks are switched off for instant demos."
          : "Enterprise Auth ENFORCED — dual-plane Workforce SSO + Customer CIAM + RBAC isolation are now active.",
      );
      if (simResult) {
        const reSim = await api.simulateIdentity(SIMULATOR_PRESETS[selectedPresetIdx]!.input);
        setSimResult(reSim);
      }
    } catch (e) {
      setError(toolSetupErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveWorkforce() {
    if (!view) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await api.saveIdentityProvider({
        ...view.workforceIdp,
        provider: wfProvider,
        issuer: wfIssuer,
        clientId: wfClientId,
      });
      setView(updated);
      setNotice("Saved Plane A (Workforce SSO) config to system_entities.");
    } catch (e) {
      setError(toolSetupErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveCustomer() {
    if (!view) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await api.saveIdentityProvider({
        ...view.customerIdp,
        provider: custProvider,
        issuer: custIssuer,
        identifierClaim: custIdClaim,
      });
      setView(updated);
      setNotice("Saved Plane B (External Customer CIAM / Host JWT) config to system_entities.");
    } catch (e) {
      setError(toolSetupErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function runSimulator(idx = selectedPresetIdx) {
    setSelectedPresetIdx(idx);
    setBusy(true);
    setError("");
    try {
      const res = await api.simulateIdentity(SIMULATOR_PRESETS[idx]!.input);
      setSimResult(res);
    } catch (e) {
      setError(toolSetupErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveSecret() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.upsertVaultSecret({
        secretKey,
        label: secretLabel || secretKey,
        ...(secretDesc.trim() ? { description: secretDesc.trim() } : {}),
        plaintextValue: secretPlaintext,
      });
      setView(res.view);
      setSecretKey("");
      setSecretLabel("");
      setSecretDesc("");
      setSecretPlaintext("");
      setNotice(`Encrypted and stored ${res.secret.secretUri} (AES-256-GCM, v${res.secret.keyVersion}). Plaintext is never returned again.`);
    } catch (e) {
      setError(toolSetupErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function removeSecret(key: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await api.deleteVaultSecret(key);
      setView(res.view);
      setNotice(`Deleted secret ${key} from vault.`);
    } catch (e) {
      setError(toolSetupErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="admin-page" style={{ display: "grid", gap: "14px", maxWidth: "1240px", margin: "0 auto", padding: "18px" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", flexWrap: "wrap" }}>
        <div>
          <span style={{ fontSize: "0.74rem", fontWeight: 700, color: "var(--teal-dark)", textTransform: "uppercase", letterSpacing: "0.04em", display: "inline-flex", alignItems: "center", gap: "5px" }}>
            <Shield size={13} aria-hidden="true" />
            Dual-Plane Enterprise Identity · RBAC · Envelope-Encrypted Secret Vault
          </span>
          <h1 style={{ margin: "2px 0 4px", fontSize: "1.45rem" }}>Identity, RBAC &amp; Secret Vault</h1>
          <p style={{ margin: 0, fontSize: "0.86rem", color: "var(--muted)" }}>
            Separate <strong>Workforce SSO</strong> (employees who configure AND use internal workspaces) from <strong>External Customer CIAM / Host JWT</strong> (Wealth end-users) — with a 1-click <strong>POC Demo Switch</strong> to turn all auth off for demos.
          </p>
        </div>
        <div style={{ display: "inline-flex", gap: "6px" }}>
          <button type="button" className="secondary-button" onClick={() => void load()} style={{ padding: "6px 11px", fontSize: "0.78rem", display: "inline-flex", alignItems: "center", gap: "5px" }}>
            <RefreshCw size={13} /> Refresh
          </button>
          <a href={adminPaths.system} className="secondary-button" style={{ padding: "6px 11px", fontSize: "0.78rem", textDecoration: "none" }}>
            System Config Chat
          </a>
        </div>
      </header>

      {error && <p className="admin-error" role="alert">{error}</p>}
      {notice && <p role="status" style={{ margin: 0, padding: "8px 12px", borderRadius: "9px", background: "#dcfce7", color: "#155331", fontSize: "0.82rem", fontWeight: 600 }}>{notice}</p>}

      {view && (
        <>
          {/* BIG 1-CLICK POC DEMO SWITCH BANNER */}
          <section
            className="admin-card"
            data-testid="poc-demo-banner"
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "12px",
              flexWrap: "wrap",
              border: view.pocDemoActive ? "1.5px solid #f59e0b" : "1.5px solid #15803d",
              background: view.pocDemoActive ? "#fffbeb" : "#f0fdf4",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              {view.pocDemoActive ? <Unlock size={22} color="#b45309" /> : <ShieldCheck size={22} color="#15803d" />}
              <div>
                <div style={{ fontWeight: 700, fontSize: "0.94rem", color: view.pocDemoActive ? "#92400e" : "#155331" }}>
                  {view.pocDemoActive
                    ? "POC Demo Mode is ON — All SSO, CIAM, and RBAC Enforcement Switched OFF"
                    : "Enterprise Auth is ENFORCED — Dual-Plane SSO + Customer CIAM + RBAC Active"}
                </div>
                <div style={{ fontSize: "0.78rem", color: "#475569" }}>
                  {view.pocDemoActive
                    ? "Every Admin page, Workspace chat, inline edit, and Approval Loop works with zero login friction. You can still test Enterprise rules in the Access Simulator below."
                    : "Plane A (Workforce SSO) governs Control Plane & internal workspaces; Plane B (Customer CIAM) is strictly scoped to Wealth customer chat and blocked from /admin/* & approvals."}
                </div>
              </div>
            </div>
            <div style={{ display: "inline-flex", gap: "6px" }}>
              <button
                type="button"
                className={view.pocDemoActive ? "primary-button" : "secondary-button"}
                disabled={busy || view.pocDemoActive || view.productionLockActive}
                onClick={() => void switchMode("poc_demo")}
                style={{ padding: "7px 12px", fontSize: "0.78rem", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "5px" }}
              >
                <Unlock size={13} /> POC Demo Mode (Auth OFF)
              </button>
              <button
                type="button"
                className={!view.pocDemoActive ? "primary-button" : "secondary-button"}
                disabled={busy || !view.pocDemoActive}
                onClick={() => void switchMode("enforced")}
                style={{ padding: "7px 12px", fontSize: "0.78rem", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "5px" }}
              >
                <Lock size={13} /> Enforce Enterprise Auth
              </button>
            </div>
          </section>

          {/* TABS */}
          <div style={{ display: "inline-flex", gap: "6px", flexWrap: "wrap" }}>
            {[
              { id: "planes" as const, label: "Dual Identity Planes (SSO + CIAM)", Icon: Users },
              { id: "rbac" as const, label: `RBAC & Access Simulator (${view.rbacPolicy.groupMappings.length} groups)`, Icon: UserCheck },
              { id: "vault" as const, label: `Secret Vault (${view.secrets.length} secrets)`, Icon: KeyRound },
            ].map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                className={tab === id ? "primary-button" : "secondary-button"}
                onClick={() => setTab(id)}
                style={{ padding: "6px 12px", fontSize: "0.8rem", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "5px" }}
              >
                <Icon size={14} /> {label}
              </button>
            ))}
          </div>

          {/* TAB 1: DUAL IDENTITY PLANES */}
          {tab === "planes" && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" }}>
              {/* Plane A: Workforce SSO */}
              <section className="admin-card" style={{ display: "grid", gap: "10px", alignContent: "start" }}>
                <div>
                  <span style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", color: "#0369a1" }}>
                    Plane A · Employees (Builders + Approvers + Internal Chat)
                  </span>
                  <h2 style={{ margin: "2px 0 0", fontSize: "1.02rem" }}>Workforce Enterprise SSO</h2>
                  <p style={{ margin: "4px 0 0", fontSize: "0.78rem", color: "var(--muted)" }}>
                    Employees sign in once via Okta / Entra ID / Ping. The same employee can configure the platform AND use internal workspaces (Recommendations Self-Service, IT Ops, RevOps, Advisor OBO).
                  </p>
                </div>

                <label style={{ fontSize: "0.76rem", fontWeight: 600, display: "grid", gap: "4px" }}>
                  <span>IdP Provider</span>
                  <select value={wfProvider} onChange={(e) => setWfProvider(e.target.value as typeof wfProvider)} style={{ padding: "6px 9px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff" }}>
                    <option value="okta">Okta (OIDC / SAML)</option>
                    <option value="entra_id">Microsoft Entra ID</option>
                    <option value="ping">Ping Identity</option>
                    <option value="oidc_generic">Generic OIDC</option>
                  </select>
                </label>
                <label style={{ fontSize: "0.76rem", fontWeight: 600, display: "grid", gap: "4px" }}>
                  <span>Issuer URL</span>
                  <input value={wfIssuer} onChange={(e) => setWfIssuer(e.target.value)} style={{ padding: "6px 9px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff" }} />
                </label>
                <label style={{ fontSize: "0.76rem", fontWeight: 600, display: "grid", gap: "4px" }}>
                  <span>OIDC Client ID</span>
                  <input value={wfClientId} onChange={(e) => setWfClientId(e.target.value)} style={{ padding: "6px 9px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff" }} />
                </label>
                <div style={{ fontSize: "0.74rem", color: "var(--muted)" }}>
                  Allowed workspaces: {view.workforceIdp.allowedWorkspaces.map((w) => <code key={w} style={{ marginRight: "5px" }}>{w}</code>)}
                </div>
                <div>
                  <button type="button" className="primary-button" disabled={busy} onClick={() => void saveWorkforce()} style={{ padding: "6px 12px", fontSize: "0.78rem", fontWeight: 600 }}>
                    Save Workforce SSO
                  </button>
                </div>
              </section>

              {/* Plane B: Customer CIAM / Host Signed JWT */}
              <section className="admin-card" style={{ display: "grid", gap: "10px", alignContent: "start" }}>
                <div>
                  <span style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", color: "#92400e" }}>
                    Plane B · External End-Customers (Wealth Chat / Embed SDK)
                  </span>
                  <h2 style={{ margin: "2px 0 0", fontSize: "1.02rem" }}>External Customer CIAM / Host JWT</h2>
                  <p style={{ margin: "4px 0 0", fontSize: "0.78rem", color: "var(--muted)" }}>
                    External customers arrive from your Wealth portal or CIAM (Auth0/Cognito) with a scoped token carrying their <code>MID</code>. Hard-isolated from <code>/admin/*</code> and unable to approve gated writes.
                  </p>
                </div>

                <label style={{ fontSize: "0.76rem", fontWeight: 600, display: "grid", gap: "4px" }}>
                  <span>Customer IdP Mode</span>
                  <select value={custProvider} onChange={(e) => setCustProvider(e.target.value as typeof custProvider)} style={{ padding: "6px 9px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff" }}>
                    <option value="host_signed_jwt">Host Portal Signed JWT (Embed SDK)</option>
                    <option value="auth0">Auth0 CIAM</option>
                    <option value="cognito">AWS Cognito</option>
                    <option value="oidc_ciam">Generic External OIDC</option>
                  </select>
                </label>
                <label style={{ fontSize: "0.76rem", fontWeight: 600, display: "grid", gap: "4px" }}>
                  <span>Issuer URL</span>
                  <input value={custIssuer} onChange={(e) => setCustIssuer(e.target.value)} style={{ padding: "6px 9px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff" }} />
                </label>
                <label style={{ fontSize: "0.76rem", fontWeight: 600, display: "grid", gap: "4px" }}>
                  <span>Customer Identifier Claim (Principal.identifiers)</span>
                  <input value={custIdClaim} onChange={(e) => setCustIdClaim(e.target.value)} style={{ padding: "6px 9px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff" }} />
                </label>
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", fontSize: "0.71rem" }}>
                  <span style={{ padding: "2px 8px", borderRadius: "999px", background: "#fee2e2", color: "#991b1b", fontWeight: 700 }}>
                    Hard Invariant: /admin/* Blocked
                  </span>
                  <span style={{ padding: "2px 8px", borderRadius: "999px", background: "#fee2e2", color: "#991b1b", fontWeight: 700 }}>
                    Hard Invariant: Self-Approval Blocked
                  </span>
                </div>
                <div>
                  <button type="button" className="primary-button" disabled={busy} onClick={() => void saveCustomer()} style={{ padding: "6px 12px", fontSize: "0.78rem", fontWeight: 600 }}>
                    Save Customer CIAM
                  </button>
                </div>
              </section>
            </div>
          )}

          {/* TAB 2: RBAC GROUP MAPPINGS & LIVE ACCESS SIMULATOR */}
          {tab === "rbac" && (
            <div style={{ display: "grid", gap: "14px" }}>
              <section className="admin-card" style={{ display: "grid", gap: "10px" }}>
                <div>
                  <span style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", color: "var(--teal-dark)" }}>
                    Workforce SSO Group → RBAC Role Mappings (Stored in system_entities)
                  </span>
                  <h2 style={{ margin: "2px 0 0", fontSize: "1.02rem" }}>Employee Overlap &amp; Domain Scope Rules</h2>
                </div>
                <div style={{ display: "grid", gap: "6px" }}>
                  {view.rbacPolicy.groupMappings.map((m) => (
                    <div key={m.id} style={{ border: "1px solid var(--border, #d8e4dc)", borderRadius: "9px", padding: "9px 11px", background: "var(--paper)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                      <div>
                        <code style={{ fontWeight: 700, fontSize: "0.82rem" }}>{m.idpGroup}</code>
                        <div style={{ fontSize: "0.76rem", color: "var(--muted)", marginTop: "2px" }}>{m.description}</div>
                      </div>
                      <div style={{ display: "inline-flex", gap: "5px", flexWrap: "wrap" }}>
                        {m.roles.map((r) => (
                          <span key={r} style={{ fontSize: "0.7rem", padding: "2px 8px", borderRadius: "999px", background: "#dcfce7", color: "#155331", fontWeight: 700 }}>{r}</span>
                        ))}
                        {m.domains.map((d) => (
                          <span key={d} style={{ fontSize: "0.7rem", padding: "2px 8px", borderRadius: "999px", background: "#e0f2fe", color: "#075985" }}>domain:{d}</span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="admin-card" style={{ display: "grid", gap: "10px" }}>
                <div>
                  <span style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", color: "var(--teal-dark)" }}>
                    Live Dual-Plane Token &amp; Permission Simulator
                  </span>
                  <h2 style={{ margin: "2px 0 0", fontSize: "1.02rem" }}>Test Workforce SSO vs External Customer Access</h2>
                </div>

                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                  {SIMULATOR_PRESETS.map((p, idx) => (
                    <button
                      key={p.label}
                      type="button"
                      className={selectedPresetIdx === idx ? "primary-button" : "secondary-button"}
                      onClick={() => void runSimulator(idx)}
                      style={{ padding: "5px 10px", fontSize: "0.75rem", fontWeight: 600 }}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                {simResult && (
                  <div style={{ display: "grid", gap: "8px", border: "1px solid var(--border, #d8e4dc)", borderRadius: "10px", padding: "10px 12px", background: "var(--paper)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap", fontSize: "0.8rem" }}>
                      <div>
                        <strong>{simResult.principal.displayName}</strong> · Plane: <code>{simResult.principal.plane}</code> · Roles: {simResult.principal.roles.map((r) => <code key={r} style={{ marginRight: "4px" }}>{r}</code>)}
                        {simResult.principal.actingFor && <> · OBO <code>actingFor: {simResult.principal.actingFor}</code></>}
                      </div>
                      <span style={{ fontSize: "0.72rem", padding: "2px 8px", borderRadius: "999px", background: simResult.authMode === "poc_demo" ? "#fef3c7" : "#dcfce7", color: simResult.authMode === "poc_demo" ? "#92400e" : "#155331", fontWeight: 700 }}>
                        Active Mode: {simResult.authMode}
                      </span>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px" }}>
                      {simResult.evaluations.map((ev) => (
                        <div
                          key={ev.permission}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "8px",
                            padding: "6px 9px",
                            borderRadius: "8px",
                            background: ev.allowedUnderEnforced ? "#f0fdf4" : "#fef2f2",
                            border: ev.allowedUnderEnforced ? "1px solid #bbf7d0" : "1px solid #fecaca",
                            fontSize: "0.75rem",
                          }}
                        >
                          <div>
                            <code style={{ fontWeight: 700 }}>{ev.permission}</code>
                            <div style={{ fontSize: "0.69rem", color: "#475569" }}>{ev.reason}</div>
                          </div>
                          {ev.allowedUnderEnforced ? (
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "3px", color: "#15803d", fontWeight: 700, flexShrink: 0 }}>
                              <CheckCircle2 size={13} /> ALLOW
                            </span>
                          ) : (
                            <span style={{ display: "inline-flex", alignItems: "center", gap: "3px", color: "#b91c1c", fontWeight: 700, flexShrink: 0 }}>
                              <XCircle size={13} /> DENY
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 3: AES-256-GCM SECRET VAULT */}
          {tab === "vault" && (
            <div style={{ display: "grid", gap: "14px" }}>
              <section className="admin-card" style={{ display: "grid", gap: "10px" }}>
                <div>
                  <span style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", color: "var(--teal-dark)" }}>
                    AES-256-GCM Envelope Encryption · Zero Plaintext in Config Bundles
                  </span>
                  <h2 style={{ margin: "2px 0 0", fontSize: "1.02rem" }}>Store or Rotate Integration / IdP Secret</h2>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px" }}>
                  <label style={{ fontSize: "0.75rem", fontWeight: 600, display: "grid", gap: "4px" }}>
                    <span>Secret Key</span>
                    <input value={secretKey} onChange={(e) => setSecretKey(e.target.value)} placeholder="e.g. stripe_api_key" style={{ padding: "6px 9px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff" }} />
                  </label>
                  <label style={{ fontSize: "0.75rem", fontWeight: 600, display: "grid", gap: "4px" }}>
                    <span>Label</span>
                    <input value={secretLabel} onChange={(e) => setSecretLabel(e.target.value)} placeholder="Stripe Live API Key" style={{ padding: "6px 9px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff" }} />
                  </label>
                  <label style={{ fontSize: "0.75rem", fontWeight: 600, display: "grid", gap: "4px" }}>
                    <span>Plaintext Secret Value (write-only)</span>
                    <input type="password" value={secretPlaintext} onChange={(e) => setSecretPlaintext(e.target.value)} placeholder="sk_live_..." style={{ padding: "6px 9px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff" }} />
                  </label>
                </div>
                <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <input value={secretDesc} onChange={(e) => setSecretDesc(e.target.value)} placeholder="Optional description (e.g. Used by Payment Gateway integration)…" style={{ flex: 1, padding: "6px 9px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "#fff", fontSize: "0.8rem" }} />
                  <button
                    type="button"
                    className="primary-button"
                    disabled={busy || !secretKey.trim() || !secretPlaintext}
                    onClick={() => void saveSecret()}
                    style={{ padding: "6px 13px", fontSize: "0.78rem", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "4px" }}
                  >
                    <Plus size={14} /> Encrypt &amp; Store Secret
                  </button>
                </div>
              </section>

              <section className="admin-card" style={{ display: "grid", gap: "8px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ fontSize: "0.94rem" }}>Vault Secrets ({view.secrets.length})</strong>
                  <span style={{ fontSize: "0.73rem", color: "var(--muted)" }}>Reference in integrations via <code>secret://vault/&lt;key&gt;</code></span>
                </div>
                {view.secrets.length === 0 ? (
                  <p style={{ margin: 0, fontSize: "0.8rem", color: "var(--muted)" }}>
                    No secrets stored yet. Add an API key or OAuth client secret above — it will be encrypted with AES-256-GCM and exposed only as an opaque <code>secret://vault/...</code> reference.
                  </p>
                ) : (
                  <div style={{ display: "grid", gap: "6px" }}>
                    {view.secrets.map((s) => (
                      <div key={s.secretKey} style={{ border: "1px solid var(--border, #d8e4dc)", borderRadius: "9px", padding: "8px 11px", background: "var(--paper)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <div>
                          <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                            <strong style={{ fontSize: "0.84rem" }}>{s.label}</strong>
                            <code style={{ fontSize: "0.74rem", color: "var(--teal-dark)" }}>{s.secretUri}</code>
                            <span style={{ fontSize: "0.69rem", padding: "1px 6px", borderRadius: "999px", background: "#dcfce7", color: "#155331", fontWeight: 700 }}>
                              v{s.keyVersion} · {s.provider}
                            </span>
                            <code style={{ fontSize: "0.72rem", color: "var(--muted)" }}>{s.maskedPreview}</code>
                          </div>
                          {s.description && <div style={{ fontSize: "0.74rem", color: "var(--muted)", marginTop: "2px" }}>{s.description}</div>}
                        </div>
                        <div style={{ display: "inline-flex", gap: "6px" }}>
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() => {
                              void navigator.clipboard.writeText(s.secretUri);
                              setCopiedUri(s.secretUri);
                              setTimeout(() => setCopiedUri(""), 1500);
                            }}
                            style={{ padding: "4px 9px", fontSize: "0.73rem", display: "inline-flex", alignItems: "center", gap: "4px" }}
                          >
                            <Copy size={12} /> {copiedUri === s.secretUri ? "Copied URI" : "Copy URI"}
                          </button>
                          <button
                            type="button"
                            className="secondary-button"
                            disabled={busy}
                            onClick={() => void removeSecret(s.secretKey)}
                            style={{ padding: "4px 8px", fontSize: "0.73rem", color: "#991b1b" }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}

      {loading && !view && <p role="status" style={{ color: "var(--muted)" }}>Loading Identity, RBAC &amp; Secret Vault…</p>}
    </main>
  );
}
