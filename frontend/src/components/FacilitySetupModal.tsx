import React, { useEffect, useMemo, useState } from "react";
import {
  Boxes,
  Download,
  FileCheck2,
  RefreshCw,
  ShieldCheck,
  Snowflake,
  Upload,
  Warehouse,
  Weight,
  X,
} from "lucide-react";
import { LiveSimParams, LiveSimResponse, UploadedCsvBundle } from "../types";

interface FacilitySetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  simData: LiveSimResponse | null;
  params: LiveSimParams;
  loading: boolean;
  skuFile: File | null;
  slotFile: File | null;
  ordersFile: File | null;
  onSetSkuFile: (file: File | null) => void;
  onSetSlotFile: (file: File | null) => void;
  onSetOrdersFile: (file: File | null) => void;
  onMoveBudgetChange: (nextBudget: number) => void;
  onCadenceChange: (nextCadence: LiveSimParams["move_cadence"]) => void;
  onUploadCsvs: (files: UploadedCsvBundle) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatAisleRange(aisles: number[]): string {
  if (aisles.length === 0) return "—";
  const sorted = Array.from(new Set(aisles)).sort((a, b) => a - b);
  const first = `A${String(sorted[0]).padStart(2, "0")}`;
  const last = `A${String(sorted[sorted.length - 1]).padStart(2, "0")}`;
  return sorted.length === 1 ? first : `${first}–${last}`;
}

export const FacilitySetupModal: React.FC<FacilitySetupModalProps> = ({
  isOpen,
  onClose,
  simData,
  params,
  loading,
  skuFile,
  slotFile,
  ordersFile,
  onSetSkuFile,
  onSetSlotFile,
  onSetOrdersFile,
  onMoveBudgetChange,
  onCadenceChange,
  onUploadCsvs,
}) => {
  const [dragTarget, setDragTarget] = useState<"sku" | "slot" | "orders" | null>(
    null
  );

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const zoneSummary = useMemo(() => {
    const bays = (simData?.graph_nodes ?? []).filter((n) => n.kind === "bay");
    const byZone = {
      CHILLED: { aisles: [] as number[], bayCount: 0 },
      AMBIENT: { aisles: [] as number[], bayCount: 0 },
      AMBIENT_HEAVY: { aisles: [] as number[], bayCount: 0 },
    };

    for (const b of bays) {
      const z =
        b.zone_type === "CHILLED"
          ? "CHILLED"
          : b.zone_type === "AMBIENT_HEAVY"
          ? "AMBIENT_HEAVY"
          : "AMBIENT";
      byZone[z].bayCount += 1;
      if (b.aisle_num !== null) {
        byZone[z].aisles.push(b.aisle_num);
      }
    }

    const totalAisles = new Set(
      bays.map((b) => b.aisle_num).filter((v): v is number => v !== null)
    ).size;

    const cards = [
      {
        key: "CHILLED" as const,
        title: "Cold Storage",
        subtitle: "Chilled 2–8 °C · Perishables",
        range: formatAisleRange(byZone.CHILLED.aisles),
        aisleCount: new Set(byZone.CHILLED.aisles).size,
        bayCount: byZone.CHILLED.bayCount,
        slotCount: byZone.CHILLED.bayCount * 18,
        weightLabel: "Max 25–37.5 kg / slot",
        icon: <Snowflake className="w-4 h-4 text-sky-700" />,
        cardClass: "bg-sky-50/70 border-sky-200",
        pillClass: "bg-white text-sky-800 border-sky-200",
      },
      {
        key: "AMBIENT" as const,
        title: "Ambient Racks",
        subtitle: "Standard Dry Goods",
        range: formatAisleRange(byZone.AMBIENT.aisles),
        aisleCount: new Set(byZone.AMBIENT.aisles).size,
        bayCount: byZone.AMBIENT.bayCount,
        slotCount: byZone.AMBIENT.bayCount * 18,
        weightLabel: "Max 30–45 kg / slot",
        icon: <Boxes className="w-4 h-4 text-teal-700" />,
        cardClass: "bg-zinc-50 border-zinc-200",
        pillClass: "bg-white text-zinc-800 border-zinc-200",
      },
      {
        key: "AMBIENT_HEAVY" as const,
        title: "Heavy Racks",
        subtitle: "Reinforced Bulk & Cases",
        range: formatAisleRange(byZone.AMBIENT_HEAVY.aisles),
        aisleCount: new Set(byZone.AMBIENT_HEAVY.aisles).size,
        bayCount: byZone.AMBIENT_HEAVY.bayCount,
        slotCount: byZone.AMBIENT_HEAVY.bayCount * 18,
        weightLabel: "Max 60–90 kg / slot",
        icon: <Weight className="w-4 h-4 text-amber-700" />,
        cardClass: "bg-amber-50/60 border-amber-200",
        pillClass: "bg-white text-amber-900 border-amber-200",
      },
    ];

    return {
      cards,
      totalAisles: totalAisles || 20,
      totalBays: bays.length || 240,
      totalSlots: (bays.length || 240) * 18,
    };
  }, [simData?.graph_nodes]);

  if (!isOpen) return null;

  const isCsvActive = simData?.data_source === "USER_UPLOADED_CSV";

  const handleDropFile = (
    e: React.DragEvent<HTMLLabelElement>,
    target: "sku" | "slot" | "orders"
  ) => {
    e.preventDefault();
    setDragTarget(null);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (target === "sku") onSetSkuFile(file);
    if (target === "slot") onSetSlotFile(file);
    if (target === "orders") onSetOrdersFile(file);
  };

  const handleIngest = async () => {
    if (!skuFile || !slotFile || !ordersFile) return;
    await onUploadCsvs({ sku: skuFile, slot: slotFile, orders: ordersFile });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 backdrop-blur-[1px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="facility-setup-title"
        className="bg-white rounded-xl border border-zinc-200 shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-200 flex items-start justify-between gap-4 bg-zinc-50/60">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-teal-50 border border-teal-200 flex items-center justify-center shrink-0">
              <Warehouse className="w-4 h-4 text-teal-800" />
            </div>
            <div>
              <h2
                id="facility-setup-title"
                className="text-base font-bold text-zinc-900"
              >
                Facility Setup &amp; Onboarding
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Configure active warehouse zones, shift policy, or upload your facility&apos;s WMS CSVs.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close facility setup"
            onClick={onClose}
            className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto telemetry-scroll space-y-6 text-xs">
          {/* Section 1: Active Facility Zones */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-700">
                1. Active Facility Zones
              </h3>
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                  isCsvActive
                    ? "bg-teal-50 text-teal-800 border-teal-200"
                    : "bg-zinc-100 text-zinc-700 border-zinc-200"
                }`}
              >
                {isCsvActive ? "Uploaded Custom WMS CSV" : "Active Default Layout"}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {zoneSummary.cards.map((z) => (
                <div
                  key={z.key}
                  className={`rounded-lg border p-3.5 space-y-2.5 ${z.cardClass}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {z.icon}
                      <div>
                        <div className="font-bold text-zinc-900 text-sm">
                          {z.title}
                        </div>
                        <div className="text-[11px] text-zinc-600">
                          {z.subtitle}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold ${z.pillClass}`}
                    >
                      {z.range}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-black/5 tabular-nums">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Aisles / Bays
                      </div>
                      <div className="font-semibold text-zinc-900">
                        {z.aisleCount} aisles · {z.bayCount} bays
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                        Capacity
                      </div>
                      <div className="font-semibold text-zinc-900">
                        {z.slotCount.toLocaleString()} slots
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-zinc-600 font-medium">
                    {z.weightLabel}
                  </div>
                </div>
              ))}
            </div>

            <div className="rounded-md bg-zinc-50 border border-zinc-200 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-600 tabular-nums">
              <span>
                Total Layout:{" "}
                <strong className="text-zinc-900">
                  {zoneSummary.totalAisles} aisles
                </strong>{" "}
                ·{" "}
                <strong className="text-zinc-900">
                  {zoneSummary.totalBays} bays
                </strong>{" "}
                ·{" "}
                <strong className="text-zinc-900">
                  {zoneSummary.totalSlots.toLocaleString()} slots
                </strong>{" "}
                · ~8,000 m²
              </span>
              <span className="text-zinc-500">
                Zone and weight safety rules enforced automatically from slot_master.csv
              </span>
            </div>
          </section>

          {/* Section 2: Shift Policy Defaults */}
          <section className="space-y-3 pt-4 border-t border-zinc-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-700">
                2. Shift Policy Defaults
              </h3>
              <span
                title="All proposed moves remain subject to supervisor checkbox approval before export or floor execution."
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-teal-50 text-teal-800 border border-teal-200 text-[11px] font-semibold"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Supervisor Sign-Off: Active
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-zinc-800">
                    Shift Relocation Cap
                  </span>
                  <span className="font-mono font-bold text-teal-800 tabular-nums">
                    {params.move_budget} moves / shift
                  </span>
                </div>
                <div className="inline-flex w-full rounded-md bg-white p-0.5 border border-zinc-200 text-[11px] font-semibold">
                  {(
                    [
                      { value: 15, label: "Light · 15" },
                      { value: 25, label: "Normal · 25" },
                      { value: 50, label: "Heavy · 50" },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => onMoveBudgetChange(preset.value)}
                      className={`flex-1 py-1.5 rounded-[5px] transition-colors ${
                        params.move_budget === preset.value
                          ? "bg-zinc-900 text-white shadow-sm"
                          : "text-zinc-600 hover:text-zinc-900"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-zinc-500">
                  Caps how many forklift or pallet relocations are scheduled each shift.
                </p>
              </div>

              <div className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-zinc-800">
                    Relocation Cadence
                  </span>
                  <span className="text-[11px] font-semibold text-zinc-600 capitalize">
                    {params.move_cadence === "twice_weekly"
                      ? "2× Weekly"
                      : params.move_cadence}
                  </span>
                </div>
                <div className="inline-flex w-full rounded-md bg-white p-0.5 border border-zinc-200 text-[11px] font-semibold">
                  {(
                    [
                      { id: "daily", label: "Daily" },
                      { id: "twice_weekly", label: "2× Weekly" },
                      { id: "weekly", label: "Weekly" },
                    ] as const
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onCadenceChange(c.id)}
                      className={`flex-1 py-1.5 rounded-[5px] transition-colors ${
                        params.move_cadence === c.id
                          ? "bg-zinc-900 text-white shadow-sm"
                          : "text-zinc-600 hover:text-zinc-900"
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-zinc-500">
                  Weekly reduces physical reshuffling and runs on scheduled rebalance nights.
                </p>
              </div>
            </div>

            <p className="text-[11px] text-zinc-500">
              All moves require checkbox approval before export or floor execution.
            </p>
          </section>

          {/* Section 3: Onboard Your Warehouse CSVs */}
          <section className="space-y-3 pt-4 border-t border-zinc-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-700">
                  3. Onboard Your Warehouse CSVs
                </h3>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  Export your rack master and pick history once—every bay&apos;s zone and weight limit loads automatically.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-zinc-500 mr-1">
                  Download Sample Templates:
                </span>
                {(["sku_master", "slot_master", "order_lines"] as const).map(
                  (t) => (
                    <a
                      key={t}
                      href={`/api/sample-csv/${t}?seed=42&num_skus=800`}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-mono text-[10.5px] font-medium transition-colors"
                    >
                      <Download className="w-3 h-3" />
                      {t}.csv
                    </a>
                  )
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              {(
                [
                  {
                    key: "sku" as const,
                    title: "1. sku_master.csv",
                    file: skuFile,
                    setter: onSetSkuFile,
                  },
                  {
                    key: "slot" as const,
                    title: "2. slot_master.csv",
                    file: slotFile,
                    setter: onSetSlotFile,
                  },
                  {
                    key: "orders" as const,
                    title: "3. order_lines.csv",
                    file: ordersFile,
                    setter: onSetOrdersFile,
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
                  className={`cursor-pointer border-2 border-dashed rounded-lg p-3 transition-colors flex flex-col justify-between min-h-[68px] ${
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
                  onClick={() => void handleIngest()}
                  className="w-full h-full min-h-[68px] py-2.5 px-3 rounded-md bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-semibold inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors"
                >
                  {loading ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  {loading ? "Loading…" : "Ingest & Load Facility"}
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-zinc-200 bg-zinc-50/60 flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
