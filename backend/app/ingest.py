"""Deterministic WMS CSV ingestion, validation, and ambiguous-barcode quarantine.

Joins order_lines.csv, sku_master.csv, and slot_master.csv strictly on exact
SKU and slot IDs. Ambiguous, missing, or malformed rows are routed to a
supervisor review queue rather than guessed.
"""

from __future__ import annotations

from dataclasses import dataclass
from io import BytesIO, StringIO
from typing import Dict, List, Optional, Tuple, Union

import pandas as pd

from .schemas import (
    ORDER_LINES_COLUMNS,
    SKU_MASTER_COLUMNS,
    SLOT_MASTER_COLUMNS,
    IngestionSummary,
    QuarantineRecord,
)


class SchemaValidationError(ValueError):
    """Raised when an uploaded CSV is missing required WMS columns."""


@dataclass
class IngestedBatch:
    """Result of deterministic ingestion and quarantine across order lines."""

    sku_master: pd.DataFrame
    slot_master: pd.DataFrame
    valid_order_lines: pd.DataFrame
    quarantine_df: pd.DataFrame
    summary: IngestionSummary
    master_warnings: List[str]


@dataclass
class NightDemandField:
    """Nightly promotion-adjusted SKU demand and fixed family-block bay loads."""

    night_day: int
    sku_demand_raw: Dict[str, float]
    sku_demand_eff: Dict[str, float]
    family_demand: Dict[str, float]
    bay_loads_w: Dict[str, float]
    total_effective_picks: float


def parse_csv_input(source: Union[str, bytes, BytesIO, StringIO, pd.DataFrame]) -> pd.DataFrame:
    """Parse a CSV buffer/path/bytes or copy an existing DataFrame safely."""
    if isinstance(source, pd.DataFrame):
        return source.copy()
    if isinstance(source, bytes):
        return pd.read_csv(BytesIO(source), dtype=str, keep_default_na=False)
    if isinstance(source, (BytesIO, StringIO)):
        return pd.read_csv(source, dtype=str, keep_default_na=False)
    return pd.read_csv(source, dtype=str, keep_default_na=False)


def _require_columns(df: pd.DataFrame, required: List[str], table_name: str) -> None:
    missing = [col for col in required if col not in df.columns]
    if missing:
        raise SchemaValidationError(
            f"{table_name} is missing required columns: {', '.join(missing)}"
        )


def _normalize_masters(
    sku_master: pd.DataFrame,
    slot_master: pd.DataFrame,
) -> Tuple[pd.DataFrame, pd.DataFrame, List[str]]:
    """Validate and type-normalize sku_master and slot_master tables."""
    _require_columns(sku_master, SKU_MASTER_COLUMNS, "sku_master.csv")
    _require_columns(slot_master, SLOT_MASTER_COLUMNS, "slot_master.csv")

    warnings: List[str] = []

    skus = sku_master.copy()
    skus["sku_id"] = skus["sku_id"].astype(str).str.strip()
    skus["family_id"] = skus["family_id"].astype(str).str.strip()
    skus["temp_zone"] = skus["temp_zone"].astype(str).str.strip().str.upper()
    skus["expiry_sensitive"] = (
        skus["expiry_sensitive"].astype(str).str.strip().str.lower().isin(["true", "1", "yes"])
    )
    skus["unit_volume_m3"] = pd.to_numeric(skus["unit_volume_m3"], errors="raise")
    skus["unit_weight_kg"] = pd.to_numeric(skus["unit_weight_kg"], errors="raise")
    skus["promo_beta"] = pd.to_numeric(skus["promo_beta"], errors="coerce").fillna(1.0)

    if skus["sku_id"].duplicated().any():
        dup_count = int(skus["sku_id"].duplicated().sum())
        warnings.append(f"Dropped {dup_count} duplicate sku_id rows in sku_master (kept first).")
        skus = skus.drop_duplicates(subset=["sku_id"], keep="first").reset_index(drop=True)

    slots = slot_master.copy()
    slots["slot_id"] = slots["slot_id"].astype(str).str.strip()
    slots["bay_node_id"] = slots["bay_node_id"].astype(str).str.strip()
    slots["aisle_id"] = slots["aisle_id"].astype(str).str.strip()
    slots["aisle_num"] = pd.to_numeric(slots["aisle_num"], errors="raise").astype(int)
    slots["zone_type"] = slots["zone_type"].astype(str).str.strip().str.upper()
    slots["level"] = slots["level"].astype(str).str.strip().str.upper()
    slots["x_m"] = pd.to_numeric(slots["x_m"], errors="raise")
    slots["y_m"] = pd.to_numeric(slots["y_m"], errors="raise")
    slots["max_volume_m3"] = pd.to_numeric(slots["max_volume_m3"], errors="raise")
    slots["max_weight_kg"] = pd.to_numeric(slots["max_weight_kg"], errors="raise")
    slots["current_sku_id"] = slots["current_sku_id"].astype(str).str.strip()

    if slots["slot_id"].duplicated().any():
        dup_slots = int(slots["slot_id"].duplicated().sum())
        warnings.append(f"Dropped {dup_slots} duplicate slot_id rows in slot_master (kept first).")
        slots = slots.drop_duplicates(subset=["slot_id"], keep="first").reset_index(drop=True)

    # Check if two slots claim the same occupied SKU
    occupied = slots[slots["current_sku_id"] != ""]
    dup_occ = occupied[occupied["current_sku_id"].duplicated(keep="first")]
    if not dup_occ.empty:
        warnings.append(
            f"Detected {len(dup_occ)} duplicate current_sku_id assignments in slot_master; cleared extras."
        )
        slots.loc[dup_occ.index, "current_sku_id"] = ""

    return skus, slots, warnings


def ingest_wms_tables(
    sku_master_src: Union[str, bytes, BytesIO, StringIO, pd.DataFrame],
    slot_master_src: Union[str, bytes, BytesIO, StringIO, pd.DataFrame],
    order_lines_src: Union[str, bytes, BytesIO, StringIO, pd.DataFrame],
    quarantine_sample_limit: int = 50,
) -> IngestedBatch:
    """Deterministically join WMS CSVs and quarantine missing/ambiguous order rows."""
    raw_skus = parse_csv_input(sku_master_src)
    raw_slots = parse_csv_input(slot_master_src)
    raw_orders = parse_csv_input(order_lines_src)

    _require_columns(raw_orders, ORDER_LINES_COLUMNS, "order_lines.csv")
    skus, slots, warnings = _normalize_masters(raw_skus, raw_slots)

    valid_sku_set = set(skus["sku_id"])
    valid_slot_set = set(slots["slot_id"])

    orders = raw_orders.copy()
    orders["order_id"] = orders["order_id"].astype(str).str.strip()
    orders["sku_id"] = orders["sku_id"].astype(str).str.strip()
    orders["scan_slot_id"] = orders["scan_slot_id"].astype(str).str.strip()
    orders["_night_num"] = pd.to_numeric(orders["night_day"], errors="coerce")
    orders["_shift_num"] = pd.to_numeric(orders["shift_id"], errors="coerce")
    orders["_line_num"] = pd.to_numeric(orders["line_id"], errors="coerce")
    orders["_qty_num"] = pd.to_numeric(orders["qty"], errors="coerce")

    missing_sku = orders["sku_id"] == ""
    unknown_sku = (~missing_sku) & (~orders["sku_id"].isin(valid_sku_set))
    missing_slot = orders["scan_slot_id"] == ""
    unknown_slot = (~missing_slot) & (~orders["scan_slot_id"].isin(valid_slot_set))
    bad_qty = orders["_qty_num"].isna() | (orders["_qty_num"] <= 0)
    bad_time = orders["_night_num"].isna() | orders["_shift_num"].isna() | orders["_line_num"].isna()

    reason = pd.Series("", index=orders.index, dtype=object)
    reason = reason.where(~missing_sku, "MISSING_SKU_ID")
    reason = reason.where(~((reason == "") & unknown_sku), "UNKNOWN_SKU_ID")
    reason = reason.where(~((reason == "") & missing_slot), "MISSING_SLOT_ID")
    reason = reason.where(~((reason == "") & unknown_slot), "AMBIGUOUS_OR_UNKNOWN_SLOT_ID")
    reason = reason.where(~((reason == "") & bad_qty), "INVALID_QTY")
    reason = reason.where(~((reason == "") & bad_time), "INVALID_TIME_OR_LINE_ID")

    bad_mask = reason != ""
    valid_orders = orders[~bad_mask].copy()
    valid_orders["night_day"] = valid_orders["_night_num"].astype(int)
    valid_orders["shift_id"] = valid_orders["_shift_num"].astype(int)
    valid_orders["line_id"] = valid_orders["_line_num"].astype(int)
    valid_orders["qty"] = valid_orders["_qty_num"].astype(int)
    valid_orders = valid_orders[ORDER_LINES_COLUMNS].reset_index(drop=True)

    bad_rows = orders[bad_mask].copy()
    quarantine_df = pd.DataFrame(
        {
            "row_index": bad_rows.index.astype(int),
            "order_id": bad_rows["order_id"],
            "night_day": bad_rows["_night_num"].fillna(-1).astype(int),
            "shift_id": bad_rows["_shift_num"].fillna(-1).astype(int),
            "raw_sku_id": bad_rows["sku_id"],
            "raw_slot_id": bad_rows["scan_slot_id"],
            "reason": reason[bad_mask],
        }
    ).reset_index(drop=True)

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
        for _, r in quarantine_df.head(quarantine_sample_limit).iterrows()
    ]

    total = len(orders)
    quarantined = len(quarantine_df)
    valid_count = len(valid_orders)
    unresolved_rate = float(quarantined / total) if total > 0 else 0.0

    summary = IngestionSummary(
        total_order_lines=total,
        valid_order_lines=valid_count,
        quarantined_rows=quarantined,
        unresolved_rate=round(unresolved_rate, 6),
        quarantine_sample=sample_records,
    )

    return IngestedBatch(
        sku_master=skus,
        slot_master=slots,
        valid_order_lines=valid_orders,
        quarantine_df=quarantine_df,
        summary=summary,
        master_warnings=warnings,
    )


def compute_nightly_demand(
    batch: IngestedBatch,
    family_blocks: Dict[str, List[str]],
    bay_nodes: List[str],
    night_day: int,
    promo_family_multipliers: Optional[Dict[str, float]] = None,
    window_nights: int = 1,
) -> NightDemandField:
    """Compute f_s^eff(t), W_c(t), and bay sink loads w_l(t) for night_day.

    When window_nights > 1, averages pick frequencies over [night_day - window_nights + 1, night_day]
    so supervisors can smooth noisy single-night spikes if desired (default: 1 night).
    """
    promo_family_multipliers = promo_family_multipliers or {}
    start_night = max(1, night_day - max(1, window_nights) + 1)
    ol = batch.valid_order_lines
    sub = ol[(ol["night_day"] >= start_night) & (ol["night_day"] <= night_day)]
    denom_nights = float(max(1, min(window_nights, night_day - start_night + 1)))

    # Pick demand f_s(t) = number of order-line picks per night
    pick_counts = sub.groupby("sku_id").size().to_dict() if not sub.empty else {}

    sku_demand_raw: Dict[str, float] = {}
    sku_demand_eff: Dict[str, float] = {}
    family_demand: Dict[str, float] = {fam: 0.0 for fam in family_blocks}

    for sid, fid, beta_sku_raw in zip(
        batch.sku_master["sku_id"].astype(str).tolist(),
        batch.sku_master["family_id"].astype(str).tolist(),
        batch.sku_master["promo_beta"].astype(float).tolist(),
    ):
        raw_picks = float(pick_counts.get(sid, 0)) / denom_nights
        beta_fam = float(promo_family_multipliers.get(fid, 1.0))
        eff_picks = raw_picks * beta_sku_raw * beta_fam

        sku_demand_raw[sid] = raw_picks
        sku_demand_eff[sid] = eff_picks
        if fid in family_demand:
            family_demand[fid] += eff_picks
        else:
            family_demand[fid] = eff_picks

    bay_loads_w: Dict[str, float] = {b: 0.0 for b in bay_nodes}
    for fam, w_c in family_demand.items():
        bays_c = family_blocks.get(fam, [])
        if not bays_c or w_c <= 0.0:
            continue
        share = w_c / float(len(bays_c))
        for b in bays_c:
            if b in bay_loads_w:
                bay_loads_w[b] += share

    total_eff = float(sum(sku_demand_eff.values()))
    return NightDemandField(
        night_day=night_day,
        sku_demand_raw=sku_demand_raw,
        sku_demand_eff=sku_demand_eff,
        family_demand=family_demand,
        bay_loads_w=bay_loads_w,
        total_effective_picks=total_eff,
    )
