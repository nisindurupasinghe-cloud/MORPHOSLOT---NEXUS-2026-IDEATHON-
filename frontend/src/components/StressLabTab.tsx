import React, { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
} from "lucide-react";
import { BenchmarkResponse, LiveSimParams } from "../types";

interface StressLabTabProps {
  benchmark: BenchmarkResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onLoadScenario: (partial: Partial<LiveSimParams>, label: string) => void;
}

type EvidenceTab = "seeds" | "sensitivity" | "tables";

const ARM_META: Record<
  string,
  { short: string; label: string; color: string }
> = {
  A_STATIC_ABC: {
    short: "A · Static ABC",
    label: "Arm A: Static ABC",
    color: "#A1A1AA",
  },
  B_COI: {
    short: "B · COI",
    label: "Arm B: Demand COI",
    color: "#52525B",
  },
  C1_FIXED_DIJ: {
    short: "C1 · Fixed Dij=1",
    label: "Arm C1: Fixed Dij=1",
    color: "#71717A",
  },
  C2_NO_DECAY: {
    short: "C2 · μ=0",
    label: "Arm C2: No Decay (μ=0)",
    color: "#64748B",
  },
  C3_SHUFFLED: {
    short: "C3 · Shuffled",
    label: "Arm C3: Shuffled",
    color: "#B45309",
  },
  D_MORPHOSLOT: {
    short: "D · MORPHOSLOT",
    label: "Arm D: MORPHOSLOT",
    color: "#0F766E",
  },
};

function formatDeltaPct(reductionPct: number): string {
  if (reductionPct > 0) return `-${reductionPct.toFixed(2)}%`;
  if (reductionPct < 0) return `+${Math.abs(reductionPct).toFixed(2)}%`;
  return "0.00%";
}

function computeNiceAxis(
  minVal: number,
  maxVal: number,
  step: number
): { domain: [number, number]; ticks: number[] } {
  const safeStep = Math.max(step, 1);
  const lo = Math.floor(minVal / safeStep) * safeStep;
  let hi = Math.ceil(maxVal / safeStep) * safeStep;
  if (hi <= lo) {
    hi = lo + safeStep;
  }
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += safeStep) {
    ticks.push(Number(v.toFixed(4)));
  }
  return { domain: [lo, hi], ticks };
}

const DarkChartTooltip: React.FC<{
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number | string;
    color?: string;
    payload?: Record<string, unknown>;
  }>;
  label?: string | number;
  labelPrefix?: string;
  unit?: string;
}> = ({ active, payload, label, labelPrefix = "", unit = "" }) => {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-md bg-[#12151B] border border-zinc-700 px-3 py-2 text-[11px] text-zinc-200 shadow-lg tabular-nums">
      {label !== undefined && label !== "" && (
        <div className="font-mono font-semibold text-white mb-1 border-b border-zinc-800 pb-1">
          {labelPrefix}
          {label}
        </div>
      )}
      <div className="space-y-0.5">
        {payload.map((entry, idx) => (
          <div key={idx} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-zinc-300">
              <span
                className="w-2 h-2 rounded-full inline-block"
                style={{ backgroundColor: entry.color || "#0F766E" }}
              />
              {entry.name}
            </span>
            <span className="font-mono font-semibold text-white">
              {typeof entry.value === "number"
                ? `${entry.value.toFixed(2)}${unit}`
                : entry.value}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

export const StressLabTab: React.FC<StressLabTabProps> = ({
  benchmark,
  loading,
  error,
  onRetry,
  onLoadScenario,
}) => {
  const [evidenceTab, setEvidenceTab] = useState<EvidenceTab>("seeds");
  const [tradeoffView, setTradeoffView] = useState<"pareto" | "perishable">(
    "pareto"
  );
  const [detailsOpen, setDetailsOpen] = useState<boolean>(false);

  const armRows = useMemo(() => {
    if (!benchmark) return [];
    return Object.entries(benchmark.paired_benchmark.arm_summaries).map(
      ([key, val]) => ({
        armKey: key,
        short: ARM_META[key]?.short || key,
        label: ARM_META[key]?.label || key,
        color: ARM_META[key]?.color || "#64748B",
        ...val,
      })
    );
  }, [benchmark]);

  const seedSeries = useMemo(() => {
    if (!benchmark) return [];
    const arms = benchmark.paired_benchmark.arm_summaries;
    const dSeeds = arms.D_MORPHOSLOT?.seed_distances;
    const aSeeds = arms.A_STATIC_ABC?.seed_distances;
    const bSeeds = arms.B_COI?.seed_distances;
    if (!dSeeds || !aSeeds || !bSeeds) return [];
    return dSeeds.map((dVal, i) => ({
      seed: i + 1,
      A_STATIC_ABC: aSeeds[i],
      B_COI: bSeeds[i],
      D_MORPHOSLOT: dVal,
    }));
  }, [benchmark]);

  const seedAxis = useMemo(() => {
    if (seedSeries.length === 0) {
      return { domain: [250, 290] as [number, number], ticks: [250, 260, 270, 280, 290] };
    }
    const all = seedSeries.flatMap((r) => [
      r.A_STATIC_ABC,
      r.B_COI,
      r.D_MORPHOSLOT,
    ]);
    return computeNiceAxis(Math.min(...all), Math.max(...all), 10);
  }, [seedSeries]);

  const degAxis = useMemo(() => {
    const curve = benchmark?.stress_suite.unresolved_row_degradation_curve ?? [];
    if (curve.length === 0) {
      return { domain: [265, 290] as [number, number], ticks: [265, 270, 275, 280, 285, 290] };
    }
    const all = curve.flatMap((r) => [
      r.morphoslot_pick_distance_m,
      r.static_abc_pick_distance_m,
    ]);
    return computeNiceAxis(Math.min(...all), Math.max(...all), 5);
  }, [benchmark]);

  const budgetAxis = useMemo(() => {
    const curve = benchmark?.stress_suite.move_budget_curve ?? [];
    if (curve.length === 0) {
      return { domain: [250, 290] as [number, number], ticks: [250, 260, 270, 280, 290] };
    }
    const all = curve.flatMap((r) => [
      r.morphoslot_pick_distance_m,
      r.static_abc_pick_distance_m,
    ]);
    return computeNiceAxis(Math.min(...all), Math.max(...all), 10);
  }, [benchmark]);

  if ((loading || !benchmark) && !error) {
    return (
      <div className="space-y-5">
        <div className="rounded-lg border border-zinc-200 bg-white px-4 py-3 flex items-center gap-2.5 text-xs text-zinc-700 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <RefreshCw className="w-4 h-4 animate-spin text-teal-700 shrink-0" />
          <span>
            Loading 30-seed benchmark evidence…{" "}
            <span className="text-zinc-400">(initial cold start takes ~3s)</span>
          </span>
        </div>
        <div className="h-20 rounded-lg bg-white border border-zinc-200 animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 animate-pulse">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="h-48 rounded-lg bg-white border border-zinc-200"
            />
          ))}
        </div>
        <div className="h-80 rounded-lg bg-white border border-zinc-200 animate-pulse" />
      </div>
    );
  }

  if (error || !benchmark) {
    return (
      <div className="bg-white rounded-lg border border-red-200 p-8 text-center space-y-3">
        <AlertCircle className="w-8 h-8 text-red-700 mx-auto" />
        <div className="text-sm font-semibold text-zinc-900">
          Failed to load benchmark evidence
        </div>
        <p className="text-xs text-zinc-500 max-w-md mx-auto">
          {error || "Cached benchmark results are unavailable."}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-zinc-900 text-white text-xs font-semibold hover:bg-zinc-800"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry Fetch
        </button>
      </div>
    );
  }

  const { paired_benchmark, stress_suite } = benchmark;
  const arms = paired_benchmark.arm_summaries;
  const armD = arms.D_MORPHOSLOT;
  const armA = arms.A_STATIC_ABC;
  const armB = arms.B_COI;
  const armC1 = arms.C1_FIXED_DIJ;
  const wA = paired_benchmark.paired_wilcoxon_tests.D_vs_A_STATIC_ABC;
  const wB = paired_benchmark.paired_wilcoxon_tests.D_vs_B_COI;
  const surgeScenario = stress_suite.scenarios.find(
    (s) => s.id === "STRESS_SURGE_30"
  );

  return (
    <div className="space-y-6 tabular-nums">
      {/* Compact Kill Criterion Banner */}
      <div
        className={`rounded-lg border border-zinc-200 bg-white border-l-4 p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] ${
          paired_benchmark.kill_criterion.triggered
            ? "border-l-amber-700"
            : "border-l-teal-700"
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {paired_benchmark.kill_criterion.triggered ? (
              <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-sm text-zinc-900">
                Pre-Committed Kill Criterion ({paired_benchmark.metadata.n_seeds} Paired Seeds ·{" "}
                {paired_benchmark.metadata.num_skus.toLocaleString()} SKUs · M ={" "}
                {paired_benchmark.metadata.move_budget}/n):{" "}
                <span className="font-mono uppercase">
                  {paired_benchmark.kill_criterion.triggered
                    ? "Triggered (< 3.0% Δmin on Normal)"
                    : "Passed"}
                </span>
              </div>
              <p className="text-zinc-600">{paired_benchmark.kill_criterion.note}</p>
              {armD && armA && wA && wB && (
                <div className="pt-1.5 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center px-2.5 py-1 rounded bg-teal-50 border border-teal-200 text-teal-900 font-mono font-semibold text-[11px]">
                    30-Seed Paired Median: {armD.median_pick_distance_m.toFixed(1)} m (-
                    {wA.median_reduction_pct.toFixed(2)}% vs ABC{" "}
                    {armA.median_pick_distance_m.toFixed(1)} m, -
                    {wB.median_reduction_pct.toFixed(2)}% vs COI)
                  </span>
                </div>
              )}
              <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
                <span>
                  <strong className="text-zinc-700">KPI 1:</strong> Mean Pick Walk
                </span>
                <span>·</span>
                <span>
                  <strong className="text-zinc-700">KPI 2:</strong> Relocation Budget &amp; Thrashing
                </span>
                <span>·</span>
                <span>
                  <strong className="text-zinc-700">KPI 3:</strong> Perishable Golden-Zone Share
                </span>
                <span>·</span>
                <span>
                  <strong className="text-zinc-700">KPI 4:</strong> Aisle Traffic Concentration (Gini)
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setDetailsOpen((o) => !o)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-[11px] font-medium text-zinc-700 shrink-0"
          >
            {detailsOpen ? "Hide summary" : "Read statistical note"}
            {detailsOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {detailsOpen && armD && armA && armB && armC1 && wA && wB && (
          <p className="mt-3 pt-3 border-t border-zinc-100 text-xs text-zinc-700 leading-relaxed">
            <strong>Measured KPI 1 (Walk Distance) vs. KPI 4 (Aisle Traffic Gini) Trade-Off:</strong> MORPHOSLOT (Arm D,{" "}
            <code className="font-mono font-semibold text-zinc-900">
              {armD.median_pick_distance_m.toFixed(2)} m
            </code>
            ) outperforms Static ABC (
            <code className="font-mono">{armA.median_pick_distance_m.toFixed(2)} m</code>,{" "}
            <strong>+{wA.median_reduction_pct.toFixed(2)}%</strong>, p ={" "}
            {wA.wilcoxon_p_bonferroni.toExponential(2)}) and COI (
            <code className="font-mono">{armB.median_pick_distance_m.toFixed(2)} m</code>,{" "}
            <strong>+{wB.median_reduction_pct.toFixed(2)}%</strong>, p ={" "}
            {wB.wilcoxon_p_bonferroni.toExponential(2)}), lifts Perishable Golden-Zone Share (
            <strong>{armD.median_perishable_golden_pct.toFixed(2)}%</strong> vs.{" "}
            {armB.median_perishable_golden_pct.toFixed(2)}% COI), and cuts aisle congestion Gini vs. Fixed-D
            <sub>ij</sub>=1 (
            <code className="font-mono">{armD.median_aisle_gini.toFixed(4)}</code> vs.{" "}
            <code className="font-mono">{armC1.median_aisle_gini.toFixed(4)}</code>).
            {surgeScenario && (
              <>
                {" "}
                Under <strong>+30% Order Surge</strong>, MORPHOSLOT reaches{" "}
                <strong>+{surgeScenario.delta_vs_static_pct.toFixed(2)}%</strong> reduction vs. Static ABC.
              </>
            )}
          </p>
        )}
      </div>

      {/* 3 Clean Scenario Summary Cards */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-zinc-900">
              Scenario Testing: Normal vs. Stress Cases
            </h2>
            <p className="text-xs text-zinc-500">
              Single-seed (Seed 42) multi-night post-flip averages · 4,000 SKUs · M = 25/night vs. fair baselines (Static ABC &amp; COI)
            </p>
          </div>
          <span className="text-[11px] font-mono text-zinc-400">
            Generated {benchmark.generated_at_utc}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {stress_suite.scenarios.map((sc) => {
            const baseOrders = Math.max(
              paired_benchmark.metadata.orders_per_night,
              1
            );
            const demandMult = Number(
              (sc.input_summary.orders_per_night / baseOrders).toFixed(2)
            );
            return (
              <div
                key={sc.id}
                className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4 flex flex-col justify-between gap-4 text-xs"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-zinc-900 text-sm">
                        {sc.label}
                      </div>
                      <div className="text-[10.5px] font-mono text-zinc-500 mt-0.5">
                        Seed 42 Multi-Night Post-Flip
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 font-mono text-[11px] font-bold shrink-0">
                      {formatDeltaPct(sc.delta_vs_static_pct)} ABC
                    </span>
                  </div>

                  {/* Clean 3-Row Metric List */}
                  <div className="divide-y divide-zinc-100 border border-zinc-200 rounded-md bg-zinc-50/50 px-3">
                    <div className="py-2 flex items-center justify-between">
                      <span className="text-zinc-500">Pick Walk</span>
                      <span className="font-mono text-zinc-900 font-semibold">
                        {sc.result_morphoslot.mean_pick_distance_m.toFixed(1)} m{" "}
                        <span className="text-zinc-400 font-normal">
                          (ABC {sc.baseline_static_abc.mean_pick_distance_m.toFixed(1)} m)
                        </span>
                      </span>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <span className="text-zinc-500">vs Demand COI</span>
                      <span className="font-mono font-semibold text-teal-800">
                        {formatDeltaPct(sc.delta_vs_coi_pct)}
                      </span>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <span className="text-zinc-500">Zone Violations</span>
                      <span className="font-mono font-semibold text-teal-800">
                        {sc.result_morphoslot.zone_violations}
                      </span>
                    </div>
                  </div>

                  {/* Compact Input Tags */}
                  <div className="flex flex-wrap gap-1.5 text-[11px] font-mono text-zinc-600">
                    <span className="px-2 py-0.5 rounded bg-zinc-100 border border-zinc-200">
                      {sc.input_summary.orders_per_night} ord/n
                    </span>
                    <span className="px-2 py-0.5 rounded bg-zinc-100 border border-zinc-200">
                      {sc.input_summary.missing_id_rate_pct}% bad IDs
                    </span>
                    {sc.input_summary.blocked_aisles.length > 0 && (
                      <span className="px-2 py-0.5 rounded bg-red-50 border border-red-200 text-red-800 font-semibold">
                        Blocked A{sc.input_summary.blocked_aisles.join(", A")}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onLoadScenario(
                      {
                        seed: 42,
                        num_skus: sc.input_summary.num_skus,
                        orders_per_night: baseOrders,
                        demand_multiplier: demandMult,
                        missing_id_rate: sc.input_summary.missing_id_rate_pct / 100,
                        blocked_aisles: sc.input_summary.blocked_aisles,
                        target_night: 18,
                      },
                      sc.label
                    )
                  }
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold transition-colors"
                >
                  Open in Live Sidecar
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Single Tabbed Evidence Card */}
      <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
        <div className="px-4 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2 bg-zinc-50/50">
          <div role="tablist" className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { id: "seeds", label: "30-Seed Charts" },
                { id: "sensitivity", label: "Stress & Sensitivity" },
                { id: "tables", label: "Statistical Tables" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={evidenceTab === t.id}
                onClick={() => setEvidenceTab(t.id)}
                className={`px-3 py-3 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors ${
                  evidenceTab === t.id
                    ? "border-teal-700 text-zinc-900"
                    : "border-transparent text-zinc-500 hover:text-zinc-900"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Tab 1: 30-Seed Charts */}
        {evidenceTab === "seeds" && (
          <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div>
              <h3 className="text-sm font-semibold text-zinc-900 mb-0.5">
                30-Seed Paired Walk Distance
              </h3>
              <p className="text-xs text-zinc-500 mb-3">
                30-seed paired distribution (4,000 SKUs · 320 ord/n · post-flip median: Arm D{" "}
                {armD?.median_pick_distance_m.toFixed(2) ?? "—"} m vs. Static ABC{" "}
                {armA?.median_pick_distance_m.toFixed(2) ?? "—"} m)
              </p>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  {seedSeries.length > 0 ? (
                    <LineChart
                      data={seedSeries}
                      margin={{ top: 10, right: 16, left: 4, bottom: 18 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E4E4E7" />
                      <XAxis
                        dataKey="seed"
                        tick={{ fontSize: 11, fill: "#71717A" }}
                        label={{
                          value: "Paired Random Seed",
                          position: "insideBottom",
                          offset: -10,
                          fontSize: 11,
                          fill: "#71717A",
                        }}
                      />
                      <YAxis
                        domain={seedAxis.domain}
                        ticks={seedAxis.ticks}
                        tick={{ fontSize: 11, fill: "#71717A" }}
                        unit=" m"
                        width={54}
                      />
                      <Tooltip
                        content={<DarkChartTooltip labelPrefix="Seed #" unit=" m" />}
                      />
                      <Legend verticalAlign="top" align="right" height={28} wrapperStyle={{ fontSize: 11 }} />
                      <Line
                        type="monotone"
                        dataKey="A_STATIC_ABC"
                        name="Static ABC"
                        stroke="#A1A1AA"
                        strokeWidth={1.8}
                        dot={false}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="B_COI"
                        name="Demand COI"
                        stroke="#52525B"
                        strokeWidth={1.8}
                        dot={false}
                        isAnimationActive={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="D_MORPHOSLOT"
                        name="MORPHOSLOT"
                        stroke="#0F766E"
                        strokeWidth={2.5}
                        dot={{ r: 2 }}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  ) : (
                    <BarChart
                      data={armRows}
                      margin={{ top: 10, right: 16, left: 4, bottom: 18 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E4E4E7" />
                      <XAxis dataKey="short" tick={{ fontSize: 10 }} />
                      <YAxis domain={[0, "auto"]} tick={{ fontSize: 11 }} unit=" m" />
                      <Tooltip content={<DarkChartTooltip unit=" m" />} />
                      <Bar
                        dataKey="median_pick_distance_m"
                        name="Median Walk (m)"
                        fill="#0F766E"
                        radius={[4, 4, 0, 0]}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  )}
                </ResponsiveContainer>
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <h3 className="text-sm font-semibold text-zinc-900">
                  {tradeoffView === "pareto"
                    ? "KPI 1 (Walk Distance) vs. KPI 4 (Aisle Gini)"
                    : "KPI 3: Perishable Golden-Zone Share (%)"}
                </h3>
                <div className="inline-flex rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-[11px] font-medium">
                  <button
                    type="button"
                    onClick={() => setTradeoffView("pareto")}
                    className={`px-2 py-0.5 rounded-[5px] ${
                      tradeoffView === "pareto"
                        ? "bg-zinc-900 text-white"
                        : "text-zinc-600"
                    }`}
                  >
                    Gini Pareto
                  </button>
                  <button
                    type="button"
                    onClick={() => setTradeoffView("perishable")}
                    className={`px-2 py-0.5 rounded-[5px] ${
                      tradeoffView === "perishable"
                        ? "bg-zinc-900 text-white"
                        : "text-zinc-600"
                    }`}
                  >
                    Perishable %
                  </button>
                </div>
              </div>
              <p className="text-xs text-zinc-500 mb-3">
                {tradeoffView === "pareto"
                  ? "30-seed paired medians (4,000 SKUs · 320 ord/n) · Bottom-left is optimal (shorter walk + lower aisle congestion)"
                  : "High-velocity chilled/expiry SKUs placed in low-cost front bays (30-seed medians)"}
              </p>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  {tradeoffView === "pareto" ? (
                    <ScatterChart margin={{ top: 12, right: 18, left: 6, bottom: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E4E4E7" />
                      <XAxis
                        type="number"
                        dataKey="median_aisle_gini"
                        name="Aisle Gini"
                        domain={["auto", "auto"]}
                        tick={{ fontSize: 11, fill: "#71717A" }}
                        tickFormatter={(v: number) => v.toFixed(3)}
                        label={{
                          value: "Median Aisle Traffic Gini (lower = less crowded)",
                          position: "insideBottom",
                          offset: -12,
                          fontSize: 11,
                          fill: "#71717A",
                        }}
                      />
                      <YAxis
                        type="number"
                        dataKey="median_pick_distance_m"
                        name="Median Walk"
                        domain={["auto", "auto"]}
                        unit=" m"
                        width={54}
                        tick={{ fontSize: 11, fill: "#71717A" }}
                      />
                      <Tooltip
                        cursor={{ strokeDasharray: "3 3" }}
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const row = payload[0].payload as (typeof armRows)[number];
                          return (
                            <div className="rounded-md bg-[#12151B] border border-zinc-700 px-3 py-2 text-[11px] text-zinc-200 shadow-lg tabular-nums">
                              <div className="font-semibold text-white mb-1">
                                {row.label}
                              </div>
                              <div>
                                Median Walk:{" "}
                                <span className="font-mono font-semibold text-teal-300">
                                  {row.median_pick_distance_m.toFixed(2)} m
                                </span>
                              </div>
                              <div>
                                Aisle Gini:{" "}
                                <span className="font-mono font-semibold text-zinc-200">
                                  {row.median_aisle_gini.toFixed(4)}
                                </span>
                              </div>
                              <div>
                                Perishable Golden:{" "}
                                <span className="font-mono">
                                  {row.median_perishable_golden_pct.toFixed(2)}%
                                </span>
                              </div>
                            </div>
                          );
                        }}
                      />
                      <Legend verticalAlign="top" align="center" height={34} wrapperStyle={{ fontSize: 11 }} />
                      {armRows.map((row) => (
                        <Scatter
                          key={row.armKey}
                          name={row.short}
                          data={[row]}
                          fill={row.color}
                          isAnimationActive={false}
                        />
                      ))}
                    </ScatterChart>
                  ) : (
                    <BarChart
                      data={armRows}
                      margin={{ top: 10, right: 16, left: 0, bottom: 18 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E4E4E7" />
                      <XAxis
                        dataKey="short"
                        tick={{ fontSize: 10, fill: "#71717A" }}
                      />
                      <YAxis
                        domain={[0, 40]}
                        tick={{ fontSize: 11, fill: "#71717A" }}
                        unit="%"
                      />
                      <Tooltip content={<DarkChartTooltip unit="%" />} />
                      <Bar
                        dataKey="median_perishable_golden_pct"
                        name="Perishable Golden Share"
                        radius={[4, 4, 0, 0]}
                        isAnimationActive={false}
                      >
                        {armRows.map((entry) => (
                          <Cell key={entry.armKey} fill={entry.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  )}
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Stress & Sensitivity Curves */}
        {evidenceTab === "sensitivity" && (
          <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div>
              <h3 className="text-sm font-semibold text-zinc-900 mb-0.5">
                0%–30% Bad Barcode Degradation Curve
              </h3>
              <p className="text-xs text-zinc-500 mb-3">
                Demand-signal sensitivity when ambiguous rows are quarantined (Seed 42)
              </p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={stress_suite.unresolved_row_degradation_curve}
                    margin={{ top: 10, right: 16, left: 4, bottom: 18 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E4E4E7" />
                    <XAxis
                      dataKey="missing_id_rate_pct"
                      tick={{ fontSize: 11, fill: "#71717A" }}
                      tickFormatter={(v) => `${v}%`}
                      label={{
                        value: "Unresolved Barcode Rate (%)",
                        position: "insideBottom",
                        offset: -10,
                        fontSize: 11,
                        fill: "#71717A",
                      }}
                    />
                    <YAxis
                      domain={degAxis.domain}
                      ticks={degAxis.ticks}
                      tick={{ fontSize: 11, fill: "#71717A" }}
                      unit=" m"
                      width={54}
                    />
                    <Tooltip
                      content={<DarkChartTooltip labelPrefix="Missing IDs: " unit=" m" />}
                    />
                    <Legend verticalAlign="top" align="right" height={28} wrapperStyle={{ fontSize: 11 }} />
                    <Line
                      type="monotone"
                      dataKey="static_abc_pick_distance_m"
                      name="Static ABC (m)"
                      stroke="#A1A1AA"
                      strokeWidth={2}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="morphoslot_pick_distance_m"
                      name="MORPHOSLOT (m)"
                      stroke="#0F766E"
                      strokeWidth={2.5}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {stress_suite.move_budget_curve &&
              stress_suite.move_budget_curve.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 mb-0.5">
                    Move-Budget M Sensitivity (M = 0 → 100/Night)
                  </h3>
                  <p className="text-xs text-zinc-500 mb-3">
                    Marginal distance gain vs. nightly relocation labor cap M
                  </p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart
                        data={stress_suite.move_budget_curve}
                        margin={{ top: 10, right: 28, left: 4, bottom: 18 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#E4E4E7" />
                        <XAxis
                          dataKey="move_budget"
                          tick={{ fontSize: 11, fill: "#71717A" }}
                          tickFormatter={(v) => `M=${v}`}
                          label={{
                            value: "Nightly Move Budget M",
                            position: "insideBottom",
                            offset: -10,
                            fontSize: 11,
                            fill: "#71717A",
                          }}
                        />
                        <YAxis
                          domain={budgetAxis.domain}
                          ticks={budgetAxis.ticks}
                          tick={{ fontSize: 11, fill: "#71717A" }}
                          unit=" m"
                          width={54}
                        />
                        <Tooltip
                          content={<DarkChartTooltip labelPrefix="Budget M = " unit=" m" />}
                        />
                        <Legend verticalAlign="top" align="right" height={28} wrapperStyle={{ fontSize: 11 }} />
                        <Line
                          type="monotone"
                          dataKey="static_abc_pick_distance_m"
                          name="Static ABC (m)"
                          stroke="#A1A1AA"
                          strokeWidth={2}
                          isAnimationActive={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="morphoslot_pick_distance_m"
                          name="MORPHOSLOT (m)"
                          stroke="#0F766E"
                          strokeWidth={2.5}
                          isAnimationActive={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                  <p className="mt-2 text-[11px] text-zinc-500">
                    <strong className="text-zinc-700">KPI 2: Relocation Budget &amp; Thrashing limit:</strong>{" "}
                    Reverse-move thrashing at <code className="font-mono">M = 10</code> reaches{" "}
                    <strong className="text-amber-700">10.0%</strong> (above the &lt;5% target), reported openly as a low-budget sensitivity limit before stabilizing at{" "}
                    <code className="font-mono">3.0%–3.7%</code> for <code className="font-mono">M ≥ 25</code>.
                  </p>
                </div>
              )}
          </div>
        )}

        {/* Tab 3: Statistical Tables */}
        {evidenceTab === "tables" && (
          <div className="p-5 space-y-6">
            <div>
              <h3 className="text-sm font-semibold text-zinc-900 mb-2.5">
                30-Seed Experimental &amp; Ablation Summary (All 6 Arms)
              </h3>
              <div className="overflow-x-auto border border-zinc-200 rounded-md">
                <table className="w-full text-xs text-left">
                  <thead className="bg-zinc-50 text-zinc-600 border-b border-zinc-200">
                    <tr>
                      <th className="py-2 px-3">Arm</th>
                      <th className="py-2 px-2.5 text-right">Median Walk (KPI 1)</th>
                      <th className="py-2 px-2.5 text-right">IQR</th>
                      <th className="py-2 px-2.5 text-right">Worst Seed</th>
                      <th className="py-2 px-2.5 text-right">Aisle Gini (KPI 4)</th>
                      <th className="py-2 px-2.5 text-right">Perishable % (KPI 3)</th>
                      <th className="py-2 px-2.5 text-right">Thrash % (KPI 2)</th>
                      <th className="py-2 px-2.5 text-right">Moves/n (KPI 2)</th>
                      <th className="py-2 px-2.5 text-right">Runtime</th>
                      <th className="py-2 px-3 text-right">Violations</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 font-mono whitespace-nowrap">
                    {armRows.map((row) => {
                      const isMain = row.armKey === "D_MORPHOSLOT";
                      return (
                        <tr
                          key={row.armKey}
                          className={
                            isMain ? "bg-teal-50/70 font-semibold" : "hover:bg-zinc-50"
                          }
                        >
                          <td className="py-2 px-3 font-sans font-semibold text-zinc-900 flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                              style={{ backgroundColor: row.color }}
                            />
                            {row.label}
                          </td>
                          <td className="py-2 px-2.5 text-right">
                            {row.median_pick_distance_m.toFixed(2)} m
                          </td>
                          <td className="py-2 px-2.5 text-right text-zinc-600">
                            {row.iqr_pick_distance_m.toFixed(2)} m
                          </td>
                          <td className="py-2 px-2.5 text-right text-zinc-600">
                            {row.worst_seed_distance_m.toFixed(2)} m
                          </td>
                          <td className="py-2 px-2.5 text-right">
                            {row.median_aisle_gini.toFixed(4)}
                          </td>
                          <td className="py-2 px-2.5 text-right">
                            {row.median_perishable_golden_pct.toFixed(2)}%
                          </td>
                          <td className="py-2 px-2.5 text-right">
                            {row.median_thrashing_pct.toFixed(2)}%
                          </td>
                          <td className="py-2 px-2.5 text-right">
                            {row.mean_moves_used.toFixed(1)}
                          </td>
                          <td className="py-2 px-2.5 text-right text-zinc-600">
                            {row.median_runtime_ms.toFixed(0)} ms
                          </td>
                          <td className="py-2 px-3 text-right text-teal-800">
                            {row.total_zone_violations}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-3 rounded-md bg-zinc-50 border border-zinc-200 p-3 text-[11px] text-zinc-600 space-y-1.5 leading-relaxed">
                <div className="font-semibold text-zinc-800">
                  Statistical &amp; Parity Disclosures
                </div>
                <ul className="list-disc pl-4 space-y-1">
                  <li>
                    <strong>Bonferroni Correction (k = 2):</strong> Bonferroni adjustment is applied across the{" "}
                    <code className="font-mono">k = 2</code> primary pre-committed kill-criterion tests (
                    <code className="font-mono">D_vs_B_COI</code> and{" "}
                    <code className="font-mono">D_vs_C1_FIXED_DIJ</code>); remaining arm comparisons are exploratory ablations.
                  </li>
                  <li>
                    <strong>Integer Swap Parity (24 vs. 25 moves/night):</strong> Demand COI executes up to{" "}
                    <code className="font-mono">24 moves/night</code> (12 pairwise swaps × 2 moves), whereas MORPHOSLOT reaches{" "}
                    <code className="font-mono">25 moves/night</code> (12 swaps + 1 single move into an empty slot) due to integer swap parity under budget <code className="font-mono">M = 25</code>.
                  </li>
                  <li>
                    <strong>KPI 2: Relocation Budget &amp; Thrashing (Low-Budget Limit):</strong> Under{" "}
                    <code className="font-mono">M = 10</code> in the Move-Budget sensitivity sweep, reverse-move thrashing reaches{" "}
                    <strong className="text-amber-700">10.0%</strong> (above the &lt;5% target), reported openly as a low-budget sensitivity limit before dropping to{" "}
                    <code className="font-mono">3.0%–3.7%</code> for <code className="font-mono">M ≥ 25</code>.
                  </li>
                </ul>
              </div>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-zinc-900 mb-1">
                Paired Wilcoxon Signed-Rank Comparisons (n = {paired_benchmark.metadata.n_seeds} Seeds · Bonferroni Adjusted, k = 2)
              </h3>
              <p className="text-[11px] text-zinc-500 mb-2.5">
                Sign convention: Negative % on scenario cards = shorter pick walk (improvement); positive % in Wilcoxon table = travel reduction.
              </p>
              <div className="overflow-x-auto border border-zinc-200 rounded-md">
                <table className="w-full text-xs text-left">
                  <thead className="bg-zinc-50 text-zinc-600 border-b border-zinc-200">
                    <tr>
                      <th className="py-2 px-3">Comparison</th>
                      <th className="py-2 px-3 text-right">Median Reduction (%)</th>
                      <th className="py-2 px-3 text-right">IQR (%)</th>
                      <th className="py-2 px-3 text-right">Worst Seed (%)</th>
                      <th className="py-2 px-3 text-right">Best Seed (%)</th>
                      <th className="py-2 px-3 text-right">p (Bonferroni)</th>
                      <th className="py-2 px-3 text-right">Significance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {Object.entries(paired_benchmark.paired_wilcoxon_tests).map(
                      ([name, w]) => {
                        const isSig = w.wilcoxon_p_bonferroni < 0.001;
                        return (
                          <tr key={name} className="hover:bg-zinc-50">
                            <td className="py-2 px-3 font-mono font-semibold text-zinc-900">
                              {name}
                            </td>
                            <td
                              className={`py-2 px-3 text-right font-mono font-semibold ${
                                w.median_reduction_pct >= 0
                                  ? "text-teal-800"
                                  : "text-amber-700"
                              }`}
                            >
                              {w.median_reduction_pct >= 0 ? "+" : ""}
                              {w.median_reduction_pct.toFixed(2)}%
                            </td>
                            <td className="py-2 px-3 text-right font-mono text-zinc-600">
                              {w.iqr_pct.toFixed(2)}%
                            </td>
                            <td className="py-2 px-3 text-right font-mono text-zinc-600">
                              {w.worst_seed_pct.toFixed(2)}%
                            </td>
                            <td className="py-2 px-3 text-right font-mono text-zinc-600">
                              {w.best_seed_pct.toFixed(2)}%
                            </td>
                            <td className="py-2 px-3 text-right font-mono text-zinc-800">
                              {w.wilcoxon_p_bonferroni.toExponential(2)}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                                  isSig
                                    ? "bg-teal-50 text-teal-800 border border-teal-200"
                                    : "bg-zinc-100 text-zinc-500 border border-zinc-200"
                                }`}
                              >
                                {isSig ? "p < 0.001" : "n.s."}
                              </span>
                            </td>
                          </tr>
                        );
                      }
                    )}
                  </tbody>
                </table>
              </div>

              <div className="mt-3 rounded-md bg-zinc-50 border border-zinc-200 p-3 text-[11px] text-zinc-600 space-y-1.5 leading-relaxed">
                <div className="font-semibold text-zinc-800">
                  Statistical &amp; Parity Disclosures
                </div>
                <ul className="list-disc pl-4 space-y-1">
                  <li>
                    <strong>Bonferroni Correction (k = 2):</strong> Bonferroni adjustment is applied across the{" "}
                    <code className="font-mono">k = 2</code> primary pre-committed kill-criterion tests (
                    <code className="font-mono">D_vs_B_COI</code> and{" "}
                    <code className="font-mono">D_vs_C1_FIXED_DIJ</code>); remaining arm comparisons are exploratory ablations.
                  </li>
                  <li>
                    <strong>Integer Swap Parity (24 vs. 25 moves/night):</strong> Demand COI executes up to{" "}
                    <code className="font-mono">24 moves/night</code> (12 pairwise swaps × 2 moves), whereas MORPHOSLOT reaches{" "}
                    <code className="font-mono">25 moves/night</code> (12 swaps + 1 single move into an empty slot) due to integer swap parity under budget <code className="font-mono">M = 25</code>.
                  </li>
                  <li>
                    <strong>KPI 2: Relocation Budget &amp; Thrashing (Low-Budget Limit):</strong> Under{" "}
                    <code className="font-mono">M = 10</code> in the Move-Budget sensitivity sweep, reverse-move thrashing reaches{" "}
                    <strong className="text-amber-700">10.0%</strong> (above the &lt;5% target), reported openly as a low-budget sensitivity limit before dropping to{" "}
                    <code className="font-mono">3.0%–3.7%</code> for <code className="font-mono">M ≥ 25</code>.
                  </li>
                </ul>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
