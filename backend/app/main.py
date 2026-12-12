"""FastAPI backend for MORPHOSLOT adaptive warehouse slotting sidecar."""

from __future__ import annotations

import copy
import io
import json
import uuid
from collections import OrderedDict
from functools import lru_cache
from pathlib import Path
from typing import Dict, List, Literal, Optional, Set, Tuple

import networkx as nx
import pandas as pd
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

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
    compute_perishable_golden_share,
    compute_spearman_cost_correlation,
    evaluate_orders_sshape,
)
from .physarum import compute_slot_accessibility_costs, solve_physarum_step
from .schemas import SLOTTING_MOVES_COLUMNS, EdgeState, NodeState, SlottingMove
from .warehouse_graph import WarehouseModel, build_warehouse_model

app = FastAPI(
    title="MORPHOSLOT API",
    description="Physarum-inspired adaptive slotting sidecar for legacy warehouses",
    version="0.2.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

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
    ) -> None:
        self.warehouse = warehouse
        self.batch = batch
        self.eval_orders = eval_orders
        self.night_day = night_day
        self.slot_costs = slot_costs
        self.sku_demand_eff = sku_demand_eff
        self.moves = moves
        self.blocked_aisles = blocked_aisles
        self.kpis_before = kpis_before
        self.mean_d_coi = mean_d_coi
        self.move_budget = move_budget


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
        "baseline_coi": {
            "mean_pick_distance_m": mean_d_coi,
            "aisle_traffic_gini": gini_coi,
            "moves_used": coi_alloc.moves_used,
        },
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
        pd.DataFrame([m.model_dump() for m in updated_moves])
        if updated_moves
        else pd.DataFrame(columns=SLOTTING_MOVES_COLUMNS)
    )
    before_d = entry.kpis_before["mean_pick_distance_m"]

    return {
        "session_id": req.session_id,
        "moves": [m.model_dump() for m in updated_moves],
        "slotting_moves_csv": moves_df.to_csv(index=False),
        "kpis_after": {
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
        },
    }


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
