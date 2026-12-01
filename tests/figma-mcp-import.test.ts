import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { parseFigmaDesignUrl, type FigmaMcpProbeResult, type SphotonDesignImportResult } from "../apps/server/figma-mcp-import";
import { testClient } from "./client";
import { startTestPreview } from "./preview";

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=";

async function startMockFigmaMcpServer(): Promise<{
  url: string;
  calls: Array<{ method: string; tool?: string; args?: Record<string, unknown> }>;
  close: () => Promise<void>;
}> {
  const calls: Array<{ method: string; tool?: string; args?: Record<string, unknown> }> = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => {
      const bodyText = Buffer.concat(chunks).toString("utf8");
      const msg = bodyText ? JSON.parse(bodyText) as { id?: number; method: string; params?: Record<string, unknown> } : { method: "" };

      if (msg.method === "initialize") {
        calls.push({ method: "initialize" });
        res.writeHead(200, {
          "content-type": "application/json",
          "mcp-session-id": "mock-figma-session-42",
        });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: "2025-03-26",
            serverInfo: { name: "mock-figma-mcp", version: "1.0.0" },
            capabilities: { tools: {} },
          },
        }));
        return;
      }

      if (msg.method === "notifications/initialized") {
        calls.push({ method: "notifications/initialized" });
        res.writeHead(202);
        res.end();
        return;
      }

      if (msg.method === "tools/list") {
        calls.push({ method: "tools/list" });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            tools: [
              { name: "get_design_context", description: "Fetch structured design layout for a Figma node" },
              { name: "get_variable_defs", description: "Fetch design tokens and CSS variables" },
              { name: "get_screenshot", description: "Render a PNG screenshot of the Figma frame" },
            ],
          },
        }));
        return;
      }

      if (msg.method === "tools/call") {
        const toolName = String(msg.params?.name ?? "");
        const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
        calls.push({ method: "tools/call", tool: toolName, args });

        if (toolName === "get_design_context") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [{
                type: "text",
                text: `Frame: Portfolio Overview Card (12:48)\nTokens: #0f766e primary, #0ea5e9 accent\n<section class="portfolio-hero"><h2>Total Portfolio</h2><div>Equities & Cash Reserve</div><div>Home Savings Goal Progress</div><form>Monthly Savings Contribution</form></section>`,
              }],
            },
          }));
          return;
        }

        if (toolName === "get_variable_defs") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [{
                type: "text",
                text: JSON.stringify({
                  "color/brand/primary": "#0f766e",
                  "color/brand/accent": "#0ea5e9",
                  "spacing/card/gap": "16px",
                }),
              }],
            },
          }));
          return;
        }

        if (toolName === "get_screenshot") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [{
                type: "image",
                mimeType: "image/png",
                data: TINY_PNG_BASE64,
              }],
            },
          }));
          return;
        }
      }

      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unsupported" }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    calls,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

test("parseFigmaDesignUrl parses design, branch, and node-id parameters", () => {
  const std = parseFigmaDesignUrl("https://www.figma.com/design/abc123XYZ/Wealth-Overview?node-id=12-48");
  assert.deepEqual(std, { fileKey: "abc123XYZ", nodeId: "12:48", slug: "Wealth Overview" });

  const branch = parseFigmaDesignUrl("https://www.figma.com/design/parentKey/branch/branchKey99/Deal-Desk?node-id=4-19");
  assert.deepEqual(branch, { fileKey: "branchKey99", nodeId: "4:19", slug: "Deal Desk" });

  assert.equal(parseFigmaDesignUrl("https://example.com/design/abc123"), null);
});

test("sphoton UI Studio probes live Figma MCP server and imports Figma frame into live data-bound UiDesign", async () => {
  const mockMcp = await startMockFigmaMcpServer();
  const preview = await startTestPreview();
  try {
    const client = await testClient(preview.url);

    // 1. Probe the Figma MCP server
    const probe = await client.request<FigmaMcpProbeResult>(
      "/api/admin/figma-mcp-probe",
      { serverUrl: mockMcp.url },
      200,
    );
    assert.equal(probe.connected, true);
    assert.equal(probe.hasDesignContext, true);
    assert.equal(probe.hasScreenshot, true);
    assert.equal(probe.hasVariableDefs, true);
    assert.ok(probe.tools.some((t) => t.name === "get_design_context"));

    // 2. Import a Figma design frame through the live MCP server
    const imported = await client.request<SphotonDesignImportResult>(
      "/api/admin/sphoton-import?domain=wealth",
      {
        figmaUrl: "https://www.figma.com/design/wealthFile99/Portfolio-Overview?node-id=12-48",
        figmaMcpUrl: mockMcp.url,
        prompt: "Bind total portfolio, equities, cash reserve, home savings goal progress bar, and savings contribution form.",
      },
      200,
    );
    assert.equal(imported.source, "figma_mcp");
    assert.deepEqual(imported.figmaMeta, {
      fileKey: "wealthFile99",
      nodeId: "12:48",
      slug: "Portfolio Overview",
    });
    assert.ok(imported.mcpToolsUsed.includes("get_design_context"));
    assert.ok(imported.mcpToolsUsed.includes("get_variable_defs"));
    assert.ok(imported.mcpToolsUsed.includes("get_screenshot"));
    assert.ok(imported.extractedTokens.some((t) => t.value === "#0f766e"));
    assert.ok(imported.screenshotPreviewUrl?.startsWith("data:image/png;base64,"));
    assert.ok(imported.design.slots.length > 0);
    assert.ok(imported.bindingReport.length > 0);
    assert.ok(imported.boundKeys.length > 0 || imported.boundToolFields.length > 0);

    // Confirm MCP server received normalized nodeId "12:48"
    const ctxCall = mockMcp.calls.find((c) => c.tool === "get_design_context");
    assert.equal(ctxCall?.args?.fileKey, "wealthFile99");
    assert.equal(ctxCall?.args?.nodeId, "12:48");

    // 3. Verify the imported UiDesign previews cleanly in sphoton
    const previewRes = await client.request<{ experienceId: string; surface: unknown }>(
      "/api/admin/ui-layout-preview?domain=wealth",
      { design: imported.design },
      200,
    );
    assert.ok(previewRes.experienceId);
  } finally {
    await preview.close();
    await mockMcp.close();
  }
});

test("sphoton UI Studio imports uploaded PNG screenshot into domain-bound IT Ops UiDesign", async () => {
  const preview = await startTestPreview();
  try {
    const client = await testClient(preview.url);
    const imported = await client.request<SphotonDesignImportResult>(
      "/api/admin/sphoton-import?domain=it_ops",
      {
        imageDataUrl: `data:image/png;base64,${TINY_PNG_BASE64}`,
        imageName: "p1-incident-mockup.png",
        prompt: "Convert this P1 checkout incident mockup into live incident metrics, latency, error rate, and rollback status.",
      },
      200,
    );
    assert.equal(imported.source, "screenshot_vision");
    assert.ok(imported.screenshotPreviewUrl?.startsWith("data:image/png;base64,"));
    assert.ok(imported.design.slots.length > 0);
    assert.ok(imported.bindingReport.length > 0);

    const previewRes = await client.request<{ experienceId: string }>(
      "/api/admin/ui-layout-preview?domain=it_ops",
      { design: imported.design },
      200,
    );
    assert.ok(previewRes.experienceId);
  } finally {
    await preview.close();
  }
});
