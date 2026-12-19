import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Leaf,
  Play,
  RefreshCw,
} from "lucide-react";
import { MilpVerification, ToastMessage } from "../types";

interface NatureMilpTabProps {
  cachedMilp: MilpVerification | null;
  loading?: boolean;
  cachedGeneratedAt?: string | null;
  onNotify: (tone: ToastMessage["tone"], text: string) => void;
}

function formatCachedDateLabel(isoUtc: string | null): string | null {
  if (!isoUtc) return null;
  const parsed = new Date(isoUtc);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export const NatureMilpTab: React.FC<NatureMilpTabProps> = ({
  cachedMilp,
  loading = false,
  cachedGeneratedAt = null,
  onNotify,
}) => {
  const cachedDateLabel = formatCachedDateLabel(cachedGeneratedAt);
  const [liveMilp, setLiveMilp] = useState<MilpVerification | null>(null);
  const [running, setRunning] = useState(false);
  const [milpError, setMilpError] = useState<string | null>(null);

  const [seed, setSeed] = useState<number>(42);
  const [subSkuCount, setSubSkuCount] = useState<number>(40);
  const [subBudgetM, setSubBudgetM] = useState<number>(10);

  const runLiveMilp = async () => {
    setRunning(true);
    setMilpError(null);
    try {
      const res = await fetch("/api/verify-milp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          seed,
          num_skus: 1000,
          sub_sku_count: subSkuCount,
          sub_budget_m: subBudgetM,
        }),
      });
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || `MILP verification failed (${res.status})`);
      }
      const data = (await res.json()) as MilpVerification;
      setLiveMilp(data);
      onNotify(
        "success",
        `Exact MILP verified: ${data.optimality_gap_pct.toFixed(3)}% gap in ${data.milp_runtime_ms.toFixed(1)} ms`
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "MILP verification failed";
      setMilpError(message);
      onNotify("error", message);
    } finally {
      setRunning(false);
    }
  };

  const milp = liveMilp ?? cachedMilp;
  const speedup = milp
    ? milp.milp_runtime_ms / Math.max(milp.greedy_runtime_ms, 0.01)
    : 0;
  const objDelta = milp ? milp.greedy_objective - milp.milp_objective : 0;

  return (
    <div className="space-y-6 tabular-nums">
      {/* 4-Stage Architecture Pipeline Strip */}
      <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 mb-3">
          Sidecar Execution Architecture (Nightly CSV Batch)
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {[
            {
              step: "01",
              title: "Deterministic Ingest",
              sub: "order_lines + masters → exact SKU/slot join; unresolved rows quarantined",
            },
            {
              step: "02",
              title: "Kirchhoff Flow Field",
              sub: "Reduced-Laplacian sparse solve with ground pressure p_dock = 0",
            },
            {
              step: "03",
              title: "Conductance & Congestion",
              sub: "Euler D_ij(t+1) adaptation + nonlinear aisle load penalty κ(|Q|/Q_cap)^η",
            },
            {
              step: "04",
              title: "Constrained Allocator",
              sub: "Feasible-start swaps & moves ≤ M with hard Z_s thermal/weight locks",
            },
          ].map((stage, idx) => (
            <div
              key={stage.step}
              className="relative rounded-md border border-zinc-200 bg-zinc-50/70 p-3"
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#111318] text-white">
                  STAGE {stage.step}
                </span>
                {idx < 3 && (
                  <ArrowRight className="w-3.5 h-3.5 text-zinc-400 hidden lg:block" />
                )}
              </div>
              <div className="font-semibold text-zinc-900">{stage.title}</div>
              <p className="text-[11px] text-zinc-600 mt-0.5 leading-relaxed">
                {stage.sub}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-4 pt-3.5 border-t border-zinc-200">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 mb-2.5">
            Bounded Round 3 Auxiliary Layers (Core Solver Untouched)
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            {[
              {
                badge: "EDGE · AI",
                title: "Operator Edge · Supervisor Copilot",
                sub: "Natural-language shift orders → Pydantic-validated diffs (Propose → Confirm → Run), Gemini API + 5s timeout + offline fallback.",
              },
              {
                badge: "ZERO LLM",
                title: "Signal Layer · Early-Surge Detector",
                sub: "Pure NumPy/pandas rolling z-score + EWMA over W_c(t) → 1-click Pre-Warm β_s (Zero LLM).",
              },
              {
                badge: "ZERO LLM",
                title: "Data Hygiene · Quarantine Cross-Reference",
                sub: "Deterministic slot_master.csv foreign-key joins + edit-distance candidates; ambiguous rows held (Zero LLM on IDs).",
              },
            ].map((layer) => (
              <div
                key={layer.title}
                className="rounded-md border border-zinc-200 bg-teal-50/40 p-3"
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-teal-700 text-white">
                    {layer.badge}
                  </span>
                </div>
                <div className="font-semibold text-zinc-900">{layer.title}</div>
                <p className="text-[11px] text-zinc-600 mt-0.5 leading-relaxed">
                  {layer.sub}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Biological Mechanism & Equations */}
      <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-5">
        <div className="flex items-center gap-2 mb-2">
          <Leaf className="w-5 h-5 text-teal-700" />
          <h3 className="text-base font-semibold text-zinc-900">
            Nature Lens: <em>Physarum polycephalum</em> → Coupled Kirchhoff Conductance + Deterministic OR
          </h3>
        </div>
        <p className="text-xs text-zinc-600 mb-4 leading-relaxed max-w-4xl">
          Without a brain, acellular slime mould (<em>Physarum polycephalum</em>) adapts a tubular network by
          reinforcing high-flux protoplasmic tubes and decaying low-flux tubes. MORPHOSLOT pairs this decentralized
          macroscopic pressure-conductance field (to score corridor accessibility{" "}
          <code className="font-mono text-zinc-800">
            C<sub>l</sub>(t+1)
          </code>
          ) with a deterministic constrained solver (to enforce labor budgets and thermal/weight zone locks). It is{" "}
          <strong>not</strong> Ant Colony Optimization (ACO).
        </p>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          {/* Typeset Equations */}
          <div className="rounded-lg bg-[#12151B] text-zinc-100 p-4 space-y-3 border border-zinc-800">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-teal-400 mb-1.5">
                1. Coupled Kirchhoff Flux &amp; Euler Conductivity
              </div>
              <div className="rounded-md bg-[#181C24] border border-zinc-800 p-3 font-mono text-[11.5px] space-y-1.5 leading-relaxed">
                <div>
                  Q<sub>ij</sub>(t) = (D<sub>ij</sub>(t) / L<sub>ij</sub>) · (p<sub>i</sub>(t) − p<sub>j</sub>(t))
                </div>
                <div className="text-zinc-300">
                  ∑<sub>j</sub> Q<sub>ij</sub>(t) = S<sub>i</sub>(t), &nbsp;&nbsp; p<sub>dock</sub>(t) = 0
                </div>
                <div className="text-teal-300">
                  D<sub>ij</sub>(t+1) = clip<sub>[Dmin, Dmax]</sub>( D<sub>ij</sub>(t) + Δt · [ f(|Q<sub>ij</sub>|) − μ·D<sub>ij</sub>(t) ] )
                </div>
                <div className="text-zinc-400">
                  f(|Q|) = (|Q|/Q<sub>0</sub>)<sup>γ</sup> / (1 + (|Q|/Q<sub>0</sub>)<sup>γ</sup>)
                </div>
              </div>
            </div>

            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-teal-400 mb-1.5">
                2. Congestion-Penalized Cost &amp; Joint Swap Rule
              </div>
              <div className="rounded-md bg-[#181C24] border border-zinc-800 p-3 font-mono text-[11.5px] space-y-1.5 leading-relaxed">
                <div>
                  R<sub>ij</sub>(t+1) = L<sub>ij</sub> / (L<sub>0</sub> · D<sub>ij</sub>(t+1)) + κ · (|Q<sub>ij</sub>(t)| / Q<sub>cap,ij</sub>)<sup>η</sup>
                </div>
                <div className="text-teal-300">
                  C<sub>l</sub>(t+1) = min<sub>P: dock → l</sub> ∑<sub>(i,j)∈P</sub> R<sub>ij</sub>(t+1)
                </div>
                <div className="text-amber-300">
                  Swap A↔B accepted iff H · (f<sub>A</sub><sup>eff</sup> − f<sub>B</sub><sup>eff</sup>) · (C<sub>A</sub> − C<sub>B</sub>) &gt; 2(λ + ε)
                </div>
              </div>
            </div>

            {/* Concise Symbol Legend */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[10px] text-zinc-400 font-mono">
              <span>D<sub>ij</sub>: conductivity</span>
              <span>μ: forgetting rate</span>
              <span>κ: traffic penalty</span>
              <span>H: horizon nights</span>
              <span>Q<sub>0</sub>: Night-1 flux</span>
              <span>γ: sensitivity</span>
              <span>λ+ε: hysteresis</span>
              <span>Z<sub>s</sub>: zone locks</span>
            </div>
          </div>

          {/* Analogy Breakdown Table */}
          <div className="rounded-lg bg-zinc-50 border border-zinc-200 p-4">
            <div className="font-semibold text-zinc-900 mb-2.5 text-[13px]">
              Where the Biological Analogy Breaks Down &amp; Engineering Fixes
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[11.5px] text-left">
                <thead className="text-zinc-500 border-b border-zinc-200 uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="py-2 pr-3">Biological Assumption</th>
                    <th className="py-2 pr-3">Warehouse Constraint</th>
                    <th className="py-2">MORPHOSLOT Fix</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 text-zinc-700">
                  <tr>
                    <td className="py-2.5 pr-3 font-semibold text-zinc-900">
                      Tubes widen freely
                    </td>
                    <td className="py-2.5 pr-3">
                      Fixed steel aisles cannot widen
                    </td>
                    <td className="py-2.5">
                      Bound D<sub>ij</sub> ∈ [D<sub>min</sub>, D<sub>max</sub>] &amp; add congestion term κ(|Q|/Q<sub>cap</sub>)<sup>η</sup>
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-3 font-semibold text-zinc-900">
                      Zero-cost remodeling
                    </td>
                    <td className="py-2.5 pr-3">
                      Relocating pallets burns labor hours
                    </td>
                    <td className="py-2.5">
                      Hard nightly move cap ≤ M (swaps = 2 moves)
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-3 font-semibold text-zinc-900">
                      Homogeneous flow
                    </td>
                    <td className="py-2.5 pr-3">
                      Chilled/heavy SKUs need strict zones
                    </td>
                    <td className="py-2.5">
                      Deterministic filter Z<sub>s</sub> (x<sub>sl</sub> = 0 outside Z<sub>s</sub>)
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-3 font-semibold text-zinc-900">
                      Oscillation &amp; lag
                    </td>
                    <td className="py-2.5 pr-3">
                      Thrashing wastes shifts; promos planned
                    </td>
                    <td className="py-2.5">
                      Horizon hysteresis (H, ε) + promo β<sub>s</sub>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive PuLP + HiGHS MILP Verification Workbench */}
      <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-zinc-100 border border-zinc-200 flex items-center justify-center text-zinc-700">
              <Cpu className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-900">
                Feasible-Start Greedy-Repair vs. Exact PuLP + HiGHS MILP Verification
              </h3>
              <p className="text-xs text-zinc-500">
                Verifies greedy optimality gap and Z<sub>s</sub> constraint integrity on an exact MILP sub-instance
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 rounded-md px-2 py-1">
              <span className="text-zinc-500 font-medium">Seed</span>
              <input
                type="number"
                min={1}
                max={999}
                value={seed}
                onChange={(e) => setSeed(Math.max(1, Number(e.target.value) || 1))}
                className="w-12 bg-white border border-zinc-200 rounded px-1 py-0.5 font-mono"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 rounded-md px-2 py-1">
              <span className="text-zinc-500 font-medium">SKUs</span>
              <input
                type="number"
                min={16}
                max={60}
                step={4}
                value={subSkuCount}
                onChange={(e) =>
                  setSubSkuCount(
                    Math.max(16, Math.min(60, Number(e.target.value) || 40))
                  )
                }
                className="w-12 bg-white border border-zinc-200 rounded px-1 py-0.5 font-mono"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 rounded-md px-2 py-1">
              <span className="text-zinc-500 font-medium">Budget M</span>
              <input
                type="number"
                min={2}
                max={20}
                value={subBudgetM}
                onChange={(e) =>
                  setSubBudgetM(
                    Math.max(2, Math.min(20, Number(e.target.value) || 10))
                  )
                }
                className="w-12 bg-white border border-zinc-200 rounded px-1 py-0.5 font-mono"
              />
            </label>
            <button
              type="button"
              disabled={running}
              onClick={() => void runLiveMilp()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white disabled:opacity-60 shadow-sm"
            >
              {running ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {running ? "Solving Exact MILP…" : "Run Live Exact MILP"}
            </button>
          </div>
        </div>

        {milpError && (
          <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
            <span>{milpError}</span>
          </div>
        )}

        {!milp && loading ? (
          <div className="p-6 rounded-md bg-zinc-50 border border-zinc-200 flex items-center justify-center gap-2.5 text-xs text-zinc-600">
            <RefreshCw className="w-4 h-4 animate-spin text-teal-700" />
            <span>Loading cached MILP verification…</span>
          </div>
        ) : !milp ? (
          <div className="p-6 rounded-md bg-zinc-50 border border-zinc-200 text-center text-xs text-zinc-500">
            Click <strong>Run Live Exact MILP</strong> above to benchmark Greedy-Repair against PuLP + HiGHS.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                {liveMilp ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 font-semibold text-[11px]">
                    <span className="w-1.5 h-1.5 rounded-full bg-teal-700" />
                    Live PuLP + HiGHS run
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200 font-semibold text-[11px]">
                    {cachedDateLabel
                      ? `Cached sub-instance (${cachedDateLabel})`
                      : "Cached sub-instance"}
                  </span>
                )}
                <span className="text-[11px] text-zinc-500">
                  {liveMilp
                    ? `Freshly solved (Seed ${seed} · ${milp.subinstance_skus} SKUs · M = ${milp.budget_m})`
                    : `Pre-computed snapshot${cachedGeneratedAt ? ` (${cachedGeneratedAt})` : ""} · click "Run Live Exact MILP" to solve fresh`}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3.5 rounded-md bg-teal-50/60 border border-teal-200">
                <div className="text-teal-900 font-medium">Optimality Gap</div>
                <div className="text-xl font-bold text-teal-900 mt-1 font-mono">
                  {milp.optimality_gap_pct.toFixed(4)}%
                </div>
                <div className="text-[11px] text-teal-800 mt-1">
                  {milp.optimality_gap_pct < 0.005
                    ? `Exact match (${milp.milp_status})`
                    : `Near-optimal (+${objDelta.toFixed(2)} units · ${milp.milp_status})`}
                </div>
              </div>

              <div className="p-3.5 rounded-md bg-zinc-50 border border-zinc-200">
                <div className="text-zinc-600 font-medium">Runtime Speedup</div>
                <div className="text-xl font-bold text-zinc-900 mt-1 font-mono">
                  {speedup.toFixed(1)}× faster
                </div>
                <div className="text-[11px] text-zinc-500 mt-1">
                  {milp.greedy_runtime_ms.toFixed(2)} ms vs.{" "}
                  {milp.milp_runtime_ms.toFixed(1)} ms ({milp.subinstance_skus} SKUs)
                </div>
              </div>

              <div className="p-3.5 rounded-md bg-zinc-50 border border-zinc-200">
                <div className="text-zinc-600 font-medium">MILP vs. Greedy Objective</div>
                <div className="text-xl font-bold text-zinc-900 mt-1 font-mono">
                  {milp.greedy_objective.toFixed(2)}
                </div>
                <div className="text-[11px] text-zinc-500 mt-1">
                  Exact MILP: {milp.milp_objective.toFixed(2)} ({milp.greedy_moves_used}/
                  {milp.budget_m} moves)
                </div>
              </div>

              <div className="p-3.5 rounded-md bg-zinc-50 border border-zinc-200">
                <div className="text-zinc-600 font-medium">Safety Verification</div>
                <div
                  className={`text-xl font-bold mt-1 inline-flex items-center gap-1.5 ${
                    milp.constraints_verified
                      ? "text-teal-800"
                      : "text-red-700"
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {milp.constraints_verified ? "0 Violations" : "Violation"}
                </div>
                <div className="text-[11px] text-zinc-500 mt-1">
                  Hard Z<sub>s</sub> locks + cap<sub>l</sub> = 1 ({milp.subinstance_slots} slots)
                </div>
              </div>
            </div>

            {/* Visual Runtime Comparison Bar */}
            <div className="rounded-md bg-zinc-50 border border-zinc-200 p-3 text-[11px] space-y-2">
              <div className="flex items-center justify-between text-zinc-600 font-medium">
                <span>Execution Time Comparison (Sub-instance)</span>
                <span className="font-mono text-zinc-900 font-semibold">
                  Greedy-Repair scales linearly to 4,000 SKUs
                </span>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-3">
                  <span className="w-28 text-zinc-600 shrink-0">
                    Greedy-Repair
                  </span>
                  <div className="flex-1 h-2 bg-zinc-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-teal-700 rounded-full"
                      style={{
                        width: `${Math.max(
                          2,
                          (milp.greedy_runtime_ms /
                            Math.max(milp.milp_runtime_ms, 0.01)) *
                            100
                        )}%`,
                      }}
                    />
                  </div>
                  <span className="w-20 text-right font-mono font-semibold text-zinc-800">
                    {milp.greedy_runtime_ms.toFixed(2)} ms
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="w-28 text-zinc-600 shrink-0">
                    PuLP + HiGHS
                  </span>
                  <div className="flex-1 h-2 bg-zinc-200 rounded-full overflow-hidden">
                    <div className="h-full bg-zinc-700 rounded-full w-full" />
                  </div>
                  <span className="w-20 text-right font-mono font-semibold text-zinc-800">
                    {milp.milp_runtime_ms.toFixed(1)} ms
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
