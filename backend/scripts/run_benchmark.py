"""CLI runner for the 30-seed paired 4-arm benchmark, stress suite, and MILP report."""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

# Allow running directly as `python scripts/run_benchmark.py`
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.allocator import verify_subinstance_with_milp
from app.benchmark import run_paired_benchmark, run_stress_suite
from app.config import AllocatorConfig, GeneratorConfig, PhysarumConfig
from app.generate import generate_synthetic_scenario
from app.ingest import compute_nightly_demand, ingest_wms_tables
from app.physarum import compute_slot_accessibility_costs, solve_physarum_step


def main() -> None:
    t0 = time.perf_counter()
    print("Running 30-seed paired 4-arm benchmark (~8,000 m2, 4,000 SKUs)...")
    paired = run_paired_benchmark(
        seeds=tuple(range(1, 31)),
        num_skus=4000,
        num_nights=20,
        seasonal_flip_night=10,
        orders_per_night=320,
        missing_id_rate=0.03,
        move_budget=25,
    )

    print("Running Normal + Stress scenarios & 0%-30% missing-ID curve...")
    stress = run_stress_suite(
        seed=42,
        num_skus=4000,
        num_nights=20,
        seasonal_flip_night=10,
        orders_per_night=320,
        move_budget=25,
    )

    print("Running PuLP MILP sub-instance verification...")
    sc = generate_synthetic_scenario(
        GeneratorConfig(
            num_skus=4000,
            num_nights=20,
            seasonal_flip_night=10,
            orders_per_night=320,
            seed=42,
        )
    )
    batch = ingest_wms_tables(sc.sku_master, sc.slot_master, sc.order_lines)
    demand = compute_nightly_demand(
        batch=batch,
        family_blocks=sc.warehouse.family_blocks,
        bay_nodes=sc.warehouse.bay_nodes,
        night_day=18,
    )
    phys = solve_physarum_step(
        warehouse=sc.warehouse, bay_loads_w=demand.bay_loads_w, cfg=PhysarumConfig()
    )
    slot_costs = compute_slot_accessibility_costs(sc.warehouse, phys.bay_costs)
    milp_res = verify_subinstance_with_milp(
        sku_master=batch.sku_master,
        slot_master=batch.slot_master,
        slot_costs=slot_costs,
        sku_demand_eff=demand.sku_demand_eff,
        cfg=AllocatorConfig(move_budget=25),
        sub_sku_count=40,
        sub_budget_m=10,
    )

    output = {
        "generated_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "total_benchmark_runtime_s": round(time.perf_counter() - t0, 2),
        "paired_benchmark": paired,
        "stress_suite": stress,
        "milp_verification": {
            "subinstance_skus": milp_res.subinstance_skus,
            "subinstance_slots": milp_res.subinstance_slots,
            "budget_m": milp_res.budget_m,
            "greedy_objective": milp_res.greedy_objective,
            "milp_objective": milp_res.milp_objective,
            "optimality_gap_pct": milp_res.optimality_gap_pct,
            "greedy_moves_used": milp_res.greedy_moves_used,
            "milp_moves_used": milp_res.milp_moves_used,
            "greedy_runtime_ms": milp_res.greedy_runtime_ms,
            "milp_runtime_ms": milp_res.milp_runtime_ms,
            "milp_status": milp_res.milp_status,
            "constraints_verified": milp_res.constraints_verified,
        },
    }

    out_path = Path(__file__).resolve().parents[1] / "data" / "benchmark_results.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(output, indent=2), encoding="utf-8")
    print(f"Saved benchmark results -> {out_path} in {output['total_benchmark_runtime_s']}s")

    for arm, stats in paired["arm_summaries"].items():
        print(
            f"  {arm:14s} | median={stats['median_pick_distance_m']:7.2f}m "
            f"| gini={stats['median_aisle_gini']:.4f} "
            f"| perish={stats['median_perishable_golden_pct']:5.1f}% "
            f"| viol={stats['total_zone_violations']}"
        )
    print("Paired Wilcoxon tests:")
    for key, wt in paired["paired_wilcoxon_tests"].items():
        print(
            f"  {key:20s} | median_red={wt['median_reduction_pct']:+6.2f}% "
            f"| IQR={wt['iqr_pct']:5.2f}% | p_bonf={wt['wilcoxon_p_bonferroni']:.4g}"
        )


if __name__ == "__main__":
    main()
