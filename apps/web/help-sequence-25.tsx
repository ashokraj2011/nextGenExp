import { useState } from "react";
import { ArrowUpRight, CheckCircle2, Layers, ShieldCheck, Sparkles, Zap } from "lucide-react";
import { adminPaths } from "../../packages/contracts/admin-paths";

type SequencePhase = "login" | "message" | "click";
type SequenceFilter = "all" | SequencePhase | "ts";

interface SequenceStep {
  num: number;
  phase: SequencePhase;
  actor: string;
  title: string;
  detail: string;
  newNote?: string;
  contract?: string;
  isTsTouchpoint?: boolean;
}

const SEQUENCE_STEPS: readonly SequenceStep[] = [
  // Phase 1: At Login (1–7)
  {
    num: 1,
    phase: "login",
    actor: "Chat UI → Server",
    title: "Customer signs in & resolves MID",
    detail: "The chat UI sends credentials to the server, which authenticates via Customer CIAM and resolves the customer MID.",
    contract: "POST /api/profile-session",
  },
  {
    num: 2,
    phase: "login",
    actor: "Server · Store",
    title: "Server opens a scoped session",
    detail: "Loads prior conversations and pinned workspace cards scoped to this user and Brokerage domain.",
    contract: "GET /api/state",
  },
  {
    num: 3,
    phase: "login",
    actor: "Customer 360 · smass",
    title: "Customer context snapshot is fetched",
    detail: "Customer 360 returns a versioned snapshot: accounts, balances, segment, and recent activity.",
    contract: "customer360.profile.read@1.0.0",
  },
  {
    num: 4,
    phase: "login",
    actor: "Server → TS (Topic Provider)",
    title: "Fetch active topic catalog",
    detail: "TS returns active contexts/topics for the Context Router.",
    newNote: "NEW: Filtered per customer MID to only the contexts this customer can be served on.",
    contract: "contexts.list@1.0.0 · GET /contexts?mid=…",
    isTsTouchpoint: true,
  },
  {
    num: 5,
    phase: "login",
    actor: "Server → TS (Optional Advisory)",
    title: "Fetch topic propensity scores",
    detail: "TS returns advisory propensity score per topic for this MID (configurable toggle in Tool Setup).",
    contract: "propensity.context.score@1.0.0 · POST /scores",
    isTsTouchpoint: true,
  },
  {
    num: 6,
    phase: "login",
    actor: "Server → TS (Pending Actions)",
    title: "Evaluate pending-actions rules",
    detail: "TS runs pending-actions CCRE rules and returns outstanding items (e.g., missing beneficiary or unfunded deposit).",
    newNote: "NEW: Steps 4–6 can collapse into 1 call via POST /session/bootstrap (configurable).",
    contract: "GET /api/workspace/:id/bootstrap · POST /session/bootstrap",
    isTsTouchpoint: true,
  },
  {
    num: 7,
    phase: "login",
    actor: "Chat UI → TS (Outcomes)",
    title: "Render home state & log impressions",
    detail: "Greeting, pending-action cards, and starter prompts render cleanly.",
    newNote: "NEW: TS receives an impression outcome event for each rendered home card.",
    contract: "treatments.outcome.record@1.0.0 · POST /outcomes",
    isTsTouchpoint: true,
  },

  // Phase 2: When she asks something (8–21)
  {
    num: 8,
    phase: "message",
    actor: "Chat UI → Server",
    title: "Customer sends a message",
    detail: "The UI posts the customer message to the server over the streaming SSE connection.",
    contract: "POST /api/chat/stream",
  },
  {
    num: 9,
    phase: "message",
    actor: "sfield Runtime",
    title: "sfield opens a governed turn",
    detail: "Assigns a turn reference, attaches scoped history, and runs the PII firewall on the input before any LLM call.",
    contract: "sfield.executions.open(read_only)",
  },
  {
    num: 10,
    phase: "message",
    actor: "Context Router",
    title: "Router prompt is compiled",
    detail: "Combines the message, the customer-filtered intent catalog with descriptions & example phrases, and topic scores.",
    contract: "Context Router Stage",
  },
  {
    num: 11,
    phase: "message",
    actor: "Model Gateway · LLM",
    title: "LLM classifies intent & signals",
    detail: "Returns scored intent candidates, extracted entities, and tone signals within a closed JSON schema.",
    contract: "routingOutputSchema",
  },
  {
    num: 12,
    phase: "message",
    actor: "sfield · Empathy Tool",
    title: "Empathy & hardship are assessed",
    detail: "Sets tone, flags hardship life events, suppresses promotional upsells when distressed, and persists onto the turn.",
    contract: "cep.empathy.assess@1.0.0",
  },
  {
    num: 13,
    phase: "message",
    actor: "sfield → TS (Decision)",
    title: "sfield calls TS with full turn context",
    detail: "Sends the MID, top context, and selected retirement account.",
    newNote: "NEW: Also sends all scored candidates, extracted entities, empathy signals, and shownInSession.",
    contract: "treatments.eligible@2.1.0 · POST /select",
    isTsTouchpoint: true,
  },
  {
    num: 14,
    phase: "message",
    actor: "TS + CCRE Engine",
    title: "TS evaluates rules, suppressions & arbitrates",
    detail: "Pulls customer facts, runs CCRE rules, applies closed-loop suppressions from past outcomes, and ranks.",
    newNote: "NEW: Arbitrates across other registered providers (e.g., Customer 360 NBA) & applies hardship suppression.",
    contract: "arbitratedRecommendations",
    isTsTouchpoint: true,
  },
  {
    num: 15,
    phase: "message",
    actor: "TS → sfield",
    title: "TS returns enriched decision & policy bounds",
    detail: "Returns content IDs, enriched entries (Treatment Resolver), workflow recommendations, and CCRE rule evidence.",
    newNote: "NEW: Also returns decisionId + TTL (expiresAt), allowedTools, and behavioral directives.",
    contract: "decisionId · ttlSeconds · allowedTools · directives",
    isTsTouchpoint: true,
  },
  {
    num: 16,
    phase: "message",
    actor: "sfield · EligibilityAuthority",
    title: "sfield mints TTL eligibility grants",
    detail: "Issues one signed grant per recommended workflow, bound to decisionId, MID, and tool set.",
    newNote: "NEW: Grants automatically expire with the TS decision TTL.",
    contract: "EligibilityAuthority.issueWorkflowGrant()",
  },
  {
    num: 17,
    phase: "message",
    actor: "Model Gateway · Composer",
    title: "LLM composes reply & proposes cards",
    detail: "Writes the customer response and proposes A2UI cards from verified content and facts.",
    newNote: "NEW: Sees only rbacAllowedTools ∩ ts.allowedTools — TS narrows without ever widening sfield RBAC.",
    contract: "Runtime.narrowToolsForTurn()",
  },
  {
    num: 18,
    phase: "message",
    actor: "Host Verifiers + TS Verify",
    title: "Output & product claims are verified",
    detail: "Host verifiers validate all proposed cards against the verified decision and balances.",
    newNote: "NEW: Confirms gated products & claims in reply text are eligible for this MID (local <1ms or POST /verify-output).",
    contract: "verifyReplyOutputClaims() · POST /verify-output",
    isTsTouchpoint: true,
  },
  {
    num: 19,
    phase: "message",
    actor: "sphoton · A2UI Compiler",
    title: "A2UI compiled & actions HMAC-sealed",
    detail: "The deterministic compiler builds approved A2UI cards and sphoton seals every interactive action with an HMAC.",
    contract: "packages/sphoton · A2UI v1.0",
  },
  {
    num: 20,
    phase: "message",
    actor: "Server → Chat UI → TS",
    title: "Reply streams & card impressions recorded",
    detail: "Text and cards stream progressively to the UI over SSE.",
    newNote: "NEW: Impression outcomes are automatically sent to TS for rendered cards.",
    contract: "treatments.outcome.record@1.0.0",
    isTsTouchpoint: true,
  },
  {
    num: 21,
    phase: "message",
    actor: "sfield Audit Store",
    title: "Turn is logged immutably",
    detail: "Audit record persists intent, TS context, decisionId/TTL, allowedTools, directives, grants, claim verification, CCRE outcomes, and layout revision.",
    contract: "TurnRecord.tsDecisionMeta",
  },

  // Phase 3: If she clicks a card (22–25)
  {
    num: 22,
    phase: "click",
    actor: "Chat UI → Server",
    title: "UI posts HMAC-sealed card action",
    detail: "The server verifies the sphoton HMAC seal and confirms the source experience.",
    contract: "sphoton HMAC Verification",
  },
  {
    num: 23,
    phase: "click",
    actor: "sfield · EligibilityAuthority",
    title: "sfield validates TTL eligibility grant",
    detail: "Before launching the child workflow, sfield verifies the grant exists, is unexpired, and matches both MID and tool.",
    newNote: "NEW: Rejects tampered, wrong-MID, wrong-tool, or expired grants (ELIGIBILITY_GRANT_EXPIRED).",
    contract: "Runtime.verifyActionGrant()",
  },
  {
    num: 24,
    phase: "click",
    actor: "sfield · Child Turn",
    title: "Workflow runs as a governed child turn",
    detail: "Tools execute in the configured order; any mutating write routes automatically to the HITL Approvals Queue.",
    contract: "sfield Workflow Runtime",
  },
  {
    num: 25,
    phase: "click",
    actor: "sfield → TS (Closed Loop)",
    title: "Outcome updates TS suppression",
    detail: "Records click, workflow_started, workflow_completed, or dismissed back to TS so future decisions immediately adapt.",
    contract: "treatments.outcome.record@1.0.0 · POST /outcomes",
    isTsTouchpoint: true,
  },
];

const PHASE_LABELS: Record<SequencePhase, { title: string; range: string }> = {
  login: { title: "At Login", range: "Steps 1–7" },
  message: { title: "When She Asks Something", range: "Steps 8–21" },
  click: { title: "If She Clicks a Card", range: "Steps 22–25" },
};

export function FullSequence25Section() {
  const [filter, setFilter] = useState<SequenceFilter>("all");

  const visibleSteps = SEQUENCE_STEPS.filter((step) => {
    if (filter === "all") return true;
    if (filter === "ts") return Boolean(step.isTsTouchpoint);
    return step.phase === filter;
  });

  const phasesToShow: SequencePhase[] = filter === "login" || filter === "message" || filter === "click"
    ? [filter]
    : ["login", "message", "click"];

  return (
    <section id="sequence-25" className="help-section" aria-labelledby="sequence-25-title">
      <div className="help-section-heading">
        <div>
          <h2 id="sequence-25-title">25-Step End-to-End Runtime &amp; TS Sequence</h2>
          <p className="help-exchange-description">
            Exact call order from login through message handling and card click — showing existing <code>nextGenExp</code> capabilities alongside the configurable <strong>NEW</strong> TS &amp; <code>sfield</code> expansions (collapsed session bootstrap, MID-filtered catalog, TTL eligibility grants, <code>allowedTools</code> narrowing, and output claim verification).
          </p>
        </div>
        <nav className="help-step-contracts" aria-label="Configure runtime options">
          <a href={adminPaths.tools}>Configure in Tool Setup <ArrowUpRight size={14} aria-hidden="true" /></a>
          <a href={adminPaths.recommendations}>Open PZN Chat Studio <ArrowUpRight size={14} aria-hidden="true" /></a>
        </nav>
      </div>

      <div className="seq25-callout">
        <Zap size={16} aria-hidden="true" />
        <span>
          <strong>TS Touchpoints (Steps 4–6, 13–15, 18 &amp; 25):</strong> Configurable between 3 individual login calls or <strong>1 collapsed session-start call</strong> (<code>POST /session/bootstrap</code>), with every stage individually toggleable in <strong>Brokerage → Tools &amp; Providers</strong> and backed by either the local engine or the Python FastAPI mock (<code>:8090</code>).
        </span>
      </div>

      <div className="help-flow-picker seq25-filters" role="group" aria-label="Filter 25-step sequence">
        {([
          ["all", "All 25 Steps"],
          ["login", "At Login (1–7)"],
          ["message", "On Message (8–21)"],
          ["click", "On Card Click (22–25)"],
          ["ts", "TS Touchpoints Only"],
        ] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {label}
          </button>
        ))}
      </div>

      <div className="seq25-phases">
        {phasesToShow.map((phase) => {
          const steps = visibleSteps.filter((s) => s.phase === phase);
          if (steps.length === 0) return null;
          return (
            <div key={phase} className="seq25-phase-group">
              <div className="seq25-phase-header">
                <h3>{PHASE_LABELS[phase].title}</h3>
                <span>{PHASE_LABELS[phase].range}</span>
              </div>
              <ol className="seq25-list">
                {steps.map((step) => (
                  <li
                    key={step.num}
                    className={
                      "seq25-card"
                      + (step.isTsTouchpoint ? " is-ts" : "")
                      + (step.newNote ? " is-new" : "")
                    }
                  >
                    <div className="seq25-card-top">
                      <span className="seq25-num">{step.num}</span>
                      <span className="seq25-actor">{step.actor}</span>
                      <div className="seq25-badges">
                        {step.isTsTouchpoint && (
                          <span className="seq25-badge is-ts-badge">
                            <Sparkles size={11} aria-hidden="true" /> TS Touchpoint
                          </span>
                        )}
                        {step.newNote ? (
                          <span className="seq25-badge is-new-badge">
                            <ShieldCheck size={11} aria-hidden="true" /> New Expansion
                          </span>
                        ) : (
                          <span className="seq25-badge is-existing-badge">
                            <CheckCircle2 size={11} aria-hidden="true" /> Core CEP
                          </span>
                        )}
                      </div>
                    </div>
                    <strong className="seq25-title">{step.title}</strong>
                    <p className="seq25-detail">{step.detail}</p>
                    {step.newNote && <p className="seq25-new-note">{step.newNote}</p>}
                    {step.contract && (
                      <div className="seq25-contract">
                        <Layers size={12} aria-hidden="true" />
                        <code>{step.contract}</code>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          );
        })}
      </div>
    </section>
  );
}
