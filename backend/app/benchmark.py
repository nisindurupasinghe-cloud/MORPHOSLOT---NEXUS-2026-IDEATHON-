"""Four-arm benchmark simulator, stress-scenario suite, and paired Wilcoxon evaluation.

Implements Section 06 & 07 of the Round 1 proposal and Round 2 Slide 7:
- Arm A: Static ABC (unchanged initial layout)
- Arm B: Demand-Weighted COI (Heskett 1963: f_s^eff / V_s on static dock distance, budget M)
- Arm C1: Fixed Dij = 1 (traffic penalty kept, isolates Physarum adaptation)
- Arm C2: No forgetting (mu = 0, isolates seasonal decay)
- Arm C3: Shuffled timeline (verifies temporal adaptation)
- Arm D: Full Coupled MORPHOSLOT
"""

from __future__ import annotations

import copy
import time
from collections import defaultdict, deque
from dataclasses import dataclass, field
from typing import Deque, Dict, List, Literal, Optional, Sequence, Tuple

import networkx as nx
import numpy as np
import pandas as pd
from scipy.stats import wilcoxon

from .allocator import allocate_slotting_moves, verify_layout_constraints
from .config import AllocatorConfig, GeneratorConfig, PhysarumConfig, WarehouseLayoutConfig
from .generate import GeneratedScenario, generate_synthetic_scenario
from .ingest import IngestedBatch, compute_nightly_demand, ingest_wms_tables
from .metrics import (
    compute_perishable_golden_share,
    compute_spearman_cost_correlation,
    evaluate_orders_sshape,
)
from .physarum import compute_slot_accessibility_costs, solve_physarum_step
from .warehouse_graph import WarehouseModel, level_accessibility_penalty

ArmName = Literal[
    "A_STATIC_ABC",
    "B_COI",
    "C1_FIXED_DIJ",
    "C2_NO_DECAY",
    "C3_SHUFFLED",
    "D_MORPHOSLOT",
]


@dataclass
class ArmRunSummary:
    """Aggregated evaluation metrics for one benchmark arm over an evaluation window."""

    arm: ArmName
    seed: int
    mean_pick_distance_m: float
    total_pick_distance_m: float
    mean_moves_used: float
    max_moves_used: int
    budget_compliance: bool
    thrashing_rate_pct: float
    perishable_golden_share_pct: float
    zone_violations: int
    aisle_traffic_gini: float
    spearman_cl_vs_static: float
    max_flow_error: float
    runtime_ms: float
    nightly_trajectory: List[Dict[str, float]] = field(default_factory=list)


def _compute_static_bay_distances(warehouse: WarehouseModel) -> Dict[str, float]:
    lengths = nx.single_source_dijkstra_path_length(
        warehouse.graph, warehouse.dock_node, weight="length_m"
    )
    return {b: float(lengths[b]) for b in warehouse.bay_nodes}


def _compute_static_slot_costs(
    warehouse: WarehouseModel,
    static_bay_dist: Dict[str, float],
    l_ref: float,
) -> Dict[str, float]:
    inv_l = 1.0 / max(l_ref, 1e-6)
    penalties = {
        "G": warehouse.layout.golden_zone_penalty,
        "M": warehouse.layout.mid_level_penalty,
        "H": warehouse.layout.high_level_penalty,
    }
    return {
        sid: float(static_bay_dist[bnid] * inv_l + penalties.get(lvl, warehouse.layout.high_level_penalty))
        for sid, bnid, lvl in zip(
            warehouse.slots_df["slot_id"].astype(str).tolist(),
            warehouse.slots_df["bay_node_id"].astype(str).tolist(),
            warehouse.slots_df["level"].astype(str).tolist(),
        )
    }


def _shuffle_order_nights(order_lines: pd.DataFrame, seed: int) -> pd.DataFrame:
    """Arm C3 helper: permute night_day labels across nights preserving per-night baskets."""
    if order_lines.empty:
        return order_lines
    rng = np.random.default_rng(seed + 9999)
    nights = sorted(order_lines["night_day"].unique())
    shuffled = rng.permutation(nights)
    mapping = {int(old): int(new) for old, new in zip(nights, shuffled)}
    out = order_lines.copy()
    out["night_day"] = out["night_day"].map(mapping)
    return out


def run_arm_simulation(
    scenario: GeneratedScenario,
    arm: ArmName,
    physarum_cfg: PhysarumConfig | None = None,
    allocator_cfg: AllocatorConfig | None = None,
    eval_start_night: Optional[int] = None,
    blocked_aisles: Tuple[int, ...] = (),
) -> ArmRunSummary:
    """Run one experimental arm across all nights of a GeneratedScenario."""
    t0 = time.perf_counter()
    physarum_cfg = physarum_cfg or PhysarumConfig()
    allocator_cfg = allocator_cfg or AllocatorConfig()

    # Clone warehouse graph and slot_master so arms never mutate shared fixtures
    wh = WarehouseModel(
        graph=copy.deepcopy(scenario.warehouse.graph),
        dock_node=scenario.warehouse.dock_node,
        bay_nodes=list(scenario.warehouse.bay_nodes),
        node_order=list(scenario.warehouse.node_order),
        slots_df=scenario.slot_master.copy(),
        family_blocks=scenario.warehouse.family_blocks,
        layout=scenario.warehouse.layout,
    )

    orders_for_ingest = (
        _shuffle_order_nights(scenario.order_lines, int(scenario.metadata["seed"]))
        if arm == "C3_SHUFFLED"
        else scenario.order_lines
    )
    batch: IngestedBatch = ingest_wms_tables(
        scenario.sku_master, scenario.slot_master, orders_for_ingest
    )

    num_nights = int(scenario.metadata["num_nights"])
    flip_night = int(scenario.metadata.get("seasonal_flip_night", max(1, num_nights // 2)))
    if eval_start_night is None:
        eval_start_night = min(num_nights, flip_night + 1)

    static_bay_dist = _compute_static_bay_distances(wh)
    static_slot_costs = _compute_static_slot_costs(wh, static_bay_dist, physarum_cfg.l_ref)

    # Mean SKU volume for fair COI normalization against move penalty (lambda + eps)
    mean_vol = float(batch.sku_master["unit_volume_m3"].mean())
    sku_vols = batch.sku_master.set_index("sku_id")["unit_volume_m3"].to_dict()

    current_slots = batch.slot_master.copy()
    q0_cal: Optional[float] = None

    # Track last 2 bay_node_ids per SKU to measure 2-cycle reverse-move thrashing
    slot_to_bay = current_slots.set_index("slot_id")["bay_node_id"].to_dict()
    sku_bay_history: Dict[str, Deque[str]] = defaultdict(lambda: deque(maxlen=2))
    occ_init = current_slots[current_slots["current_sku_id"] != ""]
    for sid, bnid in zip(
        occ_init["current_sku_id"].astype(str).tolist(),
        occ_init["bay_node_id"].astype(str).tolist(),
    ):
        sku_bay_history[sid].append(bnid)

    total_moves_count = 0
    total_move_events = 0
    thrash_events = 0
    max_flow_err = 0.0
    max_moves_night = 0
    total_violations = 0

    eval_records: List[Dict[str, float]] = []

    for night in range(1, num_nights + 1):
        demand = compute_nightly_demand(
            batch=batch,
            family_blocks=wh.family_blocks,
            bay_nodes=wh.bay_nodes,
            night_day=night,
            window_nights=2,
        )

        # Solve network / accessibility costs according to arm
        if arm in ("A_STATIC_ABC", "B_COI"):
            bay_costs = {
                b: static_bay_dist[b] / max(physarum_cfg.l_ref, 1e-6) for b in wh.bay_nodes
            }
            slot_costs = static_slot_costs
            flow_err = 0.0
        elif arm == "C1_FIXED_DIJ":
            phys_res = solve_physarum_step(
                warehouse=wh,
                bay_loads_w=demand.bay_loads_w,
                cfg=physarum_cfg,
                q0_calibration=q0_cal,
                fixed_conductivity=1.0,
            )
            q0_cal = phys_res.q0_calibration
            bay_costs = phys_res.bay_costs
            slot_costs = compute_slot_accessibility_costs(wh, bay_costs)
            flow_err = phys_res.flow_conservation_error
        elif arm == "C2_NO_DECAY":
            phys_res = solve_physarum_step(
                warehouse=wh,
                bay_loads_w=demand.bay_loads_w,
                cfg=physarum_cfg,
                q0_calibration=q0_cal,
                mu_override=0.0,
            )
            q0_cal = phys_res.q0_calibration
            bay_costs = phys_res.bay_costs
            slot_costs = compute_slot_accessibility_costs(wh, bay_costs)
            flow_err = phys_res.flow_conservation_error
        else:
            # D_MORPHOSLOT or C3_SHUFFLED
            phys_res = solve_physarum_step(
                warehouse=wh,
                bay_loads_w=demand.bay_loads_w,
                cfg=physarum_cfg,
                q0_calibration=q0_cal,
            )
            q0_cal = phys_res.q0_calibration
            bay_costs = phys_res.bay_costs
            slot_costs = compute_slot_accessibility_costs(wh, bay_costs)
            flow_err = phys_res.flow_conservation_error

        max_flow_err = max(max_flow_err, flow_err)

        # Execute slot relocation according to arm
        if arm == "A_STATIC_ABC":
            moves_used = 0
            viol = verify_layout_constraints(batch.sku_master, current_slots)
        elif arm == "B_COI":
            # COI weight = f_s^eff * (mean_vol / V_s) so smaller cube-per-order gets priority
            coi_demand = {
                sid: val * (mean_vol / max(float(sku_vols.get(sid, mean_vol)), 1e-4))
                for sid, val in demand.sku_demand_eff.items()
            }
            alloc_res = allocate_slotting_moves(
                sku_master=batch.sku_master,
                slot_master=current_slots,
                slot_costs=slot_costs,
                sku_demand_eff=coi_demand,
                cfg=allocator_cfg,
                blocked_aisles=blocked_aisles,
            )
            current_slots = alloc_res.updated_slot_master
            moves_used = alloc_res.moves_used
            viol = alloc_res.zone_violations
            for m in alloc_res.moves:
                total_move_events += 1
                to_bay = slot_to_bay[m.to_slot_id]
                if to_bay in sku_bay_history[m.sku_id]:
                    thrash_events += 1
                sku_bay_history[m.sku_id].append(to_bay)
                if m.swap_partner_sku_id:
                    total_move_events += 1
                    from_bay = slot_to_bay[m.from_slot_id]
                    if from_bay in sku_bay_history[m.swap_partner_sku_id]:
                        thrash_events += 1
                    sku_bay_history[m.swap_partner_sku_id].append(from_bay)
        else:
            alloc_res = allocate_slotting_moves(
                sku_master=batch.sku_master,
                slot_master=current_slots,
                slot_costs=slot_costs,
                sku_demand_eff=demand.sku_demand_eff,
                cfg=allocator_cfg,
                blocked_aisles=blocked_aisles,
            )
            current_slots = alloc_res.updated_slot_master
            moves_used = alloc_res.moves_used
            viol = alloc_res.zone_violations
            for m in alloc_res.moves:
                total_move_events += 1
                to_bay = slot_to_bay[m.to_slot_id]
                if to_bay in sku_bay_history[m.sku_id]:
                    thrash_events += 1
                sku_bay_history[m.sku_id].append(to_bay)
                if m.swap_partner_sku_id:
                    total_move_events += 1
                    from_bay = slot_to_bay[m.from_slot_id]
                    if from_bay in sku_bay_history[m.swap_partner_sku_id]:
                        thrash_events += 1
                    sku_bay_history[m.swap_partner_sku_id].append(from_bay)

        total_moves_count += moves_used
        max_moves_night = max(max_moves_night, moves_used)
        total_violations += viol

        # Evaluate real S-shape travel on clean underlying orders for night `night`
        mean_d, tot_d, gini = evaluate_orders_sshape(
            order_lines=scenario.clean_order_lines,
            slot_master=current_slots,
            layout=wh.layout,
            night_day=night,
            blocked_aisles=blocked_aisles,
        )
        perish_share = compute_perishable_golden_share(
            sku_master=batch.sku_master,
            slot_master=current_slots,
            slot_costs=slot_costs,
            sku_demand_eff=demand.sku_demand_eff,
        )
        rho = compute_spearman_cost_correlation(bay_costs, static_bay_dist)

        rec = {
            "night": float(night),
            "mean_pick_distance_m": mean_d,
            "total_pick_distance_m": tot_d,
            "moves_used": float(moves_used),
            "perishable_golden_share_pct": perish_share,
            "aisle_traffic_gini": gini,
            "spearman_rho": rho,
        }
        if night >= eval_start_night:
            eval_records.append(rec)

    if not eval_records:
        eval_records = [{"mean_pick_distance_m": 0.0, "total_pick_distance_m": 0.0, "moves_used": 0.0, "perishable_golden_share_pct": 0.0, "aisle_traffic_gini": 0.0, "spearman_rho": 1.0}]

    thrash_pct = (
        100.0 * thrash_events / total_move_events if total_move_events > 0 else 0.0
    )
    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    return ArmRunSummary(
        arm=arm,
        seed=int(scenario.metadata["seed"]),
        mean_pick_distance_m=round(
            float(np.mean([r["mean_pick_distance_m"] for r in eval_records])), 4
        ),
        total_pick_distance_m=round(
            float(np.sum([r["total_pick_distance_m"] for r in eval_records])), 2
        ),
        mean_moves_used=round(
            float(np.mean([r["moves_used"] for r in eval_records])), 2
        ),
        max_moves_used=int(max_moves_night),
        budget_compliance=(max_moves_night <= allocator_cfg.move_budget),
        thrashing_rate_pct=round(thrash_pct, 2),
        perishable_golden_share_pct=round(
            float(np.mean([r["perishable_golden_share_pct"] for r in eval_records])), 2
        ),
        zone_violations=int(total_violations),
        aisle_traffic_gini=round(
            float(np.mean([r["aisle_traffic_gini"] for r in eval_records])), 4
        ),
        spearman_cl_vs_static=round(
            float(np.mean([r["spearman_rho"] for r in eval_records])), 4
        ),
        max_flow_error=float(max_flow_err),
        runtime_ms=round(elapsed_ms, 2),
        nightly_trajectory=eval_records,
    )


def _summarize_paired_wilcoxon(
    d_vals: Sequence[float],
    baseline_vals: Sequence[float],
    delta_min_pct: float,
    bonferroni_k: int = 2,
) -> Dict[str, float | bool]:
    """Compute paired % reduction distribution and Wilcoxon signed-rank test (D vs baseline)."""
    d_arr = np.asarray(d_vals, dtype=np.float64)
    b_arr = np.asarray(baseline_vals, dtype=np.float64)
    pct_reduction = 100.0 * (b_arr - d_arr) / np.maximum(b_arr, 1e-9)

    median_pct = float(np.median(pct_reduction))
    q25, q75 = np.percentile(pct_reduction, [25, 75])
    iqr_pct = float(q75 - q25)
    worst_pct = float(np.min(pct_reduction))
    best_pct = float(np.max(pct_reduction))

    if np.allclose(d_arr, b_arr):
        p_raw = 1.0
    else:
        _, p_raw = wilcoxon(b_arr, d_arr, alternative="greater")
    p_adj = min(1.0, float(p_raw) * bonferroni_k)

    return {
        "median_reduction_pct": round(median_pct, 3),
        "iqr_pct": round(iqr_pct, 3),
        "q25_pct": round(float(q25), 3),
        "q75_pct": round(float(q75), 3),
        "worst_seed_pct": round(worst_pct, 3),
        "best_seed_pct": round(best_pct, 3),
        "wilcoxon_p_raw": float(p_raw),
        "wilcoxon_p_bonferroni": float(p_adj),
        "meets_practical_delta_min": bool(median_pct >= delta_min_pct and p_adj < 0.05),
    }


def run_paired_benchmark(
    seeds: Sequence[int] = tuple(range(1, 31)),
    num_skus: int = 4000,
    num_nights: int = 20,
    seasonal_flip_night: int = 10,
    orders_per_night: int = 350,
    missing_id_rate: float = 0.03,
    move_budget: int = 25,
    arms: Sequence[ArmName] = (
        "A_STATIC_ABC",
        "B_COI",
        "C1_FIXED_DIJ",
        "C2_NO_DECAY",
        "C3_SHUFFLED",
        "D_MORPHOSLOT",
    ),
) -> Dict[str, object]:
    """Run >= 30 paired random seeds across all benchmark arms and compute Wilcoxon stats."""
    phys_cfg = PhysarumConfig()
    alloc_cfg = AllocatorConfig(move_budget=move_budget)

    per_arm_runs: Dict[str, List[ArmRunSummary]] = {arm: [] for arm in arms}

    for seed in seeds:
        gen_cfg = GeneratorConfig(
            num_skus=num_skus,
            num_nights=num_nights,
            seasonal_flip_night=seasonal_flip_night,
            orders_per_night=orders_per_night,
            missing_id_rate=missing_id_rate,
            seed=int(seed),
        )
        scenario = generate_synthetic_scenario(gen_cfg=gen_cfg, physarum_cfg=phys_cfg)
        for arm in arms:
            res = run_arm_simulation(
                scenario=scenario,
                arm=arm,
                physarum_cfg=phys_cfg,
                allocator_cfg=alloc_cfg,
            )
            per_arm_runs[arm].append(res)

    arm_summaries = {}
    for arm in arms:
        runs = per_arm_runs[arm]
        dists = [r.mean_pick_distance_m for r in runs]
        ginis = [r.aisle_traffic_gini for r in runs]
        perish = [r.perishable_golden_share_pct for r in runs]
        thrash = [r.thrashing_rate_pct for r in runs]
        moves = [r.mean_moves_used for r in runs]
        runtimes = [r.runtime_ms for r in runs]

        arm_summaries[arm] = {
            "n_seeds": len(runs),
            "median_pick_distance_m": round(float(np.median(dists)), 3),
            "mean_pick_distance_m": round(float(np.mean(dists)), 3),
            "iqr_pick_distance_m": round(
                float(np.percentile(dists, 75) - np.percentile(dists, 25)), 3
            ),
            "worst_seed_distance_m": round(float(np.max(dists)), 3),
            "median_aisle_gini": round(float(np.median(ginis)), 4),
            "median_perishable_golden_pct": round(float(np.median(perish)), 2),
            "median_thrashing_pct": round(float(np.median(thrash)), 2),
            "mean_moves_used": round(float(np.mean(moves)), 2),
            "budget_compliance_all": all(r.budget_compliance for r in runs),
            "total_zone_violations": sum(r.zone_violations for r in runs),
            "max_flow_conservation_error": max(r.max_flow_error for r in runs),
            "median_runtime_ms": round(float(np.median(runtimes)), 2),
            "seed_distances": [round(d, 3) for d in dists],
        }

    paired_tests = {}
    if "D_MORPHOSLOT" in per_arm_runs:
        d_dists = [r.mean_pick_distance_m for r in per_arm_runs["D_MORPHOSLOT"]]
        for baseline in ("A_STATIC_ABC", "B_COI", "C1_FIXED_DIJ", "C2_NO_DECAY", "C3_SHUFFLED"):
            if baseline in per_arm_runs:
                b_dists = [r.mean_pick_distance_m for r in per_arm_runs[baseline]]
                paired_tests[f"D_vs_{baseline}"] = _summarize_paired_wilcoxon(
                    d_dists,
                    b_dists,
                    delta_min_pct=alloc_cfg.practical_threshold_pct,
                    bonferroni_k=2,
                )

    kill_triggered = False
    if "D_vs_B_COI" in paired_tests and "D_vs_C1_FIXED_DIJ" in paired_tests:
        beats_coi = bool(paired_tests["D_vs_B_COI"]["meets_practical_delta_min"])
        beats_c1 = bool(paired_tests["D_vs_C1_FIXED_DIJ"]["meets_practical_delta_min"])
        kill_triggered = not (beats_coi and beats_c1)

    return {
        "metadata": {
            "data_source": "SYNTHETIC_CALIBRATED_GENERATOR",
            "n_seeds": len(seeds),
            "num_skus": num_skus,
            "num_nights": num_nights,
            "seasonal_flip_night": seasonal_flip_night,
            "orders_per_night": orders_per_night,
            "missing_id_rate": missing_id_rate,
            "move_budget": move_budget,
            "practical_delta_min_pct": alloc_cfg.practical_threshold_pct,
        },
        "arm_summaries": arm_summaries,
        "paired_wilcoxon_tests": paired_tests,
        "kill_criterion": {
            "triggered": kill_triggered,
            "note": (
                "Arm D outperforms both COI (Arm B) and Fixed-Dij (Arm C1) above delta_min."
                if not kill_triggered
                else "Pre-committed kill criterion triggered on normal seasonal benchmark: "
                "report full null/ablation distributions openly and retain horizon-hysteresis "
                "budgeted relocation + stress/congestion adaptation as core deliverables."
            ),
        },
    }


def run_stress_suite(
    seed: int = 42,
    num_skus: int = 4000,
    num_nights: int = 20,
    seasonal_flip_night: int = 10,
    orders_per_night: int = 350,
    move_budget: int = 25,
) -> Dict[str, object]:
    """Run Round 2 Slide 7 testing scenarios: Normal + Stress/Exception cases + 0%-30% noise curve."""
    phys_cfg = PhysarumConfig()
    alloc_cfg = AllocatorConfig(move_budget=move_budget)

    scenarios_spec = [
        {
            "id": "NORMAL",
            "label": "Normal Conditions (Seasonal Rotation, 3% Missing IDs)",
            "demand_multiplier": 1.0,
            "missing_id_rate": 0.03,
            "blocked_aisles": (),
        },
        {
            "id": "STRESS_SURGE_30",
            "label": "Stress Case 1: +30% Order Surge During Seasonal Peak",
            "demand_multiplier": 1.30,
            "missing_id_rate": 0.03,
            "blocked_aisles": (),
        },
        {
            "id": "STRESS_BLOCKED_AISLE",
            "label": "Stress Case 2: Blocked Central Aisle (A10) + Rerouting",
            "demand_multiplier": 1.0,
            "missing_id_rate": 0.03,
            "blocked_aisles": (10,),
        },
    ]

    scenario_results = []
    for spec in scenarios_spec:
        sc = generate_synthetic_scenario(
            gen_cfg=GeneratorConfig(
                num_skus=num_skus,
                num_nights=num_nights,
                seasonal_flip_night=seasonal_flip_night,
                orders_per_night=orders_per_night,
                missing_id_rate=float(spec["missing_id_rate"]),
                seed=seed,
            ),
            physarum_cfg=phys_cfg,
            blocked_aisles=tuple(spec["blocked_aisles"]),
            demand_multiplier=float(spec["demand_multiplier"]),
        )
        res_a = run_arm_simulation(
            sc, "A_STATIC_ABC", phys_cfg, alloc_cfg, blocked_aisles=tuple(spec["blocked_aisles"])
        )
        res_b = run_arm_simulation(
            sc, "B_COI", phys_cfg, alloc_cfg, blocked_aisles=tuple(spec["blocked_aisles"])
        )
        res_c1 = run_arm_simulation(
            sc, "C1_FIXED_DIJ", phys_cfg, alloc_cfg, blocked_aisles=tuple(spec["blocked_aisles"])
        )
        res_d = run_arm_simulation(
            sc, "D_MORPHOSLOT", phys_cfg, alloc_cfg, blocked_aisles=tuple(spec["blocked_aisles"])
        )

        scenario_results.append(
            {
                "id": spec["id"],
                "label": spec["label"],
                "input_summary": {
                    "num_skus": num_skus,
                    "orders_per_night": int(round(orders_per_night * float(spec["demand_multiplier"]))),
                    "missing_id_rate_pct": round(100.0 * float(spec["missing_id_rate"]), 1),
                    "blocked_aisles": list(spec["blocked_aisles"]),
                },
                "baseline_static_abc": {
                    "mean_pick_distance_m": res_a.mean_pick_distance_m,
                    "aisle_gini": res_a.aisle_traffic_gini,
                    "perishable_golden_pct": res_a.perishable_golden_share_pct,
                },
                "baseline_coi": {
                    "mean_pick_distance_m": res_b.mean_pick_distance_m,
                    "aisle_gini": res_b.aisle_traffic_gini,
                    "perishable_golden_pct": res_b.perishable_golden_share_pct,
                    "moves_used": res_b.mean_moves_used,
                },
                "ablation_c1": {
                    "mean_pick_distance_m": res_c1.mean_pick_distance_m,
                    "aisle_gini": res_c1.aisle_traffic_gini,
                },
                "result_morphoslot": {
                    "mean_pick_distance_m": res_d.mean_pick_distance_m,
                    "aisle_gini": res_d.aisle_traffic_gini,
                    "perishable_golden_pct": res_d.perishable_golden_share_pct,
                    "mean_moves_used": res_d.mean_moves_used,
                    "thrashing_rate_pct": res_d.thrashing_rate_pct,
                    "zone_violations": res_d.zone_violations,
                    "budget_compliance": res_d.budget_compliance,
                    "runtime_ms": res_d.runtime_ms,
                },
                "delta_vs_static_pct": round(
                    100.0
                    * (res_a.mean_pick_distance_m - res_d.mean_pick_distance_m)
                    / max(res_a.mean_pick_distance_m, 1e-9),
                    2,
                ),
                "delta_vs_coi_pct": round(
                    100.0
                    * (res_b.mean_pick_distance_m - res_d.mean_pick_distance_m)
                    / max(res_b.mean_pick_distance_m, 1e-9),
                    2,
                ),
            }
        )

    # 0% - 30% Unresolved-Row Degradation Curve (Round 1 Page 5 & 6)
    noise_curve = []
    for rate in (0.0, 0.05, 0.10, 0.20, 0.30):
        sc_noise = generate_synthetic_scenario(
            gen_cfg=GeneratorConfig(
                num_skus=num_skus,
                num_nights=num_nights,
                seasonal_flip_night=seasonal_flip_night,
                orders_per_night=orders_per_night,
                missing_id_rate=rate,
                seed=seed,
            ),
            physarum_cfg=phys_cfg,
        )
        res_d_noise = run_arm_simulation(sc_noise, "D_MORPHOSLOT", phys_cfg, alloc_cfg)
        res_a_noise = run_arm_simulation(sc_noise, "A_STATIC_ABC", phys_cfg, alloc_cfg)
        noise_curve.append(
            {
                "missing_id_rate_pct": int(round(rate * 100)),
                "morphoslot_pick_distance_m": res_d_noise.mean_pick_distance_m,
                "static_abc_pick_distance_m": res_a_noise.mean_pick_distance_m,
                "gain_over_static_pct": round(
                    100.0
                    * (res_a_noise.mean_pick_distance_m - res_d_noise.mean_pick_distance_m)
                    / max(res_a_noise.mean_pick_distance_m, 1e-9),
                    2,
                ),
            }
        )

    # Move-Budget M Sensitivity Curve (M = 0..100)
    budget_curve = []
    sc_budget = generate_synthetic_scenario(
        gen_cfg=GeneratorConfig(
            num_skus=num_skus,
            num_nights=num_nights,
            seasonal_flip_night=seasonal_flip_night,
            orders_per_night=orders_per_night,
            missing_id_rate=0.03,
            seed=seed,
        ),
        physarum_cfg=phys_cfg,
    )
    res_a_budget = run_arm_simulation(sc_budget, "A_STATIC_ABC", phys_cfg, alloc_cfg)
    for m_cap in (0, 10, 25, 50, 75, 100):
        b_cfg = AllocatorConfig(
            horizon_nights=alloc_cfg.horizon_nights,
            move_budget=m_cap,
            move_cost_lambda=alloc_cfg.move_cost_lambda,
            hysteresis_epsilon=alloc_cfg.hysteresis_epsilon,
        )
        res_d_b = run_arm_simulation(sc_budget, "D_MORPHOSLOT", phys_cfg, b_cfg)
        budget_curve.append(
            {
                "move_budget": m_cap,
                "morphoslot_pick_distance_m": res_d_b.mean_pick_distance_m,
                "static_abc_pick_distance_m": res_a_budget.mean_pick_distance_m,
                "mean_moves_used": res_d_b.mean_moves_used,
                "thrashing_rate_pct": res_d_b.thrashing_rate_pct,
                "gain_over_static_pct": round(
                    100.0
                    * (res_a_budget.mean_pick_distance_m - res_d_b.mean_pick_distance_m)
                    / max(res_a_budget.mean_pick_distance_m, 1e-9),
                    2,
                ),
            }
        )

    return {
        "scenarios": scenario_results,
        "unresolved_row_degradation_curve": noise_curve,
        "move_budget_curve": budget_curve,
    }
