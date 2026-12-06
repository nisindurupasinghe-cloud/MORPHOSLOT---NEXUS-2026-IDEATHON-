"""Stage 3 verification tests: Kirchhoff flow conservation, Zs safety, and PuLP MILP gap."""

from __future__ import annotations

from app.allocator import (
    allocate_slotting_moves,
    apply_supervisor_overrides,
    verify_layout_constraints,
    verify_subinstance_with_milp,
)
from app.config import AllocatorConfig, GeneratorConfig, PhysarumConfig
from app.generate import generate_synthetic_scenario
from app.ingest import compute_nightly_demand, ingest_wms_tables
from app.physarum import compute_slot_accessibility_costs, solve_physarum_step


def test_physarum_flow_conservation_bounds_and_ablations() -> None:
    scenario = generate_synthetic_scenario(
        GeneratorConfig(num_skus=600, num_nights=4, orders_per_night=120, seed=21)
    )
    batch = ingest_wms_tables(
        scenario.sku_master, scenario.slot_master, scenario.order_lines
    )
    demand = compute_nightly_demand(
        batch=batch,
        family_blocks=scenario.warehouse.family_blocks,
        bay_nodes=scenario.warehouse.bay_nodes,
        night_day=3,
    )

    cfg = PhysarumConfig()
    res = solve_physarum_step(
        warehouse=scenario.warehouse,
        bay_loads_w=demand.bay_loads_w,
        cfg=cfg,
        mutate_graph=False,
    )

    assert res.pressures[scenario.warehouse.dock_node] == 0.0
    assert res.flow_conservation_error < 1e-9
    assert res.q0_calibration > 0.0
    assert all(
        cfg.d_min - 1e-12 <= d <= cfg.d_max + 1e-12
        for d in res.updated_conductivities.values()
    )
    assert all(c > 0.0 for c in res.bay_costs.values())

    # Arm C1 ablation: fixed conductivity Dij = 1.0
    res_c1 = solve_physarum_step(
        warehouse=scenario.warehouse,
        bay_loads_w=demand.bay_loads_w,
        cfg=cfg,
        fixed_conductivity=1.0,
        mutate_graph=False,
    )
    assert all(d == 1.0 for d in res_c1.updated_conductivities.values())
    assert res_c1.flow_conservation_error < 1e-9


def test_full_scale_greedy_allocator_safety_and_overrides() -> None:
    scenario = generate_synthetic_scenario(
        GeneratorConfig(
            num_skus=4000,
            num_nights=20,
            seasonal_flip_night=10,
            orders_per_night=250,
            missing_id_rate=0.03,
            seed=42,
        )
    )
    batch = ingest_wms_tables(
        scenario.sku_master, scenario.slot_master, scenario.order_lines
    )
    # Run on post-flip seasonal peak night 18 so many beneficial swaps exist
    demand = compute_nightly_demand(
        batch=batch,
        family_blocks=scenario.warehouse.family_blocks,
        bay_nodes=scenario.warehouse.bay_nodes,
        night_day=18,
    )
    phys_res = solve_physarum_step(
        warehouse=scenario.warehouse,
        bay_loads_w=demand.bay_loads_w,
        cfg=PhysarumConfig(),
    )
    slot_costs = compute_slot_accessibility_costs(scenario.warehouse, phys_res.bay_costs)

    alloc_cfg = AllocatorConfig(move_budget=25, horizon_nights=7)
    alloc_res = allocate_slotting_moves(
        sku_master=batch.sku_master,
        slot_master=batch.slot_master,
        slot_costs=slot_costs,
        sku_demand_eff=demand.sku_demand_eff,
        cfg=alloc_cfg,
    )

    assert alloc_res.zone_violations == 0
    assert alloc_res.moves_used <= alloc_cfg.move_budget
    assert alloc_res.moves_used > 0
    assert alloc_res.net_objective_gain > 0.0
    assert alloc_res.runtime_ms < 5000.0

    # Check aisle-ordered checklist
    aisle_orders = [m.aisle_order for m in alloc_res.moves]
    assert aisle_orders == sorted(aisle_orders)

    # Check supervisor override preserves 0 violations
    rejected = {alloc_res.moves[0].move_seq}
    overridden_slots, updated_moves = apply_supervisor_overrides(
        batch.slot_master, alloc_res.moves, rejected
    )
    assert updated_moves[0].approved is False
    assert verify_layout_constraints(batch.sku_master, overridden_slots) == 0


def test_pulp_milp_subinstance_verification() -> None:
    scenario = generate_synthetic_scenario(
        GeneratorConfig(
            num_skus=800,
            num_nights=18,
            seasonal_flip_night=9,
            orders_per_night=200,
            seed=77,
        )
    )
    batch = ingest_wms_tables(
        scenario.sku_master, scenario.slot_master, scenario.order_lines
    )
    demand = compute_nightly_demand(
        batch=batch,
        family_blocks=scenario.warehouse.family_blocks,
        bay_nodes=scenario.warehouse.bay_nodes,
        night_day=16,
    )
    phys_res = solve_physarum_step(
        warehouse=scenario.warehouse,
        bay_loads_w=demand.bay_loads_w,
        cfg=PhysarumConfig(),
    )
    slot_costs = compute_slot_accessibility_costs(scenario.warehouse, phys_res.bay_costs)

    milp_res = verify_subinstance_with_milp(
        sku_master=batch.sku_master,
        slot_master=batch.slot_master,
        slot_costs=slot_costs,
        sku_demand_eff=demand.sku_demand_eff,
        cfg=AllocatorConfig(horizon_nights=7, move_cost_lambda=3.0, hysteresis_epsilon=1.0),
        sub_sku_count=36,
        sub_budget_m=8,
    )

    assert milp_res.milp_status == "Optimal"
    assert milp_res.constraints_verified is True
    assert milp_res.greedy_moves_used <= 8
    assert milp_res.milp_moves_used <= 8
    assert milp_res.greedy_objective >= milp_res.milp_objective - 1e-4
    assert milp_res.optimality_gap_pct < 15.0
