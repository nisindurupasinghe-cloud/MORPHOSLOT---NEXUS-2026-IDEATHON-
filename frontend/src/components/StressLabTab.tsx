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
  const [tradeoffView, setTradeoffView] = useState<"pareto" | "perishable">(
    "pareto"
  );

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

  const seedDomain = useMemo<[number, number]>(() => {
    if (seedSeries.length === 0) return [250, 295];
    const all = seedSeries.flatMap((r) => [
      r.A_STATIC_ABC,
      r.B_COI,
      r.D_MORPHOSLOT,
    ]);
    return [Math.floor(Math.min(...all) - 2), Math.ceil(Math.max(...all) + 2)];
  }, [seedSeries]);

  const degDomain = useMemo<[number, number]>(() => {
    const curve = benchmark?.stress_suite.unresolved_row_degradation_curve ?? [];
    if (curve.length === 0) return [265, 290];
    const all = curve.flatMap((r) => [
      r.morphoslot_pick_distance_m,
      r.static_abc_pick_distance_m,
    ]);
    return [Math.floor(Math.min(...all) - 2), Math.ceil(Math.max(...all) + 2)];
  }, [benchmark]);

  if (loading && !benchmark) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-24 rounded-xl bg-white border border-slate-200" />
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="h-56 rounded-xl bg-white border border-slate-200"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="h-72 rounded-xl bg-white border border-slate-200" />
          <div className="h-72 rounded-xl bg-white border border-slate-200" />
        </div>
      </div>
    );
  }

  if (error || !benchmark) {
    return (
      <div className="bg-white rounded-xl border border-rose-200 p-8 text-center space-y-3">
        <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
        <div className="text-sm font-semibold text-slate-900">
          Failed to load benchmark evidence
        </div>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          {error || "Cached benchmark results are unavailable."}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry Benchmark Fetch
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
    <div className="space-y-5 tabular-nums">
      {/* Dynamic Kill Criterion Banner */}
      <div
        className={`rounded-lg border border-zinc-200 bg-white border-l-4 p-4 flex items-start gap-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)] ${
          paired_benchmark.kill_criterion.triggered
            ? "border-l-amber-700 text-zinc-800"
            : "border-l-teal-700 text-zinc-800"
        }`}
      >
        {paired_benchmark.kill_criterion.triggered ? (
          <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
        ) : (
          <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
        )}
        <div className="text-xs leading-relaxed space-y-1">
          <div className="font-semibold text-sm text-zinc-900">
            Pre-Committed Kill Criterion ({paired_benchmark.metadata.n_seeds} Paired Seeds ·{" "}
            {paired_benchmark.metadata.num_skus.toLocaleString()} SKUs · M ={" "}
            {paired_benchmark.metadata.move_budget}/night):{" "}
            <span className="font-mono uppercase">
              {paired_benchmark.kill_criterion.triggered
                ? "Triggered (< 3.0% Δmin on Normal)"
                : "Passed"}
            </span>
          </div>
          <p className="text-zinc-600">{paired_benchmark.kill_criterion.note}</p>
          {armD && armA && armB && armC1 && wA && wB && (
            <p className="text-zinc-700">
              <strong>Measured KPI 1 vs. KPI 4 Trade-Off:</strong> MORPHOSLOT (Arm D,{" "}
              <code className="font-mono font-semibold text-zinc-900">
                {armD.median_pick_distance_m.toFixed(2)} m
              </code>
              ) outperforms Static ABC (
              <code className="font-mono">
                {armA.median_pick_distance_m.toFixed(2)} m
              </code>
              , <strong>+{wA.median_reduction_pct.toFixed(2)}%</strong>, p ={" "}
              {wA.wilcoxon_p_bonferroni.toExponential(2)}) and COI (
              <code className="font-mono">
                {armB.median_pick_distance_m.toFixed(2)} m
              </code>
              , <strong>+{wB.median_reduction_pct.toFixed(2)}%</strong>, p ={" "}
              {wB.wilcoxon_p_bonferroni.toExponential(2)}), lifts Perishable Golden-Zone Share (
              <strong>{armD.median_perishable_golden_pct.toFixed(2)}%</strong> vs.{" "}
              {armB.median_perishable_golden_pct.toFixed(2)}% COI), and cuts aisle congestion Gini vs. Fixed-D
              <sub>ij</sub>=1 (
              <code className="font-mono">
                {armD.median_aisle_gini.toFixed(4)}
              </code>{" "}
              vs.{" "}
              <code className="font-mono">
                {armC1.median_aisle_gini.toFixed(4)}
              </code>
              ).
              {surgeScenario && (
                <>
                  {" "}
                  Under <strong>+30% Order Surge</strong>, MORPHOSLOT reaches{" "}
                  <strong>+{surgeScenario.delta_vs_static_pct.toFixed(2)}%</strong>{" "}
                  reduction vs. Static ABC.
                </>
              )}
            </p>
          )}
        </div>
      </div>

      {/* Scenario Testing Matrix */}
      <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-900">
              Scenario Testing Matrix: Normal Conditions vs. Stress / Exception Cases
            </h3>
            <p className="text-xs text-zinc-500">
              NEXUS Round 2 Evaluation: Input · Fair Baselines (Static ABC &amp; COI) · Result &amp; Metric · Click Load to inspect live on floor map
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
                className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-4 flex flex-col justify-between gap-3 text-xs"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-semibold text-zinc-900 text-[13px]">
                      {sc.label}
                    </div>
                    <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 font-mono text-[10px] font-bold shrink-0">
                      {formatDeltaPct(sc.delta_vs_static_pct)} ABC
                    </span>
                  </div>

                  {/* Input pill strip */}
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded bg-white border border-zinc-200 text-zinc-700 font-mono">
                      {sc.input_summary.num_skus.toLocaleString()} SKUs
                    </span>
                    <span className="px-2 py-0.5 rounded bg-white border border-zinc-200 text-zinc-700 font-mono">
                      {sc.input_summary.orders_per_night} orders/n
                    </span>
                    <span className="px-2 py-0.5 rounded bg-white border border-zinc-200 text-zinc-700 font-mono">
                      {sc.input_summary.missing_id_rate_pct}% bad IDs
                    </span>
                    {sc.input_summary.blocked_aisles.length > 0 && (
                      <span className="px-2 py-0.5 rounded bg-red-50 border border-red-200 text-red-800 font-mono font-semibold">
                        Blocked: A
                        {sc.input_summary.blocked_aisles.join(", A")}
                      </span>
                    )}
                  </div>

                  {/* Side-by-side comparison table */}
                  <div className="bg-white rounded-md border border-zinc-200 overflow-hidden">
                    <table className="w-full text-[11px]">
                      <thead className="bg-zinc-50 text-zinc-500 border-b border-zinc-200">
                        <tr>
                          <th className="py-1.5 px-2.5 text-left">Method</th>
                          <th className="py-1.5 px-2 text-right">Walk (m)</th>
                          <th className="py-1.5 px-2 text-right">Gini</th>
                          <th className="py-1.5 px-2.5 text-right">Perish</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 font-mono whitespace-nowrap">
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans text-zinc-600">
                            Static ABC
                          </td>
                          <td className="py-1.5 px-2 text-right">
                            {sc.baseline_static_abc.mean_pick_distance_m.toFixed(
                              2
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-right">
                            {sc.baseline_static_abc.aisle_gini.toFixed(3)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {sc.baseline_static_abc.perishable_golden_pct.toFixed(
                              1
                            )}
                            %
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans text-zinc-600">
                            Demand COI
                          </td>
                          <td className="py-1.5 px-2 text-right">
                            {sc.baseline_coi.mean_pick_distance_m.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-2 text-right">
                            {sc.baseline_coi.aisle_gini.toFixed(3)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {sc.baseline_coi.perishable_golden_pct.toFixed(1)}%
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans text-zinc-500">
                            C1 Fixed D<sub>ij</sub>
                          </td>
                          <td className="py-1.5 px-2 text-right text-zinc-600">
                            {sc.ablation_c1.mean_pick_distance_m.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-2 text-right text-zinc-600">
                            {sc.ablation_c1.aisle_gini.toFixed(3)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-zinc-400">
                            —
                          </td>
                        </tr>
                        <tr className="bg-teal-50/70 font-semibold text-zinc-900">
                          <td className="py-1.5 px-2.5 font-sans text-teal-900">
                            MORPHOSLOT
                          </td>
                          <td className="py-1.5 px-2 text-right">
                            {sc.result_morphoslot.mean_pick_distance_m.toFixed(
                              2
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-right">
                            {sc.result_morphoslot.aisle_gini.toFixed(3)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {sc.result_morphoslot.perishable_golden_pct.toFixed(
                              1
                            )}
                            %
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-600">
                    <span>
                      vs COI:{" "}
                      <strong className="font-mono text-teal-800">
                        {formatDeltaPct(sc.delta_vs_coi_pct)}
                      </strong>
                    </span>
                    <span>
                      Thrash:{" "}
                      <strong className="font-mono">
                        {sc.result_morphoslot.thrashing_rate_pct.toFixed(1)}%
                      </strong>
                    </span>
                    <span>
                      Viol:{" "}
                      <strong className="font-mono text-teal-800">
                        {sc.result_morphoslot.zone_violations}
                      </strong>
                    </span>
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
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold transition-colors"
                >
                  Load in Live Sidecar
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Row 1 Charts: 30-Seed Paired Curve + KPI 1 vs KPI 4 / Perishable Trade-off */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Chart 1: 30-Seed Paired Pick Distance */}
        <div className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4">
          <h3 className="text-sm font-semibold text-zinc-900 mb-0.5">
            30-Seed Paired Walk Distance (Static ABC vs. COI vs. MORPHOSLOT)
          </h3>
          <p className="text-xs text-zinc-500 mb-3">
            Exact paired evaluation across all n = {paired_benchmark.metadata.n_seeds} random seeds (lower meters/order is better)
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
                    domain={seedDomain}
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
                  />
                  <Line
                    type="monotone"
                    dataKey="B_COI"
                    name="Demand COI"
                    stroke="#52525B"
                    strokeWidth={1.8}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="D_MORPHOSLOT"
                    name="MORPHOSLOT"
                    stroke="#0F766E"
                    strokeWidth={2.5}
                    dot={{ r: 2 }}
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
                  />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: KPI 1 vs KPI 4 Pareto / Perishable Golden Share */}
        <div className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
            <h3 className="text-sm font-semibold text-zinc-900">
              {tradeoffView === "pareto"
                ? "KPI 1 vs. KPI 4 Trade-Off (Walk Distance vs. Aisle Gini)"
                : "Perishable Golden-Zone Share Across All 6 Arms (%)"}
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
              ? "Bottom-left is optimal (shorter walk distance + lower aisle traffic concentration)"
              : "Share of high-velocity chilled/expiry SKUs placed in low-C_l golden/mid bays (0% baseline axis)"}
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

      {/* Row 2 Charts: Degradation Curve + Move-Budget Sensitivity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4">
          <h3 className="text-sm font-semibold text-zinc-900 mb-0.5">
            0%–30% Unresolved-Row (Bad Barcode) Degradation Curve
          </h3>
          <p className="text-xs text-zinc-500 mb-3">
            Quantifies demand-signal loss when ambiguous rows are quarantined rather than guessed (Seed 42)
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
                  domain={degDomain}
                  tick={{ fontSize: 11, fill: "#71717A" }}
                  unit=" m"
                  width={54}
                />
                <Tooltip
                  content={
                    <DarkChartTooltip labelPrefix="Missing IDs: " unit=" m" />
                  }
                />
                <Legend verticalAlign="top" align="right" height={28} wrapperStyle={{ fontSize: 11 }} />
                <Line
                  type="monotone"
                  dataKey="static_abc_pick_distance_m"
                  name="Static ABC (m)"
                  stroke="#A1A1AA"
                  strokeWidth={2}
                />
                <Line
                  type="monotone"
                  dataKey="morphoslot_pick_distance_m"
                  name="MORPHOSLOT (m)"
                  stroke="#0F766E"
                  strokeWidth={2.5}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        {stress_suite.move_budget_curve &&
          stress_suite.move_budget_curve.length > 0 && (
            <div className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4">
              <h3 className="text-sm font-semibold text-zinc-900 mb-0.5">
                Move-Budget M Sensitivity Curve (M = 0 → 100 Moves/Night)
              </h3>
              <p className="text-xs text-zinc-500 mb-3">
                Measures marginal travel-distance returns vs. nightly forklift relocation cap M (swaps = 2 moves)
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
                      domain={["auto", "auto"]}
                      tick={{ fontSize: 11, fill: "#71717A" }}
                      unit=" m"
                      width={54}
                    />
                    <Tooltip
                      content={
                        <DarkChartTooltip labelPrefix="Budget M = " unit=" m" />
                      }
                    />
                    <Legend verticalAlign="top" align="right" height={28} wrapperStyle={{ fontSize: 11 }} />
                    <Line
                      type="monotone"
                      dataKey="static_abc_pick_distance_m"
                      name="Static ABC (m)"
                      stroke="#A1A1AA"
                      strokeWidth={2}
                    />
                    <Line
                      type="monotone"
                      dataKey="morphoslot_pick_distance_m"
                      name="MORPHOSLOT (m)"
                      stroke="#0F766E"
                      strokeWidth={2.5}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
      </div>

      {/* Full 6-Arm Summary Table */}
      <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4">
        <h3 className="text-sm font-semibold text-zinc-900 mb-3">
          30-Seed Experimental &amp; Ablation Arm Summary (All 6 Arms)
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-zinc-50 text-zinc-600 border-b border-zinc-200">
              <tr>
                <th className="py-2 px-3">Arm</th>
                <th className="py-2 px-2.5 text-right">Median Walk</th>
                <th className="py-2 px-2.5 text-right">IQR</th>
                <th className="py-2 px-2.5 text-right">Worst Seed</th>
                <th className="py-2 px-2.5 text-right">Aisle Gini</th>
                <th className="py-2 px-2.5 text-right">Perishable %</th>
                <th className="py-2 px-2.5 text-right">Thrash %</th>
                <th className="py-2 px-2.5 text-right">Moves/n</th>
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
      </section>

      {/* Paired Wilcoxon Statistical Table */}
      <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4">
        <h3 className="text-sm font-semibold text-zinc-900 mb-3">
          Paired Wilcoxon Signed-Rank Comparisons (n = {paired_benchmark.metadata.n_seeds} Seeds · Bonferroni Adjusted)
        </h3>
        <div className="overflow-x-auto">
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
      </section>
    </div>
  );
};
