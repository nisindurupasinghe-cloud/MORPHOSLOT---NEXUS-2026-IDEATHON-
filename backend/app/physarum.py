"""Coupled Physarum polycephalum Kirchhoff flow-conductance solver.

Implements the biological network model from Section 04 of the Round 1 proposal:
- Reduced-Laplacian Kirchhoff flow conservation (unique ground pressure p_d = 0)
- Discrete Euler conductivity update with seasonal forgetting rate mu and [Dmin, Dmax] bounds
- Dimensionless traffic-penalized edge resistance Rij(t+1) and bay accessibility cost Cl(t+1)
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Dict, Optional, Tuple

import networkx as nx
import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla

from .config import PhysarumConfig
from .warehouse_graph import WarehouseModel, level_accessibility_penalty


@dataclass
class PhysarumStepResult:
    """Output of one nightly Physarum adaptation step."""

    pressures: Dict[str, float]
    edge_fluxes: Dict[Tuple[str, str], float]
    updated_conductivities: Dict[Tuple[str, str], float]
    edge_resistances: Dict[Tuple[str, str], float]
    bay_costs: Dict[str, float]
    q0_calibration: float
    flow_conservation_error: float
    runtime_ms: float


def _edge_key(u: str, v: str) -> Tuple[str, str]:
    return (u, v) if u <= v else (v, u)


def solve_physarum_step(
    warehouse: WarehouseModel,
    bay_loads_w: Dict[str, float],
    cfg: PhysarumConfig | None = None,
    q0_calibration: Optional[float] = None,
    fixed_conductivity: Optional[float] = None,
    mu_override: Optional[float] = None,
    mutate_graph: bool = True,
) -> PhysarumStepResult:
    """Solve Kirchhoff pressures, update edge conductivities Dij, and compute bay costs Cl(t+1).

    Parameters
    ----------
    fixed_conductivity:
        If provided (e.g., 1.0 for Arm C1 ablation), keeps Dij fixed at this value
        while still solving Qij and traffic-penalized Rij/Cl.
    mu_override:
        If provided (e.g., 0.0 for Arm C2 ablation), overrides cfg.mu.
    """
    t0 = time.perf_counter()
    cfg = cfg or PhysarumConfig()
    mu = cfg.mu if mu_override is None else mu_override

    G = warehouse.graph
    nodes = warehouse.node_order
    node_idx = {n: i for i, n in enumerate(nodes)}
    dock_i = node_idx[warehouse.dock_node]
    n_nodes = len(nodes)

    # Build supply/sink vector S: S_l = -w_l for bay sinks, S_d = +sum(w_l)
    supply = np.zeros(n_nodes, dtype=np.float64)
    total_load = 0.0
    for b in warehouse.bay_nodes:
        w = max(0.0, float(bay_loads_w.get(b, 0.0)))
        supply[node_idx[b]] = -w
        total_load += w
    supply[dock_i] = total_load

    # Assemble weighted graph Laplacian L_G with g_ij = D_ij / L_ij
    rows = []
    cols = []
    vals = []
    diag = np.zeros(n_nodes, dtype=np.float64)

    edges_list = list(G.edges(data=True))
    for u, v, data in edges_list:
        iu = node_idx[u]
        iv = node_idx[v]
        length_m = max(float(data["length_m"]), 1e-6)
        d_ij = (
            float(fixed_conductivity)
            if fixed_conductivity is not None
            else float(data["conductivity"])
        )
        g_ij = max(d_ij, cfg.d_min) / length_m
        rows.extend([iu, iv])
        cols.extend([iv, iu])
        vals.extend([-g_ij, -g_ij])
        diag[iu] += g_ij
        diag[iv] += g_ij

    rows.extend(range(n_nodes))
    cols.extend(range(n_nodes))
    vals.extend(diag.tolist())

    laplacian = sp.csc_matrix((vals, (rows, cols)), shape=(n_nodes, n_nodes))

    # Solve reduced Laplacian with ground pressure p_dock = 0
    keep_mask = np.ones(n_nodes, dtype=bool)
    keep_mask[dock_i] = False
    keep_indices = np.where(keep_mask)[0]

    pressures_vec = np.zeros(n_nodes, dtype=np.float64)
    if total_load > 1e-12:
        L_red = laplacian[keep_indices, :][:, keep_indices]
        rhs_red = supply[keep_indices]
        p_red = spla.spsolve(L_red, rhs_red)
        pressures_vec[keep_indices] = p_red

    # Flow conservation residual check: ||L_G * p - S||_inf
    residual = laplacian.dot(pressures_vec) - supply
    flow_conservation_error = float(np.max(np.abs(residual)))

    pressures: Dict[str, float] = {n: float(pressures_vec[node_idx[n]]) for n in nodes}

    # Compute edge fluxes Q_ij = (D_ij / L_ij) * (p_i - p_j)
    edge_fluxes: Dict[Tuple[str, str], float] = {}
    abs_fluxes = []
    for u, v, data in edges_list:
        ek = _edge_key(u, v)
        d_ij = (
            float(fixed_conductivity)
            if fixed_conductivity is not None
            else float(data["conductivity"])
        )
        length_m = max(float(data["length_m"]), 1e-6)
        # Directed flux from ek[0] -> ek[1]
        q_uv = (d_ij / length_m) * (pressures[ek[0]] - pressures[ek[1]])
        edge_fluxes[ek] = float(q_uv)
        abs_fluxes.append(abs(q_uv))

    # Fixed positive Night-1 baseline mean flux calibration constant Q0
    if q0_calibration is None:
        mean_abs_q = float(np.mean(abs_fluxes)) if abs_fluxes else 1.0
        q0_used = max(mean_abs_q, 1e-6)
    else:
        q0_used = max(float(q0_calibration), 1e-6)

    # Update conductivities D_ij(t+1) and compute edge resistances R_ij(t+1)
    updated_conductivities: Dict[Tuple[str, str], float] = {}
    edge_resistances: Dict[Tuple[str, str], float] = {}

    for u, v, data in edges_list:
        ek = _edge_key(u, v)
        length_m = max(float(data["length_m"]), 1e-6)
        q_abs = abs(edge_fluxes[ek])
        q_cap = max(float(data.get("q_cap", cfg.q_cap_default)), 1e-6)
        is_blocked = bool(data.get("blocked", False))

        if fixed_conductivity is not None:
            d_next = float(fixed_conductivity)
        elif is_blocked:
            # Blocked corridor remains clamped at minimum conductivity
            d_next = cfg.d_min
        else:
            d_curr = float(data["conductivity"])
            ratio = q_abs / q0_used
            ratio_gamma = ratio ** cfg.gamma
            f_q = ratio_gamma / (1.0 + ratio_gamma)
            d_raw = d_curr + cfg.dt * (f_q - mu * d_curr)
            d_next = float(np.clip(d_raw, cfg.d_min, cfg.d_max))

        updated_conductivities[ek] = d_next

        # Dimensionless traffic-penalized resistance
        # Blocked corridors also incur severe congestion penalty via lowered q_cap and clamped d_min
        traffic_ratio = q_abs / q_cap
        r_ij = (length_m / (cfg.l_ref * d_next)) + cfg.kappa * (traffic_ratio ** cfg.eta)
        edge_resistances[ek] = float(r_ij)

        if mutate_graph:
            G[u][v]["conductivity"] = d_next
            G[u][v]["flux"] = edge_fluxes[ek]
            G[u][v]["resistance"] = float(r_ij)

    # Compute dock-to-bay shortest-path accessibility proxy C_l(t+1)
    # Build temporary weight attribute on G edges for Dijkstra
    for u, v in G.edges():
        ek = _edge_key(u, v)
        G[u][v]["_r_tmp"] = edge_resistances[ek]

    sp_costs = nx.single_source_dijkstra_path_length(
        G, warehouse.dock_node, weight="_r_tmp"
    )
    bay_costs: Dict[str, float] = {b: float(sp_costs[b]) for b in warehouse.bay_nodes}

    for u, v in G.edges():
        del G[u][v]["_r_tmp"]

    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return PhysarumStepResult(
        pressures=pressures,
        edge_fluxes=edge_fluxes,
        updated_conductivities=updated_conductivities,
        edge_resistances=edge_resistances,
        bay_costs=bay_costs,
        q0_calibration=q0_used,
        flow_conservation_error=flow_conservation_error,
        runtime_ms=round(elapsed_ms, 3),
    )


def compute_slot_accessibility_costs(
    warehouse: WarehouseModel,
    bay_costs: Dict[str, float],
) -> Dict[str, float]:
    """Map bay-node accessibility cost Cl(t+1) + vertical golden-zone offset to every physical slot."""
    layout = warehouse.layout
    penalties = {
        "G": layout.golden_zone_penalty,
        "M": layout.mid_level_penalty,
        "H": layout.high_level_penalty,
    }
    return {
        sid: float(bay_costs[bnid] + penalties.get(lvl, layout.high_level_penalty))
        for sid, bnid, lvl in zip(
            warehouse.slots_df["slot_id"].astype(str).tolist(),
            warehouse.slots_df["bay_node_id"].astype(str).tolist(),
            warehouse.slots_df["level"].astype(str).tolist(),
        )
    }
