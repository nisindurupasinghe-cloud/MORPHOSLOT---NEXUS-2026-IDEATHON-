"""Independent S-shape picker routing simulator and KPI evaluator (KPIs 1-4).

Evaluates physical order-picking travel distance on the ~8,000 m² warehouse floor
using an identical deterministic two-block S-shape (traversal) routing policy
across all benchmark arms.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Dict, Iterable, List, Sequence, Tuple

import numpy as np
import pandas as pd
from scipy.stats import spearmanr

from .config import WarehouseLayoutConfig


def compute_order_sshape_distance(
    picks: Sequence[Tuple[int, float]],
    layout: WarehouseLayoutConfig,
    blocked_aisles: Iterable[int] = (),
) -> float:
    """Compute deterministic two-block S-shape traversal distance (meters) for one order.

    picks: sequence of (aisle_num, y_m) pairs for the order's SKUs.
    Uses front cross-aisle (y=0), middle cross-aisle (y=40), and rear cross-aisle (y=80).
    Blocked aisles incur a detour penalty if an order must still pick from them.
    """
    if not picks:
        return 0.0

    aisle_spacing = layout.width_m / layout.num_aisles
    aisle_x = lambda a: aisle_spacing * (a - 0.5)
    y_front = layout.cross_aisle_ys[0]  # 0.0
    y_mid = layout.cross_aisle_ys[1]  # 40.0
    y_back = layout.cross_aisle_ys[2]  # 80.0
    half_depth = y_mid - y_front
    back_depth = y_back - y_mid

    blocked_set = set(blocked_aisles)

    front_picks: Dict[int, List[float]] = defaultdict(list)
    back_picks: Dict[int, List[float]] = defaultdict(list)

    for a_num, y_m in picks:
        if y_m <= y_mid:
            front_picks[a_num].append(y_m)
        else:
            back_picks[a_num].append(y_m)

    total_dist = 0.0
    dock_x = layout.dock_x

    # Congestion / detour penalty when routing through a blocked/compromised aisle
    blocked_detour_m = 0.0
    visited_aisles = set(front_picks.keys()) | set(back_picks.keys())
    for a in visited_aisles:
        if a in blocked_set:
            blocked_detour_m += 18.0  # Fixed aisle-bypass / manual detour cost

    if not back_picks:
        # Front block only (0 .. 40m)
        aisles = sorted(front_picks.keys())
        x_min = aisle_x(aisles[0])
        x_max = aisle_x(aisles[-1])
        # Horizontal travel: Dock -> span [x_min, x_max] -> Dock
        span = x_max - x_min
        if dock_x <= x_min:
            horiz = 2.0 * (x_max - dock_x)
        elif dock_x >= x_max:
            horiz = 2.0 * (dock_x - x_min)
        else:
            horiz = 2.0 * span

        k = len(aisles)
        if k == 1:
            max_y = max(front_picks[aisles[0]])
            vert = 2.0 * (max_y - y_front)
        elif k % 2 == 0:
            vert = k * half_depth
        else:
            # Traverse first k-1 aisles fully, return inside last aisle
            last_y = max(front_picks[aisles[-1]])
            vert = (k - 1) * half_depth + 2.0 * (last_y - y_front)

        return float(horiz + vert + blocked_detour_m)

    # Picks extend into back block (40 .. 80m)
    all_aisles = sorted(visited_aisles)
    x_min = aisle_x(all_aisles[0])
    x_max = aisle_x(all_aisles[-1])
    if dock_x <= x_min:
        horiz = 2.0 * (x_max - dock_x)
    elif dock_x >= x_max:
        horiz = 2.0 * (dock_x - x_min)
    else:
        horiz = 2.0 * (x_max - x_min)

    back_aisles = sorted(back_picks.keys())
    kb = len(back_aisles)
    if kb == 1:
        max_by = max(back_picks[back_aisles[0]])
        # Enter back block via 1 aisle and return to y_mid, plus front traversal
        back_vert = 2.0 * (max_by - y_mid)
    elif kb % 2 == 0:
        back_vert = kb * back_depth
    else:
        last_by = max(back_picks[back_aisles[-1]])
        back_vert = (kb - 1) * back_depth + 2.0 * (last_by - y_mid)

    # Front block vertical traversal needed to reach back block and pick front items
    front_aisles = sorted(front_picks.keys())
    extra_front_only = [a for a in front_aisles if a not in back_picks]
    kf = len(front_aisles) + (0 if kb >= 2 else 1)
    # At minimum, 2 front corridors are traversed to enter/exit the back block if kb >= 2,
    # or 2 * half_depth along a single aisle if kb == 1.
    if kb == 1:
        # Enter via back_aisles[0] from y=0 -> y_mid -> back_y -> y=0
        front_vert = 2.0 * half_depth
        for a in extra_front_only:
            front_vert += 2.0 * (max(front_picks[a]) - y_front)
    else:
        # Two boundary crossings between front and back blocks + any extra front-only returns
        front_vert = 2.0 * half_depth
        for a in extra_front_only:
            front_vert += 2.0 * (max(front_picks[a]) - y_front)

    total_dist = horiz + front_vert + back_vert + blocked_detour_m
    return float(total_dist)


def evaluate_orders_sshape(
    order_lines: pd.DataFrame,
    slot_master: pd.DataFrame,
    layout: WarehouseLayoutConfig,
    night_day: int,
    blocked_aisles: Iterable[int] = (),
) -> Tuple[float, float, float]:
    """Evaluate KPI 1 (mean & total S-shape distance) and KPI 4 (aisle traffic Gini).

    Evaluates orders on `night_day` using each SKU's *current* slot in `slot_master`.
    Returns (mean_pick_distance_m, total_pick_distance_m, aisle_traffic_gini).
    """
    sub = order_lines[order_lines["night_day"] == night_day]
    if sub.empty:
        return 0.0, 0.0, 0.0

    occupied = slot_master[slot_master["current_sku_id"] != ""]
    sku_loc: Dict[str, Tuple[int, float]] = {
        sid: (int(anum), float(ym))
        for sid, anum, ym in zip(
            occupied["current_sku_id"].astype(str).tolist(),
            occupied["aisle_num"].astype(int).tolist(),
            occupied["y_m"].astype(float).tolist(),
        )
    }

    # Group picks by (shift_id, order_id)
    order_picks: Dict[Tuple[int, str], List[Tuple[int, float]]] = defaultdict(list)
    shift_aisle_counts: Dict[int, np.ndarray] = {
        1: np.zeros(layout.num_aisles, dtype=np.float64),
        2: np.zeros(layout.num_aisles, dtype=np.float64),
        3: np.zeros(layout.num_aisles, dtype=np.float64),
    }

    for sid, sh, oid in zip(
        sub["sku_id"].astype(str).tolist(),
        sub["shift_id"].astype(int).tolist(),
        sub["order_id"].astype(str).tolist(),
    ):
        loc = sku_loc.get(sid)
        if loc is None:
            continue
        order_picks[(sh, oid)].append(loc)
        if sh in shift_aisle_counts and 1 <= loc[0] <= layout.num_aisles:
            shift_aisle_counts[sh][loc[0] - 1] += 1.0

    if not order_picks:
        return 0.0, 0.0, 0.0

    distances = [
        compute_order_sshape_distance(picks, layout, blocked_aisles=blocked_aisles)
        for picks in order_picks.values()
    ]
    total_dist = float(np.sum(distances))
    mean_dist = float(np.mean(distances))

    ginis = [_gini(counts) for counts in shift_aisle_counts.values() if counts.sum() > 0]
    mean_gini = float(np.mean(ginis)) if ginis else 0.0

    return round(mean_dist, 4), round(total_dist, 4), round(mean_gini, 4)


def _gini(values: np.ndarray) -> float:
    """Compute Gini coefficient of a non-negative 1D array."""
    arr = np.sort(np.asarray(values, dtype=np.float64))
    total = float(arr.sum())
    if total <= 0.0 or len(arr) == 0:
        return 0.0
    n = len(arr)
    idx = np.arange(1, n + 1, dtype=np.float64)
    return float((2.0 * np.sum(idx * arr)) / (n * total) - (n + 1.0) / n)


def compute_perishable_golden_share(
    sku_master: pd.DataFrame,
    slot_master: pd.DataFrame,
    slot_costs: Dict[str, float],
    sku_demand_eff: Dict[str, float],
) -> float:
    """KPI 3: % of high-velocity chilled/expiry SKUs in low-Cl golden/mid bays inside valid zones."""
    perish = sku_master[
        (sku_master["temp_zone"] == "CHILLED") | (sku_master["expiry_sensitive"] == True)  # noqa: E712
    ].copy()
    if perish.empty:
        return 0.0

    perish["demand"] = perish["sku_id"].map(lambda s: sku_demand_eff.get(s, 0.0))
    cutoff = float(perish["demand"].quantile(0.75))
    high_vel = perish[perish["demand"] >= max(cutoff, 1e-9)]
    if high_vel.empty:
        return 0.0

    occ = slot_master[slot_master["current_sku_id"] != ""]
    sku_to_slot = {
        sid: (slid, zt, lvl)
        for sid, slid, zt, lvl in zip(
            occ["current_sku_id"].astype(str).tolist(),
            occ["slot_id"].astype(str).tolist(),
            occ["zone_type"].astype(str).tolist(),
            occ["level"].astype(str).tolist(),
        )
    }

    # Low-Cl threshold per thermal zone: bottom 35% of Cl within that zone
    chilled_costs = [
        slot_costs[slid]
        for slid, zt in zip(
            slot_master["slot_id"].astype(str).tolist(),
            slot_master["zone_type"].astype(str).tolist(),
        )
        if zt == "CHILLED"
    ]
    ambient_costs = [
        slot_costs[slid]
        for slid, zt in zip(
            slot_master["slot_id"].astype(str).tolist(),
            slot_master["zone_type"].astype(str).tolist(),
        )
        if zt != "CHILLED"
    ]
    chilled_thresh = float(np.quantile(chilled_costs, 0.35)) if chilled_costs else 0.0
    ambient_thresh = float(np.quantile(ambient_costs, 0.35)) if ambient_costs else 0.0

    in_golden = 0
    for sid in high_vel["sku_id"].astype(str).tolist():
        slot = sku_to_slot.get(sid)
        if slot is None:
            continue
        slid, zt, lvl = slot
        cost = slot_costs[slid]
        thresh = chilled_thresh if zt == "CHILLED" else ambient_thresh
        if cost <= thresh and lvl in ("G", "M"):
            in_golden += 1

    return round(100.0 * in_golden / len(high_vel), 2)


def compute_spearman_cost_correlation(
    bay_costs: Dict[str, float],
    static_bay_distances: Dict[str, float],
) -> float:
    """Diagnostic C4: Spearman rank correlation between Cl(t+1) and static dock distance."""
    bays = sorted(bay_costs.keys())
    c_vals = [bay_costs[b] for b in bays]
    d_vals = [static_bay_distances[b] for b in bays]
    rho, _ = spearmanr(c_vals, d_vals)
    return round(float(rho) if not np.isnan(rho) else 0.0, 4)
