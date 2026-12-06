"""Stage 2 verification tests: deterministic CSV ingestion, quarantine, and demand fields."""

from __future__ import annotations

import math
import pytest

from app.config import GeneratorConfig
from app.generate import generate_synthetic_scenario
from app.ingest import (
    SchemaValidationError,
    compute_nightly_demand,
    ingest_wms_tables,
)


def test_csv_bytes_ingestion_and_quarantine_isolation() -> None:
    scenario = generate_synthetic_scenario(
        GeneratorConfig(
            num_skus=400,
            num_nights=5,
            orders_per_night=60,
            missing_id_rate=0.12,
            seed=99,
        )
    )

    sku_bytes = scenario.sku_master.to_csv(index=False).encode("utf-8")
    slot_bytes = scenario.slot_master.to_csv(index=False).encode("utf-8")
    order_bytes = scenario.order_lines.to_csv(index=False).encode("utf-8")

    batch = ingest_wms_tables(sku_bytes, slot_bytes, order_bytes)

    assert batch.summary.total_order_lines == len(scenario.order_lines)
    assert (
        batch.summary.valid_order_lines + batch.summary.quarantined_rows
        == batch.summary.total_order_lines
    )
    assert batch.summary.quarantined_rows > 0
    assert 0.08 <= batch.summary.unresolved_rate <= 0.16

    # Ensure zero corrupted IDs leaked into valid_order_lines
    valid_skus = set(batch.sku_master["sku_id"])
    valid_slots = set(batch.slot_master["slot_id"])
    assert set(batch.valid_order_lines["sku_id"]).issubset(valid_skus)
    assert set(batch.valid_order_lines["scan_slot_id"]).issubset(valid_slots)
    assert len(batch.summary.quarantine_sample) > 0


def test_missing_required_columns_raises_schema_error() -> None:
    scenario = generate_synthetic_scenario(
        GeneratorConfig(num_skus=200, num_nights=2, orders_per_night=20, seed=1)
    )
    bad_orders = scenario.order_lines.drop(columns=["scan_slot_id"])

    with pytest.raises(SchemaValidationError, match="scan_slot_id"):
        ingest_wms_tables(scenario.sku_master, scenario.slot_master, bad_orders)


def test_nightly_demand_conservation_and_promo_multiplier() -> None:
    scenario = generate_synthetic_scenario(
        GeneratorConfig(
            num_skus=500,
            num_nights=4,
            orders_per_night=100,
            missing_id_rate=0.05,
            seed=11,
        )
    )
    batch = ingest_wms_tables(
        scenario.sku_master, scenario.slot_master, scenario.order_lines
    )

    base_field = compute_nightly_demand(
        batch=batch,
        family_blocks=scenario.warehouse.family_blocks,
        bay_nodes=scenario.warehouse.bay_nodes,
        night_day=3,
    )
    sum_w = sum(base_field.bay_loads_w.values())
    sum_fam = sum(base_field.family_demand.values())
    assert math.isclose(sum_w, base_field.total_effective_picks, rel_tol=1e-9, abs_tol=1e-9)
    assert math.isclose(sum_fam, base_field.total_effective_picks, rel_tol=1e-9, abs_tol=1e-9)

    promo_field = compute_nightly_demand(
        batch=batch,
        family_blocks=scenario.warehouse.family_blocks,
        bay_nodes=scenario.warehouse.bay_nodes,
        night_day=3,
        promo_family_multipliers={"F06": 2.5},
    )
    assert math.isclose(
        promo_field.family_demand["F06"],
        base_field.family_demand["F06"] * 2.5,
        rel_tol=1e-9,
        abs_tol=1e-9,
    )
    assert math.isclose(
        sum(promo_field.bay_loads_w.values()),
        promo_field.total_effective_picks,
        rel_tol=1e-9,
        abs_tol=1e-9,
    )
