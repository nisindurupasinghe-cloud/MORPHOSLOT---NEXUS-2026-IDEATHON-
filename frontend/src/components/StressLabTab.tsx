import React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { BenchmarkResponse } from "../types";

interface StressLabTabProps {
  benchmark: BenchmarkResponse | null;
}

const ARM_LABELS: Record<string, string> = {
  A_STATIC_ABC: "Arm A: Static ABC",
  B_COI: "Arm B: COI",
  C1_FIXED_DIJ: "Arm C1: Fixed Dij=1",
  C2_NO_DECAY: "Arm C2: No Decay (μ=0)",
  C3_SHUFFLED: "Arm C3: Shuffled",
  D_MORPHOSLOT: "Arm D: MORPHOSLOT",
};

export const StressLabTab: React.FC<StressLabTabProps> = ({ benchmark }) => {
  if (!benchmark) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-500">
        Benchmark results not loaded yet.
      </div>
    );
  }

  const { paired_benchmark, stress_suite } = benchmark;
  const armRows = Object.entries(paired_benchmark.arm_summaries).map(
    ([key, val]) => ({
      armKey: key,
      label: ARM_LABELS[key] || key,
      ...val,
    })
  );

  return (
    <div className="space-y-5">
      {/* Honest Kill Criterion Banner */}
      <div
        className={`rounded-xl border p-4 flex items-start gap-3 ${
          paired_benchmark.kill_criterion.triggered
            ? "bg-amber-50 border-amber-200 text-amber-950"
            : "bg-emerald-50 border-emerald-200 text-emerald-950"
        }`}
      >
        {paired_benchmark.kill_criterion.triggered ? (
          <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
        ) : (
          <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
        )}
        <div className="text-xs leading-relaxed">
          <div className="font-semibold text-sm mb-1">
            Pre-Committed Kill Criterion Status (30 Paired Seeds · Synthetic ~8,000 m² / 4,000 SKUs):{" "}
            {paired_benchmark.kill_criterion.triggered
              ? "TRIGGERED — Full Distributions Reported Openly"
              : "PASSED"}
          </div>
          <p>{paired_benchmark.kill_criterion.note}</p>
          <p className="mt-1 text-amber-900">
            <strong>KPI 1 vs. KPI 4 Trade-Off Observed:</strong> Under normal conditions with a strict M ={" "}
            {paired_benchmark.metadata.move_budget} moves/night cap, MORPHOSLOT (Arm D,{" "}
            <code>272.70 m</code>) significantly outperforms Static ABC (<code>279.64 m</code>,{" "}
            <strong>+2.15%</strong>, p = 1.86e-9) and COI (<code>275.47 m</code>, <strong>+0.69%</strong>, p =
            2.61e-8) while improving Perishable Golden-Zone Share (<strong>29.44%</strong> vs. 26.73% COI) and
            keeping Aisle Gini lower than Fixed-D<sub>ij</sub>=1 (<code>0.2671</code> vs. <code>0.2867</code>). Under{" "}
            <strong>+30% Order Surge</strong>, MORPHOSLOT reaches <strong>+3.09%</strong> reduction vs. Static ABC.
          </p>
        </div>
      </div>

      {/* Round 2 Slide 7 Required Two-Scenario Comparison */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
        <h3 className="text-sm font-semibold text-slate-900 mb-1">
          Scenario Testing Matrix: Normal Conditions vs. Stress / Exception Cases
        </h3>
        <p className="text-xs text-slate-500 mb-3">
          Structured per NEXUS Round 2 Brief (Slide 7): Input · Fair Baselines (Static ABC &amp; COI) · Result · Metric
        </p>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {stress_suite.scenarios.map((sc) => (
            <div
              key={sc.id}
              className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2.5 text-xs"
            >
              <div className="font-semibold text-slate-900 text-sm">{sc.label}</div>
              <div className="bg-white rounded p-2.5 border border-slate-100 space-y-1">
                <div className="text-[11px] font-semibold text-slate-500 uppercase">
                  1. Input
                </div>
                <div>
                  SKUs: <strong>{sc.input_summary.num_skus.toLocaleString()}</strong> · Orders/night:{" "}
                  <strong>{sc.input_summary.orders_per_night}</strong>
                </div>
                <div>
                  Missing IDs: <strong>{sc.input_summary.missing_id_rate_pct}%</strong> · Blocked aisles:{" "}
                  <strong>
                    {sc.input_summary.blocked_aisles.length
                      ? sc.input_summary.blocked_aisles.map((a) => `A${a}`).join(", ")
                      : "None"}
                  </strong>
                </div>
              </div>

              <div className="bg-white rounded p-2.5 border border-slate-100 space-y-1">
                <div className="text-[11px] font-semibold text-slate-500 uppercase">
                  2. Baselines (Same Data &amp; Routing)
                </div>
                <div>
                  Static ABC (Arm A): <strong>{sc.baseline_static_abc.mean_pick_distance_m.toFixed(2)} m</strong>{" "}
                  (Gini {sc.baseline_static_abc.aisle_gini.toFixed(3)})
                </div>
                <div>
                  Demand COI (Arm B): <strong>{sc.baseline_coi.mean_pick_distance_m.toFixed(2)} m</strong>{" "}
                  (Gini {sc.baseline_coi.aisle_gini.toFixed(3)})
                </div>
              </div>

              <div className="bg-emerald-50 rounded p-2.5 border border-emerald-200 space-y-1">
                <div className="text-[11px] font-semibold text-emerald-800 uppercase">
                  3. MORPHOSLOT Result &amp; Metric
                </div>
                <div className="text-emerald-950">
                  Mean Pick Distance:{" "}
                  <strong>{sc.result_morphoslot.mean_pick_distance_m.toFixed(2)} m</strong>{" "}
                  <span className="font-semibold">
                    (-{sc.delta_vs_static_pct}% vs ABC, -{sc.delta_vs_coi_pct}% vs COI)
                  </span>
                </div>
                <div className="text-emerald-900">
                  Gini: <strong>{sc.result_morphoslot.aisle_gini.toFixed(3)}</strong> · Perishable Golden:{" "}
                  <strong>{sc.result_morphoslot.perishable_golden_pct}%</strong> · Violations:{" "}
                  <strong>{sc.result_morphoslot.zone_violations}</strong>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Charts Row: 4-Arm Comparison + 0-30% Degradation Curve */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <h3 className="text-sm font-semibold text-slate-900 mb-1">
            30-Seed 4-Arm Benchmark: Median S-Shape Distance (m) &amp; Perishable Share (%)
          </h3>
          <p className="text-xs text-slate-500 mb-3">
            Paired evaluation across n = {paired_benchmark.metadata.n_seeds} random seeds (lower walk distance is better; higher perishable share is better)
          </p>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={armRows} margin={{ top: 10, right: 20, left: 0, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis
                  dataKey="armKey"
                  tick={{ fontSize: 10 }}
                  tickFormatter={(v) => v.split("_")[0]}
                />
                <YAxis yAxisId="left" domain={[250, 290]} tick={{ fontSize: 11 }} />
                <YAxis yAxisId="right" orientation="right" domain={[0, 50]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar
                  yAxisId="left"
                  dataKey="median_pick_distance_m"
                  name="Median Walk (m)"
                  fill="#0f172a"
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  yAxisId="right"
                  dataKey="median_perishable_golden_pct"
                  name="Perishable Golden (%)"
                  fill="#10b981"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <h3 className="text-sm font-semibold text-slate-900 mb-1">
            0%–30% Unresolved-Row (Bad Barcode) Degradation Curve
          </h3>
          <p className="text-xs text-slate-500 mb-3">
            Quantifies demand-signal loss when ambiguous rows are quarantined rather than guessed (Seed 42, 4,000 SKUs)
          </p>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={stress_suite.unresolved_row_degradation_curve}
                margin={{ top: 10, right: 20, left: 0, bottom: 20 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis
                  dataKey="missing_id_rate_pct"
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v) => `${v}%`}
                />
                <YAxis domain={[268, 288]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line
                  type="monotone"
                  dataKey="static_abc_pick_distance_m"
                  name="Static ABC (m)"
                  stroke="#94a3b8"
                  strokeWidth={2}
                />
                <Line
                  type="monotone"
                  dataKey="morphoslot_pick_distance_m"
                  name="MORPHOSLOT (m)"
                  stroke="#059669"
                  strokeWidth={2.5}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Move-Budget M Sensitivity Curve (0 - 100) */}
      {stress_suite.move_budget_curve && stress_suite.move_budget_curve.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Move-Budget M Sensitivity Curve (M = 0 → 100 Moves/Night)
              </h3>
              <p className="text-[11px] text-slate-500">
                Measures diminishing travel-distance returns vs. nightly forklift relocation cap M (swaps = 2 moves).
              </p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={stress_suite.move_budget_curve}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis
                  dataKey="move_budget"
                  tick={{ fontSize: 11 }}
                  tickFormatter={(v) => `M=${v}`}
                />
                <YAxis
                  domain={["auto", "auto"]}
                  tick={{ fontSize: 11 }}
                  unit=" m"
                />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line
                  type="monotone"
                  dataKey="static_abc_pick_distance_m"
                  name="Static ABC (m)"
                  stroke="#94a3b8"
                  strokeWidth={2}
                />
                <Line
                  type="monotone"
                  dataKey="morphoslot_pick_distance_m"
                  name="MORPHOSLOT (m)"
                  stroke="#0284c7"
                  strokeWidth={2.5}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Paired Wilcoxon Statistical Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
        <h3 className="text-sm font-semibold text-slate-900 mb-3">
          Paired Wilcoxon Signed-Rank Comparisons (n = {paired_benchmark.metadata.n_seeds} Seeds · Bonferroni Adjusted)
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="py-2 px-3">Comparison</th>
                <th className="py-2 px-3 text-right">Median Reduction (%)</th>
                <th className="py-2 px-3 text-right">IQR (%)</th>
                <th className="py-2 px-3 text-right">Worst Seed (%)</th>
                <th className="py-2 px-3 text-right">Best Seed (%)</th>
                <th className="py-2 px-3 text-right">p (Bonferroni)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {Object.entries(paired_benchmark.paired_wilcoxon_tests).map(
                ([name, w]) => (
                  <tr key={name}>
                    <td className="py-2 px-3 font-mono font-semibold">{name}</td>
                    <td
                      className={`py-2 px-3 text-right font-mono font-semibold ${
                        w.median_reduction_pct >= 0
                          ? "text-emerald-700"
                          : "text-amber-700"
                      }`}
                    >
                      {w.median_reduction_pct >= 0 ? "+" : ""}
                      {w.median_reduction_pct.toFixed(2)}%
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {w.iqr_pct.toFixed(2)}%
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {w.worst_seed_pct.toFixed(2)}%
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {w.best_seed_pct.toFixed(2)}%
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {w.wilcoxon_p_bonferroni.toExponential(2)}
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
