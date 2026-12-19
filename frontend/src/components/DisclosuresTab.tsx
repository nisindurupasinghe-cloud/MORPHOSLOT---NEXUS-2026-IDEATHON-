import React from "react";
import { BookOpen, Info, ShieldCheck, Users } from "lucide-react";
import { BenchmarkResponse } from "../types";

interface DisclosuresTabProps {
  benchmark: BenchmarkResponse | null;
}

const TEAM_MEMBERS = [
  {
    name: "Uvaram Mohanaram",
    role: "Modeling & Physarum Solver",
    detail:
      "Mathematical formulation, Kirchhoff reduced-Laplacian solver, and KPI modeling",
  },
  {
    name: "Nisindu Rupasinghe",
    role: "Operations Research & Safety",
    detail:
      "Deterministic slot allocator, PuLP + HiGHS MILP verification, and Zs constraint tests",
  },
  {
    name: "Asintha Kaluarachi",
    role: "Data Engine & Benchmarking",
    detail:
      "Calibrated ~8,000 m² synthetic generator, CSV ingestion/quarantine, and 30-seed benchmarks",
  },
  {
    name: "Manidu Samaranayake",
    role: "Platform & Digital Twin UI",
    detail:
      "FastAPI integration, 2D/2.5D warehouse floor simulator, S-shape order replay, Docker packaging, and demo",
  },
];

export const DisclosuresTab: React.FC<DisclosuresTabProps> = ({
  benchmark,
}) => {
  const armC1 = benchmark?.paired_benchmark.arm_summaries.C1_FIXED_DIJ;
  const armD = benchmark?.paired_benchmark.arm_summaries.D_MORPHOSLOT;

  return (
    <div className="space-y-6 tabular-nums">
      {/* Simulation Ground Rules Banner */}
      <div className="rounded-lg border border-zinc-200 border-l-4 border-l-teal-700 bg-white p-4 flex items-start gap-3 text-xs text-zinc-700 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <Info className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
        <div className="space-y-1 leading-relaxed">
          <div className="font-semibold text-sm text-zinc-900">
            Data Provenance &amp; NEXUS 2026 Ground-Rule Compliance
          </div>
          <p>
            All benchmark runs, floor simulator timelines, and default presets use a{" "}
            <strong>calibrated synthetic ~8,000 m² / ~4,000-SKU generator</strong>{" "}
            (<code className="font-mono">generate.py</code>) paired with deterministic CSV ingestion.{" "}
            <strong>No real warehouse data was fabricated or claimed</strong>, and simulated pick-distance
            reductions must not be interpreted as empirical facility savings without on-site pilot telemetry.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Honest Limitations */}
        <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-5 space-y-3 text-xs">
          <h3 className="text-sm font-semibold text-zinc-900">
            Honest Operational Limitations &amp; Rollout Requirements
          </h3>
          <ul className="space-y-2.5 text-zinc-600 leading-relaxed">
            <li className="p-2.5 rounded-md bg-zinc-50 border border-zinc-200">
              <strong className="text-zinc-900">KPI 1 (Walk Distance) vs. KPI 4 (Aisle Traffic Gini) Trade-off:</strong>{" "}
              Spreading picks across parallel aisles to reduce aisle congestion (lower Gini) can lengthen
              individual S-shape routes versus fixed-conductivity slotting
              {armC1 && armD ? (
                <>
                  {" "}
                  (observed in our {benchmark?.paired_benchmark.metadata.n_seeds}-seed ablation where C1 reached{" "}
                  <code className="font-mono text-zinc-800">
                    {armC1.median_pick_distance_m.toFixed(2)} m
                  </code>{" "}
                  at Gini{" "}
                  <code className="font-mono text-zinc-800">
                    {armC1.median_aisle_gini.toFixed(4)}
                  </code>{" "}
                  vs. Arm D{" "}
                  <code className="font-mono text-zinc-800">
                    {armD.median_pick_distance_m.toFixed(2)} m
                  </code>{" "}
                  at Gini{" "}
                  <code className="font-mono text-zinc-800">
                    {armD.median_aisle_gini.toFixed(4)}
                  </code>
                  ), while{" "}
                  <strong className="text-zinc-900">KPI 3: Perishable Golden-Zone Share</strong> rises to{" "}
                  <code className="font-mono text-zinc-800">
                    {armD.median_perishable_golden_pct.toFixed(2)}%
                  </code>{" "}
                  with zero zone violations.
                </>
              ) : (
                "."
              )}
            </li>
            <li className="p-2.5 rounded-md bg-zinc-50 border border-zinc-200">
              <strong className="text-zinc-900">KPI 2: Relocation Budget &amp; Thrashing / Statistical Notes:</strong>{" "}
              Bonferroni correction is applied across the <code className="font-mono">k = 2</code> primary
              kill-criterion tests (Arm D vs. Arm B COI and Arm D vs. Arm C1), while remaining arms are exploratory
              ablations. Under budget <code className="font-mono">M = 25</code>, COI executes up to{" "}
              <code className="font-mono">24 moves/night</code> (12 pairwise swaps) vs. MORPHOSLOT&apos;s{" "}
              <code className="font-mono">25 moves/night</code> (12 swaps + 1 single move) due to integer swap parity.
              Reverse-move thrashing at <code className="font-mono">M = 10</code> reaches{" "}
              <code className="font-mono">10.0%</code> (above the &lt;5% target), reported openly as a low-budget
              sensitivity limit.
            </li>
            <li className="p-2.5 rounded-md bg-zinc-50 border border-zinc-200">
              <strong className="text-zinc-900">Storage Slotting Scope Only:</strong>{" "}
              Fixed 2-block S-shape picker routing is held constant across all arms. Batch-level FEFO expiry
              picking, RF scanner workflows, and robotics remain governed by existing WMS/supervisor rules.
            </li>
            <li className="p-2.5 rounded-md bg-zinc-50 border border-zinc-200">
              <strong className="text-zinc-900">Ambiguous-Row Loss:</strong>{" "}
              Quarantining unresolved scan rows protects layout integrity (0 invalid swaps) at the cost of a
              mild demand-signal drop quantified in our 0%–30% degradation curve.
            </li>
            <li className="p-2.5 rounded-md bg-zinc-50 border border-zinc-200">
              <strong className="text-zinc-900">Real Warehouse Rollout Needs:</strong>{" "}
              One-time calibration of actual bay coordinates, thermal/weight rules{" "}
              <code className="font-mono">Z_s</code>, daily CSV export/import hooks in the legacy WMS, and
              supervisor move-cost tuning (<code className="font-mono">λ</code>,{" "}
              <code className="font-mono">M</code>). Real facilities can ingest daily CSVs to track demand shifts while executing physical relocations on a{" "}
              <strong>weekly or replenishment-triggered cadence</strong> (avoiding daily disruption to worker muscle memory).
            </li>
          </ul>
        </section>

        {/* Privacy & Team Roles */}
        <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-5 space-y-4 text-xs">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-teal-700" />
              <h3 className="text-sm font-semibold text-zinc-900">
                Data Privacy &amp; Responsible Technology Note
              </h3>
            </div>
            <p className="text-zinc-600 leading-relaxed">
              MORPHOSLOT models <strong>aggregate slot- and family-level flow</strong> (
              <code className="font-mono">W_c(t)</code>,{" "}
              <code className="font-mono">w_l(t)</code>) strictly from order-line SKU/slot IDs.{" "}
              <strong>
                No worker IDs, badge numbers, biometric signals, or individual picker speeds
              </strong>{" "}
              are ingested, scored, or stored. The Floor Simulator&apos;s S-shape order replay models a fixed
              policy-level traversal speed on aggregate slot assignments, and nightly relocation lists emit as
              human-auditable checklists with full supervisor override control.
            </p>
          </div>

          <div className="pt-3 border-t border-zinc-100 space-y-2.5">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-zinc-700" />
              <span className="font-semibold text-zinc-900 text-sm">
                Team Fade — Member Contributions
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {TEAM_MEMBERS.map((m) => (
                <div
                  key={m.name}
                  className="rounded-md border border-zinc-200 bg-zinc-50/70 p-2.5 space-y-1"
                >
                  <div className="font-semibold text-zinc-900">{m.name}</div>
                  <div className="inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded bg-zinc-100 text-teal-800 border border-zinc-200">
                    {m.role}
                  </div>
                  <p className="text-[11px] text-zinc-600 leading-snug">
                    {m.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Tools, Libraries & Literature */}
      <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-5 space-y-3 text-xs">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-zinc-700" />
          <h3 className="text-sm font-semibold text-zinc-900">
            Declared Open-Source Libraries, Tools &amp; References
          </h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-zinc-600 leading-relaxed">
          <div>
            <div className="font-semibold text-zinc-800 mb-1.5">
              Software &amp; AI Tooling Disclosure
            </div>
            <ul className="list-disc pl-4 space-y-1.5">
              <li>
                <strong>Backend Engine:</strong> Python 3.12 in Docker (
                <code className="font-mono">python:3.12-slim</code>; compatible with Python 3.11+), FastAPI,
                Uvicorn, NetworkX, SciPy (sparse Kirchhoff solver + Wilcoxon tests), PuLP + HiGHS (MILP
                verification), pandas, NumPy, pytest.
              </li>
              <li>
                <strong>Frontend UI &amp; External Resources:</strong> React 19, TypeScript, Vite, Tailwind CSS,
                Recharts, Lucide Icons, custom 2D &amp; 2.5D Isometric HTML5 Canvas floor simulator (plus interactive SVG Live Sidecar map), and Google Fonts (
                <code className="font-mono">Inter</code> &amp; <code className="font-mono">JetBrains Mono</code>{" "}
                from <code className="font-mono">fonts.googleapis.com</code>).
              </li>
              <li>
                <strong>Bounded Operator-Edge AI (Round 3 Finale):</strong> An optional Gemini API integration (
                <code className="font-mono">google-genai</code>, env-configured model default{" "}
                <code className="font-mono">gemini-3.5-flash-lite</code>) operates strictly at the human-input
                boundary to propose Pydantic-validated shift parameter diffs (
                <em>Propose → Validate → Supervisor Confirm</em>) and KPI-grounded shift handoff briefs. Every
                call enforces a 5-second timeout and falls back cleanly to a local deterministic parser/template
                when <code className="font-mono">GEMINI_API_KEY</code> is unset or offline. Only anonymized{" "}
                <code className="font-mono">F01–F25</code> family codes, aisle indices, and aggregate KPIs are
                ever sent externally—zero worker IDs or PII.
              </li>
              <li>
                <strong>Zero-LLM Surge &amp; Barcode Hygiene Layers:</strong> Early-surge alerts run pure
                NumPy/pandas rolling z-score + EWMA statistics on nightly family demand{" "}
                <code className="font-mono">W_c(t)</code>. Quarantine Cross-Reference Assist runs strictly
                deterministic foreign-key joins against <code className="font-mono">slot_master.csv</code> (plus
                edit-distance candidate fallback)—explicitly refusing generative LLMs on inventory IDs to ensure
                zero hallucination risk. Core solver modules (<code className="font-mono">physarum.py</code>,{" "}
                <code className="font-mono">allocator.py</code>, <code className="font-mono">ingest.py</code>,{" "}
                <code className="font-mono">generate.py</code>) and 30-seed Round 2 benchmarks remain untouched.
              </li>
              <li>
                <strong>AI Support Disclosure:</strong> AI coding assistance was used for scaffolding and
                UI/test implementation; all mathematical equations, constraints, and empirical outputs were
                verified by the team via <code className="font-mono">pytest</code> and deterministic checks.
              </li>
            </ul>
          </div>
          <div>
            <div className="font-semibold text-slate-800 mb-1.5">
              Key Academic References
            </div>
            <ul className="list-disc pl-4 space-y-1.5">
              <li>
                Tero, A., Kobayashi, R., &amp; Nakagaki, T. (2007).{" "}
                <em>
                  A mathematical model for adaptive transport network in path finding by true slime mold
                </em>
                . Journal of Theoretical Biology, 244(4), 553–564.
              </li>
              <li>
                Tero, A., Takagi, S., Saigusa, T., Ito, K., Bebber, D. P., Fricker, M. D., Yumiki, K.,
                Kobayashi, R., &amp; Nakagaki, T. (2010).{" "}
                <em>Rules for biologically inspired adaptive network design</em>. Science, 327(5964), 439–442.
              </li>
              <li>
                Nakagaki, T., Yamada, H., &amp; Tóth, Á. (2000).{" "}
                <em>Maze-solving by an amoeboid organism</em>. Nature, 407.
              </li>
              <li>
                Heskett, J. L. (1963).{" "}
                <em>Cube-per-order index: A key to warehouse stock location</em>.
              </li>
              <li>
                De Koster, R., Le-Duc, T., &amp; Roodbergen, K. J. (2007).{" "}
                <em>Design and control of warehouse order picking</em>. EJOR.
              </li>
              <li>
                Bartholdi, J. J., &amp; Hackman, S. T. (2019).{" "}
                <em>Warehouse &amp; Distribution Science</em>.
              </li>
              <li>
                Petersen, C. G., Siu, C., &amp; Heiser, D. R. (2005).{" "}
                <em>
                  Improving order picking performance utilizing slotting and golden zone storage
                </em>
                . International Journal of Operations &amp; Production Management, 25(10), 997–1011.
              </li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
};
