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

test("live post-turn A2UI updateComponents + updateDataModel push over SSE and @session-summary agent recap", async (t) => {
  const app = await startTestPreview();
  t.after(() => app.close());
  const client = await testClient(app.url);

  // 1. Create a conversation and run a Home Goal turn + a @wealth-coach multi-agent handoff turn
  const conv = await client.conversation("normal", "demo-learner");
  const { turn: goalTurn } = await client.ask(conv.id, "Show my home-buying goal and savings progress.");
  assert.equal(goalTurn.status, "completed");
  const goalSurfaceId = goalTurn.experience!.experienceId;

  const { turn: coachTurn } = await client.ask(
    conv.id,
    "@wealth-coach Show my portfolio growth vs target and what do you recommend next?",
  );
  assert.equal(coachTurn.status, "completed");

  // 2. Open live-surfaces SSE stream on this conversation and mutate Alice's home goal in the background
  const sseAbort = new AbortController();
  const sseRes = await fetch(`${app.url}/api/conversations/${conv.id}/live-surfaces`, {
    headers: { cookie: client.cookie },
    signal: sseAbort.signal,
  });
  assert.equal(sseRes.status, 200);
  const reader = sseRes.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const readUntil = async (predicate: (text: string) => boolean, timeoutMs = 4000): Promise<string> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (predicate(buffer)) return buffer;
      const chunk = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) => setTimeout(() => resolve({ done: true, value: undefined }), 120)),
      ]);
      if (chunk.value) buffer += decoder.decode(chunk.value, { stream: true });
    }
    return buffer;
  };

  const connectedBuf = await readUntil((text) => text.includes("event: live.connected"));
  assert.match(connectedBuf, new RegExp(goalSurfaceId), "live.connected should watch the completed goal surface");

  // Trigger a live backend state change (goal saved amount updated from $26,000 -> $31,500)
  const goalsRes = await client.request<{ goals: Array<{ id: string; category: string }> }>("/api/goals?personaId=demo-learner");
  const homeGoal = goalsRes.goals.find((g) => g.category === "home") ?? goalsRes.goals[0]!;
  await client.request(`/api/goals/${homeGoal.id}/update`, {
    personaId: "demo-learner",
    savedCents: 3_150_000,
  });

  const liveBuf = await readUntil((text) => text.includes("event: a2ui.live_patch"));
  sseAbort.abort();
  assert.match(liveBuf, /event: a2ui\.live_patch/, "expected live post-turn A2UI patch over SSE");
  const liveChunk = liveBuf
    .split(/\n\n+/)
    .find((c) => c.includes("event: a2ui.live_patch"));
  assert.ok(liveChunk);
  const livePayload = JSON.parse(liveChunk.match(/^data:\s*(.+)$/m)![1]!) as {
    turnId: string;
    surfaceId: string;
    revision: number;
    messages: Array<Record<string, unknown>>;
    experience: { blocks: Array<{ component: string; props: { goal?: { history?: Array<{ savedCents: number }> } } }> };
  };
  assert.equal(livePayload.turnId, goalTurn.id);
  assert.equal(livePayload.surfaceId, goalSurfaceId);
  assert.equal(livePayload.revision, 1);
  assert.ok(livePayload.messages.some((m) => "updateComponents" in m), "live push includes updateComponents");
  assert.ok(livePayload.messages.some((m) => "updateDataModel" in m), "live push includes updateDataModel (/liveSync)");
  for (const m of livePayload.messages) {
    validatePznPatch(m, goalSurfaceId);
  }
  const patchedGoalBlock = livePayload.experience.blocks.find((b) => b.component === "PznGoalProgress");
  assert.equal(patchedGoalBlock?.props.goal?.history?.at(-1)?.savedCents, 3_150_000);

  // Reload conversation and confirm persisted liveSync metadata survives reload
  const reloadedConv = await client.request<{ turns: Array<{ id: string; liveSync?: { revision: number } }> }>(
    `/api/conversations/${conv.id}`,
  );
  const reloadedGoalTurn = reloadedConv.turns.find((tr) => tr.id === goalTurn.id);
  assert.equal(reloadedGoalTurn?.liveSync?.revision, 1);

  // 3. Invoke @session-summary and verify domain-agnostic structured timeline, takeaways, and live sync recap
  const { turn: summaryTurn } = await client.ask(
    conv.id,
    "@session-summary Summarize everything done in this session, key takeaways, and next steps",
  );
  assert.equal(summaryTurn.status, "completed");
  assert.equal(summaryTurn.invokedAgent?.handle, "session-summary");
  assert.equal(summaryTurn.invokedAgent?.governanceMode, "read_only");
  const summaryCanvas = summaryTurn.experience?.blocks.find((b) => b.component === "PznDynamicCanvas");
  assert.ok(summaryCanvas && summaryCanvas.component === "PznDynamicCanvas");
  assert.equal(summaryCanvas.props.badge, "Session Summary");
  const nodeTypes = summaryCanvas.props.nodes.map((n) => n.type);
  assert.deepEqual(nodeTypes, ["metrics", "timeline", "checklist", "callout"]);
  const checklistNode = summaryCanvas.props.nodes.find((n) => n.type === "checklist");
  assert.ok(checklistNode && checklistNode.type === "checklist");
  const checklistJoined = checklistNode.items.join(" ");
  assert.match(checklistJoined, /@wealth-coach.*@recommendations/i, "summary captures multi-agent handoff");
  assert.match(checklistJoined, /Live post-turn sync/i, "summary captures live post-turn sync update");

  // 4. Confirm @summary alias works cleanly even after a single completed turn (timeline >= 2 events)
  const singleConv = await client.conversation("normal", "demo-learner");
  await client.ask(singleConv.id, "@wealth-coach Show my portfolio growth vs target and what do you recommend next?");
  const { turn: singleSummary } = await client.ask(singleConv.id, "@summary Recap this session");
  assert.equal(singleSummary.status, "completed");
  assert.equal(singleSummary.invokedAgent?.handle, "session-summary");
  assert.ok(singleSummary.experience?.blocks.some((b) => b.component === "PznDynamicCanvas"));

  // 5. Confirm @session-summary is domain-agnostic across Wealth, IT Ops, and Sales RevOps catalogs
  for (const domain of ["wealth", "it_ops", "sales_revops"] as const) {
    const catalog = await client.request<{ agents: Array<{ handle: string }> }>(`/api/agents?audience=customer&domain=${domain}`);
    assert.ok(
      catalog.agents.some((a) => a.handle === "session-summary"),
      `expected @session-summary in ${domain} customer catalog`,
    );
  }
});
