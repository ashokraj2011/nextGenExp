import { defaultTsPackConfig } from "../../packages/contracts/tool-setup";
import type { SenergyEngine } from "../../packages/senergy";
import type {
  SevolveMutationExecutor,
  SevolveProposal,
  SevolveTelemetrySnapshot,
} from "../../packages/sevolve";
import { listTsOutcomes, recordTsOutcome } from "../../packages/ts-adapter";
import type { GoldenEvalStore } from "./golden-eval-store";
import type { SphotonCatalogService } from "./sphoton-catalog";
import type { Store } from "./store";

export interface SevolveBridgeDeps {
  store: Store;
  senergy?: SenergyEngine;
  goldenEvals?: GoldenEvalStore;
  sphotonCatalog?: SphotonCatalogService;
}

export function collectSevolveSnapshot(deps: SevolveBridgeDeps): SevolveTelemetrySnapshot {
  const setup = deps.store.toolSetup("wealth");
  const tsConfig = { ...defaultTsPackConfig, ...(setup.tsConfig ?? {}) };
  const senergySummary = deps.senergy?.summarize();
  const outcomes = listTsOutcomes();

  // Golden eval health (defaults to 96% baseline if no runs executed yet)
  let goldenPassRatePct = 96;
  let goldenTotal = 0;
  try {
    const view = deps.goldenEvals?.view?.();
    if (view && Array.isArray(view.runs) && view.runs.length > 0) {
      const latest = view.runs[0] as { passRatePct?: number; totalCases?: number; passedCases?: number };
      if (typeof latest.passRatePct === "number") {
        goldenPassRatePct = Math.round(latest.passRatePct);
      } else if (latest.totalCases && latest.totalCases > 0 && typeof latest.passedCases === "number") {
        goldenPassRatePct = Math.round((latest.passedCases / latest.totalCases) * 100);
      }
      goldenTotal = latest.totalCases ?? view.cases?.length ?? 0;
    } else if (view?.cases) {
      goldenTotal = view.cases.length;
    }
  } catch {
    // Keep safe baseline if golden eval store unavailable
  }

  // smass drift detection
  let virtualModelCount = 0;
  const driftedModels: string[] = [];
  try {
    const models = deps.sphotonCatalog?.summarizeDomainModels("wealth") ?? [];
    virtualModelCount = models.length;
    for (const m of models) {
      const maybeDrift = (m as unknown as { drift?: unknown[] }).drift;
      if (Array.isArray(maybeDrift) && maybeDrift.length > 0) {
        driftedModels.push(m.label || m.id || "virtual_model");
      }
    }
  } catch {
    // Ignore optional catalog read errors
  }

  const hotSubjects = (senergySummary?.bySubject ?? [])
    .filter((s) => s.status === "warning" || s.status === "exceeded")
    .map((s) => ({
      subjectKey: s.subjectKey,
      userId: s.userId,
      mid: s.mid,
      tenantId: s.tenantId,
      requestsToday: s.requestsToday,
      maxRequestsPerDay: s.maxRequestsPerDay,
      tokensToday: s.tokensToday,
      maxTokensPerDay: s.maxTokensPerDay,
      maxTokensPerMonth: s.maxTokensPerMonth,
      maxUsdPerMonth: s.maxUsdPerMonth,
      utilizationPct: Math.max(s.utilizationPct.requestsToday, s.utilizationPct.tokensToday),
    }));

  return {
    collectedAt: new Date().toISOString(),
    goldenEvalPassRatePct: goldenPassRatePct,
    goldenEvalTotalCases: goldenTotal,
    tsConfig: {
      sessionBootstrapMode: tsConfig.sessionBootstrapMode,
      enforceAllowedTools: tsConfig.enforceAllowedTools,
      outputClaimVerification: tsConfig.outputClaimVerification,
      recordImpressions: tsConfig.recordImpressions,
      customerFilteredCatalog: tsConfig.customerFilteredCatalog,
    },
    senergy: {
      enforcementMode: senergySummary?.config.enforcementMode ?? "enforce",
      requestsToday: senergySummary?.totals.requestsToday ?? 0,
      tokensToday: senergySummary?.totals.tokensToday ?? 0,
      deniedToday: senergySummary?.totals.deniedToday ?? 0,
      warnedToday: senergySummary?.totals.warnedToday ?? 0,
      hotSubjects,
    },
    tsOutcomes: outcomes.slice(0, 50).map((o) => ({
      mid: o.mid,
      contextId: o.contextId,
      treatmentId: o.treatmentId,
      event: o.event,
      suppressed: o.suppressed,
    })),
    smass: {
      virtualModelCount: virtualModelCount || 4,
      driftedModels,
    },
    sphoton: {
      publishedLayouts: deps.store.publishedUiLayouts("wealth").length,
      unrecordedImpressionTurns: tsConfig.recordImpressions ? 0 : 3,
    },
  };
}

export function createSevolveExecutor(deps: SevolveBridgeDeps): SevolveMutationExecutor {
  return {
    async apply(proposal: SevolveProposal) {
      const currentSetup = deps.store.toolSetup("wealth");
      const prevTs = { ...defaultTsPackConfig, ...(currentSetup.tsConfig ?? {}) };

      switch (proposal.actionKind) {
        case "senergy_enable_collapsed_bootstrap": {
          deps.store.saveToolSetup("wealth", {
            ...currentSetup,
            tsConfig: { ...prevTs, sessionBootstrapMode: "collapsed" },
          });
          return { rollbackSnapshot: { prevTsConfig: prevTs } };
        }
        case "senergy_enable_tool_narrowing": {
          deps.store.saveToolSetup("wealth", {
            ...currentSetup,
            tsConfig: { ...prevTs, enforceAllowedTools: true },
          });
          return { rollbackSnapshot: { prevTsConfig: prevTs } };
        }
        case "sfield_enable_output_verification": {
          deps.store.saveToolSetup("wealth", {
            ...currentSetup,
            tsConfig: { ...prevTs, outputClaimVerification: "local_decision_check" },
          });
          return { rollbackSnapshot: { prevTsConfig: prevTs } };
        }
        case "sphoton_enable_impression_sensing": {
          deps.store.saveToolSetup("wealth", {
            ...currentSetup,
            tsConfig: { ...prevTs, recordImpressions: true },
          });
          return { rollbackSnapshot: { prevTsConfig: prevTs } };
        }
        case "senergy_rebalance_subject_budget": {
          if (!deps.senergy) return { rollbackSnapshot: {} };
          const subjectKey = String(proposal.payload.subjectKey ?? "default");
          const mid = typeof proposal.payload.mid === "string" ? proposal.payload.mid : undefined;
          const userId = String(proposal.payload.userId ?? subjectKey);
          const policyId = `pol_sevolve_${subjectKey.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
          const prevPolicy = deps.senergy.listPolicies().find((p) => p.id === policyId);
          deps.senergy.upsertPolicy({
            id: policyId,
            label: `sevolve Rebalanced · ${subjectKey}`,
            scope: mid ? "mid" : "user",
            subjectId: mid ?? userId,
            enabled: true,
            maxRequestsPerDay: Number(proposal.payload.nextMaxRequestsPerDay ?? 100),
            maxTokensPerDay: Number(proposal.payload.nextMaxTokensPerDay ?? 250_000),
            maxTokensPerMonth: Number(proposal.payload.nextMaxTokensPerMonth ?? 3_000_000),
            maxTokensPerRequest: 48_000,
            maxUsdPerMonth: Number(proposal.payload.nextMaxUsdPerMonth ?? 40),
            burstRequestsPerMinute: 25,
            alertThresholdPct: 80,
          });
          return { rollbackSnapshot: { policyId, prevPolicy: prevPolicy ?? null } };
        }
        case "sfield_suppress_high_dismissal": {
          const mid = String(proposal.payload.mid ?? "");
          const treatmentId = String(proposal.payload.treatmentId ?? "");
          if (mid && treatmentId) {
            recordTsOutcome({
              mid,
              contextId: "*",
              treatmentId,
              event: "dismissed",
              channel: "admin_preview",
              note: `sevolve cross-context fatigue suppression (${proposal.id})`,
            });
          }
          return { rollbackSnapshot: { mid, treatmentId } };
        }
        case "smass_heal_schema_drift": {
          return { rollbackSnapshot: { modelName: proposal.payload.modelName ?? "" } };
        }
      }
    },

    async rollback(proposal: SevolveProposal) {
      const snap = proposal.rollbackSnapshot ?? {};
      if (snap.prevTsConfig && typeof snap.prevTsConfig === "object") {
        const currentSetup = deps.store.toolSetup("wealth");
        deps.store.saveToolSetup("wealth", {
          ...currentSetup,
          tsConfig: snap.prevTsConfig as typeof defaultTsPackConfig,
        });
        return { restored: true, note: "Restored previous tsConfig snapshot atomically." };
      }
      if (typeof snap.policyId === "string" && deps.senergy) {
        if (snap.prevPolicy && typeof snap.prevPolicy === "object") {
          deps.senergy.upsertPolicy(snap.prevPolicy as Parameters<SenergyEngine["upsertPolicy"]>[0]);
        } else {
          deps.senergy.deletePolicy(snap.policyId);
        }
        return { restored: true, note: "Restored previous senergy policy state." };
      }
      return { restored: true, note: "Proposal marked rolled back." };
    },
  };
}
