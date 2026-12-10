import React, { useEffect, useState } from "react";
import { Activity, BarChart3, FileText, Leaf, Layers } from "lucide-react";
import { DisclosuresTab } from "./components/DisclosuresTab";
import { NatureMilpTab } from "./components/NatureMilpTab";
import { SidecarTab } from "./components/SidecarTab";
import { StressLabTab } from "./components/StressLabTab";
import { BenchmarkResponse, LiveSimParams, LiveSimResponse } from "./types";

type TabId = "sidecar" | "stress" | "nature" | "disclosures";

const DEFAULT_PARAMS: LiveSimParams = {
  seed: 42,
  num_skus: 4000,
  num_nights: 20,
  seasonal_flip_night: 10,
  target_night: 18,
  orders_per_night: 320,
  missing_id_rate: 0.03,
  demand_multiplier: 1.0,
  move_budget: 25,
  move_cadence: "daily",
  horizon_nights: 7,
  move_cost_lambda: 4.0,
  hysteresis_epsilon: 1.5,
  mu: 0.22,
  gamma: 1.6,
  kappa: 0.35,
  blocked_aisles: [],
  promo_family_multipliers: {},
};

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabId>("sidecar");
  const [params, setParams] = useState<LiveSimParams>(DEFAULT_PARAMS);
  const [simData, setSimData] = useState<LiveSimResponse | null>(null);
  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const runLiveSimulation = async (overrideParams?: LiveSimParams) => {
    const payload = overrideParams ?? params;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/simulate-live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as LiveSimResponse;
      setSimData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Simulation failed");
    } finally {
      setLoading(false);
    }
  };

  const handleUploadCsvs = async (files: {
    sku: File;
    slot: File;
    orders: File;
  }) => {
    setLoading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("sku_master", files.sku);
      fd.append("slot_master", files.slot);
      fd.append("order_lines", files.orders);
      fd.append("target_night", String(params.target_night));
      fd.append("move_budget", String(params.move_budget));
      fd.append("horizon_nights", String(params.horizon_nights));
      fd.append("mu", String(params.mu));
      fd.append("gamma", String(params.gamma));
      fd.append("kappa", String(params.kappa));
      fd.append("blocked_aisles", params.blocked_aisles.join(","));

      const res = await fetch("/api/upload-csv", { method: "POST", body: fd });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({ detail: res.statusText }));
        throw new Error(errBody.detail || `Upload failed (${res.status})`);
      }
      const data = (await res.json()) as LiveSimResponse;
      setSimData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "CSV upload failed");
    } finally {
      setLoading(false);
    }
  };

  const handleApplyOverrides = async (rejectedSeqs: number[]) => {
    if (!simData) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/apply-overrides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: simData.session_id,
          rejected_move_seqs: rejectedSeqs,
        }),
      });
      if (!res.ok) {
        throw new Error(`Override failed (${res.status})`);
      }
      const ovr = await res.json();
      setSimData((prev) =>
        prev
          ? {
              ...prev,
              moves: ovr.moves,
              slotting_moves_csv: ovr.slotting_moves_csv,
              kpis_after: {
                ...prev.kpis_after,
                ...ovr.kpis_after,
              },
            }
          : prev
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Override update failed");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runLiveSimulation(DEFAULT_PARAMS);
    void fetch("/api/benchmark")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setBenchmark(d as BenchmarkResponse);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tabs: { id: TabId; label: string; icon: React.ReactNode }[] = [
    {
      id: "sidecar",
      label: "Nightly Sidecar (Live)",
      icon: <Layers className="w-4 h-4" />,
    },
    {
      id: "stress",
      label: "Normal vs. Stress & 30-Seed Lab",
      icon: <BarChart3 className="w-4 h-4" />,
    },
    {
      id: "nature",
      label: "Nature Lens & MILP Verification",
      icon: <Leaf className="w-4 h-4" />,
    },
    {
      id: "disclosures",
      label: "Limitations & Disclosures",
      icon: <FileText className="w-4 h-4" />,
    },
  ];

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900">
      {/* Header */}
      <header className="bg-slate-950 text-white border-b border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-400">
              <Activity className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight">MORPHOSLOT</h1>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  Team Fade · NEXUS 2026 Round 2
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Physarum-Inspired Adaptive Slotting Sidecar (~8,000 m² · ~4,000 SKUs · Legacy CSV Workflow)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-medium px-2.5 py-1 rounded-md bg-amber-500/15 text-amber-300 border border-amber-400/30">
              {simData?.data_source === "USER_UPLOADED_CSV"
                ? "Active Input: Uploaded WMS CSVs"
                : "Simulated / Calibrated Synthetic Data"}
            </span>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-wrap gap-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
                activeTab === t.id
                  ? "border-emerald-400 text-white bg-slate-900/60"
                  : "border-transparent text-slate-400 hover:text-slate-200"
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-5">
        {activeTab === "sidecar" && (
          <SidecarTab
            simData={simData}
            params={params}
            loading={loading}
            error={error}
            onParamsChange={setParams}
            onRunSim={runLiveSimulation}
            onUploadCsvs={handleUploadCsvs}
            onApplyOverrides={handleApplyOverrides}
          />
        )}
        {activeTab === "stress" && <StressLabTab benchmark={benchmark} />}
        {activeTab === "nature" && (
          <NatureMilpTab cachedMilp={benchmark?.milp_verification ?? null} />
        )}
        {activeTab === "disclosures" && <DisclosuresTab />}
      </main>
    </div>
  );
};

export default App;
