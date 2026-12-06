"""Calibrated synthetic ~8,000 m² / ~4,000-SKU warehouse scenario generator.

Explicitly labelled synthetic data per NEXUS 2026 Round 2 Ground Rules.
Models 25 product families, 3 shifts, sinusoidal seasonal demand rotation,
multi-item order baskets, hard zone locks (Zs), and configurable 0%-30%
missing-barcode noise.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Tuple

import networkx as nx
import numpy as np
import pandas as pd

from .config import GeneratorConfig, PhysarumConfig, WarehouseLayoutConfig
from .warehouse_graph import (
    WarehouseModel,
    build_warehouse_model,
    is_slot_compatible,
    level_accessibility_penalty,
)


@dataclass
class GeneratedScenario:
    """Complete synthetic warehouse snapshot and multi-night order stream."""

    warehouse: WarehouseModel
    sku_master: pd.DataFrame
    slot_master: pd.DataFrame
    order_lines: pd.DataFrame
    clean_order_lines: pd.DataFrame
    metadata: Dict[str, object]


def _compute_static_distances(warehouse: WarehouseModel) -> Dict[str, float]:
    """Shortest unweighted geometric distance (meters) from DOCK to every bay_node."""
    lengths = nx.single_source_dijkstra_path_length(
        warehouse.graph, warehouse.dock_node, weight="length_m"
    )
    return {b: float(lengths[b]) for b in warehouse.bay_nodes}


def _generate_sku_master(
    rng: np.random.Generator,
    gen_cfg: GeneratorConfig,
) -> pd.DataFrame:
    """Create ~4,000 SKUs across 25 families with thermal, expiry, volume, and weight attributes."""
    num_skus = gen_cfg.num_skus
    num_families = gen_cfg.num_families
    skus_per_family = num_skus // num_families
    remainder = num_skus % num_families

    rows: List[dict] = []
    sku_counter = 1

    # Assign sinusoidal seasonal phase offsets per family so half peak early (off-season)
    # and half surge during the seasonal peak window.
    for f_idx in range(1, num_families + 1):
        family_id = f"F{f_idx:02d}"
        count = skus_per_family + (1 if f_idx <= remainder else 0)

        if f_idx <= gen_cfg.chilled_family_count:
            temp_zone = "CHILLED"
            expiry_prob = 0.80
            vol_range = (0.04, 0.42)
            wt_range = (1.5, 18.0)
        elif f_idx <= num_families - gen_cfg.heavy_family_count:
            temp_zone = "AMBIENT"
            expiry_prob = 0.15
            vol_range = (0.03, 0.55)
            wt_range = (0.8, 22.0)
        else:
            temp_zone = "AMBIENT"
            expiry_prob = 0.05
            vol_range = (0.35, 0.92)
            wt_range = (18.0, 44.0)

        # Pareto-like within-family velocity weights
        raw_weights = rng.pareto(a=1.6, size=count) + 0.25
        raw_weights = raw_weights / raw_weights.mean()

        # Opposite seasonal phases between even and odd families
        phase_rad = 0.0 if f_idx % 2 == 1 else np.pi

        for idx_in_fam in range(count):
            sku_id = f"SKU-{sku_counter:04d}"
            sku_counter += 1
            expiry_sensitive = bool(rng.random() < expiry_prob)
            unit_vol = float(np.round(rng.uniform(*vol_range), 3))
            unit_wt = float(np.round(rng.uniform(*wt_range), 2))
            rows.append(
                {
                    "sku_id": sku_id,
                    "sku_name": f"{family_id}-Item-{idx_in_fam + 1:03d}",
                    "family_id": family_id,
                    "temp_zone": temp_zone,
                    "expiry_sensitive": expiry_sensitive,
                    "unit_volume_m3": unit_vol,
                    "unit_weight_kg": unit_wt,
                    "promo_beta": 1.0,
                    "_base_weight": float(raw_weights[idx_in_fam]),
                    "_phase_rad": float(phase_rad),
                }
            )

    return pd.DataFrame(rows)


def _assign_initial_static_abc_slots(
    sku_master: pd.DataFrame,
    warehouse: WarehouseModel,
) -> pd.DataFrame:
    """Assign each SKU a valid initial slot using stale off-season Static ABC ordering."""
    bay_dist = _compute_static_distances(warehouse)
    slots_df = warehouse.slots_df.copy()

    # Static slot accessibility score (dock distance + vertical golden-zone penalty)
    slots_df["_static_cost"] = slots_df.apply(
        lambda r: bay_dist[r["bay_node_id"]]
        + 12.0 * level_accessibility_penalty(r["level"], warehouse.layout),
        axis=1,
    )

    # Sort slots best-first (closest to dock, ground level first)
    slots_sorted = slots_df.sort_values(
        ["_static_cost", "aisle_num", "slot_id"], ascending=True
    ).reset_index()

    # Off-season demand proxy: odd families peak at night 1 (cos(0) = +1 -> high),
    # even families are slow at night 1 (cos(pi) = -1 -> low).
    offseason_score = sku_master["_base_weight"] * (
        1.0 + 0.72 * np.cos(sku_master["_phase_rad"])
    )
    sku_order = (
        sku_master.assign(_offseason=offseason_score)
        .sort_values(
            ["_offseason", "unit_weight_kg", "sku_id"],
            ascending=[False, False, True],
        )
        .reset_index(drop=True)
    )

    # Partition available slot indices by zone for O(N) fast compatible lookup
    chilled_indices = slots_sorted[slots_sorted["zone_type"] == "CHILLED"].index.tolist()
    ambient_indices = slots_sorted[slots_sorted["zone_type"] != "CHILLED"].index.tolist()
    used_slot_pos: set[int] = set()

    slot_assignment: Dict[str, str] = {}

    for _, sku in sku_order.iterrows():
        pool = chilled_indices if sku["temp_zone"] == "CHILLED" else ambient_indices
        assigned_idx = None
        for idx in pool:
            if idx in used_slot_pos:
                continue
            slot_row = slots_sorted.loc[idx]
            if is_slot_compatible(
                sku["temp_zone"],
                float(sku["unit_volume_m3"]),
                float(sku["unit_weight_kg"]),
                slot_row["zone_type"],
                float(slot_row["max_volume_m3"]),
                float(slot_row["max_weight_kg"]),
            ):
                assigned_idx = idx
                break

        if assigned_idx is None:
            raise RuntimeError(
                f"No compatible slot found during initial ABC placement for {sku['sku_id']}"
            )
        used_slot_pos.add(assigned_idx)
        slot_id = str(slots_sorted.loc[assigned_idx, "slot_id"])
        slot_assignment[slot_id] = str(sku["sku_id"])

    slots_df["current_sku_id"] = slots_df["slot_id"].map(slot_assignment).fillna("")
    return slots_df.drop(columns=["_static_cost"])


def _family_demand_multiplier(
    phase_rad: float,
    night_day: int,
    num_nights: int,
    flip_night: int,
) -> float:
    """Smooth sinusoidal + seasonal regime demand multiplier across nights."""
    # Transition smoothly from cos(phase) in off-season to cos(phase + pi) in seasonal peak
    progress = np.clip((night_day - (flip_night - 3)) / 6.0, 0.0, 1.0)
    seasonal_wave = np.cos(phase_rad + progress * np.pi)
    # Multi-day sinusoidal ripple across shifts/days
    micro_wave = 0.15 * np.sin(2.0 * np.pi * night_day / max(num_nights, 7) + phase_rad)
    return float(max(0.18, 1.0 + 0.72 * seasonal_wave + micro_wave))


def _generate_order_lines(
    rng: np.random.Generator,
    sku_master: pd.DataFrame,
    slot_master: pd.DataFrame,
    gen_cfg: GeneratorConfig,
    demand_multiplier: float = 1.0,
) -> pd.DataFrame:
    """Generate multi-item, 3-shift nightly order_lines with optional missing-ID noise."""
    sku_to_slot = (
        slot_master[slot_master["current_sku_id"] != ""]
        .set_index("current_sku_id")["slot_id"]
        .to_dict()
    )

    sku_ids = sku_master["sku_id"].to_numpy()
    fam_ids = sku_master["family_id"].to_numpy()
    base_weights = sku_master["_base_weight"].to_numpy()
    phases = sku_master["_phase_rad"].to_numpy()
    promo_betas = sku_master["promo_beta"].to_numpy()

    unique_families = sorted(sku_master["family_id"].unique())
    fam_to_indices = {
        fam: np.where(fam_ids == fam)[0] for fam in unique_families
    }
    fam_phases = {
        fam: float(phases[idxs[0]]) for fam, idxs in fam_to_indices.items()
    }

    shift_weights = np.array([0.45, 0.35, 0.20])
    orders_target = max(1, int(round(gen_cfg.orders_per_night * demand_multiplier)))

    records: List[dict] = []
    clean_records: List[dict] = []
    order_seq = 1

    for night in range(1, gen_cfg.num_nights + 1):
        # Compute SKU selection probabilities for this night
        fam_mults = {
            fam: _family_demand_multiplier(
                fam_phases[fam], night, gen_cfg.num_nights, gen_cfg.seasonal_flip_night
            )
            for fam in unique_families
        }
        fam_weights = np.array(
            [
                fam_mults[fam]
                * float(np.sum(base_weights[fam_to_indices[fam]] * promo_betas[fam_to_indices[fam]]))
                for fam in unique_families
            ]
        )
        fam_probs = fam_weights / fam_weights.sum()

        # Pre-compute within-family SKU probabilities
        within_fam_probs = {}
        for fam, idxs in fam_to_indices.items():
            w = base_weights[idxs] * promo_betas[idxs]
            within_fam_probs[fam] = w / w.sum()

        # Shift order allocation
        shift_counts = rng.multinomial(orders_target, shift_weights)

        for shift_idx, n_orders in enumerate(shift_counts, start=1):
            for _ in range(int(n_orders)):
                order_id = f"ORD-D{night:02d}-S{shift_idx}-{order_seq:05d}"
                order_seq += 1

                n_lines = int(np.clip(rng.poisson(gen_cfg.mean_lines_per_order - 1) + 1, 1, 14))
                # Pick anchor family for basket co-occurrence (~60% from anchor family, 40% cross)
                anchor_fam = str(rng.choice(unique_families, p=fam_probs))

                chosen_skus: List[str] = []
                for line_idx in range(1, n_lines + 1):
                    if line_idx == 1 or rng.random() < 0.55:
                        fam = anchor_fam
                    else:
                        fam = str(rng.choice(unique_families, p=fam_probs))

                    idxs = fam_to_indices[fam]
                    sku_idx = int(rng.choice(idxs, p=within_fam_probs[fam]))
                    sku_id = str(sku_ids[sku_idx])
                    chosen_skus.append(sku_id)

                # Deduplicate within single order line set while preserving basket count >= 1
                seen = set()
                line_num = 1
                for sku_id in chosen_skus:
                    if sku_id in seen:
                        continue
                    seen.add(sku_id)
                    qty = int(rng.integers(1, 5))
                    scan_slot = sku_to_slot[sku_id]

                    # Inject legacy missing/ambiguous barcode noise
                    raw_sku = sku_id
                    raw_slot = scan_slot
                    if gen_cfg.missing_id_rate > 0 and rng.random() < gen_cfg.missing_id_rate:
                        corrupt_mode = rng.random()
                        if corrupt_mode < 0.45:
                            raw_sku = ""
                        elif corrupt_mode < 0.75:
                            raw_sku = "UNKNOWN-SCAN"
                        else:
                            raw_slot = "AMBIGUOUS-BAY"

                    clean_records.append(
                        {
                            "order_id": order_id,
                            "line_id": line_num,
                            "night_day": night,
                            "shift_id": shift_idx,
                            "sku_id": sku_id,
                            "qty": qty,
                            "scan_slot_id": scan_slot,
                        }
                    )
                    records.append(
                        {
                            "order_id": order_id,
                            "line_id": line_num,
                            "night_day": night,
                            "shift_id": shift_idx,
                            "sku_id": raw_sku,
                            "qty": qty,
                            "scan_slot_id": raw_slot,
                        }
                    )
                    line_num += 1

    return pd.DataFrame(records), pd.DataFrame(clean_records)


def generate_synthetic_scenario(
    gen_cfg: GeneratorConfig | None = None,
    layout_cfg: WarehouseLayoutConfig | None = None,
    physarum_cfg: PhysarumConfig | None = None,
    blocked_aisles: Tuple[int, ...] = (),
    demand_multiplier: float = 1.0,
) -> GeneratedScenario:
    """Generate a calibrated ~8,000 m² / ~4,000-SKU synthetic scenario."""
    gen_cfg = gen_cfg or GeneratorConfig()
    layout_cfg = layout_cfg or WarehouseLayoutConfig()
    physarum_cfg = physarum_cfg or PhysarumConfig()

    rng = np.random.default_rng(gen_cfg.seed)
    warehouse = build_warehouse_model(
        layout=layout_cfg,
        physarum=physarum_cfg,
        blocked_aisles=blocked_aisles,
    )
    sku_internal = _generate_sku_master(rng, gen_cfg)
    slot_master = _assign_initial_static_abc_slots(sku_internal, warehouse)
    warehouse.slots_df = slot_master.copy()

    order_lines, clean_order_lines = _generate_order_lines(
        rng=rng,
        sku_master=sku_internal,
        slot_master=slot_master,
        gen_cfg=gen_cfg,
        demand_multiplier=demand_multiplier,
    )

    sku_master = sku_internal.drop(columns=["_base_weight", "_phase_rad"])
    metadata = {
        "data_source": "SYNTHETIC_CALIBRATED_GENERATOR",
        "disclaimer": (
            "Simulated / calibrated synthetic data (~8,000 m², ~4,000 SKUs). "
            "Not empirical facility measurements."
        ),
        "seed": gen_cfg.seed,
        "num_skus": len(sku_master),
        "num_slots": len(slot_master),
        "num_families": gen_cfg.num_families,
        "num_nights": gen_cfg.num_nights,
        "seasonal_flip_night": gen_cfg.seasonal_flip_night,
        "missing_id_rate": gen_cfg.missing_id_rate,
        "demand_multiplier": demand_multiplier,
        "blocked_aisles": list(blocked_aisles),
    }

    return GeneratedScenario(
        warehouse=warehouse,
        sku_master=sku_master,
        slot_master=slot_master,
        order_lines=order_lines,
        clean_order_lines=clean_order_lines,
        metadata=metadata,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate calibrated MORPHOSLOT CSVs.")
    parser.add_argument("--out", type=str, default="backend/data/generated")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--skus", type=int, default=4000)
    parser.add_argument("--nights", type=int, default=28)
    parser.add_argument("--missing-rate", type=float, default=0.03)
    args = parser.parse_args()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    scenario = generate_synthetic_scenario(
        GeneratorConfig(
            seed=args.seed,
            num_skus=args.skus,
            num_nights=args.nights,
            missing_id_rate=args.missing_rate,
        )
    )
    scenario.sku_master.to_csv(out_dir / "sku_master.csv", index=False)
    scenario.slot_master.to_csv(out_dir / "slot_master.csv", index=False)
    scenario.order_lines.to_csv(out_dir / "order_lines.csv", index=False)
    print(
        f"Generated {len(scenario.sku_master)} SKUs, {len(scenario.slot_master)} slots, "
        f"{len(scenario.order_lines)} order lines -> {out_dir}"
    )


if __name__ == "__main__":
    main()
