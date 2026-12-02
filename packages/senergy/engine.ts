import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  DEFAULT_MODEL_RATES,
  DEFAULT_SENERGY_POLICIES,
  senergyBudgetPolicySchema,
  senergyConfigSchema,
  senergyUsageEventSchema,
  type SenergyBreachedLimit,
  type SenergyBudgetPolicy,
  type SenergyConfig,
  type SenergyEnforcementMode,
  type SenergyModelRate,
  type SenergyQuotaCheckInput,
  type SenergyQuotaCheckResult,
  type SenergyRecordUsageInput,
  type SenergySubjectBreakdown,
  type SenergySummary,
  type SenergyTenantBreakdown,
  type SenergyUsageEvent,
} from "./contracts";

interface PersistedSenergyState {
  version: 1;
  config: SenergyConfig;
  policies: SenergyBudgetPolicy[];
  events: SenergyUsageEvent[];
}

export interface SenergyEngineOptions {
  storagePath?: string;
  now?: () => number;
  maxLedgerEvents?: number;
}

function formatDayKey(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10);
}

function formatMonthKey(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 7);
}

function pct(used: number, max: number): number {
  if (max <= 0) return 100;
  return Math.round((used / max) * 1000) / 10;
}

export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * senergy — Pure, domain-agnostic Token Metering, Energy Budgeting & Quota Governance Engine.
 * Zero UI or server imports. Can be embedded inside sfield, CEP, or any external gateway.
 */
export class SenergyEngine {
  private config: SenergyConfig;
  private policies: SenergyBudgetPolicy[];
  private events: SenergyUsageEvent[];
  private readonly storagePath?: string;
  private readonly now: () => number;
  private readonly maxLedgerEvents: number;

  constructor(options: SenergyEngineOptions = {}) {
    this.storagePath = options.storagePath;
    this.now = options.now ?? (() => Date.now());
    this.maxLedgerEvents = options.maxLedgerEvents ?? 2_000;
    this.config = { enforcementMode: "enforce", modelRates: {} };
    this.policies = DEFAULT_SENERGY_POLICIES.map((p) => ({ ...p }));
    this.events = [];
    this.load();
  }

  private load(): void {
    if (!this.storagePath || !existsSync(this.storagePath)) return;
    try {
      const raw = JSON.parse(readFileSync(this.storagePath, "utf8")) as Partial<PersistedSenergyState>;
      if (raw.config) {
        const parsedCfg = senergyConfigSchema.safeParse(raw.config);
        if (parsedCfg.success) this.config = parsedCfg.data;
      }
      if (Array.isArray(raw.policies) && raw.policies.length > 0) {
        const valid = raw.policies
          .map((p) => senergyBudgetPolicySchema.safeParse(p))
          .filter((r) => r.success)
          .map((r) => r.data);
        if (valid.length > 0) this.policies = valid;
      }
      if (Array.isArray(raw.events)) {
        this.events = raw.events
          .map((e) => senergyUsageEventSchema.safeParse(e))
          .filter((r) => r.success)
          .map((r) => r.data)
          .slice(0, this.maxLedgerEvents);
      }
    } catch {
      // Corrupt state falls back safely to defaults without crashing host.
    }
  }

  private persist(): void {
    if (!this.storagePath) return;
    try {
      mkdirSync(dirname(this.storagePath), { recursive: true });
      const payload: PersistedSenergyState = {
        version: 1,
        config: this.config,
        policies: this.policies,
        events: this.events.slice(0, this.maxLedgerEvents),
      };
      writeFileSync(this.storagePath, JSON.stringify(payload, null, 2), "utf8");
    } catch {
      // Persistence errors must not break request path.
    }
  }

  rateForModel(model?: string): SenergyModelRate {
    const key = (model ?? "default").trim();
    if (this.config.modelRates[key]) return this.config.modelRates[key]!;
    if (DEFAULT_MODEL_RATES[key]) return DEFAULT_MODEL_RATES[key]!;
    const lower = key.toLowerCase();
    for (const [k, v] of Object.entries(DEFAULT_MODEL_RATES)) {
      if (k !== "default" && lower.includes(k)) return v;
    }
    return DEFAULT_MODEL_RATES.default!;
  }

  estimateCostUsd(model: string | undefined, inputTokens: number, outputTokens: number): number {
    const rate = this.rateForModel(model);
    const usd = (inputTokens / 1000) * rate.inputPer1kUsd + (outputTokens / 1000) * rate.outputPer1kUsd;
    return Math.round(usd * 1_000_000) / 1_000_000;
  }

  /**
   * Resolve applicable policies for a subject in strict specificity order:
   * 1. MID-specific policy (`scope === "mid"`)
   * 2. User-specific policy (`scope === "user"`)
   * 3. Default per-user fallback (`scope === "default"`)
   * Plus tenant-wide pool policy (`scope === "tenant"`) checked in parallel.
   */
  resolveSubjectPolicy(userId: string, mid?: string): SenergyBudgetPolicy {
    const enabled = this.policies.filter((p) => p.enabled);
    if (mid) {
      const byMid = enabled.find((p) => p.scope === "mid" && p.subjectId === mid);
      if (byMid) return byMid;
    }
    const byUser = enabled.find((p) => p.scope === "user" && p.subjectId === userId);
    if (byUser) return byUser;
    const fallback = enabled.find((p) => p.scope === "default");
    return fallback ?? DEFAULT_SENERGY_POLICIES[0]!;
  }

  resolveTenantPolicy(tenantId: string): SenergyBudgetPolicy | undefined {
    return this.policies.find((p) => p.enabled && p.scope === "tenant" && p.subjectId === tenantId);
  }

  private aggregateUsage(predicate: (e: SenergyUsageEvent) => boolean, nowMs: number) {
    const dayKey = formatDayKey(nowMs);
    const monthKey = formatMonthKey(nowMs);
    const minuteAgo = nowMs - 60_000;
    let requestsToday = 0;
    let tokensToday = 0;
    let tokensThisMonth = 0;
    let usdThisMonth = 0;
    let burstThisMinute = 0;
    for (const e of this.events) {
      if (e.outcome === "denied") continue;
      if (!predicate(e)) continue;
      if (e.monthKey === monthKey) {
        tokensThisMonth += e.totalTokens;
        usdThisMonth += e.estimatedCostUsd;
      }
      if (e.dayKey === dayKey) {
        requestsToday += e.requests;
        tokensToday += e.totalTokens;
      }
      if (e.at >= minuteAgo) {
        burstThisMinute += e.requests;
      }
    }
    return {
      requestsToday,
      tokensToday,
      tokensThisMonth,
      usdThisMonth: Math.round(usdThisMonth * 1_000_000) / 1_000_000,
      burstThisMinute,
    };
  }

  private evaluateSinglePolicy(
    policy: SenergyBudgetPolicy,
    usage: ReturnType<SenergyEngine["aggregateUsage"]>,
    estimatedTokens: number,
    estimatedUsd: number,
  ): {
    breachedLimit?: SenergyBreachedLimit;
    reason?: string;
    warned: boolean;
    remaining: SenergyQuotaCheckResult["remaining"];
    utilizationPct: SenergyQuotaCheckResult["utilizationPct"];
  } {
    const remaining = {
      requestsToday: Math.max(0, policy.maxRequestsPerDay - usage.requestsToday),
      tokensToday: Math.max(0, policy.maxTokensPerDay - usage.tokensToday),
      tokensThisMonth: Math.max(0, policy.maxTokensPerMonth - usage.tokensThisMonth),
      usdThisMonth: Math.max(0, Math.round((policy.maxUsdPerMonth - usage.usdThisMonth) * 10_000) / 10_000),
      burstThisMinute: Math.max(0, policy.burstRequestsPerMinute - usage.burstThisMinute),
    };
    const utilizationPct = {
      requestsToday: pct(usage.requestsToday, policy.maxRequestsPerDay),
      tokensToday: pct(usage.tokensToday, policy.maxTokensPerDay),
      tokensThisMonth: pct(usage.tokensThisMonth, policy.maxTokensPerMonth),
      usdThisMonth: pct(usage.usdThisMonth, policy.maxUsdPerMonth),
    };

    let breachedLimit: SenergyBreachedLimit | undefined;
    let reason: string | undefined;

    if (estimatedTokens > policy.maxTokensPerRequest) {
      breachedLimit = "maxTokensPerRequest";
      reason = `Request estimate (${estimatedTokens.toLocaleString()} tokens) exceeds per-request cap (${policy.maxTokensPerRequest.toLocaleString()}) in "${policy.label}".`;
    } else if (usage.burstThisMinute >= policy.burstRequestsPerMinute) {
      breachedLimit = "burstRequestsPerMinute";
      reason = `Burst rate limit (${policy.burstRequestsPerMinute} req/min) exceeded in "${policy.label}".`;
    } else if (usage.requestsToday >= policy.maxRequestsPerDay) {
      breachedLimit = "maxRequestsPerDay";
      reason = `Daily request limit (${policy.maxRequestsPerDay} req/day) reached in "${policy.label}".`;
    } else if (usage.tokensToday + estimatedTokens > policy.maxTokensPerDay) {
      breachedLimit = "maxTokensPerDay";
      reason = `Daily token budget (${policy.maxTokensPerDay.toLocaleString()} tokens/day) exceeded in "${policy.label}".`;
    } else if (usage.tokensThisMonth + estimatedTokens > policy.maxTokensPerMonth) {
      breachedLimit = "maxTokensPerMonth";
      reason = `Monthly token allocation (${policy.maxTokensPerMonth.toLocaleString()} tokens/mo) exceeded in "${policy.label}".`;
    } else if (usage.usdThisMonth + estimatedUsd > policy.maxUsdPerMonth) {
      breachedLimit = "maxUsdPerMonth";
      reason = `Monthly USD budget ($${policy.maxUsdPerMonth.toFixed(2)}/mo) exceeded in "${policy.label}".`;
    }

    const maxUtil = Math.max(
      utilizationPct.requestsToday,
      utilizationPct.tokensToday,
      utilizationPct.tokensThisMonth,
      utilizationPct.usdThisMonth,
    );
    const warned = !breachedLimit && maxUtil >= policy.alertThresholdPct;
    return { breachedLimit, reason, warned, remaining, utilizationPct };
  }

  /**
   * Pre-flight energy & quota check before executing an LLM turn or copilot call.
   * Evaluates both the subject policy (MID/user/default) and the tenant pool policy.
   */
  checkQuota(input: SenergyQuotaCheckInput): SenergyQuotaCheckResult {
    const nowMs = this.now();
    const estimatedTokens = Math.max(0, Math.round(input.estimatedTokens ?? 0));
    const estimatedUsd = this.estimateCostUsd(input.model, Math.round(estimatedTokens * 0.6), Math.round(estimatedTokens * 0.4));

    const subjectPolicy = this.resolveSubjectPolicy(input.userId, input.mid);
    const subjectUsage = this.aggregateUsage(
      (e) => (input.mid ? e.mid === input.mid : e.userId === input.userId),
      nowMs,
    );
    const subjectEval = this.evaluateSinglePolicy(subjectPolicy, subjectUsage, estimatedTokens, estimatedUsd);

    const tenantPolicy = this.resolveTenantPolicy(input.tenantId);
    const tenantEval = tenantPolicy
      ? this.evaluateSinglePolicy(
          tenantPolicy,
          this.aggregateUsage((e) => e.tenantId === input.tenantId, nowMs),
          estimatedTokens,
          estimatedUsd,
        )
      : undefined;

    const effectiveMode = (pol: SenergyBudgetPolicy): SenergyEnforcementMode =>
      this.config.enforcementMode === "off"
        ? "off"
        : (pol.enforcementMode ?? this.config.enforcementMode);

    if (subjectEval.breachedLimit) {
      const mode = effectiveMode(subjectPolicy);
      if (mode === "off") {
        return {
          allowed: true,
          action: "allow",
          appliedPolicyId: subjectPolicy.id,
          appliedPolicyLabel: subjectPolicy.label,
          remaining: subjectEval.remaining,
          utilizationPct: subjectEval.utilizationPct,
        };
      }
      return {
        allowed: mode !== "enforce",
        action: mode === "enforce" ? "deny" : "warn",
        reason: subjectEval.reason,
        appliedPolicyId: subjectPolicy.id,
        appliedPolicyLabel: subjectPolicy.label,
        breachedLimit: subjectEval.breachedLimit,
        remaining: subjectEval.remaining,
        utilizationPct: subjectEval.utilizationPct,
      };
    }

    if (tenantPolicy && tenantEval?.breachedLimit) {
      const mode = effectiveMode(tenantPolicy);
      if (mode !== "off") {
        return {
          allowed: mode !== "enforce",
          action: mode === "enforce" ? "deny" : "warn",
          reason: tenantEval.reason,
          appliedPolicyId: tenantPolicy.id,
          appliedPolicyLabel: tenantPolicy.label,
          breachedLimit: tenantEval.breachedLimit,
          remaining: tenantEval.remaining,
          utilizationPct: tenantEval.utilizationPct,
        };
      }
    }

    const warned = subjectEval.warned || Boolean(tenantEval?.warned);
    return {
      allowed: true,
      action: warned ? "warn" : "allow",
      ...(warned
        ? { reason: `Approaching energy allocation threshold (${subjectPolicy.alertThresholdPct}%) in "${subjectPolicy.label}".` }
        : {}),
      appliedPolicyId: subjectPolicy.id,
      appliedPolicyLabel: subjectPolicy.label,
      remaining: subjectEval.remaining,
      utilizationPct: subjectEval.utilizationPct,
    };
  }

  /**
   * Record metered token usage and estimated USD cost for a request/turn.
   */
  recordUsage(input: SenergyRecordUsageInput): SenergyUsageEvent {
    const at = this.now();
    const inputTokens = Math.max(0, Math.round(input.inputTokens));
    const outputTokens = Math.max(0, Math.round(input.outputTokens));
    const totalTokens = inputTokens + outputTokens;
    const model = input.model?.trim() || "copilot-acp/auto";
    const event: SenergyUsageEvent = {
      id: `seng_${at.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      at,
      dayKey: formatDayKey(at),
      monthKey: formatMonthKey(at),
      tenantId: input.tenantId.trim() || "brokerage",
      userId: input.userId.trim() || "anonymous",
      ...(input.mid?.trim() ? { mid: input.mid.trim() } : {}),
      provider: input.provider?.trim() || "copilot-acp",
      model,
      stage: input.stage ?? "chat",
      inputTokens,
      outputTokens,
      totalTokens,
      estimatedCostUsd: this.estimateCostUsd(model, inputTokens, outputTokens),
      requests: Math.max(1, Math.round(input.requests ?? 1)),
      outcome: input.outcome ?? "allowed",
    };
    this.events.unshift(event);
    if (this.events.length > this.maxLedgerEvents) {
      this.events.length = this.maxLedgerEvents;
    }
    this.persist();
    return event;
  }

  getConfig(): SenergyConfig {
    return { ...this.config, modelRates: { ...this.config.modelRates } };
  }

  updateConfig(patch: Partial<SenergyConfig>): SenergyConfig {
    const next = senergyConfigSchema.parse({
      enforcementMode: patch.enforcementMode ?? this.config.enforcementMode,
      modelRates: patch.modelRates ? { ...this.config.modelRates, ...patch.modelRates } : this.config.modelRates,
    });
    this.config = next;
    this.persist();
    return this.getConfig();
  }

  listPolicies(): SenergyBudgetPolicy[] {
    return this.policies.map((p) => ({ ...p }));
  }

  upsertPolicy(raw: SenergyBudgetPolicy): SenergyBudgetPolicy {
    const policy = senergyBudgetPolicySchema.parse(raw);
    const idx = this.policies.findIndex((p) => p.id === policy.id);
    if (idx >= 0) {
      this.policies[idx] = policy;
    } else {
      this.policies.push(policy);
    }
    this.persist();
    return { ...policy };
  }

  deletePolicy(policyId: string): boolean {
    const target = this.policies.find((p) => p.id === policyId);
    if (!target || target.scope === "default") return false;
    this.policies = this.policies.filter((p) => p.id !== policyId);
    this.persist();
    return true;
  }

  resetUsage(subjectId?: string): { cleared: number } {
    const before = this.events.length;
    if (subjectId?.trim()) {
      const target = subjectId.trim();
      this.events = this.events.filter((e) => e.userId !== target && e.mid !== target && e.tenantId !== target);
    } else {
      this.events = [];
    }
    this.persist();
    return { cleared: before - this.events.length };
  }

  summarize(tenantFilter?: string): SenergySummary {
    const nowMs = this.now();
    const dayKey = formatDayKey(nowMs);
    const monthKey = formatMonthKey(nowMs);
    const scopedEvents = tenantFilter
      ? this.events.filter((e) => e.tenantId === tenantFilter)
      : this.events;

    let requestsToday = 0;
    let tokensToday = 0;
    let tokensThisMonth = 0;
    let estimatedCostUsdMonth = 0;
    let deniedToday = 0;
    let warnedToday = 0;

    const subjectMap = new Map<string, {
      userId: string;
      mid?: string;
      tenantId: string;
      requestsToday: number;
      tokensToday: number;
      tokensThisMonth: number;
      estimatedCostUsdMonth: number;
    }>();
    const tenantMap = new Map<string, SenergyTenantBreakdown>();
    const modelMap = new Map<string, { model: string; requests: number; totalTokens: number; estimatedCostUsd: number }>();

    for (const tid of ["brokerage", "recommendations"]) {
      if (tenantFilter && tid !== tenantFilter) continue;
      tenantMap.set(tid, {
        tenantId: tid,
        requestsToday: 0,
        tokensToday: 0,
        tokensThisMonth: 0,
        estimatedCostUsdMonth: 0,
        policy: this.resolveTenantPolicy(tid),
      });
    }

    for (const e of scopedEvents) {
      if (e.dayKey === dayKey && e.outcome === "denied") {
        deniedToday += 1;
        continue;
      }
      if (e.dayKey === dayKey && e.outcome === "warned") {
        warnedToday += 1;
      }
      if (e.dayKey === dayKey) {
        requestsToday += e.requests;
        tokensToday += e.totalTokens;
      }
      if (e.monthKey === monthKey) {
        tokensThisMonth += e.totalTokens;
        estimatedCostUsdMonth += e.estimatedCostUsd;
      }

      const subjectKey = e.mid || e.userId;
      const sub = subjectMap.get(subjectKey) ?? {
        userId: e.userId,
        mid: e.mid,
        tenantId: e.tenantId,
        requestsToday: 0,
        tokensToday: 0,
        tokensThisMonth: 0,
        estimatedCostUsdMonth: 0,
      };
      if (e.dayKey === dayKey) {
        sub.requestsToday += e.requests;
        sub.tokensToday += e.totalTokens;
      }
      if (e.monthKey === monthKey) {
        sub.tokensThisMonth += e.totalTokens;
        sub.estimatedCostUsdMonth += e.estimatedCostUsd;
      }
      subjectMap.set(subjectKey, sub);

      const tRow = tenantMap.get(e.tenantId) ?? {
        tenantId: e.tenantId,
        requestsToday: 0,
        tokensToday: 0,
        tokensThisMonth: 0,
        estimatedCostUsdMonth: 0,
        policy: this.resolveTenantPolicy(e.tenantId),
      };
      if (e.dayKey === dayKey) {
        tRow.requestsToday += e.requests;
        tRow.tokensToday += e.totalTokens;
      }
      if (e.monthKey === monthKey) {
        tRow.tokensThisMonth += e.totalTokens;
        tRow.estimatedCostUsdMonth += e.estimatedCostUsd;
      }
      tenantMap.set(e.tenantId, tRow);

      const mRow = modelMap.get(e.model) ?? { model: e.model, requests: 0, totalTokens: 0, estimatedCostUsd: 0 };
      if (e.monthKey === monthKey) {
        mRow.requests += e.requests;
        mRow.totalTokens += e.totalTokens;
        mRow.estimatedCostUsd += e.estimatedCostUsd;
      }
      modelMap.set(e.model, mRow);
    }

    const bySubject: SenergySubjectBreakdown[] = [...subjectMap.entries()]
      .map(([subjectKey, row]) => {
        const policy = this.resolveSubjectPolicy(row.userId, row.mid);
        const utilizationPct = {
          requestsToday: pct(row.requestsToday, policy.maxRequestsPerDay),
          tokensToday: pct(row.tokensToday, policy.maxTokensPerDay),
          tokensThisMonth: pct(row.tokensThisMonth, policy.maxTokensPerMonth),
          usdThisMonth: pct(row.estimatedCostUsdMonth, policy.maxUsdPerMonth),
        };
        const maxUtil = Math.max(
          utilizationPct.requestsToday,
          utilizationPct.tokensToday,
          utilizationPct.tokensThisMonth,
          utilizationPct.usdThisMonth,
        );
        const status: SenergySubjectBreakdown["status"] =
          maxUtil >= 100 ? "exceeded" : maxUtil >= policy.alertThresholdPct ? "warning" : "ok";
        return {
          subjectKey,
          userId: row.userId,
          mid: row.mid,
          tenantId: row.tenantId,
          requestsToday: row.requestsToday,
          tokensToday: row.tokensToday,
          tokensThisMonth: row.tokensThisMonth,
          estimatedCostUsdMonth: Math.round(row.estimatedCostUsdMonth * 10_000) / 10_000,
          policyId: policy.id,
          policyLabel: policy.label,
          maxRequestsPerDay: policy.maxRequestsPerDay,
          maxTokensPerDay: policy.maxTokensPerDay,
          maxTokensPerMonth: policy.maxTokensPerMonth,
          maxUsdPerMonth: policy.maxUsdPerMonth,
          utilizationPct,
          status,
        };
      })
      .sort((a, b) => b.tokensToday - a.tokensToday || b.requestsToday - a.requestsToday);

    const byTenant = [...tenantMap.values()].map((t) => ({
      ...t,
      estimatedCostUsdMonth: Math.round(t.estimatedCostUsdMonth * 10_000) / 10_000,
    }));

    const byModel = [...modelMap.values()]
      .map((m) => ({ ...m, estimatedCostUsd: Math.round(m.estimatedCostUsd * 10_000) / 10_000 }))
      .sort((a, b) => b.totalTokens - a.totalTokens);

    return {
      asOf: new Date(nowMs).toISOString(),
      dayKey,
      monthKey,
      config: this.getConfig(),
      totals: {
        requestsToday,
        tokensToday,
        tokensThisMonth,
        estimatedCostUsdMonth: Math.round(estimatedCostUsdMonth * 10_000) / 10_000,
        deniedToday,
        warnedToday,
        activePolicies: this.policies.filter((p) => p.enabled).length,
      },
      policies: this.listPolicies(),
      bySubject,
      byTenant,
      byModel,
      recentEvents: scopedEvents.slice(0, 40),
    };
  }
}
