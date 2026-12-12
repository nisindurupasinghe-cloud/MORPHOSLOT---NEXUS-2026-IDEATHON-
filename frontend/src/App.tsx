import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  FileText,
  Info,
  Layers,
  Leaf,
  X,
} from "lucide-react";
import { DisclosuresTab } from "./components/DisclosuresTab";
import { NatureMilpTab } from "./components/NatureMilpTab";
import { SidecarTab } from "./components/SidecarTab";
import { StressLabTab } from "./components/StressLabTab";
import {
  BenchmarkResponse,
  HealthResponse,
  LiveSimParams,
  LiveSimResponse,
  ToastMessage,
  UploadedCsvBundle,
} from "./types";

type TabId = "sidecar" | "stress" | "nature" | "disclosures";

const TAB_HASH: Record<TabId, string> = {
  sidecar: "#sidecar",
  stress: "#benchmark",
  nature: "#nature",
  disclosures: "#disclosures",
};

function parseHashTab(): TabId {
  const h = window.location.hash.toLowerCase();
  if (h === "#benchmark" || h === "#stress") return "stress";
  if (h === "#nature" || h === "#milp") return "nature";
  if (h === "#disclosures") return "disclosures";
  return "sidecar";
}

export const DEFAULT_PARAMS: LiveSimParams = {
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
  const [activeTab, setActiveTab] = useState<TabId>(() => parseHashTab());
  const [params, setParams] = useState<LiveSimParams>(DEFAULT_PARAMS);
  const [simData, setSimData] = useState<LiveSimResponse | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<UploadedCsvBundle | null>(null);

  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null);
  const [benchmarkLoading, setBenchmarkLoading] = useState<boolean>(true);
  const [benchmarkError, setBenchmarkError] = useState<string | null>(null);

  const [healthStatus, setHealthStatus] = useState<"connecting" | "ok" | "offline">("connecting");
  const [healthLatencyMs, setHealthLatencyMs] = useState<number | null>(null);

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const simAbortRef = useRef<AbortController | null>(null);

  const notify = useCallback((tone: ToastMessage["tone"], text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const switchTab = useCallback((next: TabId) => {
    setActiveTab(next);
    const targetHash = TAB_HASH[next];
    if (window.location.hash !== targetHash) {
      window.history.replaceState(null, "", targetHash);
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setActiveTab(parseHashTab());
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const checkHealth = useCallback(async () => {
    const t0 = performance.now();
    try {
      const res = await fetch("/api/health");
      if (!res.ok) throw new Error("Health check failed");
      const data = (await res.json()) as HealthResponse;
      setHealthStatus(data.status === "ok" ? "ok" : "offline");
      setHealthLatencyMs(Math.round(performance.now() - t0));
    } catch {
      setHealthStatus("offline");
      setHealthLatencyMs(null);
    }
  }, []);

  const loadBenchmark = useCallback(async () => {
    setBenchmarkLoading(true);
    setBenchmarkError(null);
    try {
      const res = await fetch("/api/benchmark");
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || `HTTP ${res.status}`);
      }
      const d = (await res.json()) as BenchmarkResponse;
      setBenchmark(d);
    } catch (err) {
      setBenchmarkError(
        err instanceof Error ? err.message : "Failed to load benchmark dataset"
      );
    } finally {
      setBenchmarkLoading(false);
    }
  }, []);

  const runLiveSimulation = useCallback(async (overrideParams?: LiveSimParams) => {
    const payload = overrideParams ?? params;
    simAbortRef.current?.abort();
    const controller = new AbortController();
    simAbortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/simulate-live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as LiveSimResponse;
      setSimData(data);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      const message = err instanceof Error ? err.message : "Simulation failed";
      setError(message);
    } finally {
      if (simAbortRef.current === controller) {
        setLoading(false);
      }
    }
  }, [params]);

  const handleUploadCsvs = useCallback(
    async (files: UploadedCsvBundle, overrideParams?: LiveSimParams) => {
      const active = overrideParams ?? params;
      simAbortRef.current?.abort();
      const controller = new AbortController();
      simAbortRef.current = controller;

      setUploadedFiles(files);
      setLoading(true);
      setError(null);
      try {
        const fd = new FormData();
        fd.append("sku_master", files.sku);
        fd.append("slot_master", files.slot);
        fd.append("order_lines", files.orders);
        fd.append("target_night", String(active.target_night));
        fd.append("move_budget", String(active.move_budget));
        fd.append("move_cadence", active.move_cadence);
        fd.append("horizon_nights", String(active.horizon_nights));
        fd.append("move_cost_lambda", String(active.move_cost_lambda));
        fd.append("hysteresis_epsilon", String(active.hysteresis_epsilon));
        fd.append("mu", String(active.mu));
        fd.append("gamma", String(active.gamma));
        fd.append("kappa", String(active.kappa));
        fd.append("blocked_aisles", active.blocked_aisles.join(","));
        fd.append(
          "promo_family_multipliers",
          JSON.stringify(active.promo_family_multipliers ?? {})
        );

        const res = await fetch("/api/upload-csv", {
          method: "POST",
          body: fd,
          signal: controller.signal,
        });
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({ detail: res.statusText }));
          throw new Error(errBody.detail || `Upload failed (${res.status})`);
        }
        const data = (await res.json()) as LiveSimResponse;
        setSimData(data);
        notify("success", `Ingested WMS CSVs (${data.ingestion_summary.valid_order_lines.toLocaleString()} valid lines)`);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        const message = err instanceof Error ? err.message : "CSV upload failed";
        setError(message);
        notify("error", message);
      } finally {
        if (simAbortRef.current === controller) {
          setLoading(false);
        }
      }
    },
    [params, notify]
  );

  const handleToggleBlockedAisle = useCallback(
    (aisleNum: number) => {
      const exists = params.blocked_aisles.includes(aisleNum);
      const nextBlocked = exists
        ? params.blocked_aisles.filter((a) => a !== aisleNum)
        : [...params.blocked_aisles, aisleNum].sort((a, b) => a - b);
      const next = { ...params, blocked_aisles: nextBlocked };
      setParams(next);

      if (simData?.data_source === "USER_UPLOADED_CSV" && uploadedFiles) {
        void handleUploadCsvs(uploadedFiles, next);
      } else {
        void runLiveSimulation(next);
      }
    },
    [params, simData?.data_source, uploadedFiles, handleUploadCsvs, runLiveSimulation]
  );

  const handleApplyOverrides = useCallback(
    async (rejectedSeqs: number[]) => {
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
          const errBody = await res.json().catch(() => ({ detail: res.statusText }));
          throw new Error(errBody.detail || `Override failed (${res.status})`);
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
        const approvedCount = (ovr.moves as { approved: boolean }[]).filter(
          (m) => m.approved
        ).length;
        notify(
          "success",
          `Supervisor overrides applied (${approvedCount} approved, ${rejectedSeqs.length} rejected)`
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Override update failed";
        setError(message);
        notify("error", message);
      } finally {
        setLoading(false);
      }
    },
    [simData, notify]
  );

  const handleLoadScenario = useCallback(
    (partial: Partial<LiveSimParams>, label: string) => {
      const next: LiveSimParams = {
        ...DEFAULT_PARAMS,
        ...partial,
      };
      setUploadedFiles(null);
      setParams(next);
      switchTab("sidecar");
      notify("info", `Loaded "${label}" in Live Sidecar`);
      void runLiveSimulation(next);
    },
    [switchTab, notify, runLiveSimulation]
  );

  useEffect(() => {
    void checkHealth();
    void loadBenchmark();
    void runLiveSimulation(DEFAULT_PARAMS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tabs: { id: TabId; label: string; icon: React.ReactNode }[] = [
    {
      id: "sidecar",
      label: "Live Sidecar",
      icon: <Layers className="w-4 h-4" />,
    },
    {
      id: "stress",
      label: "Benchmark Lab",
      icon: <BarChart3 className="w-4 h-4" />,
    },
    {
      id: "nature",
      label: "Physarum & MILP",
      icon: <Leaf className="w-4 h-4" />,
    },
    {
      id: "disclosures",
      label: "Disclosures",
      icon: <FileText className="w-4 h-4" />,
    },
  ];

  const isCsvActive = simData?.data_source === "USER_UPLOADED_CSV";

  return (
    <div className="min-h-screen bg-[#F4F6F9] text-slate-900 flex flex-col">
      {/* Executive Obsidian Header */}
      <header className="sticky top-0 z-30 bg-[#090D16] text-white border-b border-white/10 shadow-sm">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 pt-3 pb-2 flex flex-wrap lg:flex-nowrap items-center justify-between gap-3">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-emerald-500/20 to-cyan-500/20 border border-emerald-400/35 flex items-center justify-center shadow-inner">
              <svg
                viewBox="0 0 28 28"
                className="w-5 h-5"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M6 20L14 7L22 20M14 7V22M6 20H22"
                  stroke="#10B981"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="14" cy="7" r="2.5" fill="#06B6D4" />
                <circle cx="6" cy="20" r="2.2" fill="#10B981" />
                <circle cx="22" cy="20" r="2.2" fill="#10B981" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-[15px] font-bold tracking-tight text-white">
                  MORPHOSLOT
                </h1>
                <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Team Fade · NEXUS 2026
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Physarum-Inspired Adaptive Slotting Sidecar · ~8,000 m² · ~4,000 SKUs
              </p>
            </div>
          </div>

          {/* Telemetry & Provenance Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-md border tabular-nums ${
                healthStatus === "ok"
                  ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                  : healthStatus === "connecting"
                  ? "bg-slate-800 text-slate-300 border-slate-700"
                  : "bg-rose-500/15 text-rose-300 border-rose-500/30"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  healthStatus === "ok"
                    ? "bg-emerald-400 animate-pulse"
                    : healthStatus === "connecting"
                    ? "bg-slate-400"
                    : "bg-rose-400"
                }`}
              />
              {healthStatus === "ok"
                ? `Engine Live${healthLatencyMs !== null ? ` · ${healthLatencyMs}ms` : ""}`
                : healthStatus === "connecting"
                ? "Connecting…"
                : "API Offline"}
            </span>

            <span
              className={`text-[11px] font-medium px-2.5 py-1 rounded-md border ${
                isCsvActive
                  ? "bg-cyan-500/15 text-cyan-300 border-cyan-400/30"
                  : "bg-amber-500/10 text-amber-300 border-amber-400/25"
              }`}
            >
              {isCsvActive
                ? "Active Input: Uploaded WMS CSVs"
                : "Calibrated Synthetic Data (~8,000 m²)"}
            </span>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav
          aria-label="Primary sections"
          role="tablist"
          className="max-w-[1440px] mx-auto px-4 sm:px-6 flex items-center gap-1 overflow-x-auto"
        >
          {tabs.map((t) => {
            const isActive = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => switchTab(t.id)}
                className={`relative inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold whitespace-nowrap transition-colors border-b-2 ${
                  isActive
                    ? "border-emerald-400 text-white bg-white/[0.04]"
                    : "border-transparent text-slate-400 hover:text-slate-200 hover:bg-white/[0.02]"
                }`}
              >
                <span className={isActive ? "text-emerald-400" : "text-slate-400"}>
                  {t.icon}
                </span>
                {t.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5">
        {activeTab === "sidecar" && (
          <SidecarTab
            simData={simData}
            params={params}
            defaultParams={DEFAULT_PARAMS}
            loading={loading}
            error={error}
            uploadedFiles={uploadedFiles}
            onParamsChange={setParams}
            onRunSim={runLiveSimulation}
            onUploadCsvs={handleUploadCsvs}
            onApplyOverrides={handleApplyOverrides}
            onToggleBlockedAisle={handleToggleBlockedAisle}
            onNotify={notify}
          />
        )}
        {activeTab === "stress" && (
          <StressLabTab
            benchmark={benchmark}
            loading={benchmarkLoading}
            error={benchmarkError}
            onRetry={() => void loadBenchmark()}
            onLoadScenario={handleLoadScenario}
          />
        )}
        {activeTab === "nature" && (
          <NatureMilpTab
            cachedMilp={benchmark?.milp_verification ?? null}
            onNotify={notify}
          />
        )}
        {activeTab === "disclosures" && (
          <DisclosuresTab benchmark={benchmark} />
        )}
      </main>

      {/* Subtle Footer */}
      <footer className="border-t border-slate-200/80 bg-white/70 py-3 px-4 sm:px-6 text-[11px] text-slate-500">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <span>
            MORPHOSLOT · Coupled Physarum Conductance &amp; Deterministic Constrained Slotting · Team Fade
          </span>
          <span className="font-mono text-[10px] text-slate-400">
            Zero-worker-tracking · Hard Z_s locks · Fixed S-shape routing
          </span>
        </div>
      </footer>

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`pointer-events-auto flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg shadow-lg border text-xs font-medium backdrop-blur-sm ${
                toast.tone === "success"
                  ? "bg-slate-900/95 text-emerald-300 border-emerald-500/40"
                  : toast.tone === "error"
                  ? "bg-rose-950/95 text-rose-200 border-rose-500/40"
                  : "bg-slate-900/95 text-cyan-200 border-cyan-500/40"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {toast.tone === "success" ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : toast.tone === "error" ? (
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                ) : (
                  <Info className="w-4 h-4 text-cyan-400 shrink-0" />
                )}
                <span className="truncate">{toast.text}</span>
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() =>
                  setToasts((prev) => prev.filter((t) => t.id !== toast.id))
                }
                className="text-slate-400 hover:text-white shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default App;
