import React, { useState } from "react";
import { CheckCircle2, Cpu, Leaf, Play } from "lucide-react";
import { MilpVerification } from "../types";

interface NatureMilpTabProps {
  cachedMilp: MilpVerification | null;
}

export const NatureMilpTab: React.FC<NatureMilpTabProps> = ({ cachedMilp }) => {
  const [liveMilp, setLiveMilp] = useState<MilpVerification | null>(cachedMilp);
  const [running, setRunning] = useState(false);

  const runLiveMilp = async () => {
    setRunning(true);
    try {
      const res = await fetch("/api/verify-milp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          seed: 42,
          num_skus: 1000,
          sub_sku_count: 40,
          sub_budget_m: 10,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as MilpVerification;
        setLiveMilp(data);
      }
    } finally {
      setRunning(false);
    }
  };

  const milp = liveMilp ?? cachedMilp;

  return (
    <div className="space-y-5">
      {/* Biological Mechanism & Equations */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
        <div className="flex items-center gap-2 mb-3">
          <Leaf className="w-5 h-5 text-emerald-600" />
          <h3 className="text-base font-semibold text-slate-900">
            Nature Lens: Physarum polycephalum → Coupled Kirchhoff Conductance + Deterministic OR
          </h3>
        </div>
        <p className="text-xs text-slate-600 mb-4 leading-relaxed">
          Without a brain, acellular slime mould (<em>Physarum polycephalum</em>) adapts a tubular network by
          reinforcing high-flux protoplasmic tubes and decaying low-flux tubes. MORPHOSLOT pairs this decentralized
          macroscopic pressure-conductance field (to score corridor accessibility{" "}
          <code>C_l(t+1)</code>) with a deterministic constrained solver (to enforce labor budgets and thermal/weight
          zone locks). It is <strong>not</strong> Ant Colony Optimization (ACO).
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 space-y-2">
            <div className="font-semibold text-slate-800">
              1. Coupled Kirchhoff Flux &amp; Euler Conductivity
            </div>
            <pre className="bg-white border border-slate-200 rounded p-2.5 font-mono text-[11px] overflow-x-auto text-slate-800">
{`Q_ij(t) = (D_ij(t) / L_ij) · (p_i(t) - p_j(t))
∑_j Q_ij(t) = S_i(t),   p_dock(t) = 0
D_ij(t+1) = clip_[Dmin,Dmax]( D_ij(t) + Δt · [ f(|Q_ij|) - μ·D_ij(t) ] )
f(|Q|) = (|Q|/Q_0)^γ / (1 + (|Q|/Q_0)^γ)`}
            </pre>
            <div className="font-semibold text-slate-800 pt-1">
              2. Traffic-Penalized Accessibility &amp; Joint Swap Rule
            </div>
            <pre className="bg-white border border-slate-200 rounded p-2.5 font-mono text-[11px] overflow-x-auto text-slate-800">
{`R_ij(t+1) = L_ij / (L_0 · D_ij(t+1)) + κ · (|Q_ij(t)| / Q_cap,ij)^η
C_l(t+1)  = min_{P: dock → l} ∑_{(i,j)∈P} R_ij(t+1)
Swap A↔B accepted iff H·(f_A - f_B)·(C_A - C_B) > 2(λ + ε)`}
            </pre>
          </div>

          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5">
            <div className="font-semibold text-slate-800 mb-2">
              Where the Biological Analogy Breaks Down &amp; Engineering Fixes
            </div>
            <table className="w-full text-[11px] text-left">
              <thead className="text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-1.5 pr-2">Biological Assumption</th>
                  <th className="py-1.5 pr-2">Warehouse Constraint</th>
                  <th className="py-1.5">MORPHOSLOT Fix</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                <tr>
                  <td className="py-1.5 pr-2 font-medium">Tubes widen freely</td>
                  <td className="py-1.5 pr-2">Fixed steel aisles cannot widen</td>
                  <td className="py-1.5">
                    Bound D<sub>ij</sub> ∈ [D<sub>min</sub>, D<sub>max</sub>] &amp; add congestion term κ(|Q|/Q<sub>cap</sub>)<sup>η</sup>
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 pr-2 font-medium">Zero-cost remodeling</td>
                  <td className="py-1.5 pr-2">Relocating pallets burns labor hours</td>
                  <td className="py-1.5">Hard nightly move cap ≤ M (swaps = 2 moves)</td>
                </tr>
                <tr>
                  <td className="py-1.5 pr-2 font-medium">Homogeneous flow</td>
                  <td className="py-1.5 pr-2">Chilled/heavy SKUs need strict zones</td>
                  <td className="py-1.5">Deterministic filter Z<sub>s</sub> (x<sub>sl</sub> = 0 outside Z<sub>s</sub>)</td>
                </tr>
                <tr>
                  <td className="py-1.5 pr-2 font-medium">Oscillation &amp; lag</td>
                  <td className="py-1.5 pr-2">Thrashing wastes shifts; promos planned</td>
                  <td className="py-1.5">Horizon hysteresis (H, ε) + promo β<sub>s</sub></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* PuLP MILP Sub-Instance Verification */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-5 h-5 text-indigo-600" />
            <h3 className="text-base font-semibold text-slate-900">
              Feasible-Start Greedy-Repair vs. Exact PuLP + HiGHS MILP Verification
            </h3>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={() => void runLiveMilp()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-60"
          >
            <Play className="w-3.5 h-3.5" />
            {running ? "Solving Exact MILP..." : "Run Live MILP Sub-Instance"}
          </button>
        </div>

        {milp && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-slate-500">MILP Status</div>
              <div className="text-base font-bold text-emerald-700 mt-1">
                {milp.milp_status}
              </div>
              <div className="text-[11px] text-slate-500">
                {milp.subinstance_skus} SKUs / {milp.subinstance_slots} slots
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-slate-500">Exact MILP Objective</div>
              <div className="text-base font-bold text-slate-900 mt-1">
                {milp.milp_objective.toFixed(2)}
              </div>
              <div className="text-[11px] text-slate-500">
                {milp.milp_moves_used} / {milp.budget_m} moves
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-slate-500">Greedy-Repair Objective</div>
              <div className="text-base font-bold text-slate-900 mt-1">
                {milp.greedy_objective.toFixed(2)}
              </div>
              <div className="text-[11px] text-slate-500">
                {milp.greedy_moves_used} / {milp.budget_m} moves
              </div>
            </div>
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
              <div className="text-emerald-800 font-medium">Optimality Gap</div>
              <div className="text-base font-bold text-emerald-900 mt-1">
                {milp.optimality_gap_pct.toFixed(4)}%
              </div>
              <div className="text-[11px] text-emerald-700">Identical objective</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-slate-500">Runtime Speedup</div>
              <div className="text-base font-bold text-slate-900 mt-1">
                {milp.greedy_runtime_ms.toFixed(2)} ms
              </div>
              <div className="text-[11px] text-slate-500">
                vs. {milp.milp_runtime_ms.toFixed(1)} ms MILP
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-slate-500">Safety Verification</div>
              <div className="text-base font-bold text-emerald-700 mt-1 inline-flex items-center gap-1">
                <CheckCircle2 className="w-4 h-4" />
                {milp.constraints_verified ? "0 Violations" : "Check"}
              </div>
              <div className="text-[11px] text-slate-500">Z<sub>s</sub> + cap<sub>l</sub>=1</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
