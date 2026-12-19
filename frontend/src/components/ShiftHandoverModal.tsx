import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Printer,
  X,
} from "lucide-react";
import {
  LiveSimParams,
  LiveSimResponse,
  ShiftBriefResponse,
  ToastMessage,
} from "../types";
import {
  formatBoostLabel,
  getMoveReason,
  humanizeCopilotText,
} from "../utils/managerLabels";

interface ShiftHandoverModalProps {
  isOpen: boolean;
  onClose: () => void;
  simData: LiveSimResponse;
  params: LiveSimParams;
  pendingRejected: Set<number>;
  shiftBrief: ShiftBriefResponse | null;
  onNotify: (tone: ToastMessage["tone"], text: string) => void;
}

export const ShiftHandoverModal: React.FC<ShiftHandoverModalProps> = ({
  isOpen,
  onClose,
  simData,
  params,
  pendingRejected,
  shiftBrief,
  onNotify,
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const approvedMoves = useMemo(
    () => simData.moves.filter((m) => !pendingRejected.has(m.move_seq)),
    [simData.moves, pendingRejected]
  );

  const blockedLabel = useMemo(() => {
    if (params.blocked_aisles.length === 0) return "None";
    return params.blocked_aisles
      .map((a) => `A${String(a).padStart(2, "0")}`)
      .join(", ");
  }, [params.blocked_aisles]);

  const boostLabel = useMemo(() => {
    const entries = Object.entries(params.promo_family_multipliers ?? {}).filter(
      ([, v]) => v > 1.0
    );
    if (entries.length === 0) return "None";
    return entries.map(([k, v]) => formatBoostLabel(k, v)).join(", ");
  }, [params.promo_family_multipliers]);

  const walkReductionPct = simData.kpis_after.distance_reduction_vs_before_pct;
  const walkSummary =
    Math.abs(walkReductionPct) < 0.005
      ? `0.00% change · ${simData.kpis_after.mean_pick_distance_m.toFixed(1)} m avg/order`
      : walkReductionPct > 0
      ? `-${walkReductionPct.toFixed(2)}% expected walk reduction · ${simData.kpis_after.mean_pick_distance_m.toFixed(1)} m avg/order`
      : `+${Math.abs(walkReductionPct).toFixed(2)}% walk change · ${simData.kpis_after.mean_pick_distance_m.toFixed(1)} m avg/order`;

  const deterministicBrief = useMemo(() => {
    const swapCount = approvedMoves.filter(
      (m) => m.action_type === "PAIRWISE_SWAP"
    ).length;
    const singleCount = approvedMoves.length - swapCount;
    return {
      headline: `Shift Summary: ${approvedMoves.length} Approved Relocations`,
      bullets: [
        `Scheduled ${approvedMoves.length} approved moves (${swapCount} swaps, ${singleCount} single moves) within the ${simData.kpis_after.move_budget}-move cap. Expected impact: ${walkSummary}.`,
        `Safety verified: ${simData.kpis_after.zone_violations} zone violations, with ${simData.kpis_after.perishable_golden_share_pct.toFixed(0)}% of perishables placed in accessible front bays.`,
        params.blocked_aisles.length > 0
          ? `Routing around blocked aisle(s): ${blockedLabel}. ${simData.ingestion_summary.quarantined_rows} bad barcode lines were isolated safely for review.`
          : `All 20 aisles are currently open. ${simData.ingestion_summary.quarantined_rows} bad barcode lines were isolated safely without guessing.`,
      ],
      watchout:
        simData.ingestion_summary.quarantined_rows > 0
          ? `Review the Bad Barcode Queue (${simData.ingestion_summary.quarantined_rows} held lines) before tomorrow's shift if scan errors persist.`
          : "Verify physical bay labels match the checklist before confirming pallet drop-off.",
    };
  }, [approvedMoves, blockedLabel, params.blocked_aisles.length, simData, walkSummary]);

  const activeBrief = useMemo(() => {
    if (!shiftBrief) return deterministicBrief;
    return {
      headline: humanizeCopilotText(shiftBrief.headline),
      bullets: shiftBrief.bullets.map((b) => humanizeCopilotText(b)),
      watchout: humanizeCopilotText(shiftBrief.watchout),
    };
  }, [shiftBrief, deterministicBrief]);

  const facilityLabel =
    simData.data_source === "USER_UPLOADED_CSV"
      ? "Uploaded WMS CSV"
      : `Active Warehouse · ${params.num_skus.toLocaleString()} SKUs`;

  const generatedStamp = useMemo(() => {
    return new Date().toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCopyText = async () => {
    const lines: string[] = [
      "MORPHOSLOT — Night Shift Relocation Handover",
      `Generated: ${generatedStamp}`,
      `Facility: ${facilityLabel}`,
      `Moves Approved: ${approvedMoves.length} / ${simData.kpis_after.move_budget}`,
      `Safety Status: ${
        simData.kpis_after.zone_violations === 0
          ? "0 Zone Violations Verified"
          : `${simData.kpis_after.zone_violations} Zone Violations`
      }`,
      `Blocked Aisles: ${blockedLabel}`,
      `Active Rush Boosts: ${boostLabel}`,
      `Data Hygiene: ${simData.ingestion_summary.quarantined_rows} bad barcodes quarantined safely`,
      `Expected Walk Impact: ${walkSummary}`,
      "",
      activeBrief.headline,
      ...activeBrief.bullets.map((b) => `- ${b}`),
      `Watchout: ${activeBrief.watchout}`,
      "",
      "RELOCATION CHECKLIST (Aisle-Ordered):",
    ];

    if (approvedMoves.length === 0) {
      lines.push("(No relocations scheduled for this shift.)");
    } else {
      approvedMoves.forEach((m, idx) => {
        const action = m.action_type === "PAIRWISE_SWAP" ? "Swap" : "Single Move";
        const reason = getMoveReason(m).label;
        const partner = m.swap_partner_sku_id
          ? ` | Partner: ${m.swap_partner_sku_id}`
          : "";
        lines.push(
          `[ ] ${idx + 1}. A${String(m.aisle_order).padStart(2, "0")} | ${action} | ${m.sku_id}: ${m.from_slot_id} -> ${m.to_slot_id}${partner} | ${reason}`
        );
      });
    }

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      onNotify("success", "Copied Shift Handover sheet to clipboard");
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify("error", "Could not copy Shift Handover sheet");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 backdrop-blur-[1px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="handover-sheet-title"
        className="bg-white rounded-xl border border-zinc-200 shadow-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Action Bar (hidden when printing) */}
        <div className="print:hidden px-5 py-3 border-b border-zinc-200 bg-zinc-50 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-zinc-700">
            Shift Handover Preview (Printable 1-Page Sheet)
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyText()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-zinc-200 bg-white hover:bg-zinc-100 text-xs font-semibold text-zinc-800 transition-colors"
            >
              {copied ? (
                <ClipboardCheck className="w-3.5 h-3.5 text-teal-700" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copied ? "Copied" : "Copy Handover Text"}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Sheet
            </button>
            <button
              type="button"
              aria-label="Close handover sheet"
              onClick={onClose}
              className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/70 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Content */}
        <div className="overflow-y-auto telemetry-scroll p-6 bg-white">
          <div id="shift-handover-sheet" className="space-y-5 text-zinc-900">
            {/* Sheet Header */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-zinc-900 pb-3">
              <div>
                <h2
                  id="handover-sheet-title"
                  className="text-lg font-bold tracking-tight text-zinc-900"
                >
                  MORPHOSLOT · Night Shift Relocation Handover
                </h2>
                <p className="text-xs text-zinc-600 mt-0.5 tabular-nums">
                  {generatedStamp} · {facilityLabel} · Moves Approved:{" "}
                  <strong>
                    {approvedMoves.length} / {simData.kpis_after.move_budget}
                  </strong>
                </p>
              </div>
              <div
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-bold ${
                  simData.kpis_after.zone_violations === 0
                    ? "bg-teal-50 text-teal-900 border-teal-300"
                    : "bg-red-50 text-red-900 border-red-300"
                }`}
              >
                {simData.kpis_after.zone_violations === 0 ? (
                  <CheckCircle2 className="w-4 h-4 text-teal-700" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-red-700" />
                )}
                {simData.kpis_after.zone_violations === 0
                  ? "0 Zone Violations Verified"
                  : `${simData.kpis_after.zone_violations} Zone Violations`}
              </div>
            </div>

            {/* Operational Context Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-md border border-zinc-200 p-3 bg-zinc-50/60">
                <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  Blocked Aisles
                </div>
                <div className="font-semibold text-zinc-900 mt-0.5">
                  {blockedLabel}
                </div>
              </div>
              <div className="rounded-md border border-zinc-200 p-3 bg-zinc-50/60">
                <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  Active Rush Boosts
                </div>
                <div className="font-semibold text-zinc-900 mt-0.5">
                  {boostLabel}
                </div>
              </div>
              <div className="rounded-md border border-zinc-200 p-3 bg-zinc-50/60">
                <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  Data Hygiene
                </div>
                <div className="font-semibold text-zinc-900 mt-0.5 tabular-nums">
                  {simData.ingestion_summary.quarantined_rows} bad barcodes quarantined safely
                </div>
              </div>
              <div className="rounded-md border border-zinc-200 p-3 bg-zinc-50/60">
                <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  Expected Walk Impact
                </div>
                <div className="font-semibold text-zinc-900 mt-0.5 tabular-nums">
                  {walkSummary}
                </div>
              </div>
            </div>

            {/* Shift Handover Brief */}
            <div className="rounded-md border border-zinc-200 p-3.5 space-y-2 text-xs">
              <div className="font-bold text-zinc-900">
                {activeBrief.headline}
              </div>
              <ul className="list-disc pl-4 space-y-1 text-zinc-700 leading-relaxed">
                {activeBrief.bullets.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
              <div className="text-[11px] text-amber-950 bg-amber-50/80 border border-amber-200 rounded px-2.5 py-1.5">
                <strong>Watchout:</strong> {activeBrief.watchout}
              </div>
            </div>

            {/* Forklift / Floor Relocation Checklist */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-700">
                Forklift &amp; Floor Relocation Checklist ({approvedMoves.length})
              </h3>
              <div className="border border-zinc-300 rounded-md overflow-hidden">
                <table className="w-full text-[11px] text-left tabular-nums border-collapse">
                  <thead className="bg-zinc-100 text-zinc-700 border-b border-zinc-300">
                    <tr>
                      <th className="py-2 px-2 text-center w-10">Done</th>
                      <th className="py-2 px-2">Aisle</th>
                      <th className="py-2 px-2">Action</th>
                      <th className="py-2 px-2">SKU</th>
                      <th className="py-2 px-2">Zone / Wt</th>
                      <th className="py-2 px-2">From Bay → To Bay</th>
                      <th className="py-2 px-2">Swap Partner</th>
                      <th className="py-2 px-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200">
                    {approvedMoves.map((m) => {
                      const isChilled = m.sku_temp_zone === "CHILLED";
                      const isHeavy =
                        !isChilled && (m.sku_weight_kg ?? 0) > 22;
                      const zoneText = isChilled
                        ? "Cold"
                        : isHeavy
                        ? "Heavy"
                        : "Std";
                      const wtText =
                        m.sku_weight_kg != null && m.to_max_weight_kg != null
                          ? ` ${m.sku_weight_kg.toFixed(1)}/${m.to_max_weight_kg.toFixed(0)} kg`
                          : "";
                      return (
                        <tr key={m.move_seq}>
                          <td className="py-1.5 px-2 text-center">
                            <span className="inline-block w-3.5 h-3.5 border border-zinc-500 rounded-[2px] align-middle" />
                          </td>
                          <td className="py-1.5 px-2 font-mono font-semibold text-zinc-800">
                            A{String(m.aisle_order).padStart(2, "0")}
                          </td>
                          <td className="py-1.5 px-2 font-medium text-zinc-800 whitespace-nowrap">
                            {m.action_type === "PAIRWISE_SWAP"
                              ? "Swap"
                              : "Single Move"}
                          </td>
                          <td className="py-1.5 px-2 font-mono font-semibold text-zinc-900">
                            {m.sku_id}
                          </td>
                          <td className="py-1.5 px-2 whitespace-nowrap text-zinc-700">
                            {zoneText}
                            {wtText && (
                              <span className="font-mono text-[10px] text-zinc-500">
                                {wtText}
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 font-mono text-zinc-800 whitespace-nowrap">
                            {m.from_slot_id} → {m.to_slot_id}
                          </td>
                          <td className="py-1.5 px-2 font-mono text-zinc-600">
                            {m.swap_partner_sku_id ?? "—"}
                          </td>
                          <td className="py-1.5 px-2 text-zinc-700 whitespace-nowrap">
                            {getMoveReason(m).label}
                          </td>
                        </tr>
                      );
                    })}
                    {approvedMoves.length === 0 && (
                      <tr>
                        <td
                          colSpan={8}
                          className="py-6 text-center text-zinc-500"
                        >
                          No relocations scheduled for this shift.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Sign-off Footer Line */}
            <div className="pt-4 grid grid-cols-2 gap-8 text-[11px] text-zinc-500">
              <div className="border-t border-zinc-400 pt-1">
                Shift Supervisor Sign-Off / Time
              </div>
              <div className="border-t border-zinc-400 pt-1">
                Forklift Lead Sign-Off / Time
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
