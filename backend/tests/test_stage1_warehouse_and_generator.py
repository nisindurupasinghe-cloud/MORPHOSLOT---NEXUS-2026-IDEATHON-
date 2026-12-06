"""Stage 1 verification tests: ~8,000 m² warehouse graph, Zs locks, and generator."""

from __future__ import annotations

import networkx as nx

from app.config import GeneratorConfig, WarehouseLayoutConfig
from app.generate import generate_synthetic_scenario
from app.schemas import ORDER_LINES_COLUMNS, SKU_MASTER_COLUMNS, SLOT_MASTER_COLUMNS
from app.warehouse_graph import build_warehouse_model, is_slot_compatible


def test_warehouse_graph_geometry_and_connectivity() -> None:
    layout = WarehouseLayoutConfig()
    model = build_warehouse_model(layout=layout)

    assert layout.width_m * layout.depth_m == 8000.0
    assert nx.is_connected(model.graph)
    assert model.dock_node == "DOCK"
    assert len(model.bay_nodes) == 240  # 20 aisles * 12 bay-access nodes
    assert len(model.slots_df) == 4320  # 240 * 18 slots
    assert len(model.family_blocks) == 25
    assert all(len(bays) > 0 for bays in model.family_blocks.values())
    assert all(d["length_m"] > 0 for _, _, d in model.graph.edges(data=True))


def test_blocked_aisle_remains_connected_and_flags_edges() -> None:
    model = build_warehouse_model(blocked_aisles=(5,))
    assert nx.is_connected(model.graph)
    aisle5_edges = [
        d for _, _, d in model.graph.edges(data=True) if d.get("aisle_num") == 5
    ]
    assert len(aisle5_edges) > 0
    assert all(d["blocked"] is True for d in aisle5_edges)


def test_synthetic_generator_schemas_and_zone_compatibility() -> None:
    gen_cfg = GeneratorConfig(
        num_skus=4000,
        num_nights=10,
        orders_per_night=80,
        missing_id_rate=0.10,
        seed=123,
    )
    scenario = generate_synthetic_scenario(gen_cfg=gen_cfg)

    assert list(scenario.sku_master.columns) == SKU_MASTER_COLUMNS
    assert list(scenario.slot_master.columns) == SLOT_MASTER_COLUMNS
    assert list(scenario.order_lines.columns) == ORDER_LINES_COLUMNS

    assert len(scenario.sku_master) == 4000
    assert scenario.sku_master["family_id"].nunique() == 25
    assert set(scenario.order_lines["shift_id"].unique()) == {1, 2, 3}

    # Verify every assigned SKU sits in a strictly compatible Zs slot with unique occupancy
    occupied = scenario.slot_master[scenario.slot_master["current_sku_id"] != ""]
    assert len(occupied) == 4000
    assert occupied["current_sku_id"].nunique() == 4000

    sku_lookup = scenario.sku_master.set_index("sku_id").to_dict("index")
    for _, slot in occupied.iterrows():
        sku = sku_lookup[slot["current_sku_id"]]
        assert is_slot_compatible(
            sku["temp_zone"],
            float(sku["unit_volume_m3"]),
            float(sku["unit_weight_kg"]),
            slot["zone_type"],
            float(slot["max_volume_m3"]),
            float(slot["max_weight_kg"]),
        )


def test_missing_id_noise_and_seasonal_rotation() -> None:
    gen_cfg = GeneratorConfig(
        num_skus=600,
        num_nights=20,
        seasonal_flip_night=10,
        orders_per_night=120,
        missing_id_rate=0.15,
        seed=7,
    )
    scenario = generate_synthetic_scenario(gen_cfg=gen_cfg)
    ol = scenario.order_lines

    bad_mask = (ol["sku_id"] == "") | (ol["sku_id"] == "UNKNOWN-SCAN") | (
        ol["scan_slot_id"] == "AMBIGUOUS-BAY"
    )
    observed_rate = float(bad_mask.mean())
    assert 0.11 <= observed_rate <= 0.19

    # Check seasonal rotation: odd-family demand dominates early, even-family surges late
    valid_ol = ol[~bad_mask].merge(
        scenario.sku_master[["sku_id", "family_id"]], on="sku_id", how="left"
    )
    valid_ol["is_even_fam"] = valid_ol["family_id"].str[1:].astype(int) % 2 == 0
    early_even_share = valid_ol[valid_ol["night_day"] <= 4]["is_even_fam"].mean()
    late_even_share = valid_ol[valid_ol["night_day"] >= 16]["is_even_fam"].mean()
    assert late_even_share > early_even_share + 0.15
