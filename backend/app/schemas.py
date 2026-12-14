"""WMS CSV schemas and structured data contracts for MORPHOSLOT."""

from __future__ import annotations

from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field

ThermalZone = Literal["AMBIENT", "CHILLED"]
RackLevel = Literal["G", "M", "H"]
RelocationType = Literal["SINGLE_MOVE", "PAIRWISE_SWAP"]

SKU_MASTER_COLUMNS: List[str] = [
    "sku_id",
    "sku_name",
    "family_id",
    "temp_zone",
    "expiry_sensitive",
    "unit_volume_m3",
    "unit_weight_kg",
    "promo_beta",
]

SLOT_MASTER_COLUMNS: List[str] = [
    "slot_id",
    "bay_node_id",
    "aisle_id",
    "aisle_num",
    "zone_type",
    "level",
    "x_m",
    "y_m",
    "max_volume_m3",
    "max_weight_kg",
    "current_sku_id",
]

ORDER_LINES_COLUMNS: List[str] = [
    "order_id",
    "line_id",
    "night_day",
    "shift_id",
    "sku_id",
    "qty",
    "scan_slot_id",
]

SLOTTING_MOVES_COLUMNS: List[str] = [
    "move_seq",
    "action_type",
    "aisle_order",
    "sku_id",
    "from_slot_id",
    "to_slot_id",
    "swap_partner_sku_id",
    "moves_consumed",
    "projected_horizon_saving",
    "zone_check_passed",
    "approved",
]


class QuarantineRecord(BaseModel):
    """Ambiguous or missing-ID CSV row routed to supervisor review."""

    row_index: int
    order_id: str
    night_day: int
    shift_id: int
    raw_sku_id: str
    raw_slot_id: str
    reason: str


class IngestionSummary(BaseModel):
    """Deterministic join metrics and ambiguity quarantine diagnostics."""

    total_order_lines: int
    valid_order_lines: int
    quarantined_rows: int
    unresolved_rate: float = Field(ge=0.0, le=1.0)
    quarantine_sample: List[QuarantineRecord] = Field(default_factory=list)


class SlottingMove(BaseModel):
    """A single budgeted move or pairwise swap emitted to slotting_moves.csv."""

    move_seq: int
    action_type: RelocationType
    aisle_order: int
    sku_id: str
    from_slot_id: str
    to_slot_id: str
    swap_partner_sku_id: Optional[str] = None
    moves_consumed: int
    projected_horizon_saving: float
    zone_check_passed: bool = True
    approved: bool = True
    sku_temp_zone: Optional[str] = None
    sku_weight_kg: Optional[float] = None
    to_max_weight_kg: Optional[float] = None
    to_zone_type: Optional[str] = None


class NodeState(BaseModel):
    """Serialized graph node state for 2D warehouse floor visualization."""

    node_id: str
    kind: Literal["dock", "intersection", "bay"]
    aisle_num: Optional[int] = None
    x_m: float
    y_m: float
    pressure: float = 0.0
    accessibility_cost: float = 0.0
    sink_load: float = 0.0
    zone_type: Optional[str] = None


class EdgeState(BaseModel):
    """Serialized graph edge state showing Physarum conductivity and traffic."""

    source: str
    target: str
    length_m: float
    conductivity: float
    flux: float
    resistance: float
    capacity: float
    blocked: bool = False


class KPIReport(BaseModel):
    """Round 1 & Round 2 evaluation KPIs."""

    mean_pick_distance_m: float
    total_pick_distance_m: float
    moves_used: int
    move_budget: int
    budget_compliance: bool
    thrashing_rate_pct: float
    perishable_golden_share_pct: float
    zone_violations: int
    aisle_traffic_gini: float
    flow_conservation_error: float
    runtime_ms: float
    extra: Dict[str, float] = Field(default_factory=dict)
