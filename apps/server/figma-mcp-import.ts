/**
 * Figma MCP + Screenshot Multimodal Importer for sphoton UI Studio.
 *
 * Connects to any Streamable HTTP / SSE Figma MCP server (e.g. Figma Desktop MCP at
 * http://127.0.0.1:3845/mcp, Figma Remote MCP at https://mcp.figma.com/mcp, or a custom
 * MCP bridge), falls back gracefully to the Figma REST API or uploaded/pasted screenshots,
 * and synthesizes a live data-bound `UiDesign` mapped onto active `smass` / `sfield` fields.
 */
import { z } from "zod";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import type { UiDesign, UiTargetOption } from "../../packages/contracts/ui-layout";
import type { SphotonBindingCatalog } from "../../packages/sphoton";
import type { GatewaySettings } from "./gateway";
import { generateBoundUiLayoutWithLlm } from "./ui-layout-generator";

const MCP_PROTOCOL_VERSION = "2025-03-26";

export const figmaMcpProbeSchema = z.object({
  serverUrl: z.string().trim().url().max(300),
  authToken: z.string().trim().max(400).optional(),
}).strict();

export const sphotonDesignImportSchema = z.object({
  prompt: z.string().trim().max(1200).optional(),
  figmaUrl: z.string().trim().max(500).optional(),
  figmaMcpUrl: z.string().trim().max(300).optional(),
  figmaToken: z.string().trim().max(400).optional(),
  imageDataUrl: z.string().max(6 * 1024 * 1024).optional(),
  imageName: z.string().trim().max(140).optional(),
}).strict().refine(
  (v) => Boolean(v.prompt?.trim() || v.figmaUrl?.trim() || v.imageDataUrl?.trim()),
  { message: "Provide a Figma URL, an uploaded/pasted screenshot, or a design description." },
);

export type SphotonDesignImportInput = z.infer<typeof sphotonDesignImportSchema>;

export interface ParsedFigmaUrl {
  fileKey: string;
  nodeId?: string;
  slug?: string;
}

export interface FigmaMcpProbeResult {
  connected: boolean;
  serverUrl: string;
  tools: Array<{ name: string; description?: string }>;
  hasDesignContext: boolean;
  hasScreenshot: boolean;
  hasVariableDefs: boolean;
  message: string;
}

export interface ImportedDesignToken {
  name: string;
  value: string;
  kind: "color" | "spacing" | "typography" | "variable";
}

export interface ImportedBindingMapping {
  element: string;
  slotId: string;
  binding: string;
  mode: "live_read" | "governed_write" | "static";
}

export interface SphotonDesignImportResult {
  design: UiDesign;
  source: "figma_mcp" | "figma_api" | "screenshot_vision" | "copilot_llm" | "synthesizer";
  sourceSummary: string;
  mcpServerUrl?: string;
  mcpToolsUsed: string[];
  figmaMeta?: ParsedFigmaUrl;
  extractedTokens: ImportedDesignToken[];
  extractedLayers: string[];
  screenshotPreviewUrl?: string;
  boundKeys: string[];
  boundToolFields: string[];
  bindingReport: ImportedBindingMapping[];
  summary: string;
}

export function parseFigmaDesignUrl(rawUrl: string): ParsedFigmaUrl | null {
  try {
    const u = new URL(rawUrl.trim());
    if (!/figma\.com$/i.test(u.hostname)) return null;
    const parts = u.pathname.split("/").filter(Boolean);
    const markerIdx = parts.findIndex((p) => p === "design" || p === "file" || p === "proto" || p === "board");
    if (markerIdx < 0 || !parts[markerIdx + 1]) return null;
    // Handle /design/:fileKey/branch/:branchKey/:slug cleanly
    const isBranch = parts[markerIdx + 2] === "branch" && Boolean(parts[markerIdx + 3]);
    const fileKey = isBranch ? parts[markerIdx + 3]! : parts[markerIdx + 1]!;
    const rawSlug = isBranch ? parts[markerIdx + 4] : parts[markerIdx + 2];
    const slug = rawSlug ? decodeURIComponent(rawSlug).replace(/[-_]+/g, " ") : undefined;
    const rawNode = u.searchParams.get("node-id") || u.searchParams.get("node_id") || undefined;
    const nodeId = rawNode ? rawNode.replace(/-/g, ":") : undefined;
    return { fileKey, nodeId, slug };
  } catch {
    return null;
  }
}

function parseDataUrl(dataUrl: string): { base64: string; mimeType: string } | null {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  return {
    mimeType: match[1] === "image/jpg" ? "image/jpeg" : match[1]!,
    base64: match[2]!,
  };
}

function extractColorTokens(text: string): ImportedDesignToken[] {
  const seen = new Set<string>();
  const tokens: ImportedDesignToken[] = [];
  const hexMatches = text.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
  for (const hex of hexMatches) {
    const norm = hex.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    tokens.push({ name: `color_${tokens.length + 1}`, value: norm, kind: "color" });
    if (tokens.length >= 6) break;
  }
  return tokens;
}

/** Reads a JSON-RPC response from JSON or Streamable HTTP text/event-stream. */
async function readMcpJsonRpc(response: Response): Promise<{ result?: unknown; error?: { code: number; message: string } } | null> {
  const ct = response.headers.get("content-type") ?? "";
  const text = await response.text();
  const candidates = ct.includes("text/event-stream")
    ? text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim())
    : [text];
  for (const raw of candidates.reverse()) {
    try {
      const parsed = JSON.parse(raw) as { result?: unknown; error?: { code: number; message: string } };
      if (parsed && (parsed.result !== undefined || parsed.error)) return parsed;
    } catch {
      // continue searching SSE data frames
    }
  }
  return null;
}

async function openMcpSession(serverUrl: string, authToken?: string, signal?: AbortSignal) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (authToken?.trim()) {
    headers.Authorization = `Bearer ${authToken.trim()}`;
  }
  const post = (body: Record<string, unknown>) =>
    fetch(serverUrl, { method: "POST", headers, body: JSON.stringify(body), signal });

  const initRes = await post({
    jsonrpc: "2.0",
    id: "cep_figma_init",
    method: "initialize",
    params: {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "cep-sphoton-studio", version: "1.0.0" },
    },
  });
  if (!initRes.ok) {
    throw new Error(`HTTP ${initRes.status} during MCP initialize`);
  }
  await readMcpJsonRpc(initRes);
  const sessionId = initRes.headers.get("mcp-session-id");
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;
  await post({ jsonrpc: "2.0", method: "notifications/initialized" }).then((r) => r.text()).catch(() => undefined);

  return {
    async call(method: string, params: Record<string, unknown> = {}) {
      const res = await post({ jsonrpc: "2.0", id: `cep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, method, params });
      if (!res.ok) throw new Error(`HTTP ${res.status} on ${method}`);
      const rpc = await readMcpJsonRpc(res);
      if (!rpc) throw new Error(`Empty JSON-RPC response on ${method}`);
      if (rpc.error) throw new Error(rpc.error.message || `MCP error ${rpc.error.code}`);
      return rpc.result;
    },
  };
}

export async function probeFigmaMcpServer(input: {
  serverUrl: string;
  authToken?: string;
  signal?: AbortSignal;
}): Promise<FigmaMcpProbeResult> {
  const timeout = AbortSignal.timeout(5000);
  const combined = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  try {
    const session = await openMcpSession(input.serverUrl, input.authToken, combined);
    const listResult = (await session.call("tools/list", {})) as {
      tools?: Array<{ name?: string; description?: string }>;
    };
    const tools = (listResult?.tools ?? [])
      .filter((t): t is { name: string; description?: string } => typeof t?.name === "string" && t.name.length > 0)
      .map((t) => ({ name: t.name, ...(t.description ? { description: t.description.slice(0, 140) } : {}) }));

    const names = new Set(tools.map((t) => t.name.toLowerCase()));
    const hasDesignContext = names.has("get_design_context") || names.has("get_code") || names.has("get_metadata");
    const hasScreenshot = names.has("get_screenshot") || names.has("get_image");
    const hasVariableDefs = names.has("get_variable_defs") || names.has("get_variables");

    return {
      connected: true,
      serverUrl: input.serverUrl,
      tools,
      hasDesignContext,
      hasScreenshot,
      hasVariableDefs,
      message: `Connected to Figma MCP (${tools.length} tool${tools.length === 1 ? "" : "s"} discovered${hasDesignContext ? " · design context ready" : ""}${hasScreenshot ? " · screenshot ready" : ""}).`,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      connected: false,
      serverUrl: input.serverUrl,
      tools: [],
      hasDesignContext: false,
      hasScreenshot: false,
      hasVariableDefs: false,
      message: `Could not reach Figma MCP at ${input.serverUrl} (${detail}). Enable Figma Desktop Dev Mode MCP or paste a screenshot below.`,
    };
  }
}

async function fetchFromFigmaMcp(input: {
  serverUrl: string;
  authToken?: string;
  parsed: ParsedFigmaUrl;
  signal?: AbortSignal;
}): Promise<{
  connected: boolean;
  toolsUsed: string[];
  designText: string;
  extractedLayers: string[];
  extractedTokens: ImportedDesignToken[];
  image?: { base64: string; mimeType: string };
  note: string;
}> {
  const timeout = AbortSignal.timeout(10_000);
  const combined = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  const toolsUsed: string[] = [];
  const textParts: string[] = [];
  const extractedLayers: string[] = [];
  const extractedTokens: ImportedDesignToken[] = [];
  let image: { base64: string; mimeType: string } | undefined;

  try {
    const session = await openMcpSession(input.serverUrl, input.authToken, combined);
    const listRes = (await session.call("tools/list", {})) as { tools?: Array<{ name?: string }> };
    const available = new Set((listRes?.tools ?? []).map((t) => t.name).filter((n): n is string => typeof n === "string"));

    const baseArgs: Record<string, unknown> = {
      fileKey: input.parsed.fileKey,
      ...(input.parsed.nodeId ? { nodeId: input.parsed.nodeId } : {}),
    };

    const extractToolOutput = (res: unknown) => {
      const obj = res as {
        content?: Array<{ type?: string; text?: string; data?: string; mimeType?: string }>;
        structuredContent?: Record<string, unknown>;
      };
      const texts: string[] = [];
      for (const item of obj?.content ?? []) {
        if (item.type === "text" && typeof item.text === "string") {
          texts.push(item.text);
        } else if (item.type === "image" && typeof item.data === "string" && !image) {
          image = { base64: item.data, mimeType: item.mimeType || "image/png" };
        }
      }
      if (obj?.structuredContent && texts.length === 0) {
        texts.push(JSON.stringify(obj.structuredContent, null, 2));
      }
      return texts.join("\n").trim();
    };

    const designTool = available.has("get_design_context")
      ? "get_design_context"
      : available.has("get_metadata")
        ? "get_metadata"
        : undefined;
    if (designTool) {
      const res = await session.call("tools/call", { name: designTool, arguments: baseArgs });
      const text = extractToolOutput(res);
      if (text) {
        toolsUsed.push(designTool);
        textParts.push(`FIGMA MCP (${designTool}):\n${text.slice(0, 6000)}`);
        for (const token of extractColorTokens(text)) extractedTokens.push(token);
        // Extract quoted/heading layer names or visible text labels
        const labelHits = text.match(/(?:name|title|label|text)["']?\s*[:=]\s*["']([^"'\n]{2,64})["']/gi) ?? [];
        for (const hit of labelHits.slice(0, 16)) {
          const val = hit.replace(/^[^:=]+[:=]\s*["']/, "").replace(/["']$/, "").trim();
          if (val && !extractedLayers.includes(val)) extractedLayers.push(val);
        }
      }
    }

    if (available.has("get_variable_defs")) {
      try {
        const res = await session.call("tools/call", { name: "get_variable_defs", arguments: baseArgs });
        const varText = extractToolOutput(res);
        if (varText) {
          toolsUsed.push("get_variable_defs");
          textParts.push(`FIGMA VARIABLES:\n${varText.slice(0, 2000)}`);
          try {
            const parsedVars = JSON.parse(varText) as Record<string, unknown>;
            for (const [k, v] of Object.entries(parsedVars).slice(0, 10)) {
              const strVal = String(v);
              extractedTokens.push({
                name: k.slice(0, 40),
                value: strVal.slice(0, 48),
                kind: /^#[0-9a-fA-F]{3,8}$/.test(strVal) ? "color" : "variable",
              });
            }
          } catch {
            for (const token of extractColorTokens(varText)) {
              if (!extractedTokens.some((t) => t.value === token.value)) extractedTokens.push(token);
            }
          }
        }
      } catch {
        // Optional variables call
      }
    }

    if (available.has("get_screenshot") && !image) {
      try {
        const res = await session.call("tools/call", { name: "get_screenshot", arguments: baseArgs });
        extractToolOutput(res);
        if (image) toolsUsed.push("get_screenshot");
      } catch {
        // Optional screenshot call
      }
    }

    return {
      connected: toolsUsed.length > 0,
      toolsUsed,
      designText: textParts.join("\n\n"),
      extractedLayers: extractedLayers.slice(0, 16),
      extractedTokens: extractedTokens.slice(0, 10),
      image,
      note: toolsUsed.length > 0
        ? `Imported from live Figma MCP (${toolsUsed.join(", ")})${input.parsed.slug ? ` for "${input.parsed.slug}"` : ""}${image ? " with rendered screenshot" : ""}.`
        : `Connected to Figma MCP at ${input.serverUrl}, but no design payload was returned for ${input.parsed.fileKey}.`,
    };
  } catch (err) {
    return {
      connected: false,
      toolsUsed: [],
      designText: "",
      extractedLayers: [],
      extractedTokens: [],
      note: `Figma MCP (${input.serverUrl}) unavailable: ${err instanceof Error ? err.message : String(err)}.`,
    };
  }
}

function collectFigmaRestNodes(node: unknown, out: string[], limit = 30): string[] {
  if (!node || typeof node !== "object" || out.length >= limit) return out;
  const obj = node as Record<string, unknown>;
  if (typeof obj.characters === "string" && obj.characters.trim()) {
    out.push(obj.characters.trim().slice(0, 120));
  } else if (typeof obj.name === "string" && obj.name.trim() && obj.type !== "DOCUMENT" && obj.type !== "CANVAS") {
    out.push(obj.name.trim().slice(0, 80));
  }
  if (Array.isArray(obj.children)) {
    for (const child of obj.children) collectFigmaRestNodes(child, out, limit);
  }
  return out;
}

async function fetchFromFigmaRest(parsed: ParsedFigmaUrl, token?: string, signal?: AbortSignal): Promise<{
  ok: boolean;
  extractedLayers: string[];
  image?: { base64: string; mimeType: string };
  note: string;
}> {
  const effectiveToken = token?.trim() || process.env.FIGMA_ACCESS_TOKEN?.trim();
  if (!effectiveToken) {
    return { ok: false, extractedLayers: [], note: "" };
  }
  try {
    const headers = { "X-Figma-Token": effectiveToken };
    const endpoint = parsed.nodeId
      ? `https://api.figma.com/v1/files/${encodeURIComponent(parsed.fileKey)}/nodes?ids=${encodeURIComponent(parsed.nodeId)}`
      : `https://api.figma.com/v1/files/${encodeURIComponent(parsed.fileKey)}?depth=3`;
    const res = await fetch(endpoint, { headers, signal });
    if (!res.ok) return { ok: false, extractedLayers: [], note: `Figma REST API returned HTTP ${res.status}.` };
    const json = (await res.json()) as Record<string, unknown>;
    const layers: string[] = [];
    if (parsed.nodeId && json.nodes && typeof json.nodes === "object") {
      const target = (json.nodes as Record<string, { document?: unknown }>)[parsed.nodeId];
      if (target?.document) collectFigmaRestNodes(target.document, layers);
    } else if (json.document) {
      collectFigmaRestNodes(json.document, layers);
    }
    let image: { base64: string; mimeType: string } | undefined;
    if (parsed.nodeId) {
      const imgRes = await fetch(
        `https://api.figma.com/v1/images/${encodeURIComponent(parsed.fileKey)}?ids=${encodeURIComponent(parsed.nodeId)}&format=png&scale=2`,
        { headers, signal },
      );
      if (imgRes.ok) {
        const imgJson = (await imgRes.json()) as { images?: Record<string, string> };
        const pngUrl = imgJson.images?.[parsed.nodeId];
        if (pngUrl) {
          const png = await fetch(pngUrl, { signal });
          if (png.ok) {
            const buf = Buffer.from(await png.arrayBuffer());
            if (buf.byteLength > 0 && buf.byteLength < 3_500_000) {
              image = { base64: buf.toString("base64"), mimeType: "image/png" };
            }
          }
        }
      }
    }
    return {
      ok: true,
      extractedLayers: [...new Set(layers)].slice(0, 16),
      image,
      note: `Imported via Figma REST API (${layers.length} layer/text nodes${image ? " + rendered PNG" : ""}).`,
    };
  } catch {
    return { ok: false, extractedLayers: [], note: "Figma REST API unreachable." };
  }
}

function buildBindingReport(design: UiDesign): ImportedBindingMapping[] {
  const report: ImportedBindingMapping[] = [];
  for (const slot of design.slots) {
    if (slot.kind === "widget") {
      for (const m of slot.metrics) {
        report.push({
          element: m.label,
          slotId: slot.id,
          binding: m.binding ?? (m.staticValue ? `static: ${m.staticValue}` : "unbound"),
          mode: m.binding ? "live_read" : "static",
        });
      }
      if (slot.progressBinding) {
        report.push({
          element: slot.progressLabel || "Progress bar",
          slotId: slot.id,
          binding: slot.progressBinding,
          mode: "live_read",
        });
      }
    } else if (slot.kind === "form") {
      for (const f of slot.fields) {
        report.push({
          element: f.label,
          slotId: slot.id,
          binding: f.defaultBinding ?? f.id,
          mode: "governed_write",
        });
      }
    } else if (slot.kind === "block") {
      report.push({
        element: slot.component,
        slotId: slot.id,
        binding: slot.toolBinding
          ? Object.values(slot.toolBinding.sources).map((s) => s.toolRef).join(", ")
          : slot.component,
        mode: "live_read",
      });
    }
  }
  return report.slice(0, 16);
}

export async function importDesignToSphoton(input: {
  request: SphotonDesignImportInput;
  domainId: DomainPackId;
  validTargets: UiTargetOption[];
  customAttributeKeys?: string[];
  bindingCatalog?: SphotonBindingCatalog;
  capabilityLineagePrompt?: string;
  gateway?: GatewaySettings | null;
  dataDir: string;
  signal?: AbortSignal;
}): Promise<SphotonDesignImportResult> {
  const { request, domainId, validTargets, customAttributeKeys, bindingCatalog, capabilityLineagePrompt, gateway, dataDir, signal } = input;
  const parsedFigma = request.figmaUrl?.trim() ? parseFigmaDesignUrl(request.figmaUrl) : null;
  let image = request.imageDataUrl ? parseDataUrl(request.imageDataUrl) ?? undefined : undefined;
  let source: SphotonDesignImportResult["source"] = "synthesizer";
  const notes: string[] = [];
  const mcpToolsUsed: string[] = [];
  const extractedTokens: ImportedDesignToken[] = [];
  const extractedLayers: string[] = [];
  const contextSections: string[] = [];

  // 1. Try Live Figma MCP first when a Figma MCP URL + Figma link are provided
  if (request.figmaMcpUrl?.trim() && parsedFigma) {
    const mcp = await fetchFromFigmaMcp({
      serverUrl: request.figmaMcpUrl.trim(),
      authToken: request.figmaToken,
      parsed: parsedFigma,
      signal,
    });
    if (mcp.note) notes.push(mcp.note);
    if (mcp.connected) {
      source = "figma_mcp";
      mcpToolsUsed.push(...mcp.toolsUsed);
      extractedTokens.push(...mcp.extractedTokens);
      extractedLayers.push(...mcp.extractedLayers);
      if (mcp.designText) contextSections.push(mcp.designText);
      if (!image && mcp.image) image = mcp.image;
    }
  }

  // 2. Fall back to Figma REST API if Figma URL was supplied and MCP wasn't used
  if (source !== "figma_mcp" && parsedFigma) {
    const rest = await fetchFromFigmaRest(parsedFigma, request.figmaToken, signal);
    if (rest.note) notes.push(rest.note);
    if (rest.ok) {
      source = "figma_api";
      extractedLayers.push(...rest.extractedLayers);
      if (rest.extractedLayers.length) {
        contextSections.push(`FIGMA REST LAYERS & TEXT:\n${rest.extractedLayers.join("\n")}`);
      }
      if (!image && rest.image) image = rest.image;
    } else if (parsedFigma.slug) {
      extractedLayers.push(parsedFigma.slug);
      contextSections.push(`FIGMA DESIGN FRAME: ${parsedFigma.slug} (fileKey: ${parsedFigma.fileKey}${parsedFigma.nodeId ? `, nodeId: ${parsedFigma.nodeId}` : ""})`);
    }
  }

  // 3. Uploaded or pasted screenshot
  if (image) {
    if (source === "synthesizer") source = "screenshot_vision";
    contextSections.push(
      `ATTACHED DESIGN SCREENSHOT${request.imageName ? ` (${request.imageName})` : ""}: Visually inspect the screenshot layout, KPI cards, headings, progress indicators, and form inputs, and map every metric/field to real live smass/sfield bindings for the "${domainId}" workspace.`,
    );
  }

  const basePrompt = [
    request.prompt?.trim()
      || (parsedFigma?.slug ? `Recreate the Figma design "${parsedFigma.slug}" as a live data-bound sphoton layout` : "")
      || (request.imageName ? `Convert the uploaded UI screenshot "${request.imageName}" into a live data-bound sphoton layout` : "Convert the imported design into a live data-bound sphoton layout"),
    extractedLayers.length > 0 ? `Detected design labels: ${extractedLayers.slice(0, 12).join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(". ");

  const generated = await generateBoundUiLayoutWithLlm({
    prompt: basePrompt,
    gateway,
    dataDir,
    domainId,
    validTargets,
    customAttributeKeys,
    bindingCatalog,
    capabilityLineagePrompt,
    image,
    designContextBlock: contextSections.join("\n\n") || undefined,
    signal,
  });

  if (source === "synthesizer" && generated.generatedBy === "copilot_llm") {
    source = "copilot_llm";
  }

  const screenshotPreviewUrl = image ? `data:${image.mimeType};base64,${image.base64}` : undefined;
  const bindingReport = buildBindingReport(generated.design);
  const sourceSummary = notes.length > 0
    ? notes.join(" ")
    : image
      ? `Imported from uploaded screenshot${request.imageName ? ` (${request.imageName})` : ""} and auto-bound to live ${domainId} data.`
      : generated.summary;

  return {
    design: generated.design,
    source,
    sourceSummary,
    ...(request.figmaMcpUrl?.trim() ? { mcpServerUrl: request.figmaMcpUrl.trim() } : {}),
    mcpToolsUsed,
    ...(parsedFigma ? { figmaMeta: parsedFigma } : {}),
    extractedTokens: extractedTokens.slice(0, 10),
    extractedLayers: [...new Set(extractedLayers)].slice(0, 16),
    ...(screenshotPreviewUrl ? { screenshotPreviewUrl } : {}),
    boundKeys: generated.boundKeys,
    boundToolFields: generated.boundToolFields ?? [],
    bindingReport,
    summary: generated.summary,
  };
}
