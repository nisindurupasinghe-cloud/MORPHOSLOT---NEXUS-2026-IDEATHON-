import React from "react";
import { BookOpen, Info, ShieldCheck, Users } from "lucide-react";

export const DisclosuresTab: React.FC = () => {
  return (
    <div className="space-y-5">
      {/* Simulation Ground Rules Banner */}
      <div className="rounded-xl border border-sky-200 bg-sky-50 p-4 flex items-start gap-3 text-xs text-sky-950">
        <Info className="w-5 h-5 text-sky-700 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-semibold text-sm">
            Data Provenance &amp; NEXUS 2026 Ground-Rule Compliance
          </div>
          <p>
            All benchmark runs and default presets use a{" "}
            <strong>calibrated synthetic ~8,000 m² / ~4,000-SKU generator</strong>{" "}
            (<code>generate.py</code>) paired with deterministic CSV ingestion.{" "}
            <strong>No real warehouse data was fabricated or claimed</strong>, and simulated pick-distance
            reductions must not be interpreted as empirical facility savings without on-site pilot telemetry.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Honest Limitations */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-2.5 text-xs">
          <h3 className="text-sm font-semibold text-slate-900">
            Honest Operational Limitations &amp; Rollout Requirements
          </h3>
          <ul className="list-disc pl-4 space-y-1.5 text-slate-600">
            <li>
              <strong>KPI 1 vs. KPI 4 Trade-off:</strong> Spreading picks across parallel aisles to
              reduce aisle congestion (lower Gini) can lengthen individual S-shape routes versus
              fixed-conductivity slotting (observed in our 30-seed ablation where C1 reached{" "}
              <code>269.86 m</code> at Gini <code>0.2867</code> vs. Arm D <code>272.70 m</code> at Gini{" "}
              <code>0.2671</code>).
            </li>
            <li>
              <strong>Storage Slotting Scope Only:</strong> Fixed 2-block S-shape picker routing is held
              constant across all arms. Batch-level FEFO expiry picking, RF scanner workflows, and
              robotics remain governed by existing WMS/supervisor rules.
            </li>
            <li>
              <strong>Ambiguous-Row Loss:</strong> Quarantining unresolved scan rows protects layout
              integrity (0 invalid swaps) at the cost of a mild demand-signal drop quantified in our
              0%–30% degradation curve.
            </li>
            <li>
              <strong>Real Warehouse Rollout Needs:</strong> One-time calibration of actual bay
              coordinates, thermal/weight rules <code>Z_s</code>, nightly CSV export/import hooks in the
              legacy WMS, and supervisor move-cost tuning (<code>λ</code>, <code>M</code>).
            </li>
          </ul>
        </div>

        {/* Privacy & Responsible Tech */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-2.5 text-xs">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Data Privacy &amp; Responsible Technology Note
            </h3>
          </div>
          <p className="text-slate-600 leading-relaxed">
            MORPHOSLOT models <strong>aggregate slot- and family-level flow</strong> (
            <code>W_c(t)</code>, <code>w_l(t)</code>) strictly from order-line SKU/slot IDs.{" "}
            <strong>No worker IDs, badge numbers, biometric signals, or individual picker speeds</strong>{" "}
            are ingested, scored, or stored. Nightly relocation lists emit as human-auditable checklists
            where shift supervisors retain full override control.
          </p>

          <div className="pt-2 border-t border-slate-100">
            <div className="flex items-center gap-2 mb-1.5">
              <Users className="w-4 h-4 text-slate-700" />
              <span className="font-semibold text-slate-900">Team Fade — Member Roles</span>
            </div>
            <ul className="space-y-1 text-slate-600">
              <li>
                <strong>Uvaram Mohanaram:</strong> Mathematical formulation, Physarum Kirchhoff solver, and KPI modeling
              </li>
              <li>
                <strong>Nisindu Rupasinghe:</strong> Deterministic slot allocator, PuLP MILP verification, and safety tests
              </li>
              <li>
                <strong>Asintha Kaluarachi:</strong> Calibrated synthetic generator, CSV ingestion/quarantine, and benchmarking
              </li>
              <li>
                <strong>Manidu Samaranayake:</strong> FastAPI integration, interactive 2D dashboard, Docker packaging, and demo
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Tools, Libraries & Literature */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-2.5 text-xs">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-slate-700" />
          <h3 className="text-sm font-semibold text-slate-900">
            Declared Open-Source Libraries, Tools &amp; References
          </h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-slate-600">
          <div>
            <div className="font-semibold text-slate-800 mb-1">Software &amp; AI Tooling Disclosure</div>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                <strong>Backend Engine:</strong> Python 3.14, FastAPI, Uvicorn, NetworkX, SciPy (sparse
                Kirchhoff solver + Wilcoxon tests), PuLP + HiGHS (MILP verification), pandas, NumPy, pytest.
              </li>
              <li>
                <strong>Frontend UI:</strong> React 19, TypeScript, Vite, Tailwind CSS, Recharts, Lucide Icons.
              </li>
              <li>
                <strong>AI Support Disclosure:</strong> AI coding assistance was used for scaffolding and
                UI/test implementation; all mathematical equations, constraints, and empirical outputs were
                verified by the team via <code>pytest</code> and deterministic checks.
              </li>
            </ul>
          </div>
          <div>
            <div className="font-semibold text-slate-800 mb-1">Key Academic References</div>
            <ul className="list-disc pl-4 space-y-1">
              <li>Tero, A., et al. (2007, 2010). <em>Rules for biologically inspired adaptive network design</em>. Science, 327(5964).</li>
              <li>Nakagaki, T., Yamada, H., &amp; Tóth, Á. (2000). <em>Maze-solving by an amoeboid organism</em>. Nature, 407.</li>
              <li>Heskett, J. L. (1963). <em>Cube-per-order index: A key to warehouse stock location</em>.</li>
              <li>De Koster, R., Le-Duc, T., &amp; Roodbergen, K. J. (2007). <em>Design and control of warehouse order picking</em>. EJOR.</li>
              <li>Bartholdi, J. J., &amp; Hackman, S. T. (2019). <em>Warehouse &amp; Distribution Science</em>.</li>
              <li>Petersen, C. G., Siu, C., &amp; Heiser, D. R. (2005). <em>Slotting and golden zone storage</em>.</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
