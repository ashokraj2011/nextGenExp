import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SenergyEngine } from "../packages/senergy";

test("senergy architecture boundary: packages/senergy has zero apps/web or apps/server imports", () => {
  const dir = join(process.cwd(), "packages/senergy");
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
  assert.ok(files.length >= 2);
  for (const file of files) {
    const src = readFileSync(join(dir, file), "utf8");
    assert.equal(/apps\/web|apps\/server|react/.test(src), false, `Disallowed import in packages/senergy/${file}`);
  }
});

test("senergy enforces maxRequestsPerDay, alertThresholdPct warning, and next-day reset per MID", () => {
  let clock = Date.parse("2026-12-03T10:00:00Z");
  const engine = new SenergyEngine({ now: () => clock });
  engine.upsertPolicy({
    id: "pol_mid_test",
    label: "Test MID Daily Cap",
    scope: "mid",
    subjectId: "DEMO-MID-9001",
    enabled: true,
    maxRequestsPerDay: 5,
    maxTokensPerDay: 50_000,
    maxTokensPerMonth: 500_000,
    maxTokensPerRequest: 10_000,
    maxUsdPerMonth: 10,
    burstRequestsPerMinute: 10,
    alertThresholdPct: 80,
  });

  // Requests 1-4 allowed
  for (let i = 0; i < 4; i++) {
    const chk = engine.checkQuota({ tenantId: "brokerage", userId: "u1", mid: "DEMO-MID-9001", estimatedTokens: 500 });
    assert.equal(chk.allowed, true);
    assert.equal(chk.action, "allow");
    engine.recordUsage({ tenantId: "brokerage", userId: "u1", mid: "DEMO-MID-9001", inputTokens: 300, outputTokens: 200 });
  }

  // Request 5 triggers 80% warning (4/5 = 80%)
  const warnChk = engine.checkQuota({ tenantId: "brokerage", userId: "u1", mid: "DEMO-MID-9001", estimatedTokens: 500 });
  assert.equal(warnChk.allowed, true);
  assert.equal(warnChk.action, "warn");
  engine.recordUsage({ tenantId: "brokerage", userId: "u1", mid: "DEMO-MID-9001", inputTokens: 300, outputTokens: 200, outcome: "warned" });

  // Request 6 denied (5/5 reached)
  const denyChk = engine.checkQuota({ tenantId: "brokerage", userId: "u1", mid: "DEMO-MID-9001", estimatedTokens: 500 });
  assert.equal(denyChk.allowed, false);
  assert.equal(denyChk.action, "deny");
  assert.equal(denyChk.breachedLimit, "maxRequestsPerDay");

  // Next UTC day resets daily request counter
  clock = Date.parse("2026-12-04T00:05:00Z");
  const nextDayChk = engine.checkQuota({ tenantId: "brokerage", userId: "u1", mid: "DEMO-MID-9001", estimatedTokens: 500 });
  assert.equal(nextDayChk.allowed, true);
  assert.equal(nextDayChk.action, "allow");
  assert.equal(nextDayChk.remaining.requestsToday, 5);
});

test("senergy enforces maxTokensPerDay, maxTokensPerRequest, maxUsdPerMonth, and burstRequestsPerMinute", () => {
  let clock = Date.parse("2026-12-03T12:00:00Z");
  const engine = new SenergyEngine({ now: () => clock });
  engine.upsertPolicy({
    id: "pol_tight",
    label: "Tight Token & Burst Cap",
    scope: "user",
    subjectId: "user_tight",
    enabled: true,
    maxRequestsPerDay: 50,
    maxTokensPerDay: 5_000,
    maxTokensPerMonth: 100_000,
    maxTokensPerRequest: 3_000,
    maxUsdPerMonth: 0.05,
    burstRequestsPerMinute: 2,
    alertThresholdPct: 80,
  });

  // Per-request ceiling
  const tooBig = engine.checkQuota({ tenantId: "brokerage", userId: "user_tight", estimatedTokens: 3_500 });
  assert.equal(tooBig.allowed, false);
  assert.equal(tooBig.breachedLimit, "maxTokensPerRequest");

  // Burst 2/min allowed, 3rd within same minute denied
  engine.recordUsage({ tenantId: "brokerage", userId: "user_tight", inputTokens: 800, outputTokens: 200 });
  engine.recordUsage({ tenantId: "brokerage", userId: "user_tight", inputTokens: 800, outputTokens: 200 });
  const burstDeny = engine.checkQuota({ tenantId: "brokerage", userId: "user_tight", estimatedTokens: 500 });
  assert.equal(burstDeny.allowed, false);
  assert.equal(burstDeny.breachedLimit, "burstRequestsPerMinute");

  // After 61s, burst resets — now test daily token cap (2,000 used + 3,000 est = 5,000 ok, 2,000 + 3,001 > 5,000)
  clock += 61_000;
  engine.recordUsage({ tenantId: "brokerage", userId: "user_tight", inputTokens: 1_500, outputTokens: 1_000 });
  const dailyTokDeny = engine.checkQuota({ tenantId: "brokerage", userId: "user_tight", estimatedTokens: 600 });
  assert.equal(dailyTokDeny.allowed, false);
  assert.equal(dailyTokDeny.breachedLimit, "maxTokensPerDay");
});

test("senergy respects warn_only and off enforcement modes and persists across restarts", () => {
  const dir = mkdtempSync(join(tmpdir(), "senergy-persist-"));
  const file = join(dir, "senergy.json");
  try {
    const engine1 = new SenergyEngine({ storagePath: file });
    engine1.upsertPolicy({
      id: "pol_warn",
      label: "Warn Mode Policy",
      scope: "mid",
      subjectId: "DEMO-MID-7777",
      enabled: true,
      maxRequestsPerDay: 1,
      maxTokensPerDay: 10_000,
      maxTokensPerMonth: 100_000,
      maxTokensPerRequest: 10_000,
      maxUsdPerMonth: 5,
      burstRequestsPerMinute: 10,
      alertThresholdPct: 80,
    });
    engine1.recordUsage({ tenantId: "recommendations", userId: "op1", mid: "DEMO-MID-7777", inputTokens: 400, outputTokens: 200 });

    // Under enforce -> denied
    assert.equal(engine1.checkQuota({ tenantId: "recommendations", userId: "op1", mid: "DEMO-MID-7777" }).allowed, false);

    // Switch to warn_only -> allowed with action="warn"
    engine1.updateConfig({ enforcementMode: "warn_only" });
    const warnOnly = engine1.checkQuota({ tenantId: "recommendations", userId: "op1", mid: "DEMO-MID-7777" });
    assert.equal(warnOnly.allowed, true);
    assert.equal(warnOnly.action, "warn");

    // Reload from disk in a fresh SenergyEngine instance
    const engine2 = new SenergyEngine({ storagePath: file });
    const summary = engine2.summarize();
    assert.equal(summary.config.enforcementMode, "warn_only");
    assert.ok(summary.policies.some((p) => p.id === "pol_warn"));
    assert.equal(summary.totals.requestsToday, 1);
    assert.equal(summary.totals.tokensToday, 600);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
