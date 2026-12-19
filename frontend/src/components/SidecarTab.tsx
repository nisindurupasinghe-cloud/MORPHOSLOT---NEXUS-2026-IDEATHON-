import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileCheck2,
  Flame,
  Play,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
  Warehouse,
  X,
} from "lucide-react";
import {
  BenchmarkResponse,
  LiveSimParams,
  LiveSimResponse,
  QuarantineTriageResponse,
  ShiftBriefResponse,
  SlottingMove,
  SurgeAlertsResponse,
  ToastMessage,
  UploadedCsvBundle,
} from "../types";
import {
  FAMILY_LABELS,
  formatBoostLabel,
  getMoveReason,
} from "../utils/managerLabels";
import { FacilitySetupModal } from "./FacilitySetupModal";
import { ShiftHandoverModal } from "./ShiftHandoverModal";
import { SupervisorCopilotBar } from "./SupervisorCopilotBar";
import { WarehouseMap } from "./WarehouseMap";

interface SidecarTabProps {
  simData: LiveSimResponse | null;
  benchmark?: BenchmarkResponse | null;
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
  onOpenSimulator?: () => void;
  onSimDataReplace?: (next: LiveSimResponse) => void;
  onNotify: (tone: ToastMessage["tone"], text: string) => void;
}

type WorkspaceTab = "moves" | "quarantine" | "families";

const ALL_FAMILIES = Array.from(
  { length: 25 },
  (_, i) => `F${String(i + 1).padStart(2, "0")}`
);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatWalkDeltaPct(reductionPct: number): string {
  const normalized = Math.abs(reductionPct) < 0.005 ? 0 : reductionPct;
  if (normalized === 0) return "0.00%";
  return normalized > 0
    ? `-${normalized.toFixed(2)}%`
    : `+${Math.abs(normalized).toFixed(2)}%`;
}

export const SidecarTab: React.FC<SidecarTabProps> = ({
  simData,
  benchmark = null,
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
  onOpenSimulator,
  onSimDataReplace,
  onNotify,
}) => {
  const [viewMode, setViewMode] = useState<"manager" | "engineer">("manager");
  const isManager = viewMode === "manager";
  const [facilityModalOpen, setFacilityModalOpen] = useState<boolean>(false);
  const [handoverModalOpen, setHandoverModalOpen] = useState<boolean>(false);
  const [shiftBrief, setShiftBrief] = useState<ShiftBriefResponse | null>(null);

  const [inputMode, setInputMode] = useState<"synthetic" | "csv">("synthetic");
  const [paramsOpen, setParamsOpen] = useState<boolean>(false);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>("moves");

  const workspaceSectionRef = useRef<HTMLElement | null>(null);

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
  const [lastSubmittedJson, setLastSubmittedJson] = useState<string>(() =>
    JSON.stringify(defaultParams)
  );
  const [triageData, setTriageData] = useState<QuarantineTriageResponse | null>(null);
  const [triageLoading, setTriageLoading] = useState<boolean>(false);
  const [triageApplying, setTriageApplying] = useState<boolean>(false);
  const [surgeData, setSurgeData] = useState<SurgeAlertsResponse | null>(null);
  const [surgeLoading, setSurgeLoading] = useState<boolean>(false);
  const budgetDebounceRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (budgetDebounceRef.current !== null) {
        window.clearTimeout(budgetDebounceRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!simData) return;
    setPendingRejected(
      new Set(simData.moves.filter((m) => !m.approved).map((m) => m.move_seq))
    );
    setQuarantineReasonFilter("ALL");
  }, [simData]);

  useEffect(() => {
    setTriageData(null);
    setSurgeData(null);
    setShiftBrief(null);
  }, [simData?.session_id]);

  const activePromoEntries = useMemo(
    () =>
      Object.entries(params.promo_family_multipliers ?? {})
        .filter(([, mult]) => mult > 1.0)
        .sort(([a], [b]) => a.localeCompare(b)),
    [params.promo_family_multipliers]
  );
  const activePromoCount = activePromoEntries.length;
  const selectedPromoMult =
    params.promo_family_multipliers?.[promoFamily] ?? 1.0;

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
    if (params.move_cadence !== defaultParams.move_cadence) count++;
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
    if (Object.values(params.promo_family_multipliers ?? {}).some((v) => v > 1.0)) count++;
    return count;
  }, [params, defaultParams]);

  const activePreset = useMemo(() => {
    if (inputMode === "csv") return "csv";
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
  }, [params, inputMode]);

  const applyPreset = (
    preset: "normal" | "surge30" | "blocked10" | "noisy15"
  ) => {
    setInputMode("synthetic");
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

  const handleMoveBudgetChange = (nextBudget: number) => {
    const next: LiveSimParams = { ...params, move_budget: nextBudget };
    onParamsChange(next);
    if (budgetDebounceRef.current !== null) {
      window.clearTimeout(budgetDebounceRef.current);
    }
    budgetDebounceRef.current = window.setTimeout(() => {
      setSelectedMove(null);
      setLastSubmittedJson(JSON.stringify(next));
      if (simData?.data_source === "USER_UPLOADED_CSV" && uploadedFiles) {
        void onUploadCsvs(uploadedFiles, next);
      } else {
        void onRunSim(next);
      }
    }, 300);
  };

  const handleCadenceChange = (nextCadence: LiveSimParams["move_cadence"]) => {
    const next: LiveSimParams = { ...params, move_cadence: nextCadence };
    setSelectedMove(null);
    onParamsChange(next);
    setLastSubmittedJson(JSON.stringify(next));
    if (simData?.data_source === "USER_UPLOADED_CSV" && uploadedFiles) {
      void onUploadCsvs(uploadedFiles, next);
    } else {
      void onRunSim(next);
    }
  };

  const handleUploadFromModal = async (files: UploadedCsvBundle) => {
    setSelectedMove(null);
    setLastSubmittedJson(JSON.stringify(params));
    await onUploadCsvs(files, params);
  };

  const handleJumpToQuarantine = () => {
    setWorkspaceTab("quarantine");
    workspaceSectionRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  const handlePromoFamilyChange = (nextFam: string) => {
    setPromoFamily(nextFam);
  };

  const handlePromoMultChange = (mult: number) => {
    const clamped = Math.max(1.0, Math.min(5.0, Number.isFinite(mult) ? mult : 1.0));
    const rounded = Math.round(clamped * 100) / 100;
    const nextPromos = { ...(params.promo_family_multipliers ?? {}) };
    if (rounded > 1.0) {
      nextPromos[promoFamily] = rounded;
    } else {
      delete nextPromos[promoFamily];
    }
    onParamsChange({ ...params, promo_family_multipliers: nextPromos });
  };

  const handleRemovePromo = (familyId: string) => {
    const nextPromos = { ...(params.promo_family_multipliers ?? {}) };
    delete nextPromos[familyId];
    onParamsChange({ ...params, promo_family_multipliers: nextPromos });
  };

  const handleClearPromos = () => {
    onParamsChange({ ...params, promo_family_multipliers: {} });
  };

  const triggerQuickPromo = (familyId: string, customMult?: number) => {
    const currentMult = params.promo_family_multipliers?.[familyId] ?? 1.0;
    const nextMult =
      customMult === undefined
        ? currentMult > 1.0
          ? 1.0
          : 2.0
        : currentMult > 1.0 && Math.abs(currentMult - customMult) < 0.05
        ? 1.0
        : customMult;
    const nextPromos = { ...(params.promo_family_multipliers ?? {}) };
    if (nextMult > 1.0) {
      nextPromos[familyId] = nextMult;
    } else {
      delete nextPromos[familyId];
    }
    setPromoFamily(familyId);
    const next: LiveSimParams = {
      ...params,
      promo_family_multipliers: nextPromos,
    };
    onParamsChange(next);
    setLastSubmittedJson(JSON.stringify(next));
    if (simData?.data_source === "USER_UPLOADED_CSV" && uploadedFiles) {
      void onUploadCsvs(uploadedFiles, next);
    } else {
      void onRunSim(next);
    }
  };

  const handleApplyCopilotParams = async (nextParams: LiveSimParams) => {
    const nextActiveEntries = Object.entries(
      nextParams.promo_family_multipliers ?? {}
    )
      .filter(([, mult]) => mult > 1.0)
      .sort(([a], [b]) => a.localeCompare(b));
    if (
      nextActiveEntries.length > 0 &&
      (nextParams.promo_family_multipliers?.[promoFamily] ?? 1.0) <= 1.0
    ) {
      setPromoFamily(nextActiveEntries[0][0]);
    }
    setSelectedMove(null);
    onParamsChange(nextParams);
    setLastSubmittedJson(JSON.stringify(nextParams));
    if (simData?.data_source === "USER_UPLOADED_CSV" && uploadedFiles) {
      await onUploadCsvs(uploadedFiles, nextParams);
    } else {
      await onRunSim(nextParams);
    }
  };

  const handleRunQuarantineTriage = async () => {
    if (!simData) return;
    setTriageLoading(true);
    try {
      const res = await fetch("/api/ai/quarantine-triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: simData.session_id, max_rows: 50 }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({ detail: res.statusText }));
        throw new Error(errBody.detail || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as QuarantineTriageResponse;
      setTriageData(data);
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Quarantine cross-reference failed"
      );
    } finally {
      setTriageLoading(false);
    }
  };

  const handleApproveExactQuarantine = async () => {
    if (!simData || !triageData) return;
    setTriageApplying(true);
    try {
      const res = await fetch("/api/ai/apply-quarantine-resolutions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          session_id: simData.session_id,
          approve_all_exact: true,
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({ detail: res.statusText }));
        throw new Error(errBody.detail || `HTTP ${res.status}`);
      }
      const nextSim = (await res.json()) as LiveSimResponse & {
        resolved_quarantine_rows?: number;
      };
      onSimDataReplace?.(nextSim);
      setTriageData(null);
      onNotify(
        "success",
        `Applied ${nextSim.resolved_quarantine_rows ?? 0} deterministic slot_master matches and re-ran solver`
      );
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Failed to apply quarantine matches"
      );
    } finally {
      setTriageApplying(false);
    }
  };

  const handleDetectSurges = async () => {
    if (!simData) return;
    setSurgeLoading(true);
    try {
      const res = await fetch(`/api/ai/surge-alerts/${simData.session_id}`);
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({ detail: res.statusText }));
        throw new Error(errBody.detail || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as SurgeAlertsResponse;
      setSurgeData(data);
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Surge detection failed"
      );
    } finally {
      setSurgeLoading(false);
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

  const triageByRowIndex = useMemo(() => {
    const map = new Map<number, QuarantineTriageResponse["items"][number]>();
    for (const item of triageData?.items ?? []) {
      map.set(item.row_index, item);
    }
    return map;
  }, [triageData]);

  const warningsKey = (simData?.master_warnings ?? []).join("|");
  const showWarnings =
    Boolean(simData?.master_warnings?.length) &&
    dismissedWarningsKey !== warningsKey;

  const swapCount =
    simData?.moves.filter((m) => m.action_type === "PAIRWISE_SWAP").length ?? 0;
  const singleCount =
    simData?.moves.filter((m) => m.action_type === "SINGLE_MOVE").length ?? 0;

  const cadenceLabel =
    params.move_cadence === "weekly"
      ? "Weekly Shift Plan"
      : params.move_cadence === "twice_weekly"
      ? "2× Weekly Shift Plan"
      : "Nightly Shift Plan";

  const reasonPillClasses = (tone: "sky" | "teal" | "amber" | "zinc") => {
    if (tone === "sky") return "bg-sky-50 text-sky-800 border-sky-200";
    if (tone === "teal") return "bg-teal-50 text-teal-800 border-teal-200";
    if (tone === "amber") return "bg-amber-50 text-amber-900 border-amber-200";
    return "bg-zinc-100 text-zinc-700 border-zinc-200";
  };

  return (
    <div className="space-y-6">
      {/* Top View Mode Bar + Manager / Engineer Controls */}
      <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* High-contrast 2-pill Manager / Engineer Switch */}
          <div
            role="group"
            aria-label="Interface view mode"
            className="inline-flex items-center rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-xs font-semibold shrink-0"
          >
            <button
              type="button"
              aria-pressed={isManager}
              onClick={() => setViewMode("manager")}
              className={`px-3 py-1.5 rounded-[5px] transition-colors ${
                isManager
                  ? "bg-zinc-900 text-white shadow-sm"
                  : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              Manager View
            </button>
            <button
              type="button"
              aria-pressed={!isManager}
              onClick={() => setViewMode("engineer")}
              className={`px-3 py-1.5 rounded-[5px] transition-colors ${
                !isManager
                  ? "bg-zinc-900 text-white shadow-sm"
                  : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              Engineer / Audit View
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 ml-auto">
            {isManager && (
              <span className="text-xs text-zinc-500 hidden sm:inline">
                {simData?.data_source === "USER_UPLOADED_CSV"
                  ? `Custom Facility (WMS CSV) · ${cadenceLabel}`
                  : `Active Facility · ${params.num_skus.toLocaleString()} SKUs · ${cadenceLabel}`}
              </span>
            )}
            <button
              type="button"
              disabled={surgeLoading || !simData}
              onClick={() => void handleDetectSurges()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-50 text-zinc-700 transition-colors"
            >
              {surgeLoading ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-teal-700" />
              ) : (
                <Activity className="w-3.5 h-3.5 text-teal-700" />
              )}
              Check Early Surges
              {surgeData && surgeData.alerts.length > 0 && (
                <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                  {surgeData.alerts.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setFacilityModalOpen(true)}
              className={
                isManager
                  ? "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white shadow-sm transition-colors"
                  : "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 transition-colors"
              }
            >
              <Warehouse
                className={isManager ? "w-3.5 h-3.5" : "w-3.5 h-3.5 text-teal-700"}
              />
              Facility Setup
            </button>
          </div>
        </div>

        {/* Engineer / Audit View Full Controls */}
        {!isManager && (
          <div className="pt-3 border-t border-zinc-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Scenario / Input Segmented Switch */}
              <div
                role="group"
                aria-label="Scenario or data input"
                className="inline-flex flex-wrap items-center rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-xs font-medium"
              >
                {(
                  [
                    { id: "normal", label: "Normal" },
                    { id: "surge30", label: "+30% Surge" },
                    { id: "blocked10", label: "Blocked A10" },
                    { id: "noisy15", label: "15% Bad Barcodes" },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPreset(p.id)}
                    className={`px-2.5 py-1.5 rounded-[5px] transition-colors ${
                      activePreset === p.id
                        ? "bg-zinc-900 text-white font-semibold shadow-sm"
                        : "text-zinc-600 hover:text-zinc-900"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setInputMode("csv")}
                  className={`px-2.5 py-1.5 rounded-[5px] inline-flex items-center gap-1.5 transition-colors ${
                    inputMode === "csv"
                      ? "bg-zinc-900 text-white font-semibold shadow-sm"
                      : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload CSV
                </button>
              </div>

              {/* Budget + Parameters Drawer Toggle + Run CTA */}
              <div className="flex flex-wrap items-center gap-2.5 ml-auto">
                <div className="flex items-center gap-2 bg-zinc-50 border border-zinc-200 rounded-md px-2.5 py-1.5 text-xs">
                  <span className="font-medium text-zinc-600 whitespace-nowrap">
                    Move Budget
                  </span>
                  <input
                    type="range"
                    aria-label="Nightly move budget M"
                    min={5}
                    max={60}
                    value={params.move_budget}
                    onChange={(e) => handleMoveBudgetChange(Number(e.target.value))}
                    className="morpho-slider w-20 sm:w-24"
                  />
                  <span className="font-mono font-bold text-zinc-900 w-6 text-right tabular-nums">
                    {params.move_budget}
                  </span>
                </div>

                <button
                  type="button"
                  aria-expanded={paramsOpen}
                  onClick={() => setParamsOpen((o) => !o)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-semibold border transition-colors ${
                    paramsOpen
                      ? "bg-zinc-900 text-white border-zinc-900"
                      : "bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50"
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Parameters
                  {nonDefaultCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded bg-teal-700 text-white text-[10px] font-mono">
                      {nonDefaultCount}
                    </span>
                  )}
                  {paramsOpen ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>

                {inputMode === "synthetic" && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      if (budgetDebounceRef.current !== null) {
                        window.clearTimeout(budgetDebounceRef.current);
                      }
                      setSelectedMove(null);
                      setLastSubmittedJson(JSON.stringify(params));
                      void onRunSim(params);
                    }}
                    className="relative inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-md bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold shadow-sm transition-colors"
                  >
                    {loading ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    Run Cycle
                    {hasPendingParamChanges && !loading && (
                      <span
                        title="Parameters modified since last run"
                        className="w-2 h-2 rounded-full bg-amber-300 ring-2 ring-teal-800"
                      />
                    )}
                  </button>
                )}
              </div>
            </div>

            <p className="text-[11px] text-zinc-500">
              {simData?.data_source === "USER_UPLOADED_CSV"
                ? `Uploaded WMS CSV snapshot (Night ${simData.target_night}). See Benchmarks for Seed 42 multi-night post-flip averages and 30-seed paired medians.`
                : `Single-night snapshot (Night ${simData?.target_night ?? params.target_night}, Seed ${params.seed}). See Benchmarks for Seed 42 multi-night post-flip averages and 30-seed paired medians.`}
            </p>
          </div>
        )}

        {/* Unified blocked-aisle status note (Manager + Engineer views) */}
        {params.blocked_aisles.length > 0 && (
          <div
            className={`rounded-md bg-amber-50/80 border border-amber-200 px-3 py-2 text-amber-950 ${
              isManager ? "text-xs" : "text-[11px]"
            }`}
          >
            {(() => {
              const blockedLabel = params.blocked_aisles
                .map((a) => `A${String(a).padStart(2, "0")}`)
                .join(", ");
              if (isManager) {
                return `Blocked aisles active (${blockedLabel}): pick routes and relocations automatically route around blocked aisles. Because the layout has not yet adapted on the blocked night itself, distance improvements appear over the following nights.`;
              }
              const sortedBlocked = [...params.blocked_aisles].sort((a, b) => a - b);
              const matchedBlockedScenario = benchmark?.stress_suite?.scenarios.find((s) => {
                const b = [...s.input_summary.blocked_aisles].sort((x, y) => x - y);
                return (
                  b.length === sortedBlocked.length &&
                  b.every((aisle, idx) => aisle === sortedBlocked[idx])
                );
              });
              const liveDeltaSuffix =
                !loading && simData && !hasPendingParamChanges
                  ? ` (${formatWalkDeltaPct(
                      simData.kpis_after.distance_reduction_vs_before_pct
                    )} vs ABC / ${formatWalkDeltaPct(
                      simData.kpis_after.distance_reduction_vs_coi_pct
                    )} vs COI)`
                  : "";
              const benchNote = matchedBlockedScenario
                ? ` (${formatWalkDeltaPct(
                    matchedBlockedScenario.delta_vs_static_pct
                  )} vs ABC in Seed 42 ${blockedLabel} benchmark; see Benchmarks)`
                : " (see Benchmarks)";
              return `Blocked aisles active (${blockedLabel}): pick routes and relocations route around blocked aisles. On the blocked night itself, the layout has not yet adapted to the sudden obstruction${liveDeltaSuffix}; recovery gains appear over the following nights${benchNote}.`;
            })()}
          </div>
        )}

        {/* Collapsible Parameters Drawer (Engineer View only) */}
        {!isManager && paramsOpen && (
          <div className="pt-3 border-t border-zinc-100 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            {/* Group 1: Schedule, Scale & Promo */}
            <div className="rounded-md bg-zinc-50/80 border border-zinc-200 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-zinc-800 uppercase tracking-wider text-[10px]">
                  Schedule, Demand &amp; Promo Pre-Warm
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (budgetDebounceRef.current !== null) {
                      window.clearTimeout(budgetDebounceRef.current);
                    }
                    onParamsChange(defaultParams);
                    setPromoFamily("F06");
                    setSelectedMove(null);
                    setLastSubmittedJson(JSON.stringify(defaultParams));
                    if (simData?.data_source === "USER_UPLOADED_CSV" && uploadedFiles) {
                      void onUploadCsvs(uploadedFiles, defaultParams);
                    } else {
                      void onRunSim(defaultParams);
                    }
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-900"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset Defaults
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="flex flex-col gap-1">
                  <span className="text-zinc-600 font-medium">Cadence</span>
                  <div className="inline-flex rounded-md bg-white p-0.5 border border-zinc-300 text-[11px] font-semibold">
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
                        className={`flex-1 py-1 rounded-[4px] transition-colors ${
                          params.move_cadence === c.id
                            ? "bg-zinc-900 text-white"
                            : "text-zinc-600 hover:text-zinc-900"
                        }`}
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-zinc-600 font-medium">SKU Scale</span>
                  <select
                    value={params.num_skus}
                    onChange={(e) =>
                      onParamsChange({ ...params, num_skus: Number(e.target.value) })
                    }
                    className="border border-zinc-300 rounded-md px-2 py-1.5 bg-white font-medium"
                  >
                    <option value={1000}>1,000 (Fast)</option>
                    <option value={4000}>4,000 (Full)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-zinc-600 font-medium">Random Seed</span>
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
                    className="border border-zinc-300 rounded-md px-2 py-1 bg-white font-mono tabular-nums"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-zinc-600 font-medium tabular-nums">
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
                  <span className="text-zinc-600 font-medium tabular-nums">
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
                    className="morpho-slider mt-1.5"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-zinc-600 font-medium tabular-nums">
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
                    className="morpho-slider mt-1.5"
                  />
                </label>

                <div className="flex flex-col gap-1 col-span-2 sm:col-span-3">
                  <span className="text-zinc-600 font-medium tabular-nums">
                    Promo Family Forecast Boost ({promoFamily} · β={selectedPromoMult.toFixed(1)}×
                    {activePromoCount > 0 ? ` · ${activePromoCount} active` : ""})
                  </span>
                  <div className="flex gap-2">
                    <select
                      aria-label="Promo family"
                      value={promoFamily}
                      onChange={(e) => handlePromoFamilyChange(e.target.value)}
                      className="border border-zinc-300 rounded-md px-2 py-1 bg-white font-mono flex-1 min-w-0"
                    >
                      {ALL_FAMILIES.map((f) => {
                        const boost = params.promo_family_multipliers?.[f] ?? 1.0;
                        return (
                          <option key={f} value={f}>
                            {f}
                            {topFamilySet.has(f) ? " (Top)" : ""}
                            {boost > 1.0 ? ` · β=${boost}×` : ""}
                          </option>
                        );
                      })}
                    </select>
                    <input
                      type="number"
                      aria-label="Promo multiplier beta"
                      min={1}
                      max={5}
                      step={0.5}
                      value={selectedPromoMult}
                      onChange={(e) =>
                        handlePromoMultChange(Number(e.target.value))
                      }
                      className="border border-zinc-300 rounded-md px-2 py-1 bg-white w-20 font-mono tabular-nums"
                    />
                  </div>
                  {activePromoEntries.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {activePromoEntries.map(([fid, mult]) => (
                        <span
                          key={fid}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-mono text-[10.5px] ${
                            fid === promoFamily
                              ? "bg-amber-100 border-amber-400 text-amber-950 font-semibold"
                              : "bg-amber-50 border-amber-200 text-amber-900"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setPromoFamily(fid)}
                            className="hover:underline"
                          >
                            {fid} · β={mult}×
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove promo boost for ${fid}`}
                            onClick={() => handleRemovePromo(fid)}
                            className="text-amber-700 hover:text-amber-950"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                      {activePromoEntries.length > 1 && (
                        <button
                          type="button"
                          onClick={handleClearPromos}
                          className="text-[10.5px] font-medium text-zinc-500 hover:text-zinc-900 underline ml-1"
                        >
                          Clear all
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Group 2: Physarum & Hysteresis */}
            <div className="rounded-md bg-zinc-50/80 border border-zinc-200 p-3.5 space-y-3">
              <div className="font-semibold text-zinc-800 uppercase tracking-wider text-[10px]">
                Physarum Conductance &amp; Horizon Hysteresis
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-zinc-600 font-medium tabular-nums">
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
                  <span className="text-zinc-600 font-medium tabular-nums">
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
                  <span className="text-zinc-600 font-medium tabular-nums">
                    Sensitivity γ ({params.gamma.toFixed(2)})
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
                  <span className="text-zinc-600 font-medium tabular-nums">
                    Traffic κ ({params.kappa.toFixed(2)})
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
                  <span className="text-zinc-600 font-medium tabular-nums">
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
                  <span className="text-zinc-600 font-medium tabular-nums">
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

        {/* CSV Upload Mode Panel (Engineer View only; Manager uses Facility Setup modal) */}
        {!isManager && inputMode === "csv" && (
          <div className="pt-3 border-t border-zinc-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-zinc-600">
                Upload legacy WMS CSV exports (current Budget M &amp; Parameters apply) or download sample tables:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {(["sku_master", "slot_master", "order_lines"] as const).map(
                  (t) => (
                    <a
                      key={t}
                      href={`/api/sample-csv/${t}?seed=42&num_skus=800`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-mono text-[11px] font-medium transition-colors"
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
                      ? "border-teal-600 bg-teal-50/40"
                      : slot.file
                      ? "border-teal-600/40 bg-teal-50/30"
                      : "border-zinc-300 bg-zinc-50 hover:border-zinc-400"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-semibold text-zinc-800">
                      {slot.title}
                    </span>
                    {slot.file && (
                      <FileCheck2 className="w-4 h-4 text-teal-700 shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate">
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
                  className="w-full h-full min-h-[56px] py-2.5 px-3 rounded-md bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-semibold inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors"
                >
                  {loading ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  {loading ? "Running Solver…" : "Ingest & Optimize"}
                </button>
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-red-700" />
            <span>{error}</span>
          </div>
        )}
      </section>

      {/* Bounded Supervisor Copilot / Shift Assistant (Gemini API + Offline Fallback) */}
      <SupervisorCopilotBar
        params={params}
        simData={simData}
        loading={loading}
        managerMode={isManager}
        brief={shiftBrief}
        onBriefChange={setShiftBrief}
        onApplyProposedParams={handleApplyCopilotParams}
        onNotify={onNotify}
      />

      {/* Early-Surge Alert Banner (Manager + Engineer views) */}
      {surgeData && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)] ${
            surgeData.alerts.length > 0
              ? "bg-amber-50/80 border-amber-200 text-amber-950"
              : "bg-teal-50/60 border-teal-200 text-teal-950"
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <Activity
              className={`w-4 h-4 shrink-0 ${
                surgeData.alerts.length > 0 ? "text-amber-700" : "text-teal-700"
              }`}
            />
            {surgeData.alerts.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">
                  {isManager
                    ? "Early Surge Alert:"
                    : "Early Surge Alerts (z-score / EWMA):"}
                </span>
                {surgeData.alerts.map((al) => (
                  <span
                    key={al.family_id}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white border border-amber-200 text-[11px]"
                  >
                    {isManager ? (
                      <>
                        <span className="font-semibold text-zinc-900">
                          {al.family_label}
                        </span>
                        <span className="text-amber-800 font-semibold">
                          (+{al.pct_change.toFixed(0)}%)
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="font-semibold text-zinc-900">
                          <span className="font-mono">{al.family_id}</span> ·{" "}
                          {al.family_label}
                        </span>
                        <span className="text-amber-800 font-mono font-semibold">
                          (z={al.z_score.toFixed(2)} · +{al.pct_change.toFixed(0)}%)
                        </span>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() =>
                        triggerQuickPromo(al.family_id, al.suggested_beta)
                      }
                      className="ml-0.5 px-1.5 py-0.2 rounded bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-[10px] font-semibold"
                    >
                      {al.already_boosted
                        ? "Boosted"
                        : isManager
                        ? `Boost +${Math.round((al.suggested_beta - 1) * 100)}%`
                        : `Pre-Warm β=${al.suggested_beta.toFixed(1)}×`}
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <span className="font-medium">
                {isManager
                  ? "No unusual demand surges detected tonight."
                  : surgeData.note}
              </span>
            )}
          </div>
          <button
            type="button"
            aria-label="Dismiss surge alert"
            onClick={() => setSurgeData(null)}
            className="text-zinc-500 hover:text-zinc-900 p-0.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Master Warnings Banner */}
      {showWarnings && simData && (
        <div className="rounded-lg border border-zinc-200 border-l-4 border-l-amber-700 bg-white px-4 py-3 text-xs text-zinc-800 flex items-start justify-between gap-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold mb-0.5">
                WMS Master Data Normalization Warnings ({simData.master_warnings.length})
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-zinc-600">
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
            className="text-zinc-500 hover:text-zinc-900 p-0.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Initial Loading Skeleton */}
      {!simData && !error && (
        <div className="space-y-5">
          <div className="rounded-lg border border-zinc-200 bg-white px-4 py-3 flex items-center gap-2.5 text-xs text-zinc-700 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <RefreshCw className="w-4 h-4 animate-spin text-teal-700 shrink-0" />
            <span>
              Loading warehouse model &amp; Kirchhoff flow field…{" "}
              <span className="text-zinc-400">(initial cold start takes ~3s)</span>
            </span>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 animate-pulse">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="h-24 rounded-lg bg-white border border-zinc-200 p-4 space-y-2"
              >
                <div className="h-3 w-24 bg-zinc-200 rounded" />
                <div className="h-6 w-20 bg-zinc-200 rounded" />
                <div className="h-2.5 w-28 bg-zinc-100 rounded" />
              </div>
            ))}
          </div>
          <div className="h-[460px] rounded-lg bg-[#12151B] border border-zinc-800 animate-pulse" />
        </div>
      )}

      {/* Main Telemetry & Interactive Map */}
      {simData && (
        <>
          {/* Scope Reconciliation Subtitle (Engineer View only) */}
          {!isManager && (
            <div className="text-[11px] text-zinc-500 flex flex-wrap items-center justify-between gap-2 px-0.5 tabular-nums">
              <span>
                {simData.data_source === "USER_UPLOADED_CSV"
                  ? `Uploaded WMS CSV · Night ${simData.target_night} (1 cycle · M = ${simData.kpis_after.move_budget})`
                  : `Single-night snapshot · Seed ${params.seed} · ${params.num_skus.toLocaleString()} SKUs · Night ${simData.target_night} (${params.orders_per_night} ord/n · 1 cycle · M = ${simData.kpis_after.move_budget})`}
              </span>
              <span className="text-zinc-400">
                Full 30-seed paired averages in Benchmarks
              </span>
            </div>
          )}

          {/* KPI Cards: 3 Simple Floor Cards in Manager View, 4 Technical Cards in Engineer View */}
          {isManager ? (
            <section
              aria-label="Shift summary metrics"
              className="grid grid-cols-1 md:grid-cols-3 gap-4 tabular-nums"
            >
              {/* Card 1: Expected Walk Savings */}
              <div className="bg-white rounded-lg border border-zinc-200 p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between">
                <div className="text-xs font-medium text-zinc-500">
                  Expected Walk Savings
                </div>
                <div className="flex items-baseline justify-between gap-2 mt-1.5">
                  <span
                    className={`text-2xl font-bold ${
                      Math.abs(simData.kpis_after.distance_reduction_vs_before_pct) < 0.005
                        ? "text-zinc-900"
                        : simData.kpis_after.distance_reduction_vs_before_pct > 0
                        ? "text-teal-800"
                        : "text-red-700"
                    }`}
                  >
                    {Math.abs(simData.kpis_after.distance_reduction_vs_before_pct) < 0.005
                      ? "0.0% change"
                      : formatWalkDeltaPct(
                          simData.kpis_after.distance_reduction_vs_before_pct
                        )}
                  </span>
                </div>
                <div className="text-[11px] text-zinc-500 mt-1.5">
                  Avg {simData.kpis_after.mean_pick_distance_m.toFixed(1)} m walk per order
                </div>
              </div>

              {/* Card 2: Relocation Cap + Quick Presets */}
              <div className="bg-white rounded-lg border border-zinc-200 p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-500">
                    Relocation Cap
                  </span>
                  <div className="inline-flex rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-[10.5px] font-semibold">
                    {(
                      [
                        { value: 15, label: "Light 15" },
                        { value: 25, label: "Normal 25" },
                        { value: 50, label: "Heavy 50" },
                      ] as const
                    ).map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => handleMoveBudgetChange(preset.value)}
                        className={`px-2 py-0.5 rounded-[4px] transition-colors ${
                          params.move_budget === preset.value
                            ? "bg-zinc-900 text-white shadow-sm"
                            : "text-zinc-600 hover:text-zinc-900"
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="text-2xl font-bold text-zinc-900">
                  {simData.kpis_after.moves_used}{" "}
                  <span className="text-sm font-medium text-zinc-400">
                    / {simData.kpis_after.move_budget}
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="w-full h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-teal-700 rounded-full transition-all"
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
                  <div className="text-[11px] text-zinc-500">
                    {swapCount} {swapCount === 1 ? "swap" : "swaps"} · {singleCount}{" "}
                    {singleCount === 1 ? "single move" : "single moves"}
                  </div>
                </div>
              </div>

              {/* Card 3: Safety & Perishables */}
              <div className="bg-white rounded-lg border border-zinc-200 p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between">
                <div className="text-xs font-medium text-zinc-500">
                  Safety &amp; Perishables
                </div>
                <div
                  className={`text-2xl font-bold mt-1.5 inline-flex items-center gap-1.5 ${
                    simData.kpis_after.zone_violations === 0
                      ? "text-teal-800"
                      : "text-red-700"
                  }`}
                >
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  {simData.kpis_after.zone_violations} Zone{" "}
                  {simData.kpis_after.zone_violations === 1
                    ? "Violation"
                    : "Violations"}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 mt-1.5 text-[11px]">
                  <span className="text-zinc-500">
                    {simData.kpis_after.perishable_golden_share_pct.toFixed(0)}% perishables in front bays
                  </span>
                  <button
                    type="button"
                    onClick={handleJumpToQuarantine}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-semibold transition-colors"
                  >
                    <ShieldAlert className="w-3 h-3 text-amber-700" />
                    {simData.ingestion_summary.quarantined_rows} bad barcodes held
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <section
              aria-label="Key performance indicators"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums"
            >
              {/* 1. Mean Pick Distance */}
              <div className="bg-white rounded-lg border border-zinc-200 p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between">
                <div className="text-xs font-medium text-zinc-500">
                  KPI 1 · Mean Pick Walk / Order
                </div>
                <div className="flex items-baseline justify-between gap-2 mt-1.5">
                  <span className="text-2xl font-bold text-zinc-900">
                    {simData.kpis_after.mean_pick_distance_m.toFixed(1)} m
                  </span>
                  <span
                    className={`text-xs font-mono font-semibold px-2 py-0.5 rounded ${
                      Math.abs(simData.kpis_after.distance_reduction_vs_before_pct) < 0.005
                        ? "bg-zinc-100 text-zinc-700"
                        : simData.kpis_after.distance_reduction_vs_before_pct > 0
                        ? "bg-teal-50 text-teal-800"
                        : "bg-red-50 text-red-800"
                    }`}
                  >
                    {formatWalkDeltaPct(
                      simData.kpis_after.distance_reduction_vs_before_pct
                    )}
                  </span>
                </div>
                <div className="text-[11px] text-zinc-500 mt-1.5">
                  vs COI ({simData.baseline_coi.mean_pick_distance_m.toFixed(1)} m):{" "}
                  <strong className="font-mono text-zinc-800">
                    {formatWalkDeltaPct(
                      simData.kpis_after.distance_reduction_vs_coi_pct
                    )}
                  </strong>
                </div>
              </div>

              {/* 2. Relocation Budget */}
              <div className="bg-white rounded-lg border border-zinc-200 p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
                  <span>KPI 2 · Nightly Move Budget</span>
                  <span
                    className={`font-semibold px-1.5 py-0.2 rounded text-[10px] ${
                      loading && params.move_budget !== simData.kpis_after.move_budget
                        ? "bg-amber-50 text-amber-800"
                        : simData.kpis_after.budget_compliance
                        ? "bg-zinc-100 text-teal-800"
                        : "bg-red-50 text-red-800"
                    }`}
                  >
                    {loading && params.move_budget !== simData.kpis_after.move_budget
                      ? "Updating…"
                      : simData.kpis_after.budget_compliance
                      ? "Compliant"
                      : "Over Cap"}
                  </span>
                </div>
                <div className="text-2xl font-bold text-zinc-900 mt-1.5">
                  {simData.kpis_after.moves_used}{" "}
                  <span className="text-sm font-medium text-zinc-400">
                    / {simData.kpis_after.move_budget}
                  </span>
                </div>
                <div className="mt-2 space-y-1">
                  <div className="w-full h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-teal-700 rounded-full transition-all"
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
                  <div className="text-[11px] text-zinc-500">
                    {swapCount} {swapCount === 1 ? "swap" : "swaps"} · {singleCount}{" "}
                    {singleCount === 1 ? "single move" : "single moves"}
                  </div>
                </div>
              </div>

              {/* 3. Perishable Golden-Zone */}
              <div className="bg-white rounded-lg border border-zinc-200 p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between">
                <div className="text-xs font-medium text-zinc-500">
                  KPI 3 · Perishable Golden-Zone Share
                </div>
                <div className="flex items-baseline justify-between gap-2 mt-1.5">
                  <span className="text-2xl font-bold text-zinc-900">
                    {simData.kpis_after.perishable_golden_share_pct.toFixed(1)}%
                  </span>
                  {(() => {
                    const diff =
                      simData.kpis_after.perishable_golden_share_pct -
                      simData.kpis_before.perishable_golden_share_pct;
                    return (
                      <span
                        className={`text-xs font-mono font-semibold px-2 py-0.5 rounded ${
                          diff >= 0
                            ? "bg-teal-50 text-teal-800"
                            : "bg-amber-50 text-amber-800"
                        }`}
                      >
                        {diff >= 0 ? "+" : ""}
                        {diff.toFixed(1)} pp
                      </span>
                    );
                  })()}
                </div>
                <div className="text-[11px] text-zinc-500 mt-1.5">
                  Before slotting: {simData.kpis_before.perishable_golden_share_pct.toFixed(1)}%
                </div>
              </div>

              {/* 4. Zone Safety & Data Hygiene */}
              <div className="bg-white rounded-lg border border-zinc-200 p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between">
                <div className="text-xs font-medium text-zinc-500">
                  Zone Safety &amp; Data Hygiene
                </div>
                <div
                  className={`text-2xl font-bold mt-1.5 inline-flex items-center gap-1.5 ${
                    simData.kpis_after.zone_violations === 0
                      ? "text-teal-800"
                      : "text-red-700"
                  }`}
                >
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  {simData.kpis_after.zone_violations}{" "}
                  {simData.kpis_after.zone_violations === 1
                    ? "violation"
                    : "violations"}
                </div>
                <div className="text-[11px] text-zinc-500 mt-1.5">
                  {simData.ingestion_summary.quarantined_rows} bad barcodes held (
                  {(simData.ingestion_summary.unresolved_rate * 100).toFixed(1)}%)
                </div>
              </div>
            </section>
          )}

          {/* 2D Interactive Warehouse Floor Map + Compact Diagnostics Strip */}
          <div className="space-y-2">
            <WarehouseMap
              nodes={simData.graph_nodes}
              edges={simData.graph_edges}
              moves={simData.moves}
              selectedMove={selectedMove}
              blockedAisles={params.blocked_aisles}
              loading={loading}
              managerMode={isManager}
              onToggleBlockedAisle={onToggleBlockedAisle}
              onOpenSimulator={onOpenSimulator}
            />
            {!isManager && (
              <div className="bg-white rounded-lg border border-zinc-200 px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-[11px] text-zinc-500 tabular-nums">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                  <span>
                    KPI 4 · Aisle Traffic Gini:{" "}
                    <strong className="font-mono text-zinc-900">
                      {simData.kpis_after.aisle_traffic_gini.toFixed(3)}
                    </strong>{" "}
                    (COI {simData.baseline_coi.aisle_traffic_gini.toFixed(3)})
                  </span>
                  <span>
                    Kirchhoff Flow Error:{" "}
                    <strong className="font-mono text-zinc-900">
                      {simData.kpis_after.flow_conservation_error.toExponential(1)}
                    </strong>
                  </span>
                  <span>
                    Spearman ρ:{" "}
                    <strong className="font-mono text-zinc-900">
                      {simData.kpis_after.spearman_cl_vs_static.toFixed(3)}
                    </strong>
                  </span>
                </div>
                <div className="flex items-center gap-4 font-mono">
                  <span>Night {simData.target_night}</span>
                  <span>
                    Solver{" "}
                    {(
                      simData.kpis_after.physarum_runtime_ms +
                      simData.kpis_after.allocator_runtime_ms
                    ).toFixed(1)}{" "}
                    ms
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Single Tabbed Action Workspace */}
          <section
            ref={workspaceSectionRef}
            className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden"
          >
            {/* Workspace Sub-Tabs */}
            <div className="px-4 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3 bg-zinc-50/50">
              <div role="tablist" className="flex items-center gap-1 overflow-x-auto">
                <button
                  type="button"
                  role="tab"
                  aria-selected={workspaceTab === "moves"}
                  onClick={() => setWorkspaceTab("moves")}
                  className={`px-3 py-3 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors ${
                    workspaceTab === "moves"
                      ? "border-teal-700 text-zinc-900"
                      : "border-transparent text-zinc-500 hover:text-zinc-900"
                  }`}
                >
                  {isManager
                    ? `Tonight's Relocation Checklist (${simData.moves.length})`
                    : `Relocation Checklist (${simData.moves.length})`}
                  {hasPendingOverrideChanges && (
                    <span className="ml-1.5 px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 text-[10px]">
                      Modified
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={workspaceTab === "quarantine"}
                  onClick={() => setWorkspaceTab("quarantine")}
                  className={`px-3 py-3 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors inline-flex items-center gap-1.5 ${
                    workspaceTab === "quarantine"
                      ? "border-teal-700 text-zinc-900"
                      : "border-transparent text-zinc-500 hover:text-zinc-900"
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
                  {isManager
                    ? `Bad Barcode Queue (${simData.ingestion_summary.quarantined_rows})`
                    : `Quarantine Queue (${simData.ingestion_summary.quarantined_rows})`}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={workspaceTab === "families"}
                  onClick={() => setWorkspaceTab("families")}
                  className={`px-3 py-3 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors inline-flex items-center gap-1.5 ${
                    workspaceTab === "families"
                      ? "border-teal-700 text-zinc-900"
                      : "border-transparent text-zinc-500 hover:text-zinc-900"
                  }`}
                >
                  {isManager
                    ? "Product Demand & Rush Boosts"
                    : "Demand Families & Promo Boost"}
                  {activePromoCount > 0 && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 text-[10px]">
                      <Flame className="w-3 h-3" />
                      {activePromoCount}
                    </span>
                  )}
                </button>
              </div>

              {workspaceTab === "moves" && (
                <div className="flex flex-wrap items-center gap-2 py-2">
                  {hasPendingOverrideChanges && (
                    <button
                      type="button"
                      onClick={() => setPendingRejected(new Set(serverRejectedSet))}
                      className="px-2.5 py-1 rounded-md text-xs font-medium text-zinc-600 hover:bg-zinc-100 border border-zinc-200 bg-white"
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
                    className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                      hasPendingOverrideChanges
                        ? "bg-zinc-900 text-white hover:bg-zinc-800"
                        : "bg-zinc-100 text-zinc-400 cursor-not-allowed"
                    }`}
                  >
                    {isManager
                      ? `Save Exclusions (${pendingRejected.size} skipped)`
                      : `Apply Overrides (${pendingRejected.size} rejected)`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setHandoverModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-white text-zinc-800 border border-zinc-200 hover:bg-zinc-50"
                  >
                    <Printer className="w-3.5 h-3.5 text-teal-700" />
                    Print / Copy Shift Handover
                  </button>
                  <button
                    type="button"
                    onClick={downloadMovesCsv}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-white text-teal-800 border border-zinc-200 hover:bg-zinc-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                </div>
              )}
            </div>

            {/* Tab 1: Relocation Checklist */}
            {workspaceTab === "moves" && (
              <div className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-[11px] font-medium">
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
                        className={`px-2 py-1 rounded-[5px] transition-colors ${
                          moveFilter === f.id
                            ? "bg-white text-zinc-900 shadow-sm font-semibold"
                            : "text-zinc-600 hover:text-zinc-900"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="hidden md:inline text-[11px] text-zinc-500">
                      Click any row to trace move on the floor map
                    </span>
                    <div className="relative w-full sm:w-52">
                      <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={moveQuery}
                        onChange={(e) => setMoveQuery(e.target.value)}
                        placeholder="Filter SKU or slot…"
                        className="w-full pl-8 pr-2.5 py-1 rounded-md border border-zinc-200 text-xs bg-zinc-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                      />
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto max-h-72 overflow-y-auto border border-zinc-200 rounded-md telemetry-scroll">
                  <table className="w-full text-xs text-left tabular-nums">
                    <thead className="bg-zinc-50 text-zinc-600 sticky top-0 border-b border-zinc-200">
                      <tr>
                        <th className="py-2 px-2.5">Approve</th>
                        <th className="py-2 px-2">Aisle</th>
                        <th className="py-2 px-2">Type</th>
                        <th className="py-2 px-2">SKU</th>
                        <th className="py-2 px-2">Zone / Wt</th>
                        <th className="py-2 px-2">From → To</th>
                        <th className="py-2 px-2">Partner</th>
                        <th className="py-2 px-2 text-right">
                          {isManager ? "Reason" : "Net H-Gain"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {filteredMoves.map((m) => {
                        const isRejected = pendingRejected.has(m.move_seq);
                        const isSelected = selectedMove?.move_seq === m.move_seq;
                        const reason = getMoveReason(m);
                        return (
                          <tr
                            key={m.move_seq}
                            onClick={() =>
                              setSelectedMove(isSelected ? null : m)
                            }
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? "bg-teal-50/70"
                                : isRejected
                                ? "bg-zinc-50/70 opacity-55"
                                : "hover:bg-zinc-50"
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
                                className="accent-teal-700 w-3.5 h-3.5 cursor-pointer"
                              />
                            </td>
                            <td className="py-1.5 px-2 font-mono font-semibold text-zinc-700">
                              A{String(m.aisle_order).padStart(2, "0")}
                            </td>
                            <td className="py-1.5 px-2 whitespace-nowrap">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                                  m.action_type === "PAIRWISE_SWAP"
                                    ? "bg-zinc-100 text-zinc-800 border-zinc-200"
                                    : "bg-teal-50 text-teal-800 border-teal-200"
                                }`}
                              >
                                {isManager
                                  ? m.action_type === "PAIRWISE_SWAP"
                                    ? "Swap"
                                    : "Single Move"
                                  : m.action_type === "PAIRWISE_SWAP"
                                  ? "SWAP (2)"
                                  : "MOVE (1)"}
                              </span>
                            </td>
                            <td className="py-1.5 px-2 font-mono font-semibold text-zinc-900">
                              {m.sku_id}
                            </td>
                            <td
                              className="py-1.5 px-2 whitespace-nowrap"
                              title="SKU unit weight vs. destination slot max load (Z_s verified)"
                            >
                              {(() => {
                                const isChilled = m.sku_temp_zone === "CHILLED";
                                const isHeavy =
                                  !isChilled && (m.sku_weight_kg ?? 0) > 22;
                                const badgeClass = isChilled
                                  ? "bg-sky-50 text-sky-800 border-sky-200"
                                  : isHeavy
                                  ? "bg-amber-50 text-amber-800 border-amber-200"
                                  : "bg-zinc-100 text-zinc-700 border-zinc-200";
                                const badgeLabel = isChilled
                                  ? isManager
                                    ? "Cold"
                                    : "Chilled"
                                  : isHeavy
                                  ? "Heavy"
                                  : "Std";
                                return (
                                  <span className="inline-flex items-center gap-1.5">
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${badgeClass}`}
                                    >
                                      {badgeLabel}
                                    </span>
                                    {m.sku_weight_kg != null &&
                                      m.to_max_weight_kg != null && (
                                        <span className="font-mono text-[10.5px] text-zinc-500">
                                          {m.sku_weight_kg.toFixed(1)}/
                                          {m.to_max_weight_kg.toFixed(0)} kg
                                        </span>
                                      )}
                                  </span>
                                );
                              })()}
                            </td>
                            <td className="py-1.5 px-2 font-mono text-[11px] text-zinc-700">
                              {m.from_slot_id} → {m.to_slot_id}
                            </td>
                            <td className="py-1.5 px-2 font-mono text-zinc-600">
                              {m.swap_partner_sku_id ?? "—"}
                            </td>
                            <td className="py-1.5 px-2 text-right whitespace-nowrap">
                              {isManager ? (
                                <span
                                  className={`inline-block px-2 py-0.5 rounded border text-[10px] font-semibold ${reasonPillClasses(
                                    reason.tone
                                  )}`}
                                >
                                  {reason.label}
                                </span>
                              ) : (
                                <span className="font-mono text-teal-800 font-semibold">
                                  +{m.projected_horizon_saving.toFixed(2)}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {filteredMoves.length === 0 && (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-zinc-500">
                            {simData.moves.length === 0
                              ? isManager
                                ? "No relocations needed for this shift."
                                : "No moves exceeded hysteresis threshold (λ + ε)."
                              : "No moves match current filter."}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Tab 2: Barcode Quarantine Queue */}
            {workspaceTab === "quarantine" && (
              <div className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-zinc-600 tabular-nums">
                    {isManager ? (
                      <>
                        <strong className="text-zinc-900">
                          {simData.ingestion_summary.valid_order_lines.toLocaleString()}
                        </strong>{" "}
                        verified order lines ·{" "}
                        <strong className="text-zinc-900">
                          {simData.ingestion_summary.quarantined_rows}
                        </strong>{" "}
                        bad barcodes safely isolated (never guessed).
                      </>
                    ) : (
                      <>
                        Deterministic join:{" "}
                        <strong className="text-zinc-900">
                          {simData.ingestion_summary.valid_order_lines.toLocaleString()}
                        </strong>{" "}
                        valid /{" "}
                        {simData.ingestion_summary.total_order_lines.toLocaleString()}{" "}
                        order lines (unresolved rows are never guessed).
                      </>
                    )}
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={
                        triageLoading ||
                        simData.ingestion_summary.quarantined_rows === 0
                      }
                      onClick={() => void handleRunQuarantineTriage()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-50 text-zinc-800 transition-colors"
                    >
                      {triageLoading ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-teal-700" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
                      )}
                      {isManager
                        ? triageData
                          ? "Re-Scan Matches"
                          : "Fix Exact Barcode Matches (No AI)"
                        : "Cross-Reference Assist (No LLM)"}
                    </button>

                    {triageData && triageData.exact_match_count > 0 && (
                      <button
                        type="button"
                        disabled={triageApplying || loading}
                        onClick={() => void handleApproveExactQuarantine()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white transition-colors"
                      >
                        {triageApplying ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        {isManager
                          ? `Apply ${triageData.exact_match_count} Exact Matches (No AI)`
                          : `Approve Exact Matches (${triageData.exact_match_count})`}
                      </button>
                    )}
                  </div>
                </div>

                {triageData && (
                  <div className="rounded-md bg-teal-50/50 border border-teal-200 px-3 py-2 text-[11px] text-teal-950 flex flex-wrap items-center justify-between gap-2">
                    <span>{triageData.note}</span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white border border-teal-200 text-teal-800 font-semibold">
                      {isManager
                        ? "Exact master-file lookup · No AI guessing"
                        : "Zero LLM · Zero Hallucination Risk"}
                    </span>
                  </div>
                )}

                {quarantineReasons.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() => setQuarantineReasonFilter("ALL")}
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                        quarantineReasonFilter === "ALL"
                          ? "bg-zinc-900 text-white border-zinc-900"
                          : "bg-zinc-50 text-zinc-600 border-zinc-200"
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
                            ? "bg-amber-700 text-white border-amber-800"
                            : "bg-zinc-50 text-zinc-700 border-zinc-200"
                        }`}
                      >
                        {reason} ({count})
                      </button>
                    ))}
                  </div>
                )}

                <div className="overflow-y-auto max-h-72 border border-zinc-200 rounded-md telemetry-scroll">
                  <table className="w-full text-xs text-left tabular-nums">
                    <thead className="bg-zinc-50 text-zinc-600 sticky top-0 border-b border-zinc-200">
                      <tr>
                        <th className="py-2 px-3">Order</th>
                        <th className="py-2 px-3">Night / Shift</th>
                        <th className="py-2 px-3">Raw SKU / Slot</th>
                        <th className="py-2 px-3">Reason</th>
                        {triageData && (
                          <>
                            <th className="py-2 px-3">Suggested Fix</th>
                            <th className="py-2 px-3">Evidence</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {filteredQuarantine.slice(0, 30).map((q) => {
                        const tItem = triageByRowIndex.get(q.row_index);
                        return (
                          <tr key={q.row_index} className="hover:bg-zinc-50">
                            <td className="py-1.5 px-3 font-mono text-zinc-800">
                              {q.order_id}
                            </td>
                            <td className="py-1.5 px-3 font-mono text-zinc-500">
                              N{q.night_day} · S{q.shift_id}
                            </td>
                            <td className="py-1.5 px-3 font-mono text-zinc-600">
                              {q.raw_sku_id || "<empty>"} /{" "}
                              {q.raw_slot_id || "<empty>"}
                            </td>
                            <td className="py-1.5 px-3">
                              <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-800 font-mono text-[10px] font-medium">
                                {q.reason}
                              </span>
                            </td>
                            {triageData && (
                              <>
                                <td className="py-1.5 px-3 font-mono text-[11px]">
                                  {tItem?.resolvable ? (
                                    <span className="text-teal-800 font-semibold">
                                      {tItem.suggested_sku_id} /{" "}
                                      {tItem.suggested_slot_id}
                                    </span>
                                  ) : (
                                    <span className="text-zinc-400">
                                      Manual Audit
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 px-3 text-[11px] text-zinc-600">
                                  {tItem ? (
                                    <span
                                      className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                                        tItem.confidence === 1
                                          ? "bg-teal-50 text-teal-800 border-teal-200"
                                          : tItem.resolvable
                                          ? "bg-amber-50 text-amber-800 border-amber-200"
                                          : "bg-zinc-100 text-zinc-600 border-zinc-200"
                                      }`}
                                      title={tItem.evidence}
                                    >
                                      {tItem.confidence === 1
                                        ? "Slot Master Match (100%)"
                                        : tItem.resolvable
                                        ? `Edit Dist (${Math.round(
                                            tItem.confidence * 100
                                          )}%)`
                                        : "Unresolvable"}
                                    </span>
                                  ) : (
                                    "—"
                                  )}
                                </td>
                              </>
                            )}
                          </tr>
                        );
                      })}
                      {filteredQuarantine.length === 0 && (
                        <tr>
                          <td
                            colSpan={triageData ? 6 : 4}
                            className="py-8 text-center text-zinc-500"
                          >
                            Zero unresolved rows in this batch.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Tab 3: Demand Families & Promo Pre-Warm */}
            {workspaceTab === "families" && (
              <div className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-zinc-600">
                    {isManager ? (
                      <>
                        Top product categories driving tonight&apos;s pick traffic. Boost any category ahead of a scheduled promotion or rush.
                      </>
                    ) : (
                      <>
                        Top demand families driving sink loads w<sub>l</sub>(t) on Night{" "}
                        {simData.target_night}. Click <strong>2× Boost</strong> to pre-warm a scheduled promo.
                      </>
                    )}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={surgeLoading}
                      onClick={() => void handleDetectSurges()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-50 text-zinc-800 transition-colors"
                    >
                      {surgeLoading ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-teal-700" />
                      ) : (
                        <Activity className="w-3.5 h-3.5 text-teal-700" />
                      )}
                      {isManager
                        ? "Check Early Surges"
                        : "Detect Demand Surges (z-score)"}
                    </button>
                    {activePromoCount > 0 && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 border border-amber-300/70 text-[11px] font-semibold text-amber-800">
                        <Flame className="w-3.5 h-3.5 text-amber-700" />
                        Active:{" "}
                        {activePromoEntries
                          .map(([k, v]) =>
                            isManager ? formatBoostLabel(k, v) : `${k} (${v}×)`
                          )
                          .join(", ")}
                      </span>
                    )}
                  </div>
                </div>

                {surgeData && (
                  <div className="rounded-md border border-zinc-200 bg-zinc-50/80 p-3 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-zinc-700">
                        {isManager
                          ? surgeData.alerts.length > 0
                            ? `${surgeData.alerts.length} product categories are trending above normal pick volume.`
                            : "No unusual demand surges detected tonight."
                          : surgeData.note}
                      </span>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white border border-zinc-200 text-teal-800">
                        {isManager
                          ? "Historical Trend Check · No AI"
                          : "Deterministic Statistical ML · Zero LLM"}
                      </span>
                    </div>
                    {surgeData.alerts.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {surgeData.alerts.map((al) => (
                          <div
                            key={al.family_id}
                            className={`rounded-md border p-2.5 flex items-center justify-between gap-2 ${
                              al.severity === "high"
                                ? "bg-amber-50/70 border-amber-300"
                                : "bg-white border-zinc-200"
                            }`}
                          >
                            <div className="min-w-0">
                              {isManager ? (
                                <>
                                  <div className="font-semibold text-zinc-900 truncate">
                                    {al.family_label}
                                  </div>
                                  <div className="text-[10.5px] font-semibold text-amber-800">
                                    +{al.pct_change.toFixed(0)}% vs normal
                                  </div>
                                </>
                              ) : (
                                <>
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono font-bold text-zinc-900">
                                      {al.family_id}
                                    </span>
                                    <span className="text-[10px] font-mono px-1 rounded bg-white/80 border border-zinc-200 text-zinc-700">
                                      z={al.z_score.toFixed(2)} · +{al.pct_change.toFixed(0)}%
                                    </span>
                                  </div>
                                  <div className="text-[10.5px] text-zinc-600 truncate">
                                    {al.family_label}
                                  </div>
                                </>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={loading}
                              onClick={() =>
                                triggerQuickPromo(al.family_id, al.suggested_beta)
                              }
                              className="px-2 py-1 rounded text-[10px] font-semibold bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white whitespace-nowrap shrink-0"
                            >
                              {al.already_boosted
                                ? "Boosted"
                                : isManager
                                ? `Boost +${Math.round((al.suggested_beta - 1) * 100)}%`
                                : `Pre-Warm β=${al.suggested_beta.toFixed(1)}×`}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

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
                          className={`rounded-md border p-2.5 text-xs transition-colors ${
                            isBoosted
                              ? "bg-amber-50/50 border-amber-300"
                              : "bg-zinc-50/70 border-zinc-200"
                          }`}
                        >
                          {isManager ? (
                            <>
                              <div className="flex items-start justify-between gap-1.5 mb-1">
                                <div
                                  className="font-semibold text-zinc-900 leading-tight line-clamp-2 min-h-[28px]"
                                  title={FAMILY_LABELS[fam.family_id] ?? fam.family_id}
                                >
                                  {FAMILY_LABELS[fam.family_id] ?? fam.family_id}
                                </div>
                                <button
                                  type="button"
                                  disabled={loading}
                                  onClick={() => triggerQuickPromo(fam.family_id)}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border whitespace-nowrap shrink-0 transition-colors ${
                                    isBoosted
                                      ? "bg-amber-700 text-white border-amber-800"
                                      : "bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400"
                                  }`}
                                >
                                  {isBoosted
                                    ? `${params.promo_family_multipliers[fam.family_id]}× Rush On`
                                    : "2× Rush"}
                                </button>
                              </div>
                              <div className="w-full h-1.5 bg-zinc-200 rounded-full overflow-hidden mb-1">
                                <div
                                  className={`h-full rounded-full ${
                                    isBoosted ? "bg-amber-700" : "bg-teal-700"
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <div className="text-[11px] text-zinc-500">
                                {Math.round(fam.effective_picks)} picks
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="flex items-center justify-between gap-1 mb-0.5">
                                <span className="font-mono font-bold text-zinc-900">
                                  {fam.family_id}
                                </span>
                                <button
                                  type="button"
                                  disabled={loading}
                                  onClick={() => triggerQuickPromo(fam.family_id)}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-colors ${
                                    isBoosted
                                      ? "bg-amber-700 text-white border-amber-800"
                                      : "bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400"
                                  }`}
                                >
                                  {isBoosted
                                    ? `β=${params.promo_family_multipliers[fam.family_id]}× On`
                                    : "2× Boost"}
                                </button>
                              </div>
                              <div
                                className="text-[10px] text-zinc-500 truncate mb-1.5"
                                title={FAMILY_LABELS[fam.family_id] ?? ""}
                              >
                                {FAMILY_LABELS[fam.family_id] ?? "Product Family"}
                              </div>
                              <div className="w-full h-1.5 bg-zinc-200 rounded-full overflow-hidden mb-1">
                                <div
                                  className={`h-full rounded-full ${
                                    isBoosted ? "bg-amber-700" : "bg-teal-700"
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <div className="text-[11px] text-zinc-500 font-mono">
                                {fam.effective_picks.toFixed(1)} eff. picks
                              </div>
                            </>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {/* Facility Setup & Onboarding Modal */}
      <FacilitySetupModal
        isOpen={facilityModalOpen}
        onClose={() => setFacilityModalOpen(false)}
        simData={simData}
        params={params}
        loading={loading}
        skuFile={skuFile}
        slotFile={slotFile}
        ordersFile={ordersFile}
        onSetSkuFile={setSkuFile}
        onSetSlotFile={setSlotFile}
        onSetOrdersFile={setOrdersFile}
        onMoveBudgetChange={handleMoveBudgetChange}
        onCadenceChange={handleCadenceChange}
        onUploadCsvs={handleUploadFromModal}
      />

      {/* Printable / Copyable Shift Handover Modal */}
      {simData && (
        <ShiftHandoverModal
          isOpen={handoverModalOpen}
          onClose={() => setHandoverModalOpen(false)}
          simData={simData}
          params={params}
          pendingRejected={pendingRejected}
          shiftBrief={shiftBrief}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
