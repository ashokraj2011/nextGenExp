import assert from "node:assert/strict";
import test from "node:test";
import { Catalog, MessageProcessor } from "@a2ui/web_core/v1_0";
import {
  PZN_CATALOG_ID,
  catalogApis,
  validatePznPatch,
  type A2uiStreamPatchPayload,
  type A2uiStreamSurfacePayload,
} from "../packages/contracts/surface";
import {
  compileBlueprintSurface,
  compileDynamicCanvas,
  diffSurfaceToA2uiPatches,
  makeId,
} from "../packages/experience/compile";
import { testClient } from "./client";
import { startTestPreview } from "./preview";

type SseEvent = { id: string; event: string; data: { sequence: number; type: string; payload: unknown } };

function parseSse(text: string): SseEvent[] {
  const out: SseEvent[] = [];
  for (const chunk of text.split(/\n\n+/)) {
    const id = chunk.match(/^id:\s*(.+)$/m)?.[1]?.trim() ?? "";
    const event = chunk.match(/^event:\s*(.+)$/m)?.[1]?.trim() ?? "";
    const rawData = chunk.match(/^data:\s*(.+)$/m)?.[1]?.trim();
    if (!event || !rawData) continue;
    try {
      out.push({ id, event, data: JSON.parse(rawData) });
    } catch {
      // ignore heartbeat / non-JSON chunks
    }
  }
  return out;
}

test("A2UI v1.0 MessageProcessor morphs PznBlueprintSlot into real verified widget via updateComponents without surface teardown", () => {
  const identity = { experienceId: makeId("exp"), messageId: makeId("msg") };
  const expiresAt = Date.now() + 60_000;

  // Step 1: initial surface with 1 fast verified block + 1 animated Blueprint slot for a slower tool
  const step1 = compileBlueprintSurface(
    "Loaded portfolio snapshot — waiting on recommendations…",
    [{
      slotId: "slot_recs",
      label: "Evaluating personalized recommendations",
      toolRef: "recommendation.evaluate.read@1.0.0",
      kind: "recommendations",
    }],
    expiresAt,
    identity,
    [{
      component: "PznFactSummary",
      props: {
        title: "Verified Portfolio",
        body: "Live snapshot read succeeded.",
        facts: [{ label: "Total", value: "$50,000" }],
      },
    }],
  );

  // Step 2: slower tool completes -> slot morphs in-place into real widget + intro updates
  const step2 = compileBlueprintSurface(
    "Portfolio and personalized recommendations are ready.",
    [],
    expiresAt,
    identity,
    [
      {
        component: "PznFactSummary",
        props: {
          title: "Verified Portfolio",
          body: "Live snapshot read succeeded.",
          facts: [{ label: "Total", value: "$50,000" }],
        },
      },
      {
        component: "PznFactSummary",
        props: {
          title: "Priority Recommendation",
          body: "Add a beneficiary to your retirement account.",
          facts: [{ label: "Action", value: "Add Beneficiary" }],
        },
      },
    ],
  );

  const patches = diffSurfaceToA2uiPatches(step1.display.messages[0], step2.display.messages[0]);
  assert.equal(patches.length, 2, "expected updateComponents + updateDataModel patches");
  assert.ok("updateComponents" in patches[0]!);
  assert.ok("updateDataModel" in patches[1]!);

  // Validate every patch strictly against PZN_CATALOG_ID
  for (const patch of patches) {
    validatePznPatch(patch, identity.experienceId);
  }

  // Feed createSurface followed by incremental patches into real @a2ui/web_core MessageProcessor
  const catalog = new Catalog(PZN_CATALOG_ID, "1.0", catalogApis);
  const processor = new MessageProcessor([catalog]);
  try {
    processor.processMessages([step1.display.messages[0]]);
    const surface = processor.getSurface(identity.experienceId);
    assert.ok(surface, "surface must exist after createSurface");
    const block1Before = surface.componentsModel.get("block_1");
    assert.equal(block1Before?.type, "PznFactSummary");
    assert.equal(surface.componentsModel.get("block_2")?.type, "PznBlueprintSlot");

    // Apply streamed patches WITHOUT calling deleteSurface
    processor.processMessages(patches);
    const surfaceAfter = processor.getSurface(identity.experienceId);
    assert.equal(surfaceAfter, surface, "same SurfaceModel instance preserved without teardown");
    assert.equal(surfaceAfter?.componentsModel.get("block_1"), block1Before, "fast sibling widget preserved intact");
    assert.equal(surfaceAfter?.componentsModel.get("block_2")?.type, "PznFactSummary", "Blueprint slot morphed in-place to real widget");
    assert.equal(surfaceAfter?.dataModel.get("/intro"), "Portfolio and personalized recommendations are ready.");
  } finally {
    processor.dispose();
  }
});

test("SSE /api/turns/:id/events streams progressive a2ui.surface and a2ui.patch updateComponents across both verified and Dynamic UI multi-tool pipelines", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // 1. Verified Portfolio + Recommendations flow
  const conv1 = await client.conversation("normal", "demo-learner");
  const { turn: portfolioTurn } = await client.ask(conv1.id, "Show my portfolio summary.");
  assert.equal(portfolioTurn.status, "completed");

  const sse1 = parseSse(await (await client.response(`/api/turns/${portfolioTurn.id}/events`)).text());
  const surfaceEvt1 = sse1.find((e) => e.event === "a2ui.surface");
  const patchEvts1 = sse1.filter((e) => e.event === "a2ui.patch");
  assert.ok(surfaceEvt1, "expected initial a2ui.surface SSE event for portfolio turn");
  assert.ok(patchEvts1.length >= 1, "expected at least one a2ui.patch SSE event closing the Blueprint slot");

  const surfacePayload1 = surfaceEvt1.data.payload as A2uiStreamSurfacePayload;
  assert.equal(surfacePayload1.surfaceId, portfolioTurn.experience!.experienceId);
  assert.equal(surfacePayload1.pendingSlots, 1);
  assert.equal(surfacePayload1.sourceTool, "portfolio.snapshot.read@1.0.0");
  assert.equal(surfacePayload1.experience.blocks[0]?.component, "PznPortfolioSnapshot");
  assert.equal(surfacePayload1.experience.blocks[1]?.component, "PznBlueprintSlot");

  const finalPatch1 = patchEvts1.at(-1)!.data.payload as A2uiStreamPatchPayload;
  assert.equal(finalPatch1.surfaceId, portfolioTurn.experience!.experienceId);
  assert.equal(finalPatch1.pendingSlots, 0);
  assert.ok(finalPatch1.messages.some((m) => "updateComponents" in m), "patch must contain authentic A2UI v1.0 updateComponents");
  for (const msg of finalPatch1.messages) {
    validatePznPatch(msg, finalPatch1.surfaceId);
  }

  // 2. Dynamic UI Harness multi-tool flow (portfolio + goal progress)
  const conv2 = await client.conversation("normal", "demo-learner");
  const { turn: dynTurn } = await client.ask(
    conv2.id,
    "Create a pie chart and bar chart dashboard of my portfolio allocation and savings goal progress.",
  );
  assert.equal(dynTurn.status, "completed");

  const sse2 = parseSse(await (await client.response(`/api/turns/${dynTurn.id}/events`)).text());
  const surfaceEvt2 = sse2.find((e) => e.event === "a2ui.surface");
  const patchEvts2 = sse2.filter((e) => e.event === "a2ui.patch");
  assert.ok(surfaceEvt2, "expected initial a2ui.surface SSE event for multi-tool Dynamic UI turn");
  assert.ok(patchEvts2.length >= 2, `expected multiple progressive tool patches (got ${patchEvts2.length})`);

  const surfacePayload2 = surfaceEvt2.data.payload as A2uiStreamSurfacePayload;
  assert.equal(surfacePayload2.surfaceId, dynTurn.experience!.experienceId, "all progressive patches share final surfaceId");
  assert.ok(surfacePayload2.pendingSlots >= 1, "initial surface reserves Blueprint slots for planned tools");
  assert.ok(surfacePayload2.experience.blocks.some((b) => b.component === "PznBlueprintSlot"));

  // Every streamed patch validates strictly against A2UI v1.0 schema and targets the same surfaceId
  const seenTools = new Set<string>();
  for (const evt of patchEvts2) {
    const p = evt.data.payload as A2uiStreamPatchPayload;
    assert.equal(p.surfaceId, dynTurn.experience!.experienceId);
    if (p.sourceTool) seenTools.add(p.sourceTool);
    assert.ok(p.messages.length >= 1);
    for (const m of p.messages) {
      validatePznPatch(m, p.surfaceId);
    }
  }
  assert.ok(seenTools.has("portfolio.snapshot.read@1.0.0"), `expected portfolio patch tool in ${[...seenTools].join(", ")}`);
  assert.ok(seenTools.has("goal.progress.read@1.0.0"), `expected goal progress patch tool in ${[...seenTools].join(", ")}`);
  const lastDynPatch = patchEvts2.at(-1)!.data.payload as A2uiStreamPatchPayload;
  assert.equal(lastDynPatch.pendingSlots, 0, "final patch clears all Blueprint slots");
  assert.equal(dynTurn.a2uiStream?.surfaceId, dynTurn.experience!.experienceId);
  assert.equal(dynTurn.a2uiStream?.activeSlots, 0);
  assert.ok((dynTurn.a2uiStream?.patchCount ?? 0) >= 3);

  // 3. Saved @Agent multi-tool flow streams initial tool Blueprint slots and closes via a2ui.patch
  const conv3 = await client.conversation("normal", "demo-learner");
  const { turn: agentTurn } = await client.ask(
    conv3.id,
    "@wealth-coach Show my portfolio growth vs target and what do you recommend next?",
  );
  assert.equal(agentTurn.status, "completed");
  const sse3 = parseSse(await (await client.response(`/api/turns/${agentTurn.id}/events`)).text());
  const surfaceEvt3 = sse3.find((e) => e.event === "a2ui.surface");
  const patchEvts3 = sse3.filter((e) => e.event === "a2ui.patch");
  assert.ok(surfaceEvt3, "expected a2ui.surface for @wealth-coach turn");
  assert.ok(patchEvts3.length >= 1, "expected closing a2ui.patch for @wealth-coach turn");
  const lastAgentPatch = patchEvts3.at(-1)!.data.payload as A2uiStreamPatchPayload;
  assert.equal(lastAgentPatch.pendingSlots, 0);
});

test("compileDynamicCanvas preserves pending Blueprint slots alongside live DynamicCanvas nodes", () => {
  const identity = { experienceId: makeId("exp"), messageId: makeId("msg") };
  const compiled = compileDynamicCanvas(
    "Streaming live metrics…",
    {
      title: "Live Telemetry",
      badge: "Live A2UI Stream",
      generatedBy: "synthesizer",
      nodes: [{ type: "metrics", items: [{ label: "p95 Latency", value: "142ms" }] }],
      disclaimer: "Verified telemetry.",
    },
    Date.now() + 60_000,
    identity,
    [{ slotId: "slot_slo", label: "Loading SLO burn rate", toolRef: "ops.slo.read@1.0.0", kind: "chart" }],
  );
  assert.equal(compiled.display.blocks.length, 2);
  assert.equal(compiled.display.blocks[0]?.component, "PznDynamicCanvas");
  assert.equal(compiled.display.blocks[1]?.component, "PznBlueprintSlot");
});
