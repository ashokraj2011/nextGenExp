import { useEffect, useMemo, useState } from "react";
import {
  Activity, ArrowRight, CheckCircle2, FileCode2, KeyRound,
  Layers, Lock, Play, Plug, RefreshCw, ShieldCheck, Sparkles, Trash2, XCircle,
} from "lucide-react";
import { adminPaths } from "../../packages/contracts/admin-paths";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import type {
  ConnectorAuthMode,
  ConnectorTemplate,
  OnboardConnectorInput,
  TestConnectorResult,
  ToolOnboardingView,
} from "../../packages/contracts/tool-onboarding";
import { api, toolSetupErrorMessage } from "./api";
import { ConnectorIconBadge } from "./connector-icons";
import "./tool-onboarding-studio.css";

type CategoryFilter = "all" | "rest_api" | "database" | "salesforce_360" | "segment_cdp" | "adobe_aem" | "other";
type WizardTab = "connection" | "import" | "resilience" | "tools";

const CATEGORY_TABS: Array<{ id: CategoryFilter; label: string }> = [
  { id: "all", label: "All Connectors" },
  { id: "rest_api", label: "REST APIs" },
  { id: "database", label: "Databases (Postgres · DynamoDB · Snowflake)" },
  { id: "salesforce_360", label: "Salesforce 360" },
  { id: "segment_cdp", label: "Segment CDP" },
  { id: "adobe_aem", label: "Adobe AEM" },
  { id: "other", label: "MCP & Custom" },
];

const AUTH_MODE_OPTIONS: Array<{ value: ConnectorAuthMode; label: string }> = [
  { value: "oauth2_client_credentials", label: "OAuth 2.0 (Client Credentials · Auto-Refresh)" },
  { value: "oauth2_jwt_bearer", label: "OAuth 2.0 (JWT Bearer / Key-Pair)" },
  { value: "bearer", label: "Bearer Token (Vault)" },
  { value: "api_key", label: "API Key Header (Vault)" },
  { value: "aws_sigv4", label: "AWS SigV4 (Vault)" },
  { value: "basic", label: "Basic Auth / DSN (Vault)" },
  { value: "none", label: "No Auth (Public / Sandbox)" },
];

function draftFromTemplate(tpl: ConnectorTemplate): OnboardConnectorInput {
  return {
    templateId: tpl.templateId,
    category: tpl.category,
    domainId: tpl.defaultDomainId,
    name: tpl.name,
    description: tpl.description,
    baseUrl: tpl.defaultBaseUrl,
    sandboxMode: true,
    auth: structuredClone(tpl.defaultAuth),
    resilience: structuredClone(tpl.defaultResilience),
    ...(tpl.defaultDatabase ? { database: structuredClone(tpl.defaultDatabase) } : {}),
    tools: structuredClone(tpl.defaultTools),
    autoPublishSmassModel: true,
    autoExposeSphotonFields: true,
  };
}

export function ToolOnboardingStudio() {
  const [view, setView] = useState<ToolOnboardingView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<CategoryFilter>("all");
  const [draft, setDraft] = useState<OnboardConnectorInput | null>(null);
  const [wizardTab, setWizardTab] = useState<WizardTab>("connection");
  const [busy, setBusy] = useState(false);
  const [testResult, setTestResult] = useState<TestConnectorResult | null>(null);

  // OpenAPI / cURL import state
  const [importKind, setImportKind] = useState<"curl" | "openapi">("curl");
  const [importRaw, setImportRaw] = useState(
    'curl -X GET "https://api.custodian.example/v1/accounts/ACCT-1001/summary" -H "Authorization: Bearer $CUSTODIAN_TOKEN"',
  );
  const [importSampleJson, setImportSampleJson] = useState(
    '{"accountId":"ACCT-1001","status":"ACTIVE","balanceCents":5000000,"currency":"USD"}',
  );

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      const data = await api.toolOnboardingView();
      setView(data);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  const filteredTemplates = useMemo(() => {
    if (!view) return [];
    if (filter === "all") return view.templates;
    if (filter === "other") return view.templates.filter((t) => t.category === "mcp_server" || t.category === "custom");
    return view.templates.filter((t) => t.category === filter);
  }, [view, filter]);

  function openTemplate(tpl: ConnectorTemplate) {
    setDraft(draftFromTemplate(tpl));
    setWizardTab("connection");
    setTestResult(null);
    setError("");
    setNotice("");
  }

  async function handleParseSource() {
    if (!draft || !importRaw.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await api.toolOnboardingParse({
        sourceKind: importKind,
        rawInput: importRaw,
        ...(importSampleJson.trim() ? { sampleResponseJson: importSampleJson } : {}),
        domainId: draft.domainId,
      });
      setDraft(res.draft);
      setWizardTab("tools");
      setNotice(`Parsed ${res.draft.tools.length} tool contract(s) from ${importKind.toUpperCase()} — review fields and click Test or Onboard.`);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleTestDraft(opts?: { simulateTransient5xx?: boolean; simulateRateLimit?: boolean }) {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      const res = await api.toolOnboardingTest({
        draft,
        ...(opts?.simulateTransient5xx ? { simulateTransient5xx: true } : {}),
        ...(opts?.simulateRateLimit ? { simulateRateLimit: true } : {}),
      });
      setTestResult(res.result);
      setView(res.view);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleOnboard() {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      const payload: OnboardConnectorInput = {
        ...draft,
        ...(draft.newSecretKey?.trim() && draft.newSecretValue
          ? { newSecretKey: draft.newSecretKey.trim(), newSecretValue: draft.newSecretValue }
          : { newSecretKey: undefined, newSecretValue: undefined }),
      };
      const res = await api.toolOnboardingOnboard(payload);
      setView(res.view);
      setDraft(null);
      setTestResult(null);
      setNotice(
        `Onboarded "${res.connector.name}" (${res.connector.tools.length} tool(s), ${res.connector.sphotonExposedCount} verified fields exposed to sphoton, versioned in system_entities).`,
      );
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleTestExisting(connectorId: string) {
    setBusy(true);
    setError("");
    try {
      const res = await api.toolOnboardingTest({ connectorId });
      setTestResult(res.result);
      setView(res.view);
      setNotice(res.result.message);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleResetCircuit(connectorId: string) {
    setBusy(true);
    try {
      const res = await api.toolOnboardingResetCircuit(connectorId);
      setView(res.view);
      setNotice(`Circuit breaker and token-bucket rate limiter reset for ${connectorId}.`);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(connectorId: string, domainId: DomainPackId) {
    setBusy(true);
    try {
      const res = await api.toolOnboardingDelete(connectorId, domainId);
      setView(res.view);
      setNotice(`Removed connector "${connectorId}" (tombstone revision saved in system_entities).`);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="onboarding-studio">
      <header className="onboarding-header">
        <div>
          <span className="onboarding-kicker"><Plug size={13} aria-hidden="true" /> Enterprise Tool &amp; Connector Onboarding</span>
          <h1>Tool Onboarding Hub</h1>
          <p className="onboarding-sub">
            Connect pre-built <strong>REST APIs</strong>, <strong>Databases</strong> (PostgreSQL, DynamoDB, Snowflake),{" "}
            <strong>Salesforce 360</strong>, <strong>Segment CDP</strong>, <strong>Adobe Experience Manager (AEM)</strong>,{" "}
            MCP servers, or custom connectors — all with AES-256-GCM Secret Vault auth, retries, rate-limit &amp; circuit-breaker protection, and automatic{" "}
            <code>sfield → smass → sphoton</code> binding.
          </p>
        </div>
        <div className="onboarding-header-actions">
          <a href={adminPaths.lineage} className="secondary-button" style={{ textDecoration: "none" }}>
            UX → Model → Tools
          </a>
          <a href={adminPaths.system} className="secondary-button" style={{ textDecoration: "none" }}>
            Configure via Chat
          </a>
          <button type="button" className="secondary-button" disabled={loading} onClick={() => void refresh()}>
            <RefreshCw size={14} aria-hidden="true" /> Refresh
          </button>
        </div>
      </header>

      {error && <div className="onboarding-alert is-error" role="alert"><XCircle size={15} /> {error}</div>}
      {notice && <div className="onboarding-alert is-ok" role="status"><CheckCircle2 size={15} /> {notice}</div>}

      {view && (
        <section className="onboarding-kpi-strip" aria-label="Onboarding summary">
          <div className="onboarding-kpi">
            <span>Pre-Built Connectors</span>
            <strong>{view.summary.totalTemplates}</strong>
          </div>
          <div className="onboarding-kpi">
            <span>Onboarded Active</span>
            <strong>{view.summary.onboardedConnectors}</strong>
          </div>
          <div className="onboarding-kpi">
            <span>Live Tools (Read / Write)</span>
            <strong>{view.summary.liveTools} <small>({view.summary.readTools}R / {view.summary.writeTools}W)</small></strong>
          </div>
          <div className="onboarding-kpi">
            <span>Approval-Gated Writes</span>
            <strong>{view.summary.approvalGatedTools}</strong>
          </div>
          <div className="onboarding-kpi">
            <span>Vault Secrets Available</span>
            <strong>{view.vaultSecretKeys.length}</strong>
          </div>
        </section>
      )}

      {/* Guided Onboarding Wizard Panel */}
      {draft && (
        <section className="onboarding-wizard" aria-label="Connector onboarding wizard">
          <div className="onboarding-wizard-head">
            <div className="onboarding-wizard-title-row">
              <ConnectorIconBadge
                templateId={draft.templateId}
                category={draft.category}
                databaseEngine={draft.database?.engine}
                size="lg"
              />
              <div>
                <span className="onboarding-badge">{draft.category.replaceAll("_", " ")}</span>
                <h2>Onboard: {draft.name}</h2>
              </div>
            </div>
            <button type="button" className="secondary-button" onClick={() => { setDraft(null); setTestResult(null); }}>
              Close wizard
            </button>
          </div>

          <div className="onboarding-wizard-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={wizardTab === "connection"} className={wizardTab === "connection" ? "is-active" : ""} onClick={() => setWizardTab("connection")}>
              <KeyRound size={13} /> 1. Connection &amp; OAuth / Vault
            </button>
            {draft.category === "rest_api" && (
              <button type="button" role="tab" aria-selected={wizardTab === "import"} className={wizardTab === "import" ? "is-active" : ""} onClick={() => setWizardTab("import")}>
                <FileCode2 size={13} /> Import OpenAPI / cURL
              </button>
            )}
            <button type="button" role="tab" aria-selected={wizardTab === "resilience"} className={wizardTab === "resilience" ? "is-active" : ""} onClick={() => setWizardTab("resilience")}>
              <Activity size={13} /> 2. Retries &amp; Rate Limits
            </button>
            <button type="button" role="tab" aria-selected={wizardTab === "tools"} className={wizardTab === "tools" ? "is-active" : ""} onClick={() => setWizardTab("tools")}>
              <Layers size={13} /> 3. Tools, Schema &amp; Governance ({draft.tools.length})
            </button>
          </div>

          {wizardTab === "connection" && (
            <div className="onboarding-form-grid">
              <label>
                <span>Connector name</span>
                <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </label>
              <label>
                <span>Target domain</span>
                <select value={draft.domainId} onChange={(e) => setDraft({ ...draft, domainId: e.target.value as DomainPackId })}>
                  <option value="wealth">Wealth Advisory (wealth)</option>
                  <option value="it_ops">IT Operations &amp; SRE (it_ops)</option>
                  <option value="sales_revops">Sales &amp; RevOps (sales_revops)</option>
                </select>
              </label>
              <label className="span-2">
                <span>Endpoint / Connection URL</span>
                <input value={draft.baseUrl} onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })} />
              </label>

              {draft.database && (
                <>
                  <label>
                    <span>Database engine</span>
                    <input value={draft.database.engine.toUpperCase()} disabled />
                  </label>
                  {draft.database.engine === "postgres" && (
                    <>
                      <label>
                        <span>Database / Schema</span>
                        <input
                          value={`${draft.database.database ?? "wealth_core"}.${draft.database.schema ?? "public"}`}
                          onChange={(e) => {
                            const [db, sc] = e.target.value.split(".");
                            setDraft({ ...draft, database: { ...draft.database!, database: db || "", schema: sc || "public" } });
                          }}
                        />
                      </label>
                    </>
                  )}
                  {draft.database.engine === "dynamodb" && (
                    <label>
                      <span>Table name &amp; AWS region</span>
                      <input
                        value={`${draft.database.tableName ?? ""} (${draft.database.region ?? "us-east-1"})`}
                        onChange={(e) => setDraft({ ...draft, database: { ...draft.database!, tableName: e.target.value.split(" ")[0] } })}
                      />
                    </label>
                  )}
                  {draft.database.engine === "snowflake" && (
                    <label>
                      <span>Warehouse · Database · Role</span>
                      <input
                        value={`${draft.database.warehouse ?? ""} · ${draft.database.database ?? ""} · ${draft.database.role ?? ""}`}
                        onChange={(e) => {
                          const [wh, db, role] = e.target.value.split("·").map((s) => s.trim());
                          setDraft({ ...draft, database: { ...draft.database!, warehouse: wh, database: db, role } });
                        }}
                      />
                    </label>
                  )}
                </>
              )}

              <label>
                <span>Authentication mode</span>
                <select
                  value={draft.auth.mode}
                  onChange={(e) => setDraft({ ...draft, auth: { ...draft.auth, mode: e.target.value as ConnectorAuthMode } })}
                >
                  {AUTH_MODE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Vault secret reference ID</span>
                <input
                  list="vault-secret-keys"
                  value={draft.auth.vaultSecretId ?? ""}
                  placeholder="e.g. salesforce_360_oauth"
                  onChange={(e) => setDraft({ ...draft, auth: { ...draft.auth, vaultSecretId: e.target.value } })}
                />
                <datalist id="vault-secret-keys">
                  {(view?.vaultSecretKeys ?? []).map((k) => <option key={k} value={k} />)}
                </datalist>
              </label>

              {(draft.auth.mode === "oauth2_client_credentials" || draft.auth.mode === "oauth2_jwt_bearer") && (
                <label className="span-2">
                  <span>OAuth 2.0 Token URL</span>
                  <input
                    value={draft.auth.tokenUrl ?? ""}
                    placeholder="https://login.salesforce.com/services/oauth2/token"
                    onChange={(e) => setDraft({ ...draft, auth: { ...draft.auth, tokenUrl: e.target.value } })}
                  />
                </label>
              )}

              <label>
                <span>Store new secret in AES-256-GCM Vault (optional key)</span>
                <input
                  value={draft.newSecretKey ?? ""}
                  placeholder="Optional new secret key"
                  onChange={(e) => setDraft({ ...draft, newSecretKey: e.target.value })}
                />
              </label>
              <label>
                <span>Secret value (write-only, never exported)</span>
                <input
                  type="password"
                  value={draft.newSecretValue ?? ""}
                  placeholder="Optional token / client secret"
                  onChange={(e) => setDraft({ ...draft, newSecretValue: e.target.value })}
                />
              </label>

              <label className="onboarding-checkbox span-2">
                <input
                  type="checkbox"
                  checked={draft.sandboxMode}
                  onChange={(e) => setDraft({ ...draft, sandboxMode: e.target.checked })}
                />
                <span><strong>Sandbox dry-run mode</strong> (validates schemas, rate limits, retries, and returns verified mock payloads without external network calls)</span>
              </label>
            </div>
          )}

          {wizardTab === "import" && (
            <div className="onboarding-import-box">
              <div className="onboarding-import-modes">
                <button type="button" className={importKind === "curl" ? "is-active" : ""} onClick={() => setImportKind("curl")}>
                  Paste cURL
                </button>
                <button
                  type="button"
                  className={importKind === "openapi" ? "is-active" : ""}
                  onClick={() => {
                    setImportKind("openapi");
                    if (importRaw.trim().startsWith("curl")) {
                      setImportRaw(JSON.stringify({
                        openapi: "3.0.3",
                        info: { title: "Custodian Portfolio API", version: "1.0.0" },
                        servers: [{ url: "https://api.custodian.example/v1" }],
                        paths: {
                          "/accounts/{accountId}/holdings": {
                            get: {
                              operationId: "getAccountHoldings",
                              summary: "Get account holdings",
                              parameters: [{ name: "accountId", in: "path", required: true }],
                            },
                          },
                          "/accounts/{accountId}/transfers": {
                            post: {
                              operationId: "initiateTransfer",
                              summary: "Initiate account transfer",
                              parameters: [{ name: "accountId", in: "path", required: true }],
                            },
                          },
                        },
                      }, null, 2));
                    }
                  }}
                >
                  Paste OpenAPI 3.x JSON
                </button>
              </div>
              <label>
                <span>{importKind === "curl" ? "cURL command" : "OpenAPI 3.x JSON specification"}</span>
                <textarea rows={6} value={importRaw} onChange={(e) => setImportRaw(e.target.value)} />
              </label>
              {importKind === "curl" && (
                <label>
                  <span>Sample JSON response (for closed output schema inference)</span>
                  <textarea rows={3} value={importSampleJson} onChange={(e) => setImportSampleJson(e.target.value)} />
                </label>
              )}
              <div>
                <button type="button" className="onboarding-primary-btn" disabled={busy} onClick={() => void handleParseSource()}>
                  <Sparkles size={14} /> Parse &amp; Auto-Fill Tool Contracts
                </button>
              </div>
            </div>
          )}

          {wizardTab === "resilience" && (
            <div className="onboarding-form-grid">
              <label>
                <span>Rate limit (requests / minute)</span>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={draft.resilience.requestsPerMinute}
                  onChange={(e) => setDraft({ ...draft, resilience: { ...draft.resilience, requestsPerMinute: Number(e.target.value) || 60 } })}
                />
              </label>
              <label>
                <span>Burst capacity (TokenBucket)</span>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={draft.resilience.burst}
                  onChange={(e) => setDraft({ ...draft, resilience: { ...draft.resilience, burst: Number(e.target.value) || 10 } })}
                />
              </label>
              <label>
                <span>Max retries (429 / 5xx exponential backoff)</span>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={draft.resilience.maxRetries}
                  onChange={(e) => setDraft({ ...draft, resilience: { ...draft.resilience, maxRetries: Number(e.target.value) || 0 } })}
                />
              </label>
              <label>
                <span>Base retry backoff (ms)</span>
                <input
                  type="number"
                  min={50}
                  max={10000}
                  value={draft.resilience.retryBackoffMs}
                  onChange={(e) => setDraft({ ...draft, resilience: { ...draft.resilience, retryBackoffMs: Number(e.target.value) || 250 } })}
                />
              </label>
              <label>
                <span>Circuit breaker failure threshold</span>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={draft.resilience.circuitFailureThreshold}
                  onChange={(e) => setDraft({ ...draft, resilience: { ...draft.resilience, circuitFailureThreshold: Number(e.target.value) || 5 } })}
                />
              </label>
              <label>
                <span>Request timeout (ms)</span>
                <input
                  type="number"
                  min={500}
                  max={60000}
                  value={draft.resilience.timeoutMs}
                  onChange={(e) => setDraft({ ...draft, resilience: { ...draft.resilience, timeoutMs: Number(e.target.value) || 8000 } })}
                />
              </label>
              <label className="span-2">
                <span>Idempotency key header (for safe write retries)</span>
                <input
                  value={draft.resilience.idempotencyKeyHeader ?? ""}
                  placeholder="Idempotency-Key"
                  onChange={(e) => setDraft({ ...draft, resilience: { ...draft.resilience, idempotencyKeyHeader: e.target.value || undefined } })}
                />
              </label>
            </div>
          )}

          {wizardTab === "tools" && (
            <div className="onboarding-tools-list">
              {draft.tools.map((tool, idx) => (
                <div key={tool.toolRef + idx} className="onboarding-tool-item">
                  <div className="onboarding-tool-head">
                    <div>
                      <strong>{tool.name}</strong>
                      <code>{tool.toolRef}</code>
                    </div>
                    <div className="onboarding-tool-badges">
                      <span className={"onboarding-pill " + (tool.effect === "write" ? "is-write" : "is-read")}>
                        {tool.effect === "write" ? "UPDATE / WRITE" : "SELECT / READ"}
                      </span>
                      {tool.requiresApproval && (
                        <span className="onboarding-pill is-approval">
                          <ShieldCheck size={11} /> {tool.dualControl ? "Dual-Control Approval" : "Approval Gated"}
                        </span>
                      )}
                      {tool.piiFields.length > 0 && (
                        <span className="onboarding-pill is-pii">
                          <Lock size={11} /> PII: {tool.piiFields.join(", ")}
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="onboarding-tool-desc">{tool.description}</p>
                  {tool.sqlTemplate && (
                    <label className="onboarding-sql-field">
                      <span>Parameterized Read-Only SQL Template (DDL/DML blocked automatically)</span>
                      <textarea
                        rows={2}
                        value={tool.sqlTemplate}
                        onChange={(e) => {
                          const nextTools = draft.tools.map((t, i) => (i === idx ? { ...t, sqlTemplate: e.target.value } : t));
                          setDraft({ ...draft, tools: nextTools });
                        }}
                      />
                    </label>
                  )}
                  {tool.graphqlQuery && (
                    <div className="onboarding-code-box">
                      <span>AEM GraphQL Persisted Query</span>
                      <code>{tool.graphqlQuery}</code>
                    </div>
                  )}
                  {tool.endpoint && !tool.sqlTemplate && (
                    <div className="onboarding-endpoint-line">
                      <strong>{tool.method ?? "GET"}</strong> <code>{tool.endpoint}</code>
                    </div>
                  )}
                  <div className="onboarding-mutability-row">
                    <span><strong>Read-only fields:</strong> {tool.readOnlyFields.join(", ") || "—"}</span>
                    {tool.updatableFields.length > 0 && (
                      <span><strong>Updatable inputs:</strong> {tool.updatableFields.join(", ")}</span>
                    )}
                  </div>
                </div>
              ))}
              <div className="onboarding-publish-opts">
                <label className="onboarding-checkbox">
                  <input
                    type="checkbox"
                    checked={draft.autoPublishSmassModel}
                    onChange={(e) => setDraft({ ...draft, autoPublishSmassModel: e.target.checked })}
                  />
                  <span>Auto-link closed-schema <code>smass</code> Virtual Data Model</span>
                </label>
                <label className="onboarding-checkbox">
                  <input
                    type="checkbox"
                    checked={draft.autoExposeSphotonFields}
                    onChange={(e) => setDraft({ ...draft, autoExposeSphotonFields: e.target.checked })}
                  />
                  <span>Auto-expose verified read fields to <code>sphoton</code> UI Studio</span>
                </label>
              </div>
            </div>
          )}

          {testResult && (
            <div className={"onboarding-test-result " + (testResult.ok ? "is-ok" : "is-fail")}>
              <div className="onboarding-test-head">
                <strong>
                  {testResult.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                  {" "}HTTP {testResult.httpStatus} · {testResult.latencyMs}ms · {testResult.attempts} attempt(s)
                  {testResult.retriesUsed > 0 ? ` (${testResult.retriesUsed} retry)` : ""} · CB: {testResult.circuitState}
                </strong>
                <span>{testResult.authSummary}</span>
              </div>
              <p>{testResult.message}</p>
              {Object.keys(testResult.sampleOutput).length > 0 && (
                <pre>{JSON.stringify(testResult.sampleOutput, null, 2)}</pre>
              )}
            </div>
          )}

          <footer className="onboarding-wizard-foot">
            <div className="onboarding-test-btns">
              <button type="button" className="secondary-button" disabled={busy} onClick={() => void handleTestDraft()}>
                <Play size={13} /> Test Connection
              </button>
              <button type="button" className="secondary-button" disabled={busy} onClick={() => void handleTestDraft({ simulateTransient5xx: true })}>
                Test 503 Retry
              </button>
              <button type="button" className="secondary-button" disabled={busy} onClick={() => void handleTestDraft({ simulateRateLimit: true })}>
                Test 429 Limit
              </button>
            </div>
            <button type="button" className="onboarding-primary-btn" disabled={busy} onClick={() => void handleOnboard()}>
              <Sparkles size={14} /> Onboard &amp; Publish to sfield + sphoton
            </button>
          </footer>
        </section>
      )}

      {/* Pre-Built Connector Catalog */}
      <section className="onboarding-section" aria-label="Pre-built connector catalog">
        <div className="onboarding-section-head">
          <h2>Pre-Built Connector Catalog</h2>
          <div className="onboarding-filter-bar" role="tablist" aria-label="Connector categories">
            {CATEGORY_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={filter === t.id}
                className={"onboarding-filter-pill" + (filter === t.id ? " is-active" : "")}
                onClick={() => setFilter(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="onboarding-catalog-grid">
          {filteredTemplates.map((tpl) => (
              <article key={tpl.templateId} className="onboarding-card">
                <div className="onboarding-card-top">
                  <ConnectorIconBadge
                    templateId={tpl.templateId}
                    category={tpl.category}
                    databaseEngine={tpl.defaultDatabase?.engine}
                    size="md"
                  />
                  <span className="onboarding-badge">{tpl.badge}</span>
                </div>
                <h3>{tpl.name}</h3>
                <p className="onboarding-card-vendor">{tpl.vendor}</p>
                <p className="onboarding-card-desc">{tpl.description}</p>
                <div className="onboarding-cap-chips">
                  {tpl.capabilities.slice(0, 3).map((cap) => (
                    <span key={cap} className="onboarding-cap-chip">{cap}</span>
                  ))}
                </div>
                <div className="onboarding-card-foot">
                  <span className="onboarding-card-meta">
                    {tpl.defaultTools.length} tool{tpl.defaultTools.length === 1 ? "" : "s"} · {tpl.defaultResilience.requestsPerMinute} rpm · {tpl.defaultResilience.maxRetries} retries
                  </span>
                  <button type="button" className="onboarding-card-cta" onClick={() => openTemplate(tpl)}>
                    Onboard <ArrowRight size={13} aria-hidden="true" />
                  </button>
                </div>
              </article>
          ))}
        </div>
      </section>

      {/* Active Onboarded Connectors */}
      <section className="onboarding-section" aria-label="Onboarded connectors">
        <div className="onboarding-section-head">
          <h2>Onboarded Connectors ({view?.connectors.length ?? 0})</h2>
        </div>
        {!view?.connectors.length ? (
          <div className="onboarding-empty">
            No external connectors onboarded yet. Pick any pre-built connector above (REST APIs, PostgreSQL, DynamoDB, Snowflake, Salesforce 360, Segment CDP, or Adobe AEM) or onboard via chat in <a href={adminPaths.system}>System Config</a>.
          </div>
        ) : (
          <div className="onboarding-active-list">
            {view.connectors.map((conn) => (
                <article key={conn.id} className="onboarding-active-row">
                  <div className="onboarding-active-main">
                    <div className="onboarding-active-title">
                      <ConnectorIconBadge
                        templateId={conn.templateId}
                        category={conn.category}
                        databaseEngine={conn.database?.engine}
                        size="sm"
                      />
                      <strong>{conn.name}</strong>
                      <code>{conn.id}</code>
                      <span className="onboarding-badge">{conn.domainId}</span>
                      <span className={"onboarding-pill " + (conn.circuitState === "open" ? "is-write" : "is-read")}>
                        CB: {conn.circuitState}
                      </span>
                    </div>
                    <p className="onboarding-active-meta">
                      Auth: <strong>{conn.auth.mode}</strong>{conn.auth.vaultSecretId ? ` (Vault:${conn.auth.vaultSecretId})` : ""} ·{" "}
                      Resilience: <strong>{conn.resilience.requestsPerMinute} rpm / {conn.resilience.maxRetries} retries</strong> ·{" "}
                      Tools: {conn.tools.map((t) => t.toolRef).join(", ")} ·{" "}
                      sphoton fields: <strong>{conn.sphotonExposedCount}</strong>
                    </p>
                  </div>
                  <div className="onboarding-active-actions">
                    <button type="button" className="secondary-button" disabled={busy} onClick={() => void handleTestExisting(conn.id)}>
                      <Play size={12} /> Test
                    </button>
                    {conn.circuitState !== "closed" && (
                      <button type="button" className="secondary-button" disabled={busy} onClick={() => void handleResetCircuit(conn.id)}>
                        Reset CB
                      </button>
                    )}
                    <button type="button" className="secondary-button" disabled={busy} onClick={() => void handleDelete(conn.id, conn.domainId)}>
                      <Trash2 size={12} /> Remove
                    </button>
                  </div>
                </article>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
