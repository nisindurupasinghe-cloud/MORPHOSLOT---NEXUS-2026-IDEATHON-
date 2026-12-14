"""Deterministic feasible-start greedy-repair slot allocator and PuLP MILP verifier.

Implements Section 04.4 and Section 05 of the Round 1 proposal:
- Minimizes H * sum(x_sl * f_s^eff * C_l) + sum((lambda + eps) * m_s)
- Enforces hard compatibility Zs (thermal, volume, weight), cap_l = 1, and budget <= M
- Evaluates single moves (1 move) and pairwise swaps (2 moves) jointly
- Benchmarks greedy-repair against exact PuLP MILP on sub-instances
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Dict, List, Optional, Set, Tuple

import pandas as pd
import pulp

from .config import AllocatorConfig
from .schemas import SLOTTING_MOVES_COLUMNS, SlottingMove
from .warehouse_graph import is_slot_compatible


@dataclass
class AllocationResult:
    """Output of a single nightly slot relocation cycle."""

    moves: List[SlottingMove]
    moves_df: pd.DataFrame
    updated_slot_master: pd.DataFrame
    moves_used: int
    objective_before: float
    objective_after: float
    net_objective_gain: float
    zone_violations: int
    runtime_ms: float


@dataclass
class MILPVerificationResult:
    """Comparison of greedy-repair against exact PuLP MILP on a sub-instance."""

    subinstance_skus: int
    subinstance_slots: int
    budget_m: int
    greedy_objective: float
    milp_objective: float
    optimality_gap_pct: float
    greedy_moves_used: int
    milp_moves_used: int
    greedy_runtime_ms: float
    milp_runtime_ms: float
    milp_status: str
    constraints_verified: bool


def _build_lookup_structures(
    sku_master: pd.DataFrame,
    slot_master: pd.DataFrame,
    slot_costs: Dict[str, float],
    sku_demand_eff: Dict[str, float],
) -> Tuple[dict, dict, dict, dict]:
    sku_info: Dict[str, dict] = {
        sid: {
            "temp_zone": tz,
            "vol": float(vol),
            "wt": float(wt),
            "demand": float(sku_demand_eff.get(sid, 0.0)),
        }
        for sid, tz, vol, wt in zip(
            sku_master["sku_id"].astype(str).tolist(),
            sku_master["temp_zone"].astype(str).tolist(),
            sku_master["unit_volume_m3"].astype(float).tolist(),
            sku_master["unit_weight_kg"].astype(float).tolist(),
        )
    }

    slot_info: Dict[str, dict] = {}
    sku_to_slot: Dict[str, str] = {}
    slot_to_sku: Dict[str, str] = {}

    for slid, cur_sku_raw, zt, max_v, max_w, anum in zip(
        slot_master["slot_id"].astype(str).tolist(),
        slot_master["current_sku_id"].astype(str).tolist(),
        slot_master["zone_type"].astype(str).tolist(),
        slot_master["max_volume_m3"].astype(float).tolist(),
        slot_master["max_weight_kg"].astype(float).tolist(),
        slot_master["aisle_num"].astype(int).tolist(),
    ):
        cur_sku = cur_sku_raw.strip()
        slot_info[slid] = {
            "zone_type": zt,
            "max_vol": float(max_v),
            "max_wt": float(max_w),
            "aisle_num": int(anum),
            "cost": float(slot_costs[slid]),
        }
        slot_to_sku[slid] = cur_sku
        if cur_sku:
            sku_to_slot[cur_sku] = slid

    return sku_info, slot_info, sku_to_slot, slot_to_sku


def _compute_accessibility_objective(
    sku_info: dict,
    slot_info: dict,
    sku_to_slot: dict,
    horizon_h: int,
) -> float:
    return float(
        sum(
            horizon_h * sku_info[sid]["demand"] * slot_info[slid]["cost"]
            for sid, slid in sku_to_slot.items()
            if sid in sku_info
        )
    )


def verify_layout_constraints(
    sku_master: pd.DataFrame,
    slot_master: pd.DataFrame,
) -> int:
    """Count compatibility and uniqueness violations in a slot_master assignment."""
    sku_lookup = {
        sid: (tz, float(vol), float(wt))
        for sid, tz, vol, wt in zip(
            sku_master["sku_id"].astype(str).tolist(),
            sku_master["temp_zone"].astype(str).tolist(),
            sku_master["unit_volume_m3"].astype(float).tolist(),
            sku_master["unit_weight_kg"].astype(float).tolist(),
        )
    }
    violations = 0
    seen_skus: Set[str] = set()

    for cur_sku_raw, zt, max_v, max_w in zip(
        slot_master["current_sku_id"].astype(str).tolist(),
        slot_master["zone_type"].astype(str).tolist(),
        slot_master["max_volume_m3"].astype(float).tolist(),
        slot_master["max_weight_kg"].astype(float).tolist(),
    ):
        sid = cur_sku_raw.strip()
        if not sid:
            continue
        if sid in seen_skus or sid not in sku_lookup:
            violations += 1
            continue
        seen_skus.add(sid)
        tz, vol, wt = sku_lookup[sid]
        if not is_slot_compatible(tz, vol, wt, zt, float(max_v), float(max_w)):
            violations += 1

    if len(seen_skus) != len(sku_master):
        violations += abs(len(sku_master) - len(seen_skus))
    return violations


def allocate_slotting_moves(
    sku_master: pd.DataFrame,
    slot_master: pd.DataFrame,
    slot_costs: Dict[str, float],
    sku_demand_eff: Dict[str, float],
    cfg: AllocatorConfig | None = None,
    blocked_aisles: Tuple[int, ...] = (),
) -> AllocationResult:
    """Execute feasible-start greedy-repair slotting within move budget M and Zs locks."""
    t0 = time.perf_counter()
    cfg = cfg or AllocatorConfig()
    blocked_set = set(blocked_aisles)

    sku_info, slot_info, sku_to_slot, slot_to_sku = _build_lookup_structures(
        sku_master, slot_master, slot_costs, sku_demand_eff
    )

    H = cfg.horizon_nights
    threshold_1 = cfg.move_cost_lambda + cfg.hysteresis_epsilon
    threshold_2 = 2.0 * threshold_1

    obj_before = _compute_accessibility_objective(sku_info, slot_info, sku_to_slot, H)
    remaining_budget = int(cfg.move_budget)
    locked_skus: Set[str] = set()
    locked_slots: Set[str] = set()

    # Pre-compute sorted candidate pools outside the greedy loop (locked items are skipped inline)
    all_empty_slots = sorted(
        [
            slid
            for slid, occ in slot_to_sku.items()
            if occ == "" and slot_info[slid]["aisle_num"] not in blocked_set
        ],
        key=lambda s: slot_info[s]["cost"],
    )
    cand_skus_base = [
        sid for sid in sku_to_slot.keys() if sku_info[sid]["demand"] > 0
    ]
    active_skus_base = [
        sid
        for sid in sku_to_slot.keys()
        if slot_info[sku_to_slot[sid]]["aisle_num"] not in blocked_set
    ]
    skus_a_ranked = sorted(
        [s for s in active_skus_base if sku_info[s]["demand"] > 0],
        key=lambda s: sku_info[s]["demand"] * slot_info[sku_to_slot[s]]["cost"],
        reverse=True,
    )[: 300 + remaining_budget * 2]
    skus_b_by_zone_base = {
        "CHILLED": sorted(
            [s for s in active_skus_base if sku_info[s]["temp_zone"] == "CHILLED"],
            key=lambda s: slot_info[sku_to_slot[s]]["cost"],
        ),
        "AMBIENT": sorted(
            [s for s in active_skus_base if sku_info[s]["temp_zone"] != "CHILLED"],
            key=lambda s: slot_info[sku_to_slot[s]]["cost"],
        ),
    }

    raw_moves: List[dict] = []

    while remaining_budget >= 1:
        best_net_gain = 0.0
        best_action = None

        # Available empty slots remain sorted ascending by C_l
        empty_slots = [slid for slid in all_empty_slots if slid not in locked_slots]

        # 1. Best Single Move (SKU A -> empty bay l, 1 move)
        if empty_slots and remaining_budget >= 1:
            min_empty_cost = slot_info[empty_slots[0]]["cost"]
            for sid in cand_skus_base:
                if sid in locked_skus:
                    continue
                s_data = sku_info[sid]
                cur_sl = sku_to_slot[sid]
                cur_cost = slot_info[cur_sl]["cost"]
                if (
                    cur_cost <= min_empty_cost
                    or H * s_data["demand"] * (cur_cost - min_empty_cost) - threshold_1
                    <= best_net_gain
                ):
                    continue
                for tgt_sl in empty_slots:
                    tgt_data = slot_info[tgt_sl]
                    if tgt_data["cost"] >= cur_cost:
                        break
                    gross_saving = H * s_data["demand"] * (cur_cost - tgt_data["cost"])
                    if gross_saving - threshold_1 <= best_net_gain:
                        break
                    if is_slot_compatible(
                        s_data["temp_zone"],
                        s_data["vol"],
                        s_data["wt"],
                        tgt_data["zone_type"],
                        tgt_data["max_vol"],
                        tgt_data["max_wt"],
                    ):
                        best_net_gain = gross_saving - threshold_1
                        best_action = ("SINGLE_MOVE", sid, cur_sl, tgt_sl, None)
                        break  # empty_slots is sorted ascending by cost -> first valid is best

        # 2. Best Pairwise Swap (SKU A <-> SKU B, 2 moves)
        if remaining_budget >= 2:
            # Potential movers A: top 300 unlocked high demand in costlier bays
            skus_a: List[str] = []
            for s in skus_a_ranked:
                if s not in locked_skus:
                    skus_a.append(s)
                    if len(skus_a) >= 300:
                        break

            for sid_a in skus_a:
                a_data = sku_info[sid_a]
                sl_a = sku_to_slot[sid_a]
                sl_a_data = slot_info[sl_a]
                cost_a = sl_a_data["cost"]
                f_a = a_data["demand"]

                pool_b = skus_b_by_zone_base[
                    "CHILLED" if a_data["temp_zone"] == "CHILLED" else "AMBIENT"
                ]
                for sid_b in pool_b:
                    if sid_b == sid_a or sid_b in locked_skus:
                        continue
                    sl_b = sku_to_slot[sid_b]
                    sl_b_data = slot_info[sl_b]
                    cost_b = sl_b_data["cost"]
                    if cost_b >= cost_a:
                        break  # pool_b sorted ascending by cost_b
                    # Upper bound on possible swap gain with f_b >= 0
                    if H * f_a * (cost_a - cost_b) - threshold_2 <= best_net_gain:
                        break
                    b_data = sku_info[sid_b]
                    f_b = b_data["demand"]
                    if f_a <= f_b:
                        continue
                    gross_swap_saving = H * (f_a - f_b) * (cost_a - cost_b)
                    net_swap_gain = gross_swap_saving - threshold_2
                    if net_swap_gain <= best_net_gain:
                        continue
                    # Joint compatibility Z_A and Z_B
                    if is_slot_compatible(
                        a_data["temp_zone"],
                        a_data["vol"],
                        a_data["wt"],
                        sl_b_data["zone_type"],
                        sl_b_data["max_vol"],
                        sl_b_data["max_wt"],
                    ) and is_slot_compatible(
                        b_data["temp_zone"],
                        b_data["vol"],
                        b_data["wt"],
                        sl_a_data["zone_type"],
                        sl_a_data["max_vol"],
                        sl_a_data["max_wt"],
                    ):
                        best_net_gain = net_swap_gain
                        best_action = ("PAIRWISE_SWAP", sid_a, sl_a, sl_b, sid_b)

        if best_action is None or best_net_gain <= 0.0:
            break

        act_type, sid_a, sl_a, sl_tgt, sid_b = best_action
        if act_type == "SINGLE_MOVE":
            slot_to_sku[sl_a] = ""
            slot_to_sku[sl_tgt] = sid_a
            sku_to_slot[sid_a] = sl_tgt
            locked_skus.add(sid_a)
            locked_slots.update([sl_a, sl_tgt])
            remaining_budget -= 1
            raw_moves.append(
                {
                    "action_type": "SINGLE_MOVE",
                    "aisle_order": slot_info[sl_tgt]["aisle_num"],
                    "sku_id": sid_a,
                    "from_slot_id": sl_a,
                    "to_slot_id": sl_tgt,
                    "swap_partner_sku_id": None,
                    "moves_consumed": 1,
                    "projected_horizon_saving": round(float(best_net_gain), 4),
                    "zone_check_passed": True,
                    "approved": True,
                    "sku_temp_zone": sku_info[sid_a]["temp_zone"],
                    "sku_weight_kg": round(float(sku_info[sid_a]["wt"]), 1),
                    "to_max_weight_kg": round(float(slot_info[sl_tgt]["max_wt"]), 1),
                    "to_zone_type": slot_info[sl_tgt]["zone_type"],
                }
            )
        else:
            assert sid_b is not None
            slot_to_sku[sl_a] = sid_b
            slot_to_sku[sl_tgt] = sid_a
            sku_to_slot[sid_a] = sl_tgt
            sku_to_slot[sid_b] = sl_a
            locked_skus.update([sid_a, sid_b])
            locked_slots.update([sl_a, sl_tgt])
            remaining_budget -= 2
            raw_moves.append(
                {
                    "action_type": "PAIRWISE_SWAP",
                    "aisle_order": min(slot_info[sl_a]["aisle_num"], slot_info[sl_tgt]["aisle_num"]),
                    "sku_id": sid_a,
                    "from_slot_id": sl_a,
                    "to_slot_id": sl_tgt,
                    "swap_partner_sku_id": sid_b,
                    "moves_consumed": 2,
                    "projected_horizon_saving": round(float(best_net_gain), 4),
                    "zone_check_passed": True,
                    "approved": True,
                    "sku_temp_zone": sku_info[sid_a]["temp_zone"],
                    "sku_weight_kg": round(float(sku_info[sid_a]["wt"]), 1),
                    "to_max_weight_kg": round(float(slot_info[sl_tgt]["max_wt"]), 1),
                    "to_zone_type": slot_info[sl_tgt]["zone_type"],
                }
            )

    # Sort emitted checklist by aisle_order for shift execution
    raw_moves.sort(key=lambda m: (m["aisle_order"], -m["projected_horizon_saving"]))
    moves: List[SlottingMove] = []
    for idx, m in enumerate(raw_moves, start=1):
        moves.append(SlottingMove(move_seq=idx, **m))

    updated_slots = slot_master.copy()
    updated_slots["current_sku_id"] = updated_slots["slot_id"].map(slot_to_sku).fillna("")

    obj_after_access = _compute_accessibility_objective(sku_info, slot_info, sku_to_slot, H)
    moves_used = sum(m.moves_consumed for m in moves)
    obj_after_total = obj_after_access + threshold_1 * moves_used
    net_gain = obj_before - obj_after_total

    moves_df = (
        pd.DataFrame([m.model_dump() for m in moves])[SLOTTING_MOVES_COLUMNS]
        if moves
        else pd.DataFrame(columns=SLOTTING_MOVES_COLUMNS)
    )
    violations = verify_layout_constraints(sku_master, updated_slots)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    return AllocationResult(
        moves=moves,
        moves_df=moves_df,
        updated_slot_master=updated_slots,
        moves_used=moves_used,
        objective_before=round(obj_before, 4),
        objective_after=round(obj_after_total, 4),
        net_objective_gain=round(net_gain, 4),
        zone_violations=violations,
        runtime_ms=round(elapsed_ms, 3),
    )


def apply_supervisor_overrides(
    slot_master_before: pd.DataFrame,
    moves: List[SlottingMove],
    rejected_move_seqs: Set[int],
) -> Tuple[pd.DataFrame, List[SlottingMove]]:
    """Recompute updated slot_master when a shift supervisor overrides specific moves."""
    slot_to_sku = (
        slot_master_before.set_index("slot_id")["current_sku_id"].astype(str).to_dict()
    )
    updated_moves: List[SlottingMove] = []

    for m in moves:
        approved = m.move_seq not in rejected_move_seqs
        m_copy = m.model_copy(update={"approved": approved})
        updated_moves.append(m_copy)
        if not approved:
            continue
        if m.action_type == "SINGLE_MOVE":
            slot_to_sku[m.from_slot_id] = ""
            slot_to_sku[m.to_slot_id] = m.sku_id
        else:
            partner = m.swap_partner_sku_id or ""
            slot_to_sku[m.from_slot_id] = partner
            slot_to_sku[m.to_slot_id] = m.sku_id

    out_slots = slot_master_before.copy()
    out_slots["current_sku_id"] = out_slots["slot_id"].map(slot_to_sku).fillna("")
    return out_slots, updated_moves


def verify_subinstance_with_milp(
    sku_master: pd.DataFrame,
    slot_master: pd.DataFrame,
    slot_costs: Dict[str, float],
    sku_demand_eff: Dict[str, float],
    cfg: AllocatorConfig | None = None,
    sub_sku_count: int = 40,
    sub_budget_m: int = 10,
) -> MILPVerificationResult:
    """Benchmark greedy-repair against exact PuLP MILP under the identical objective."""
    cfg = cfg or AllocatorConfig()

    # Select a balanced sub-instance: top-demand SKUs in high-cost slots + low-demand SKUs in low-cost slots
    occupied = slot_master[slot_master["current_sku_id"] != ""].copy()
    occupied["cost"] = occupied["slot_id"].map(slot_costs)
    occupied["demand"] = occupied["current_sku_id"].map(lambda s: sku_demand_eff.get(s, 0.0))

    # Restrict to AMBIENT family SKUs so all pairs are cross-compatible inside sub-instance
    amb_skus = set(sku_master[sku_master["temp_zone"] != "CHILLED"]["sku_id"])
    amb_occ = occupied[occupied["current_sku_id"].isin(amb_skus)]

    half = max(4, sub_sku_count // 2)
    hot_far = amb_occ.sort_values(["demand", "cost"], ascending=[False, False]).head(half)
    remaining_occ = amb_occ[~amb_occ["current_sku_id"].isin(hot_far["current_sku_id"])]
    cold_near = remaining_occ.sort_values(["cost", "demand"], ascending=[True, True]).head(half)

    chosen_occ = pd.concat([hot_far, cold_near], ignore_index=True)
    chosen_sku_ids = list(chosen_occ["current_sku_id"])
    chosen_slot_ids = list(chosen_occ["slot_id"])

    # Add up to 6 best empty ambient slots as slack
    empty_amb = slot_master[
        (slot_master["current_sku_id"] == "") & (slot_master["zone_type"] != "CHILLED")
    ].copy()
    empty_amb["cost"] = empty_amb["slot_id"].map(slot_costs)
    empty_pick = empty_amb.sort_values("cost", ascending=True).head(6)
    sub_slot_ids = chosen_slot_ids + list(empty_pick["slot_id"])

    sub_skus = sku_master[sku_master["sku_id"].isin(chosen_sku_ids)].reset_index(drop=True)
    sub_slots = slot_master[slot_master["slot_id"].isin(sub_slot_ids)].reset_index(drop=True)

    sub_cfg = AllocatorConfig(
        horizon_nights=cfg.horizon_nights,
        move_budget=sub_budget_m,
        move_cost_lambda=cfg.move_cost_lambda,
        hysteresis_epsilon=cfg.hysteresis_epsilon,
        picker_speed_mps=cfg.picker_speed_mps,
        practical_threshold_pct=cfg.practical_threshold_pct,
    )

    # 1. Run greedy-repair on identical sub-instance
    greedy_res = allocate_slotting_moves(
        sku_master=sub_skus,
        slot_master=sub_slots,
        slot_costs=slot_costs,
        sku_demand_eff=sku_demand_eff,
        cfg=sub_cfg,
    )

    # 2. Solve exact PuLP MILP on identical sub-instance
    t_milp0 = time.perf_counter()
    H = sub_cfg.horizon_nights
    move_penalty = sub_cfg.move_cost_lambda + sub_cfg.hysteresis_epsilon

    prev_slot_of = (
        sub_slots[sub_slots["current_sku_id"] != ""]
        .set_index("current_sku_id")["slot_id"]
        .to_dict()
    )

    prob = pulp.LpProblem("MORPHOSLOT_SubInstance_Verify", pulp.LpMinimize)
    sku_list = list(sub_skus["sku_id"])
    slot_list = list(sub_slots["slot_id"])

    sku_rows = sub_skus.set_index("sku_id").to_dict("index")
    slot_rows = sub_slots.set_index("slot_id").to_dict("index")

    # Binary variables x_{s,l} only for compatible pairs (s, l) in Zs
    x: Dict[Tuple[str, str], pulp.LpVariable] = {}
    compat_slots_for: Dict[str, List[str]] = {s: [] for s in sku_list}
    compat_skus_for: Dict[str, List[str]] = {l: [] for l in slot_list}

    for s in sku_list:
        sr = sku_rows[s]
        for l in slot_list:
            lr = slot_rows[l]
            if is_slot_compatible(
                str(sr["temp_zone"]),
                float(sr["unit_volume_m3"]),
                float(sr["unit_weight_kg"]),
                str(lr["zone_type"]),
                float(lr["max_volume_m3"]),
                float(lr["max_weight_kg"]),
            ):
                var = prob.add_variable(f"x_{s}_{l}", cat="Binary")
                x[(s, l)] = var
                compat_slots_for[s].append(l)
                compat_skus_for[l].append(s)

    m = {s: prob.add_variable(f"m_{s}", cat="Binary") for s in sku_list}

    # Objective: H * sum x_sl * f_s^eff * C_l + sum (lambda + eps) * m_s
    prob += (
        pulp.lpSum(
            H * float(sku_demand_eff.get(s, 0.0)) * float(slot_costs[l]) * x[(s, l)]
            for (s, l) in x
        )
        + pulp.lpSum(move_penalty * m[s] for s in sku_list)
    )

    # (1) Every SKU assigned to exactly 1 compatible slot
    for s in sku_list:
        prob += pulp.lpSum(x[(s, l)] for l in compat_slots_for[s]) == 1

    # (2) Every slot capacity <= 1
    for l in slot_list:
        if compat_skus_for[l]:
            prob += pulp.lpSum(x[(s, l)] for s in compat_skus_for[l]) <= 1

    # (4) Move indicator: m_s >= 1 - x_{s, prev_slot(s)}
    for s in sku_list:
        prev_l = prev_slot_of[s]
        if (s, prev_l) in x:
            prob += m[s] >= 1 - x[(s, prev_l)]
        else:
            prob += m[s] == 1

    # (5) Move budget <= M_sub
    prob += pulp.lpSum(m[s] for s in sku_list) <= sub_budget_m

    solver = pulp.getSolver("HiGHS", msg=False, timeLimit=15)
    solve_stats = prob.solve(solver)
    milp_ms = (time.perf_counter() - t_milp0) * 1000.0

    milp_obj = float(pulp.value(prob.objective))
    milp_moves = int(round(sum(float(pulp.value(m[s])) for s in sku_list)))
    gap_pct = (
        max(0.0, (greedy_res.objective_after - milp_obj) / max(abs(milp_obj), 1e-9))
        * 100.0
    )

    status_name = (
        solve_stats.status.name
        if hasattr(solve_stats, "status") and hasattr(solve_stats.status, "name")
        else str(solve_stats)
    )

    return MILPVerificationResult(
        subinstance_skus=len(sku_list),
        subinstance_slots=len(slot_list),
        budget_m=sub_budget_m,
        greedy_objective=round(greedy_res.objective_after, 4),
        milp_objective=round(milp_obj, 4),
        optimality_gap_pct=round(gap_pct, 4),
        greedy_moves_used=greedy_res.moves_used,
        milp_moves_used=milp_moves,
        greedy_runtime_ms=greedy_res.runtime_ms,
        milp_runtime_ms=round(milp_ms, 3),
        milp_status=status_name,
        constraints_verified=(greedy_res.zone_violations == 0),
    )
