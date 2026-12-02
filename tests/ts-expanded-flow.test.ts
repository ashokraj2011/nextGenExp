import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  clearTsOutcomeLedger,
  createFixtureTsAdapterFactory,
  createRemoteTsAdapterFactory,
  intersectAllowedTools,
  listTsOutcomes,
  recordTsOutcome,
  verifyOutputClaimsLocal,
} from "../packages/ts-adapter";
import { EligibilityAuthority } from "../apps/server/eligibility-authority";
import { Store } from "../apps/server/store";
import type { TurnRecord } from "../apps/server/store";

test("Step 4: MID-filtered topic catalog excludes contexts fully suppressed for that customer only", async () => {
  clearTsOutcomeLedger();
  const factory = createFixtureTsAdapterFactory();
  const adapter = factory({ state: { scenarioId: "normal", ordinal: 1 } });

  const unfiltered = await adapter.listContexts();
  assert.ok(unfiltered.contexts.some((c) => c.contextId === "goals"));

  // Suppress the only base item in `goals` for Alice (DEMO-MID-1001)
  recordTsOutcome({
    mid: "DEMO-MID-1001",
    contextId: "goals",
    treatmentId: "home_down_payment_progress",
    event: "dismissed",
    channel: "chat",
  });

  const aliceCatalog = await adapter.listContexts(undefined, { mid: "DEMO-MID-1001" });
  assert.equal(aliceCatalog.contexts.some((c) => c.contextId === "goals"), false);

  // Jordan (DEMO-MID-1002) is unaffected
  const jordanCatalog = await adapter.listContexts(undefined, { mid: "DEMO-MID-1002" });
  assert.equal(jordanCatalog.contexts.some((c) => c.contextId === "goals"), true);
  clearTsOutcomeLedger();
});

test("Steps 4-6: Collapsed session bootstrap returns filtered contexts, propensity, and pending actions in 1 call", async () => {
  clearTsOutcomeLedger();
  const factory = createFixtureTsAdapterFactory();
  const adapter = factory({ state: { scenarioId: "normal", ordinal: 1 }, funding: "unfunded" });

  const boot = await adapter.bootstrapSession!({
    mid: "DEMO-MID-1003",
    domain: "wealth",
    includePropensity: true,
    filterCatalogForCustomer: true,
  });

  assert.equal(boot.collapsed, true);
  assert.equal(boot.mid, "DEMO-MID-1003");
  assert.ok(boot.decisionId.startsWith("ts_dec_"));
  assert.ok(boot.ttlSeconds > 0);
  assert.ok(boot.expiresAt > Date.now());
  const ctxCatalog = boot.contexts as { contexts: { contextId: string }[] };
  assert.ok(ctxCatalog.contexts.length > 0);
  assert.ok(boot.propensity);
  const pending = boot.pendingActions as { contentIds: string[] };
  assert.ok(pending.contentIds.includes("fund_account"));
});

test("Steps 13-15: Rich TS selection returns decisionId/TTL, allowedTools, directives, hardship promo suppression & cross-provider arbitration", async () => {
  clearTsOutcomeLedger();
  const factory = createFixtureTsAdapterFactory();
  const adapter = factory({ state: { scenarioId: "normal", ordinal: 1 }, funding: "funded" });

  const decision = await adapter.selectEligibleContent({
    mid: "DEMO-MID-1001",
    context: "portsum",
    overrideCashCents: 25_000_00,
    candidates: [
      { contextId: "portsum", score: 0.91 },
      { contextId: "balance", score: 0.62 },
    ],
    entities: { topic: "portfolio" },
    signals: { sentiment: "distressed", lifeEvent: "job_loss", suppressPromotions: true },
    shownInSession: ["available_balance"],
    otherProviderCandidates: [
      {
        id: "c360:promo_offer",
        providerId: "customer-360",
        providerLabel: "Customer 360",
        kind: "nba",
        priority: 95,
        title: "High-Yield Cash Sweep Promo",
      },
      {
        id: "c360:estate_checklist",
        providerId: "customer-360",
        providerLabel: "Customer 360",
        kind: "action",
        priority: 85,
        title: "Review beneficiary designations",
      },
    ],
  });

  assert.ok(decision.decisionId?.startsWith("ts_dec_"));
  assert.equal(decision.ttlSeconds, 300);
  assert.ok((decision.expiresAt ?? 0) > Date.now());
  // Hardship suppresses cash_sweep_offer and other-provider promo NBA
  assert.equal(decision.contentIds.includes("cash_sweep_offer"), false);
  assert.ok(decision.directives?.includes("suppress_promotions_hardship"));
  assert.ok(decision.directives?.includes("lead_with_empathy"));
  assert.ok(decision.directives?.includes("multi_candidate_evaluated:2"));
  assert.ok(decision.directives?.includes("session_history_checked:1"));
  assert.ok(decision.allowedTools?.includes("portfolio.snapshot.read@1.0.0"));
  assert.equal(decision.allowedTools?.includes("account.funding.preview@1.0.0"), false);

  // Cross-provider arbitration kept non-promo action & suppressed promo NBA
  const arbIds = (decision.arbitratedRecommendations ?? []).map((r) => r.id);
  assert.equal(arbIds.includes("c360:promo_offer"), false);
  assert.ok(arbIds.includes("c360:estate_checklist"));
});

test("Step 17: intersectAllowedTools strictly narrows RBAC tools and never widens privileges", () => {
  const rbacTools = ["demo.balance.read@1.0.0", "portfolio.snapshot.read@1.0.0", "account.funding.preview@1.0.0"];
  const tsAllowed = ["portfolio.snapshot.read@1.0.0", "admin.secret.delete@1.0.0"];

  const narrowed = intersectAllowedTools(rbacTools, tsAllowed, true);
  assert.deepEqual(narrowed, ["portfolio.snapshot.read@1.0.0"]);

  // When enforce=false, RBAC tools remain untouched
  const bypassed = intersectAllowedTools(rbacTools, tsAllowed, false);
  assert.deepEqual(bypassed, rbacTools);
});

test("Steps 16 & 23: sfield EligibilityAuthority mints TTL workflow grants and rejects wrong MID, wrong tool, or expired grants", () => {
  const dir = mkdtempSync(join(tmpdir(), "cep-grants-"));
  let clock = 1_700_000_000_000;
  try {
    const store = new Store(join(dir, "state.sqlite"));
    const authority = new EligibilityAuthority(store, () => clock);
    const scope = { principalId: "user_marcus", conversationId: "conv_1", turnId: "turn_1", personaId: "demo-new-account", scenarioId: "default" };
    const fakeTurn = { public: { id: "turn_1" }, scope } as unknown as TurnRecord;

    const grant = authority.issueWorkflowGrant(fakeTurn, {
      runId: "run_1",
      decisionId: "ts_dec_abc",
      contextId: "next-step",
      customerRef: "DEMO-MID-1003",
      capabilityId: "account.funding.preview",
      version: "1.0.0",
      tools: ["account.funding.preview@1.0.0"],
      expiresAt: clock + 60_000,
    });
    assert.ok(grant);

    // Valid grant passes
    const verified = authority.requireWorkflowGrant(scope, grant!.grantId, "account.funding.preview@1.0.0", "DEMO-MID-1003");
    assert.equal(verified.decisionId, "ts_dec_abc");

    // Wrong MID rejected
    assert.throws(
      () => authority.requireWorkflowGrant(scope, grant!.grantId, "account.funding.preview@1.0.0", "DEMO-MID-1001"),
      /ELIGIBILITY_GRANT_REQUIRED/,
    );

    // Wrong tool rejected
    assert.throws(
      () => authority.requireWorkflowGrant(scope, grant!.grantId, "portfolio.snapshot.read@1.0.0", "DEMO-MID-1003"),
      /ELIGIBILITY_GRANT_REQUIRED/,
    );

    // Expired grant rejected
    clock += 61_000;
    assert.throws(
      () => authority.requireWorkflowGrant(scope, grant!.grantId, "account.funding.preview@1.0.0", "DEMO-MID-1003"),
      /ELIGIBILITY_GRANT_EXPIRED/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Step 18: Output claim verification flags ineligible product claims and passes eligible ones", () => {
  const pass = verifyOutputClaimsLocal({
    mid: "DEMO-MID-1001",
    contextId: "portsum",
    decisionId: "ts_dec_1",
    replyText: "Your portfolio summary is up to date, and you may explore our cash sweep program.",
    eligibleContentIds: ["portfolio_summary", "cash_sweep_offer"],
  });
  assert.equal(pass.verified, true);
  assert.equal(pass.flaggedClaims.length, 0);

  const fail = verifyOutputClaimsLocal({
    mid: "DEMO-MID-1002",
    contextId: "portsum",
    decisionId: "ts_dec_2",
    replyText: "You can enroll in cash sweep or open margin lending right away.",
    eligibleContentIds: ["portfolio_summary"],
  });
  assert.equal(fail.verified, false);
  assert.equal(fail.flaggedClaims.length, 2);
  assert.deepEqual(fail.flaggedClaims.map((f) => f.productKey).sort(), ["cash_sweep_offer", "margin_lending"]);
});

test("Remote HTTP TS Adapter executes /contexts?mid, /session/bootstrap, /select, /verify-output, and /outcomes cleanly", async () => {
  const seenUrls: string[] = [];
  const server = http.createServer(async (req, res) => {
    seenUrls.push(`${req.method} ${req.url}`);
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
    res.setHeader("Content-Type", "application/json");

    if (req.method === "GET" && req.url?.startsWith("/contexts")) {
      return res.end(JSON.stringify({ schemaVersion: "1.0", catalogVersion: "remote-1", contexts: [{ contextId: "portsum", displayName: "Portfolio", description: "Summary", active: true }] }));
    }
    if (req.method === "POST" && req.url === "/session/bootstrap") {
      return res.end(JSON.stringify({
        mid: body.mid,
        collapsed: true,
        elapsedMs: 4,
        decisionId: "remote_boot_1",
        ttlSeconds: 300,
        expiresAt: Date.now() + 300_000,
        contexts: { schemaVersion: "1.0", catalogVersion: "remote-1", contexts: [] },
        propensity: { version: "1.0", classification: "synthetic_advisory", status: "available", scores: [] },
        pendingActions: { contentIds: ["beneficiary_update"] },
      }));
    }
    if (req.method === "POST" && req.url === "/select") {
      return res.end(JSON.stringify({
        decisionId: "remote_dec_42",
        ttlSeconds: 180,
        expiresAt: Date.now() + 180_000,
        allowedTools: ["portfolio.snapshot.read@1.0.0"],
        directives: ["remote_directive_ok"],
        contentIds: ["portfolio_summary"],
      }));
    }
    if (req.method === "POST" && req.url === "/verify-output") {
      return res.end(JSON.stringify({
        verified: false,
        mode: "remote_ts_verify",
        decisionId: body.decisionId,
        eligibleProducts: ["portfolio_summary"],
        flaggedClaims: [{ claim: "margin lending", productKey: "margin_lending", reason: "Not eligible" }],
        checkedAt: new Date().toISOString(),
      }));
    }
    if (req.method === "POST" && req.url === "/outcomes") {
      return res.end(JSON.stringify({
        recorded: true,
        outcomeId: "remote_out_1",
        suppressed: body.event === "dismissed",
        mid: body.mid,
        contextId: body.contextId,
        treatmentId: body.treatmentId,
        event: body.event,
        recordedAt: new Date().toISOString(),
      }));
    }
    res.statusCode = 404;
    res.end("{}");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const endpoint = `http://127.0.0.1:${address.port}`;
  try {
    const adapter = createRemoteTsAdapterFactory({ endpoint })({ state: { scenarioId: "default", ordinal: 1 } });

    const ctxs = await adapter.listContexts(undefined, { mid: "DEMO-MID-1001" });
    assert.equal(ctxs.contexts.length, 1);
    assert.ok(seenUrls.includes("GET /contexts?mid=DEMO-MID-1001"));

    const boot = await adapter.bootstrapSession!({ mid: "DEMO-MID-1001", includePropensity: true });
    assert.equal(boot.collapsed, true);
    assert.equal(boot.decisionId, "remote_boot_1");

    const sel = await adapter.selectEligibleContent({
      mid: "DEMO-MID-1001",
      context: "portsum",
      candidates: [{ contextId: "portsum", score: 0.9 }],
      signals: { sentiment: "neutral" },
      shownInSession: ["available_balance"],
    });
    assert.equal(sel.decisionId, "remote_dec_42");
    assert.equal(sel.ttlSeconds, 180);
    assert.deepEqual(sel.allowedTools, ["portfolio.snapshot.read@1.0.0"]);
    assert.deepEqual(sel.directives, ["remote_directive_ok"]);

    const verified = await adapter.verifyOutputClaims!({
      mid: "DEMO-MID-1001",
      contextId: "portsum",
      decisionId: "remote_dec_42",
      replyText: "Try margin lending today",
      eligibleContentIds: ["portfolio_summary"],
    });
    assert.equal(verified.verified, false);
    assert.equal(verified.mode, "remote_ts_verify");

    const out = await adapter.recordOutcome({
      mid: "DEMO-MID-1001",
      contextId: "portsum",
      treatmentId: "portfolio_summary",
      event: "impression",
      channel: "chat",
    });
    assert.equal(out.recorded, true);
    assert.equal(out.suppressed, false);
    assert.equal(listTsOutcomes("DEMO-MID-1001").length, 0); // handled remotely
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
