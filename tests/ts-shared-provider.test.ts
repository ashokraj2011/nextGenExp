import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { startApp } from "../apps/server/http";
import { testClient } from "./client";
import { startTestPreview } from "./preview";
import { sfieldTools } from "../packages/contracts/tool-setup";
import { contentCatalog, resolveCandidates } from "../packages/experience/content";
import { createTreatmentSelectorProvider, RecommendationArbitrator } from "../packages/recommendations";
import { clearTsOutcomeLedger, createDefaultTsAdapterFactory, createRemoteTsAdapterFactory, createTreatmentSelectorRecommendationProvider, RemoteTsAdapter } from "../packages/ts-adapter";

test("TS is categorized as a recommendation_provider tool and apps/server has zero direct FixtureTsAdapter instantiations", async () => {
  assert.equal(sfieldTools.selection.category, "recommendation_provider");
  assert.equal(sfieldTools.catalog.category, "recommendation_provider");
  assert.equal(sfieldTools.propensity.category, "recommendation_provider");
  assert.equal(sfieldTools.outcome.category, "recommendation_provider");
  assert.equal(sfieldTools.portfolio.category, "data_read");

  const arbitrator = new RecommendationArbitrator([
    createTreatmentSelectorProvider(async () => ({
      recommendations: { schemaVersion: "2.0", recommendations: [{ kind: "content", id: "fund_account" }] },
    })),
  ]);
  const [desc] = arbitrator.descriptors();
  assert.equal(desc.id, "treatment_selector");
  assert.equal(desc.category, "recommendation_provider");
  assert.equal(desc.toolRef, "treatments.eligible@1.0.0");

  // Verify no file under apps/server/ constructs new FixtureTsAdapter directly
  const serverDir = join(process.cwd(), "apps/server");
  const files: string[] = [];
  async function walk(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith(".ts")) files.push(full);
    }
  }
  await walk(serverDir);
  for (const file of files) {
    const src = await readFile(file, "utf8");
    assert.equal(src.includes("new FixtureTsAdapter"), false, `Direct new FixtureTsAdapter found in ${file}`);
  }
});

test("Shared RemoteTsAdapterFactory delivers identical decisions for Marcus across Pending Actions and Admin Tool Setup preview", async () => {
  const seenRequests: Array<{ path: string; mid?: string; context?: string }> = [];
  const mockRemoteTs = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
    seenRequests.push({ path: req.url ?? "", mid: body.mid, context: body.context });
    res.writeHead(200, { "Content-Type": "application/json" });
    if (req.url === "/select") {
      res.end(JSON.stringify({
        contentIds: ["fund_account"],
        recommendations: {
          schemaVersion: "2.0",
          recommendations: [
            { kind: "content", id: "fund_account" },
            { kind: "workflow", id: "account.funding.preview", version: "1.0.0", forContentIds: ["fund_account"] },
          ],
        },
      }));
      return;
    }
    res.end(JSON.stringify({}));
  });
  await new Promise<void>((resolve) => mockRemoteTs.listen(0, "127.0.0.1", resolve));
  const tsAddr = mockRemoteTs.address();
  assert.ok(tsAddr && typeof tsAddr === "object");
  const endpoint = `http://127.0.0.1:${tsAddr.port}`;

  // Verify createDefaultTsAdapterFactory auto-selects RemoteTsAdapter when PZN_TS_ENDPOINT is set
  const envFactory = createDefaultTsAdapterFactory({ PZN_TS_ENDPOINT: endpoint, PZN_TS_API_KEY: "test-key" });
  const envAdapter = envFactory({ state: { scenarioId: "normal", ordinal: 1 } });
  assert.ok(envAdapter instanceof RemoteTsAdapter);

  const dataDir = await mkdtemp(join(tmpdir(), "cep-ts-shared-"));
  const app = await startApp({
    dataDir,
    projectRoot: process.cwd(),
    gateway: null,
    port: 0,
    operatorAuth: "off",
    startScheduledJobs: false,
    tsAdapterFactory: undefined,
    recommendationProviders: [createTreatmentSelectorRecommendationProvider(createRemoteTsAdapterFactory({ endpoint }))],
  });

  try {
    // 1. Pending Actions for Marcus (demo-new-account)
    const pendingRes = await fetch(`${app.url}/api/workspace/demo-new-account/pending-actions`);
    assert.equal(pendingRes.status, 200);
    const pending = await pendingRes.json() as Array<{ contentId: string; action: { kind: string } }>;
    assert.equal(pending.length, 1);
    assert.equal(pending[0].contentId, "fund_account");
    assert.equal(pending[0].action.kind, "funding");

    // 2. Admin Tool Setup preview for Marcus (demo-new-account)
    const previewRes = await fetch(`${app.url}/api/admin/treatment-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenarioId: "normal",
        contextId: "pending-actions",
        personaId: "demo-new-account",
        ordinal: 1,
        enabled: true,
        output: null,
        ccreRules: [],
      }),
    });
    assert.equal(previewRes.status, 200);
    const preview = await previewRes.json() as { status: string; contentIds: string[]; workflows?: Array<{ id: string }> };
    assert.equal(preview.status, "ranked");
    assert.deepEqual(preview.contentIds, ["fund_account"]);
    assert.equal(preview.workflows?.[0]?.id, "account.funding.preview");

    // Both Pending Actions and Admin Preview hit the exact same shared RemoteTsAdapter endpoint with Marcus's MID
    assert.equal(seenRequests.length, 2);
    assert.equal(seenRequests[0].path, "/select");
    assert.equal(seenRequests[1].path, "/select");
    assert.equal(seenRequests[0].mid, seenRequests[1].mid);
    assert.equal(seenRequests[0].context, "pending-actions");
    assert.equal(seenRequests[1].context, "pending-actions");
  } finally {
    await app.close();
    await new Promise<void>((resolve) => mockRemoteTs.close(() => resolve()));
    await rm(dataDir, { recursive: true, force: true });
  }
});

test("CEP runs cleanly with ZERO recommendation providers (no TS installed) and with a custom non-TS RecommendationProvider", async () => {
  // 1. Zero recommendation providers (no TS at all)
  const emptyDataDir = await mkdtemp(join(tmpdir(), "cep-no-rec-"));
  const emptyApp = await startApp({
    dataDir: emptyDataDir,
    projectRoot: process.cwd(),
    gateway: null,
    port: 0,
    operatorAuth: "off",
    startScheduledJobs: false,
    recommendationProviders: [],
  });
  try {
    const pendingRes = await fetch(`${emptyApp.url}/api/workspace/demo-new-account/pending-actions`);
    assert.equal(pendingRes.status, 200);
    assert.deepEqual(await pendingRes.json(), []);

    const previewRes = await fetch(`${emptyApp.url}/api/admin/treatment-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenarioId: "normal",
        contextId: "pending-actions",
        personaId: "demo-new-account",
        ordinal: 1,
        enabled: true,
        output: null,
        ccreRules: [],
      }),
    });
    assert.equal(previewRes.status, 200);
    assert.deepEqual(await previewRes.json(), { status: "disabled" });
  } finally {
    await emptyApp.close();
    await rm(emptyDataDir, { recursive: true, force: true });
  }

  // 2. Custom non-TS RecommendationProvider (no TS adapter involved)
  const customDataDir = await mkdtemp(join(tmpdir(), "cep-custom-rec-"));
  const customApp = await startApp({
    dataDir: customDataDir,
    projectRoot: process.cwd(),
    gateway: null,
    port: 0,
    operatorAuth: "off",
    startScheduledJobs: false,
    recommendationProviders: [{
      id: "custom_ml_ranker",
      label: "Custom ML Ranker",
      description: "Arbitrary custom recommendation provider without Treatment Selector.",
      domains: ["wealth"],
      async evaluate() {
        return [{
          id: "ml:beneficiary_update",
          providerId: "custom_ml_ranker",
          providerLabel: "Custom ML Ranker",
          kind: "content",
          priority: 1,
          title: "Review beneficiaries",
          contentId: "beneficiary_update",
        }];
      },
      async selectEligible() {
        return {
          contentIds: ["beneficiary_update"],
          portfolio: null,
          workflowMatches: [],
          actionMatches: [],
          recommendations: {
            schemaVersion: "2.0",
            recommendations: [{ kind: "content", id: "beneficiary_update" }],
          },
          decision: {
            schemaVersion: "2.1",
            recommendations: [{ kind: "content", id: "beneficiary_update" }],
          },
        };
      },
    }],
  });
  try {
    const pendingRes = await fetch(`${customApp.url}/api/workspace/demo-new-account/pending-actions`);
    assert.equal(pendingRes.status, 200);
    const pending = await pendingRes.json() as Array<{ contentId: string }>;
    assert.equal(pending.length, 1);
    assert.equal(pending[0].contentId, "beneficiary_update");
  } finally {
    await customApp.close();
    await rm(customDataDir, { recursive: true, force: true });
  }
});

test("Configurable Recommendation & Resolution Provider Pack (3-Tool Core + Optional Propensity) supports resolver modes & closed-loop suppression", async () => {
  clearTsOutcomeLedger();

  // Unit check: Recommendation Resolution Provider modes
  const baseEntry = contentCatalog.entries.find((e) => e.contentId === "beneficiary_update")!;
  const enrichedEntry = {
    ...baseEntry,
    version: "9.9.9",
    title: "Enriched Title From Provider Resolver",
    body: "Enriched personalized body",
  };
  const pref = resolveCandidates(["beneficiary_update"], [enrichedEntry], "ts_resolver_preferred");
  assert.equal(pref.candidates[0]?.publishedEntry?.title, "Enriched Title From Provider Resolver");
  const strictMissing = resolveCandidates(["beneficiary_update"], undefined, "ts_resolver_only");
  assert.equal(strictMissing.candidates.length, 0);
  assert.equal(strictMissing.rejections[0]?.reasonCode, "TS_RESOLVER_ENTRY_MISSING");
  const localOnly = resolveCandidates(["beneficiary_update"], [enrichedEntry], "local_catalog_only");
  assert.equal(localOnly.candidates[0]?.publishedEntry, undefined);

  const preview = await startTestPreview();

  try {
    const client = await testClient(preview.url);

    // 1. Inspect the 3-Tool Core + Optional Propensity sfield Pack
    const pack = await client.request<{
      activeTopicCount: number;
      config: { propensityEnabled: boolean; contentResolutionMode: string; suppressOnEvents: string[] };
      tools: Array<{ stage: number; role: string; toolRef: string; enabled: boolean }>;
      optionalTools: Array<{ role: string; toolRef: string; optional: boolean; enabled: boolean }>;
      topics: Array<{ contextId: string }>;
    }>("/api/admin/ts-pack", undefined, 200);
    assert.equal(pack.tools.length, 3);
    assert.equal(pack.tools[0].role, "Topic Provider");
    assert.equal(pack.tools[0].toolRef, "contexts.list@1.0.0");
    assert.equal(pack.tools[1].role, "Recommendation & Resolution Provider");
    assert.equal(pack.tools[2].role, "Outcome & Suppression Provider");
    assert.equal(pack.tools[2].toolRef, "treatments.outcome.record@1.0.0");
    assert.equal(pack.optionalTools.length, 1);
    assert.equal(pack.optionalTools[0].toolRef, "propensity.context.score@1.0.0");
    assert.equal(pack.optionalTools[0].optional, true);
    assert.equal(pack.config.contentResolutionMode, "ts_resolver_preferred");
    assert.ok(pack.activeTopicCount >= 1);

    // 2. Configure pack live via POST /api/admin/ts-pack-config (disable optional propensity & set resolution mode)
    const updatedPack = await client.request<{
      config: { propensityEnabled: boolean; contentResolutionMode: string; suppressOnEvents: string[] };
      optionalTools: Array<{ enabled: boolean }>;
    }>(
      "/api/admin/ts-pack-config",
      {
        propensityEnabled: false,
        contentResolutionMode: "ts_resolver_only",
        suppressOnEvents: ["dismissed", "workflow_completed"],
      },
      200,
    );
    assert.equal(updatedPack.config.propensityEnabled, false);
    assert.equal(updatedPack.optionalTools[0].enabled, false);
    assert.equal(updatedPack.config.contentResolutionMode, "ts_resolver_only");

    // Restore ts_resolver_preferred before verifying pending-actions
    await client.request("/api/admin/ts-pack-config", { contentResolutionMode: "ts_resolver_preferred" }, 200);

    // 3. Confirm Marcus initially receives fund_account in pending-actions
    const before = await client.request<Array<{ contentId: string }>>("/api/workspace/demo-new-account/pending-actions", undefined, 200);
    assert.ok(before.some((item) => item.contentId === "fund_account"));

    // 4. Record a closed-loop workflow_completed outcome through sfield's treatments.outcome.record@1.0.0 tool
    const outBody = await client.request<{
      outcome: { recorded: boolean; suppressed: boolean; sfieldRunId: string; toolRef: string };
      pack: { recentOutcomes: Array<{ treatmentId: string }> };
    }>(
      "/api/admin/ts-outcome",
      {
        mid: "DEMO-MID-1003",
        contextId: "pending-actions",
        treatmentId: "fund_account",
        event: "workflow_completed",
        channel: "chat",
        note: "Marcus completed funding preview",
      },
      200,
    );
    assert.equal(outBody.outcome.recorded, true);
    assert.equal(outBody.outcome.suppressed, true);
    assert.equal(outBody.outcome.toolRef, "treatments.outcome.record@1.0.0");
    assert.ok(outBody.outcome.sfieldRunId.length > 0 && outBody.outcome.sfieldRunId !== "local_adapter");
    assert.ok(outBody.pack.recentOutcomes.some((o) => o.treatmentId === "fund_account"));

    // 5. Verify TS immediately suppresses fund_account on subsequent pending-actions check!
    const after = await client.request<Array<{ contentId: string }>>("/api/workspace/demo-new-account/pending-actions", undefined, 200);
    assert.ok(!after.some((item) => item.contentId === "fund_account"), "Expected fund_account to be suppressed after workflow_completed outcome");
  } finally {
    clearTsOutcomeLedger();
    await preview.close();
  }
});
