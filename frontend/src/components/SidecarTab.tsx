import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileCheck2,
  Flame,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Upload,
  X,
} from "lucide-react";
import {
  LiveSimParams,
  LiveSimResponse,
  SlottingMove,
  ToastMessage,
  UploadedCsvBundle,
} from "../types";
import { WarehouseMap } from "./WarehouseMap";

interface SidecarTabProps {
  simData: LiveSimResponse | null;
  params: LiveSimParams;
  defaultParams: LiveSimParams;
  loading: boolean;
  error: string | null;
  uploadedFiles: UploadedCsvBundle | null;
  onParamsChange: (next: LiveSimParams) => void;
  onRunSim: (overrideParams?: LiveSimParams) => Promise<void>;
  onUploadCsvs: (
    files: UploadedCsvBundle,
    overrideParams?: LiveSimParams
  ) => Promise<void>;
  onApplyOverrides: (rejectedSeqs: number[]) => Promise<void>;
  onToggleBlockedAisle: (aisleNum: number) => void;
  onNotify: (tone: ToastMessage["tone"], text: string) => void;
}

const ALL_FAMILIES = Array.from(
  { length: 25 },
  (_, i) => `F${String(i + 1).padStart(2, "0")}`
);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SidecarTab: React.FC<SidecarTabProps> = ({
  simData,
  params,
  defaultParams,
  loading,
  error,
  uploadedFiles,
  onParamsChange,
  onRunSim,
  onUploadCsvs,
  onApplyOverrides,
  onToggleBlockedAisle,
  onNotify,
}) => {
  const [inputMode, setInputMode] = useState<"synthetic" | "csv">("synthetic");
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(false);
  const [skuFile, setSkuFile] = useState<File | null>(uploadedFiles?.sku ?? null);
  const [slotFile, setSlotFile] = useState<File | null>(uploadedFiles?.slot ?? null);
  const [ordersFile, setOrdersFile] = useState<File | null>(
    uploadedFiles?.orders ?? null
  );
  const [dragTarget, setDragTarget] = useState<"sku" | "slot" | "orders" | null>(
    null
  );

  const [selectedMove, setSelectedMove] = useState<SlottingMove | null>(null);
  const [pendingRejected, setPendingRejected] = useState<Set<number>>(new Set());
  const [moveFilter, setMoveFilter] = useState<
    "all" | "swap" | "single" | "rejected"
  >("all");
  const [moveQuery, setMoveQuery] = useState<string>("");
  const [quarantineReasonFilter, setQuarantineReasonFilter] =
    useState<string>("ALL");
  const [dismissedWarningsKey, setDismissedWarningsKey] = useState<string>("");

  const [promoFamily, setPromoFamily] = useState<string>("F06");
  const [promoMult, setPromoMult] = useState<number>(1.0);
  const [lastSubmittedJson, setLastSubmittedJson] = useState<string>(() =>
    JSON.stringify(defaultParams)
  );

  // Sync pendingRejected from server move approvals whenever simData updates
  useEffect(() => {
    if (!simData) return;
    setPendingRejected(
      new Set(simData.moves.filter((m) => !m.approved).map((m) => m.move_seq))
    );
    setQuarantineReasonFilter("ALL");
  }, [simData]);

  // Sync promo UI when params change externally (e.g. Load in Live Sidecar or Reset)
  useEffect(() => {
    const entries = Object.entries(params.promo_family_multipliers ?? {});
    if (entries.length > 0) {
      setPromoFamily(entries[0][0]);
      setPromoMult(entries[0][1]);
    } else {
      setPromoMult(1.0);
    }
  }, [params.promo_family_multipliers]);

  const serverRejectedSet = useMemo(() => {
    if (!simData) return new Set<number>();
    return new Set(
      simData.moves.filter((m) => !m.approved).map((m) => m.move_seq)
    );
  }, [simData]);

  const hasPendingOverrideChanges = useMemo(() => {
    if (pendingRejected.size !== serverRejectedSet.size) return true;
    for (const seq of pendingRejected) {
      if (!serverRejectedSet.has(seq)) return true;
    }
    return false;
  }, [pendingRejected, serverRejectedSet]);

  const hasPendingParamChanges = useMemo(() => {
    return JSON.stringify(params) !== lastSubmittedJson;
  }, [params, lastSubmittedJson]);

  const nonDefaultCount = useMemo(() => {
    let count = 0;
    if (params.num_skus !== defaultParams.num_skus) count++;
    if (params.target_night !== defaultParams.target_night) count++;
    if (params.seed !== defaultParams.seed) count++;
    if (params.demand_multiplier !== defaultParams.demand_multiplier) count++;
    if (params.missing_id_rate !== defaultParams.missing_id_rate) count++;
    if (params.horizon_nights !== defaultParams.horizon_nights) count++;
    if (params.mu !== defaultParams.mu) count++;
    if (params.gamma !== defaultParams.gamma) count++;
    if (params.kappa !== defaultParams.kappa) count++;
    if (params.move_cost_lambda !== defaultParams.move_cost_lambda) count++;
    if (params.hysteresis_epsilon !== defaultParams.hysteresis_epsilon) count++;
    if (Object.keys(params.promo_family_multipliers ?? {}).length > 0) count++;
    return count;
  }, [params, defaultParams]);

  const activePreset = useMemo(() => {
    if (
      params.demand_multiplier === 1.0 &&
      params.blocked_aisles.length === 0 &&
      Math.abs(params.missing_id_rate - 0.03) < 1e-6
    ) {
      return "normal";
    }
    if (
      Math.abs(params.demand_multiplier - 1.3) < 1e-6 &&
      params.blocked_aisles.length === 0 &&
      Math.abs(params.missing_id_rate - 0.03) < 1e-6
    ) {
      return "surge30";
    }
    if (
      params.demand_multiplier === 1.0 &&
      params.blocked_aisles.length === 1 &&
      params.blocked_aisles[0] === 10
    ) {
      return "blocked10";
    }
    if (
      params.demand_multiplier === 1.0 &&
      params.blocked_aisles.length === 0 &&
      Math.abs(params.missing_id_rate - 0.15) < 1e-6
    ) {
      return "noisy15";
    }
    return null;
  }, [params]);

  const applyPreset = (
    preset: "normal" | "surge30" | "blocked10" | "noisy15"
  ) => {
    const base: LiveSimParams = {
      ...params,
      seed: 42,
      num_skus: 4000,
      target_night: 18,
      orders_per_night: 320,
      demand_multiplier: 1.0,
      missing_id_rate: 0.03,
      blocked_aisles: [],
    };
    if (preset === "surge30") base.demand_multiplier = 1.3;
    if (preset === "blocked10") base.blocked_aisles = [10];
    if (preset === "noisy15") base.missing_id_rate = 0.15;

    setSelectedMove(null);
    onParamsChange(base);
    setLastSubmittedJson(JSON.stringify(base));
    void onRunSim(base);
  };

  const handlePromoFamilyChange = (nextFam: string) => {
    setPromoFamily(nextFam);
    const next: LiveSimParams = {
      ...params,
      promo_family_multipliers: promoMult > 1.0 ? { [nextFam]: promoMult } : {},
    };
    onParamsChange(next);
  };

  const handlePromoMultChange = (mult: number) => {
    const clamped = Math.max(1.0, Math.min(5.0, Number.isFinite(mult) ? mult : 1.0));
    setPromoMult(clamped);
    const next: LiveSimParams = {
      ...params,
      promo_family_multipliers: clamped > 1.0 ? { [promoFamily]: clamped } : {},
    };
    onParamsChange(next);
  };

  const triggerQuickPromo = (familyId: string) => {
    const isAlreadyBoosted =
      (params.promo_family_multipliers?.[familyId] ?? 1.0) >= 2.0;
    const nextMult = isAlreadyBoosted ? 1.0 : 2.0;
    setPromoFamily(familyId);
    setPromoMult(nextMult);
    const next: LiveSimParams = {
      ...params,
      promo_family_multipliers: nextMult > 1.0 ? { [familyId]: nextMult } : {},
    };
    onParamsChange(next);
    setLastSubmittedJson(JSON.stringify(next));
    if (simData?.data_source === "USER_UPLOADED_CSV" && uploadedFiles) {
      void onUploadCsvs(uploadedFiles, next);
    } else {
      void onRunSim(next);
    }
  };

  const handleToggleMoveReject = (seq: number) => {
    setPendingRejected((prev) => {
      const next = new Set(prev);
      if (next.has(seq)) next.delete(seq);
      else next.add(seq);
      return next;
    });
  };

  const downloadMovesCsv = () => {
    if (!simData?.slotting_moves_csv) return;
    const blob = new Blob([simData.slotting_moves_csv], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "slotting_moves.csv";
    a.click();
    URL.revokeObjectURL(url);
    onNotify("success", "Exported slotting_moves.csv checklist");
  };

  const handleDropFile = (
    e: React.DragEvent<HTMLLabelElement>,
    target: "sku" | "slot" | "orders"
  ) => {
    e.preventDefault();
    setDragTarget(null);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (target === "sku") setSkuFile(file);
    if (target === "slot") setSlotFile(file);
    if (target === "orders") setOrdersFile(file);
  };

  const topFamilySet = useMemo(() => {
    return new Set((simData?.top_families ?? []).map((f) => f.family_id));
  }, [simData?.top_families]);

  const filteredMoves = useMemo(() => {
    if (!simData) return [];
    const q = moveQuery.trim().toLowerCase();
    return simData.moves.filter((m) => {
      const isRej = pendingRejected.has(m.move_seq);
      if (moveFilter === "swap" && m.action_type !== "PAIRWISE_SWAP") return false;
      if (moveFilter === "single" && m.action_type !== "SINGLE_MOVE") return false;
      if (moveFilter === "rejected" && !isRej) return false;
      if (q) {
        const hay = `${m.sku_id} ${m.from_slot_id} ${m.to_slot_id} ${
          m.swap_partner_sku_id ?? ""
        }`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [simData, moveFilter, moveQuery, pendingRejected]);

  const quarantineReasons = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const r of simData?.ingestion_summary.quarantine_sample ?? []) {
      counts[r.reason] = (counts[r.reason] ?? 0) + 1;
    }
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [simData?.ingestion_summary.quarantine_sample]);

  const filteredQuarantine = useMemo(() => {
    const rows = simData?.ingestion_summary.quarantine_sample ?? [];
    if (quarantineReasonFilter === "ALL") return rows;
    return rows.filter((r) => r.reason === quarantineReasonFilter);
  }, [simData?.ingestion_summary.quarantine_sample, quarantineReasonFilter]);

  const warningsKey = (simData?.master_warnings ?? []).join("|");
  const showWarnings =
    Boolean(simData?.master_warnings?.length) &&
    dismissedWarningsKey !== warningsKey;

  const swapCount =
    simData?.moves.filter((m) => m.action_type === "PAIRWISE_SWAP").length ?? 0;
  const singleCount =
    simData?.moves.filter((m) => m.action_type === "SINGLE_MOVE").length ?? 0;

  return (
    <div className="space-y-4">
      {/* Control Deck */}
      <section className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Input Mode Segmented Switch + Presets */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="group"
              aria-label="Data input mode"
              className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200 text-xs font-semibold"
            >
              <button
                type="button"
                onClick={() => setInputMode("synthetic")}
                className={`px-3 py-1.5 rounded-md transition-colors ${
                  inputMode === "synthetic"
                    ? "bg-slate-900 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Calibrated Scenario
              </button>
              <button
                type="button"
                onClick={() => setInputMode("csv")}
                className={`px-3 py-1.5 rounded-md inline-flex items-center gap-1.5 transition-colors ${
                  inputMode === "csv"
                    ? "bg-slate-900 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                Upload WMS CSVs
              </button>
            </div>

            {inputMode === "synthetic" && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-400 mr-0.5 hidden sm:inline">
                  Presets:
                </span>
                {(
                  [
                    {
                      id: "normal",
                      label: "Normal Peak",
                      cls: "bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100",
                      ring: "ring-2 ring-emerald-500/40",
                    },
                    {
                      id: "surge30",
                      label: "+30% Surge",
                      cls: "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100",
                      ring: "ring-2 ring-amber-500/40",
                    },
                    {
                      id: "blocked10",
                      label: "Blocked A10",
                      cls: "bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100",
                      ring: "ring-2 ring-rose-500/40",
                    },
                    {
                      id: "noisy15",
                      label: "15% Bad Barcodes",
                      cls: "bg-cyan-50 text-cyan-800 border-cyan-200 hover:bg-cyan-100",
                      ring: "ring-2 ring-cyan-500/40",
                    },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-all ${
                      p.cls
                    } ${activePreset === p.id ? p.ring : ""}`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Primary Operational Cluster */}
          <div className="flex flex-wrap items-center gap-3 ml-auto">
            {/* Budget M Quick Slider */}
            <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs">
              <span className="font-medium text-slate-600 whitespace-nowrap">
                Budget M
              </span>
              <input
                type="range"
                aria-label="Nightly move budget M"
                min={5}
                max={60}
                value={params.move_budget}
                onChange={(e) =>
                  onParamsChange({ ...params, move_budget: Number(e.target.value) })
                }
                className="morpho-slider w-20 sm:w-24"
              />
              <span className="font-mono font-bold text-slate-900 w-6 text-right tabular-nums">
                {params.move_budget}
              </span>
            </div>

            {/* Cadence Segmented Pills */}
            <div
              role="group"
              aria-label="Relocation cadence"
              className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200 text-[11px] font-semibold"
            >
              {(
                [
                  { id: "daily", label: "Daily" },
                  { id: "twice_weekly", label: "2×/wk" },
                  { id: "weekly", label: "Weekly" },
                ] as const
              ).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onParamsChange({ ...params, move_cadence: c.id })}
                  className={`px-2 py-1 rounded-md transition-colors ${
                    params.move_cadence === c.id
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            {/* Advanced Tuning Toggle */}
            <button
              type="button"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                advancedOpen
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Tuning
              {nonDefaultCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-emerald-500 text-white text-[10px] font-mono">
                  {nonDefaultCount}
                </span>
              )}
              {advancedOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>

            {/* Primary Execute CTA */}
            {inputMode === "synthetic" && (
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setSelectedMove(null);
                  setLastSubmittedJson(JSON.stringify(params));
                  void onRunSim();
                }}
                className="relative inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold shadow-sm transition-colors"
              >
                {loading ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                Run Nightly Cycle
                {hasPendingParamChanges && !loading && (
                  <span
                    title="Parameters modified since last run"
                    className="w-2 h-2 rounded-full bg-amber-300 ring-2 ring-emerald-700"
                  />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Advanced Tuning Drawer */}
        {advancedOpen && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            {/* Group 1: Scenario & Demand */}
            <div className="rounded-lg bg-slate-50/80 border border-slate-200/80 p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-800 uppercase tracking-wider text-[10px]">
                  Scenario, Noise &amp; Promo Pre-Warm
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onParamsChange(defaultParams);
                    setPromoFamily("F06");
                    setPromoMult(1.0);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset Defaults
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-slate-600 font-medium">SKU Scale</span>
                  <select
                    value={params.num_skus}
                    onChange={(e) =>
                      onParamsChange({ ...params, num_skus: Number(e.target.value) })
                    }
                    className="border border-slate-300 rounded-md px-2 py-1.5 bg-white font-medium"
                  >
                    <option value={1000}>1,000 (Fast)</option>
                    <option value={4000}>4,000 (Full)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-slate-600 font-medium tabular-nums">
                    Target Night ({params.target_night}/{params.num_nights})
                  </span>
                  <input
                    type="range"
                    min={1}
                    max={params.num_nights}
                    value={params.target_night}
                    onChange={(e) =>
                      onParamsChange({
                        ...params,
                        target_night: Number(e.target.value),
                      })
                    }
                    className="morpho-slider mt-1.5"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-slate-600 font-medium">Random Seed</span>
                  <input
                    type="number"
                    min={1}
                    max={9999}
                    value={params.seed}
                    onChange={(e) =>
                      onParamsChange({
                        ...params,
                        seed: Math.max(1, Number(e.target.value) || 1),
                      })
                    }
                    className="border border-slate-300 rounded-md px-2 py-1 bg-white font-mono tabular-nums"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-slate-600 font-medium tabular-nums">
                    Demand Surge ({params.demand_multiplier.toFixed(2)}×)
                  </span>
                  <input
                    type="range"
                    min={0.6}
                    max={2.0}
                    step={0.05}
                    value={params.demand_multiplier}
                    onChange={(e) =>
                      onParamsChange({
                        ...params,
                        demand_multiplier: Number(e.target.value),
                      })
                    }
                    className="morpho-slider mt-1"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-slate-600 font-medium tabular-nums">
                    Bad Barcodes ({Math.round(params.missing_id_rate * 100)}%)
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={0.3}
                    step={0.01}
                    value={params.missing_id_rate}
                    onChange={(e) =>
                      onParamsChange({
                        ...params,
                        missing_id_rate: Number(e.target.value),
                      })
                    }
                    className="morpho-slider mt-1"
                  />
                </label>

                <div className="flex flex-col gap-1">
                  <span className="text-slate-600 font-medium tabular-nums">
                    Promo {promoFamily} (β={promoMult.toFixed(1)}×)
                  </span>
                  <div className="flex gap-1.5">
                    <select
                      aria-label="Promo family"
                      value={promoFamily}
                      onChange={(e) => handlePromoFamilyChange(e.target.value)}
                      className="border border-slate-300 rounded-md px-1.5 py-1 bg-white font-mono flex-1 min-w-0"
                    >
                      {ALL_FAMILIES.map((f) => (
                        <option key={f} value={f}>
                          {f}
                          {topFamilySet.has(f) ? " ★" : ""}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      aria-label="Promo multiplier beta"
                      min={1}
                      max={5}
                      step={0.5}
                      value={promoMult}
                      onChange={(e) =>
                        handlePromoMultChange(Number(e.target.value))
                      }
                      className="border border-slate-300 rounded-md px-1.5 py-1 bg-white w-14 font-mono tabular-nums"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Group 2: Physarum & Hysteresis */}
            <div className="rounded-lg bg-slate-50/80 border border-slate-200/80 p-3 space-y-2.5">
              <div className="font-semibold text-slate-800 uppercase tracking-wider text-[10px]">
                Physarum Conductance &amp; Horizon Hysteresis
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-slate-600 font-medium tabular-nums">
                    Horizon H ({params.horizon_nights}d)
                  </span>
                  <input
                    type="range"
                    min={3}
                    max={14}
                    value={params.horizon_nights}
                    onChange={(e) =>
                      onParamsChange({
                        ...params,
                        horizon_nights: Number(e.target.value),
                      })
                    }
                    className="morpho-slider mt-1"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-slate-600 font-medium tabular-nums">
                    Forgetting μ ({params.mu.toFixed(2)})
                  </span>
                  <input
                    type="range"
                    min={0.0}
                    max={0.6}
                    step={0.02}
                    value={params.mu}
                    onChange={(e) =>
                      onParamsChange({ ...params, mu: Number(e.target.value) })
                    }
                    className="morpho-slider mt-1"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-slate-600 font-medium tabular-nums">
                    Flux Sensitivity γ ({params.gamma.toFixed(2)})
                  </span>
                  <input
                    type="range"
                    min={0.4}
                    max={3.0}
                    step={0.1}
                    value={params.gamma}
                    onChange={(e) =>
                      onParamsChange({ ...params, gamma: Number(e.target.value) })
                    }
                    className="morpho-slider mt-1"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-slate-600 font-medium tabular-nums">
                    Traffic Penalty κ ({params.kappa.toFixed(2)})
                  </span>
                  <input
                    type="range"
                    min={0.0}
                    max={1.5}
                    step={0.05}
                    value={params.kappa}
                    onChange={(e) =>
                      onParamsChange({ ...params, kappa: Number(e.target.value) })
                    }
                    className="morpho-slider mt-1"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-slate-600 font-medium tabular-nums">
                    Move Cost λ ({params.move_cost_lambda.toFixed(1)})
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={15}
                    step={0.5}
                    value={params.move_cost_lambda}
                    onChange={(e) =>
                      onParamsChange({
                        ...params,
                        move_cost_lambda: Number(e.target.value),
                      })
                    }
                    className="morpho-slider mt-1"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-slate-600 font-medium tabular-nums">
                    Hysteresis ε ({params.hysteresis_epsilon.toFixed(1)})
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={8}
                    step={0.5}
                    value={params.hysteresis_epsilon}
                    onChange={(e) =>
                      onParamsChange({
                        ...params,
                        hysteresis_epsilon: Number(e.target.value),
                      })
                    }
                    className="morpho-slider mt-1"
                  />
                </label>
              </div>
            </div>
          </div>
        )}

        {/* CSV Upload Mode Panel */}
        {inputMode === "csv" && (
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600">
                Upload legacy WMS CSV exports (current Budget M, Cadence &amp; Tuning apply) or download sample tables:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {(["sku_master", "slot_master", "order_lines"] as const).map(
                  (t) => (
                    <a
                      key={t}
                      href={`/api/sample-csv/${t}?seed=42&num_skus=800`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-mono text-[11px] font-medium transition-colors"
                    >
                      <Download className="w-3 h-3" />
                      {t}.csv
                    </a>
                  )
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              {(
                [
                  {
                    key: "sku" as const,
                    title: "1. sku_master.csv",
                    file: skuFile,
                    setter: setSkuFile,
                  },
                  {
                    key: "slot" as const,
                    title: "2. slot_master.csv",
                    file: slotFile,
                    setter: setSlotFile,
                  },
                  {
                    key: "orders" as const,
                    title: "3. order_lines.csv",
                    file: ordersFile,
                    setter: setOrdersFile,
                  },
                ] as const
              ).map((slot) => (
                <label
                  key={slot.key}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragTarget(slot.key);
                  }}
                  onDragLeave={() => setDragTarget(null)}
                  onDrop={(e) => handleDropFile(e, slot.key)}
                  className={`cursor-pointer border-2 border-dashed rounded-lg p-3 transition-colors flex flex-col justify-between ${
                    dragTarget === slot.key
                      ? "border-cyan-500 bg-cyan-50"
                      : slot.file
                      ? "border-emerald-300 bg-emerald-50/40"
                      : "border-slate-300 bg-slate-50 hover:border-slate-400"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-semibold text-slate-800">
                      {slot.title}
                    </span>
                    {slot.file && (
                      <FileCheck2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {slot.file
                      ? `${slot.file.name} (${formatBytes(slot.file.size)})`
                      : "Click or drop .csv here"}
                  </div>
                  <input
                    type="file"
                    accept=".csv"
                    onChange={(e) =>
                      slot.setter(e.target.files?.[0] ?? null)
                    }
                    className="sr-only"
                  />
                </label>
              ))}

              <div className="flex items-center">
                <button
                  type="button"
                  disabled={loading || !skuFile || !slotFile || !ordersFile}
                  onClick={() => {
                    if (skuFile && slotFile && ordersFile) {
                      setSelectedMove(null);
                      setLastSubmittedJson(JSON.stringify(params));
                      void onUploadCsvs({
                        sku: skuFile,
                        slot: slotFile,
                        orders: ordersFile,
                      });
                    }
                  }}
                  className="w-full h-full min-h-[56px] py-2.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors"
                >
                  {loading ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  {loading ? "Running Solver…" : "Ingest & Optimize CSVs"}
                </button>
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}
      </section>

      {/* Master Warnings Banner */}
      {showWarnings && simData && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold mb-0.5">
                WMS Master Data Normalization Warnings ({simData.master_warnings.length})
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-amber-900">
                {simData.master_warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          </div>
          <button
            type="button"
            aria-label="Dismiss warnings"
            onClick={() => setDismissedWarningsKey(warningsKey)}
            className="text-amber-700 hover:text-amber-950 p-0.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Initial Loading Skeleton */}
      {!simData && loading && (
        <div className="space-y-4 animate-pulse">
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-24 rounded-xl bg-white border border-slate-200 p-3.5 space-y-2"
              >
                <div className="h-3 w-24 bg-slate-200 rounded" />
                <div className="h-6 w-20 bg-slate-200 rounded" />
                <div className="h-2.5 w-28 bg-slate-100 rounded" />
              </div>
            ))}
          </div>
          <div className="h-[460px] rounded-xl bg-slate-900/90 border border-slate-800" />
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 h-64 rounded-xl bg-white border border-slate-200" />
            <div className="h-64 rounded-xl bg-white border border-slate-200" />
          </div>
        </div>
      )}

      {/* Telemetry & Map */}
      {simData && (
        <>
          {/* 6-Card Executive KPI Ribbon */}
          <section
            aria-label="Key performance indicators"
            className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 tabular-nums"
          >
            {/* KPI 1: Pick Walk */}
            <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-sm flex flex-col justify-between">
              <div className="text-[11px] font-medium text-slate-500">
                Mean S-Shape Walk / Order
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-1">
                <span className="text-xl font-bold text-slate-900">
                  {simData.kpis_after.mean_pick_distance_m.toFixed(1)} m
                </span>
                <span
                  className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${
                    simData.kpis_after.distance_reduction_vs_before_pct >= 0
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-rose-50 text-rose-700"
                  }`}
                >
                  {simData.kpis_after.distance_reduction_vs_before_pct >= 0
                    ? `-${simData.kpis_after.distance_reduction_vs_before_pct}%`
                    : `+${Math.abs(
                        simData.kpis_after.distance_reduction_vs_before_pct
                      )}%`}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                COI: {simData.baseline_coi.mean_pick_distance_m.toFixed(1)} m (
                {simData.kpis_after.distance_reduction_vs_coi_pct >= 0
                  ? `-${simData.kpis_after.distance_reduction_vs_coi_pct}%`
                  : `+${Math.abs(simData.kpis_after.distance_reduction_vs_coi_pct)}%`}
                )
              </div>
            </div>

            {/* KPI 2: Move Budget */}
            <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-sm flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                <span>Nightly Move Budget</span>
                <span
                  className={`font-semibold px-1.5 py-0.2 rounded text-[10px] ${
                    simData.kpis_after.budget_compliance
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-rose-50 text-rose-700"
                  }`}
                >
                  {simData.kpis_after.budget_compliance ? "Compliant" : "Over"}
                </span>
              </div>
              <div className="text-xl font-bold text-slate-900 mt-1">
                {simData.kpis_after.moves_used}{" "}
                <span className="text-sm font-medium text-slate-400">
                  / {simData.kpis_after.move_budget}
                </span>
              </div>
              <div className="mt-1.5 space-y-1">
                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 rounded-full transition-all"
                    style={{
                      width: `${Math.min(
                        100,
                        (simData.kpis_after.moves_used /
                          Math.max(simData.kpis_after.move_budget, 1)) *
                          100
                      )}%`,
                    }}
                  />
                </div>
                <div className="text-[11px] text-slate-500">
                  {swapCount} swaps · {singleCount} single
                  {simData.kpis_after.last_rebalance_night !== undefined &&
                    ` · N${simData.kpis_after.last_rebalance_night}`}
                </div>
              </div>
            </div>

            {/* KPI 3: Perishable Golden Share */}
            <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-sm flex flex-col justify-between">
              <div className="text-[11px] font-medium text-slate-500">
                Perishable Golden Share
              </div>
              <div className="flex items-baseline justify-between gap-2 mt-1">
                <span className="text-xl font-bold text-slate-900">
                  {simData.kpis_after.perishable_golden_share_pct.toFixed(1)}%
                </span>
                {(() => {
                  const diff =
                    simData.kpis_after.perishable_golden_share_pct -
                    simData.kpis_before.perishable_golden_share_pct;
                  return (
                    <span
                      className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${
                        diff >= 0
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {diff >= 0 ? "+" : ""}
                      {diff.toFixed(1)} pp
                    </span>
                  );
                })()}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Before: {simData.kpis_before.perishable_golden_share_pct.toFixed(1)}%
              </div>
            </div>

            {/* KPI 4: Aisle Traffic Gini */}
            <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-sm flex flex-col justify-between">
              <div className="text-[11px] font-medium text-slate-500">
                Aisle Traffic Gini
              </div>
              <div className="text-xl font-bold text-slate-900 mt-1 font-mono">
                {simData.kpis_after.aisle_traffic_gini.toFixed(3)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Before: {simData.kpis_before.aisle_traffic_gini.toFixed(3)} · COI:{" "}
                {simData.baseline_coi.aisle_traffic_gini.toFixed(3)}
              </div>
            </div>

            {/* KPI 5: Zone Locks & Kirchhoff Conservation */}
            <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-sm flex flex-col justify-between">
              <div className="text-[11px] font-medium text-slate-500">
                Zone Locks (Z<sub>s</sub>) &amp; Physics
              </div>
              <div
                className={`text-xl font-bold mt-1 inline-flex items-center gap-1.5 ${
                  simData.kpis_after.zone_violations === 0
                    ? "text-emerald-700"
                    : "text-rose-700"
                }`}
              >
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                {simData.kpis_after.zone_violations} viol.
              </div>
              <div className="text-[11px] text-slate-500 mt-1 font-mono">
                Err {simData.kpis_after.flow_conservation_error.toExponential(1)} · ρ{" "}
                {simData.kpis_after.spearman_cl_vs_static.toFixed(3)}
              </div>
            </div>

            {/* KPI 6: Barcode Quarantine */}
            <div className="bg-white rounded-xl border border-slate-200/90 p-3.5 shadow-sm flex flex-col justify-between">
              <div className="text-[11px] font-medium text-slate-500">
                Barcode Quarantine
              </div>
              <div
                className={`text-xl font-bold mt-1 ${
                  simData.ingestion_summary.quarantined_rows > 0
                    ? "text-amber-700"
                    : "text-emerald-700"
                }`}
              >
                {simData.ingestion_summary.quarantined_rows} rows
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {(simData.ingestion_summary.unresolved_rate * 100).toFixed(1)}% held for review
              </div>
            </div>
          </section>

          {/* 2D Interactive Warehouse Digital Twin */}
          <WarehouseMap
            nodes={simData.graph_nodes}
            edges={simData.graph_edges}
            moves={simData.moves}
            selectedMove={selectedMove}
            blockedAisles={params.blocked_aisles}
            loading={loading}
            onToggleBlockedAisle={onToggleBlockedAisle}
          />

          {/* Top Effective Demand Families Strip (uses simData.top_families) */}
          {simData.top_families.length > 0 && (
            <section className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Top Effective Demand Families (Night {simData.target_night})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Drives family sink loads w<sub>l</sub>(t) in the Physarum graph. Click Pre-warm to toggle β = 2.0× forecast boost.
                  </p>
                </div>
                {Object.keys(params.promo_family_multipliers ?? {}).length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800">
                    <Flame className="w-3.5 h-3.5 text-amber-600" />
                    Active Promo:{" "}
                    {Object.entries(params.promo_family_multipliers)
                      .map(([k, v]) => `${k} (${v}×)`)
                      .join(", ")}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2.5 tabular-nums">
                {(() => {
                  const topSlice = simData.top_families.slice(0, 10);
                  const maxPicks = Math.max(
                    ...topSlice.map((f) => f.effective_picks),
                    1
                  );
                  return topSlice.map((fam) => {
                    const isBoosted =
                      (params.promo_family_multipliers?.[fam.family_id] ?? 1.0) >
                      1.0;
                    const pct = Math.max(
                      8,
                      Math.round((fam.effective_picks / maxPicks) * 100)
                    );
                    return (
                      <div
                        key={fam.family_id}
                        className={`rounded-lg border p-2.5 text-xs transition-colors ${
                          isBoosted
                            ? "bg-amber-50/70 border-amber-300"
                            : "bg-slate-50/70 border-slate-200/80"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 mb-1.5">
                          <span className="font-mono font-bold text-slate-900">
                            {fam.family_id}
                          </span>
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => triggerQuickPromo(fam.family_id)}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-colors ${
                              isBoosted
                                ? "bg-amber-600 text-white border-amber-700"
                                : "bg-white text-slate-600 border-slate-200 hover:border-slate-400"
                            }`}
                          >
                            {isBoosted ? "β=2× On" : "2× Boost"}
                          </button>
                        </div>
                        <div className="w-full h-1.5 bg-slate-200/80 rounded-full overflow-hidden mb-1">
                          <div
                            className={`h-full rounded-full ${
                              isBoosted ? "bg-amber-500" : "bg-cyan-600"
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {fam.effective_picks.toFixed(1)} eff. picks
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            </section>
          )}

          {/* Bottom Split: Supervisor Relocation Checklist + Barcode Quarantine */}
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* slotting_moves.csv */}
            <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200/90 shadow-sm p-4 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Aisle-Ordered Relocation Checklist (slotting_moves.csv)
                  </h3>
                  <p className="text-xs text-slate-500 tabular-nums">
                    Click any row to trace vector on floor map · Solver:{" "}
                    {(
                      simData.kpis_after.physarum_runtime_ms +
                      simData.kpis_after.allocator_runtime_ms
                    ).toFixed(1)}{" "}
                    ms
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {hasPendingOverrideChanges && (
                    <button
                      type="button"
                      onClick={() => setPendingRejected(new Set(serverRejectedSet))}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 border border-slate-200"
                    >
                      Reset
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={loading || !hasPendingOverrideChanges}
                    onClick={() =>
                      void onApplyOverrides(Array.from(pendingRejected))
                    }
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      hasPendingOverrideChanges
                        ? "bg-slate-900 text-white hover:bg-slate-800 shadow-sm"
                        : "bg-slate-100 text-slate-400 cursor-not-allowed"
                    }`}
                  >
                    Apply Overrides ({pendingRejected.size} rejected)
                  </button>
                  <button
                    type="button"
                    onClick={downloadMovesCsv}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                </div>
              </div>

              {/* Filter & Search Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200 text-[11px] font-medium">
                  {(
                    [
                      { id: "all", label: `All (${simData.moves.length})` },
                      { id: "swap", label: `Swaps (${swapCount})` },
                      { id: "single", label: `Single (${singleCount})` },
                      {
                        id: "rejected",
                        label: `Rejected (${pendingRejected.size})`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setMoveFilter(f.id)}
                      className={`px-2 py-1 rounded-md transition-colors ${
                        moveFilter === f.id
                          ? "bg-white text-slate-900 shadow-sm font-semibold"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-52">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={moveQuery}
                    onChange={(e) => setMoveQuery(e.target.value)}
                    placeholder="Filter SKU or slot…"
                    className="w-full pl-8 pr-2.5 py-1 rounded-lg border border-slate-200 text-xs bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                  />
                </div>
              </div>

              <div className="overflow-x-auto max-h-72 overflow-y-auto border border-slate-200/80 rounded-lg telemetry-scroll">
                <table className="w-full text-xs text-left tabular-nums">
                  <thead className="bg-slate-50 text-slate-600 sticky top-0 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-2.5">Approve</th>
                      <th className="py-2 px-2">Aisle</th>
                      <th className="py-2 px-2">Type</th>
                      <th className="py-2 px-2">SKU</th>
                      <th className="py-2 px-2">From → To</th>
                      <th className="py-2 px-2">Partner</th>
                      <th className="py-2 px-2 text-right">Net H-Gain</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredMoves.map((m) => {
                      const isRejected = pendingRejected.has(m.move_seq);
                      const isSelected = selectedMove?.move_seq === m.move_seq;
                      return (
                        <tr
                          key={m.move_seq}
                          onClick={() =>
                            setSelectedMove(isSelected ? null : m)
                          }
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? "bg-violet-50/90"
                              : isRejected
                              ? "bg-slate-50/70 opacity-55"
                              : "hover:bg-slate-50"
                          }`}
                        >
                          <td
                            className="py-1.5 px-2.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              aria-label={`Approve move ${m.move_seq} for ${m.sku_id}`}
                              checked={!isRejected}
                              onChange={() => handleToggleMoveReject(m.move_seq)}
                              className="accent-emerald-600 w-3.5 h-3.5 cursor-pointer"
                            />
                          </td>
                          <td className="py-1.5 px-2 font-mono font-semibold text-slate-700">
                            A{String(m.aisle_order).padStart(2, "0")}
                          </td>
                          <td className="py-1.5 px-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                m.action_type === "PAIRWISE_SWAP"
                                  ? "bg-cyan-50 text-cyan-800 border border-cyan-200/70"
                                  : "bg-emerald-50 text-emerald-700 border border-emerald-200/70"
                              }`}
                            >
                              {m.action_type === "PAIRWISE_SWAP"
                                ? "SWAP (2)"
                                : "MOVE (1)"}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 font-mono font-semibold text-slate-900">
                            {m.sku_id}
                          </td>
                          <td className="py-1.5 px-2 font-mono text-[11px] text-slate-700">
                            {m.from_slot_id} → {m.to_slot_id}
                          </td>
                          <td className="py-1.5 px-2 font-mono text-slate-600">
                            {m.swap_partner_sku_id ?? "—"}
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono text-emerald-700 font-semibold">
                            +{m.projected_horizon_saving.toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredMoves.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-500">
                          {simData.moves.length === 0
                            ? "No moves exceeded hysteresis threshold (λ + ε)."
                            : "No moves match current filter."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Supervisor Quarantine Queue */}
            <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm p-4 flex flex-col">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-600" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Barcode Quarantine Queue
                  </h3>
                </div>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                  Never Guessed
                </span>
              </div>
              <p className="text-xs text-slate-500 mb-2.5 tabular-nums">
                Deterministic join:{" "}
                <strong>
                  {simData.ingestion_summary.valid_order_lines.toLocaleString()}
                </strong>{" "}
                valid /{" "}
                {simData.ingestion_summary.total_order_lines.toLocaleString()}{" "}
                lines.
              </p>

              {/* Reason Filter Pills */}
              {quarantineReasons.length > 0 && (
                <div className="flex flex-wrap gap-1 mb-2.5">
                  <button
                    type="button"
                    onClick={() => setQuarantineReasonFilter("ALL")}
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                      quarantineReasonFilter === "ALL"
                        ? "bg-slate-900 text-white border-slate-900"
                        : "bg-slate-50 text-slate-600 border-slate-200"
                    }`}
                  >
                    Sample ({simData.ingestion_summary.quarantine_sample.length})
                  </button>
                  {quarantineReasons.map(([reason, count]) => (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => setQuarantineReasonFilter(reason)}
                      className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                        quarantineReasonFilter === reason
                          ? "bg-amber-600 text-white border-amber-700"
                          : "bg-amber-50 text-amber-900 border-amber-200"
                      }`}
                    >
                      {reason} ({count})
                    </button>
                  ))}
                </div>
              )}

              <div className="overflow-y-auto max-h-64 border border-slate-200/80 rounded-lg telemetry-scroll">
                <table className="w-full text-[11px] text-left tabular-nums">
                  <thead className="bg-amber-50/90 text-amber-950 sticky top-0 border-b border-amber-200/70">
                    <tr>
                      <th className="py-1.5 px-2">Order</th>
                      <th className="py-1.5 px-2">Raw SKU / Slot</th>
                      <th className="py-1.5 px-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredQuarantine.slice(0, 25).map((q) => (
                      <tr key={q.row_index} className="hover:bg-slate-50">
                        <td className="py-1.5 px-2 font-mono text-slate-800">
                          {q.order_id}
                        </td>
                        <td className="py-1.5 px-2 font-mono text-slate-600">
                          {q.raw_sku_id || "<empty>"} /{" "}
                          {q.raw_slot_id || "<empty>"}
                        </td>
                        <td className="py-1.5 px-2">
                          <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-mono text-[10px] font-medium">
                            {q.reason}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {filteredQuarantine.length === 0 && (
                      <tr>
                        <td colSpan={3} className="py-8 text-center text-slate-500">
                          Zero unresolved rows in this batch.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
