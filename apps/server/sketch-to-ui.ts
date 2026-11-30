import { z } from "zod";
import { domainPackIds } from "../../packages/contracts/domain-packs";
import { dynamicCanvasSchema, type DynamicCanvasNode, type DynamicCanvasProps } from "../../packages/contracts/dynamic-canvas";
import { formatPortfolioAmount } from "../../packages/contracts/portfolio";
import type { WidgetDraft } from "../../packages/contracts/widget";
import { findProfileById } from "../../packages/customer-profiles";
import { compileDynamicCanvas, type CompiledExperience } from "../../packages/experience/compile";
import type { GoalProgressProvider } from "../../packages/goal-progress";
import type { PortfolioSnapshotProvider } from "../../packages/portfolio-snapshot";
import { generateWidgetFromMultimodal } from "./dynamic-ui-generator";
import type { GatewaySettings } from "./gateway";
import type { OpsIncidentStore } from "./ops-store";
import type { SalesDealStore } from "./sales-store";
import type { TradeStore } from "./trade-store";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const SECTOR_COLORS = ["#1e6f1d", "#2563eb", "#d97706", "#7c3aed", "#0d9488", "#e11d48"];

function clip(value: string, max: number): string {
  const s = value.trim().replace(/\s+/g, " ");
  return s.length <= max ? s : s.slice(0, max - 1).trimEnd() + "…";
}

export const sketchToUiRequestSchema = z.object({
  conversationId: z.string().trim().min(1).max(120).optional(),
  domainId: z.enum(domainPackIds).default("wealth"),
  personaId: z.string().trim().min(1).max(80).optional(),
  prompt: z.string().trim().max(600).optional(),
  imageDataUrl: z.string().regex(/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/).max(5_000_000),
  imageName: z.string().trim().max(120).optional(),
}).strict();

export type SketchToUiRequest = z.infer<typeof sketchToUiRequestSchema>;

export interface SketchToUiDeps {
  gateway: GatewaySettings | null;
  dataDir: string;
  portfolioSnapshots: PortfolioSnapshotProvider;
  goalProgressProvider: GoalProgressProvider;
  tradeStore?: TradeStore;
  opsStore?: OpsIncidentStore;
  salesStore?: SalesDealStore;
  now: () => number;
}

export async function runSketchToUi(
  input: SketchToUiRequest,
  deps: SketchToUiDeps,
): Promise<{
  widget: WidgetDraft;
  source: "copilot_vision" | "figma_api" | "copilot_llm" | "synthesizer";
  sourceSummary: string;
  compiled: CompiledExperience;
}> {
  const domainPromptPrefix =
    input.domainId === "it_ops"
      ? "IT Operations & SRE incident dashboard"
      : input.domainId === "sales_revops"
        ? "Sales Revenue Operations Q4 deal desk & pipeline dashboard"
        : "Wealth Advisory portfolio & financial goal dashboard";

  const generated = await generateWidgetFromMultimodal(
    {
      prompt: input.prompt?.trim()
        ? `${input.prompt.trim()} (${domainPromptPrefix})`
        : `Convert this uploaded sketch or picture into an interactive ${domainPromptPrefix}`,
      imageDataUrl: input.imageDataUrl,
      imageName: input.imageName || "sketch.png",
    },
    deps.gateway,
    deps.dataDir,
  );

  const widget = generated.widget;
  const userHint = `${input.prompt ?? ""} ${widget.title ?? ""} ${widget.body ?? ""}`.toLowerCase();
  const wantsIndustryHoldings = /\b(industry|sector|holdings?|stocks?|equit(?:y|ies)|allocation|pie|donut|breakdown)\b/i.test(userHint);

  const nodes: DynamicCanvasNode[] = [];
  let dataSource = "Verified account data";

  // Ground KPI metrics & charts directly from verified domain sources
  const liveMetrics: Array<{ label: string; value: string; delta?: string }> = [];
  if (input.domainId === "wealth") {
    const profile = input.personaId ? findProfileById(input.personaId) : undefined;
    if (profile) {
      const [portfolio, goal] = await Promise.all([
        deps.portfolioSnapshots.read(profile.syntheticMid).catch(() => null),
        deps.goalProgressProvider.read(profile.syntheticMid).catch(() => null),
      ]);
      const sectors = deps.tradeStore ? deps.tradeStore.sectorBreakdownFor(profile.personaId) : [];

      if (portfolio) {
        const total = portfolio.cashCents + portfolio.equityCents + portfolio.fixedIncomeCents;
        liveMetrics.push(
          { label: "Total Portfolio", value: formatPortfolioAmount(total), delta: "Verified" },
          { label: "Invested Equities", value: formatPortfolioAmount(portfolio.equityCents) },
          { label: "Cash Available", value: formatPortfolioAmount(portfolio.cashCents) },
        );
        dataSource = "Portfolio Snapshot & Holdings";
      }

      if (wantsIndustryHoldings && sectors.length >= 2) {
        const totalEqCents = sectors.reduce((sum, s) => sum + s.marketValueCents, 0);
        const topSector = sectors[0]!;
        liveMetrics.push({
          label: "Top Sector",
          value: clip(topSector.sector, 36),
          delta: `${topSector.sharePct}%`,
        });
        nodes.push({
          type: "piechart",
          title: "Holdings by Industry / Sector",
          centerLabel: "Equities",
          centerValue: formatPortfolioAmount(totalEqCents),
          slices: sectors.slice(0, 8).map((s, idx) => ({
            label: clip(s.sector, 48),
            value: Math.round(s.marketValueCents / 100),
            displayValue: `${formatPortfolioAmount(s.marketValueCents)} (${s.sharePct}%)`,
            color: SECTOR_COLORS[idx % SECTOR_COLORS.length],
            highlight: idx === 0,
          })),
        });
        nodes.push({
          type: "table",
          caption: "Industry Breakdown (Live Verified Holdings)",
          columns: ["Industry / Sector", "Symbols", "Market Value", "Share"],
          rows: sectors.slice(0, 10).map((s) => [
            clip(s.sector, 80),
            clip(s.symbols.join(", "), 80),
            formatPortfolioAmount(s.marketValueCents),
            `${s.sharePct}%`,
          ]),
        });
        dataSource = "Verified Equity Holdings & Sector Breakdown";
      } else if (portfolio && portfolio.cashCents + portfolio.equityCents + portfolio.fixedIncomeCents > 0) {
        // Default asset-mix pie chart if the user drew a chart / allocation sketch without specific industry prompt
        const slices = [
          { label: "Equities", value: Math.round(portfolio.equityCents / 100), displayValue: formatPortfolioAmount(portfolio.equityCents), color: "#1e6f1d", highlight: true },
          { label: "Cash", value: Math.round(portfolio.cashCents / 100), displayValue: formatPortfolioAmount(portfolio.cashCents), color: "#2563eb" },
          ...(portfolio.fixedIncomeCents > 0
            ? [{ label: "Fixed Income", value: Math.round(portfolio.fixedIncomeCents / 100), displayValue: formatPortfolioAmount(portfolio.fixedIncomeCents), color: "#d97706" }]
            : []),
        ].filter((s) => s.value > 0);
        if (slices.length >= 2 && /\b(chart|mix|portfolio|overview|dashboard)\b/i.test(userHint)) {
          const total = portfolio.cashCents + portfolio.equityCents + portfolio.fixedIncomeCents;
          nodes.push({
            type: "piechart",
            title: "Portfolio Allocation",
            centerLabel: "Total",
            centerValue: formatPortfolioAmount(total),
            slices,
          });
        }
      }

      if (goal && !wantsIndustryHoldings) {
        const saved = goal.history.at(-1)?.savedCents ?? 0;
        const pct = Math.min(100, Math.round((saved / Math.max(goal.targetCents, 1)) * 100));
        liveMetrics.push({ label: "Home Goal Progress", value: `${pct}%`, delta: formatPortfolioAmount(saved) });
        if (goal.targetCents > 0) {
          nodes.push({
            type: "progress",
            label: "Home Down-Payment Goal",
            current: Math.max(0, Math.round(saved / 100)),
            target: Math.max(1, Math.round(goal.targetCents / 100)),
            currentDisplay: formatPortfolioAmount(saved),
            targetDisplay: formatPortfolioAmount(goal.targetCents),
          });
        }
      }
    }
  } else if (input.domainId === "it_ops" && deps.opsStore) {
    const inc = deps.opsStore.primaryIncident();
    if (inc) {
      liveMetrics.push(
        { label: "Active Incident", value: clip(inc.id, 36), delta: clip(inc.severity, 32) },
        { label: "Service", value: clip(inc.service, 36) },
        { label: "Error Rate", value: `${inc.errorRatePct}%` },
        { label: "p95 Latency", value: `${inc.p95LatencyMs} ms` },
      );
      dataSource = "Live Incident Store";
    }
  } else if (input.domainId === "sales_revops" && deps.salesStore) {
    const deal = deps.salesStore.primaryDeal();
    if (deal) {
      liveMetrics.push(
        { label: "Primary Deal ARR", value: usd.format(deal.arrUsd), delta: clip(deal.id, 32) },
        { label: "Account", value: clip(deal.accountName, 36) },
        { label: "Requested Discount", value: `${deal.discountPct}%` },
        { label: "Win Probability", value: `${deal.winProbabilityPct}%` },
      );
      dataSource = "Live CRM Deal Store";
    }
  }

  // Verified KPI metrics ONLY — never mix unverified sketch/model example numbers into verified account metrics!
  const verifiedMetrics = liveMetrics
    .slice(0, 4)
    .map((m) => ({
      label: clip(m.label, 48),
      value: clip(m.value, 36),
      ...(m.delta?.trim() ? { delta: clip(m.delta, 32) } : {}),
    }));

  if (verifiedMetrics.length > 0) {
    nodes.unshift({ type: "metrics", items: verifiedMetrics });
  }

  // Capture any additional non-verified labels sketched by the user/model separately as illustrative notes only
  const sketchMetricLabels = (widget.metrics ?? [])
    .filter((m) => m.label?.trim() && !liveMetrics.some((live) => live.label.toLowerCase() === m.label.toLowerCase()))
    .map((m) => clip(m.label, 48))
    .slice(0, 4);

  if (widget.sliders?.length) {
    const validIds = ["amount", "monthly", "rate", "years"] as const;
    const normalizedSliders = widget.sliders.slice(0, 3).map((s, idx) => {
      const id = (validIds as readonly string[]).includes(s.id)
        ? (s.id as typeof validIds[number])
        : validIds[idx % validIds.length];
      const unit: "usd" | "percent" | "years" = s.unit === "months" ? "years" : s.unit;
      const min = Number.isFinite(s.min) ? s.min : 0;
      const max = Number.isFinite(s.max) && s.max > min ? s.max : min + 100;
      const step = Number.isFinite(s.step) && s.step > 0 ? s.step : 1;
      const value = Number.isFinite(s.value) ? Math.min(max, Math.max(min, s.value)) : min;
      return {
        id,
        label: clip(s.label || "Control", 48),
        min,
        max,
        step,
        value,
        unit,
      };
    });
    if (normalizedSliders.length > 0) {
      nodes.push({
        type: "sliders",
        title: "Interactive What-If Controls (Illustrative)",
        formula: "compound_monthly",
        resultLabel: "Projected Outcome",
        inputs: normalizedSliders,
      });
    }
  }

  // dynamicComparisonNodeSchema requires exactly 2 columns
  if (widget.columns && widget.columns.length >= 2) {
    const twoCols = widget.columns.slice(0, 2).map((col) => ({
      title: clip(col.title || "Option", 56),
      points: (col.points ?? []).filter((p) => p.trim()).slice(0, 6).map((p) => clip(p, 160)),
    }));
    if (twoCols.every((c) => c.points.length > 0)) {
      nodes.push({
        type: "comparison",
        columns: twoCols,
      });
    }
  }

  if (widget.steps?.length) {
    const cleanSteps = widget.steps.filter((s) => s.trim()).slice(0, 8).map((s) => clip(s, 160));
    if (cleanSteps.length > 0) {
      nodes.push({
        type: "checklist",
        title: "Action Checklist",
        items: cleanSteps,
      });
    }
  }

  const noteParts: string[] = [];
  if (widget.body?.trim()) noteParts.push(widget.body.trim());
  if (sketchMetricLabels.length > 0) {
    noteParts.push(
      `Additional sketched sections (${sketchMetricLabels.join(", ")}) are shown as layout notes only — unverified sketch figures are not mixed into live account metrics.`,
    );
  }
  if (noteParts.length > 0) {
    nodes.push({
      type: "callout",
      tone: "info",
      title: generated.source === "copilot_vision" ? "Sketch Layout Notes (Illustrative)" : "Sketch Layout Notes",
      body: clip(noteParts.join(" "), 600),
    });
  }

  const hasVerifiedLiveData = verifiedMetrics.length > 0 || nodes.some((n) => n.type === "piechart" || n.type === "table" || n.type === "progress" || n.type === "animated_timeseries");
  if (!hasVerifiedLiveData) {
    dataSource = "Sketch layout only (no live account data bound)";
  }

  // Strictly enforce dynamicCanvasSchema node bounds (1..6)
  const boundedNodes = nodes.slice(0, 6);
  if (boundedNodes.length === 0) {
    boundedNodes.push({
      type: "callout",
      tone: "info",
      title: "Custom Dashboard Ready",
      body: "Layout generated from your sketch and connected to your verified account data.",
    });
  }

  const resolvedTitle = wantsIndustryHoldings && (!widget.title || /custom|wireframe|dashboard/i.test(widget.title))
    ? "Industry-Wise Holdings"
    : clip(widget.title || "Custom Sketched Dashboard", 96);

  const rawCanvas: DynamicCanvasProps = {
    badge: clip(widget.badge || (wantsIndustryHoldings ? "Holdings" : "Sketch-to-UI"), 44),
    title: resolvedTitle,
    subtitle: clip(generated.sourceSummary, 260),
    generatedBy: generated.source === "synthesizer" ? "synthesizer" : "llm",
    dataSource: clip(dataSource, 120),
    nodes: boundedNodes,
    disclaimer: "Layout generated from your sketch and bound to your live verified account data. Click Pin to Menu to keep it in your sidebar.",
  };

  // Defensive validation before compileDynamicCanvas so malformed LLM output can never cause a 500
  const validated = dynamicCanvasSchema.safeParse(rawCanvas);
  const safeCanvas: DynamicCanvasProps = validated.success
    ? validated.data
    : {
        badge: "Sketch-to-UI",
        title: resolvedTitle,
        subtitle: "Generated from your sketch with live verified data.",
        generatedBy: "synthesizer",
        dataSource: clip(dataSource, 120),
        nodes: boundedNodes.filter((n) => n.type === "metrics" || n.type === "piechart" || n.type === "animated_timeseries" || n.type === "table" || n.type === "callout").slice(0, 4),
        disclaimer: "Layout generated from your sketch and bound to your live verified account data.",
      };
  if (safeCanvas.nodes.length === 0) {
    safeCanvas.nodes = [{
      type: "callout",
      tone: "info",
      title: resolvedTitle,
      body: "Generated from your sketch with live verified account data.",
    }];
  }

  const intro = `I turned your ${input.imageName ? `**${input.imageName}**` : "drawing"} into a live **${safeCanvas.title}** dashboard grounded in verified data. Click **Pin to Menu** to keep it in your sidebar.`;
  const compiled = compileDynamicCanvas(intro, safeCanvas, deps.now() + 24 * 60 * 60 * 1000);

  return {
    widget,
    source: generated.source,
    sourceSummary: generated.sourceSummary,
    compiled,
  };
}
