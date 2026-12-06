"""Calibrated configuration and model parameters for MORPHOSLOT.

All default constants represent clearly labelled calibrated simulation
assumptions matching the ~8,000 m² / ~4,000-SKU legacy urban warehouse profile
defined in the Round 1 proposal.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, Tuple


@dataclass(frozen=True)
class WarehouseLayoutConfig:
    """Physical geometry of the ~8,000 m² synthetic distribution warehouse."""

    width_m: float = 100.0
    depth_m: float = 80.0  # 100m x 80m = 8,000 m²
    num_aisles: int = 20
    cross_aisle_ys: Tuple[float, ...] = (0.0, 40.0, 80.0)
    bays_per_half_aisle: int = 6  # 6 front + 6 back = 12 bay-access nodes/aisle
    faces_per_bay_node: Tuple[str, ...] = ("L", "R")
    levels_per_face: Tuple[str, ...] = ("G", "M", "H")  # Golden, Mid, High
    positions_per_level: int = 3  # 2 * 3 * 3 = 18 slots per bay-access node (4,320 total)
    dock_x: float = 50.0
    dock_y: float = 0.0
    chilled_aisles: Tuple[int, ...] = (1, 2, 3, 4)  # A01-A04 (864 slots)
    heavy_aisles: Tuple[int, ...] = (17, 18, 19, 20)  # A17-A20 (864 slots)
    golden_zone_penalty: float = 0.0
    mid_level_penalty: float = 0.15
    high_level_penalty: float = 0.40


@dataclass(frozen=True)
class PhysarumConfig:
    """Coupled Kirchhoff flow-conductance adaptation parameters."""

    dt: float = 1.0  # One discrete Euler step per night
    mu: float = 0.22  # Seasonal forgetting / decay rate in (0, 1)
    gamma: float = 1.6  # Flux sensitivity exponent (> 0)
    d_min: float = 0.15  # Lower conductivity bound
    d_max: float = 2.50  # Upper conductivity bound
    d_init: float = 1.00  # Initial uniform dimensionless conductivity
    l_ref: float = 10.0  # Reference segment length L0 (meters)
    kappa: float = 0.35  # Traffic congestion resistance penalty (>= 0)
    eta: float = 2.0  # Traffic congestion exponent (> 1)
    q_cap_default: float = 180.0  # Nominal aisle capacity (picks/night)


@dataclass(frozen=True)
class AllocatorConfig:
    """Horizon-consistent constrained slot assignment parameters."""

    horizon_nights: int = 7  # H
    move_budget: int = 25  # M (max relocation moves/night; swaps = 2 moves)
    move_cost_lambda: float = 4.0  # One-time move cost in accessibility-pick units
    hysteresis_epsilon: float = 1.5  # Anti-thrashing hysteresis buffer
    picker_speed_mps: float = 1.2  # Fixed S-shape routing picker speed
    practical_threshold_pct: float = 3.0  # Pre-committed delta_min (3% median reduction)


@dataclass(frozen=True)
class GeneratorConfig:
    """Calibrated synthetic ~4,000-SKU / 25-family / 3-shift dataset parameters."""

    num_skus: int = 4000
    num_families: int = 25
    chilled_family_count: int = 5
    heavy_family_count: int = 5
    num_shifts: int = 3
    num_nights: int = 28
    seasonal_flip_night: int = 14
    orders_per_night: int = 450
    mean_lines_per_order: float = 4.2
    missing_id_rate: float = 0.03  # Default 3% legacy barcode ambiguity
    seed: int = 42


@dataclass
class SimulationParams:
    """Bundled runtime parameters for a MORPHOSLOT simulation or live batch run."""

    layout: WarehouseLayoutConfig = field(default_factory=WarehouseLayoutConfig)
    physarum: PhysarumConfig = field(default_factory=PhysarumConfig)
    allocator: AllocatorConfig = field(default_factory=AllocatorConfig)
    generator: GeneratorConfig = field(default_factory=GeneratorConfig)
    promo_family_multipliers: Dict[str, float] = field(default_factory=dict)
    blocked_aisles: Tuple[int, ...] = ()
