import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Play,
  RefreshCw,
  ShieldAlert,
  Upload,
} from "lucide-react";
import { LiveSimParams, LiveSimResponse, SlottingMove } from "../types";
import { WarehouseMap } from "./WarehouseMap";

interface SidecarTabProps {
  simData: LiveSimResponse | null;
  params: LiveSimParams;
  loading: boolean;
  error: string | null;
  onParamsChange: (next: LiveSimParams) => void;
  onRunSim: (overrideParams?: LiveSimParams) => Promise<void>;
  onUploadCsvs: (files: {
    sku: File;
    slot: File;
    orders: File;
  }) => Promise<void>;
  onApplyOverrides: (rejectedSeqs: number[]) => Promise<void>;
}

export const SidecarTab: React.FC<SidecarTabProps> = ({
  simData,
  params,
  loading,
  error,
  onParamsChange,
  onRunSim,
  onUploadCsvs,
  onApplyOverrides,
}) => {
  const [inputMode, setInputMode] = useState<"synthetic" | "csv">("synthetic");
  const [skuFile, setSkuFile] = useState<File | null>(null);
  const [slotFile, setSlotFile] = useState<File | null>(null);
  const [ordersFile, setOrdersFile] = useState<File | null>(null);
  const [selectedMove, setSelectedMove] = useState<SlottingMove | null>(null);
  const [rejectedSeqs, setRejectedSeqs] = useState<number[]>([]);
  const [promoFamily, setPromoFamily] = useState<string>("F06");
  const [promoMult, setPromoMult] = useState<number>(1.0);

  const toggleBlockedAisle = (aisleNum: number) => {
    const exists = params.blocked_aisles.includes(aisleNum);
    const nextBlocked = exists
      ? params.blocked_aisles.filter((a) => a !== aisleNum)
      : [...params.blocked_aisles, aisleNum].sort((a, b) => a - b);
    const next = { ...params, blocked_aisles: nextBlocked };
    onParamsChange(next);
    void onRunSim(next);
  };

  const applyPreset = (
    preset: "normal" | "surge30" | "blocked10" | "noisy15"
  ) => {
    const base: LiveSimParams = {
      ...params,
      seed: 42,
      num_skus: 4000,
      target_night: 18,
      demand_multiplier: 1.0,
      missing_id_rate: 0.03,
      blocked_aisles: [],
      promo_family_multipliers:
        promoMult > 1.0 ? { [promoFamily]: promoMult } : {},
    };
    if (preset === "surge30") base.demand_multiplier = 1.3;
    if (preset === "blocked10") base.blocked_aisles = [10];
    if (preset === "noisy15") base.missing_id_rate = 0.15;

    setRejectedSeqs([]);
    setSelectedMove(null);
    onParamsChange(base);
    void onRunSim(base);
  };

  const handleToggleMoveReject = (seq: number) => {
    setRejectedSeqs((prev) =>
      prev.includes(seq) ? prev.filter((x) => x !== seq) : [...prev, seq]
    );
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
  };

  const handlePromoUpdate = (mult: number) => {
    setPromoMult(mult);
    const next: LiveSimParams = {
      ...params,
      promo_family_multipliers: mult > 1.0 ? { [promoFamily]: mult } : {},
    };
    onParamsChange(next);
  };

  return (
    <div className="space-y-5">
      {/* Control & Input Bar */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setInputMode("synthetic")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                inputMode === "synthetic"
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
              }`}
            >
              Calibrated ~8,000 m² Scenario
            </button>
            <button
              type="button"
              onClick={() => setInputMode("csv")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 ${
                inputMode === "csv"
                  ? "bg-slate-900 text-white border-slate-900"
                  : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Legacy WMS CSVs
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500">Quick Presets:</span>
            <button
              type="button"
              onClick={() => applyPreset("normal")}
              className="px-2.5 py-1 rounded-md text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100"
            >
              Normal Peak
            </button>
            <button
              type="button"
              onClick={() => applyPreset("surge30")}
              className="px-2.5 py-1 rounded-md text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100"
            >
              +30% Surge
            </button>
            <button
              type="button"
              onClick={() => applyPreset("blocked10")}
              className="px-2.5 py-1 rounded-md text-xs font-medium bg-red-50 text-red-700 border border-red-200 hover:bg-red-100"
            >
              Blocked Aisle A10
            </button>
            <button
              type="button"
              onClick={() => applyPreset("noisy15")}
              className="px-2.5 py-1 rounded-md text-xs font-medium bg-violet-50 text-violet-700 border border-violet-200 hover:bg-violet-100"
            >
              15% Bad Barcodes
            </button>
          </div>
        </div>

        {inputMode === "synthetic" ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 pt-2 border-t border-slate-100 text-xs">
            <label className="flex flex-col gap-1">
              <span className="text-slate-600 font-medium">SKUs</span>
              <select
                value={params.num_skus}
                onChange={(e) =>
                  onParamsChange({ ...params, num_skus: Number(e.target.value) })
                }
                className="border border-slate-300 rounded-md px-2 py-1.5 bg-white"
              >
                <option value={1000}>1,000 (Fast)</option>
                <option value={4000}>4,000 (Full)</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-600 font-medium">Move Cadence</span>
              <select
                value={params.move_cadence}
                onChange={(e) =>
                  onParamsChange({
                    ...params,
                    move_cadence: e.target.value as "daily" | "twice_weekly" | "weekly",
                  })
                }
                className="border border-slate-300 rounded-md px-2 py-1.5 bg-white"
              >
                <option value="daily">Daily (1d)</option>
                <option value="twice_weekly">Twice-Weekly (3d)</option>
                <option value="weekly">Weekly (7d)</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-600 font-medium">
                Budget M ({params.move_budget})
              </span>
              <input
                type="range"
                min={5}
                max={60}
                value={params.move_budget}
                onChange={(e) =>
                  onParamsChange({ ...params, move_budget: Number(e.target.value) })
                }
                className="accent-slate-900"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-600 font-medium">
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
                className="accent-slate-900"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-600 font-medium">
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
                className="accent-slate-900"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-600 font-medium">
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
                className="accent-slate-900"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-600 font-medium">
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
                className="accent-slate-900"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-600 font-medium">
                Promo {promoFamily} (β={promoMult.toFixed(1)}x)
              </span>
              <div className="flex gap-1">
                <select
                  value={promoFamily}
                  onChange={(e) => setPromoFamily(e.target.value)}
                  className="border border-slate-300 rounded px-1 py-1 bg-white w-16"
                >
                  {["F01", "F02", "F06", "F08", "F12", "F22"].map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={5}
                  step={0.5}
                  value={promoMult}
                  onChange={(e) => handlePromoUpdate(Number(e.target.value))}
                  className="border border-slate-300 rounded px-1.5 py-1 bg-white w-14"
                />
              </div>
            </label>

            <div className="flex items-end">
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setRejectedSeqs([]);
                  setSelectedMove(null);
                  void onRunSim();
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold shadow-sm"
              >
                {loading ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                Run Nightly Cycle
              </button>
            </div>
          </div>
        ) : (
          <div className="pt-2 border-t border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-600">
                Upload standard WMS CSV exports (or download ready-to-test sample CSVs):
              </span>
              <div className="flex gap-2">
                {(["sku_master", "slot_master", "order_lines"] as const).map(
                  (t) => (
                    <a
                      key={t}
                      href={`/api/sample-csv/${t}?seed=42&num_skus=800`}
                      className="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-mono"
                    >
                      {t}.csv ↓
                    </a>
                  )
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <label className="border border-dashed border-slate-300 rounded-lg p-2.5 bg-slate-50">
                <span className="block font-semibold text-slate-700 mb-1">
                  1. sku_master.csv
                </span>
                <input
                  type="file"
                  accept=".csv"
                  onChange={(e) => setSkuFile(e.target.files?.[0] ?? null)}
                  className="w-full text-[11px]"
                />
              </label>
              <label className="border border-dashed border-slate-300 rounded-lg p-2.5 bg-slate-50">
                <span className="block font-semibold text-slate-700 mb-1">
                  2. slot_master.csv
                </span>
                <input
                  type="file"
                  accept=".csv"
                  onChange={(e) => setSlotFile(e.target.files?.[0] ?? null)}
                  className="w-full text-[11px]"
                />
              </label>
              <label className="border border-dashed border-slate-300 rounded-lg p-2.5 bg-slate-50">
                <span className="block font-semibold text-slate-700 mb-1">
                  3. order_lines.csv
                </span>
                <input
                  type="file"
                  accept=".csv"
                  onChange={(e) => setOrdersFile(e.target.files?.[0] ?? null)}
                  className="w-full text-[11px]"
                />
              </label>
              <div className="flex items-center">
                <button
                  type="button"
                  disabled={loading || !skuFile || !slotFile || !ordersFile}
                  onClick={() => {
                    if (skuFile && slotFile && ordersFile) {
                      setRejectedSeqs([]);
                      setSelectedMove(null);
                      void onUploadCsvs({
                        sku: skuFile,
                        slot: slotFile,
                        orders: ordersFile,
                      });
                    }
                  }}
                  className="w-full py-2.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold"
                >
                  {loading ? "Running Solver..." : "Ingest & Optimize CSVs"}
                </button>
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      {simData && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm">
              <div className="text-[11px] font-medium text-slate-500">
                Mean S-Shape Walk / Order
              </div>
              <div className="text-xl font-bold text-slate-900 mt-1">
                {simData.kpis_after.mean_pick_distance_m.toFixed(1)} m
              </div>
              <div className="text-[11px] text-emerald-700 font-medium mt-0.5">
                {simData.kpis_after.distance_reduction_vs_before_pct >= 0
                  ? `-${simData.kpis_after.distance_reduction_vs_before_pct}% vs before`
                  : `+${Math.abs(simData.kpis_after.distance_reduction_vs_before_pct)}%`}{" "}
                (COI: {simData.baseline_coi.mean_pick_distance_m.toFixed(1)} m)
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm">
              <div className="text-[11px] font-medium text-slate-500">
                Nightly Move Budget
              </div>
              <div className="text-xl font-bold text-slate-900 mt-1">
                {simData.kpis_after.moves_used} / {simData.kpis_after.move_budget}
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                {simData.moves.length} actions (swaps = 2 moves)
                {simData.kpis_after.last_rebalance_night !== undefined &&
                  ` · Rebal N${simData.kpis_after.last_rebalance_night}`}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm">
              <div className="text-[11px] font-medium text-slate-500">
                Perishable Golden Share
              </div>
              <div className="text-xl font-bold text-slate-900 mt-1">
                {simData.kpis_after.perishable_golden_share_pct.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                Before: {simData.kpis_before.perishable_golden_share_pct.toFixed(1)}%
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm">
              <div className="text-[11px] font-medium text-slate-500">
                Aisle Traffic Gini
              </div>
              <div className="text-xl font-bold text-slate-900 mt-1">
                {simData.kpis_after.aisle_traffic_gini.toFixed(3)}
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                COI Gini: {simData.baseline_coi.aisle_traffic_gini.toFixed(3)}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm">
              <div className="text-[11px] font-medium text-slate-500">
                Zone Locks (Z<sub>s</sub>)
              </div>
              <div className="text-xl font-bold text-emerald-700 mt-1 inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-5 h-5" />
                {simData.kpis_after.zone_violations} viol.
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                Flow err: {simData.kpis_after.flow_conservation_error.toExponential(1)} · C4 ρ:{" "}
                {simData.kpis_after.spearman_cl_vs_static.toFixed(3)}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm">
              <div className="text-[11px] font-medium text-slate-500">
                Barcode Quarantine
              </div>
              <div className="text-xl font-bold text-amber-700 mt-1">
                {simData.ingestion_summary.quarantined_rows} rows
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                {(simData.ingestion_summary.unresolved_rate * 100).toFixed(1)}% held for review
              </div>
            </div>
          </div>

          {/* 2D Interactive Warehouse Floor Map */}
          <WarehouseMap
            nodes={simData.graph_nodes}
            edges={simData.graph_edges}
            selectedMove={selectedMove}
            blockedAisles={params.blocked_aisles}
            onToggleBlockedAisle={toggleBlockedAisle}
          />

          {/* Bottom Split: Supervisor Moves Checklist + Quarantine Review Queue */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* slotting_moves.csv */}
            <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 shadow-sm p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Aisle-Ordered Relocation Checklist (slotting_moves.csv)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Click a row to highlight path on floor map · Uncheck to override · Solver:{" "}
                    {(
                      simData.kpis_after.physarum_runtime_ms +
                      simData.kpis_after.allocator_runtime_ms
                    ).toFixed(1)}{" "}
                    ms
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void onApplyOverrides(rejectedSeqs)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Apply Overrides ({rejectedSeqs.length} rejected)
                  </button>
                  <button
                    type="button"
                    onClick={downloadMovesCsv}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto max-h-72 overflow-y-auto border border-slate-100 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 sticky top-0">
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
                    {simData.moves.map((m) => {
                      const isRejected = rejectedSeqs.includes(m.move_seq);
                      const isSelected = selectedMove?.move_seq === m.move_seq;
                      return (
                        <tr
                          key={m.move_seq}
                          onClick={() => setSelectedMove(m)}
                          className={`cursor-pointer ${
                            isSelected
                              ? "bg-violet-50"
                              : isRejected
                              ? "bg-slate-50 opacity-60"
                              : "hover:bg-slate-50"
                          }`}
                        >
                          <td
                            className="py-1.5 px-2.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={!isRejected && m.approved}
                              onChange={() => handleToggleMoveReject(m.move_seq)}
                              className="accent-emerald-600"
                            />
                          </td>
                          <td className="py-1.5 px-2 font-mono">
                            A{String(m.aisle_order).padStart(2, "0")}
                          </td>
                          <td className="py-1.5 px-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                m.action_type === "PAIRWISE_SWAP"
                                  ? "bg-indigo-50 text-indigo-700"
                                  : "bg-emerald-50 text-emerald-700"
                              }`}
                            >
                              {m.action_type === "PAIRWISE_SWAP"
                                ? "SWAP (2)"
                                : "MOVE (1)"}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 font-mono font-medium">
                            {m.sku_id}
                          </td>
                          <td className="py-1.5 px-2 font-mono text-[11px]">
                            {m.from_slot_id} → {m.to_slot_id}
                          </td>
                          <td className="py-1.5 px-2 font-mono text-slate-600">
                            {m.swap_partner_sku_id ?? "—"}
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono text-emerald-700 font-medium">
                            +{m.projected_horizon_saving.toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}
                    {simData.moves.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-slate-500">
                          No moves exceeded hysteresis threshold (λ + ε).
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Supervisor Quarantine Queue */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
              <div className="flex items-center gap-2 mb-2">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Ambiguous-Barcode Review Queue
                </h3>
              </div>
              <p className="text-xs text-slate-500 mb-3">
                Deterministic join: {simData.ingestion_summary.valid_order_lines.toLocaleString()} valid /{" "}
                {simData.ingestion_summary.total_order_lines.toLocaleString()} total lines. Missing or ambiguous IDs are never guessed.
              </p>
              <div className="overflow-y-auto max-h-64 border border-slate-100 rounded-lg">
                <table className="w-full text-[11px] text-left">
                  <thead className="bg-amber-50 text-amber-900 sticky top-0">
                    <tr>
                      <th className="py-1.5 px-2">Order</th>
                      <th className="py-1.5 px-2">Raw SKU / Slot</th>
                      <th className="py-1.5 px-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {simData.ingestion_summary.quarantine_sample
                      .slice(0, 20)
                      .map((q) => (
                        <tr key={q.row_index}>
                          <td className="py-1.5 px-2 font-mono">{q.order_id}</td>
                          <td className="py-1.5 px-2 font-mono">
                            {q.raw_sku_id || "<empty>"} /{" "}
                            {q.raw_slot_id || "<empty>"}
                          </td>
                          <td className="py-1.5 px-2">
                            <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 font-medium">
                              {q.reason}
                            </span>
                          </td>
                        </tr>
                      ))}
                    {simData.ingestion_summary.quarantine_sample.length === 0 && (
                      <tr>
                        <td colSpan={3} className="py-6 text-center text-slate-500">
                          Zero unresolved rows in this batch.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
