"""8,000 m² warehouse graph model G = (V, E), slot master builder, and Zs compatibility rules."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, Iterable, List, Set, Tuple

import networkx as nx
import pandas as pd

from .config import PhysarumConfig, WarehouseLayoutConfig


@dataclass
class WarehouseModel:
    """Container holding the physical aisle graph G=(V, E), slot table, and family blocks Lc."""

    graph: nx.Graph
    dock_node: str
    bay_nodes: List[str]
    node_order: List[str]
    slots_df: pd.DataFrame
    family_blocks: Dict[str, List[str]]
    layout: WarehouseLayoutConfig


def _zone_for_aisle(aisle_num: int, layout: WarehouseLayoutConfig) -> str:
    if aisle_num in layout.chilled_aisles:
        return "CHILLED"
    if aisle_num in layout.heavy_aisles:
        return "AMBIENT_HEAVY"
    return "AMBIENT"


def _slot_limits(zone_type: str, level: str) -> Tuple[float, float]:
    """Return (max_volume_m3, max_weight_kg) for a physical slot."""
    if zone_type == "CHILLED":
        base_vol, base_wt = 0.60, 25.0
    elif zone_type == "AMBIENT_HEAVY":
        base_vol, base_wt = 1.20, 60.0
    else:
        base_vol, base_wt = 0.80, 30.0

    if level == "G":
        return base_vol, base_wt * 1.5
    if level == "M":
        return base_vol, base_wt
    return base_vol * 0.85, base_wt * 0.75


def level_accessibility_penalty(level: str, layout: WarehouseLayoutConfig) -> float:
    """Vertical golden-zone penalty added on top of 2D bay accessibility cost Cl."""
    if level == "G":
        return layout.golden_zone_penalty
    if level == "M":
        return layout.mid_level_penalty
    return layout.high_level_penalty


def build_warehouse_model(
    layout: WarehouseLayoutConfig | None = None,
    physarum: PhysarumConfig | None = None,
    blocked_aisles: Iterable[int] = (),
) -> WarehouseModel:
    """Construct the connected undirected ~8,000 m² graph G = (V, E) and 4,320-slot master table."""
    layout = layout or WarehouseLayoutConfig()
    physarum = physarum or PhysarumConfig()
    blocked_set: Set[int] = set(blocked_aisles)

    G = nx.Graph()
    dock_node = "DOCK"
    G.add_node(
        dock_node,
        kind="dock",
        aisle_num=None,
        x_m=layout.dock_x,
        y_m=layout.dock_y,
        zone_type="DOCK",
    )

    aisle_spacing = layout.width_m / layout.num_aisles  # 5.0 m
    aisle_xs = [aisle_spacing * (i + 0.5) for i in range(layout.num_aisles)]

    # 1. Cross-aisle intersection nodes
    for a_idx in range(1, layout.num_aisles + 1):
        x_m = aisle_xs[a_idx - 1]
        zone = _zone_for_aisle(a_idx, layout)
        for c_idx, y_m in enumerate(layout.cross_aisle_ys):
            nid = f"X_{a_idx:02d}_{c_idx}"
            G.add_node(
                nid,
                kind="intersection",
                aisle_num=a_idx,
                x_m=round(x_m, 2),
                y_m=round(y_m, 2),
                zone_type=zone,
            )

    # 2. Horizontal cross-aisle edges (connect dock at front cross-aisle midpoint)
    front_left_aisle = layout.num_aisles // 2
    front_right_aisle = front_left_aisle + 1

    for c_idx in range(len(layout.cross_aisle_ys)):
        cap_multiplier = 2.5 if c_idx == 0 else 1.5  # Cross-aisles handle higher aggregate flow
        for a_idx in range(1, layout.num_aisles):
            u = f"X_{a_idx:02d}_{c_idx}"
            v = f"X_{a_idx + 1:02d}_{c_idx}"
            if c_idx == 0 and a_idx == front_left_aisle:
                dx_left = abs(layout.dock_x - aisle_xs[a_idx - 1])
                dx_right = abs(aisle_xs[a_idx] - layout.dock_x)
                G.add_edge(
                    u,
                    dock_node,
                    length_m=max(dx_left, 0.5),
                    conductivity=physarum.d_init,
                    q_cap=physarum.q_cap_default * cap_multiplier,
                    aisle_num=None,
                    blocked=False,
                )
                G.add_edge(
                    dock_node,
                    v,
                    length_m=max(dx_right, 0.5),
                    conductivity=physarum.d_init,
                    q_cap=physarum.q_cap_default * cap_multiplier,
                    aisle_num=None,
                    blocked=False,
                )
            else:
                G.add_edge(
                    u,
                    v,
                    length_m=aisle_spacing,
                    conductivity=physarum.d_init,
                    q_cap=physarum.q_cap_default * cap_multiplier,
                    aisle_num=None,
                    blocked=False,
                )

    # 3. Vertical storage aisles, bay-access nodes, and slot_master records
    bay_nodes: List[str] = []
    slot_rows: List[dict] = []

    half_span = layout.cross_aisle_ys[1] - layout.cross_aisle_ys[0]  # 40.0 m
    bay_step = half_span / (layout.bays_per_half_aisle + 1)  # ~5.71 m or clean 5, 11, ...

    # Use clean integer-like spacing inside 0..40 and 40..80
    front_ys = [5.0 + 6.0 * k for k in range(layout.bays_per_half_aisle)]  # 5,11,17,23,29,35
    back_ys = [45.0 + 6.0 * k for k in range(layout.bays_per_half_aisle)]  # 45,51,57,63,69,75
    if layout.bays_per_half_aisle != 6:
        front_ys = [round(layout.cross_aisle_ys[0] + bay_step * (k + 1), 2) for k in range(layout.bays_per_half_aisle)]
        back_ys = [round(layout.cross_aisle_ys[1] + bay_step * (k + 1), 2) for k in range(layout.bays_per_half_aisle)]

    for a_idx in range(1, layout.num_aisles + 1):
        x_m = round(aisle_xs[a_idx - 1], 2)
        zone = _zone_for_aisle(a_idx, layout)
        aisle_id = f"A{a_idx:02d}"
        is_blocked = a_idx in blocked_set
        edge_q_cap = physarum.q_cap_default * (0.20 if is_blocked else 1.0)
        edge_d_init = physarum.d_min if is_blocked else physarum.d_init

        for half_idx, ys in enumerate([front_ys, back_ys]):
            prev_node = f"X_{a_idx:02d}_{half_idx}"
            end_node = f"X_{a_idx:02d}_{half_idx + 1}"
            prev_y = layout.cross_aisle_ys[half_idx]

            for k, y_m in enumerate(ys):
                bay_seq = half_idx * layout.bays_per_half_aisle + k + 1
                bay_node_id = f"B_{a_idx:02d}_{bay_seq:02d}"
                bay_nodes.append(bay_node_id)
                G.add_node(
                    bay_node_id,
                    kind="bay",
                    aisle_num=a_idx,
                    x_m=x_m,
                    y_m=y_m,
                    zone_type=zone,
                )
                G.add_edge(
                    prev_node,
                    bay_node_id,
                    length_m=round(abs(y_m - prev_y), 2),
                    conductivity=edge_d_init,
                    q_cap=edge_q_cap,
                    aisle_num=a_idx,
                    blocked=is_blocked,
                )

                for face in layout.faces_per_bay_node:
                    for level in layout.levels_per_face:
                        max_vol, max_wt = _slot_limits(zone, level)
                        for pos in range(1, layout.positions_per_level + 1):
                            slot_id = f"{aisle_id}-{bay_seq:02d}-{face}-{level}{pos}"
                            slot_rows.append(
                                {
                                    "slot_id": slot_id,
                                    "bay_node_id": bay_node_id,
                                    "aisle_id": aisle_id,
                                    "aisle_num": a_idx,
                                    "zone_type": zone,
                                    "level": level,
                                    "x_m": x_m,
                                    "y_m": y_m,
                                    "max_volume_m3": round(max_vol, 3),
                                    "max_weight_kg": round(max_wt, 2),
                                    "current_sku_id": "",
                                }
                            )

                prev_node = bay_node_id
                prev_y = y_m

            end_y = layout.cross_aisle_ys[half_idx + 1]
            G.add_edge(
                prev_node,
                end_node,
                length_m=round(abs(end_y - prev_y), 2),
                conductivity=edge_d_init,
                q_cap=edge_q_cap,
                aisle_num=a_idx,
                blocked=is_blocked,
            )

    slots_df = pd.DataFrame(slot_rows)
    family_blocks = _build_family_zone_blocks(bay_nodes, layout)
    node_order = list(G.nodes())

    return WarehouseModel(
        graph=G,
        dock_node=dock_node,
        bay_nodes=bay_nodes,
        node_order=node_order,
        slots_df=slots_df,
        family_blocks=family_blocks,
        layout=layout,
    )


def _build_family_zone_blocks(
    bay_nodes: List[str],
    layout: WarehouseLayoutConfig,
) -> Dict[str, List[str]]:
    """Map 25 product families F01..F25 to fixed, placement-independent bay blocks Lc."""
    chilled_bays = [b for b in bay_nodes if int(b.split("_")[1]) in layout.chilled_aisles]
    heavy_bays = [b for b in bay_nodes if int(b.split("_")[1]) in layout.heavy_aisles]
    ambient_bays = [
        b
        for b in bay_nodes
        if int(b.split("_")[1]) not in layout.chilled_aisles
        and int(b.split("_")[1]) not in layout.heavy_aisles
    ]

    blocks: Dict[str, List[str]] = {}
    # F01..F05 -> 5 chilled families partitioned evenly across chilled bays
    for idx in range(5):
        fid = f"F{idx + 1:02d}"
        blocks[fid] = chilled_bays[idx::5]

    # F06..F20 -> 15 ambient families partitioned across standard ambient bays
    for idx in range(15):
        fid = f"F{idx + 6:02d}"
        blocks[fid] = ambient_bays[idx::15]

    # F21..F25 -> 5 heavy/bulk families partitioned across heavy ambient bays
    for idx in range(5):
        fid = f"F{idx + 21:02d}"
        blocks[fid] = heavy_bays[idx::5]

    return blocks


def is_slot_compatible(
    sku_temp_zone: str,
    sku_volume_m3: float,
    sku_weight_kg: float,
    slot_zone_type: str,
    slot_max_volume_m3: float,
    slot_max_weight_kg: float,
) -> bool:
    """Deterministic hard compatibility set Zs (thermal, volume, and weight locks)."""
    if sku_temp_zone == "CHILLED":
        if slot_zone_type != "CHILLED":
            return False
    else:
        # Ambient SKUs must not consume scarce chilled slots
        if slot_zone_type == "CHILLED":
            return False

    if sku_volume_m3 > slot_max_volume_m3 + 1e-9:
        return False
    if sku_weight_kg > slot_max_weight_kg + 1e-9:
        return False
    return True
