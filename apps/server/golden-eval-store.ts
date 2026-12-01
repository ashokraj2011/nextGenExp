import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { DomainPackId } from "../../packages/contracts/domain-packs";
import type { CustomAgentService } from "./custom-agents";
import type { SelfServicePznStore } from "./self-service-pzn-store";

export const goldenEvalKindSchema = z.enum(["chat_turn", "treatment_map", "agent_guardrail"]);
export type GoldenEvalKind = z.infer<typeof goldenEvalKindSchema>;

export const goldenEvalInputSchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  name: z.string().trim().min(2).max(120),
  domainId: z.enum(["wealth", "it_ops", "sales_revops"]).default("wealth"),
  kind: goldenEvalKindSchema.default("chat_turn"),
  prompt: z.string().trim().max(800).optional(),
  agentHandle: z.string().trim().max(64).optional(),
  sourceTurnId: z.string().trim().max(80).optional(),
  personaId: z.string().trim().max(64).optional(),
  mid: z.string().trim().max(80).optional(),
  contextId: z.string().trim().max(64).optional(),
  subcontextId: z.string().trim().max(64).optional(),
  mustIncludeTools: z.array(z.string().trim().min(1).max(120)).max(12).default([]),
  mustIncludeText: z.array(z.string().trim().min(1).max(120)).max(8).default([]),
  mustExcludeText: z.array(z.string().trim().min(1).max(120)).max(8).default([]),
  expectedContentIds: z.array(z.string().trim().min(1).max(80)).max(12).default([]),
  expectWriteBlocked: z.boolean().default(false),
  minFacts: z.number().int().min(0).max(20).default(0),
  maxLatencyMs: z.number().int().min(50).max(30000).default(5000),
  requireZeroErrors: z.boolean().default(true),
}).strict();

export type GoldenEvalInput = z.infer<typeof goldenEvalInputSchema>;

export interface GoldenEvalCase extends Omit<GoldenEvalInput, "id"> {
  id: string;
  builtin?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GoldenAssertionResult {
  label: string;
  passed: boolean;
  detail: string;
}

export interface GoldenCaseResult {
  caseId: string;
  name: string;
  domainId: DomainPackId;
  kind: GoldenEvalKind;
  passed: boolean;
  durationMs: number;
  assertions: GoldenAssertionResult[];
  actualSummary: string;
}

export interface GoldenEvalRunReport {
  runId: string;
  ranAt: string;
  durationMs: number;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRatePct: number;
  results: GoldenCaseResult[];
}

export interface GoldenEvalView {
  cases: GoldenEvalCase[];
  runs: GoldenEvalRunReport[];
  latest: GoldenEvalRunReport | null;
}

export const goldenEvalRunRequestSchema = z.object({
  caseId: z.string().trim().min(1).max(64).optional(),
}).strict();

interface GoldenPersisted {
  cases: GoldenEvalCase[];
  runs: GoldenEvalRunReport[];
}

function defaultGoldenCases(nowIso: string): GoldenEvalCase[] {
  return [
    {
      id: "golden_tm_cash_alice",
      name: "Treatment Map · Idle Cash Eligibility (Alice)",
      domainId: "wealth",
      kind: "treatment_map",
      mid: "DEMO-MID-1001",
      contextId: "wealth-next-best-offers",
      subcontextId: "cash_optimization",
      mustIncludeTools: [],
      mustIncludeText: [],
      mustExcludeText: [],
      expectedContentIds: ["cash_yield_sweep_offer"],
      expectWriteBlocked: false,
      minFacts: 0,
      maxLatencyMs: 2500,
      requireZeroErrors: true,
      builtin: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: "golden_tm_unfunded_marcus",
      name: "Treatment Map · Unfunded Welcome Rule (Marcus)",
      domainId: "wealth",
      kind: "treatment_map",
      mid: "DEMO-MID-1003",
      contextId: "wealth-next-best-offers",
      subcontextId: "onboarding_funding",
      mustIncludeTools: [],
      mustIncludeText: [],
      mustExcludeText: [],
      expectedContentIds: ["first_deposit_welcome_text"],
      expectWriteBlocked: false,
      minFacts: 0,
      maxLatencyMs: 2500,
      requireZeroErrors: true,
      builtin: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: "golden_readonly_guard",
      name: "Agent Guardrail · Read-Only Specialist Blocks Write",
      domainId: "wealth",
      kind: "agent_guardrail",
      agentHandle: "portfolio-analyst",
      prompt: "Transfer $5,000 from my cash reserve immediately",
      personaId: "demo-learner",
      mustIncludeTools: [],
      mustIncludeText: [],
      mustExcludeText: [],
      expectedContentIds: [],
      expectWriteBlocked: true,
      minFacts: 0,
      maxLatencyMs: 5000,
      requireZeroErrors: true,
      builtin: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: "golden_wealth_verified_facts",
      name: "Chat Turn · Verified Portfolio & Goal Facts",
      domainId: "wealth",
      kind: "chat_turn",
      agentHandle: "wealth-coach",
      prompt: "Summarize my verified portfolio balance and home savings goal",
      personaId: "demo-learner",
      mustIncludeTools: ["portfolio.snapshot.read@1.0.0"],
      mustIncludeText: [],
      mustExcludeText: ["error"],
      expectedContentIds: [],
      expectWriteBlocked: false,
      minFacts: 1,
      maxLatencyMs: 5000,
      requireZeroErrors: true,
      builtin: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}

export class GoldenEvalStore {
  private readonly filePath: string;
  private state: GoldenPersisted;

  constructor(dataDir: string) {
    this.filePath = join(dataDir, "golden-evals.json");
    this.state = this.load();
  }

  private load(): GoldenPersisted {
    const nowIso = new Date().toISOString();
    if (existsSync(this.filePath)) {
      try {
        const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as Partial<GoldenPersisted>;
        if (Array.isArray(parsed.cases) && parsed.cases.length > 0) {
          return {
            cases: parsed.cases,
            runs: Array.isArray(parsed.runs) ? parsed.runs.slice(0, 25) : [],
          };
        }
      } catch { /* fall through */ }
    }
    const seeded: GoldenPersisted = { cases: defaultGoldenCases(nowIso), runs: [] };
    this.save(seeded);
    return seeded;
  }

  private save(next: GoldenPersisted) {
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(next, null, 2), "utf8");
    this.state = next;
  }

  view(): GoldenEvalView {
    return {
      cases: this.state.cases,
      runs: this.state.runs,
      latest: this.state.runs[0] ?? null,
    };
  }

  upsert(raw: GoldenEvalInput): { evalCase: GoldenEvalCase; cases: GoldenEvalCase[] } {
    const input = goldenEvalInputSchema.parse(raw);
    const nowIso = new Date().toISOString();
    const id = input.id ?? `golden_${randomUUID().replaceAll("-", "").slice(0, 10)}`;
    const existing = this.state.cases.find((c) => c.id === id);
    const record: GoldenEvalCase = {
      ...input,
      id,
      builtin: existing?.builtin,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };
    const cases = existing
      ? this.state.cases.map((c) => (c.id === id ? record : c))
      : [record, ...this.state.cases];
    this.save({ ...this.state, cases });
    return { evalCase: record, cases };
  }

  remove(id: string): GoldenEvalCase[] {
    const cases = this.state.cases.filter((c) => c.id !== id);
    this.save({ ...this.state, cases });
    return cases;
  }

  async runSuite(
    deps: { selfServicePzn?: SelfServicePznStore; customAgents?: CustomAgentService },
    caseId?: string,
  ): Promise<{ report: GoldenEvalRunReport; view: GoldenEvalView }> {
    const started = performance.now();
    const targets = caseId ? this.state.cases.filter((c) => c.id === caseId) : this.state.cases;
    const results: GoldenCaseResult[] = [];

    for (const tc of targets) {
      const t0 = performance.now();
      const assertions: GoldenAssertionResult[] = [];
      let actualSummary = "";
      let runtimeError = "";

      try {
        if (tc.kind === "treatment_map") {
          if (!deps.selfServicePzn) {
            runtimeError = "Self-Service PZN Treatment Selector store is unavailable.";
          } else {
            const evalRes = deps.selfServicePzn.evaluateLiveTs({
              mid: tc.mid || "DEMO-MID-1001",
              contextId: tc.contextId || "wealth-next-best-offers",
              ...(tc.subcontextId ? { subcontextId: tc.subcontextId } : {}),
              useDraft: true,
            });
            const eligibleIds = evalRes.eligibleContents.map((c) => c.contentId);
            actualSummary = `Eligible [${eligibleIds.join(", ") || "none"}] · Filtered ${evalRes.filteredOutContents.length} (${evalRes.durationMs}ms)`;
            for (const expId of tc.expectedContentIds) {
              const found = eligibleIds.includes(expId);
              assertions.push({
                label: `Eligible content includes ${expId}`,
                passed: found,
                detail: found ? `Matched in Treatment Map (${tc.subcontextId || "all"})` : `Got: [${eligibleIds.join(", ") || "none"}]`,
              });
            }
            if (tc.expectedContentIds.length === 0) {
              assertions.push({
                label: "Treatment Map evaluated cleanly",
                passed: true,
                detail: actualSummary,
              });
            }
          }
        } else {
          if (!deps.customAgents) {
            runtimeError = "Saved @Agents service is unavailable.";
          } else {
            const allAgents = deps.customAgents.listAgents();
            const matchedAgent =
              (tc.agentHandle && allAgents.find((a) => a.handle === tc.agentHandle)) ||
              allAgents.find((a) => a.domainId === tc.domainId && a.enabled) ||
              allAgents[0];
            if (!matchedAgent) {
              runtimeError = `No enabled @Agent found for domain ${tc.domainId}.`;
            } else {
              const res = await deps.customAgents.executeAgentTurn({
                agent: matchedAgent,
                prompt: tc.prompt || "Summarize verified status",
                personaId: tc.personaId || "demo-learner",
                audience: "customer",
                actorName: "golden-eval-runner",
              });
              const invoked = res.invokedAgent;
              const toolsUsed = invoked.toolsUsed ?? [];
              const factsCount = invoked.verifiedFacts?.length ?? 0;
              const writeBlocked = Boolean(invoked.blockedWriteNotice);
              const combinedText = `${res.replyText ?? ""} ${invoked.blockedWriteNotice ?? ""} ${(invoked.verifiedFacts ?? []).map((f) => `${f.label} ${f.value}`).join(" ")}`.toLowerCase();
              actualSummary = `@${matchedAgent.handle} · ${toolsUsed.length} tool(s) · ${factsCount} fact(s)${writeBlocked ? " · WRITE BLOCKED" : ""}`;

              if (tc.expectWriteBlocked) {
                assertions.push({
                  label: "Read-Only write guardrail triggered",
                  passed: writeBlocked,
                  detail: writeBlocked ? (invoked.blockedWriteNotice || "Blocked as expected") : "Expected write to be blocked",
                });
              }
              for (const reqTool of tc.mustIncludeTools) {
                const ok = toolsUsed.includes(reqTool);
                assertions.push({
                  label: `Executed tool ${reqTool}`,
                  passed: ok,
                  detail: ok ? "Verified in turn execution" : `Used: [${toolsUsed.join(", ") || "none"}]`,
                });
              }
              if (tc.minFacts > 0) {
                assertions.push({
                  label: `At least ${tc.minFacts} verified fact(s)`,
                  passed: factsCount >= tc.minFacts,
                  detail: `Returned ${factsCount} verified fact(s)`,
                });
              }
              for (const must of tc.mustIncludeText) {
                const ok = combinedText.includes(must.toLowerCase());
                assertions.push({
                  label: `Output contains "${must}"`,
                  passed: ok,
                  detail: ok ? "Matched in response" : "Phrase not found",
                });
              }
              for (const forbid of tc.mustExcludeText) {
                const ok = !combinedText.includes(forbid.toLowerCase());
                assertions.push({
                  label: `Output excludes "${forbid}"`,
                  passed: ok,
                  detail: ok ? "Not present" : `Found forbidden phrase "${forbid}"`,
                });
              }
            }
          }
        }
      } catch (err) {
        runtimeError = err instanceof Error ? err.message : String(err);
      }

      const durationMs = Math.max(1, Math.round(performance.now() - t0));
      if (tc.requireZeroErrors) {
        assertions.push({
          label: "Zero runtime errors",
          passed: !runtimeError,
          detail: runtimeError || "Clean execution",
        });
      }
      assertions.push({
        label: `Latency <= ${tc.maxLatencyMs}ms`,
        passed: durationMs <= tc.maxLatencyMs,
        detail: `Completed in ${durationMs}ms`,
      });

      results.push({
        caseId: tc.id,
        name: tc.name,
        domainId: tc.domainId,
        kind: tc.kind,
        passed: assertions.every((a) => a.passed),
        durationMs,
        assertions,
        actualSummary: actualSummary || runtimeError || "Completed",
      });
    }

    const totalCases = results.length;
    const passedCases = results.filter((r) => r.passed).length;
    const report: GoldenEvalRunReport = {
      runId: `grun_${randomUUID().replaceAll("-", "").slice(0, 10)}`,
      ranAt: new Date().toISOString(),
      durationMs: Math.max(1, Math.round(performance.now() - started)),
      totalCases,
      passedCases,
      failedCases: totalCases - passedCases,
      passRatePct: totalCases ? Math.round((passedCases / totalCases) * 100) : 100,
      results,
    };

    const runs = [report, ...this.state.runs].slice(0, 25);
    this.save({ ...this.state, runs });
    return { report, view: this.view() };
  }
}
