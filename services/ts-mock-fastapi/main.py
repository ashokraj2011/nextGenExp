"""
Standalone Python FastAPI Mock for Treatment Selector (TS) + Treatment Resolver.

Fully MID-driven: loads live customer profiles, portfolios, balances, goals, retirement
accounts, and topic propensity scores from `fixtures/*.json` keyed by `mid`, supports
live runtime overrides via `PUT /customers/{mid}`, and deterministically derives distinct
realistic values for any arbitrary MID passed in.

Endpoints implementing CEP's pluggable Recommendation & Resolution Provider contract:
  1. GET  /contexts?mid=...     -> Topic Provider (contexts.list@1.0.0)
  2. POST /scores               -> Advisory Topic Propensity (propensity.context.score@1.0.0)
  3. POST /select               -> Recommendation & Resolution Provider (treatments.eligible@2.1.0 / 3.0.0)
                                   Returns MID-specific ranked contentIds, portfolio snapshot,
                                   customerFacts, CCRE trace, enriched `renderedEntries`,
                                   decisionId + TTL, allowedTools, directives, and arbitration.
  4. POST /session/bootstrap    -> Collapsed 1-call session start (Steps 4-6)
  5. POST /verify-output        -> Post-generation product/claim eligibility verifier (Step 18)
  6. POST /outcomes             -> Outcome & Suppression Provider (treatments.outcome.record@1.0.0)

MID & Diagnostic endpoints:
  - GET  /customers             -> List all known MID profiles
  - GET  /customers/{mid}       -> Inspect exact MID facts (fixture, custom, or derived)
  - PUT  /customers/{mid}       -> Create or update custom MID values on the fly
  - GET  /health                -> Service status & live call counters
  - GET  /calls                 -> Recent requests received from CEP / sfield
  - GET  /outcomes              -> Recorded closed-loop outcomes & active suppressions
  - POST /outcomes/reset        -> Clear recorded outcomes
  - GET  /docs                  -> Interactive FastAPI Swagger UI
"""

from __future__ import annotations

import copy
import hashlib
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


def _load_fixture(name: str) -> dict[str, Any]:
    with (FIXTURES_DIR / name).open("r", encoding="utf-8") as fh:
        return json.load(fh)


RAW_CONTEXTS = _load_fixture("contexts.json")
RAW_CONTENT_CATALOG = _load_fixture("content-catalog.json")
RAW_HOST = _load_fixture("host.json")
RAW_PORTFOLIOS = _load_fixture("demo-portfolio-snapshots.json")
RAW_BALANCES = _load_fixture("demo-balance-reads.json")
RAW_GOALS = _load_fixture("demo-goal-progress.json")
RAW_RETIREMENT = _load_fixture("retirement-accounts.json")
RAW_PROPENSITY = _load_fixture("propensity.json")
RAW_SCENARIOS = _load_fixture("treatment-scenarios.json")

CONTENT_BY_ID: dict[str, dict[str, Any]] = {
    entry["contentId"]: entry for entry in RAW_CONTENT_CATALOG.get("entries", [])
}

BASE_BY_CONTEXT: dict[str, list[str]] = {
    **RAW_SCENARIOS.get("base", {}),
    "balance": ["available_balance", "current_balance", "cash_sweep_offer"],
    "portsum": ["portfolio_summary", "cash_sweep_offer"],
    "learning": ["retirement_learning", "beneficiary_update"],
    "goals": ["home_down_payment_progress"],
    "address-update": ["address_update_guide", "fund_account"],
    "app-home": ["app_home_overview", "transfer_guide"],
    "next-step": ["fund_account", "beneficiary_update", "cash_sweep_offer"],
    "pending-actions": ["fund_account", "beneficiary_update"],
}


def _build_fixture_customers() -> dict[str, dict[str, Any]]:
    portfolios_by_mid = {s["mid"]: s for s in RAW_PORTFOLIOS.get("snapshots", [])}
    balances_by_mid = {
        r["syntheticMid"]: {v["metricKey"]: v["displayValue"] for v in r.get("values", [])}
        for r in RAW_BALANCES.get("reads", [])
    }
    goals_by_mid = {g["mid"]: g for g in RAW_GOALS.get("goals", [])}
    propensity_defaults = RAW_PROPENSITY.get("defaults", {})

    customers: dict[str, dict[str, Any]] = {}
    for persona in RAW_HOST.get("personas", []):
        mid = persona["syntheticMid"]
        pid = persona["personaId"]
        display_name = persona["displayName"]
        first_name = display_name.split()[0] if display_name else mid

        snap = portfolios_by_mid.get(mid, {"cashCents": 0, "equityCents": 0, "fixedIncomeCents": 0})
        cash_cents = int(snap.get("cashCents", 0))
        equity_cents = int(snap.get("equityCents", 0))
        fixed_income_cents = int(snap.get("fixedIncomeCents", 0))

        bal = balances_by_mid.get(mid, {})
        goal = goals_by_mid.get(mid)
        goal_target_cents = int(goal["targetCents"]) if goal else 0
        goal_saved_cents = int(goal["history"][-1]["savedCents"]) if (goal and goal.get("history")) else 0

        ret_accounts = RAW_RETIREMENT.get(mid, [])
        missing_ben_ids = [a["id"] for a in ret_accounts if a.get("beneficiary") is None]

        customers[mid] = {
            "mid": mid,
            "personaId": pid,
            "source": "fixture",
            "firstName": first_name,
            "displayName": display_name,
            "fundingStatus": persona.get("accountFundingStatus", "funded"),
            "beneficiaryStatus": persona.get("beneficiaryStatus", "missing" if missing_ben_ids else "on_file"),
            "cashCents": cash_cents,
            "equityCents": equity_cents,
            "fixedIncomeCents": fixed_income_cents,
            "totalPortfolioCents": cash_cents + equity_cents + fixed_income_cents,
            "availableBalance": bal.get("available", f"{cash_cents / 100:.2f}"),
            "currentBalance": bal.get("current", f"{(cash_cents + 25000) / 100:.2f}"),
            "goalTargetCents": goal_target_cents,
            "goalSavedCents": goal_saved_cents,
            "retirementAccounts": ret_accounts,
            "missingBeneficiaryAccounts": missing_ben_ids,
            "propensityScores": dict(propensity_defaults.get(pid, {})),
        }
    return customers


FIXTURE_CUSTOMERS: dict[str, dict[str, Any]] = _build_fixture_customers()
CUSTOM_CUSTOMERS: dict[str, dict[str, Any]] = {}


def resolve_customer_by_mid(mid: str) -> dict[str, Any]:
    """
    Resolve rich customer facts for ANY MID:
    1. Custom runtime override (`PUT /customers/{mid}`)
    2. Built-in fixture customer (`DEMO-MID-1001`, `DEMO-MID-1002`, `DEMO-MID-1003`)
    3. Deterministic hash-derived customer profile so every unique MID returns distinct,
       consistent balances, portfolio, goal progress, funding & beneficiary status, and scores.
    """
    normalized = mid.strip()
    if normalized in CUSTOM_CUSTOMERS:
        return copy.deepcopy(CUSTOM_CUSTOMERS[normalized])
    if normalized in FIXTURE_CUSTOMERS:
        return copy.deepcopy(FIXTURE_CUSTOMERS[normalized])

    digest = hashlib.sha256(normalized.encode("utf-8")).digest()
    seed_a, seed_b, seed_c, seed_d = digest[0], digest[1], digest[2], digest[3]
    is_unfunded = (seed_a % 5) == 0
    has_missing_ben = (seed_b % 2) == 0 and not is_unfunded

    cash_usd = 0 if is_unfunded else (3_000 + (seed_a * 125))
    equity_usd = 0 if is_unfunded else (12_000 + (seed_b * 350))
    fixed_usd = 0 if is_unfunded else (4_000 + (seed_c * 150))
    cash_cents = cash_usd * 100
    equity_cents = equity_usd * 100
    fixed_cents = fixed_usd * 100

    goal_target_usd = 35_000 + (seed_d % 6) * 10_000
    goal_saved_usd = 0 if is_unfunded else int(goal_target_usd * (0.25 + (seed_c % 60) / 100))

    ira_id = f"RET-{1000 + (seed_a * 29) % 8999}"
    ret_accounts = (
        []
        if is_unfunded
        else [
            {"id": ira_id, "label": "Rollover IRA", "beneficiary": None if has_missing_ben else "Primary On File"},
        ]
    )
    missing_ben_ids = [ira_id] if has_missing_ben else []
    suffix = normalized.split("-")[-1] or normalized

    return {
        "mid": normalized,
        "personaId": f"mid-{normalized.lower()}",
        "source": "derived_from_mid",
        "firstName": f"Member {suffix}",
        "displayName": f"Member {normalized}",
        "fundingStatus": "unfunded" if is_unfunded else "funded",
        "beneficiaryStatus": "missing" if has_missing_ben else "on_file",
        "cashCents": cash_cents,
        "equityCents": equity_cents,
        "fixedIncomeCents": fixed_cents,
        "totalPortfolioCents": cash_cents + equity_cents + fixed_cents,
        "availableBalance": f"{cash_usd:.2f}",
        "currentBalance": f"{(cash_usd + (0 if is_unfunded else 250)):.2f}",
        "goalTargetCents": goal_target_usd * 100,
        "goalSavedCents": goal_saved_usd * 100,
        "retirementAccounts": ret_accounts,
        "missingBeneficiaryAccounts": missing_ben_ids,
        "propensityScores": {
            "balance": round(0.45 + (seed_a % 50) / 100, 2),
            "portsum": round(0.40 + (seed_b % 55) / 100, 2),
            "learning": round(0.86 if has_missing_ben else 0.35 + (seed_c % 40) / 100, 2),
            "goals": round(0.40 + (seed_d % 50) / 100, 2),
            "next-step": round(0.95 if is_unfunded else 0.50 + (seed_a % 35) / 100, 2),
            "app-home": round(0.50 + (seed_b % 40) / 100, 2),
            "address-update": round(0.30 + (seed_c % 45) / 100, 2),
        },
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
    customer: dict[str, Any],
    context_id: str,
    account_id: Optional[str],
    effective_cash_cents: int,
) -> Optional[dict[str, Any]]:
    """
    Python TS Treatment Resolver:
    Hydrates approved base treatment templates with MID-specific customer values
    (name, MID, balances, portfolio total, goal progress, and retirement account).
    """
    base = CONTENT_BY_ID.get(content_id)
    if not base:
        return None
    entry = copy.deepcopy(base)
    first = customer["firstName"]
    mid = customer["mid"]
    cash_usd = effective_cash_cents // 100
    total_usd = (effective_cash_cents + customer["equityCents"] + customer["fixedIncomeCents"]) // 100
    entry["sourceLabel"] = f"Python FastAPI TS Resolver ({mid})"

    if content_id == "beneficiary_update":
        missing_accounts = [
            a for a in customer.get("retirementAccounts", [])
            if a.get("beneficiary") is None and (not account_id or a["id"] == account_id)
        ]
        target_acct = missing_accounts[0] if missing_accounts else None
        acct_label = (
            f" {target_acct['label']} ({target_acct['id']})"
            if target_acct
            else (f" ({account_id})" if account_id else "")
        )
        entry["title"] = f"Update beneficiaries · {first} ({mid})"
        entry["body"] = (
            f"{first}, Treatment Selector detected no primary beneficiary on{acct_label}. "
            "Review and designate your beneficiary to keep your estate plan up to date."
        )
    elif content_id == "fund_account":
        entry["title"] = f"Fund your account · {first} ({mid})"
        entry["body"] = (
            f"{first}, your brokerage account ({mid}) is currently unfunded ($0 cash). "
            "Preview funding methods and start a guided first deposit right in chat."
        )
    elif content_id == "cash_sweep_offer":
        entry["title"] = f"Put ${cash_usd:,} idle cash to work · {first}"
        entry["body"] = (
            f"{first} ({mid}), you hold ${cash_usd:,} in cash reserves (above the $10,000 threshold). "
            "Explore automated treasury and money-market options tailored to your liquidity goal."
        )
    elif content_id == "portfolio_summary":
        eq_usd = customer["equityCents"] // 100
        fi_usd = customer["fixedIncomeCents"] // 100
        entry["title"] = f"Portfolio summary · {first} (${total_usd:,})"
        entry["body"] = (
            f"{first} ({mid}): Total portfolio ${total_usd:,} — "
            f"Equities ${eq_usd:,}, Fixed Income ${fi_usd:,}, Cash ${cash_usd:,}."
        )
    elif content_id in ("home_down_payment_progress", "home_buying_goal"):
        saved_usd = customer["goalSavedCents"] // 100
        target_usd = max(customer["goalTargetCents"] // 100, 1)
        pct = round((saved_usd / target_usd) * 100)
        entry["title"] = f"Home goal progress · {first} ({pct}% funded)"
        entry["body"] = (
            f"{first} ({mid}): ${saved_usd:,} saved toward your ${target_usd:,} down-payment target "
            f"(${max(target_usd - saved_usd, 0):,} remaining)."
        )
    elif content_id == "available_balance":
        entry["title"] = f"Available balance · {first} (${customer['availableBalance']})"
        entry["body"] = f"{first} ({mid}): Available balance is ${customer['availableBalance']} (cash reserves ${cash_usd:,})."
    elif content_id == "current_balance":
        entry["title"] = f"Current balance · {first} (${customer['currentBalance']})"
        entry["body"] = f"{first} ({mid}): Current balance is ${customer['currentBalance']}."
    else:
        entry["description"] = f"[Python TS Resolver · {mid} · {context_id}] {entry['description']}"

    return entry


class CustomerOverrideRequest(BaseModel):
    displayName: Optional[str] = None
    firstName: Optional[str] = None
    fundingStatus: Optional[Literal["funded", "unfunded"]] = None
    beneficiaryStatus: Optional[Literal["missing", "on_file"]] = None
    cashCents: Optional[int] = None
    equityCents: Optional[int] = None
    fixedIncomeCents: Optional[int] = None
    goalTargetCents: Optional[int] = None
    goalSavedCents: Optional[int] = None
    missingBeneficiaryAccounts: Optional[list[str]] = None
    propensityScores: Optional[dict[str, float]] = None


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
    title="Python FastAPI · MID-Driven Treatment Selector & Treatment Resolver Mock",
    version="1.2.0",
    description=(
        "External Python microservice mimicking Treatment Selector (TS) + Treatment Resolver. "
        "Resolves live customer facts, balances, goals, rules, propensity, and copy dynamically by MID."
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
        "knownMids": sorted(set(FIXTURE_CUSTOMERS.keys()) | set(CUSTOM_CUSTOMERS.keys())),
        "callCounts": CALL_COUNTS,
        "recordedOutcomes": len(OUTCOMES),
        "activeSuppressions": sum(1 for o in OUTCOMES if o["suppressed"]),
    }


@app.get("/customers")
def list_customers() -> dict[str, Any]:
    all_mids = sorted(set(FIXTURE_CUSTOMERS.keys()) | set(CUSTOM_CUSTOMERS.keys()))
    return {"count": len(all_mids), "customers": [resolve_customer_by_mid(m) for m in all_mids]}


@app.get("/customers/{mid}")
def get_customer(mid: str) -> dict[str, Any]:
    return resolve_customer_by_mid(mid)


@app.put("/customers/{mid}")
def upsert_customer(mid: str, req: CustomerOverrideRequest) -> dict[str, Any]:
    current = resolve_customer_by_mid(mid)
    patch = req.model_dump(exclude_none=True)
    current.update(patch)
    current["mid"] = mid.strip()
    current["source"] = "custom_override"
    if "displayName" in patch and "firstName" not in patch:
        current["firstName"] = current["displayName"].split()[0]
    current["totalPortfolioCents"] = (
        int(current["cashCents"]) + int(current["equityCents"]) + int(current["fixedIncomeCents"])
    )
    if "missingBeneficiaryAccounts" in patch:
        current["beneficiaryStatus"] = "missing" if current["missingBeneficiaryAccounts"] else "on_file"
    CUSTOM_CUSTOMERS[current["mid"]] = current
    record_call(f"PUT /customers/{mid}", patch, f"Updated MID {mid} profile override")
    return current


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
        customer = resolve_customer_by_mid(mid)
        filtered = []
        for c in active:
            cid = c["contextId"]
            base_ids = BASE_BY_CONTEXT.get(cid, [])
            if base_ids and all(find_suppression(mid, cid, tid) is not None for tid in base_ids):
                continue
            filtered.append(c)
        active = filtered
        record_call(
            "GET /contexts",
            {"mid": mid, "fundingStatus": customer["fundingStatus"]},
            f"Returned {len(active)} active topics for {mid} ({customer['displayName']})",
        )
    else:
        record_call("GET /contexts", {}, f"Returned {len(active)} active topics")
    return {
        "schemaVersion": RAW_CONTEXTS["schemaVersion"],
        "catalogVersion": RAW_CONTEXTS["catalogVersion"],
        "contexts": active,
    }


@app.post("/scores")
def score_contexts(req: ScoresRequest) -> dict[str, Any]:
    CALL_COUNTS["scores"] += 1
    customer = resolve_customer_by_mid(req.mid)
    mid_scores = customer.get("propensityScores", {})

    # Check scenario-specific propensity overrides from fixtures/propensity.json
    scenario_override = None
    if req.scenarioId:
        for ov in RAW_PROPENSITY.get("overrides", []):
            if ov.get("personaId") == customer["personaId"] and ov.get("scenarioId") == req.scenarioId:
                scenario_override = ov.get("scores")
                break

    if scenario_override is None and req.scenarioId == "propensity-unavailable":
        record_call("POST /scores", req.model_dump(), f"Propensity unavailable for {req.mid} ({req.scenarioId})")
        return {
            "version": RAW_PROPENSITY.get("version", "fastapi-ts-1.2"),
            "classification": "synthetic_advisory",
            "status": "unavailable",
            "scores": [],
        }

    scores = []
    for cid in req.contextIds:
        if isinstance(scenario_override, dict) and cid in scenario_override:
            score = scenario_override[cid]
        elif cid in mid_scores:
            score = mid_scores[cid]
        elif cid == "next-step" and customer["fundingStatus"] == "unfunded":
            score = 0.95
        elif cid == "learning" and customer["missingBeneficiaryAccounts"]:
            score = 0.88
        else:
            score = 0.50
        scores.append({"contextId": cid, "score": score})

    record_call(
        "POST /scores",
        req.model_dump(),
        f"Scored {len(scores)} topics for {req.mid} ({customer['displayName']})",
    )
    return {
        "version": RAW_PROPENSITY.get("version", "fastapi-ts-1.2"),
        "classification": "synthetic_advisory",
        "status": "available",
        "scores": scores,
    }


@app.post("/session/bootstrap")
def session_bootstrap(req: SessionBootstrapRequest) -> dict[str, Any]:
    """Steps 4-6 collapsed into one MID-driven session-start call."""
    started = time.time()
    CALL_COUNTS["bootstrap"] += 1
    customer = resolve_customer_by_mid(req.mid)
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
        f"MID={req.mid} ({customer['displayName']}) -> {len(context_ids)} topics, {len(pending['contentIds'])} pending ({elapsed_ms}ms)",
    )
    return {
        "mid": req.mid,
        "collapsed": True,
        "elapsedMs": elapsed_ms,
        "decisionId": pending["decisionId"],
        "ttlSeconds": pending["ttlSeconds"],
        "expiresAt": pending["expiresAt"],
        "customerFacts": pending["customerFacts"],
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


@app.post("/select")
def select_treatments(req: SelectRequest) -> dict[str, Any]:
    CALL_COUNTS["select"] += 1
    customer = resolve_customer_by_mid(req.mid)
    effective_funding = req.fundingStatus or customer["fundingStatus"]
    cash_cents = req.overrideCashCents if req.overrideCashCents is not None else int(customer["cashCents"])
    missing_ben_set = set(customer.get("missingBeneficiaryAccounts", []))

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

        # 2. Evaluate MID-specific CCRE eligibility rules
        if cid == "fund_account":
            if effective_funding == "unfunded":
                eligible_ids.append(cid)
                ccre_results.append(
                    {
                        "name": "Unfunded Account Funding Rule (Python TS)",
                        "contentId": cid,
                        "outcome": "matched",
                        "reason": f"MID {req.mid}: account.funding_status == unfunded",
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
                        "reason": f"MID {req.mid}: account is already funded",
                    }
                )
        elif cid == "beneficiary_update":
            needs_ben = (req.accountId in missing_ben_set) if req.accountId else bool(missing_ben_set)
            if needs_ben:
                eligible_ids.append(cid)
                ccre_results.append(
                    {
                        "name": "Missing Beneficiary Rule (Python TS)",
                        "contentId": cid,
                        "outcome": "matched",
                        "reason": f"MID {req.mid}: missing beneficiary on {req.accountId or ', '.join(sorted(missing_ben_set))}",
                    }
                )
            else:
                ccre_results.append(
                    {
                        "name": "Missing Beneficiary Rule (Python TS)",
                        "contentId": cid,
                        "outcome": "excluded",
                        "reason": f"MID {req.mid}: beneficiary on file (or no retirement accounts)",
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
                        "reason": f"MID {req.mid}: cash ${cash_cents // 100:,} > $10,000 threshold",
                        "cashAboveCents": 10_000_00,
                    }
                )
            else:
                ccre_results.append(
                    {
                        "name": "High Cash Reserve Rule (Python TS)",
                        "contentId": cid,
                        "outcome": "excluded",
                        "reason": f"MID {req.mid}: cash ${cash_cents // 100:,} <= $10,000 threshold",
                    }
                )
        else:
            eligible_ids.append(cid)
            ccre_results.append(
                {
                    "name": "Default Eligibility (Python TS)",
                    "contentId": cid,
                    "outcome": "matched",
                    "reason": f"MID {req.mid}: eligible in context '{req.context}'",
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
                    "reason": f"MID {req.mid}: suppressed promotional treatment due to empathy/hardship signal",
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
    if req.context == "goals" or "home_down_payment_progress" in eligible_ids:
        allowed_tools.extend(["goal.progress.read@1.0.0", "goal.savings.preview@1.0.0"])
    if req.context == "learning" or "beneficiary_update" in eligible_ids:
        allowed_tools.append("retirement.accounts.read@1.0.0")
    if ("fund_account" in eligible_ids or workflow_recs) and not suppress_promos:
        allowed_tools.extend(["account.funding.options.read@1.0.0", "account.funding.status.read@1.0.0", "account.funding.preview@1.0.0"])

    directives: list[str] = [f"resolved_for_mid:{req.mid}", f"customer_source:{customer['source']}"]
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
        if (entry := enrich_content_entry(cid, customer, req.context, req.accountId, cash_cents)) is not None
    ]

    portfolio_snapshot = {
        "asOf": RAW_PORTFOLIOS.get("asOf", "2026-11-22T00:00:00Z"),
        "currency": RAW_PORTFOLIOS.get("currency", "USD"),
        "cashCents": cash_cents,
        "equityCents": int(customer["equityCents"]),
        "fixedIncomeCents": int(customer["fixedIncomeCents"]),
    }

    customer_facts = {
        "mid": customer["mid"],
        "displayName": customer["displayName"],
        "source": customer["source"],
        "fundingStatus": effective_funding,
        "beneficiaryStatus": customer["beneficiaryStatus"],
        "cashUsd": cash_cents // 100,
        "totalPortfolioUsd": (cash_cents + int(customer["equityCents"]) + int(customer["fixedIncomeCents"])) // 100,
        "goalSavedUsd": int(customer["goalSavedCents"]) // 100,
        "goalTargetUsd": int(customer["goalTargetCents"]) // 100,
        "missingBeneficiaryAccounts": sorted(missing_ben_set),
    }

    record_call(
        "POST /select",
        req.model_dump(),
        f"MID={req.mid} ({customer['displayName']}) ctx={req.context} dec={decision_id} -> {eligible_ids}",
    )

    return {
        "decisionId": decision_id,
        "ttlSeconds": DEFAULT_TTL_SECONDS,
        "expiresAt": expires_at,
        "allowedTools": allowed_tools,
        "directives": directives,
        "arbitratedRecommendations": arbitrated,
        "customerFacts": customer_facts,
        "contentIds": eligible_ids,
        "ccre": {
            "beforeRules": base_ids,
            "results": ccre_results,
        },
        "portfolio": portfolio_snapshot,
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
        f"Recorded '{req.event}' for MID={req.mid} treatment={req.treatmentId} (suppressed={entry['suppressed']})",
    )
    return entry


if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("TS_MOCK_HOST", "127.0.0.1")
    port = int(os.environ.get("TS_MOCK_PORT", "8090"))
    uvicorn.run(app, host=host, port=port, log_level="info")
