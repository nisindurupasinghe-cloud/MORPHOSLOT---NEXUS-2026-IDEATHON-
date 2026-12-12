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
  simulation_disclaimer: string;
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
