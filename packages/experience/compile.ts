import { randomUUID } from "node:crypto";
import type { AgentAction, CapabilityManifest } from "../contracts/agentic";
import host from "../../fixtures/host.json";
import type { BalanceProof, IntroKey } from "../contracts/domain";
import { customerWorkflow } from "../contracts/customer-workflows";
import { type ActionRecommendation, type FundingOptions, type FundingPreview, type WorkflowRecommendation } from "../contracts/funding-workflow";
import type { GoalProgress } from "../contracts/goal-progress";
import { formatPortfolioAmount, type PortfolioSnapshot } from "../contracts/portfolio";
import type { RuleGlossary } from "../contracts/rule-glossary";
import {
  MAX_SURFACE_BYTES, PZN_CATALOG_ID, blueprintSlot, dynamicCanvas, fundingOptions, fundingPreview, portfolioSnapshot, ruleCreation, validatePznPatch, validatePznSurface,
  type A2uiPatchMessage, type BlueprintSlotProps, type DisplayBlock, type DisplayExperience, type DynamicCanvasProps, type RuleCreationProps,
} from "../contracts/surface";
import type { CreateSurfaceMessage } from "@a2ui/web_core/v1_0";
import type { VerifiedExperience } from "./verify";

import type { InteractiveClickInvocation } from "../contracts/interactive-experience";

export const makeId = (prefix: string) => prefix + "_" + randomUUID().replaceAll("-", "");
export type IssuedAction = DisplayExperience["actions"][number] & {
  userMessage: string; followUpId: string; workflow?: WorkflowRecommendation; agentAction?: AgentAction;
  standaloneAction?: ActionRecommendation; offerSourceId?: string;
  interactive?: InteractiveClickInvocation; goalScenario?: true; inline?: boolean;
};
export type CompiledExperience = { display: DisplayExperience; issued: IssuedAction[] };
type ExperienceInput = {
  status: DisplayExperience["status"];
  outcome: DisplayExperience["outcome"];
  introKey: IntroKey;
  question: string | null;
  partial: boolean;
  expiresAt: number;
  approved?: VerifiedExperience;
  proof?: BalanceProof | null;
  portfolio?: PortfolioSnapshot;
  goalProgress?: GoalProgress;
  workflows?: WorkflowRecommendation[];
  standaloneActions?: { recommendation: ActionRecommendation; manifest: CapabilityManifest }[];
};

export function compileExperience(input: ExperienceInput, identity?: Pick<DisplayExperience, "experienceId" | "messageId">): CompiledExperience {
  const actionOnly = Boolean(input.standaloneActions?.length) && !input.approved?.blocks.length;
  const ready = Boolean(input.portfolio) || actionOnly;
  const intro = input.portfolio ? host.introCopy.summary : actionOnly ? host.introCopy.next_step
    : input.approved?.proposal.replyText?.trim() || host.introCopy[input.introKey];
  const blocks: DisplayBlock[] = (input.approved?.blocks ?? []).map(({ proposal, content }) => {
    const primary = content[0];
    const shared = {
      variant: proposal.variant,
      title: primary.title,
      sources: content.map((entry) => ({ title: entry.title, label: entry.sourceLabel, version: entry.version, ref: entry.sourceRef })),
      disclosures: [...new Set(content.flatMap((entry) => entry.requiredDisclosures.map((item) => item.text)))],
    };
    switch (proposal.component) {
      case "PznComparison":
        return { component: proposal.component, props: {
          ...shared, title: "Compare balance definitions",
          columns: content.map((entry) => ({ title: entry.title, fields: entry.comparisonFields })),
        } };
      case "PznStepList":
        return { component: proposal.component, props: { ...shared, body: primary.body, steps: primary.steps } };
      case "PznMetricSummary": {
        if (!input.proof || !primary.metricSpec) throw new Error("Verified balance proof is required");
        const proof = input.proof;
        return { component: proposal.component, props: {
          ...shared, observedAt: proof.observedAt,
          values: primary.metricSpec.metricKeys.map((key) => {
            const value = proof.values.find((item) => item.metricKey === key);
            if (!value) throw new Error("Verified balance value is missing");
            return value;
          }),
        } };
      }
      case "PznGoalProgress": {
        if (!input.goalProgress) throw new Error("Verified goal progress is required");
        return { component: proposal.component, props: { ...shared, goal: input.goalProgress } };
      }
      case "PznContentCard": {
        if (primary.portfolioData === "cash") {
          if (!input.portfolio) throw new Error("Verified portfolio snapshot is required");
          const body = `You have ${formatPortfolioAmount(input.portfolio.cashCents)} in cash. ${primary.body}`;
          return { component: proposal.component, props: { ...shared, description: primary.description, body, recommendation: true } };
        }
        return { component: proposal.component, props: {
          ...shared, description: primary.description, body: primary.body, ...(primary.recommendation && { recommendation: true }),
        } };
      }
    }
  });
  const workflows = (input.workflows ?? []).flatMap((workflow) => {
    const registered = customerWorkflow(workflow);
    return registered ? [{ followUpId: workflow.id, label: registered.label, userMessage: registered.label, workflow }] : [];
  });
  const issued: IssuedAction[] = [...workflows, ...(input.approved?.followUps ?? [])].slice(0, 3).map((action, index) => ({
    ...action, actionId: makeId("action"), componentId: "follow_up_" + (index + 1),
  }));
  if (input.portfolio) blocks.unshift({ component: portfolioSnapshot.name, props: input.portfolio });
  for (const { recommendation, manifest } of input.standaloneActions ?? []) {
    const actionId = makeId("action");
    issued.push({ actionId, componentId: "block_" + (blocks.length + 1), label: manifest.title,
      userMessage: manifest.title, followUpId: recommendation.id, standaloneAction: recommendation });
    blocks.push({ component: "PznCapabilityForm", props: { title: manifest.title, submitLabel: manifest.title,
      actionId, fields: manifest.inputs.map((field) => ({ field })) } });
  }
  return buildSurface({
    status: ready ? "ready" : input.status, outcome: ready ? "ready" : input.outcome,
    intro, question: ready ? null : input.question, partial: input.partial, expiresAt: input.expiresAt,
  }, blocks, issued, identity);
}

export function compileFundingPreview(preview: FundingPreview, expiresAt: number): CompiledExperience {
  return buildSurface({
    status: "ready", outcome: "ready", intro: "Your funding preview is ready.",
    question: null, partial: false, expiresAt,
  }, [{ component: fundingPreview.name, props: preview }], []);
}

export function compileFundingOptions(options: FundingOptions, expiresAt: number, question: string | null = null): CompiledExperience {
  const status = question ? "clarify" : "ready";
  return buildSurface({
    status, outcome: status, intro: "Here are your funding options.", question, partial: false, expiresAt,
  }, [{ component: fundingOptions.name, props: options }], []);
}

export function compileRuleCreation(props: RuleCreationProps & { glossary: RuleGlossary }, expiresAt: number): CompiledExperience {
  return buildSurface({
    status: "ready", outcome: "create_rule", intro: "Choose content and set a rule for when to show it.",
    question: null, partial: false, expiresAt,
  }, [{ component: ruleCreation.name, props }], []);
}

export function compileChatReply(
  text: string,
  outcome: "reply" | "no_match" | "eligible_empty",
  expiresAt: number,
  identity?: Pick<DisplayExperience, "experienceId" | "messageId">,
): CompiledExperience {
  return buildSurface({
    status: outcome === "reply" ? "ready" : "no_match",
    outcome, intro: text, question: null, partial: false, expiresAt,
  }, [], [], identity);
}

export function compileDynamicCanvas(
  intro: string,
  canvas: DynamicCanvasProps,
  expiresAt: number,
  identity?: Pick<DisplayExperience, "experienceId" | "messageId">,
  pendingSlots?: BlueprintSlotProps[],
): CompiledExperience {
  const blocks: DisplayBlock[] = [
    { component: dynamicCanvas.name, props: canvas },
    ...(pendingSlots ?? []).map((slot): DisplayBlock => ({ component: blueprintSlot.name, props: slot })),
  ];
  return buildSurface({
    status: "ready",
    outcome: "ready",
    intro,
    question: null,
    partial: false,
    expiresAt,
  }, blocks, [], identity);
}

export function compileBlueprintSurface(
  intro: string,
  slots: BlueprintSlotProps[],
  expiresAt: number,
  identity?: Pick<DisplayExperience, "experienceId" | "messageId">,
  existingBlocks: DisplayBlock[] = [],
): CompiledExperience {
  const blocks: DisplayBlock[] = [
    ...existingBlocks,
    ...slots.map((slot): DisplayBlock => ({ component: blueprintSlot.name, props: slot })),
  ];
  return buildSurface({
    status: "ready",
    outcome: "ready",
    intro,
    question: null,
    partial: false,
    expiresAt,
  }, blocks, [], identity);
}

/**
 * Computes authentic A2UI v1.0 incremental patches (`updateComponents` + `updateDataModel`)
 * transforming `previous` into `next` on the SAME `surfaceId`. Supports in-place slot
 * morphing (e.g. `PznBlueprintSlot` -> real verified widget) and appending new children.
 */
export function diffSurfaceToA2uiPatches(
  previous: CreateSurfaceMessage,
  next: CreateSurfaceMessage,
): A2uiPatchMessage[] {
  const surfaceId = next.createSurface.surfaceId;
  if (previous.createSurface.surfaceId !== surfaceId) return [];
  const patches: A2uiPatchMessage[] = [];
  const prevNodes = new Map((previous.createSurface.components ?? []).map((node) => [node.id as string, node]));
  const changed = (next.createSurface.components ?? []).filter((node) => {
    const old = prevNodes.get(node.id as string);
    return !old || JSON.stringify(old) !== JSON.stringify(node);
  });
  if (changed.length > 0) {
    patches.push(validatePznPatch({
      version: "1.0",
      updateComponents: {
        surfaceId,
        components: changed,
      },
    }, surfaceId));
  }
  const prevIntro = previous.createSurface.dataModel?.intro;
  const nextIntro = next.createSurface.dataModel?.intro;
  if (prevIntro !== nextIntro && typeof nextIntro === "string") {
    patches.push(validatePznPatch({
      version: "1.0",
      updateDataModel: {
        surfaceId,
        path: "/intro",
        value: nextIntro,
      },
    }, surfaceId));
  }
  return patches;
}

export function buildSurface(
  displayFields: Pick<DisplayExperience, "status" | "outcome" | "intro" | "question" | "partial" | "expiresAt" | "layout" | "theme">,
  blocks: DisplayBlock[],
  issued: IssuedAction[],
  identity?: Pick<DisplayExperience, "experienceId" | "messageId">,
): CompiledExperience {
  const { experienceId, messageId } = identity ?? { experienceId: makeId("exp"), messageId: makeId("msg") };
  const { intro, question, partial } = displayFields;
  const actions = issued.filter((item) => !item.agentAction && !item.standaloneAction && !item.inline).map(({ actionId, componentId, label }) => ({ actionId, componentId, label }));
  const nodes = [
    ...blocks.map((block, index) => ({ id: "block_" + (index + 1), component: block.component, ...block.props })),
    ...actions.map(({ actionId, componentId, label }) => ({ id: componentId, component: "PznFollowUp", actionId, label })),
  ];
  const message = validatePznSurface({
    version: "1.0",
    createSurface: {
      surfaceId: experienceId, catalogId: PZN_CATALOG_ID, dataModel: { intro },
      components: [{
        id: "root", component: "PznExperience", intro: { "@path": "/intro" },
        children: nodes.map((node) => node.id), actionCount: actions.length, question, partial,
        ...(displayFields.layout && { layout: displayFields.layout }),
        ...(displayFields.theme && { theme: displayFields.theme }),
      }, ...nodes],
    },
  }, experienceId);
  const display: DisplayExperience = {
    ...displayFields, experienceId, messageId, blocks, actions,
    a2uiVersion: "1.0", messages: [message],
  };
  if (Buffer.byteLength(JSON.stringify(display)) > MAX_SURFACE_BYTES) throw new Error("Display payload exceeds limit");
  return { display, issued };
}
