import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Box,
  CheckCircle2,
  FileText,
  Info,
  Layers,
  Leaf,
  X,
} from "lucide-react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { SidecarTab } from "./components/SidecarTab";
import {
  BenchmarkResponse,
  HealthResponse,
  LiveSimParams,
  LiveSimResponse,
  TimelineSimParams,
  TimelineSimResponse,
  ToastMessage,
  UploadedCsvBundle,
} from "./types";

const FloorSimulatorTab = lazy(() =>
  import("./components/FloorSimulatorTab").then((m) => ({
    default: m.FloorSimulatorTab,
  }))
);
const StressLabTab = lazy(() =>
  import("./components/StressLabTab").then((m) => ({
    default: m.StressLabTab,
  }))
);
const NatureMilpTab = lazy(() =>
  import("./components/NatureMilpTab").then((m) => ({
    default: m.NatureMilpTab,
  }))
);
const DisclosuresTab = lazy(() =>
  import("./components/DisclosuresTab").then((m) => ({
    default: m.DisclosuresTab,
  }))
);

type TabId = "sidecar" | "simulator" | "stress" | "nature" | "disclosures";

const TAB_HASH: Record<TabId, string> = {
  sidecar: "#sidecar",
  simulator: "#simulator",
  stress: "#benchmark",
  nature: "#nature",
  disclosures: "#disclosures",
};

function parseHashTab(): TabId {
  const h = window.location.hash.toLowerCase();
  if (h === "#simulator") return "simulator";
  if (h === "#benchmark" || h === "#benchmarks" || h === "#stress") return "stress";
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

export const DEFAULT_TIMELINE_PARAMS: TimelineSimParams = {
  seed: 42,
  num_skus: 1200,
  num_nights: 20,
  seasonal_flip_night: 10,
  orders_per_night: 160,
  missing_id_rate: 0.03,
  demand_multiplier: 1.0,
  move_budget: 25,
  horizon_nights: 7,
  move_cost_lambda: 4.0,
  hysteresis_epsilon: 1.5,
  mu: 0.22,
  gamma: 1.6,
  kappa: 0.35,
  blocked_aisles: [],
};

const TabLoadingFallback: React.FC = () => (
  <div className="space-y-4 animate-pulse">
    <div className="h-14 rounded-lg bg-white border border-zinc-200" />
    <div className="h-96 rounded-lg bg-white border border-zinc-200" />
  </div>
);

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabId>(() => parseHashTab());
  const [params, setParams] = useState<LiveSimParams>(DEFAULT_PARAMS);
  const [simData, setSimData] = useState<LiveSimResponse | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<UploadedCsvBundle | null>(null);

  const [timelineParams, setTimelineParams] = useState<TimelineSimParams>(
    DEFAULT_TIMELINE_PARAMS
  );
  const [timelineData, setTimelineData] = useState<TimelineSimResponse | null>(
    null
  );
  const [timelineLoading, setTimelineLoading] = useState<boolean>(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);

  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null);
  const [benchmarkLoading, setBenchmarkLoading] = useState<boolean>(false);
  const [benchmarkError, setBenchmarkError] = useState<string | null>(null);

  const [healthStatus, setHealthStatus] = useState<"connecting" | "ok" | "offline">("connecting");
  const [healthLatencyMs, setHealthLatencyMs] = useState<number | null>(null);

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const simAbortRef = useRef<AbortController | null>(null);
  const timelineAbortRef = useRef<AbortController | null>(null);
  const didInitLiveRef = useRef<boolean>(false);
  const didInitTimelineRef = useRef<boolean>(false);
  const didInitBenchRef = useRef<boolean>(false);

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
    const onHashChange = () => setActiveTab(parseHashTab());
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

  const runLiveSimulation = useCallback(
    async (overrideParams?: LiveSimParams) => {
      const payload = overrideParams ?? params;
      if (overrideParams) {
        setParams(overrideParams);
      }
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
        if (simAbortRef.current === controller) {
          setSimData(data);
          setParams((prev) =>
            prev.move_budget === data.kpis_after.move_budget
              ? prev
              : { ...prev, move_budget: data.kpis_after.move_budget }
          );
        }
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
    },
    [params]
  );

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
        notify(
          "success",
          `Ingested WMS CSVs (${data.ingestion_summary.valid_order_lines.toLocaleString()} valid lines)`
        );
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

  const runTimelineSimulation = useCallback(
    async (overrideParams?: TimelineSimParams) => {
      const payload = overrideParams ?? timelineParams;
      timelineAbortRef.current?.abort();
      const controller = new AbortController();
      timelineAbortRef.current = controller;

      setTimelineLoading(true);
      setTimelineError(null);
      try {
        const res = await fetch("/api/simulate-timeline", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (!res.ok) {
          const msg = await res.text();
          throw new Error(msg || `HTTP ${res.status}`);
        }
        const data = (await res.json()) as TimelineSimResponse;
        setTimelineData(data);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        const message =
          err instanceof Error ? err.message : "Timeline simulation failed";
        setTimelineError(message);
      } finally {
        if (timelineAbortRef.current === controller) {
          setTimelineLoading(false);
        }
      }
    },
    [timelineParams]
  );

  const handleOpenInSimulator = useCallback(() => {
    const next: TimelineSimParams = {
      ...DEFAULT_TIMELINE_PARAMS,
      seed: params.seed,
      demand_multiplier: params.demand_multiplier,
      missing_id_rate: params.missing_id_rate,
      move_budget: params.move_budget,
      blocked_aisles: params.blocked_aisles,
    };
    didInitTimelineRef.current = true;
    setTimelineParams(next);
    switchTab("simulator");
    void runTimelineSimulation(next);
  }, [params, switchTab, runTimelineSimulation]);

  const handleLoadScenario = useCallback(
    (partial: Partial<LiveSimParams>, label: string) => {
      const next: LiveSimParams = {
        ...DEFAULT_PARAMS,
        ...partial,
      };
      didInitLiveRef.current = true;
      setUploadedFiles(null);
      setParams(next);
      switchTab("sidecar");
      notify("info", `Loaded "${label}" in Live Sidecar`);
      void runLiveSimulation(next);
    },
    [switchTab, notify, runLiveSimulation]
  );

  // Check health once on mount
  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  // Fetch data lazily and at most once per tab activation
  useEffect(() => {
    if (activeTab === "sidecar" && !didInitLiveRef.current) {
      didInitLiveRef.current = true;
      void runLiveSimulation(params);
    } else if (activeTab === "simulator" && !didInitTimelineRef.current) {
      didInitTimelineRef.current = true;
      void runTimelineSimulation(timelineParams);
    }
    if (
      (activeTab === "stress" ||
        activeTab === "nature" ||
        activeTab === "disclosures" ||
        (activeTab === "sidecar" && params.blocked_aisles.length > 0)) &&
      !didInitBenchRef.current
    ) {
      didInitBenchRef.current = true;
      void loadBenchmark();
    }
  }, [activeTab, params, timelineParams, runLiveSimulation, runTimelineSimulation, loadBenchmark]);

  const tabs: { id: TabId; label: string; icon: React.ReactNode }[] = [
    {
      id: "sidecar",
      label: "Live Sidecar",
      icon: <Layers className="w-3.5 h-3.5" />,
    },
    {
      id: "simulator",
      label: "Simulator",
      icon: <Box className="w-3.5 h-3.5" />,
    },
    {
      id: "stress",
      label: "Benchmarks",
      icon: <BarChart3 className="w-3.5 h-3.5" />,
    },
    {
      id: "nature",
      label: "Method & MILP",
      icon: <Leaf className="w-3.5 h-3.5" />,
    },
    {
      id: "disclosures",
      label: "Disclosures",
      icon: <FileText className="w-3.5 h-3.5" />,
    },
  ];

  const isCsvActive = simData?.data_source === "USER_UPLOADED_CSV";

  return (
    <div className="min-h-screen bg-[#F6F7F8] text-zinc-900 flex flex-col">
      {/* Single-Row Architectural Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-zinc-200">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 flex flex-wrap lg:flex-nowrap items-center justify-between gap-x-6 min-h-[56px]">
          {/* Brand + Inline Navigation */}
          <div className="flex items-center gap-4 min-w-0">
            <div className="flex items-center gap-2.5 py-2 shrink-0">
              <img
                src="/logo.png"
                alt="MORPHOSLOT logo"
                className="w-8 h-8 object-contain shrink-0"
              />
              <span className="text-sm font-bold tracking-tight text-zinc-900">
                MORPHOSLOT
              </span>
            </div>

            <span className="hidden lg:block h-5 w-px bg-zinc-200 shrink-0" />

            {/* Desktop Inline Tabs */}
            <nav
              aria-label="Primary sections"
              role="tablist"
              className="hidden lg:flex items-center gap-1"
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
                    className={`inline-flex items-center gap-1.5 px-3 py-4 text-xs font-semibold whitespace-nowrap transition-colors border-b-2 -mb-px ${
                      isActive
                        ? "border-teal-700 text-zinc-900"
                        : "border-transparent text-zinc-500 hover:text-zinc-900"
                    }`}
                  >
                    <span className={isActive ? "text-teal-700" : "text-zinc-400"}>
                      {t.icon}
                    </span>
                    {t.label}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Single Quiet Status Indicator */}
          <div className="flex items-center py-2 shrink-0">
            <span
              title={
                healthStatus === "ok"
                  ? `FastAPI engine live (${healthLatencyMs ?? 0}ms) · ${
                      isCsvActive
                        ? "Uploaded WMS CSV dataset"
                        : "Calibrated synthetic ~8,000 m² dataset"
                    }`
                  : "Backend status"
              }
              className="inline-flex items-center gap-2 text-[11px] font-medium px-2.5 py-1 rounded-md border border-zinc-200 bg-zinc-50 text-zinc-700 tabular-nums"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  healthStatus === "ok"
                    ? "bg-teal-700"
                    : healthStatus === "connecting"
                    ? "bg-zinc-400"
                    : "bg-red-700"
                }`}
              />
              {healthStatus === "ok"
                ? `Live · ${isCsvActive ? "WMS CSV" : "Synthetic ~8,000 m²"}`
                : healthStatus === "connecting"
                ? "Connecting…"
                : "API Offline"}
            </span>
          </div>

          {/* Mobile/Tablet Compact Tab Row */}
          <nav
            aria-label="Primary sections mobile"
            role="tablist"
            className="flex lg:hidden items-center gap-1 w-full overflow-x-auto border-t border-zinc-100"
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
                  className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold whitespace-nowrap transition-colors border-b-2 ${
                    isActive
                      ? "border-teal-700 text-zinc-900"
                      : "border-transparent text-zinc-500 hover:text-zinc-900"
                  }`}
                >
                  <span className={isActive ? "text-teal-700" : "text-zinc-400"}>
                    {t.icon}
                  </span>
                  {t.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-6 py-6">
        <ErrorBoundary key={activeTab}>
          <Suspense fallback={<TabLoadingFallback />}>
            {activeTab === "sidecar" && (
              <SidecarTab
                simData={simData}
                benchmark={benchmark}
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
                onOpenSimulator={handleOpenInSimulator}
                onSimDataReplace={setSimData}
                onNotify={notify}
              />
            )}
            {activeTab === "simulator" && (
              <FloorSimulatorTab
                timeline={timelineData}
                params={timelineParams}
                loading={timelineLoading}
                error={timelineError}
                onParamsChange={setTimelineParams}
                onRunTimeline={runTimelineSimulation}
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
                loading={benchmarkLoading}
                cachedGeneratedAt={benchmark?.generated_at_utc ?? null}
                onNotify={notify}
              />
            )}
            {activeTab === "disclosures" && (
              <DisclosuresTab benchmark={benchmark} />
            )}
          </Suspense>
        </ErrorBoundary>
      </main>

      {/* Subtle Footer */}
      <footer className="border-t border-zinc-200 bg-white py-3 px-4 sm:px-6 text-[11px] text-zinc-500">
        <div className="max-w-[1360px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <span>
            MORPHOSLOT · Team Fade · NEXUS 2026
          </span>
          <span className="font-mono text-[10px] text-zinc-400">
            Aggregate slot policy · Hard zone &amp; weight locks · Fixed S-shape routing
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
              className={`pointer-events-auto flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg shadow-md border text-xs font-medium bg-[#12151B] text-zinc-100 ${
                toast.tone === "success"
                  ? "border-teal-600/60"
                  : toast.tone === "error"
                  ? "border-red-600/60"
                  : "border-zinc-700"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {toast.tone === "success" ? (
                  <CheckCircle2 className="w-4 h-4 text-teal-400 shrink-0" />
                ) : toast.tone === "error" ? (
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                ) : (
                  <Info className="w-4 h-4 text-zinc-300 shrink-0" />
                )}
                <span className="truncate">{toast.text}</span>
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() =>
                  setToasts((prev) => prev.filter((t) => t.id !== toast.id))
                }
                className="text-zinc-400 hover:text-white shrink-0"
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
