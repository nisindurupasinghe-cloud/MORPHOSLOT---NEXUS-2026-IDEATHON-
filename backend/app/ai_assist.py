"""Bounded Operator-Edge AI, Statistical Surge Detection, and Deterministic Quarantine Assist.

Architectural boundary ("Right Tool for Each Layer"):
- Human-Solver Boundary: Optional Gemini API (via `google-genai`) translates
  natural-language shift instructions into strictly validated Pydantic solver
  parameter diffs (Propose -> Confirm -> Run) and KPI-grounded shift briefs.
  Always guarded by a 5-second timeout and deterministic offline fallback.
- Proactive Lag Mitigation: Pure NumPy/pandas rolling z-score + EWMA surge
  detector over nightly family demand W_c(t). Zero LLM, zero API risk.
- Dirty Barcode Hygiene: Pure deterministic foreign-key cross-reference against
  slot_master.csv (+ edit-distance candidate fallback). Explicitly zero LLM on
  SKU/slot IDs to guarantee zero hallucination risk.

Core solver modules (physarum.py, allocator.py, ingest.py, generate.py) remain
100% untouched.
"""

from __future__ import annotations

import concurrent.futures
import difflib
import os
from pathlib import Path
import re
import time
from typing import Any, Dict, List, Literal, Optional, Set, Tuple, Type, TypeVar

import numpy as np
import pandas as pd
from pydantic import BaseModel, Field

from .ingest import IngestedBatch
from .schemas import (
    ORDER_LINES_COLUMNS,
    IngestionSummary,
    QuarantineRecord,
    SlottingMove,
)

TModel = TypeVar("TModel", bound=BaseModel)

DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
FALLBACK_GEMINI_MODELS = ("gemini-3.5-flash-lite", "gemini-3.8-flash")
GEMINI_TIMEOUT_SECONDS = 5.0
KEY_COOLDOWN_SECONDS = 60.0

_KEY_COOLDOWN_UNTIL: Dict[int, float] = {}


def _load_local_dotenv() -> None:
    """Load local gitignored .env files without overriding existing env vars.

    Skipped during pytest so unit tests never accidentally hit live keys.
    """
    if "PYTEST_CURRENT_TEST" in os.environ:
        return
    repo_root = Path(__file__).resolve().parents[2]
    backend_root = Path(__file__).resolve().parents[1]
    for env_path in (repo_root / ".env", backend_root / ".env"):
        if not env_path.is_file():
            continue
        try:
            for raw_line in env_path.read_text(encoding="utf-8").splitlines():
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                key = k.strip()
                val = v.strip().strip('"').strip("'")
                if key and val:
                    os.environ.setdefault(key, val)
        except OSError:
            continue


_load_local_dotenv()

# Read-only semantic category map aligned with GeneratorConfig:
# F01-F05: CHILLED, F06-F20: AMBIENT standard, F21-F25: AMBIENT heavy/bulk.
FAMILY_CATALOG: Dict[str, Dict[str, Any]] = {
    "F01": {
        "label": "Chilled Dairy & Milk",
        "zone": "CHILLED",
        "keywords": ["dairy", "milk", "yogurt", "yoghurt", "cheese", "curd", "butter"],
    },
    "F02": {
        "label": "Fresh Produce & Greens",
        "zone": "CHILLED",
        "keywords": ["produce", "vegetables", "vegetable", "fruits", "fruit", "greens", "fresh"],
    },
    "F03": {
        "label": "Cold Beverages & Juices",
        "zone": "CHILLED",
        "keywords": ["cold drinks", "cold beverage", "cold beverages", "juice", "juices", "iced", "chilled drinks", "soft drinks"],
    },
    "F04": {
        "label": "Chilled Meats & Seafood",
        "zone": "CHILLED",
        "keywords": ["meat", "meats", "chicken", "poultry", "seafood", "fish"],
    },
    "F05": {
        "label": "Bakery & Short-Shelf Deli",
        "zone": "CHILLED",
        "keywords": ["bakery", "deli", "bread", "cake", "cakes", "pastry", "pastries", "sweets"],
    },
    "F06": {
        "label": "Rice, Grains & Staples",
        "zone": "AMBIENT",
        "keywords": ["rice", "grains", "grain", "flour", "staples", "dhal", "lentils"],
    },
    "F07": {
        "label": "Cooking Oils & Spices",
        "zone": "AMBIENT",
        "keywords": ["cooking oil", "oil", "oils", "spices", "spice", "coconut oil", "curry", "condiments"],
    },
    "F08": {
        "label": "Packaged Snacks & Biscuits",
        "zone": "AMBIENT",
        "keywords": ["snacks", "snack", "biscuits", "biscuit", "crackers", "chips", "confectionery"],
    },
    "F09": {
        "label": "Tea, Coffee & Dry Beverages",
        "zone": "AMBIENT",
        "keywords": ["tea", "coffee", "milo", "dry beverages", "dry drinks"],
    },
    "F10": {
        "label": "Canned & Preserved Foods",
        "zone": "AMBIENT",
        "keywords": ["canned", "tinned", "preserved", "noodles", "sauces", "sauce"],
    },
    "F11": {
        "label": "Personal Care & Toiletries",
        "zone": "AMBIENT",
        "keywords": ["personal care", "soap", "shampoo", "toiletries", "hygiene"],
    },
    "F12": {
        "label": "Household Cleaning & Laundry",
        "zone": "AMBIENT",
        "keywords": ["cleaning", "detergent", "detergents", "laundry", "household", "bleach"],
    },
    "F13": {
        "label": "Baby Care & Nutrition",
        "zone": "AMBIENT",
        "keywords": ["baby", "diapers", "diaper", "formula", "infant"],
    },
    "F14": {
        "label": "Paper Goods & Disposables",
        "zone": "AMBIENT",
        "keywords": ["paper", "tissues", "tissue", "napkins", "disposables"],
    },
    "F15": {
        "label": "Breakfast Cereals & Spreads",
        "zone": "AMBIENT",
        "keywords": ["cereal", "cereals", "oats", "jam", "spreads", "breakfast"],
    },
    "F16": {
        "label": "Health & OTC Wellness",
        "zone": "AMBIENT",
        "keywords": ["health", "otc", "wellness", "vitamins", "vitamin"],
    },
    "F17": {
        "label": "Pet Food & Supplies",
        "zone": "AMBIENT",
        "keywords": ["pet", "pets", "dog", "cat", "pet food"],
    },
    "F18": {
        "label": "Seasonal & Festival Packs",
        "zone": "AMBIENT",
        "keywords": ["festival", "festive", "avurudu", "hamper", "hampers", "gift", "seasonal", "vesak", "christmas"],
    },
    "F19": {
        "label": "Home & Kitchen Essentials",
        "zone": "AMBIENT",
        "keywords": ["kitchen", "utensils", "home", "plasticware"],
    },
    "F20": {
        "label": "Stationery & General Merch",
        "zone": "AMBIENT",
        "keywords": ["stationery", "school", "office", "general merch"],
    },
    "F21": {
        "label": "Bulk Bottled Water & Cases",
        "zone": "AMBIENT_BULK",
        "keywords": ["bottled water", "water", "bulk beverages", "cases"],
    },
    "F22": {
        "label": "Bulk Sugar, Flour & Sacks",
        "zone": "AMBIENT_BULK",
        "keywords": ["bulk sugar", "sugar", "bulk flour", "sacks", "wholesale"],
    },
    "F23": {
        "label": "Bulk Detergents & Drums",
        "zone": "AMBIENT_BULK",
        "keywords": ["bulk detergent", "drums", "industrial"],
    },
    "F24": {
        "label": "Hardware & Heavy Cartons",
        "zone": "AMBIENT_BULK",
        "keywords": ["hardware", "heavy", "cartons", "bulk"],
    },
    "F25": {
        "label": "Bulk Agro & Multi-Pack Cases",
        "zone": "AMBIENT_BULK",
        "keywords": ["agro", "multipack", "pallets", "bulk packs"],
    },
}

VALID_FAMILIES: Set[str] = set(FAMILY_CATALOG.keys())


# ---------------------------------------------------------------------------
# Environment Helpers (Up to 3+ Key Failover Pool)
# ---------------------------------------------------------------------------


def _is_placeholder_key(val: str) -> bool:
    low = val.lower()
    return (
        not val
        or val.upper().startswith("PASTE_")
        or low in ("your_key_here", "your-api-key", "changeme", "replace_me")
    )


def _get_gemini_api_keys() -> List[str]:
    """Collect deduplicated Gemini API keys from env vars (never printed/logged)."""
    candidates: List[str] = []
    for var_name in ("GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3"):
        val = os.environ.get(var_name, "").strip()
        if val:
            candidates.append(val)
    extra = os.environ.get("GEMINI_API_KEYS", "").strip()
    if extra:
        for item in extra.split(","):
            val = item.strip()
            if val:
                candidates.append(val)

    deduped: List[str] = []
    for key in candidates:
        if not _is_placeholder_key(key) and key not in deduped:
            deduped.append(key)
    return deduped


def reset_key_cooldowns() -> None:
    """Clear per-key cooldown state (used by tests and diagnostics)."""
    _KEY_COOLDOWN_UNTIL.clear()


def is_gemini_configured() -> bool:
    """Return True iff at least one non-placeholder Gemini API key is configured."""
    return len(_get_gemini_api_keys()) > 0


def get_gemini_key_count() -> int:
    """Return count of configured non-placeholder Gemini API keys."""
    return len(_get_gemini_api_keys())


def get_default_gemini_model() -> str:
    """Return configured GEMINI_MODEL or verified default Flash-Lite model."""
    return os.environ.get("GEMINI_MODEL", "").strip() or DEFAULT_GEMINI_MODEL


def _candidate_models() -> List[str]:
    ordered = [get_default_gemini_model(), *FALLBACK_GEMINI_MODELS]
    deduped: List[str] = []
    for m in ordered:
        if m and m not in deduped:
            deduped.append(m)
    return deduped


def _sanitize_error(msg: str, keys: List[str]) -> str:
    out = msg
    for k in keys:
        if k and len(k) >= 6:
            out = out.replace(k, "[REDACTED]")
    return out[:140]


def _is_key_failover_error(err_text: str) -> bool:
    up = err_text.upper()
    return any(
        tok in up
        for tok in (
            "429",
            "RESOURCE_EXHAUSTED",
            "QUOTA",
            "API_KEY_INVALID",
            "PERMISSION_DENIED",
            "403",
            "401",
            "RATE LIMIT",
        )
    ) or ("INVALID_ARGUMENT" in up and "KEY" in up)


def _is_model_not_found_error(err_text: str) -> bool:
    up = err_text.upper()
    return "404" in up or "NOT_FOUND" in up


# ---------------------------------------------------------------------------
# Pydantic Schemas
# ---------------------------------------------------------------------------


class PromoFamilyOverride(BaseModel):
    """Structured family promo multiplier override (schema-safe for Gemini)."""

    family_id: str = Field(description="Family ID in F01..F25")
    multiplier: float = Field(description="Demand multiplier beta in [1.0, 5.0]")


class CopilotParamPatch(BaseModel):
    """Strict validated diff proposed from a natural-language shift command."""

    move_budget: Optional[int] = Field(
        default=None, description="Nightly relocation move cap M (5..60)."
    )
    move_cadence: Optional[Literal["daily", "twice_weekly", "weekly"]] = Field(
        default=None, description="Physical relocation cadence."
    )
    demand_multiplier: Optional[float] = Field(
        default=None, description="Global demand surge multiplier (0.5..2.5)."
    )
    blocked_aisles: Optional[List[int]] = Field(
        default=None, description="Aisle numbers (1..20) to block."
    )
    unblock_aisles: Optional[List[int]] = Field(
        default=None, description="Aisle numbers (1..20) to reopen."
    )
    clear_all_blocked_aisles: bool = Field(
        default=False, description="True to reopen all blocked aisles."
    )
    promo_family_overrides: List[PromoFamilyOverride] = Field(
        default_factory=list,
        description="Per-family beta multipliers for families in F01..F25.",
    )
    clear_promos: bool = Field(
        default=False, description="True to clear existing family promo boosts."
    )
    horizon_nights: Optional[int] = Field(
        default=None, description="Horizon hysteresis nights H (1..30)."
    )
    move_cost_lambda: Optional[float] = Field(
        default=None, description="Relocation move cost lambda (0..50)."
    )
    hysteresis_epsilon: Optional[float] = Field(
        default=None, description="Hysteresis buffer epsilon (0..20)."
    )
    missing_id_rate: Optional[float] = Field(
        default=None, description="Simulated bad barcode noise rate (0.0..0.35)."
    )
    reasoning: str = Field(
        default="", description="Concise one-sentence summary of proposed changes."
    )


class CopilotCommandRequest(BaseModel):
    command: str = Field(min_length=1, max_length=600)
    current_params: Dict[str, Any] = Field(default_factory=dict)


class ParamDiffChip(BaseModel):
    field: str
    label: str
    before: str
    after: str
    tone: Literal["teal", "amber", "red", "zinc"]


class CopilotParseResponse(BaseModel):
    engine: Literal["gemini_api", "offline_fallback"]
    model_used: Optional[str] = None
    fallback_reason: Optional[str] = None
    latency_ms: float
    reasoning: str
    changes: List[ParamDiffChip]
    proposed_params: Dict[str, Any]
    warnings: List[str] = Field(default_factory=list)


class ShiftBriefRequest(BaseModel):
    session_id: str


class ShiftBriefSchema(BaseModel):
    headline: str = Field(description="Crisp 1-line shift summary headline.")
    bullets: List[str] = Field(
        description="Exactly 3 concise operational bullets using only provided numbers."
    )
    watchout: str = Field(
        description="One operational caution/risk note grounded in the provided metrics."
    )


class ShiftBriefResponse(BaseModel):
    engine: Literal["gemini_api", "offline_fallback"]
    model_used: Optional[str] = None
    fallback_reason: Optional[str] = None
    latency_ms: float
    headline: str
    bullets: List[str]
    watchout: str
    grounded_metrics: Dict[str, Any]


class SurgeAlert(BaseModel):
    family_id: str
    family_label: str
    temp_zone: str
    recent_picks_per_night: float
    baseline_picks_per_night: float
    ewma_picks_per_night: float
    pct_change: float
    z_score: float
    suggested_beta: float
    severity: Literal["high", "moderate"]
    already_boosted: bool


class SurgeAlertsResponse(BaseModel):
    session_id: str
    target_night: int
    method: str = "rolling_zscore_ewma_deterministic"
    llm_used: bool = False
    window_recent_nights: int
    window_baseline_nights: int
    alerts: List[SurgeAlert]
    note: str


class QuarantineTriageRequest(BaseModel):
    session_id: str
    max_rows: int = Field(default=50, ge=1, le=200)


class QuarantineTriageItem(BaseModel):
    row_index: int
    order_id: str
    night_day: int
    shift_id: int
    reason: str
    raw_sku_id: str
    raw_slot_id: str
    resolvable: bool
    resolution_method: Literal[
        "SLOT_MASTER_EXACT_JOIN",
        "SKU_MASTER_SLOT_LOOKUP",
        "EDIT_DISTANCE_CANDIDATE",
        "UNRESOLVABLE_MANUAL_AUDIT",
    ]
    confidence: float
    suggested_sku_id: Optional[str] = None
    suggested_slot_id: Optional[str] = None
    evidence: str


class QuarantineTriageResponse(BaseModel):
    session_id: str
    llm_used: bool = False
    total_quarantined: int
    exact_match_count: int
    fuzzy_candidate_count: int
    manual_audit_count: int
    method_breakdown: Dict[str, int]
    items: List[QuarantineTriageItem]
    note: str


class ApplyQuarantineRequest(BaseModel):
    session_id: str
    approved_row_indices: List[int] = Field(default_factory=list)
    approve_all_exact: bool = False


# ---------------------------------------------------------------------------
# Gemini Structured Output Wrapper (5s Timeout + Graceful Fallback)
# ---------------------------------------------------------------------------


def _call_gemini_structured(
    prompt: str,
    system_instruction: str,
    schema_cls: Type[TModel],
    timeout_s: float = GEMINI_TIMEOUT_SECONDS,
) -> Tuple[Optional[TModel], Optional[str], Optional[str]]:
    """Call Gemini API with strict Pydantic JSON schema, 3-key failover, and hard timeout.

    Returns (parsed_obj, model_used, fallback_reason). Never raises or leaks keys.
    """
    keys = _get_gemini_api_keys()
    if not keys:
        return None, None, "GEMINI_API_KEY not configured"

    try:
        from google import genai
        from google.genai import types
    except Exception as exc:
        return None, None, f"google-genai unavailable: {type(exc).__name__}"

    now_mono = time.monotonic()
    indexed_keys = list(enumerate(keys))
    fresh_keys = [
        (idx, k) for idx, k in indexed_keys if _KEY_COOLDOWN_UNTIL.get(idx, 0.0) <= now_mono
    ]
    cooling_keys = sorted(
        [(idx, k) for idx, k in indexed_keys if _KEY_COOLDOWN_UNTIL.get(idx, 0.0) > now_mono],
        key=lambda item: _KEY_COOLDOWN_UNTIL.get(item[0], 0.0),
    )
    ordered_keys = fresh_keys + cooling_keys

    deadline = now_mono + timeout_s
    last_err = "Unknown Gemini error"

    for key_idx, api_key in ordered_keys:
        if deadline - time.monotonic() <= 0.25:
            last_err = f"TimeoutError: exceeded {timeout_s:.1f}s budget"
            break

        for model_name in _candidate_models():
            remaining = deadline - time.monotonic()
            if remaining <= 0.25:
                last_err = f"TimeoutError: exceeded {timeout_s:.1f}s budget"
                break

            def _invoke(
                target_key: str = api_key,
                target_model: str = model_name,
            ) -> TModel:
                # Gemini API rejects manual server deadlines < 10s (HTTP 400).
                # Client-side ThreadPoolExecutor enforces the strict 5.0s fallback timeout.
                http_opts = None
                try:
                    http_opts = types.HttpOptions(timeout=10000)
                except Exception:
                    http_opts = None
                client = (
                    genai.Client(api_key=target_key, http_options=http_opts)
                    if http_opts is not None
                    else genai.Client(api_key=target_key)
                )
                try:
                    cfg = types.GenerateContentConfig(
                        system_instruction=system_instruction,
                        temperature=0.0,
                        response_mime_type="application/json",
                        response_schema=schema_cls,
                    )
                    resp = client.models.generate_content(
                        model=target_model,
                        contents=prompt,
                        config=cfg,
                    )
                    if getattr(resp, "parsed", None) is not None and isinstance(
                        resp.parsed, schema_cls
                    ):
                        return resp.parsed
                    raw_text = getattr(resp, "text", None)
                    if not raw_text:
                        raise ValueError("Empty response from Gemini API")
                    return schema_cls.model_validate_json(raw_text)
                finally:
                    close_fn = getattr(client, "close", None)
                    if callable(close_fn):
                        try:
                            close_fn()
                        except Exception:
                            pass

            executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)
            future = executor.submit(_invoke)
            try:
                parsed = future.result(timeout=remaining)
                _KEY_COOLDOWN_UNTIL.pop(key_idx, None)
                return parsed, model_name, None
            except concurrent.futures.TimeoutError:
                future.cancel()
                last_err = f"TimeoutError: Gemini exceeded {timeout_s:.1f}s timeout (key #{key_idx + 1})"
                break
            except Exception as exc:
                err_str = f"{type(exc).__name__}: {exc}"
                safe_err = _sanitize_error(err_str, keys)
                last_err = f"key #{key_idx + 1}: {safe_err}"
                if _is_key_failover_error(err_str):
                    _KEY_COOLDOWN_UNTIL[key_idx] = time.monotonic() + KEY_COOLDOWN_SECONDS
                    break  # Fail over immediately to next API key
                if _is_model_not_found_error(err_str):
                    continue  # Try next model on same key
                # For other transient errors, try next key immediately
                break
            finally:
                executor.shutdown(wait=False, cancel_futures=True)

    return None, None, last_err


# ---------------------------------------------------------------------------
# Deterministic Offline Supervisor Command Parser
# ---------------------------------------------------------------------------


def _extract_multiplier(text: str, default: float = 1.5) -> float:
    """Extract a percentage surge (+50%) or factor (2x) from a text snippet."""
    m_pct = re.search(r"([+]?\s*\d{1,3})\s*%\s*(?:surge|rush|boost|up|more|increase)?", text)
    if m_pct:
        pct = float(m_pct.group(1).replace(" ", "").replace("+", ""))
        return round(max(1.0, min(5.0, 1.0 + pct / 100.0)), 2)

    m_mult = re.search(r"(\d+(?:\.\d+)?)\s*[x×]", text)
    if m_mult:
        val = float(m_mult.group(1))
        return round(max(1.0, min(5.0, val)), 2)

    return default


def _parse_aisle_numbers(snippet: str) -> List[int]:
    """Parse aisle integers in 1..20 from patterns like 'aisles 6 and 12' or 'A10'."""
    nums: List[int] = []
    for match in re.finditer(r"\b(?:aisles?|a)\s*#?\s*((?:\d{1,2}(?:\s*(?:,|and|&)\s*)?)+)", snippet):
        for d in re.findall(r"\d{1,2}", match.group(1)):
            n = int(d)
            if 1 <= n <= 20 and n not in nums:
                nums.append(n)
    return nums


def _parse_command_offline(command: str) -> CopilotParamPatch:
    """Deterministic regex + semantic keyword fallback parser for shift orders."""
    raw = command.strip()
    low = raw.lower()
    clauses = [c.strip() for c in re.split(r"[,;\n]+|\bthen\b", low) if c.strip()]

    move_budget: Optional[int] = None
    move_cadence: Optional[Literal["daily", "twice_weekly", "weekly"]] = None
    demand_multiplier: Optional[float] = None
    blocked_aisles: List[int] = []
    unblock_aisles: List[int] = []
    clear_all_blocked = False
    clear_promos = False
    missing_id_rate: Optional[float] = None
    horizon_nights: Optional[int] = None
    move_cost_lambda: Optional[float] = None
    hysteresis_epsilon: Optional[float] = None
    promo_map: Dict[str, float] = {}
    notes: List[str] = []

    # Global clear flags
    if re.search(r"\b(clear|reset|remove)\b.{0,20}\b(promo|promos|boost|boosts|multiplier|multipliers)\b", low):
        clear_promos = True
        notes.append("clear promos")
    if re.search(r"\b(clear|reopen|unblock|reset)\b.{0,15}\ball\b.{0,15}\baisles?\b", low):
        clear_all_blocked = True
        notes.append("reopen all aisles")

    # Cadence
    if re.search(r"\b(twice[\s-]?weekly|2\s*[x×]\s*/?\s*w(?:eek|k)?)\b", low):
        move_cadence = "twice_weekly"
        notes.append("cadence twice_weekly")
    elif re.search(r"\bweekly\b", low):
        move_cadence = "weekly"
        notes.append("cadence weekly")
    elif re.search(r"\bdaily\b", low):
        move_cadence = "daily"
        notes.append("cadence daily")

    # Move budget
    m_budget = (
        re.search(r"\b(?:cap|limit|max|budget|under|at most)\s*(?:moves?\s*)?(?:at|to|of|=)?\s*(\d{1,3})\s*(?:moves?)?", low)
        or re.search(r"\b(\d{1,3})\s*moves?\s*(?:max|cap|limit|budget)?\b", low)
        or re.search(r"\bm\s*=\s*(\d{1,3})\b", low)
    )
    if m_budget:
        move_budget = int(m_budget.group(1))
        notes.append(f"move_budget={move_budget}")
    elif re.search(r"\b(short[\s-]?staffed|low labor|reduced crew|lean crew|fewer workers)\b", low):
        move_budget = 12
        notes.append("short-staffed -> move_budget=12")

    # Horizon / lambda / epsilon
    m_h = re.search(r"\bhorizon\s*(?:h\s*)?(?:=|to|at)?\s*(\d{1,2})\s*(?:d|days?|nights?)?\b", low)
    if m_h:
        horizon_nights = int(m_h.group(1))
        notes.append(f"horizon_nights={horizon_nights}")

    m_lam = re.search(r"\b(?:lambda|move\s*cost)\s*(?:=|to|at)?\s*(\d+(?:\.\d+)?)\b", low)
    if m_lam:
        move_cost_lambda = float(m_lam.group(1))
        notes.append(f"lambda={move_cost_lambda}")

    m_eps = re.search(r"\b(?:epsilon|hysteresis)\s*(?:=|to|at)?\s*(\d+(?:\.\d+)?)\b", low)
    if m_eps:
        hysteresis_epsilon = float(m_eps.group(1))
        notes.append(f"epsilon={hysteresis_epsilon}")

    # Bad barcode / missing ID rate
    m_bad = re.search(
        r"(\d{1,2})\s*%\s*(?:bad|missing|corrupt|unresolved)\s*(?:barcodes?|scans?|ids?|rows?)?",
        low,
    ) or re.search(
        r"(?:bad|missing|unresolved)\s*(?:barcodes?|scans?|id\s*rate|rate)?\s*(?:to|at|=)?\s*(\d{1,2})\s*%",
        low,
    )
    if m_bad:
        missing_id_rate = round(float(m_bad.group(1)) / 100.0, 3)
        notes.append(f"missing_id_rate={missing_id_rate}")

    # Clause-level parsing prevents cross-clause bleeding of multipliers / aisles
    generic_seasonal_kw = {"festival", "festive", "avurudu", "seasonal", "vesak", "christmas"}

    for clause in clauses:
        # Unblock vs block aisles
        clause_aisles = _parse_aisle_numbers(clause)
        if clause_aisles:
            is_unblock = bool(re.search(r"\b(unblock|reopen|open|clear|fixed|restored|back online|available)\b", clause))
            is_block = bool(
                re.search(
                    r"\b(block|blocked|close|closed|down|forklift|obstruct|blocked|spill|maintenance|repair|congested|shut|broken|out of service)\b",
                    clause,
                )
            )
            if is_unblock and not re.search(r"\bnot\s+open\b", clause):
                for a in clause_aisles:
                    if a not in unblock_aisles:
                        unblock_aisles.append(a)
                notes.append(f"reopen aisles {clause_aisles}")
            elif is_block or re.search(r"\baisles?\b", clause):
                for a in clause_aisles:
                    if a not in blocked_aisles:
                        blocked_aisles.append(a)
                notes.append(f"block aisles {clause_aisles}")

        # Skip promo extraction if this clause is only about missing barcodes / move cap
        clause_has_bad_barcode = bool(re.search(r"\b(bad|missing|unresolved)\s*(?:barcodes?|scans?|ids?)\b", clause))
        clause_has_global = bool(re.search(r"\b(global|overall|total|facility|warehouse[\s-]?wide|all orders)\b", clause))

        if clause_has_global and not clause_has_bad_barcode:
            mult = _extract_multiplier(clause, default=1.3)
            demand_multiplier = mult
            notes.append(f"global demand_multiplier={mult}")
            continue

        # Explicit family IDs (e.g., F06 2x, F01 +50%)
        explicit_fams = re.findall(r"\bf(0[1-9]|1[0-9]|2[0-5])\b", clause)
        if explicit_fams:
            mult = _extract_multiplier(clause, default=1.5)
            for num in explicit_fams:
                fid = f"F{num}"
                promo_map[fid] = mult
            notes.append(f"promo {explicit_fams} -> {mult}x")
            continue

        # "all chilled +40%" shortcut
        if re.search(r"\ball\s+(?:chilled|cold|perishable)\b", clause):
            mult = _extract_multiplier(clause, default=1.4)
            for fid in ("F01", "F02", "F03", "F04", "F05"):
                promo_map[fid] = mult
            notes.append(f"all chilled -> {mult}x")
            continue

        # Semantic category matches within clause (skip pure aisle/budget clauses)
        if clause_has_bad_barcode:
            continue

        specific_matches: List[str] = []
        seasonal_matches: List[str] = []
        for fid, info in FAMILY_CATALOG.items():
            for kw in info["keywords"]:
                pattern = rf"\b{re.escape(kw)}\b"
                if re.search(pattern, clause):
                    if kw in generic_seasonal_kw:
                        if fid not in seasonal_matches:
                            seasonal_matches.append(fid)
                    else:
                        if fid not in specific_matches:
                            specific_matches.append(fid)
                    break

        # If a specific category (e.g., "dairy") appears in "avurudu dairy rush +50%",
        # prioritize the specific family rather than spuriously boosting F18 as well.
        matched_fids = specific_matches if specific_matches else seasonal_matches
        if matched_fids:
            mult = _extract_multiplier(clause, default=1.5)
            for fid in matched_fids:
                promo_map[fid] = mult
            notes.append(f"semantic promo {matched_fids} -> {mult}x")

    # Fallback global surge check if no families matched and text says "surge +30%"
    if (
        demand_multiplier is None
        and not promo_map
        and not missing_id_rate
        and re.search(r"\b(surge|spike|rush|peak|volume)\b", low)
    ):
        mult = _extract_multiplier(low, default=1.3)
        if mult > 1.0:
            demand_multiplier = mult
            notes.append(f"inferred global demand_multiplier={mult}")

    reasoning = (
        "Offline deterministic parse: " + ", ".join(notes) + "."
        if notes
        else "No actionable solver parameter changes detected in command."
    )

    return CopilotParamPatch(
        move_budget=move_budget,
        move_cadence=move_cadence,
        demand_multiplier=demand_multiplier,
        blocked_aisles=blocked_aisles or None,
        unblock_aisles=unblock_aisles or None,
        clear_all_blocked_aisles=clear_all_blocked,
        promo_family_overrides=[
            PromoFamilyOverride(family_id=fid, multiplier=val)
            for fid, val in sorted(promo_map.items())
        ],
        clear_promos=clear_promos,
        horizon_nights=horizon_nights,
        move_cost_lambda=move_cost_lambda,
        hysteresis_epsilon=hysteresis_epsilon,
        missing_id_rate=missing_id_rate,
        reasoning=reasoning,
    )


# ---------------------------------------------------------------------------
# Strict Parameter Clamping & Diff Builder
# ---------------------------------------------------------------------------


def _clamp_int(val: int, lo: int, hi: int, name: str, warnings: List[str]) -> int:
    if val < lo:
        warnings.append(f"{name} clamped from {val} to minimum {lo}.")
        return lo
    if val > hi:
        warnings.append(f"{name} clamped from {val} to maximum {hi}.")
        return hi
    return val


def _clamp_float(val: float, lo: float, hi: float, name: str, warnings: List[str]) -> float:
    if val < lo:
        warnings.append(f"{name} clamped from {val:.2f} to minimum {lo:.2f}.")
        return lo
    if val > hi:
        warnings.append(f"{name} clamped from {val:.2f} to maximum {hi:.2f}.")
        return hi
    return val


def _apply_and_diff_patch(
    patch: CopilotParamPatch,
    current_params: Dict[str, Any],
) -> Tuple[Dict[str, Any], List[ParamDiffChip], List[str]]:
    """Apply strictly validated/clamped patch onto a copy of current_params."""
    proposed: Dict[str, Any] = dict(current_params)
    prev_blocked = sorted(
        {int(a) for a in (current_params.get("blocked_aisles") or []) if 1 <= int(a) <= 20}
    )
    prev_promos: Dict[str, float] = {
        str(k).upper(): float(v)
        for k, v in (current_params.get("promo_family_multipliers") or {}).items()
        if str(k).upper() in VALID_FAMILIES and float(v) > 1.0
    }

    changes: List[ParamDiffChip] = []
    warnings: List[str] = []

    if patch.move_budget is not None:
        nb = _clamp_int(int(patch.move_budget), 5, 60, "move_budget", warnings)
        old_b = int(current_params.get("move_budget", 25))
        proposed["move_budget"] = nb
        if nb != old_b:
            changes.append(
                ParamDiffChip(
                    field="move_budget",
                    label="Move Budget M",
                    before=str(old_b),
                    after=str(nb),
                    tone="teal",
                )
            )

    if patch.move_cadence is not None:
        old_c = str(current_params.get("move_cadence", "daily"))
        proposed["move_cadence"] = patch.move_cadence
        if patch.move_cadence != old_c:
            changes.append(
                ParamDiffChip(
                    field="move_cadence",
                    label="Cadence",
                    before=old_c,
                    after=patch.move_cadence,
                    tone="zinc",
                )
            )

    if patch.demand_multiplier is not None:
        nd = round(_clamp_float(float(patch.demand_multiplier), 0.5, 2.5, "demand_multiplier", warnings), 2)
        old_d = float(current_params.get("demand_multiplier", 1.0))
        proposed["demand_multiplier"] = nd
        if abs(nd - old_d) > 1e-6:
            changes.append(
                ParamDiffChip(
                    field="demand_multiplier",
                    label="Demand Surge",
                    before=f"{old_d:.2f}×",
                    after=f"{nd:.2f}×",
                    tone="amber" if nd > old_d else "teal",
                )
            )

    if patch.missing_id_rate is not None:
        nr = round(_clamp_float(float(patch.missing_id_rate), 0.0, 0.35, "missing_id_rate", warnings), 3)
        old_r = float(current_params.get("missing_id_rate", 0.03))
        proposed["missing_id_rate"] = nr
        if abs(nr - old_r) > 1e-6:
            changes.append(
                ParamDiffChip(
                    field="missing_id_rate",
                    label="Bad Barcodes",
                    before=f"{round(old_r * 100)}%",
                    after=f"{round(nr * 100)}%",
                    tone="amber",
                )
            )

    if patch.horizon_nights is not None:
        nh = _clamp_int(int(patch.horizon_nights), 1, 30, "horizon_nights", warnings)
        old_h = int(current_params.get("horizon_nights", 7))
        proposed["horizon_nights"] = nh
        if nh != old_h:
            changes.append(
                ParamDiffChip(
                    field="horizon_nights",
                    label="Horizon H",
                    before=f"{old_h}d",
                    after=f"{nh}d",
                    tone="zinc",
                )
            )

    if patch.move_cost_lambda is not None:
        nl = round(_clamp_float(float(patch.move_cost_lambda), 0.0, 50.0, "move_cost_lambda", warnings), 2)
        old_l = float(current_params.get("move_cost_lambda", 4.0))
        proposed["move_cost_lambda"] = nl
        if abs(nl - old_l) > 1e-6:
            changes.append(
                ParamDiffChip(
                    field="move_cost_lambda",
                    label="Move Cost λ",
                    before=f"{old_l:.1f}",
                    after=f"{nl:.1f}",
                    tone="zinc",
                )
            )

    if patch.hysteresis_epsilon is not None:
        ne = round(_clamp_float(float(patch.hysteresis_epsilon), 0.0, 20.0, "hysteresis_epsilon", warnings), 2)
        old_e = float(current_params.get("hysteresis_epsilon", 1.5))
        proposed["hysteresis_epsilon"] = ne
        if abs(ne - old_e) > 1e-6:
            changes.append(
                ParamDiffChip(
                    field="hysteresis_epsilon",
                    label="Hysteresis ε",
                    before=f"{old_e:.1f}",
                    after=f"{ne:.1f}",
                    tone="zinc",
                )
            )

    # Blocked aisles
    next_blocked_set = set() if patch.clear_all_blocked_aisles else set(prev_blocked)
    if patch.blocked_aisles:
        for a in patch.blocked_aisles:
            ai = int(a)
            if 1 <= ai <= 20:
                next_blocked_set.add(ai)
            else:
                warnings.append(f"Ignored invalid aisle number {a} (valid: 1..20).")
    if patch.unblock_aisles:
        for a in patch.unblock_aisles:
            next_blocked_set.discard(int(a))
    next_blocked = sorted(next_blocked_set)
    proposed["blocked_aisles"] = next_blocked
    if next_blocked != prev_blocked:
        added = sorted(set(next_blocked) - set(prev_blocked))
        removed = sorted(set(prev_blocked) - set(next_blocked))
        if added:
            changes.append(
                ParamDiffChip(
                    field="blocked_aisles",
                    label="Block Aisles",
                    before=", ".join(f"A{a:02d}" for a in prev_blocked) or "None",
                    after=", ".join(f"A{a:02d}" for a in added),
                    tone="red",
                )
            )
        if removed:
            changes.append(
                ParamDiffChip(
                    field="blocked_aisles",
                    label="Reopen Aisles",
                    before=", ".join(f"A{a:02d}" for a in removed),
                    after="Open",
                    tone="teal",
                )
            )

    # Family promo multipliers
    next_promos: Dict[str, float] = {} if patch.clear_promos else dict(prev_promos)
    for ovr in patch.promo_family_overrides:
        fid = ovr.family_id.strip().upper()
        if fid not in VALID_FAMILIES:
            warnings.append(f"Ignored unknown family_id '{ovr.family_id}' (valid: F01..F25).")
            continue
        mult = round(_clamp_float(float(ovr.multiplier), 1.0, 5.0, f"promo[{fid}]", warnings), 2)
        if mult <= 1.0:
            next_promos.pop(fid, None)
        else:
            next_promos[fid] = mult
    proposed["promo_family_multipliers"] = next_promos
    if next_promos != prev_promos:
        if patch.clear_promos and not next_promos and prev_promos:
            changes.append(
                ParamDiffChip(
                    field="promo_family_multipliers",
                    label="Promo Boosts",
                    before=", ".join(f"{k} {v:g}×" for k, v in sorted(prev_promos.items())),
                    after="Cleared",
                    tone="zinc",
                )
            )
        else:
            for fid, mult in sorted(next_promos.items()):
                old_m = prev_promos.get(fid, 1.0)
                if abs(mult - old_m) > 1e-6:
                    fam_label = FAMILY_CATALOG[fid]["label"]
                    changes.append(
                        ParamDiffChip(
                            field="promo_family_multipliers",
                            label=f"{fid} · {fam_label}",
                            before=f"β={old_m:g}×",
                            after=f"β={mult:g}×",
                            tone="amber",
                        )
                    )

    return proposed, changes, warnings


# ---------------------------------------------------------------------------
# Public Copilot Functions
# ---------------------------------------------------------------------------


def parse_supervisor_command(
    command: str,
    current_params: Dict[str, Any],
) -> CopilotParseResponse:
    """Translate a natural-language shift command into a validated parameter diff."""
    t0 = time.perf_counter()

    catalog_summary = "\n".join(
        f"- {fid} ({info['zone']}): {info['label']}"
        for fid, info in FAMILY_CATALOG.items()
    )
    system_instruction = (
        "You are MORPHOSLOT's bounded warehouse Supervisor Copilot. "
        "Translate natural-language shift orders into ONLY the structured parameter patch schema. "
        "Never invent family IDs outside F01..F25 or aisle numbers outside 1..20. "
        "For festival + specific product phrases like 'Avurudu dairy rush +50%', map to the specific "
        "category (F01=1.5) rather than unrelated categories. "
        "Leave fields null/empty if the command does not mention them."
    )
    prompt = (
        f"Available product families:\n{catalog_summary}\n\n"
        f"Current active parameters (anonymized):\n"
        f"- move_budget: {current_params.get('move_budget', 25)}\n"
        f"- move_cadence: {current_params.get('move_cadence', 'daily')}\n"
        f"- demand_multiplier: {current_params.get('demand_multiplier', 1.0)}\n"
        f"- blocked_aisles: {current_params.get('blocked_aisles', [])}\n"
        f"- promo_family_multipliers: {current_params.get('promo_family_multipliers', {})}\n"
        f"- missing_id_rate: {current_params.get('missing_id_rate', 0.03)}\n\n"
        f"Supervisor command: {command.strip()}"
    )

    parsed_patch, model_used, fallback_reason = _call_gemini_structured(
        prompt=prompt,
        system_instruction=system_instruction,
        schema_cls=CopilotParamPatch,
    )

    if parsed_patch is not None:
        engine: Literal["gemini_api", "offline_fallback"] = "gemini_api"
        patch = parsed_patch
    else:
        engine = "offline_fallback"
        patch = _parse_command_offline(command)

    proposed, changes, warnings = _apply_and_diff_patch(patch, current_params)
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)

    return CopilotParseResponse(
        engine=engine,
        model_used=model_used,
        fallback_reason=fallback_reason,
        latency_ms=elapsed_ms,
        reasoning=patch.reasoning or "Proposed solver parameter updates validated against schema.",
        changes=changes,
        proposed_params=proposed,
        warnings=warnings,
    )


def _build_offline_shift_brief(grounded: Dict[str, Any]) -> ShiftBriefSchema:
    night = grounded["target_night"]
    d_before = grounded["mean_pick_distance_before_m"]
    d_after = grounded["mean_pick_distance_after_m"]
    delta_before = grounded["distance_reduction_vs_before_pct"]
    d_coi = grounded["mean_pick_distance_coi_m"]
    delta_coi = grounded["distance_reduction_vs_coi_pct"]
    moves_used = grounded["moves_used"]
    move_budget = grounded["move_budget"]
    approved_cnt = grounded["approved_move_count"]
    rejected_cnt = grounded["rejected_move_count"]
    swaps = grounded["swap_count"]
    singles = grounded["single_move_count"]
    viol = grounded["zone_violations"]
    gini_after = grounded["aisle_traffic_gini_after"]
    gini_coi = grounded["aisle_traffic_gini_coi"]
    perish_before = grounded["perishable_golden_before_pct"]
    perish_after = grounded["perishable_golden_after_pct"]
    blocked = grounded["blocked_aisles"]
    promos = grounded["promo_family_multipliers"]
    quarantined = grounded["quarantined_rows"]

    direction = "cut" if delta_before >= 0 else "increased"
    headline = (
        f"Night {night} Plan: {d_after:.1f} m/order ({abs(delta_before):.2f}% {direction} vs. pre-slot), "
        f"{moves_used}/{move_budget} moves, {viol} zone violations."
    )

    bullet1 = (
        f"Walk distance moved from {d_before:.1f} m to {d_after:.1f} m/order "
        f"({delta_before:+.2f}% reduction vs. before; {delta_coi:+.2f}% vs. COI baseline at {d_coi:.1f} m)."
    )
    bullet2 = (
        f"Execution plan schedules {approved_cnt} approved actions "
        f"({swaps} swaps, {singles} single moves; {moves_used}/{move_budget} budget used) "
        f"with {viol} thermal/weight zone violations."
    )
    bullet3 = (
        f"Perishable golden-zone share shifted {perish_before:.1f}% → {perish_after:.1f}% "
        f"with aisle traffic Gini at {gini_after:.3f} (COI: {gini_coi:.3f})."
    )

    cautions: List[str] = []
    if blocked:
        aisle_str = ", ".join(f"A{a:02d}" for a in blocked)
        cautions.append(
            f"Blocked aisle(s) {aisle_str} active—recovery gains typically materialize over subsequent cycles."
        )
    if quarantined > 0:
        cautions.append(
            f"{quarantined} barcode scan rows remain quarantined (run deterministic Cross-Reference Assist before acting)."
        )
    if rejected_cnt > 0:
        cautions.append(f"{rejected_cnt} proposed move(s) are currently held by supervisor override.")
    if promos:
        promo_str = ", ".join(f"{k} ({v:g}×)" for k, v in sorted(promos.items()))
        cautions.append(f"Promo pre-warm active on {promo_str}.")
    watchout = " ".join(cautions) if cautions else "All safety locks and move caps satisfied; ready for supervisor export."

    return ShiftBriefSchema(
        headline=headline,
        bullets=[bullet1, bullet2, bullet3],
        watchout=watchout,
    )


def generate_shift_brief(
    session_id: str,
    target_night: int,
    kpis_before: Dict[str, Any],
    kpis_after: Dict[str, Any],
    baseline_coi: Dict[str, Any],
    moves: List[SlottingMove],
    blocked_aisles: Tuple[int, ...],
    promo_multipliers: Dict[str, float],
    quarantined_rows: int,
) -> ShiftBriefResponse:
    """Generate a concise shift handoff brief grounded strictly in session KPIs."""
    t0 = time.perf_counter()

    approved = [m for m in moves if m.approved]
    rejected = [m for m in moves if not m.approved]
    swaps = sum(1 for m in approved if m.action_type == "PAIRWISE_SWAP")
    singles = sum(1 for m in approved if m.action_type == "SINGLE_MOVE")

    top_moves = [
        {
            "sku_id": m.sku_id,
            "action_type": m.action_type,
            "from_slot_id": m.from_slot_id,
            "to_slot_id": m.to_slot_id,
            "projected_horizon_saving": round(float(m.projected_horizon_saving), 2),
        }
        for m in sorted(approved, key=lambda x: -x.projected_horizon_saving)[:3]
    ]

    # Strictly anonymized aggregate metrics — zero worker IDs or PII
    grounded: Dict[str, Any] = {
        "target_night": int(target_night),
        "mean_pick_distance_before_m": round(float(kpis_before.get("mean_pick_distance_m", 0.0)), 2),
        "mean_pick_distance_after_m": round(float(kpis_after.get("mean_pick_distance_m", 0.0)), 2),
        "distance_reduction_vs_before_pct": round(float(kpis_after.get("distance_reduction_vs_before_pct", 0.0)), 2),
        "mean_pick_distance_coi_m": round(float(baseline_coi.get("mean_pick_distance_m", 0.0)), 2),
        "distance_reduction_vs_coi_pct": round(float(kpis_after.get("distance_reduction_vs_coi_pct", 0.0)), 2),
        "aisle_traffic_gini_after": round(float(kpis_after.get("aisle_traffic_gini", 0.0)), 4),
        "aisle_traffic_gini_coi": round(float(baseline_coi.get("aisle_traffic_gini", 0.0)), 4),
        "perishable_golden_before_pct": round(float(kpis_before.get("perishable_golden_share_pct", 0.0)), 2),
        "perishable_golden_after_pct": round(float(kpis_after.get("perishable_golden_share_pct", 0.0)), 2),
        "moves_used": int(kpis_after.get("moves_used", 0)),
        "move_budget": int(kpis_after.get("move_budget", 25)),
        "zone_violations": int(kpis_after.get("zone_violations", 0)),
        "approved_move_count": len(approved),
        "rejected_move_count": len(rejected),
        "swap_count": swaps,
        "single_move_count": singles,
        "blocked_aisles": list(blocked_aisles),
        "promo_family_multipliers": {str(k): float(v) for k, v in promo_multipliers.items()},
        "quarantined_rows": int(quarantined_rows),
        "top_approved_moves": top_moves,
    }

    system_instruction = (
        "You are a concise warehouse operations analyst writing a shift handoff brief. "
        "Use ONLY the exact numbers provided in the JSON payload. Never invent metrics, "
        "dollar savings, or IDs. Return a crisp headline, exactly 3 short operational bullets, "
        "and 1 honest watchout sentence mentioning blocked aisles, Gini trade-offs, or quarantined rows."
    )
    prompt = f"Grounded shift metrics (anonymized aggregates):\n{grounded}"

    parsed_brief, model_used, fallback_reason = _call_gemini_structured(
        prompt=prompt,
        system_instruction=system_instruction,
        schema_cls=ShiftBriefSchema,
    )

    if parsed_brief is not None and len(parsed_brief.bullets) >= 1:
        engine: Literal["gemini_api", "offline_fallback"] = "gemini_api"
        brief = parsed_brief
        brief.bullets = brief.bullets[:3]
    else:
        engine = "offline_fallback"
        brief = _build_offline_shift_brief(grounded)

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    return ShiftBriefResponse(
        engine=engine,
        model_used=model_used,
        fallback_reason=fallback_reason,
        latency_ms=elapsed_ms,
        headline=brief.headline,
        bullets=brief.bullets,
        watchout=brief.watchout,
        grounded_metrics=grounded,
    )


# ---------------------------------------------------------------------------
# Deterministic Statistical Early-Surge Detector (Zero LLM)
# ---------------------------------------------------------------------------


def detect_demand_surges(
    session_id: str,
    valid_order_lines: pd.DataFrame,
    sku_master: pd.DataFrame,
    target_night: int,
    active_promos: Optional[Dict[str, float]] = None,
) -> SurgeAlertsResponse:
    """Detect surging product families via rolling z-score + EWMA on W_c(t)."""
    active_promos = active_promos or {}

    if target_night < 4 or valid_order_lines.empty:
        return SurgeAlertsResponse(
            session_id=session_id,
            target_night=target_night,
            window_recent_nights=min(2, max(0, target_night)),
            window_baseline_nights=max(0, target_night - 2),
            alerts=[],
            note="Requires at least 4 nights of order history to compute rolling surge z-scores.",
        )

    sku_to_fam = dict(
        zip(
            sku_master["sku_id"].astype(str).tolist(),
            sku_master["family_id"].astype(str).tolist(),
        )
    )
    hist = valid_order_lines[
        (valid_order_lines["night_day"] >= 1)
        & (valid_order_lines["night_day"] <= target_night)
    ][["night_day", "sku_id"]].copy()
    hist["family_id"] = hist["sku_id"].astype(str).map(sku_to_fam).fillna("")
    hist = hist[hist["family_id"] != ""]

    if hist.empty:
        return SurgeAlertsResponse(
            session_id=session_id,
            target_night=target_night,
            window_recent_nights=2,
            window_baseline_nights=target_night - 2,
            alerts=[],
            note="No valid family pick history available up to target night.",
        )

    # Full nights x families matrix
    nights = list(range(1, target_night + 1))
    counts = (
        hist.groupby(["night_day", "family_id"])
        .size()
        .unstack(fill_value=0)
        .reindex(nights, fill_value=0)
    )

    recent_slice = counts.iloc[-2:]
    base_slice = counts.iloc[:-2]
    alpha = 0.3

    alerts: List[SurgeAlert] = []
    for fid in counts.columns:
        series = counts[fid].to_numpy(dtype=float)
        base_vals = base_slice[fid].to_numpy(dtype=float)
        rec_vals = recent_slice[fid].to_numpy(dtype=float)

        base_mean = float(np.mean(base_vals))
        base_std = float(np.std(base_vals, ddof=0))
        rec_mean = float(np.mean(rec_vals))

        # EWMA reference across baseline nights
        ewma = float(series[0])
        for v in series[1:-2]:
            ewma = alpha * float(v) + (1.0 - alpha) * ewma

        denom = max(base_std, 0.15 * base_mean, 1.0)
        z_score = (rec_mean - base_mean) / denom
        pct_change = 100.0 * (rec_mean - base_mean) / max(base_mean, 1.0)

        if z_score >= 1.2 and pct_change >= 20.0:
            suggested_beta = round(min(2.5, max(1.2, 1.0 + pct_change / 100.0)), 1)
            severity: Literal["high", "moderate"] = (
                "high" if (z_score >= 2.0 and pct_change >= 30.0) else "moderate"
            )
            info = FAMILY_CATALOG.get(
                str(fid), {"label": f"Family {fid}", "zone": "AMBIENT"}
            )
            alerts.append(
                SurgeAlert(
                    family_id=str(fid),
                    family_label=str(info["label"]),
                    temp_zone=str(info["zone"]),
                    recent_picks_per_night=round(rec_mean, 1),
                    baseline_picks_per_night=round(base_mean, 1),
                    ewma_picks_per_night=round(ewma, 1),
                    pct_change=round(pct_change, 1),
                    z_score=round(z_score, 2),
                    suggested_beta=suggested_beta,
                    severity=severity,
                    already_boosted=float(active_promos.get(str(fid), 1.0)) > 1.0,
                )
            )

    alerts.sort(key=lambda a: (-a.z_score, -a.pct_change))
    top_alerts = alerts[:6]
    note = (
        f"Flagged {len(top_alerts)} surging famil{'y' if len(top_alerts) == 1 else 'ies'} "
        f"(recent 2 nights vs. nights 1–{target_night - 2}; deterministic rolling z-score ≥ 1.2 & ≥ +20%)."
        if top_alerts
        else f"No families exceeded surge threshold (z ≥ 1.2 and +20%) comparing nights {target_night - 1}–{target_night} vs. 1–{target_night - 2}."
    )

    return SurgeAlertsResponse(
        session_id=session_id,
        target_night=target_night,
        window_recent_nights=2,
        window_baseline_nights=target_night - 2,
        alerts=top_alerts,
        note=note,
    )


# ---------------------------------------------------------------------------
# Deterministic Quarantine Cross-Reference Assist (Explicitly Zero LLM)
# ---------------------------------------------------------------------------


def _resolve_single_quarantine_row(
    raw_sku: str,
    raw_slot: str,
    slot_to_sku: Dict[str, str],
    sku_to_slot: Dict[str, str],
    valid_skus: Set[str],
    valid_slots: Set[str],
    sku_list: List[str],
    slot_list: List[str],
    sku_cache: Dict[str, Optional[Tuple[str, float]]],
    slot_cache: Dict[str, Optional[Tuple[str, float]]],
) -> Tuple[
    bool,
    Literal[
        "SLOT_MASTER_EXACT_JOIN",
        "SKU_MASTER_SLOT_LOOKUP",
        "EDIT_DISTANCE_CANDIDATE",
        "UNRESOLVABLE_MANUAL_AUDIT",
    ],
    float,
    Optional[str],
    Optional[str],
    str,
]:
    """Deterministically resolve a quarantined scan row using slot_master only."""
    sku_missing = raw_sku == "" or raw_sku not in valid_skus
    slot_missing = raw_slot == "" or raw_slot not in valid_slots

    # Case 1: SKU missing/unknown, exact valid slot_id present -> exact FK inverse join
    if sku_missing and not slot_missing and raw_slot in slot_to_sku:
        resolved_sku = slot_to_sku[raw_slot]
        return (
            True,
            "SLOT_MASTER_EXACT_JOIN",
            1.0,
            resolved_sku,
            raw_slot,
            f"Exact foreign-key match in slot_master.csv: {raw_slot} currently holds {resolved_sku}.",
        )

    # Case 2: Slot missing/ambiguous, exact valid sku_id present -> exact FK lookup
    if slot_missing and not sku_missing and raw_sku in sku_to_slot:
        resolved_slot = sku_to_slot[raw_sku]
        return (
            True,
            "SKU_MASTER_SLOT_LOOKUP",
            1.0,
            raw_sku,
            resolved_slot,
            f"Exact foreign-key match in slot_master.csv: {raw_sku} is assigned to {resolved_slot}.",
        )

    # Case 3: Both non-empty but one has a close typo -> bounded edit-distance candidate
    if sku_missing and raw_sku and raw_sku not in ("UNKNOWN-SCAN",):
        if raw_sku not in sku_cache:
            matches = difflib.get_close_matches(raw_sku, sku_list, n=1, cutoff=0.78)
            if matches:
                ratio = difflib.SequenceMatcher(None, raw_sku, matches[0]).ratio()
                sku_cache[raw_sku] = (matches[0], round(ratio, 3))
            else:
                sku_cache[raw_sku] = None
        hit = sku_cache[raw_sku]
        if hit is not None:
            cand_sku, ratio = hit
            cand_slot = raw_slot if not slot_missing else sku_to_slot.get(cand_sku)
            return (
                True,
                "EDIT_DISTANCE_CANDIDATE",
                ratio,
                cand_sku,
                cand_slot,
                f"Edit-distance match ({ratio:.2f}) from '{raw_sku}' to valid SKU {cand_sku}.",
            )

    if slot_missing and raw_slot and raw_slot not in ("AMBIGUOUS-BAY",):
        if raw_slot not in slot_cache:
            matches = difflib.get_close_matches(raw_slot, slot_list, n=1, cutoff=0.78)
            if matches:
                ratio = difflib.SequenceMatcher(None, raw_slot, matches[0]).ratio()
                slot_cache[raw_slot] = (matches[0], round(ratio, 3))
            else:
                slot_cache[raw_slot] = None
        hit = slot_cache[raw_slot]
        if hit is not None:
            cand_slot, ratio = hit
            cand_sku = raw_sku if not sku_missing else slot_to_sku.get(cand_slot)
            return (
                True,
                "EDIT_DISTANCE_CANDIDATE",
                ratio,
                cand_sku,
                cand_slot,
                f"Edit-distance match ({ratio:.2f}) from '{raw_slot}' to valid slot {cand_slot}.",
            )

    return (
        False,
        "UNRESOLVABLE_MANUAL_AUDIT",
        0.0,
        None,
        None,
        "No deterministic slot_master foreign-key or close edit-distance match; hold for manual audit.",
    )


def _build_master_lookups(batch: IngestedBatch):
    occupied = batch.slot_master[batch.slot_master["current_sku_id"] != ""]
    slot_to_sku = dict(
        zip(
            occupied["slot_id"].astype(str).tolist(),
            occupied["current_sku_id"].astype(str).tolist(),
        )
    )
    sku_to_slot = dict(
        zip(
            occupied["current_sku_id"].astype(str).tolist(),
            occupied["slot_id"].astype(str).tolist(),
        )
    )
    valid_skus = set(batch.sku_master["sku_id"].astype(str).tolist())
    valid_slots = set(batch.slot_master["slot_id"].astype(str).tolist())
    return slot_to_sku, sku_to_slot, valid_skus, valid_slots, sorted(valid_skus), sorted(valid_slots)


def triage_quarantine_batch(
    session_id: str,
    batch: IngestedBatch,
    max_rows: int = 50,
) -> QuarantineTriageResponse:
    """Inspect all quarantined rows via deterministic slot_master cross-referencing."""
    slot_to_sku, sku_to_slot, valid_skus, valid_slots, sku_list, slot_list = _build_master_lookups(batch)
    sku_cache: Dict[str, Optional[Tuple[str, float]]] = {}
    slot_cache: Dict[str, Optional[Tuple[str, float]]] = {}

    qdf = batch.quarantine_df
    exact_cnt = 0
    fuzzy_cnt = 0
    audit_cnt = 0
    breakdown: Dict[str, int] = {}
    items: List[QuarantineTriageItem] = []

    for row in qdf.itertuples(index=False):
        raw_sku = str(row.raw_sku_id)
        raw_slot = str(row.raw_slot_id)
        resolvable, method, conf, sug_sku, sug_slot, evidence = _resolve_single_quarantine_row(
            raw_sku=raw_sku,
            raw_slot=raw_slot,
            slot_to_sku=slot_to_sku,
            sku_to_slot=sku_to_slot,
            valid_skus=valid_skus,
            valid_slots=valid_slots,
            sku_list=sku_list,
            slot_list=slot_list,
            sku_cache=sku_cache,
            slot_cache=slot_cache,
        )
        breakdown[method] = breakdown.get(method, 0) + 1
        if method in ("SLOT_MASTER_EXACT_JOIN", "SKU_MASTER_SLOT_LOOKUP"):
            exact_cnt += 1
        elif method == "EDIT_DISTANCE_CANDIDATE":
            fuzzy_cnt += 1
        else:
            audit_cnt += 1

        if len(items) < max_rows:
            items.append(
                QuarantineTriageItem(
                    row_index=int(row.row_index),
                    order_id=str(row.order_id),
                    night_day=int(row.night_day),
                    shift_id=int(row.shift_id),
                    reason=str(row.reason),
                    raw_sku_id=raw_sku,
                    raw_slot_id=raw_slot,
                    resolvable=resolvable,
                    resolution_method=method,
                    confidence=conf,
                    suggested_sku_id=sug_sku,
                    suggested_slot_id=sug_slot,
                    evidence=evidence,
                )
            )

    total_q = len(qdf)
    note = (
        f"Deterministic cross-reference complete (Zero LLM): {exact_cnt}/{total_q} exact foreign-key matches "
        f"via slot_master.csv, {fuzzy_cnt} edit-distance candidates, {audit_cnt} held for manual audit."
    )

    return QuarantineTriageResponse(
        session_id=session_id,
        llm_used=False,
        total_quarantined=total_q,
        exact_match_count=exact_cnt,
        fuzzy_candidate_count=fuzzy_cnt,
        manual_audit_count=audit_cnt,
        method_breakdown=breakdown,
        items=items,
        note=note,
    )


def apply_verified_quarantine_resolutions(
    batch: IngestedBatch,
    approved_row_indices: Optional[List[int]] = None,
    approve_all_exact: bool = False,
) -> Tuple[IngestedBatch, int]:
    """Return a NEW IngestedBatch with supervisor-approved deterministic fixes applied.

    Never mutates the original batch DataFrames in place.
    """
    approved_set: Set[int] = set(int(i) for i in (approved_row_indices or []))
    slot_to_sku, sku_to_slot, valid_skus, valid_slots, sku_list, slot_list = _build_master_lookups(batch)
    sku_cache: Dict[str, Optional[Tuple[str, float]]] = {}
    slot_cache: Dict[str, Optional[Tuple[str, float]]] = {}

    qdf = batch.quarantine_df
    repaired_rows: List[dict] = []
    keep_mask: List[bool] = []

    for seq_idx, row in enumerate(qdf.itertuples(index=False)):
        row_idx = int(row.row_index)
        night_day = int(row.night_day)
        shift_id = int(row.shift_id)
        resolvable, method, conf, sug_sku, sug_slot, _ = _resolve_single_quarantine_row(
            raw_sku=str(row.raw_sku_id),
            raw_slot=str(row.raw_slot_id),
            slot_to_sku=slot_to_sku,
            sku_to_slot=sku_to_slot,
            valid_skus=valid_skus,
            valid_slots=valid_slots,
            sku_list=sku_list,
            slot_list=slot_list,
            sku_cache=sku_cache,
            slot_cache=slot_cache,
        )
        selected = (approve_all_exact and conf == 1.0) or (row_idx in approved_set)
        can_repair = (
            selected
            and resolvable
            and bool(sug_sku)
            and bool(sug_slot)
            and night_day >= 1
            and shift_id >= 1
        )
        if can_repair:
            repaired_rows.append(
                {
                    "order_id": str(row.order_id),
                    "line_id": 9000 + seq_idx,
                    "night_day": night_day,
                    "shift_id": shift_id,
                    "sku_id": str(sug_sku),
                    "qty": 1,
                    "scan_slot_id": str(sug_slot),
                }
            )
            keep_mask.append(False)
        else:
            keep_mask.append(True)

    resolved_count = len(repaired_rows)
    if resolved_count == 0:
        return (
            IngestedBatch(
                sku_master=batch.sku_master.copy(),
                slot_master=batch.slot_master.copy(),
                valid_order_lines=batch.valid_order_lines.copy(),
                quarantine_df=batch.quarantine_df.copy(),
                summary=batch.summary.model_copy(deep=True),
                master_warnings=list(batch.master_warnings),
            ),
            0,
        )

    repaired_df = pd.DataFrame(repaired_rows)[ORDER_LINES_COLUMNS]
    new_valid = pd.concat(
        [batch.valid_order_lines.copy(), repaired_df], ignore_index=True
    )
    new_quarantine = qdf[keep_mask].reset_index(drop=True).copy()

    sample_records = [
        QuarantineRecord(
            row_index=int(r["row_index"]),
            order_id=str(r["order_id"]),
            night_day=int(r["night_day"]),
            shift_id=int(r["shift_id"]),
            raw_sku_id=str(r["raw_sku_id"]),
            raw_slot_id=str(r["raw_slot_id"]),
            reason=str(r["reason"]),
        )
        for _, r in new_quarantine.head(50).iterrows()
    ]

    total_lines = int(batch.summary.total_order_lines)
    quarantined_cnt = len(new_quarantine)
    unresolved_rate = float(quarantined_cnt / total_lines) if total_lines > 0 else 0.0

    new_summary = IngestionSummary(
        total_order_lines=total_lines,
        valid_order_lines=len(new_valid),
        quarantined_rows=quarantined_cnt,
        unresolved_rate=round(unresolved_rate, 6),
        quarantine_sample=sample_records,
    )

    return (
        IngestedBatch(
            sku_master=batch.sku_master.copy(),
            slot_master=batch.slot_master.copy(),
            valid_order_lines=new_valid,
            quarantine_df=new_quarantine,
            summary=new_summary,
            master_warnings=list(batch.master_warnings),
        ),
        resolved_count,
    )
