"""Stage 4 verification tests: S-shape routing, 4-arm simulator, and stress scenarios."""

from __future__ import annotations

from app.benchmark import run_arm_simulation, run_paired_benchmark, run_stress_suite
from app.config import AllocatorConfig, GeneratorConfig, PhysarumConfig, WarehouseLayoutConfig
from app.generate import generate_synthetic_scenario
from app.metrics import compute_order_sshape_distance


def test_sshape_distance_monotonicity_and_blocked_detour() -> None:
    layout = WarehouseLayoutConfig()
    # Front-only single-aisle pick near dock vs far aisle pick
    near = compute_order_sshape_distance([(10, 11.0)], layout)
    far = compute_order_sshape_distance([(1, 35.0)], layout)
    assert far > near

    # Multi-aisle traversal distance increases when blocked aisle is visited
    normal = compute_order_sshape_distance([(9, 17.0), (10, 23.0)], layout)
    blocked = compute_order_sshape_distance(
        [(9, 17.0), (10, 23.0)], layout, blocked_aisles=(10,)
    )
    assert blocked > normal


def test_four_arm_simulation_and_paired_benchmark_small() -> None:
    sc = generate_synthetic_scenario(
        GeneratorConfig(
            num_skus=800,
            num_nights=12,
            seasonal_flip_night=6,
            orders_per_night=120,
            missing_id_rate=0.05,
            seed=10,
        )
    )
    phys_cfg = PhysarumConfig()
    alloc_cfg = AllocatorConfig(move_budget=25)

    res_a = run_arm_simulation(sc, "A_STATIC_ABC", phys_cfg, alloc_cfg)
    res_b = run_arm_simulation(sc, "B_COI", phys_cfg, alloc_cfg)
    res_c1 = run_arm_simulation(sc, "C1_FIXED_DIJ", phys_cfg, alloc_cfg)
    res_d = run_arm_simulation(sc, "D_MORPHOSLOT", phys_cfg, alloc_cfg)

    for res in (res_a, res_b, res_c1, res_d):
        assert res.zone_violations == 0
        assert res.budget_compliance is True
        assert res.max_flow_error < 1e-9
        assert res.mean_pick_distance_m > 0.0

    # Adaptive MORPHOSLOT must substantially beat stale Static ABC after seasonal flip
    assert res_d.mean_pick_distance_m < res_a.mean_pick_distance_m

    paired = run_paired_benchmark(
        seeds=(1, 2, 3),
        num_skus=600,
        num_nights=10,
        seasonal_flip_night=5,
        orders_per_night=100,
        move_budget=20,
    )
    assert "D_vs_A_STATIC_ABC" in paired["paired_wilcoxon_tests"]
    assert "D_vs_B_COI" in paired["paired_wilcoxon_tests"]
    assert paired["arm_summaries"]["D_MORPHOSLOT"]["total_zone_violations"] == 0


def test_stress_suite_structure_and_degradation_curve() -> None:
    stress = run_stress_suite(
        seed=5,
        num_skus=600,
        num_nights=10,
        seasonal_flip_night=5,
        orders_per_night=100,
        move_budget=20,
    )
    assert len(stress["scenarios"]) == 3
    assert len(stress["unresolved_row_degradation_curve"]) == 5
    for sc_res in stress["scenarios"]:
        assert sc_res["result_morphoslot"]["zone_violations"] == 0
        assert sc_res["result_morphoslot"]["budget_compliance"] is True
