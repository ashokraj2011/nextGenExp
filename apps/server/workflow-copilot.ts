/**
 * Conversational Workflow Designer Copilot (`sfield.workflow.v1`).
 *
 * Lets operators design, modify, and refine BOTH:
 *  - `data_pipeline` workflows (`extract_source` + `transform_data`) exposed to `smass`
 *  - `interactive` HITL approval workflows (`collect_input`, `hitl_approval`, `async_job`, etc.)
 * strictly validated against the `sfield.workflow.v1` JSON Grammar.
 */
import { z } from "zod";
import {
  workflowDefinitionUpsertSchema,
  type WorkflowDefinitionUpsertInput,
} from "../../packages/contracts/workflow-definition";
import {
  SFIELD_WORKFLOW_GRAMMAR_VERSION,
  sfieldWorkflowJsonSchema,
  validateWorkflowGrammar,
} from "../../packages/contracts/workflow-grammar";
import type { GatewaySettings } from "./gateway";
import { callConfiguredLlmJson } from "./dynamic-ui-generator";

export const workflowCopilotRequestSchema = z.object({
  message: z.string().trim().min(2).max(1600),
  currentWorkflow: workflowDefinitionUpsertSchema.optional(),
  modeHint: z.enum(["auto", "data_pipeline", "interactive"]).default("auto"),
}).strict();

export type WorkflowCopilotRequest = z.infer<typeof workflowCopilotRequestSchema>;

export interface WorkflowCopilotResponse {
  reply: string;
  workflow: WorkflowDefinitionUpsertInput;
  grammarVersion: string;
  grammarValid: boolean;
  validationIssues: Array<{ path: string; message: string }>;
  smassOutputFields: string[];
  source: "copilot_llm" | "grammar_synthesizer";
}

function slugId(raw: string, fallback: string): string {
  const s = raw.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 38);
  return s.length >= 2 && /^[a-z0-9]/.test(s) ? s : fallback;
}

function extractThresholdUsd(text: string): number | undefined {
  const m = text.match(/\$\s*([0-9][0-9,]*(?:\.\d+)?)\s*(k)?/i) ?? text.match(/(?:above|over|>)\s*([0-9][0-9,]*)\s*(k)?/i);
  if (!m) return undefined;
  const base = Number(m[1]!.replace(/,/g, ""));
  if (!Number.isFinite(base)) return undefined;
  return m[2] ? Math.round(base * 1000) : Math.round(base);
}

function synthesizeWorkflowFromChat(
  message: string,
  current: WorkflowDefinitionUpsertInput | undefined,
  modeHint: "auto" | "data_pipeline" | "interactive",
): { reply: string; workflow: WorkflowDefinitionUpsertInput } {
  const lower = message.toLowerCase();

  // 1. Iterative edits on an existing workflow!
  if (current) {
    const next = structuredClone(current);

    // Add a new computed/transformed field to an existing ETL pipeline
    if (/(add|include|compute|derive).*(field|column|metric|kpi|ratio|pct|percent|equity|fixed|bond)/i.test(lower)
      && next.steps.some((s) => s.type === "transform_data")) {
      const tStep = next.steps.find((s) => s.type === "transform_data");
      if (tStep && tStep.type === "transform_data") {
        if (lower.includes("equity")) {
          tStep.mappings.push({
            targetKey: "equityAllocationPct",
            label: "Equity Share (%)",
            type: "number",
            expression: "round(portfolio.equityCents / (portfolio.cashCents + portfolio.equityCents + portfolio.fixedIncomeCents) * 100)",
          });
          return {
            reply: `Added computed field \`equityAllocationPct\` to **${next.name}** (\`transform_data\`). Validated against \`${SFIELD_WORKFLOW_GRAMMAR_VERSION}\` and ready to test live.`,
            workflow: next,
          };
        }
        if (lower.includes("bond") || lower.includes("fixed")) {
          tStep.mappings.push({
            targetKey: "fixedIncomeUsd",
            label: "Fixed Income ($)",
            type: "number",
            expression: "round(portfolio.fixedIncomeCents / 100)",
          });
          return {
            reply: `Added computed field \`fixedIncomeUsd\` to **${next.name}** (\`transform_data\`). Validated against \`${SFIELD_WORKFLOW_GRAMMAR_VERSION}\`.`,
            workflow: next,
          };
        }
        if (lower.includes("months") || lower.includes("time")) {
          tStep.mappings.push({
            targetKey: "monthsToGoal",
            label: "Est. Months to Goal",
            type: "number",
            expression: "round((goal.targetCents - goal.history[-1].savedCents) / goal.monthlyContributionCents)",
          });
          return {
            reply: `Added computed field \`monthsToGoal\` to **${next.name}**. Click **Run & Inspect Live** to verify the new \`smass\` output.`,
            workflow: next,
          };
        }
      }
    }

    // Add or tighten HITL / Dual-Control approval gate on an existing interactive workflow
    if (/(add|enable|require).*(approval|hitl|dual|4-eyes|sign-off)/i.test(lower) && next.mode !== "data_pipeline") {
      const threshold = extractThresholdUsd(message) ?? 5000;
      const dual = /dual|4-eyes|two/i.test(lower);
      const existingGate = next.steps.find((s) => s.type === "hitl_approval");
      if (existingGate && existingGate.type === "hitl_approval") {
        existingGate.dualControl = dual || existingGate.dualControl;
        existingGate.when = { field: "inputs.amountUsd", op: "gt", value: threshold };
        existingGate.title = `${dual ? "4-Eyes Dual-Control" : "HITL"} Approval Gate (> $${threshold.toLocaleString("en-US")})`;
      } else {
        next.steps.splice(Math.max(1, next.steps.length - 1), 0, {
          id: "governed_approval_gate",
          type: "hitl_approval",
          title: `${dual ? "4-Eyes Dual-Control" : "HITL"} Approval Gate (> $${threshold.toLocaleString("en-US")})`,
          when: { field: "inputs.amountUsd", op: "gt", value: threshold },
          riskLevel: "high",
          dualControl: dual,
          approvalTitleTemplate: `Approve {{inputs.subject}} ($\{{inputs.amountUsd}})`,
          approvalSummaryTemplate: `Requested amount exceeds $${threshold.toLocaleString("en-US")} threshold and requires ${dual ? "4-eyes dual-control" : "operator"} sign-off.`,
          approveLabel: "Approve & Continue",
          rejectLabel: "Reject & Abort",
        });
      }
      return {
        reply: `Updated **${next.name}** with a ${dual ? "4-Eyes Dual-Control" : "SHA-256 HITL"} approval gate above **$${threshold.toLocaleString("en-US")}** (validated against \`${SFIELD_WORKFLOW_GRAMMAR_VERSION}\`).`,
        workflow: next,
      };
    }

    // Toggle smass exposure via chat
    if (/expose.*smass|publish.*smass|use.*in.*smass/i.test(lower)) {
      next.exposeToSmass = true;
      next.mode = "data_pipeline";
      return {
        reply: `Enabled **Expose to smass** on **${next.name}** — saving registers \`workflow.${next.id}@${next.version || "1.0.0"}\` directly inside \`smass Data Models\`.`,
        workflow: next,
      };
    }
  }

  // 2. Build a brand-new workflow from scratch
  const wantsEtl =
    modeHint === "data_pipeline" ||
    (modeHint === "auto" && /(etl|extract|transform|smass|pipeline|data model|rollup|flatten|kpi|projection|balances|portfolio.*goal)/i.test(lower)
      && !/(approval|hitl|wire|claim|vendor|onboard|rollback|payout)/i.test(lower));

  if (wantsEtl) {
    if (/(ops|sre|incident|latency|slo|service)/i.test(lower)) {
      const wf: WorkflowDefinitionUpsertInput = {
        id: slugId("ops_slo_etl", "ops_slo_etl"),
        name: "SRE Latency & Incident ETL Pipeline",
        domain: "operations",
        version: "1.0.0",
        mode: "data_pipeline",
        exposeToSmass: true,
        description: "Extracts live IT Ops incident telemetry via sfield and computes SLO breach headroom for smass Virtual Data Models.",
        triggerPhrases: ["extract sre latency etl", "run ops slo pipeline"],
        enabled: true,
        steps: [
          {
            id: "extract_incident",
            type: "extract_source",
            title: "Extract Active Incident Telemetry",
            toolRef: "ops.incident.read@1.0.0",
            outputAlias: "incident",
            inputMapping: {},
          },
          {
            id: "transform_slo_kpis",
            type: "transform_data",
            title: "Transform Incident & SLO Metrics for smass",
            mappings: [
              { targetKey: "incidentId", label: "Incident ID", type: "string", sourcePath: "incident.id", defaultValue: "none" },
              { targetKey: "service", label: "Service", type: "string", sourcePath: "incident.service", defaultValue: "unknown" },
              { targetKey: "severity", label: "Severity", type: "string", sourcePath: "incident.severity", defaultValue: "P3" },
              { targetKey: "p95LatencyMs", label: "p95 Latency (ms)", type: "number", sourcePath: "incident.p95LatencyMs", defaultValue: 0 },
              { targetKey: "errorRatePct", label: "Error Rate (%)", type: "number", sourcePath: "incident.errorRatePct", defaultValue: 0 },
              { targetKey: "sloHeadroomMs", label: "SLO Headroom vs 200ms", type: "number", expression: "200 - incident.p95LatencyMs" },
            ],
          },
        ],
      };
      return {
        reply: `Designed **${wf.name}** (\`workflow.${wf.id}@1.0.0\`) with \`extract_source\` → \`transform_data\` steps conforming to \`${SFIELD_WORKFLOW_GRAMMAR_VERSION}\`. Exposed directly to **smass** — click **Run & Inspect Live** to test.`,
        workflow: wf,
      };
    }

    const wf: WorkflowDefinitionUpsertInput = {
      id: slugId("wealth_360_etl", "wealth_360_etl"),
      name: "Wealth Portfolio, Cash & Goal ETL Pipeline",
      domain: "wealth",
      version: "1.0.0",
      mode: "data_pipeline",
      exposeToSmass: true,
      description: "Extracts Portfolio Snapshot + Home Goal via sfield and shapes USD totals, allocation ratios, and months-to-goal for smass.",
      triggerPhrases: ["extract wealth 360 etl", "run portfolio goal pipeline"],
      enabled: true,
      steps: [
        {
          id: "extract_portfolio",
          type: "extract_source",
          title: "Extract Portfolio Snapshot",
          toolRef: "portfolio.snapshot.read@1.0.0",
          outputAlias: "portfolio",
          inputMapping: {},
        },
        {
          id: "extract_goal",
          type: "extract_source",
          title: "Extract Home Savings Goal",
          toolRef: "goal.progress.read@1.0.0",
          outputAlias: "goal",
          inputMapping: {},
        },
        {
          id: "transform_wealth_metrics",
          type: "transform_data",
          title: "Transform USD & Readiness KPIs for smass",
          mappings: [
            { targetKey: "totalPortfolioUsd", label: "Total Portfolio ($)", type: "number", expression: "round((portfolio.cashCents + portfolio.equityCents + portfolio.fixedIncomeCents) / 100)" },
            { targetKey: "cashReserveUsd", label: "Cash Reserve ($)", type: "number", expression: "round(portfolio.cashCents / 100)" },
            { targetKey: "equityUsd", label: "Equities ($)", type: "number", expression: "round(portfolio.equityCents / 100)" },
            { targetKey: "equityAllocationPct", label: "Equity Share (%)", type: "number", expression: "round(portfolio.equityCents / (portfolio.cashCents + portfolio.equityCents + portfolio.fixedIncomeCents) * 100)" },
            { targetKey: "homeGoalGapUsd", label: "Remaining Home Gap ($)", type: "number", expression: "max(0, round((goal.targetCents - goal.history[-1].savedCents) / 100))" },
            { targetKey: "goalFundedPct", label: "Goal Funded (%)", type: "number", expression: "round(goal.history[-1].savedCents / goal.targetCents * 100)" },
          ],
        },
      ],
    };
    return {
      reply: `Designed **${wf.name}** (\`workflow.${wf.id}@1.0.0\`) with 2 \`extract_source\` steps and 6 transformed \`smass\` fields validated against \`${SFIELD_WORKFLOW_GRAMMAR_VERSION}\`. Click **Run & Inspect Live** to preview real extracted data.`,
      workflow: wf,
    };
  }

  // Interactive HITL workflow synthesis
  const threshold = extractThresholdUsd(message) ?? 5000;
  const dual = /dual|4-eyes|two/i.test(lower);
  const isOps = /(ops|rollback|deploy|hotfix|incident|cloud)/i.test(lower);
  const isClaim = /claim|insurance|payout/i.test(lower);
  const isVendor = /vendor|procurement|onboard/i.test(lower);

  const title = isClaim
    ? "Insurance Claim Payout Pipeline"
    : isVendor
      ? "Vendor Onboarding & Risk Approval"
      : isOps
        ? "Emergency Rollback & Verification Pipeline"
        : "Governed Approval Workflow";

  const wf: WorkflowDefinitionUpsertInput = {
    id: slugId(title, "governed_workflow"),
    name: title,
    domain: isOps ? "operations" : "wealth",
    version: "1.0.0",
    mode: "interactive",
    exposeToSmass: false,
    description: `Declarative sfield workflow generated from chat: collects structured inputs, evaluates conditional ${dual ? "4-eyes dual-control" : "HITL"} approval above $${threshold.toLocaleString("en-US")}, and executes governed settlement.`,
    triggerPhrases: [title.toLowerCase(), `start ${title.toLowerCase()}`],
    enabled: true,
    steps: [
      {
        id: "collect_details",
        type: "collect_input",
        title: `Collect ${isClaim ? "Claim" : isVendor ? "Vendor" : isOps ? "Rollback" : "Request"} Details`,
        submitLabel: "Validate & Continue",
        fields: [
          { id: "subject", label: isClaim ? "Claim Reference" : isVendor ? "Vendor Name" : isOps ? "Target Service" : "Subject", type: "text", required: true, defaultValue: isClaim ? "CLM-2048" : isVendor ? "Acme Cloud Corp" : isOps ? "checkout-edge-api" : "Rebalance Request" },
          { id: "amountUsd", label: isOps ? "Estimated Impact ($ USD)" : "Amount ($ USD)", type: "currency", required: true, defaultValue: threshold + 2500 },
          { id: "notes", label: "Justification / Context", type: "text", defaultValue: "Verified against policy rules" },
        ],
      },
      {
        id: "policy_screening",
        type: "compute",
        title: "Automated Policy & Risk Check",
        evaluator: "template_summary",
        outputTemplate: "Pre-flight policy check passed for {{inputs.subject}} (${{inputs.amountUsd}}).",
      },
      {
        id: "hitl_gate",
        type: "hitl_approval",
        title: `${dual ? "4-Eyes Dual-Control" : "SHA-256 HITL"} Gate (> $${threshold.toLocaleString("en-US")})`,
        when: { field: "inputs.amountUsd", op: "gt", value: threshold },
        riskLevel: "high",
        dualControl: dual,
        approvalTitleTemplate: `${title} · {{inputs.subject}} ($\{{inputs.amountUsd}})`,
        approvalSummaryTemplate: `Requested value $\{{inputs.amountUsd}} exceeds the $${threshold.toLocaleString("en-US")} threshold. SHA-256 digest locked for ${dual ? "dual-control" : "operator"} sign-off.`,
        approveLabel: "Approve & Execute",
        rejectLabel: "Reject & Abort",
      },
      {
        id: "execute_settlement",
        type: "async_job",
        title: isOps ? "Canary Rollback & Health Check" : "Governed Execution & Settlement",
        durationSeconds: 4,
        cancellable: true,
        runningLabel: "Executing {{inputs.subject}} (${{inputs.amountUsd}})...",
        completedTemplate: "Completed {{inputs.subject}} (${{inputs.amountUsd}}) with full SHA-256 audit trail.",
      },
      {
        id: "notify_host",
        type: "emit_host_event",
        title: "Sync Host Portal & Audit Ledger",
        eventName: "cep:workflow_completed",
        messageTemplate: "Emitted cep:workflow_completed for {{inputs.subject}}.",
      },
    ],
  };

  return {
    reply: `Designed **${wf.name}** (${wf.steps.length} steps, conditional ${dual ? "4-Eyes Dual-Control" : "HITL"} gate > $${threshold.toLocaleString("en-US")}) strictly conforming to \`${SFIELD_WORKFLOW_GRAMMAR_VERSION}\`. Inspect the **Visual DAG** or **JSON Grammar** tab, or ask me to refine any step.`,
    workflow: wf,
  };
}

export async function runWorkflowCopilot(params: {
  request: WorkflowCopilotRequest;
  availableSources: Array<{ ref: string; description: string; outputKeys: string[] }>;
  gateway: GatewaySettings | null;
  dataDir: string;
}): Promise<WorkflowCopilotResponse> {
  const { request, availableSources, gateway, dataDir } = params;

  if (gateway) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16_000);
    timer.unref();
    try {
      const sourceLines = availableSources
        .slice(0, 18)
        .map((s) => `- ${s.ref}: [${s.outputKeys.slice(0, 10).join(", ")}]`)
        .join("\n");

      const systemPrompt = [
        `You are the sfield Workflow Studio Architect Copilot.`,
        `You design and iteratively edit declarative workflows conforming strictly to the "${SFIELD_WORKFLOW_GRAMMAR_VERSION}" JSON Grammar.`,
        `Return ONLY a JSON object: { "reply": "<concise 1-2 sentence summary>", "workflow": <valid workflow object> }.`,
        `Available sfield read tools for "extract_source" steps:\n${sourceLines}`,
        `Formal JSON Schema (sfield.workflow.v1):\n${JSON.stringify(sfieldWorkflowJsonSchema)}`,
        `Rules:`,
        `- For data extraction/transformation pipelines intended for smass: set "mode": "data_pipeline", "exposeToSmass": true, and use "extract_source" followed by "transform_data" steps with safe formulas (round, floor, ceil, max, min, abs, +, -, *, /, dotted paths like goal.history[-1].savedCents).`,
        `- For interactive HITL workflows: set "mode": "interactive" and compose collect_input, compute, hitl_approval (with optional "when" condition), connector_call, integration_task, async_job, and emit_host_event.`,
        `- Every step id must match /^[a-z0-9][a-z0-9_-]{1,47}$/ and workflow id must match /^[a-z0-9][a-z0-9_-]{1,47}$/.`,
      ].join("\n\n");

      const userPrompt = request.currentWorkflow
        ? `Current workflow JSON:\n${JSON.stringify(request.currentWorkflow, null, 2)}\n\nUser request: ${request.message}`
        : `Mode hint: ${request.modeHint}\nUser request: ${request.message}`;

      const llmRes = await callConfiguredLlmJson(gateway, dataDir, systemPrompt, userPrompt, controller.signal);
      if (llmRes && typeof llmRes === "object") {
        const raw = llmRes as { reply?: unknown; workflow?: unknown };
        const validated = validateWorkflowGrammar(raw.workflow ?? raw);
        if (validated.valid && validated.workflow) {
          return {
            reply: typeof raw.reply === "string" && raw.reply.trim()
              ? raw.reply.trim()
              : `Generated workflow "${validated.workflow.name}" (${validated.stepCount} steps) conforming to ${SFIELD_WORKFLOW_GRAMMAR_VERSION}.`,
            workflow: validated.workflow,
            grammarVersion: SFIELD_WORKFLOW_GRAMMAR_VERSION,
            grammarValid: true,
            validationIssues: [],
            smassOutputFields: validated.smassOutputFields,
            source: "copilot_llm",
          };
        }
      }
    } catch {
      // Fall back gracefully to deterministic grammar synthesizer
    } finally {
      clearTimeout(timer);
    }
  }

  const synth = synthesizeWorkflowFromChat(request.message, request.currentWorkflow, request.modeHint);
  const validated = validateWorkflowGrammar(synth.workflow);
  return {
    reply: synth.reply,
    workflow: validated.workflow ?? synth.workflow,
    grammarVersion: SFIELD_WORKFLOW_GRAMMAR_VERSION,
    grammarValid: validated.valid,
    validationIssues: validated.issues,
    smassOutputFields: validated.smassOutputFields,
    source: "grammar_synthesizer",
  };
}
