export interface QuarantineRecord {
  row_index: number;
  order_id: string;
  night_day: number;
  shift_id: number;
  raw_sku_id: string;
  raw_slot_id: string;
  reason: string;
}

export interface IngestionSummary {
  total_order_lines: number;
  valid_order_lines: number;
  quarantined_rows: number;
  unresolved_rate: number;
  quarantine_sample: QuarantineRecord[];
}

export interface SlottingMove {
  move_seq: number;
  action_type: "SINGLE_MOVE" | "PAIRWISE_SWAP";
  aisle_order: number;
  sku_id: string;
  from_slot_id: string;
  to_slot_id: string;
  swap_partner_sku_id: string | null;
  moves_consumed: number;
  projected_horizon_saving: number;
  zone_check_passed: boolean;
  approved: boolean;
  sku_temp_zone?: string | null;
  sku_weight_kg?: number | null;
  to_max_weight_kg?: number | null;
  to_zone_type?: string | null;
}

export interface NodeState {
  node_id: string;
  kind: "dock" | "intersection" | "bay";
  aisle_num: number | null;
  x_m: number;
  y_m: number;
  pressure: number;
  accessibility_cost: number;
  sink_load: number;
  zone_type: string | null;
}

export interface EdgeState {
  source: string;
  target: string;
  length_m: number;
  conductivity: number;
  flux: number;
  resistance: number;
  capacity: number;
  blocked: boolean;
}

export interface LiveSimResponse {
  session_id: string;
  data_source: string;
  target_night: number;
  ingestion_summary: IngestionSummary;
  master_warnings: string[];
  kpis_before: {
    mean_pick_distance_m: number;
    total_pick_distance_m: number;
    aisle_traffic_gini: number;
    perishable_golden_share_pct: number;
    zone_violations: number;
  };
  kpis_after: {
    mean_pick_distance_m: number;
    total_pick_distance_m: number;
    aisle_traffic_gini: number;
    perishable_golden_share_pct: number;
    moves_used: number;
    move_budget: number;
    move_cadence?: "daily" | "twice_weekly" | "weekly";
    cadence_interval_days?: number;
    last_rebalance_night?: number;
    is_rebalance_night?: boolean;
    budget_compliance: boolean;
    zone_violations: number;
    flow_conservation_error: number;
    spearman_cl_vs_static: number;
    physarum_runtime_ms: number;
    allocator_runtime_ms: number;
    distance_reduction_vs_before_pct: number;
    distance_reduction_vs_coi_pct: number;
  };
  baseline_coi: {
    mean_pick_distance_m: number;
    aisle_traffic_gini: number;
    moves_used: number;
  };
  top_families: { family_id: string; effective_picks: number }[];
  moves: SlottingMove[];
  slotting_moves_csv: string;
  graph_nodes: NodeState[];
  graph_edges: EdgeState[];
}

export interface LiveSimParams {
  seed: number;
  num_skus: number;
  num_nights: number;
  seasonal_flip_night: number;
  target_night: number;
  orders_per_night: number;
  missing_id_rate: number;
  demand_multiplier: number;
  move_budget: number;
  move_cadence: "daily" | "twice_weekly" | "weekly";
  horizon_nights: number;
  move_cost_lambda: number;
  hysteresis_epsilon: number;
  mu: number;
  gamma: number;
  kappa: number;
  blocked_aisles: number[];
  promo_family_multipliers: Record<string, number>;
}

export interface ArmSummary {
  n_seeds: number;
  median_pick_distance_m: number;
  mean_pick_distance_m: number;
  iqr_pick_distance_m: number;
  worst_seed_distance_m: number;
  median_aisle_gini: number;
  median_perishable_golden_pct: number;
  median_thrashing_pct: number;
  mean_moves_used: number;
  budget_compliance_all: boolean;
  total_zone_violations: number;
  max_flow_conservation_error: number;
  median_runtime_ms: number;
  seed_distances?: number[];
}

export interface HealthResponse {
  status: string;
  service: string;
  benchmark_cached: boolean;
  ai_copilot_configured?: boolean;
  ai_model_default?: string;
  simulation_disclaimer: string;
}

export interface ParamDiffChip {
  field: string;
  label: string;
  before: string;
  after: string;
  tone: "teal" | "amber" | "red" | "zinc";
}

export interface CopilotParseResponse {
  engine: "gemini_api" | "offline_fallback";
  model_used: string | null;
  fallback_reason: string | null;
  latency_ms: number;
  reasoning: string;
  changes: ParamDiffChip[];
  proposed_params: LiveSimParams;
  warnings: string[];
}

export interface ShiftBriefResponse {
  engine: "gemini_api" | "offline_fallback";
  model_used: string | null;
  fallback_reason: string | null;
  latency_ms: number;
  headline: string;
  bullets: string[];
  watchout: string;
  grounded_metrics: Record<string, unknown>;
}

export interface SurgeAlert {
  family_id: string;
  family_label: string;
  temp_zone: string;
  recent_picks_per_night: number;
  baseline_picks_per_night: number;
  ewma_picks_per_night: number;
  pct_change: number;
  z_score: number;
  suggested_beta: number;
  severity: "high" | "moderate";
  already_boosted: boolean;
}

export interface SurgeAlertsResponse {
  session_id: string;
  target_night: number;
  method: string;
  llm_used: boolean;
  window_recent_nights: number;
  window_baseline_nights: number;
  alerts: SurgeAlert[];
  note: string;
}

export interface QuarantineTriageItem {
  row_index: number;
  order_id: string;
  night_day: number;
  shift_id: number;
  reason: string;
  raw_sku_id: string;
  raw_slot_id: string;
  resolvable: boolean;
  resolution_method:
    | "SLOT_MASTER_EXACT_JOIN"
    | "SKU_MASTER_SLOT_LOOKUP"
    | "EDIT_DISTANCE_CANDIDATE"
    | "UNRESOLVABLE_MANUAL_AUDIT";
  confidence: number;
  suggested_sku_id: string | null;
  suggested_slot_id: string | null;
  evidence: string;
}

export interface QuarantineTriageResponse {
  session_id: string;
  llm_used: boolean;
  total_quarantined: number;
  exact_match_count: number;
  fuzzy_candidate_count: number;
  manual_audit_count: number;
  method_breakdown: Record<string, number>;
  items: QuarantineTriageItem[];
  note: string;
}

export interface UploadedCsvBundle {
  sku: File;
  slot: File;
  orders: File;
}

export interface ToastMessage {
  id: string;
  tone: "success" | "info" | "error";
  text: string;
}

export interface WilcoxonResult {
  median_reduction_pct: number;
  iqr_pct: number;
  q25_pct: number;
  q75_pct: number;
  worst_seed_pct: number;
  best_seed_pct: number;
  wilcoxon_p_raw: number;
  wilcoxon_p_bonferroni: number;
  meets_practical_delta_min: boolean;
}

export interface StressScenarioResult {
  id: string;
  label: string;
  input_summary: {
    num_skus: number;
    orders_per_night: number;
    missing_id_rate_pct: number;
    blocked_aisles: number[];
  };
  baseline_static_abc: {
    mean_pick_distance_m: number;
    aisle_gini: number;
    perishable_golden_pct: number;
  };
  baseline_coi: {
    mean_pick_distance_m: number;
    aisle_gini: number;
    perishable_golden_pct: number;
    moves_used: number;
  };
  ablation_c1: {
    mean_pick_distance_m: number;
    aisle_gini: number;
  };
  result_morphoslot: {
    mean_pick_distance_m: number;
    aisle_gini: number;
    perishable_golden_pct: number;
    mean_moves_used: number;
    thrashing_rate_pct: number;
    zone_violations: number;
    budget_compliance: boolean;
    runtime_ms: number;
  };
  delta_vs_static_pct: number;
  delta_vs_coi_pct: number;
}

export interface MilpVerification {
  subinstance_skus: number;
  subinstance_slots: number;
  budget_m: number;
  greedy_objective: number;
  milp_objective: number;
  optimality_gap_pct: number;
  greedy_moves_used: number;
  milp_moves_used: number;
  greedy_runtime_ms: number;
  milp_runtime_ms: number;
  milp_status: string;
  constraints_verified: boolean;
}

export interface BenchmarkResponse {
  generated_at_utc: string;
  total_benchmark_runtime_s: number;
  paired_benchmark: {
    metadata: {
      data_source: string;
      n_seeds: number;
      num_skus: number;
      num_nights: number;
      seasonal_flip_night: number;
      orders_per_night: number;
      missing_id_rate: number;
      move_budget: number;
      practical_delta_min_pct: number;
    };
    arm_summaries: Record<string, ArmSummary>;
    paired_wilcoxon_tests: Record<string, WilcoxonResult>;
    kill_criterion: {
      triggered: boolean;
      note: string;
    };
  };
  stress_suite: {
    scenarios: StressScenarioResult[];
    unresolved_row_degradation_curve: {
      missing_id_rate_pct: number;
      morphoslot_pick_distance_m: number;
      static_abc_pick_distance_m: number;
      gain_over_static_pct: number;
    }[];
    move_budget_curve?: {
      move_budget: number;
      morphoslot_pick_distance_m: number;
      static_abc_pick_distance_m: number;
      mean_moves_used: number;
      thrashing_rate_pct: number;
      gain_over_static_pct: number;
    }[];
  };
  milp_verification: MilpVerification;
}

export interface TimelineSimParams {
  seed: number;
  num_skus: number;
  num_nights: number;
  seasonal_flip_night: number;
  orders_per_night: number;
  missing_id_rate: number;
  demand_multiplier: number;
  move_budget: number;
  horizon_nights: number;
  move_cost_lambda: number;
  hysteresis_epsilon: number;
  mu: number;
  gamma: number;
  kappa: number;
  blocked_aisles: number[];
}

export interface TimelineLayoutNode {
  node_id: string;
  kind: "dock" | "intersection" | "bay";
  aisle_num: number | null;
  x_m: number;
  y_m: number;
  zone_type: string | null;
}

export interface TimelineLayoutEdge {
  source: string;
  target: string;
  length_m: number;
  capacity: number;
  blocked: boolean;
}

export interface TimelineFrameMetrics {
  static_abc_distance_m: number;
  coi_distance_m: number;
  morphoslot_distance_m: number;
  total_static_distance_m?: number;
  total_morphoslot_distance_m?: number;
  order_count?: number;
  aisle_gini_static: number;
  aisle_gini_morphoslot: number;
  perishable_golden_static_pct: number;
  perishable_golden_morphoslot_pct: number;
  moves_used: number;
  cumulative_moves: number;
  zone_violations: number;
  flow_conservation_error: number;
}

export interface TimelineFrame {
  night_day: number;
  is_seasonal_flip: boolean;
  bay_costs: number[];
  bay_pressures: number[];
  bay_loads: number[];
  edge_conductivities: number[];
  edge_fluxes: number[];
  edge_resistances: number[];
  bay_level_hot: [number, number, number][];
  static_bay_level_hot?: [number, number, number][];
  bay_level_occ: [number, number, number][];
  moves: SlottingMove[];
  metrics: TimelineFrameMetrics;
  top_families: { family_id: string; effective_picks: number }[];
}

export interface RouteStop {
  seq: number;
  sku_id: string;
  slot_id: string;
  bay_node_id: string;
  aisle_num: number;
  x_m: number;
  y_m: number;
  level: string;
  zone_type: string;
  temp_zone: string;
  expiry_sensitive: boolean;
  cum_dist_ratio: number;
}

export interface OrderRouteTrace {
  distance_m: number;
  polyline_length_m: number;
  waypoints: [number, number][];
  stops: RouteStop[];
}

export interface SkuRouteComparison {
  sku_id: string;
  temp_zone: string;
  expiry_sensitive: boolean;
  static_slot_id: string;
  morph_slot_id: string;
  static_level: string;
  morph_level: string;
  relocated: boolean;
}

export interface SampleOrderRace {
  order_id: string;
  shift_id: number;
  sku_count: number;
  relocated_sku_count: number;
  distance_saved_m: number;
  distance_saved_pct: number;
  static_route: OrderRouteTrace;
  morphoslot_route: OrderRouteTrace;
  sku_comparison: SkuRouteComparison[];
}

export interface BayShelfSlot {
  slot_id: string;
  sku_id: string;
  family_id: string;
  temp_zone: string;
  expiry_sensitive: boolean;
  eff_picks: number;
}

export interface TimelineSimResponse {
  data_source: string;
  metadata: {
    seed: number;
    num_skus: number;
    num_nights: number;
    seasonal_flip_night: number;
    orders_per_night: number;
    move_budget: number;
    blocked_aisles: number[];
    picker_speed_mps: number;
  };
  layout: {
    nodes: TimelineLayoutNode[];
    bay_node_ids: string[];
    edges: TimelineLayoutEdge[];
  };
  frames: TimelineFrame[];
  sample_orders: SampleOrderRace[];
  bay_inventory_final: Record<string, { G: BayShelfSlot[]; M: BayShelfSlot[]; H: BayShelfSlot[] }>;
  bay_inventory_initial?: Record<string, { G: BayShelfSlot[]; M: BayShelfSlot[]; H: BayShelfSlot[] }>;
}
