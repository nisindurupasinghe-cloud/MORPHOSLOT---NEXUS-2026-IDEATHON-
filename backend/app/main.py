"""FastAPI backend for MORPHOSLOT adaptive warehouse slotting sidecar."""

from __future__ import annotations

import copy
import io
import json
import os
import threading
import uuid
from collections import OrderedDict
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path
from typing import Dict, List, Literal, Optional, Set, Tuple

import networkx as nx
import pandas as pd
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .ai_assist import (
    FAMILY_CATALOG,
    ApplyQuarantineRequest,
    CopilotCommandRequest,
    QuarantineTriageRequest,
    ShiftBriefRequest,
    apply_verified_quarantine_resolutions,
    detect_demand_surges,
    generate_shift_brief,
    get_default_gemini_model,
    get_gemini_key_count,
    is_gemini_configured,
    parse_supervisor_command,
    triage_quarantine_batch,
)
from .allocator import (
    allocate_slotting_moves,
    apply_supervisor_overrides,
    verify_layout_constraints,
    verify_subinstance_with_milp,
)
from .config import (
    AllocatorConfig,
    GeneratorConfig,
    PhysarumConfig,
    WarehouseLayoutConfig,
)
from .generate import generate_synthetic_scenario
from .ingest import (
    IngestedBatch,
    SchemaValidationError,
    compute_nightly_demand,
    ingest_wms_tables,
)
from .metrics import (
    build_order_sshape_route,
    compute_perishable_golden_share,
    compute_spearman_cost_correlation,
    evaluate_orders_sshape,
)
from .physarum import compute_slot_accessibility_costs, solve_physarum_step
from .schemas import SLOTTING_MOVES_COLUMNS, EdgeState, NodeState, SlottingMove
from .warehouse_graph import WarehouseModel, build_warehouse_model

@asynccontextmanager
async def lifespan(_app: FastAPI):
    if "PYTEST_CURRENT_TEST" not in os.environ:
        def _warm() -> None:
            try:
                _get_cached_synthetic_scenario(
                    seed=42,
                    num_skus=4000,
                    num_nights=20,
                    seasonal_flip_night=10,
                    orders_per_night=320,
                    missing_id_rate=0.03,
                    demand_multiplier=1.0,
                    blocked_tuple=(),
                )
            except Exception:
                pass
            try:
                _run_timeline_simulation(
                    seed=42,
                    num_skus=1200,
                    num_nights=20,
                    seasonal_flip_night=10,
                    orders_per_night=160,
                    missing_id_rate=0.03,
                    demand_multiplier=1.0,
                    move_budget=25,
                    horizon_nights=7,
                    move_cost_lambda=4.0,
                    hysteresis_epsilon=1.5,
                    mu=0.22,
                    gamma=1.6,
                    kappa=0.35,
                    blocked_tuple=(),
                )
            except Exception:
                pass

        threading.Thread(target=_warm, name="morphoslot-prewarm", daemon=True).start()
    yield


app = FastAPI(
    title="MORPHOSLOT API",
    description="Physarum-inspired adaptive slotting sidecar for legacy warehouses",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(GZipMiddleware, minimum_size=1000)

DATA_DIR = Path(__file__).resolve().parents[1] / "data"
BENCHMARK_PATH = DATA_DIR / "benchmark_results.json"
FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"


class _SessionEntry:
    def __init__(
        self,
        warehouse: WarehouseModel,
        batch: IngestedBatch,
        eval_orders: pd.DataFrame,
        night_day: int,
        slot_costs: Dict[str, float],
        sku_demand_eff: Dict[str, float],
        moves: List[SlottingMove],
        blocked_aisles: Tuple[int, ...],
        kpis_before: dict,
        mean_d_coi: float,
        move_budget: int,
        phys_cfg: Optional[PhysarumConfig] = None,
        alloc_cfg: Optional[AllocatorConfig] = None,
        promo_multipliers: Optional[Dict[str, float]] = None,
        move_cadence: str = "daily",
        data_label: str = "SYNTHETIC_CALIBRATED_GENERATOR",
        kpis_after: Optional[dict] = None,
        baseline_coi: Optional[dict] = None,
    ) -> None:
        self.warehouse = warehouse
        self.batch = batch
        self.eval_orders = eval_orders
        self.night_day = night_day
        self.slot_costs = slot_costs
        self.sku_demand_eff = sku_demand_eff
        self.moves = moves
        self.latest_moves = list(moves)
        self.blocked_aisles = blocked_aisles
        self.kpis_before = kpis_before
        self.kpis_after = dict(kpis_after or {})
        self.baseline_coi = dict(baseline_coi or {"mean_pick_distance_m": mean_d_coi})
        self.mean_d_coi = mean_d_coi
        self.move_budget = move_budget
        self.phys_cfg = phys_cfg or PhysarumConfig()
        self.alloc_cfg = alloc_cfg or AllocatorConfig(move_budget=move_budget)
        self.promo_multipliers = dict(promo_multipliers or {})
        self.move_cadence = move_cadence
        self.data_label = data_label


# Bounded in-memory LRU session store for supervisor override recalculations
_SESSION_STORE: "OrderedDict[str, _SessionEntry]" = OrderedDict()
_MAX_SESSIONS = 16


def _save_session(session_id: str, entry: _SessionEntry) -> None:
    _SESSION_STORE[session_id] = entry
    _SESSION_STORE.move_to_end(session_id)
    while len(_SESSION_STORE) > _MAX_SESSIONS:
        _SESSION_STORE.popitem(last=False)


class LiveSimRequest(BaseModel):
    seed: int = 42
    num_skus: int = Field(default=4000, ge=200, le=4200)
    num_nights: int = Field(default=20, ge=4, le=40)
    seasonal_flip_night: int = Field(default=10, ge=2, le=30)
    target_night: int = Field(default=18, ge=1, le=40)
    orders_per_night: int = Field(default=320, ge=30, le=1200)
    missing_id_rate: float = Field(default=0.03, ge=0.0, le=0.35)
    demand_multiplier: float = Field(default=1.0, ge=0.5, le=2.5)
    move_budget: int = Field(default=25, ge=1, le=100)
    move_cadence: Literal["daily", "twice_weekly", "weekly"] = "daily"
    horizon_nights: int = Field(default=7, ge=1, le=30)
    move_cost_lambda: float = Field(default=4.0, ge=0.0, le=50.0)
    hysteresis_epsilon: float = Field(default=1.5, ge=0.0, le=20.0)
    mu: float = Field(default=0.22, ge=0.0, le=0.95)
    gamma: float = Field(default=1.6, ge=0.2, le=4.0)
    kappa: float = Field(default=0.35, ge=0.0, le=3.0)
    blocked_aisles: List[int] = Field(default_factory=list)
    promo_family_multipliers: Dict[str, float] = Field(default_factory=dict)


class OverrideRequest(BaseModel):
    session_id: str
    rejected_move_seqs: List[int] = Field(default_factory=list)


class MilpRequest(BaseModel):
    seed: int = 42
    num_skus: int = Field(default=1000, ge=100, le=4000)
    sub_sku_count: int = Field(default=40, ge=10, le=80)
    sub_budget_m: int = Field(default=10, ge=2, le=25)


class TimelineSimRequest(BaseModel):
    seed: int = 42
    num_skus: int = Field(default=1200, ge=200, le=4000)
    num_nights: int = Field(default=20, ge=6, le=30)
    seasonal_flip_night: int = Field(default=10, ge=2, le=25)
    orders_per_night: int = Field(default=160, ge=40, le=600)
    missing_id_rate: float = Field(default=0.03, ge=0.0, le=0.30)
    demand_multiplier: float = Field(default=1.0, ge=0.5, le=2.0)
    move_budget: int = Field(default=25, ge=5, le=80)
    horizon_nights: int = Field(default=7, ge=1, le=20)
    move_cost_lambda: float = Field(default=4.0, ge=0.0, le=30.0)
    hysteresis_epsilon: float = Field(default=1.5, ge=0.0, le=15.0)
    mu: float = Field(default=0.22, ge=0.0, le=0.90)
    gamma: float = Field(default=1.6, ge=0.2, le=4.0)
    kappa: float = Field(default=0.35, ge=0.0, le=2.5)
    blocked_aisles: List[int] = Field(default_factory=list)


def _serialize_graph(
    wh: WarehouseModel,
    phys_res,
    bay_loads_w: Dict[str, float],
) -> Tuple[List[NodeState], List[EdgeState]]:
    nodes_out: List[NodeState] = []
    for nid in wh.node_order:
        nd = wh.graph.nodes[nid]
        nodes_out.append(
            NodeState(
                node_id=nid,
                kind=nd["kind"],
                aisle_num=nd.get("aisle_num"),
                x_m=float(nd["x_m"]),
                y_m=float(nd["y_m"]),
                pressure=round(float(phys_res.pressures.get(nid, 0.0)), 4),
                accessibility_cost=round(float(phys_res.bay_costs.get(nid, 0.0)), 4),
                sink_load=round(float(bay_loads_w.get(nid, 0.0)), 3),
                zone_type=nd.get("zone_type"),
            )
        )

    edges_out: List[EdgeState] = []
    for u, v, data in wh.graph.edges(data=True):
        ek = (u, v) if u <= v else (v, u)
        edges_out.append(
            EdgeState(
                source=u,
                target=v,
                length_m=float(data["length_m"]),
                conductivity=round(float(phys_res.updated_conductivities[ek]), 4),
                flux=round(float(phys_res.edge_fluxes[ek]), 3),
                resistance=round(float(phys_res.edge_resistances[ek]), 4),
                capacity=float(data.get("q_cap", 180.0)),
                blocked=bool(data.get("blocked", False)),
            )
        )
    return nodes_out, edges_out


def _run_pipeline_on_batch(
    wh: WarehouseModel,
    batch: IngestedBatch,
    eval_orders: pd.DataFrame,
    target_night: int,
    phys_cfg: PhysarumConfig,
    alloc_cfg: AllocatorConfig,
    blocked_aisles: Tuple[int, ...],
    promo_multipliers: Dict[str, float],
    warmup_nights: int = 4,
    move_cadence: str = "daily",
    session_id: str = "live-default",
    data_label: str = "SYNTHETIC_CALIBRATED_GENERATOR",
) -> dict:
    """Run Physarum warm-up + allocation + COI baseline comparison on an IngestedBatch."""
    cadence_days = {"daily": 1, "twice_weekly": 3, "weekly": 7}.get(move_cadence, 1)
    if cadence_days == 1:
        exec_night = target_night
    else:
        rem = target_night % cadence_days
        exec_night = target_night if rem == 0 else max(1, target_night - rem)

    # Warm up Physarum conductance daily across trailing nights up to target_night
    start_n = min(max(1, target_night - warmup_nights + 1), exec_night)
    q0_cal = None
    phys_res = None
    demand = None
    exec_slot_costs = None

    for n in range(start_n, target_night + 1):
        demand = compute_nightly_demand(
            batch=batch,
            family_blocks=wh.family_blocks,
            bay_nodes=wh.bay_nodes,
            night_day=n,
            promo_family_multipliers=promo_multipliers,
            window_nights=2,
        )
        phys_res = solve_physarum_step(
            warehouse=wh,
            bay_loads_w=demand.bay_loads_w,
            cfg=phys_cfg,
            q0_calibration=q0_cal,
        )
        q0_cal = phys_res.q0_calibration
        if n == exec_night:
            exec_slot_costs = compute_slot_accessibility_costs(wh, phys_res.bay_costs)

    assert phys_res is not None and demand is not None
    slot_costs = compute_slot_accessibility_costs(wh, phys_res.bay_costs)
    alloc_slot_costs = exec_slot_costs if exec_slot_costs is not None else slot_costs

    # Evaluate BEFORE (stale/current layout)
    mean_d_before, tot_d_before, gini_before = evaluate_orders_sshape(
        eval_orders, batch.slot_master, wh.layout, target_night, blocked_aisles=blocked_aisles
    )
    perish_before = compute_perishable_golden_share(
        batch.sku_master, batch.slot_master, slot_costs, demand.sku_demand_eff
    )
    viol_before = verify_layout_constraints(batch.sku_master, batch.slot_master)

    # Run MORPHOSLOT allocator (using accessibility costs from the scheduled rebalance night)
    alloc_res = allocate_slotting_moves(
        sku_master=batch.sku_master,
        slot_master=batch.slot_master,
        slot_costs=alloc_slot_costs,
        sku_demand_eff=demand.sku_demand_eff,
        cfg=alloc_cfg,
        blocked_aisles=blocked_aisles,
    )

    mean_d_after, tot_d_after, gini_after = evaluate_orders_sshape(
        eval_orders,
        alloc_res.updated_slot_master,
        wh.layout,
        target_night,
        blocked_aisles=blocked_aisles,
    )
    perish_after = compute_perishable_golden_share(
        batch.sku_master,
        alloc_res.updated_slot_master,
        slot_costs,
        demand.sku_demand_eff,
    )

    # Fair COI baseline comparison on the exact same night & move budget
    static_dists = nx.single_source_dijkstra_path_length(
        wh.graph, wh.dock_node, weight="length_m"
    )
    static_bay_costs = {b: float(static_dists[b]) / phys_cfg.l_ref for b in wh.bay_nodes}
    static_slot_costs = compute_slot_accessibility_costs(wh, static_bay_costs)
    mean_vol = float(batch.sku_master["unit_volume_m3"].mean())
    coi_demand = {
        sid: val * (mean_vol / max(vol, 1e-4))
        for sid, vol in zip(
            batch.sku_master["sku_id"].astype(str).tolist(),
            batch.sku_master["unit_volume_m3"].astype(float).tolist(),
        )
        for val in [demand.sku_demand_eff.get(sid, 0.0)]
    }
    coi_alloc = allocate_slotting_moves(
        sku_master=batch.sku_master,
        slot_master=batch.slot_master,
        slot_costs=static_slot_costs,
        sku_demand_eff=coi_demand,
        cfg=alloc_cfg,
        blocked_aisles=blocked_aisles,
    )
    mean_d_coi, _, gini_coi = evaluate_orders_sshape(
        eval_orders,
        coi_alloc.updated_slot_master,
        wh.layout,
        target_night,
        blocked_aisles=blocked_aisles,
    )

    rho = compute_spearman_cost_correlation(
        phys_res.bay_costs, {b: float(static_dists[b]) for b in wh.bay_nodes}
    )

    nodes_out, edges_out = _serialize_graph(wh, phys_res, demand.bay_loads_w)

    kpis_before = {
        "mean_pick_distance_m": mean_d_before,
        "total_pick_distance_m": tot_d_before,
        "aisle_traffic_gini": gini_before,
        "perishable_golden_share_pct": perish_before,
        "zone_violations": viol_before,
    }
    kpis_after = {
        "mean_pick_distance_m": mean_d_after,
        "total_pick_distance_m": tot_d_after,
        "aisle_traffic_gini": gini_after,
        "perishable_golden_share_pct": perish_after,
        "moves_used": alloc_res.moves_used,
        "move_budget": alloc_cfg.move_budget,
        "move_cadence": move_cadence,
        "cadence_interval_days": cadence_days,
        "last_rebalance_night": exec_night,
        "is_rebalance_night": exec_night == target_night,
        "budget_compliance": alloc_res.moves_used <= alloc_cfg.move_budget,
        "zone_violations": alloc_res.zone_violations,
        "flow_conservation_error": phys_res.flow_conservation_error,
        "spearman_cl_vs_static": rho,
        "physarum_runtime_ms": phys_res.runtime_ms,
        "allocator_runtime_ms": alloc_res.runtime_ms,
        "distance_reduction_vs_before_pct": round(
            100.0 * (mean_d_before - mean_d_after) / max(mean_d_before, 1e-9), 2
        ),
        "distance_reduction_vs_coi_pct": round(
            100.0 * (mean_d_coi - mean_d_after) / max(mean_d_coi, 1e-9), 2
        ),
    }

    baseline_coi = {
        "mean_pick_distance_m": mean_d_coi,
        "aisle_traffic_gini": gini_coi,
        "moves_used": coi_alloc.moves_used,
    }

    _save_session(
        session_id,
        _SessionEntry(
            warehouse=wh,
            batch=batch,
            eval_orders=eval_orders,
            night_day=target_night,
            slot_costs=slot_costs,
            sku_demand_eff=demand.sku_demand_eff,
            moves=alloc_res.moves,
            blocked_aisles=blocked_aisles,
            kpis_before=kpis_before,
            mean_d_coi=mean_d_coi,
            move_budget=alloc_cfg.move_budget,
            phys_cfg=phys_cfg,
            alloc_cfg=alloc_cfg,
            promo_multipliers=promo_multipliers,
            move_cadence=move_cadence,
            data_label=data_label,
            kpis_after=kpis_after,
            baseline_coi=baseline_coi,
        ),
    )

    csv_str = alloc_res.moves_df.to_csv(index=False)
    family_summary = [
        {"family_id": fam, "effective_picks": round(val, 2)}
        for fam, val in sorted(demand.family_demand.items(), key=lambda kv: -kv[1])[:10]
    ]

    return {
        "session_id": session_id,
        "data_source": data_label,
        "target_night": target_night,
        "ingestion_summary": batch.summary.model_dump(),
        "master_warnings": batch.master_warnings,
        "kpis_before": kpis_before,
        "kpis_after": kpis_after,
        "baseline_coi": baseline_coi,
        "top_families": family_summary,
        "moves": [m.model_dump() for m in alloc_res.moves],
        "slotting_moves_csv": csv_str,
        "graph_nodes": [n.model_dump() for n in nodes_out],
        "graph_edges": [e.model_dump() for e in edges_out],
    }


@app.get("/api/health")
def health() -> dict:
    return {
        "status": "ok",
        "service": "MORPHOSLOT",
        "benchmark_cached": BENCHMARK_PATH.exists(),
        "ai_copilot_configured": is_gemini_configured(),
        "ai_copilot_key_count": get_gemini_key_count(),
        "ai_model_default": get_default_gemini_model(),
        "simulation_disclaimer": (
            "Synthetic / calibrated simulation data is clearly labelled and must not be "
            "interpreted as empirical facility savings."
        ),
    }


@lru_cache(maxsize=8)
def _get_cached_synthetic_scenario(
    seed: int,
    num_skus: int,
    num_nights: int,
    seasonal_flip_night: int,
    orders_per_night: int,
    missing_id_rate: float,
    demand_multiplier: float,
    blocked_tuple: Tuple[int, ...],
):
    gen_cfg = GeneratorConfig(
        num_skus=num_skus,
        num_nights=num_nights,
        seasonal_flip_night=seasonal_flip_night,
        orders_per_night=orders_per_night,
        missing_id_rate=missing_id_rate,
        seed=seed,
    )
    return generate_synthetic_scenario(
        gen_cfg=gen_cfg,
        physarum_cfg=PhysarumConfig(),
        blocked_aisles=blocked_tuple,
        demand_multiplier=demand_multiplier,
    )


@app.post("/api/simulate-live")
def simulate_live(req: LiveSimRequest) -> dict:
    target_n = min(req.target_night, req.num_nights)
    phys_cfg = PhysarumConfig(mu=req.mu, gamma=req.gamma, kappa=req.kappa)
    alloc_cfg = AllocatorConfig(
        horizon_nights=req.horizon_nights,
        move_budget=req.move_budget,
        move_cost_lambda=req.move_cost_lambda,
        hysteresis_epsilon=req.hysteresis_epsilon,
    )
    blocked_tuple = tuple(sorted({a for a in req.blocked_aisles if 1 <= a <= 20}))
    sc = _get_cached_synthetic_scenario(
        seed=req.seed,
        num_skus=req.num_skus,
        num_nights=req.num_nights,
        seasonal_flip_night=min(req.seasonal_flip_night, req.num_nights - 1),
        orders_per_night=req.orders_per_night,
        missing_id_rate=req.missing_id_rate,
        demand_multiplier=req.demand_multiplier,
        blocked_tuple=blocked_tuple,
    )
    # Clone cached graph and mutable DataFrames so repeated solver tweaks never mutate cached state
    wh = WarehouseModel(
        graph=copy.deepcopy(sc.warehouse.graph),
        dock_node=sc.warehouse.dock_node,
        bay_nodes=list(sc.warehouse.bay_nodes),
        node_order=list(sc.warehouse.node_order),
        slots_df=sc.slot_master.copy(),
        family_blocks=sc.warehouse.family_blocks,
        layout=sc.warehouse.layout,
    )
    batch = ingest_wms_tables(
        sc.sku_master.copy(), sc.slot_master.copy(), sc.order_lines.copy()
    )
    sid = f"sim-{uuid.uuid4().hex[:12]}"
    return _run_pipeline_on_batch(
        wh=wh,
        batch=batch,
        eval_orders=sc.clean_order_lines,
        target_night=target_n,
        phys_cfg=phys_cfg,
        alloc_cfg=alloc_cfg,
        blocked_aisles=blocked_tuple,
        promo_multipliers=req.promo_family_multipliers,
        move_cadence=req.move_cadence,
        session_id=sid,
        data_label="SYNTHETIC_CALIBRATED_GENERATOR",
    )


@lru_cache(maxsize=6)
def _run_timeline_simulation(
    seed: int,
    num_skus: int,
    num_nights: int,
    seasonal_flip_night: int,
    orders_per_night: int,
    missing_id_rate: float,
    demand_multiplier: float,
    move_budget: int,
    horizon_nights: int,
    move_cost_lambda: float,
    hysteresis_epsilon: float,
    mu: float,
    gamma: float,
    kappa: float,
    blocked_tuple: Tuple[int, ...],
) -> dict:
    """Run full multi-night evolution (N1..N_total) for 2D/2.5D visual playback and S-shape order race."""
    flip_night = min(seasonal_flip_night, num_nights - 1)
    phys_cfg = PhysarumConfig(mu=mu, gamma=gamma, kappa=kappa)
    alloc_cfg = AllocatorConfig(
        horizon_nights=horizon_nights,
        move_budget=move_budget,
        move_cost_lambda=move_cost_lambda,
        hysteresis_epsilon=hysteresis_epsilon,
    )

    sc = _get_cached_synthetic_scenario(
        seed=seed,
        num_skus=num_skus,
        num_nights=num_nights,
        seasonal_flip_night=flip_night,
        orders_per_night=orders_per_night,
        missing_id_rate=missing_id_rate,
        demand_multiplier=demand_multiplier,
        blocked_tuple=blocked_tuple,
    )

    wh = WarehouseModel(
        graph=copy.deepcopy(sc.warehouse.graph),
        dock_node=sc.warehouse.dock_node,
        bay_nodes=list(sc.warehouse.bay_nodes),
        node_order=list(sc.warehouse.node_order),
        slots_df=sc.slot_master.copy(),
        family_blocks=sc.warehouse.family_blocks,
        layout=sc.warehouse.layout,
    )
    batch = ingest_wms_tables(
        sc.sku_master.copy(), sc.slot_master.copy(), sc.order_lines.copy()
    )

    # Static layout geometry for frontend rendering
    layout_nodes = []
    for nid in wh.node_order:
        nd = wh.graph.nodes[nid]
        layout_nodes.append(
            {
                "node_id": nid,
                "kind": nd["kind"],
                "aisle_num": nd.get("aisle_num"),
                "x_m": float(nd["x_m"]),
                "y_m": float(nd["y_m"]),
                "zone_type": nd.get("zone_type"),
            }
        )
    edge_pairs: List[Tuple[str, str]] = []
    layout_edges = []
    for u, v, data in wh.graph.edges(data=True):
        ek = (u, v) if u <= v else (v, u)
        edge_pairs.append(ek)
        layout_edges.append(
            {
                "source": u,
                "target": v,
                "length_m": float(data["length_m"]),
                "capacity": float(data.get("q_cap", 180.0)),
                "blocked": bool(data.get("blocked", False)),
            }
        )

    bay_ids = list(wh.bay_nodes)
    bay_idx_map = {bid: idx for idx, bid in enumerate(bay_ids)}

    # Static dock accessibility costs for Arm B (Demand-Weighted COI)
    static_dists = nx.single_source_dijkstra_path_length(
        wh.graph, wh.dock_node, weight="length_m"
    )
    static_bay_costs = {b: float(static_dists[b]) / phys_cfg.l_ref for b in wh.bay_nodes}
    static_slot_costs = compute_slot_accessibility_costs(wh, static_bay_costs)
    mean_vol = float(batch.sku_master["unit_volume_m3"].mean())
    sku_vols = batch.sku_master.set_index("sku_id")["unit_volume_m3"].to_dict()

    static_slots = batch.slot_master.copy()
    coi_slots = batch.slot_master.copy()
    morph_slots = batch.slot_master.copy()

    # Pre-slice clean orders by night_day once for fast per-night evaluation
    empty_orders_df = sc.clean_order_lines.iloc[0:0]
    orders_by_night: Dict[int, pd.DataFrame] = {
        int(n): grp for n, grp in sc.clean_order_lines.groupby("night_day", sort=False)
    }
    order_count_by_night: Dict[int, int] = {
        n: int(grp.groupby(["shift_id", "order_id"], sort=False).ngroups)
        for n, grp in orders_by_night.items()
    }

    # Pre-index static slot assignments once for O(N) static_bay_level_hot calculation
    lvl_map = {"G": 0, "M": 1, "H": 2}
    static_occ_rows = static_slots[static_slots["current_sku_id"] != ""]
    static_occ_indices: List[Tuple[int, int, str]] = []
    for bnid, lvl, sid in zip(
        static_occ_rows["bay_node_id"].astype(str).tolist(),
        static_occ_rows["level"].astype(str).tolist(),
        static_occ_rows["current_sku_id"].astype(str).tolist(),
    ):
        b_i = bay_idx_map.get(bnid)
        l_i = lvl_map.get(lvl)
        if b_i is not None and l_i is not None:
            static_occ_indices.append((b_i, l_i, sid))

    q0_cal = None
    cumulative_moves = 0
    frames = []
    last_demand_eff: Dict[str, float] = {}

    for night in range(1, num_nights + 1):
        demand = compute_nightly_demand(
            batch=batch,
            family_blocks=wh.family_blocks,
            bay_nodes=wh.bay_nodes,
            night_day=night,
            window_nights=2,
        )
        last_demand_eff = demand.sku_demand_eff

        phys_res = solve_physarum_step(
            warehouse=wh,
            bay_loads_w=demand.bay_loads_w,
            cfg=phys_cfg,
            q0_calibration=q0_cal,
        )
        q0_cal = phys_res.q0_calibration
        slot_costs = compute_slot_accessibility_costs(wh, phys_res.bay_costs)

        morph_alloc = allocate_slotting_moves(
            sku_master=batch.sku_master,
            slot_master=morph_slots,
            slot_costs=slot_costs,
            sku_demand_eff=demand.sku_demand_eff,
            cfg=alloc_cfg,
            blocked_aisles=blocked_tuple,
        )
        morph_slots = morph_alloc.updated_slot_master
        cumulative_moves += morph_alloc.moves_used

        coi_demand = {
            sid: val * (mean_vol / max(float(sku_vols.get(sid, mean_vol)), 1e-4))
            for sid, val in demand.sku_demand_eff.items()
        }
        coi_alloc = allocate_slotting_moves(
            sku_master=batch.sku_master,
            slot_master=coi_slots,
            slot_costs=static_slot_costs,
            sku_demand_eff=coi_demand,
            cfg=alloc_cfg,
            blocked_aisles=blocked_tuple,
        )
        coi_slots = coi_alloc.updated_slot_master

        night_orders = orders_by_night.get(night, empty_orders_df)
        mean_static, tot_static, gini_static = evaluate_orders_sshape(
            night_orders, static_slots, wh.layout, night, blocked_aisles=blocked_tuple
        )
        mean_coi, _, _ = evaluate_orders_sshape(
            night_orders, coi_slots, wh.layout, night, blocked_aisles=blocked_tuple
        )
        mean_morph, tot_morph, gini_morph = evaluate_orders_sshape(
            night_orders, morph_slots, wh.layout, night, blocked_aisles=blocked_tuple
        )

        perish_static = compute_perishable_golden_share(
            batch.sku_master, static_slots, slot_costs, demand.sku_demand_eff
        )
        perish_morph = compute_perishable_golden_share(
            batch.sku_master, morph_slots, slot_costs, demand.sku_demand_eff
        )
        viol = morph_alloc.zone_violations

        # Per-bay vertical tier velocity & occupancy (G, M, H) for 2.5D rack view
        level_hot = [[0.0, 0.0, 0.0] for _ in bay_ids]
        level_occ = [[0, 0, 0] for _ in bay_ids]
        occ_rows = morph_slots[morph_slots["current_sku_id"] != ""]
        for bnid, lvl, sid in zip(
            occ_rows["bay_node_id"].astype(str).tolist(),
            occ_rows["level"].astype(str).tolist(),
            occ_rows["current_sku_id"].astype(str).tolist(),
        ):
            b_i = bay_idx_map.get(bnid)
            l_i = lvl_map.get(lvl)
            if b_i is not None and l_i is not None:
                level_occ[b_i][l_i] += 1
                level_hot[b_i][l_i] += float(demand.sku_demand_eff.get(sid, 0.0))

        static_level_hot = [[0.0, 0.0, 0.0] for _ in bay_ids]
        for b_i, l_i, sid in static_occ_indices:
            static_level_hot[b_i][l_i] += float(demand.sku_demand_eff.get(sid, 0.0))

        level_hot_rounded = [
            [round(v[0], 2), round(v[1], 2), round(v[2], 2)] for v in level_hot
        ]
        static_level_hot_rounded = [
            [round(v[0], 1), round(v[1], 1), round(v[2], 1)] for v in static_level_hot
        ]

        top_fams = [
            {"family_id": fid, "effective_picks": round(float(val), 1)}
            for fid, val in sorted(demand.family_demand.items(), key=lambda kv: -kv[1])[:6]
        ]

        frames.append(
            {
                "night_day": night,
                "is_seasonal_flip": night == flip_night,
                "bay_costs": [round(float(phys_res.bay_costs.get(b, 0.0)), 3) for b in bay_ids],
                "bay_pressures": [round(float(phys_res.pressures.get(b, 0.0)), 3) for b in bay_ids],
                "bay_loads": [round(float(demand.bay_loads_w.get(b, 0.0)), 2) for b in bay_ids],
                "edge_conductivities": [
                    round(float(phys_res.updated_conductivities[ek]), 3) for ek in edge_pairs
                ],
                "edge_fluxes": [
                    round(float(phys_res.edge_fluxes[ek]), 2) for ek in edge_pairs
                ],
                "edge_resistances": [
                    round(float(phys_res.edge_resistances[ek]), 3) for ek in edge_pairs
                ],
                "bay_level_hot": level_hot_rounded,
                "static_bay_level_hot": static_level_hot_rounded,
                "bay_level_occ": level_occ,
                "moves": [m.model_dump() for m in morph_alloc.moves],
                "metrics": {
                    "static_abc_distance_m": round(mean_static, 2),
                    "coi_distance_m": round(mean_coi, 2),
                    "morphoslot_distance_m": round(mean_morph, 2),
                    "total_static_distance_m": round(tot_static, 1),
                    "total_morphoslot_distance_m": round(tot_morph, 1),
                    "order_count": order_count_by_night.get(night, 0),
                    "aisle_gini_static": round(gini_static, 4),
                    "aisle_gini_morphoslot": round(gini_morph, 4),
                    "perishable_golden_static_pct": round(perish_static, 2),
                    "perishable_golden_morphoslot_pct": round(perish_morph, 2),
                    "moves_used": morph_alloc.moves_used,
                    "cumulative_moves": cumulative_moves,
                    "zone_violations": viol,
                    "flow_conservation_error": float(phys_res.flow_conservation_error),
                },
                "top_families": top_fams,
            }
        )

    # Build SKU metadata lookup & slot lookup maps for final night S-shape order race
    sku_meta = {}
    for row in batch.sku_master.itertuples(index=False):
        sku_meta[str(row.sku_id)] = {
            "family_id": str(row.family_id),
            "temp_zone": str(row.temp_zone),
            "expiry_sensitive": bool(row.expiry_sensitive),
        }

    def _slot_lookup(df: pd.DataFrame) -> Dict[str, dict]:
        occ = df[df["current_sku_id"] != ""]
        out: Dict[str, dict] = {}
        for row in occ.itertuples(index=False):
            sid = str(row.current_sku_id)
            meta = sku_meta.get(sid, {})
            out[sid] = {
                "sku_id": sid,
                "slot_id": str(row.slot_id),
                "bay_node_id": str(row.bay_node_id),
                "aisle_num": int(row.aisle_num),
                "x_m": float(row.x_m),
                "y_m": float(row.y_m),
                "level": str(row.level),
                "zone_type": str(row.zone_type),
                "temp_zone": meta.get("temp_zone", "AMBIENT"),
                "expiry_sensitive": meta.get("expiry_sensitive", False),
            }
        return out

    static_sku_loc = _slot_lookup(static_slots)
    morph_sku_loc = _slot_lookup(morph_slots)

    final_orders_df = sc.clean_order_lines[sc.clean_order_lines["night_day"] == num_nights]
    candidate_races = []
    for (sh_id, ord_id), grp in final_orders_df.groupby(["shift_id", "order_id"], sort=False):
        unique_skus = list(dict.fromkeys(grp["sku_id"].astype(str).tolist()))
        if len(unique_skus) < 4:
            continue
        static_items = [static_sku_loc[s] for s in unique_skus if s in static_sku_loc]
        morph_items = [morph_sku_loc[s] for s in unique_skus if s in morph_sku_loc]
        if len(static_items) < 4 or len(morph_items) < 4:
            continue

        s_route = build_order_sshape_route(static_items, wh.layout, blocked_aisles=blocked_tuple)
        m_route = build_order_sshape_route(morph_items, wh.layout, blocked_aisles=blocked_tuple)
        saved_m = round(s_route["distance_m"] - m_route["distance_m"], 2)
        saved_pct = round(100.0 * saved_m / max(s_route["distance_m"], 1e-9), 2)

        sku_comparison = []
        for s in unique_skus:
            st = static_sku_loc.get(s)
            mo = morph_sku_loc.get(s)
            if not st or not mo:
                continue
            sku_comparison.append(
                {
                    "sku_id": s,
                    "temp_zone": st["temp_zone"],
                    "expiry_sensitive": st["expiry_sensitive"],
                    "static_slot_id": st["slot_id"],
                    "morph_slot_id": mo["slot_id"],
                    "static_level": st["level"],
                    "morph_level": mo["level"],
                    "relocated": st["slot_id"] != mo["slot_id"],
                }
            )

        candidate_races.append(
            {
                "order_id": str(ord_id),
                "shift_id": int(sh_id),
                "sku_count": len(sku_comparison),
                "relocated_sku_count": sum(1 for r in sku_comparison if r["relocated"]),
                "distance_saved_m": saved_m,
                "distance_saved_pct": saved_pct,
                "static_route": s_route,
                "morphoslot_route": m_route,
                "sku_comparison": sku_comparison,
            }
        )
        if len(candidate_races) >= 60:
            break

    # Balanced selection: top improved + median + honest edge/tradeoff order
    candidate_races.sort(key=lambda r: -r["distance_saved_m"])
    sample_orders: List[dict] = []
    if len(candidate_races) <= 8:
        sample_orders = candidate_races
    else:
        top_part = candidate_races[:5]
        mid_idx = len(candidate_races) // 2
        mid_part = candidate_races[mid_idx : mid_idx + 2]
        tail_part = [candidate_races[-1]]
        seen_ids = set()
        for item in top_part + mid_part + tail_part:
            if item["order_id"] not in seen_ids:
                seen_ids.add(item["order_id"])
                sample_orders.append(item)

    # Final-night & initial Static ABC per-bay 3-tier rack inventory (top 4 SKUs per level by eff_picks)
    def _build_bay_inventory(df: pd.DataFrame) -> Dict[str, Dict[str, List[dict]]]:
        inv: Dict[str, Dict[str, List[dict]]] = {
            b: {"G": [], "M": [], "H": []} for b in bay_ids
        }
        occ = df[df["current_sku_id"] != ""]
        for row in occ.itertuples(index=False):
            bnid = str(row.bay_node_id)
            lvl = str(row.level)
            sid = str(row.current_sku_id)
            if bnid in inv and lvl in ("G", "M", "H"):
                meta = sku_meta.get(sid, {})
                inv[bnid][lvl].append(
                    {
                        "slot_id": str(row.slot_id),
                        "sku_id": sid,
                        "family_id": meta.get("family_id", ""),
                        "temp_zone": meta.get("temp_zone", "AMBIENT"),
                        "expiry_sensitive": bool(meta.get("expiry_sensitive", False)),
                        "eff_picks": round(float(last_demand_eff.get(sid, 0.0)), 2),
                    }
                )
        for tiers in inv.values():
            for lvl in ("G", "M", "H"):
                tiers[lvl].sort(key=lambda item: -item["eff_picks"])
                tiers[lvl] = tiers[lvl][:4]
        return inv

    bay_inventory_final = _build_bay_inventory(morph_slots)
    bay_inventory_initial = _build_bay_inventory(static_slots)

    return {
        "data_source": "SYNTHETIC_CALIBRATED_GENERATOR",
        "metadata": {
            "seed": seed,
            "num_skus": num_skus,
            "num_nights": num_nights,
            "seasonal_flip_night": flip_night,
            "orders_per_night": orders_per_night,
            "move_budget": move_budget,
            "blocked_aisles": list(blocked_tuple),
            "picker_speed_mps": alloc_cfg.picker_speed_mps,
        },
        "layout": {
            "nodes": layout_nodes,
            "bay_node_ids": bay_ids,
            "edges": layout_edges,
        },
        "frames": frames,
        "sample_orders": sample_orders,
        "bay_inventory_final": bay_inventory_final,
        "bay_inventory_initial": bay_inventory_initial,
    }


@app.post("/api/simulate-timeline")
def simulate_timeline(req: TimelineSimRequest) -> dict:
    blocked_tuple = tuple(sorted({a for a in req.blocked_aisles if 1 <= a <= 20}))
    return _run_timeline_simulation(
        seed=req.seed,
        num_skus=req.num_skus,
        num_nights=req.num_nights,
        seasonal_flip_night=req.seasonal_flip_night,
        orders_per_night=req.orders_per_night,
        missing_id_rate=req.missing_id_rate,
        demand_multiplier=req.demand_multiplier,
        move_budget=req.move_budget,
        horizon_nights=req.horizon_nights,
        move_cost_lambda=req.move_cost_lambda,
        hysteresis_epsilon=req.hysteresis_epsilon,
        mu=req.mu,
        gamma=req.gamma,
        kappa=req.kappa,
        blocked_tuple=blocked_tuple,
    )


@app.post("/api/upload-csv")
async def upload_csv(
    sku_master: UploadFile = File(...),
    slot_master: UploadFile = File(...),
    order_lines: UploadFile = File(...),
    target_night: int = Form(1),
    move_budget: int = Form(25),
    move_cadence: str = Form("daily"),
    horizon_nights: int = Form(7),
    move_cost_lambda: float = Form(4.0),
    hysteresis_epsilon: float = Form(1.5),
    mu: float = Form(0.22),
    gamma: float = Form(1.6),
    kappa: float = Form(0.35),
    blocked_aisles: str = Form(""),
    promo_family_multipliers: str = Form("{}"),
) -> dict:
    if move_cadence not in ("daily", "twice_weekly", "weekly"):
        raise HTTPException(
            status_code=400,
            detail="move_cadence must be one of: daily, twice_weekly, weekly.",
        )

    try:
        parsed_promos_raw = json.loads(promo_family_multipliers or "{}")
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid promo_family_multipliers JSON: {exc}",
        ) from exc
    if not isinstance(parsed_promos_raw, dict):
        raise HTTPException(
            status_code=400,
            detail="promo_family_multipliers must be a JSON object mapping family_id to multiplier.",
        )
    parsed_promos: Dict[str, float] = {}
    for k, v in parsed_promos_raw.items():
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            raise HTTPException(
                status_code=400,
                detail=f"Promo multiplier for {k} must be a number.",
            )
        parsed_promos[str(k)] = float(v)

    sku_bytes = await sku_master.read()
    slot_bytes = await slot_master.read()
    order_bytes = await order_lines.read()

    try:
        batch = ingest_wms_tables(sku_bytes, slot_bytes, order_bytes)
    except SchemaValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"CSV parse failed: {exc}") from exc

    blocked_tuple = tuple(
        sorted({int(x.strip()) for x in blocked_aisles.split(",") if x.strip().isdigit() and 1 <= int(x.strip()) <= 20})
    )
    phys_cfg = PhysarumConfig(mu=mu, gamma=gamma, kappa=kappa)
    alloc_cfg = AllocatorConfig(
        horizon_nights=horizon_nights,
        move_budget=move_budget,
        move_cost_lambda=move_cost_lambda,
        hysteresis_epsilon=hysteresis_epsilon,
    )

    wh = build_warehouse_model(
        layout=WarehouseLayoutConfig(),
        physarum=phys_cfg,
        blocked_aisles=blocked_tuple,
    )
    valid_bays = set(wh.bay_nodes)
    uploaded_bays = set(batch.slot_master["bay_node_id"].astype(str).tolist())
    unknown_bays = sorted(uploaded_bays - valid_bays)
    if unknown_bays:
        sample = ", ".join(unknown_bays[:5])
        raise HTTPException(
            status_code=400,
            detail=f"slot_master.csv contains unknown bay_node_id values: {sample}",
        )

    # Align warehouse slots with uploaded slot_master
    wh.slots_df = batch.slot_master.copy()

    max_night = (
        int(batch.valid_order_lines["night_day"].max())
        if not batch.valid_order_lines.empty
        else 1
    )
    chosen_night = min(max(1, target_night), max_night)

    return _run_pipeline_on_batch(
        wh=wh,
        batch=batch,
        eval_orders=batch.valid_order_lines,
        target_night=chosen_night,
        phys_cfg=phys_cfg,
        alloc_cfg=alloc_cfg,
        blocked_aisles=blocked_tuple,
        promo_multipliers=parsed_promos,
        move_cadence=move_cadence,
        session_id=f"upload-{uuid.uuid4().hex[:12]}",
        data_label="USER_UPLOADED_CSV",
    )


@app.post("/api/apply-overrides")
def apply_overrides(req: OverrideRequest) -> dict:
    entry = _SESSION_STORE.get(req.session_id)
    if entry is None:
        raise HTTPException(
            status_code=404, detail="Session expired or not found; re-run simulation."
        )

    rejected: Set[int] = set(req.rejected_move_seqs)
    updated_slots, updated_moves = apply_supervisor_overrides(
        entry.batch.slot_master, entry.moves, rejected
    )
    viol = verify_layout_constraints(entry.batch.sku_master, updated_slots)

    mean_d, tot_d, gini = evaluate_orders_sshape(
        entry.eval_orders,
        updated_slots,
        entry.warehouse.layout,
        entry.night_day,
        blocked_aisles=entry.blocked_aisles,
    )
    perish = compute_perishable_golden_share(
        entry.batch.sku_master, updated_slots, entry.slot_costs, entry.sku_demand_eff
    )
    moves_used = sum(m.moves_consumed for m in updated_moves if m.approved)
    moves_df = (
        pd.DataFrame([m.model_dump() for m in updated_moves])[SLOTTING_MOVES_COLUMNS]
        if updated_moves
        else pd.DataFrame(columns=SLOTTING_MOVES_COLUMNS)
    )
    before_d = entry.kpis_before["mean_pick_distance_m"]
    updated_kpis_after = {
        "mean_pick_distance_m": mean_d,
        "total_pick_distance_m": tot_d,
        "aisle_traffic_gini": gini,
        "perishable_golden_share_pct": perish,
        "moves_used": moves_used,
        "budget_compliance": moves_used <= entry.move_budget,
        "zone_violations": viol,
        "distance_reduction_vs_before_pct": round(
            100.0 * (before_d - mean_d) / max(before_d, 1e-9), 2
        ),
        "distance_reduction_vs_coi_pct": round(
            100.0 * (entry.mean_d_coi - mean_d) / max(entry.mean_d_coi, 1e-9), 2
        ),
    }
    entry.latest_moves = list(updated_moves)
    entry.kpis_after.update(updated_kpis_after)

    return {
        "session_id": req.session_id,
        "moves": [m.model_dump() for m in updated_moves],
        "slotting_moves_csv": moves_df.to_csv(index=False),
        "kpis_after": updated_kpis_after,
    }


@app.get("/api/ai/family-catalog")
def get_ai_family_catalog() -> dict:
    return {"families": FAMILY_CATALOG}


@app.post("/api/ai/parse-command")
def ai_parse_command(req: CopilotCommandRequest) -> dict:
    return parse_supervisor_command(req.command, req.current_params).model_dump()


@app.post("/api/ai/shift-brief")
def ai_shift_brief(req: ShiftBriefRequest) -> dict:
    entry = _SESSION_STORE.get(req.session_id)
    if entry is None:
        raise HTTPException(
            status_code=404, detail="Session expired or not found; re-run simulation."
        )
    return generate_shift_brief(
        session_id=req.session_id,
        target_night=entry.night_day,
        kpis_before=entry.kpis_before,
        kpis_after=entry.kpis_after,
        baseline_coi=entry.baseline_coi,
        moves=entry.latest_moves,
        blocked_aisles=entry.blocked_aisles,
        promo_multipliers=entry.promo_multipliers,
        quarantined_rows=entry.batch.summary.quarantined_rows,
    ).model_dump()


@app.get("/api/ai/surge-alerts/{session_id}")
def ai_surge_alerts(session_id: str) -> dict:
    entry = _SESSION_STORE.get(session_id)
    if entry is None:
        raise HTTPException(
            status_code=404, detail="Session expired or not found; re-run simulation."
        )
    return detect_demand_surges(
        session_id=session_id,
        valid_order_lines=entry.batch.valid_order_lines,
        sku_master=entry.batch.sku_master,
        target_night=entry.night_day,
        active_promos=entry.promo_multipliers,
    ).model_dump()


@app.post("/api/ai/quarantine-triage")
def ai_quarantine_triage(req: QuarantineTriageRequest) -> dict:
    entry = _SESSION_STORE.get(req.session_id)
    if entry is None:
        raise HTTPException(
            status_code=404, detail="Session expired or not found; re-run simulation."
        )
    return triage_quarantine_batch(
        session_id=req.session_id,
        batch=entry.batch,
        max_rows=req.max_rows,
    ).model_dump()


@app.post("/api/ai/apply-quarantine-resolutions")
def ai_apply_quarantine_resolutions(req: ApplyQuarantineRequest) -> dict:
    entry = _SESSION_STORE.get(req.session_id)
    if entry is None:
        raise HTTPException(
            status_code=404, detail="Session expired or not found; re-run simulation."
        )
    repaired_batch, resolved_count = apply_verified_quarantine_resolutions(
        batch=entry.batch,
        approved_row_indices=req.approved_row_indices,
        approve_all_exact=req.approve_all_exact,
    )
    wh_clone = WarehouseModel(
        graph=copy.deepcopy(entry.warehouse.graph),
        dock_node=entry.warehouse.dock_node,
        bay_nodes=list(entry.warehouse.bay_nodes),
        node_order=list(entry.warehouse.node_order),
        slots_df=repaired_batch.slot_master.copy(),
        family_blocks=entry.warehouse.family_blocks,
        layout=entry.warehouse.layout,
    )
    eval_orders_next = (
        repaired_batch.valid_order_lines
        if entry.data_label == "USER_UPLOADED_CSV"
        else entry.eval_orders
    )
    new_sid = f"tri-{uuid.uuid4().hex[:12]}"
    result = _run_pipeline_on_batch(
        wh=wh_clone,
        batch=repaired_batch,
        eval_orders=eval_orders_next,
        target_night=entry.night_day,
        phys_cfg=entry.phys_cfg,
        alloc_cfg=entry.alloc_cfg,
        blocked_aisles=entry.blocked_aisles,
        promo_multipliers=entry.promo_multipliers,
        move_cadence=entry.move_cadence,
        session_id=new_sid,
        data_label=entry.data_label,
    )
    result["resolved_quarantine_rows"] = resolved_count
    return result


@app.post("/api/verify-milp")
def verify_milp_live(req: MilpRequest) -> dict:
    sc = generate_synthetic_scenario(
        GeneratorConfig(
            num_skus=req.num_skus,
            num_nights=14,
            seasonal_flip_night=7,
            orders_per_night=200,
            seed=req.seed,
        )
    )
    batch = ingest_wms_tables(sc.sku_master, sc.slot_master, sc.order_lines)
    demand = compute_nightly_demand(
        batch=batch,
        family_blocks=sc.warehouse.family_blocks,
        bay_nodes=sc.warehouse.bay_nodes,
        night_day=12,
        window_nights=2,
    )
    phys = solve_physarum_step(
        warehouse=sc.warehouse, bay_loads_w=demand.bay_loads_w, cfg=PhysarumConfig()
    )
    slot_costs = compute_slot_accessibility_costs(sc.warehouse, phys.bay_costs)
    res = verify_subinstance_with_milp(
        sku_master=batch.sku_master,
        slot_master=batch.slot_master,
        slot_costs=slot_costs,
        sku_demand_eff=demand.sku_demand_eff,
        cfg=AllocatorConfig(),
        sub_sku_count=req.sub_sku_count,
        sub_budget_m=req.sub_budget_m,
    )
    return res.__dict__


@app.get("/api/benchmark")
def get_benchmark() -> dict:
    if not BENCHMARK_PATH.exists():
        raise HTTPException(
            status_code=404,
            detail="Cached benchmark_results.json not found. Run scripts/run_benchmark.py first.",
        )
    return json.loads(BENCHMARK_PATH.read_text(encoding="utf-8"))


@app.get("/api/sample-csv/{table_name}")
def download_sample_csv(table_name: str, seed: int = 42, num_skus: int = 800) -> PlainTextResponse:
    if table_name not in ("sku_master", "slot_master", "order_lines"):
        raise HTTPException(status_code=404, detail="Unknown sample table name.")
    sc = generate_synthetic_scenario(
        GeneratorConfig(
            num_skus=max(200, min(num_skus, 4000)),
            num_nights=12,
            seasonal_flip_night=6,
            orders_per_night=150,
            missing_id_rate=0.05,
            seed=seed,
        )
    )
    df = getattr(sc, table_name)
    buf = io.StringIO()
    df.to_csv(buf, index=False)
    return PlainTextResponse(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{table_name}.csv"'},
    )


# Serve built React frontend when running unified Docker deployment
if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        target = FRONTEND_DIST / full_path
        if full_path and target.is_file():
            return FileResponse(target)
        return FileResponse(FRONTEND_DIST / "index.html")
