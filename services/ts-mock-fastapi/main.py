"""
Standalone Python FastAPI Mock for Treatment Selector (TS) + Treatment Resolver.

Implements the exact pluggable Recommendation & Resolution Provider contract consumed by
CEP's `RemoteTsAdapter` (registered in `sfield` as 3 core tools + optional propensity):

  1. GET  /contexts   -> Topic Provider (contexts.list@1.0.0)
  2. POST /scores     -> Optional Advisory Topic Propensity (propensity.context.score@1.0.0)
  3. POST /select     -> Recommendation & Resolution Provider (treatments.eligible@2.1.0 / 3.0.0)
                         Returns ranked contentIds, workflows, CCRE trace, AND enriched
                         `renderedEntries` hydrated by this Python Treatment Resolver.
  4. POST /outcomes   -> Outcome & Suppression Provider (treatments.outcome.record@1.0.0)
                         Records impression/click/dismissed/workflow_completed and immediately
                         suppresses dismissed or completed treatments on future /select calls.

Diagnostic & Demo endpoints:
  - GET  /health          -> Service status & live call counters
  - GET  /calls           -> Recent requests received from CEP / sfield
  - GET  /outcomes        -> Recorded closed-loop outcomes & active suppressions
  - POST /outcomes/reset  -> Clear recorded outcomes (handy between demo runs)
  - GET  /docs            -> Interactive FastAPI Swagger UI
"""

from __future__ import annotations

import copy
import json
import os
import re
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal, Optional

from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

REPO_ROOT = Path(__file__).resolve().parents[2]
FIXTURES_DIR = REPO_ROOT / "fixtures"

with (FIXTURES_DIR / "contexts.json").open("r", encoding="utf-8") as fh:
    RAW_CONTEXTS: dict[str, Any] = json.load(fh)

with (FIXTURES_DIR / "content-catalog.json").open("r", encoding="utf-8") as fh:
    RAW_CONTENT_CATALOG: dict[str, Any] = json.load(fh)

CONTENT_BY_ID: dict[str, dict[str, Any]] = {
    entry["contentId"]: entry for entry in RAW_CONTENT_CATALOG.get("entries", [])
}

PERSONAS_BY_MID: dict[str, dict[str, Any]] = {
    "DEMO-MID-1001": {
        "firstName": "Alice",
        "displayName": "Alice Morgan",
        "fundingStatus": "funded",
        "cashCents": 12500_00,
        "missingBeneficiaryAccounts": {"ret-alice-ira-6105"},
    },
    "DEMO-MID-1002": {
        "firstName": "Jordan",
        "displayName": "Jordan Lee",
        "fundingStatus": "funded",
        "cashCents": 4500_00,
        "missingBeneficiaryAccounts": set(),
    },
    "DEMO-MID-1003": {
        "firstName": "Marcus",
        "displayName": "Marcus Reed",
        "fundingStatus": "unfunded",
        "cashCents": 0,
        "missingBeneficiaryAccounts": set(),
    },
}

BASE_BY_CONTEXT: dict[str, list[str]] = {
    "balance": ["available_balance", "current_balance", "cash_sweep_offer"],
    "portsum": ["portfolio_summary", "cash_sweep_offer"],
    "learning": ["retirement_learning", "beneficiary_update"],
    "goals": ["home_buying_goal"],
    "address-update": ["address_update_guide", "fund_account"],
    "app-home": ["app_home_overview", "transfer_guide"],
    "next-step": ["fund_account", "beneficiary_update", "cash_sweep_offer"],
    "pending-actions": ["fund_account", "beneficiary_update"],
}

SUPPRESSING_EVENTS = {"dismissed", "workflow_completed"}

STARTED_AT = time.time()
CALL_COUNTS: dict[str, int] = {
    "contexts": 0,
    "scores": 0,
    "select": 0,
    "outcomes": 0,
    "bootstrap": 0,
    "verify_output": 0,
}
RECENT_CALLS: list[dict[str, Any]] = []
OUTCOMES: list[dict[str, Any]] = []
DECISIONS_CACHE: dict[str, dict[str, Any]] = {}
DEFAULT_TTL_SECONDS = 300

GATED_PRODUCT_PATTERNS = [
    ("cash_sweep_offer", "Cash Sweep / Idle Cash Yield", {"cash_sweep_offer", "high_yield_cash_sweep"}, re.compile(r"\b(cash\s+sweep|treasury\s+ladder|high[- ]yield\s+cash|money[- ]market\s+sweep)\b", re.I)),
    ("fund_account", "First Deposit / Account Funding Offer", {"fund_account"}, re.compile(r"\b(first\s+deposit\s+bonus|fund\s+your\s+account\s+now)\b", re.I)),
    ("margin_lending", "Margin Lending", {"margin_lending_offer"}, re.compile(r"\b(margin\s+lending|margin\s+loan|margin\s+borrowing)\b", re.I)),
    ("options_trading", "Options Trading", {"options_trading_offer"}, re.compile(r"\b(options\s+trading|level\s+[234]\s+options)\b", re.I)),
]


def record_call(endpoint: str, payload: dict[str, Any], summary: str) -> None:
    RECENT_CALLS.insert(
        0,
        {
            "at": datetime.now(timezone.utc).isoformat(),
            "endpoint": endpoint,
            "payload": payload,
            "summary": summary,
        },
    )
    del RECENT_CALLS[100:]


def find_suppression(mid: str, context_id: str, treatment_id: str) -> Optional[dict[str, Any]]:
    for out in OUTCOMES:
        if (
            out["suppressed"]
            and out["mid"] == mid
            and out["treatmentId"] == treatment_id
            and (out["contextId"] == context_id or out["contextId"] == "*")
        ):
            return out
    return None


def enrich_content_entry(
    content_id: str,
    persona: dict[str, Any],
    context_id: str,
    account_id: Optional[str],
) -> Optional[dict[str, Any]]:
    """
    Python TS Treatment Resolver:
    Takes the approved base treatment template and hydrates customer-specific copy
    so CEP receives ready-to-render enriched `renderedEntries` straight from TS.
    """
    base = CONTENT_BY_ID.get(content_id)
    if not base:
        return None
    entry = copy.deepcopy(base)
    first = persona["firstName"]
    entry["sourceLabel"] = "Python FastAPI TS Resolver"

    if content_id == "beneficiary_update":
        acct_suffix = f" ({account_id})" if account_id else ""
        entry["title"] = f"Update beneficiaries · {first} (TS Resolved)"
        entry["body"] = (
            f"{first}, Treatment Selector detected an account{acct_suffix} without a designated beneficiary. "
            "Review and add your primary beneficiary now to keep your estate plan up to date."
        )
    elif content_id == "fund_account":
        entry["title"] = f"Fund your account · {first} (TS Resolved)"
        entry["body"] = (
            f"{first}, your account is awaiting its first deposit. "
            "Preview funding methods and start a guided transfer right in chat."
        )
    elif content_id == "cash_sweep_offer":
        cash_usd = persona.get("cashCents", 0) // 100
        entry["title"] = f"Put ${cash_usd:,} idle cash to work (TS Resolved)"
        entry["body"] = (
            f"{first}, you currently hold ${cash_usd:,} in cash reserves. "
            "Explore automated treasury and money-market options tailored to your liquidity goal."
        )
    else:
        entry["description"] = f"[Python TS Resolver · {context_id}] {entry['description']}"

    return entry


class ScoresRequest(BaseModel):
    mid: str
    contextIds: list[str]
    scenarioId: Optional[str] = None


class SelectRequest(BaseModel):
    mid: str
    context: str
    accountId: Optional[str] = None
    overrideCashCents: Optional[int] = None
    scenarioId: Optional[str] = None
    ordinal: Optional[int] = 1
    fundingStatus: Optional[Literal["funded", "unfunded"]] = None
    candidates: Optional[list[dict[str, Any]]] = None
    entities: Optional[dict[str, Any]] = None
    signals: Optional[dict[str, Any]] = None
    shownInSession: Optional[list[str]] = None
    otherProviderCandidates: Optional[list[dict[str, Any]]] = None


class SessionBootstrapRequest(BaseModel):
    mid: str
    domain: Optional[str] = "wealth"
    includePropensity: Optional[bool] = True
    filterCatalogForCustomer: Optional[bool] = True
    scenarioId: Optional[str] = None
    fundingStatus: Optional[Literal["funded", "unfunded"]] = None


class VerifyOutputRequest(BaseModel):
    mid: str
    contextId: str
    decisionId: str
    replyText: str
    eligibleContentIds: list[str] = Field(default_factory=list)
    mentionedProducts: Optional[list[str]] = None


class OutcomeRequest(BaseModel):
    mid: str = Field(..., min_length=1, max_length=80)
    contextId: str = Field(..., min_length=1, max_length=80)
    treatmentId: str = Field(..., min_length=1, max_length=120)
    event: Literal["impression", "click", "dismissed", "workflow_started", "workflow_completed"]
    channel: Literal["chat", "workspace", "proactive", "admin_preview"] = "chat"
    note: Optional[str] = None


app = FastAPI(
    title="Python FastAPI · Treatment Selector & Treatment Resolver Mock",
    version="1.0.0",
    description=(
        "External Python microservice mimicking Treatment Selector (TS) + Treatment Resolver. "
        "Connect CEP to this server by pasting its URL into Administration → Tool Setup → Remote Provider Endpoint."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "service": "ts-mock-fastapi",
        "uptimeSeconds": round(time.time() - STARTED_AT, 1),
        "callCounts": CALL_COUNTS,
        "recordedOutcomes": len(OUTCOMES),
        "activeSuppressions": sum(1 for o in OUTCOMES if o["suppressed"]),
    }


@app.get("/calls")
def recent_calls() -> dict[str, Any]:
    return {"callCounts": CALL_COUNTS, "recentCalls": RECENT_CALLS}


@app.get("/outcomes")
def list_outcomes() -> dict[str, Any]:
    return {"count": len(OUTCOMES), "outcomes": OUTCOMES}


@app.post("/outcomes/reset")
def reset_outcomes() -> dict[str, Any]:
    OUTCOMES.clear()
    return {"reset": True, "count": 0}


@app.get("/contexts")
def list_contexts(mid: Optional[str] = Query(default=None)) -> dict[str, Any]:
    CALL_COUNTS["contexts"] += 1
    active = [c for c in RAW_CONTEXTS["contexts"] if c.get("active")]
    if mid:
        filtered = []
        for c in active:
            base_ids = BASE_BY_CONTEXT.get(c["contextId"], [])
            if base_ids and all(find_suppression(mid, c["contextId"], cid) is not None for cid in base_ids):
                continue
            filtered.append(c)
        active = filtered
    record_call("GET /contexts", {"mid": mid} if mid else {}, f"Returned {len(active)} active topics" + (f" (filtered for {mid})" if mid else ""))
    return {
        "schemaVersion": RAW_CONTEXTS["schemaVersion"],
        "catalogVersion": RAW_CONTEXTS["catalogVersion"],
        "contexts": active,
    }


@app.post("/session/bootstrap")
def session_bootstrap(req: SessionBootstrapRequest) -> dict[str, Any]:
    """Steps 4-6 collapsed into one session-start call."""
    started = time.time()
    CALL_COUNTS["bootstrap"] += 1
    contexts = list_contexts(mid=req.mid if req.filterCatalogForCustomer else None)
    context_ids = [c["contextId"] for c in contexts["contexts"]]
    propensity = (
        score_contexts(ScoresRequest(mid=req.mid, contextIds=context_ids, scenarioId=req.scenarioId))
        if req.includePropensity and context_ids
        else None
    )
    pending = select_treatments(
        SelectRequest(mid=req.mid, context="pending-actions", scenarioId=req.scenarioId, fundingStatus=req.fundingStatus)
    )
    elapsed_ms = round((time.time() - started) * 1000, 1)
    record_call(
        "POST /session/bootstrap",
        req.model_dump(),
        f"Collapsed bootstrap for {req.mid}: {len(context_ids)} topics, {len(pending['contentIds'])} pending actions ({elapsed_ms}ms)",
    )
    return {
        "mid": req.mid,
        "collapsed": True,
        "elapsedMs": elapsed_ms,
        "decisionId": pending["decisionId"],
        "ttlSeconds": pending["ttlSeconds"],
        "expiresAt": pending["expiresAt"],
        "contexts": contexts,
        "propensity": propensity,
        "pendingActions": pending,
    }


@app.post("/verify-output")
def verify_output(req: VerifyOutputRequest) -> dict[str, Any]:
    """Step 18: Confirm products/claims in generated reply text are eligible for this customer MID."""
    CALL_COUNTS["verify_output"] += 1
    cached = DECISIONS_CACHE.get(req.decisionId)
    eligible_set = set(req.eligibleContentIds)
    if cached and cached.get("mid") == req.mid:
        eligible_set.update(cached.get("contentIds", []))
    flagged: list[dict[str, str]] = []
    for product_key, label, required_ids, pattern in GATED_PRODUCT_PATTERNS:
        m = pattern.search(req.replyText or "")
        mentioned = bool(req.mentionedProducts and product_key in req.mentionedProducts)
        if not m and not mentioned:
            continue
        if not any(rid in eligible_set for rid in required_ids):
            flagged.append(
                {
                    "claim": m.group(0) if m else label,
                    "productKey": product_key,
                    "reason": f"Mentioned '{label}' is not eligible in TS decision {req.decisionId} for MID {req.mid}.",
                }
            )
    record_call(
        "POST /verify-output",
        {"mid": req.mid, "decisionId": req.decisionId, "flagged": len(flagged)},
        f"Verified reply for {req.mid}: {'PASS' if not flagged else f'{len(flagged)} flagged'}",
    )
    return {
        "verified": len(flagged) == 0,
        "mode": "remote_ts_verify",
        "decisionId": req.decisionId,
        "eligibleProducts": sorted(eligible_set),
        "flaggedClaims": flagged,
        "checkedAt": datetime.now(timezone.utc).isoformat(),
    }


@app.post("/scores")
def score_contexts(req: ScoresRequest) -> dict[str, Any]:
    CALL_COUNTS["scores"] += 1
    persona = PERSONAS_BY_MID.get(req.mid, PERSONAS_BY_MID["DEMO-MID-1001"])
    scores = []
    for cid in req.contextIds:
        if cid == "next-step" and persona["fundingStatus"] == "unfunded":
            score = 0.94
        elif cid == "learning" and persona["missingBeneficiaryAccounts"]:
            score = 0.88
        elif cid == "portsum":
            score = 0.79
        else:
            score = 0.55
        scores.append({"contextId": cid, "score": score})

    record_call("POST /scores", req.model_dump(), f"Scored {len(scores)} topics for {req.mid}")
    return {
        "version": "fastapi-ts-1.0",
        "classification": "synthetic_advisory",
        "status": "available",
        "scores": scores,
    }


@app.post("/select")
def select_treatments(req: SelectRequest) -> dict[str, Any]:
    CALL_COUNTS["select"] += 1
    persona = PERSONAS_BY_MID.get(
        req.mid,
        {
            "firstName": "Member",
            "displayName": req.mid,
            "fundingStatus": req.fundingStatus or "funded",
            "cashCents": 10000_00,
            "missingBeneficiaryAccounts": set(),
        },
    )
    effective_funding = req.fundingStatus or persona["fundingStatus"]
    cash_cents = req.overrideCashCents if req.overrideCashCents is not None else persona["cashCents"]

    base_ids = list(BASE_BY_CONTEXT.get(req.context, ["beneficiary_update"]))
    eligible_ids: list[str] = []
    ccre_results: list[dict[str, Any]] = []
    workflow_recs: list[dict[str, Any]] = []

    for cid in base_ids:
        # 1. Check closed-loop outcome suppression first
        suppressed = find_suppression(req.mid, req.context, cid)
        if suppressed:
            ccre_results.append(
                {
                    "name": "Python TS Closed-Loop Suppression",
                    "contentId": cid,
                    "outcome": "excluded",
                    "reason": f"Suppressed by outcome '{suppressed['event']}' ({suppressed['outcomeId']})",
                }
            )
            continue

        # 2. Evaluate CCRE eligibility rules
        if cid == "fund_account":
            if effective_funding == "unfunded":
                eligible_ids.append(cid)
                ccre_results.append(
                    {
                        "name": "Unfunded Account Funding Rule (Python TS)",
                        "contentId": cid,
                        "outcome": "matched",
                        "reason": "Account fundingStatus == unfunded",
                    }
                )
                workflow_recs.append(
                    {
                        "kind": "workflow",
                        "id": "account.funding.preview",
                        "version": "1.0.0",
                        "label": "Preview funding",
                        "forContentIds": ["fund_account"],
                    }
                )
            else:
                ccre_results.append(
                    {
                        "name": "Unfunded Account Funding Rule (Python TS)",
                        "contentId": cid,
                        "outcome": "excluded",
                        "reason": "Account is already funded",
                    }
                )
        elif cid == "beneficiary_update":
            needs_ben = (
                (req.accountId in persona["missingBeneficiaryAccounts"])
                if req.accountId
                else bool(persona["missingBeneficiaryAccounts"])
            )
            if needs_ben:
                eligible_ids.append(cid)
                ccre_results.append(
                    {
                        "name": "Missing Beneficiary Rule (Python TS)",
                        "contentId": cid,
                        "outcome": "matched",
                        "reason": f"Missing beneficiary on {req.accountId or 'retirement account'}",
                    }
                )
            else:
                ccre_results.append(
                    {
                        "name": "Missing Beneficiary Rule (Python TS)",
                        "contentId": cid,
                        "outcome": "excluded",
                        "reason": "Beneficiary already on file",
                    }
                )
        elif cid == "cash_sweep_offer":
            if cash_cents > 10_000_00:
                eligible_ids.append(cid)
                ccre_results.append(
                    {
                        "name": "High Cash Reserve Rule (Python TS)",
                        "contentId": cid,
                        "outcome": "matched",
                        "reason": f"Cash ${cash_cents // 100:,} > $10,000 threshold",
                        "cashAboveCents": 10_000_00,
                    }
                )
            else:
                ccre_results.append(
                    {
                        "name": "High Cash Reserve Rule (Python TS)",
                        "contentId": cid,
                        "outcome": "excluded",
                        "reason": f"Cash ${cash_cents // 100:,} <= $10,000 threshold",
                    }
                )
        else:
            eligible_ids.append(cid)
            ccre_results.append(
                {
                    "name": "Default Eligibility (Python TS)",
                    "contentId": cid,
                    "outcome": "matched",
                    "reason": f"Eligible in context '{req.context}'",
                }
            )

    suppress_promos = bool((req.signals or {}).get("suppressPromotions"))
    if suppress_promos:
        promo_removed = [cid for cid in eligible_ids if re.search(r"offer|sweep|promo", cid, re.I)]
        eligible_ids = [cid for cid in eligible_ids if cid not in promo_removed]
        for cid in promo_removed:
            ccre_results.append(
                {
                    "name": "Empathy & Hardship Guardrail (Python TS)",
                    "contentId": cid,
                    "outcome": "excluded",
                    "reason": "Suppressed promotional treatment due to empathy/hardship signal",
                }
            )

    decision_id = f"py_ts_dec_{uuid.uuid4().hex[:10]}"
    expires_at = int((time.time() + DEFAULT_TTL_SECONDS) * 1000)

    allowed_tools = [
        "contexts.list@1.0.0",
        "propensity.context.score@1.0.0",
        "treatments.eligible@2.1.0",
        "treatments.outcome.record@1.0.0",
        "cep.empathy.assess@1.0.0",
        "ccre.glossary.get@1.0.0",
    ]
    if req.context == "balance" or any("balance" in cid for cid in eligible_ids):
        allowed_tools.append("demo.balance.read@1.0.0")
    if req.context == "portsum" or "portfolio_summary" in eligible_ids:
        allowed_tools.append("portfolio.snapshot.read@1.0.0")
    if req.context == "goals" or "home_buying_goal" in eligible_ids:
        allowed_tools.extend(["goal.progress.read@1.0.0", "goal.savings.preview@1.0.0"])
    if req.context == "learning" or "beneficiary_update" in eligible_ids:
        allowed_tools.append("retirement.accounts.read@1.0.0")
    if ("fund_account" in eligible_ids or workflow_recs) and not suppress_promos:
        allowed_tools.extend(["account.funding.options.read@1.0.0", "account.funding.status.read@1.0.0", "account.funding.preview@1.0.0"])

    directives: list[str] = []
    if suppress_promos:
        directives.extend(["suppress_promotions_hardship", "lead_with_empathy"])
    if req.candidates and len(req.candidates) > 1:
        directives.append(f"multi_candidate_evaluated:{len(req.candidates)}")
    if req.shownInSession:
        directives.append(f"session_history_checked:{len(req.shownInSession)}")

    arbitrated: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for idx, cid in enumerate(eligible_ids):
        seen_ids.add(cid)
        arbitrated.append(
            {
                "id": f"ts:{cid}",
                "providerId": "treatment-selector",
                "providerLabel": "Python FastAPI TS",
                "kind": "workflow" if cid == "fund_account" and workflow_recs else "content",
                "priority": 100 - idx * 5,
                "title": cid.replace("_", " "),
                "contentId": cid,
            }
        )
    for other in req.otherProviderCandidates or []:
        key = other.get("contentId") or other.get("id")
        if not key or key in seen_ids:
            continue
        if suppress_promos and (other.get("kind") == "nba" or re.search(r"offer|sweep|promo", str(other.get("title", "")), re.I)):
            continue
        seen_ids.add(key)
        arbitrated.append(other)
    arbitrated.sort(key=lambda item: item.get("priority", 0), reverse=True)

    DECISIONS_CACHE[decision_id] = {
        "mid": req.mid,
        "context": req.context,
        "contentIds": eligible_ids,
        "expiresAt": expires_at,
    }

    recs_list: list[dict[str, Any]] = [
        *[{"kind": "content", "id": cid} for cid in eligible_ids],
        *workflow_recs,
    ]
    rendered_entries = [
        entry
        for cid in eligible_ids
        if (entry := enrich_content_entry(cid, persona, req.context, req.accountId)) is not None
    ]

    record_call(
        "POST /select",
        req.model_dump(),
        f"MID={req.mid} ctx={req.context} dec={decision_id} -> {len(eligible_ids)} eligible, {len(allowed_tools)} tools",
    )

    return {
        "decisionId": decision_id,
        "ttlSeconds": DEFAULT_TTL_SECONDS,
        "expiresAt": expires_at,
        "allowedTools": allowed_tools,
        "directives": directives,
        "arbitratedRecommendations": arbitrated,
        "contentIds": eligible_ids,
        "ccre": {
            "beforeRules": base_ids,
            "results": ccre_results,
        },
        "portfolio": None,
        "workflowMatches": [],
        "actionMatches": [],
        "recommendations": {
            "schemaVersion": "2.0",
            "recommendations": recs_list,
        },
        "decision": {
            "schemaVersion": "2.1",
            "recommendations": recs_list,
        },
        "renderedEntries": rendered_entries,
    }


@app.post("/outcomes")
def record_outcome(req: OutcomeRequest) -> dict[str, Any]:
    CALL_COUNTS["outcomes"] += 1
    entry = {
        "recorded": True,
        "outcomeId": f"py_ts_out_{uuid.uuid4().hex[:10]}",
        "suppressed": req.event in SUPPRESSING_EVENTS,
        "mid": req.mid,
        "contextId": req.contextId,
        "treatmentId": req.treatmentId,
        "event": req.event,
        "recordedAt": datetime.now(timezone.utc).isoformat(),
    }
    OUTCOMES.insert(0, entry)
    del OUTCOMES[200:]
    record_call(
        "POST /outcomes",
        req.model_dump(),
        f"Recorded '{req.event}' for {req.treatmentId} (suppressed={entry['suppressed']})",
    )
    return entry


if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("TS_MOCK_HOST", "127.0.0.1")
    port = int(os.environ.get("TS_MOCK_PORT", "8090"))
    uvicorn.run(app, host=host, port=port, log_level="info")
