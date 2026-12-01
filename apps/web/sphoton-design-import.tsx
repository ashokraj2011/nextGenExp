import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ClipboardPaste,
  Database,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  Plug,
  Sparkles,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import type { DisplayExperience } from "../../packages/contracts/surface";
import type { UiDesign } from "../../packages/contracts/ui-layout";
import type {
  FigmaMcpProbeResult,
  SphotonDesignImportResult,
} from "../server/figma-mcp-import";
import { api, toolSetupErrorMessage } from "./api";
import { ExperienceLayoutPreview } from "./surface";
import "./sphoton-design-import.css";

const MCP_PRESETS = [
  { label: "Figma Desktop MCP", url: "http://127.0.0.1:3845/mcp" },
  { label: "Figma Remote MCP", url: "https://mcp.figma.com/mcp" },
] as const;

const SAMPLE_SCENARIOS: Array<{
  label: string;
  domainId: DomainPackId;
  figmaUrl: string;
  prompt: string;
}> = [
  {
    label: "Wealth · Portfolio & Goal Frame",
    domainId: "wealth",
    figmaUrl: "https://www.figma.com/design/demoWealthFile123/Portfolio-Goal-Overview?node-id=12-48",
    prompt: "Import this portfolio overview frame: bind total portfolio, equities, cash reserve, and home savings goal progress bar to live data, plus a governed savings contribution form.",
  },
  {
    label: "IT Ops · P1 War Room Frame",
    domainId: "it_ops",
    figmaUrl: "https://www.figma.com/design/demoOpsFile456/Checkout-P1-Incident-Card?node-id=4-19",
    prompt: "Import this SRE incident card: bind live incident ID, service, error rate, p95 latency, release version, and rollback status.",
  },
  {
    label: "Sales RevOps · Deal Desk Frame",
    domainId: "sales_revops",
    figmaUrl: "https://www.figma.com/design/demoSalesFile789/Enterprise-Deal-Desk-Card?node-id=8-31",
    prompt: "Import this executive deal desk card: bind account name, ARR, requested discount %, win probability progress bar, and close date.",
  },
];

function parseFigmaUrlPreview(raw: string): { fileKey: string; nodeId?: string; slug?: string } | null {
  try {
    const u = new URL(raw.trim());
    if (!/figma\.com$/i.test(u.hostname)) return null;
    const parts = u.pathname.split("/").filter(Boolean);
    const idx = parts.findIndex((p) => p === "design" || p === "file" || p === "proto" || p === "board");
    if (idx < 0 || !parts[idx + 1]) return null;
    const isBranch = parts[idx + 2] === "branch" && Boolean(parts[idx + 3]);
    const fileKey = isBranch ? parts[idx + 3]! : parts[idx + 1]!;
    const rawSlug = isBranch ? parts[idx + 4] : parts[idx + 2];
    const slug = rawSlug ? decodeURIComponent(rawSlug).replace(/[-_]+/g, " ") : undefined;
    const node = u.searchParams.get("node-id") || u.searchParams.get("node_id") || undefined;
    return { fileKey, nodeId: node ? node.replace(/-/g, ":") : undefined, slug };
  } catch {
    return null;
  }
}

export function SphotonDesignImport({
  domainId,
  onDomainChange,
  onApplyDesign,
}: {
  domainId: DomainPackId;
  onDomainChange?: (domain: DomainPackId) => void;
  onApplyDesign: (design: UiDesign, notice: string, targetDomain: DomainPackId) => void;
}) {
  const [mcpUrl, setMcpUrl] = useState("http://127.0.0.1:3845/mcp");
  const [figmaToken, setFigmaToken] = useState("");
  const [figmaUrl, setFigmaUrl] = useState("");
  const [prompt, setPrompt] = useState("");
  const [imageDataUrl, setImageDataUrl] = useState<string>("");
  const [imageName, setImageName] = useState<string>("");
  const [dragOver, setDragOver] = useState(false);

  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<FigmaMcpProbeResult | null>(null);

  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<SphotonDesignImportResult | null>(null);
  const [resultDomain, setResultDomain] = useState<DomainPackId>(domainId);
  const [livePreview, setLivePreview] = useState<DisplayExperience | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const parsedFigma = useMemo(() => parseFigmaUrlPreview(figmaUrl), [figmaUrl]);

  const loadImageFile = useCallback((file: File) => {
    if (!file.type.startsWith("image/")) {
      setError("Please upload a PNG, JPG, or WebP screenshot image.");
      return;
    }
    if (file.size > 4.5 * 1024 * 1024) {
      setError("Image exceeds 4.5 MB limit. Export at 1x or 2x PNG/WebP.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImageDataUrl(reader.result);
        setImageName(file.name || "pasted-screenshot.png");
        setError("");
      }
    };
    reader.readAsDataURL(file);
  }, []);

  // Support Cmd+V / Ctrl+V screenshot paste anywhere while this tab is open
  useEffect(() => {
    const onWindowPaste = (e: globalThis.ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            loadImageFile(file);
            break;
          }
        }
      }
    };
    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, [loadImageFile]);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) loadImageFile(file);
  };

  const handlePasteArea = (e: ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          loadImageFile(file);
          return;
        }
      }
    }
  };

  async function testMcpConnection() {
    if (!mcpUrl.trim()) return;
    setProbing(true);
    setError("");
    try {
      const res = await api.probeFigmaMcp(mcpUrl.trim(), figmaToken.trim() || undefined);
      setProbeResult(res);
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setProbing(false);
    }
  }

  async function runImport(override?: { figmaUrl?: string; prompt?: string; domainId?: DomainPackId }) {
    const targetDomain = override?.domainId ?? domainId;
    const effectiveFigmaUrl = (override?.figmaUrl ?? figmaUrl).trim();
    const effectivePrompt = (override?.prompt ?? prompt).trim();
    if (!effectiveFigmaUrl && !imageDataUrl && !effectivePrompt) {
      setError("Paste a Figma link, upload/paste a screenshot, or describe the layout you want to import.");
      return;
    }
    setImporting(true);
    setError("");
    setLivePreview(null);
    try {
      const imported = await api.importDesignToSphoton(
        {
          ...(effectivePrompt ? { prompt: effectivePrompt } : {}),
          ...(effectiveFigmaUrl ? { figmaUrl: effectiveFigmaUrl } : {}),
          ...(mcpUrl.trim() && effectiveFigmaUrl ? { figmaMcpUrl: mcpUrl.trim() } : {}),
          ...(figmaToken.trim() ? { figmaToken: figmaToken.trim() } : {}),
          ...(imageDataUrl ? { imageDataUrl, imageName: imageName || "screenshot.png" } : {}),
        },
        targetDomain,
      );
      setResult(imported);
      setResultDomain(targetDomain);
      setPreviewLoading(true);
      try {
        const preview = await api.previewUiLayout(imported.design, undefined, targetDomain);
        setLivePreview(preview);
      } catch {
        setLivePreview(null);
      } finally {
        setPreviewLoading(false);
      }
    } catch (err) {
      setError(toolSetupErrorMessage(err));
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="sdi-shell" onPaste={handlePasteArea}>
      <div className="sdi-two-col">
        {/* Left Pane: Figma MCP + Screenshot + Prompt Controls */}
        <section className="sdi-panel" aria-label="Import design from Figma MCP or screenshot">
          <header className="sdi-panel-head">
            <div>
              <span className="sdi-kicker">
                <Sparkles size={12} aria-hidden="true" /> Design-to-sphoton Importer
              </span>
              <h2>Import from Figma MCP or Screenshot</h2>
              <p>
                Pull design frames, tokens, and screenshots straight from a live <strong>Figma MCP</strong> server —
                or drag-drop / paste (<code>Cmd+V</code>) any UI mockup — and auto-bind every slot to live{" "}
                <code>smass</code> &amp; <code>sfield</code> data.
              </p>
            </div>
          </header>

          {error && (
            <div className="sdi-alert is-error" role="alert">
              <XCircle size={15} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* 1. Figma MCP Connection */}
          <div className="sdi-card">
            <div className="sdi-card-head">
              <strong><Plug size={14} aria-hidden="true" /> 1. Figma MCP Server</strong>
              <div className="sdi-preset-pills">
                {MCP_PRESETS.map((p) => (
                  <button
                    key={p.url}
                    type="button"
                    className={"sdi-preset-pill" + (mcpUrl === p.url ? " is-active" : "")}
                    onClick={() => setMcpUrl(p.url)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="sdi-mcp-row">
              <input
                aria-label="Figma MCP Server URL"
                value={mcpUrl}
                onChange={(e) => setMcpUrl(e.target.value)}
                placeholder="http://127.0.0.1:3845/mcp"
              />
              <button
                type="button"
                className="ui-button ui-button-outline ui-compact-btn"
                disabled={probing || !mcpUrl.trim()}
                onClick={() => void testMcpConnection()}
              >
                {probing ? <Loader2 size={13} className="sdi-spin" aria-hidden="true" /> : <Plug size={13} aria-hidden="true" />}
                Test MCP
              </button>
            </div>

            {probeResult && (
              <div className={"sdi-probe-box " + (probeResult.connected ? "is-ok" : "is-warn")} role="status">
                <div className="sdi-probe-head">
                  {probeResult.connected ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                  <span>{probeResult.message}</span>
                </div>
                {probeResult.tools.length > 0 && (
                  <div className="sdi-tool-chips">
                    {probeResult.tools.slice(0, 8).map((t) => (
                      <code key={t.name}>{t.name}</code>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="sdi-field-grid">
              <label>
                <span>Figma Frame / Node URL</span>
                <input
                  value={figmaUrl}
                  onChange={(e) => setFigmaUrl(e.target.value)}
                  placeholder="https://www.figma.com/design/<fileKey>/<name>?node-id=1-2"
                />
              </label>
              <label>
                <span>Access / MCP Bearer Token (optional)</span>
                <input
                  type="password"
                  value={figmaToken}
                  onChange={(e) => setFigmaToken(e.target.value)}
                  placeholder="figd_... or Vault/MCP token"
                />
              </label>
            </div>

            {parsedFigma && (
              <div className="sdi-parsed-pill">
                <Link2 size={12} aria-hidden="true" />
                <span>
                  File: <code>{parsedFigma.fileKey}</code>
                  {parsedFigma.nodeId && <> · Node: <code>{parsedFigma.nodeId}</code></>}
                  {parsedFigma.slug && <> · Frame: <strong>{parsedFigma.slug}</strong></>}
                </span>
              </div>
            )}
          </div>

          {/* 2. Screenshot / Mockup Upload */}
          <div className="sdi-card">
            <div className="sdi-card-head">
              <strong><ImageIcon size={14} aria-hidden="true" /> 2. Screenshot or Mockup Upload</strong>
              <span className="sdi-hint"><ClipboardPaste size={12} aria-hidden="true" /> Supports drag-drop or Cmd+V paste</span>
            </div>

            {imageDataUrl ? (
              <div className="sdi-thumb-box">
                <img src={imageDataUrl} alt={imageName || "Uploaded design mockup"} className="sdi-thumb-img" />
                <div className="sdi-thumb-meta">
                  <strong>{imageName || "Uploaded screenshot"}</strong>
                  <span>Attached for Vision extraction &amp; sphoton layout mapping</span>
                  <button
                    type="button"
                    className="ui-button ui-button-outline ui-compact-btn"
                    onClick={() => { setImageDataUrl(""); setImageName(""); }}
                  >
                    <X size={12} aria-hidden="true" /> Remove image
                  </button>
                </div>
              </div>
            ) : (
              <div
                className={"sdi-dropzone" + (dragOver ? " is-dragover" : "")}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click(); }}
              >
                <Upload size={18} aria-hidden="true" />
                <div>
                  <strong>Drop a Figma export, UI screenshot, or sketch here</strong>
                  <span>PNG, JPG, or WebP up to 4.5 MB — or press Cmd+V anywhere to paste from clipboard</span>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) loadImageFile(f);
                    e.target.value = "";
                  }}
                />
              </div>
            )}
          </div>

          {/* 3. Binding Instructions + Quick Samples */}
          <div className="sdi-card">
            <div className="sdi-card-head">
              <strong><Database size={14} aria-hidden="true" /> 3. Live Data Binding Instructions</strong>
              <span className="sdi-domain-badge">Workspace: {domainId}</span>
            </div>
            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Optional: tell sphoton how to bind visual metrics or forms to live smass/sfield fields…"
            />

            <div className="sdi-samples">
              <span>Quick test frames:</span>
              {SAMPLE_SCENARIOS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  className="sdi-sample-chip"
                  disabled={importing}
                  onClick={() => {
                    onDomainChange?.(s.domainId);
                    setFigmaUrl(s.figmaUrl);
                    setPrompt(s.prompt);
                    void runImport({ figmaUrl: s.figmaUrl, prompt: s.prompt, domainId: s.domainId });
                  }}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="sdi-actions-foot">
              <button
                type="button"
                className="ui-button ui-button-primary"
                disabled={importing || (!figmaUrl.trim() && !imageDataUrl && !prompt.trim())}
                onClick={() => void runImport()}
              >
                {importing ? (
                  <>
                    <Loader2 size={14} className="sdi-spin" aria-hidden="true" /> Importing &amp; Binding Live Data…
                  </>
                ) : (
                  <>
                    <Sparkles size={14} aria-hidden="true" /> Import &amp; Bind to sphoton
                  </>
                )}
              </button>
            </div>
          </div>
        </section>

        {/* Right Pane: Live Hydrated A2UI Preview & Binding Report */}
        <section className="sdi-panel sdi-preview-pane" aria-label="Imported sphoton layout preview">
          <header className="sdi-panel-head sdi-preview-head">
            <div>
              <h2>Live sphoton Preview &amp; Bindings</h2>
              <p>Every imported component is hydrated with real domain data and validated against sphoton contracts.</p>
            </div>
            {result && (
              <button
                type="button"
                className="ui-button ui-button-primary"
                onClick={() => onApplyDesign(result.design, `Imported "${result.design.name}" via ${result.source.replace("_", " ")} (${result.bindingReport.length} bindings).`, resultDomain)}
              >
                Open in Editor <ArrowRight size={14} aria-hidden="true" />
              </button>
            )}
          </header>

          {!result ? (
            <div className="sdi-empty-preview">
              <Layers size={28} aria-hidden="true" />
              <strong>Ready to convert Figma frames or screenshots into live A2UI surfaces</strong>
              <p>
                Connect your Figma MCP server, upload/paste a screenshot, or click any quick test frame on the left to
                preview a live data-bound <code>sphoton</code> layout here.
              </p>
            </div>
          ) : (
            <div className="sdi-result-stack">
              <div className="sdi-provenance-bar">
                <span className={`sdi-source-badge is-${result.source}`}>
                  {result.source === "figma_mcp"
                    ? "Figma MCP Live"
                    : result.source === "figma_api"
                      ? "Figma REST API"
                      : result.source === "screenshot_vision"
                        ? "Screenshot Vision"
                        : result.source === "copilot_llm"
                          ? "Copilot ACP"
                          : "Smart Synthesizer"}
                </span>
                <span className="sdi-provenance-text">{result.sourceSummary}</span>
              </div>

              {(result.extractedTokens.length > 0 || result.mcpToolsUsed.length > 0 || result.extractedLayers.length > 0) && (
                <div className="sdi-tokens-row">
                  {result.mcpToolsUsed.map((tool) => (
                    <span key={tool} className="sdi-meta-pill">MCP: <code>{tool}</code></span>
                  ))}
                  {result.extractedTokens.map((tok) => (
                    <span key={`${tok.name}-${tok.value}`} className="sdi-meta-pill">
                      {tok.kind === "color" && (
                        <i className="sdi-swatch" style={{ background: tok.value }} aria-hidden="true" />
                      )}
                      <code>{tok.value}</code>
                    </span>
                  ))}
                  {result.extractedLayers.length > 0 && (
                    <span className="sdi-meta-pill">{result.extractedLayers.length} Figma layers parsed</span>
                  )}
                </div>
              )}

              {/* Live Hydrated A2UI Preview */}
              <div className="sdi-live-frame">
                <div className="sdi-live-frame-head">
                  <span>Live A2UI Surface Preview · <strong>{result.design.name}</strong></span>
                  <span>{result.design.slots.length} slot(s)</span>
                </div>
                {previewLoading ? (
                  <p className="sdi-loading-note"><Loader2 size={14} className="sdi-spin" /> Hydrating live data bindings…</p>
                ) : livePreview ? (
                  <ExperienceLayoutPreview data={livePreview} />
                ) : (
                  <p className="sdi-loading-note">Preview ready inside sphoton Editor — click “Open in Editor” to customize &amp; publish.</p>
                )}
              </div>

              {/* Auto-Mapped Bindings Table */}
              {result.bindingReport.length > 0 && (
                <div className="sdi-bindings-card">
                  <h3>Auto-Mapped Live Data Bindings ({result.bindingReport.length})</h3>
                  <table className="sdi-bindings-table">
                    <thead>
                      <tr>
                        <th>Visual Element</th>
                        <th>Live smass / sfield Binding</th>
                        <th>Mode</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.bindingReport.map((b, idx) => (
                        <tr key={`${b.slotId}-${b.element}-${idx}`}>
                          <td><strong>{b.element}</strong></td>
                          <td><code>{b.binding}</code></td>
                          <td>
                            <span className={`sdi-mode-tag is-${b.mode}`}>
                              {b.mode === "live_read" ? "SELECT · Live" : b.mode === "governed_write" ? "UPDATE · Governed" : "Static"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
